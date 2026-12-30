import type { HullClass, ShipState, Vector2 } from "../types/combat";
import { ARENA_RADIUS } from "./arenaBoundary";
import { FLEET_POWER, shipCondition } from "./fleetAdvantage";
import { INTEL_GHOST, INTEL_SPOTTED, type TeamIntel } from "./teamIntel";
import { isCapitalShip } from "./shieldGeometry";

export const INFLUENCE_MAP_SIZE = 16;
const INFLUENCE_CELL_COUNT = INFLUENCE_MAP_SIZE * INFLUENCE_MAP_SIZE;

export interface TeamInfluenceMap {
  readonly size: number;
  arenaRadius: number;
  cellSize: number;
  friendlyPower: Float32Array;
  enemyThreat: Float32Array;
  sample(grid: Float32Array, x: number, y: number): number;
}

export interface CommanderContact {
  id: string;
  team: 0 | 1;
  groupId: number;
  hullClass: HullClass;
  pos: Vector2;
  condition: number;
  power: number;
  isCapital: boolean;
  isScreen: boolean;
  spotted: boolean;
}

export interface TeamAssessment {
  team: 0 | 1;
  ownContacts: CommanderContact[];
  enemyContacts: CommanderContact[];
  ownPower: number;
  enemyPower: number;
  ownCapitalPower: number;
  ownScreenPower: number;
  enemyCapitalPower: number;
  enemyScreenPower: number;
  ownCondition: number;
  forceRatio: number;
  ownCentroid: Vector2;
  enemyCentroid: Vector2;
  frontAxis: Vector2;
  frontDistance: number;
  focusCandidates: CommanderContact[];
  influence?: TeamInfluenceMap;
}

const GHOST_POS_SCRATCH: Vector2 = [0, 0];
const FOCUS_RANGE = 6200;

const friendlyPowerBuffers: [Float32Array, Float32Array] = [
  new Float32Array(INFLUENCE_CELL_COUNT),
  new Float32Array(INFLUENCE_CELL_COUNT),
];
const enemyThreatBuffers: [Float32Array, Float32Array] = [
  new Float32Array(INFLUENCE_CELL_COUNT),
  new Float32Array(INFLUENCE_CELL_COUNT),
];
const blurScratch = new Float32Array(INFLUENCE_CELL_COUNT);

function makeInfluenceMap(team: 0 | 1): TeamInfluenceMap {
  const map: TeamInfluenceMap = {
    size: INFLUENCE_MAP_SIZE,
    arenaRadius: ARENA_RADIUS,
    cellSize: (2 * ARENA_RADIUS) / INFLUENCE_MAP_SIZE,
    friendlyPower: friendlyPowerBuffers[team],
    enemyThreat: enemyThreatBuffers[team],
    sample(grid: Float32Array, x: number, y: number): number {
      const invCell = 1 / map.cellSize;
      const cx = Math.max(
        0,
        Math.min(INFLUENCE_MAP_SIZE - 1, Math.floor((x + map.arenaRadius) * invCell)),
      );
      const cy = Math.max(
        0,
        Math.min(INFLUENCE_MAP_SIZE - 1, Math.floor((y + map.arenaRadius) * invCell)),
      );
      return grid[cy * INFLUENCE_MAP_SIZE + cx];
    },
  };
  return map;
}

const teamInfluenceMaps: [TeamInfluenceMap, TeamInfluenceMap] = [
  makeInfluenceMap(0),
  makeInfluenceMap(1),
];

function blurInfluenceGrid(grid: Float32Array): void {
  const size = INFLUENCE_MAP_SIZE;
  const last = size - 1;
  // Horizontal pass: grid -> blurScratch
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const xl = x > 0 ? x - 1 : 0;
      const xr = x < last ? x + 1 : last;
      blurScratch[row + x] = 0.25 * grid[row + xl] + 0.5 * grid[row + x] + 0.25 * grid[row + xr];
    }
  }
  // Vertical pass: blurScratch -> grid
  for (let y = 0; y < size; y++) {
    const yu = (y > 0 ? y - 1 : 0) * size;
    const ym = y * size;
    const yd = (y < last ? y + 1 : last) * size;
    for (let x = 0; x < size; x++) {
      grid[ym + x] =
        0.25 * blurScratch[yu + x] + 0.5 * blurScratch[ym + x] + 0.25 * blurScratch[yd + x];
    }
  }
}

function updateInfluenceMap(
  team: 0 | 1,
  own: readonly CommanderContact[],
  enemies: readonly CommanderContact[],
  arenaRadius: number,
): TeamInfluenceMap {
  const map = teamInfluenceMaps[team];
  const safeRadius = Math.max(1, arenaRadius);
  const cellSize = (2 * safeRadius) / INFLUENCE_MAP_SIZE;
  const invCell = 1 / cellSize;
  const last = INFLUENCE_MAP_SIZE - 1;
  map.arenaRadius = safeRadius;
  map.cellSize = cellSize;

  const friendly = map.friendlyPower;
  const threat = map.enemyThreat;
  friendly.fill(0);
  threat.fill(0);

  for (let i = 0; i < own.length; i++) {
    const c = own[i];
    const cx = Math.max(0, Math.min(last, Math.floor((c.pos[0] + safeRadius) * invCell)));
    const cy = Math.max(0, Math.min(last, Math.floor((c.pos[1] + safeRadius) * invCell)));
    friendly[cy * INFLUENCE_MAP_SIZE + cx] += c.power;
  }
  for (let i = 0; i < enemies.length; i++) {
    const c = enemies[i];
    const cx = Math.max(0, Math.min(last, Math.floor((c.pos[0] + safeRadius) * invCell)));
    const cy = Math.max(0, Math.min(last, Math.floor((c.pos[1] + safeRadius) * invCell)));
    threat[cy * INFLUENCE_MAP_SIZE + cx] +=
      c.power * (c.isCapital ? 1.35 : 1) * (c.spotted ? 1 : 0.7);
  }

  blurInfluenceGrid(friendly);
  blurInfluenceGrid(threat);
  return map;
}

function isScreenHull(hull: HullClass): boolean {
  return (
    hull === "corvette" ||
    hull === "missile_frigate" ||
    hull === "ew_frigate" ||
    hull === "strike_craft" ||
    hull === "scout"
  );
}

function compareContacts(a: CommanderContact, b: CommanderContact): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function centroid(contacts: readonly CommanderContact[], fallbackTeam: 0 | 1): Vector2 {
  if (contacts.length === 0) return [fallbackTeam === 0 ? -2500 : 2500, 0];
  let x = 0;
  let y = 0;
  for (const contact of contacts) {
    x += contact.pos[0];
    y += contact.pos[1];
  }
  return [x / contacts.length, y / contacts.length];
}

function makeContact(
  ship: ShipState,
  pos: Vector2,
  condition: number,
  spotted: boolean,
): CommanderContact {
  const isCapital = isCapitalShip(ship);
  return {
    id: ship.id,
    team: ship.team as 0 | 1,
    groupId: ship.groupId,
    hullClass: ship.hullClass,
    pos: [pos[0], pos[1]],
    condition,
    power: FLEET_POWER[ship.hullClass] * condition,
    isCapital,
    isScreen: isScreenHull(ship.hullClass),
    spotted,
  };
}

export function focusScore(candidate: CommanderContact, origin: Vector2): number {
  const distance = Math.hypot(candidate.pos[0] - origin[0], candidate.pos[1] - origin[1]);
  return (
    (candidate.power + (candidate.isCapital ? 12 : 0) + (1 - candidate.condition) * 22) /
      (1 + distance / 2600) +
    (candidate.spotted ? 1.5 : 0)
  );
}

function buildTeamAssessment(
  team: 0 | 1,
  own: CommanderContact[],
  enemies: CommanderContact[],
  arenaRadius: number,
): TeamAssessment {
  let ownPower = 0;
  let enemyPower = 0;
  let ownCapitalPower = 0;
  let ownScreenPower = 0;
  let enemyCapitalPower = 0;
  let enemyScreenPower = 0;
  let ownConditionSum = 0;
  for (const c of own) {
    ownPower += c.power;
    ownConditionSum += c.condition;
    if (c.isCapital) ownCapitalPower += c.power;
    if (c.isScreen) ownScreenPower += c.power;
  }
  for (const c of enemies) {
    enemyPower += c.power;
    if (c.isCapital) enemyCapitalPower += c.power;
    if (c.isScreen) enemyScreenPower += c.power;
  }
  const ownCentroid = centroid(own, team);
  const enemyCentroid = centroid(enemies, team === 0 ? 1 : 0);
  const dx = enemyCentroid[0] - ownCentroid[0];
  const dy = enemyCentroid[1] - ownCentroid[1];
  const frontDistance = Math.hypot(dx, dy);
  const frontAxis: Vector2 =
    frontDistance > 1e-6 ? [dx / frontDistance, dy / frontDistance] : [team === 0 ? 1 : -1, 0];

  const focusCandidates = [...enemies]
    .filter(
      (enemy) =>
        Math.hypot(enemy.pos[0] - ownCentroid[0], enemy.pos[1] - ownCentroid[1]) <= FOCUS_RANGE,
    )
    .sort((a, b) => {
      const scoreA = focusScore(a, ownCentroid);
      const scoreB = focusScore(b, ownCentroid);
      if (scoreA !== scoreB) return scoreB - scoreA;
      return compareContacts(a, b);
    });

  const influence = updateInfluenceMap(team, own, enemies, arenaRadius);

  return {
    team,
    ownContacts: own,
    enemyContacts: enemies,
    ownPower,
    enemyPower,
    ownCapitalPower,
    ownScreenPower,
    enemyCapitalPower,
    enemyScreenPower,
    ownCondition: own.length > 0 ? ownConditionSum / own.length : 0,
    forceRatio: ownPower / Math.max(1, enemyPower),
    ownCentroid,
    enemyCentroid,
    frontAxis,
    frontDistance,
    focusCandidates,
    influence,
  };
}

/**
 * Single O(N) pass producing both teams' assessments. With fog of war on, enemy
 * contacts come strictly from TeamIntel (spotted contacts plus dead-reckoned ghosts);
 * hidden enemy positions and health are never inspected.
 */
export function assessTeams(
  ships: readonly ShipState[],
  intelEnabled: boolean,
  teamIntel?: TeamIntel,
  arenaRadius: number = ARENA_RADIUS,
): [TeamAssessment, TeamAssessment] {
  const own: [CommanderContact[], CommanderContact[]] = [[], []];
  const visible: [CommanderContact[], CommanderContact[]] = [[], []];
  for (const ship of ships) {
    if (!ship.isAlive || ship.isDebris || ship.isDocked) continue;
    if (ship.team !== 0 && ship.team !== 1) continue;
    const condition = shipCondition(ship);
    own[ship.team].push(makeContact(ship, ship.pos, condition, true));
  }
  own[0].sort(compareContacts);
  own[1].sort(compareContacts);
  for (const team of [0, 1] as const) {
    const enemyTeam: 0 | 1 = team === 0 ? 1 : 0;
    if (!intelEnabled || !teamIntel) {
      visible[team] = own[enemyTeam];
      continue;
    }
    for (const enemy of ships) {
      if (enemy.team !== enemyTeam || !enemy.isAlive || enemy.isDebris || enemy.isDocked) continue;
      const status = teamIntel.getStatus(team, enemy.shipSlot ?? -1);
      if (status !== INTEL_SPOTTED && status !== INTEL_GHOST) continue;
      if (status === INTEL_SPOTTED) {
        visible[team].push(makeContact(enemy, enemy.pos, shipCondition(enemy), true));
      } else if (teamIntel.getGhostPos(team, enemy.shipSlot ?? -1, GHOST_POS_SCRATCH)) {
        // Ghosts use last-known position and neutral condition; never hidden health.
        visible[team].push(makeContact(enemy, GHOST_POS_SCRATCH, 1, false));
      }
    }
    visible[team].sort(compareContacts);
  }
  return [
    buildTeamAssessment(0, own[0], visible[0], arenaRadius),
    buildTeamAssessment(1, own[1], visible[1], arenaRadius),
  ];
}
