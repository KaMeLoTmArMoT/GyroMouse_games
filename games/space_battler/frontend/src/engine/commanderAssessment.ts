import type { HullClass, ShipState, Vector2 } from "../types/combat";
import { FLEET_POWER, shipCondition } from "./fleetAdvantage";
import { INTEL_GHOST, INTEL_SPOTTED, type TeamIntel } from "./teamIntel";
import { isCapitalShip } from "./shieldGeometry";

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
}

const GHOST_POS_SCRATCH: Vector2 = [0, 0];
const FOCUS_RANGE = 6200;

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
): [TeamAssessment, TeamAssessment] {
  const own: [CommanderContact[], CommanderContact[]] = [[], []];
  const visible: [CommanderContact[], CommanderContact[]] = [[], []];
  for (const ship of ships) {
    if (!ship.isAlive || ship.isDebris || ship.isDocked) continue;
    if (ship.team !== 0 && ship.team !== 1) continue;
    const condition = shipCondition(ship);
    own[ship.team].push(makeContact(ship, ship.pos, condition, true));
  }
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
  return [buildTeamAssessment(0, own[0], visible[0]), buildTeamAssessment(1, own[1], visible[1])];
}
