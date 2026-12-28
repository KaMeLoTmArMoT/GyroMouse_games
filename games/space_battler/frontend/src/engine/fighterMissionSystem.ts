import type { FighterPhase, ShipState, Vector2, WingPhase } from "../types/combat";
import { CREW_TACTICS, type CrewContext } from "./crewVeterancy";
import { fighterRecoveryDirection, friendlyShieldRecoveryDirection } from "./fighterRecovery";
import {
  dogfightTarget,
  FIGHTER_DISPERSAL_RADIUS,
  fighterIngressHeading,
  limitVelocity,
  safeRally,
  separation,
  spinalEscape,
  withinPursuitTheater,
} from "./flightControl";
import { hostileFlakThreats, isCombatAlive, swarmFlakFear } from "./flightThreats";
import { clamp, normalizeAngle, vecAdd, vecDistance, vecScale, vecSub } from "./math2d";
import {
  getShipMaxPdRange,
  type NavigationContext,
  navigationContext,
  prepareNavigationContext,
  shipPhaseHash,
} from "./navigationContext";
import { GRID_FLAG_ALIVE, GRID_FLAG_CAPITAL } from "./separationSpatialGrid";
import { directionalSurfaceRadius, isCapitalShip, shieldEnvelopeRadius } from "./shieldGeometry";
import {
  fighterShieldWaypoint,
  fighterTacticalTick,
  findNavigationTarget,
} from "./shipNavigationSystem";
import { flakThreatRadius } from "./shipProfiles";
import type { ClientCombatSimulation } from "./simulation";
import { resolveGroupOrder } from "./teamCommandLayer";

const FIGHTER_STANDOFF = 520;
const BOMBER_STANDOFF = 2210;
const MOSQUITO_ATTACK_STANDOFF = 460;
const MOSQUITO_PEEL_DIST = 360;
const MOSQUITO_HARD_EGRESS_DIST = 260;
const EGRESS_BOOST_DURATION = 0.9;
const EGRESS_BOOST_COOLDOWN = 7.0;
const FIGHTER_CLEARANCE = 45;
const MAX_OBSTACLES = 16;
const MAX_PEERS = 20;
const OBS_FLAG_CAPITAL = 1 << 0;
const OBS_FLAG_FLAK = 1 << 1;
const SECTORS = 16;
const SECTOR_ANGLES = new Float64Array(SECTORS);
const SECTOR_COS = new Float64Array(SECTORS);
const SECTOR_SIN = new Float64Array(SECTORS);
const SECTOR_FLICKER_PENALTY = new Float64Array(SECTORS * SECTORS);
for (let k = 0; k < SECTORS; k++) {
  const angle = (k * 2 * Math.PI) / SECTORS;
  SECTOR_ANGLES[k] = angle;
  SECTOR_COS[k] = Math.cos(angle);
  SECTOR_SIN[k] = Math.sin(angle);
}
for (let prev = 0; prev < SECTORS; prev++) {
  const prevAngle = SECTOR_ANGLES[prev];
  for (let k = 0; k < SECTORS; k++) {
    const angleDiff = normalizeAngle(SECTOR_ANGLES[k] - prevAngle);
    SECTOR_FLICKER_PENALTY[prev * SECTORS + k] = 0.35 * (1 - Math.cos(angleDiff));
  }
}

function isTorpedoBomber(ship: ShipState): boolean {
  return ship.hullModel === "torpedo_bomber";
}
function isMosquito(ship: ShipState): boolean {
  return ship.hullModel === "mosquito";
}
const WING_SIZE = 7;
export const WING_WAVE_DELAY = 0.5;
const PARALLEL_WINGS_PER_WAVE = 3;
const WING_RELAUNCH_DELAY = 0.25;
const WING_RALLY_TOLERANCE = 65;
const SAFE_RALLY_STAGGER = 4;
const EW_RALLY_RADIUS = 260;
const EW_ANTICAMP_THREAT_RADIUS_SQ = 1100 * 1100;

function nearestEwAnchor(
  pos: Vector2,
  team: number,
  aliveShips: ShipState[],
  navigation: NavigationContext,
): ShipState | undefined {
  const ewList = team === 0 || team === 1 ? navigation.ewByTeam[team] : aliveShips;
  let best: ShipState | undefined;
  let bestDistSq = Infinity;
  for (let i = 0; i < ewList.length; i++) {
    const candidate = ewList[i];
    if (
      !isCombatAlive(candidate) ||
      candidate.team !== team ||
      candidate.hullClass !== "ew_frigate"
    )
      continue;
    const dx = candidate.pos[0] - pos[0];
    const dy = candidate.pos[1] - pos[1];
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq || (distSq === bestDistSq && best && candidate.id < best.id)) {
      best = candidate;
      bestDistSq = distSq;
    }
  }
  return best;
}

/**
 * Anti-camp safeguard: only allow EW rally/breakoff baiting when no enemy
 * capitals or missile frigates are within 1100u of the wing or its EW anchor.
 */
function isEwBaitAllowed(
  wingPos: Vector2,
  ewAnchor: ShipState,
  team: number,
  navigation: NavigationContext,
): boolean {
  const enemyCapitals = navigation.teamEnemyCapitals.get(team) ?? navigation.aliveCapitals;
  for (let i = 0; i < enemyCapitals.length; i++) {
    const enemy = enemyCapitals[i];
    if (!isCombatAlive(enemy) || enemy.team === team) continue;
    const wdx = enemy.pos[0] - wingPos[0];
    const wdy = enemy.pos[1] - wingPos[1];
    if (wdx * wdx + wdy * wdy <= EW_ANTICAMP_THREAT_RADIUS_SQ) return false;
    const edx = enemy.pos[0] - ewAnchor.pos[0];
    const edy = enemy.pos[1] - ewAnchor.pos[1];
    if (edx * edx + edy * edy <= EW_ANTICAMP_THREAT_RADIUS_SQ) return false;
  }
  const missileFrigates = navigation.hulls.get("missile_frigate");
  if (missileFrigates) {
    for (let i = 0; i < missileFrigates.length; i++) {
      const enemy = missileFrigates[i];
      if (!isCombatAlive(enemy) || enemy.team === team) continue;
      const wdx = enemy.pos[0] - wingPos[0];
      const wdy = enemy.pos[1] - wingPos[1];
      if (wdx * wdx + wdy * wdy <= EW_ANTICAMP_THREAT_RADIUS_SQ) return false;
      const edx = enemy.pos[0] - ewAnchor.pos[0];
      const edy = enemy.pos[1] - ewAnchor.pos[1];
      if (edx * edx + edy * edy <= EW_ANTICAMP_THREAT_RADIUS_SQ) return false;
    }
  }
  return true;
}

/**
 * Computes the wing-local `(lx, ly)` formation offset for a slot in the given mission phase.
 */
export function wingSlotOffset(slot: number, phase: FighterPhase): Vector2 {
  switch (phase) {
    case "attack":
      return [-Math.abs(slot) * 14, slot * 55];
    case "egress":
      return [-Math.abs(slot) * 20, slot * 65 + Math.sign(slot || 1) * 20];
    case "staging":
    case "rejoin":
    default:
      return [-Math.abs(slot) * 26, slot * 42];
  }
}

export { swarmFlakFear };

interface FighterWing {
  team: number;
  groupId: number;
  index: number;
  members: string[];
  membersScratch: ShipState[];
  phase: WingPhase;
  phaseStarted: number;
  launchAt: number;
  lastLaunchAt?: number;
  targetId: string | null;
  heading: number;
  rally: Vector2;
  assembledAt?: number;
  engagementStarted?: number;
  hasLaunched?: boolean;
}

interface WingGroupScratch {
  count: number;
  lastLaunch: number;
  launchesInWave: number;
  target: ShipState | undefined;
  targetSet: boolean;
}

export interface FighterWingVisual {
  team: number;
  groupId: number;
  wave: number;
  members: readonly string[];
  phase: WingPhase;
  targetId: string | null;
  heading: number;
}

type MissionContext = Pick<ClientCombatSimulation, "timeElapsed" | "orders" | "projectiles"> &
  Partial<
    Pick<
      ClientCombatSimulation,
      "mapObstacles" | "intelEnabled" | "teamIntel" | "commandLayerEnabled" | "commands"
    >
  > &
  CrewContext;

const EMPTY_FLAK: ShipState[] = [];

export class FighterMissionSystem {
  private wings: FighterWing[] = [];
  private readonly wingsByTeam = new Map<number, FighterWing[]>();
  private readonly context: MissionContext;
  private readonly onEgress: (ship: ShipState) => void;
  private decisions = new WeakMap<ShipState, number>();
  private steering = new WeakMap<
    ShipState,
    {
      tick: number;
      phase: FighterPhase;
      heading: number;
      speed: number;
      committedAt: number;
      evaluatedAt: number;
      evasive: boolean;
    }
  >();

  private flakContext: NavigationContext | undefined;
  private flakTime = -1;
  private readonly flakByShip = new Map<ShipState, ShipState[]>();
  private readonly projectileThreatPool: Array<{
    vx: number;
    vy: number;
    rx: number;
    ry: number;
    horizon: number;
  }> = [];
  private readonly obsShip: Array<ShipState | undefined> = new Array(MAX_OBSTACLES);
  private readonly obsFlags = new Uint8Array(MAX_OBSTACLES);
  private readonly obsRelX = new Float64Array(MAX_OBSTACLES);
  private readonly obsRelY = new Float64Array(MAX_OBSTACLES);
  private readonly obsVelX = new Float64Array(MAX_OBSTACLES);
  private readonly obsVelY = new Float64Array(MAX_OBSTACLES);
  private readonly obsDistSq = new Float64Array(MAX_OBSTACLES);
  private readonly obsDist = new Float64Array(MAX_OBSTACLES);
  private readonly obsClearance = new Float64Array(MAX_OBSTACLES);
  private readonly obsHorizon = new Float64Array(MAX_OBSTACLES);
  private readonly obsFlakDenialRadius = new Float64Array(MAX_OBSTACLES);
  private readonly obsFlakFear = new Float64Array(MAX_OBSTACLES);
  private readonly obsPdRange = new Float64Array(MAX_OBSTACLES);
  private readonly peerDirX = new Float64Array(MAX_PEERS);
  private readonly peerDirY = new Float64Array(MAX_PEERS);
  private readonly peerDistSq = new Float64Array(MAX_PEERS);
  private readonly peerDist = new Float64Array(MAX_PEERS);
  private dispersalCenters: NavigationContext["wingCenters"] | undefined;
  private readonly dispersalTeams = new Map<
    number,
    {
      list: Array<{ key: string; pos: Vector2 }>;
      byKey: Map<string, number>;
      cells: Map<number, number[]>;
    }
  >();
  private readonly dispersalCache = new Map<string, { maxSpeed: number; value: Vector2 }>();
  private readonly dispersalNearbyScratch: number[] = [];
  private readonly wingGroupScratch = new Map<number, Map<number, WingGroupScratch>>();
  private readonly wingGroupPool: WingGroupScratch[] = [];
  private readonly wingGroupMapPool: Map<number, WingGroupScratch>[] = [];
  private readonly wingGroupIndexScratch: number[] = [];
  private readonly wingGroupByWingScratch: WingGroupScratch[] = [];
  private readonly reassessScratch = new Set<ShipState>();
  private readonly healthyScratch: ShipState[] = [];
  private readonly intentTargetScratch: Vector2 = [0, 0];
  private readonly directScratch: Vector2 = [0, 0];
  private readonly separationScratch: Vector2 = [0, 0];
  private maxObstacleRadiusTick = -1;
  private maxObstacleRadiusSignature = -1;
  private maxObstacleRadiusValue = 800;

  constructor(context: MissionContext, onEgress: (ship: ShipState) => void) {
    this.context = context;
    this.onEgress = onEgress;
  }

  clear(): void {
    this.wings = [];
    this.wingsByTeam.clear();
    this.decisions = new WeakMap();
    this.steering = new WeakMap();
    this.flakContext = undefined;
    this.flakTime = -1;
    this.flakByShip.clear();
    this.dispersalCenters = undefined;
    this.dispersalTeams.clear();
    this.dispersalCache.clear();
    this.clearWingGroupScratch();
    this.wingGroupIndexScratch.length = 0;
    this.wingGroupByWingScratch.length = 0;
    this.reassessScratch.clear();
    this.healthyScratch.length = 0;
    this.obsShip.fill(undefined);
    this.maxObstacleRadiusTick = -1;
    this.maxObstacleRadiusSignature = -1;
  }

  private clearWingGroupScratch(): void {
    for (const inner of this.wingGroupScratch.values()) {
      for (const entry of inner.values()) {
        entry.target = undefined;
        this.wingGroupPool.push(entry);
      }
      inner.clear();
      this.wingGroupMapPool.push(inner);
    }
    this.wingGroupScratch.clear();
  }

  private getWingGroupScratch(team: number, groupId: number): WingGroupScratch {
    let teamMap = this.wingGroupScratch.get(team);
    if (!teamMap) {
      teamMap = this.wingGroupMapPool.pop() ?? new Map<number, WingGroupScratch>();
      this.wingGroupScratch.set(team, teamMap);
    }
    let entry = teamMap.get(groupId);
    if (!entry) {
      entry = this.wingGroupPool.pop() ?? {
        count: 0,
        lastLaunch: -Infinity,
        launchesInWave: 0,
        target: undefined,
        targetSet: false,
      };
      entry.count = 0;
      entry.lastLaunch = -Infinity;
      entry.launchesInWave = 0;
      entry.target = undefined;
      entry.targetSet = false;
      teamMap.set(groupId, entry);
    }
    return entry;
  }

  getVisuals(): FighterWingVisual[] {
    const groupCounts = new Map<string, number>();
    return this.wings.map((wing) => {
      const key = `${wing.team}:${wing.groupId}`;
      const wave = (groupCounts.get(key) ?? 0) + 1;
      groupCounts.set(key, wave);
      return {
        team: wing.team,
        groupId: wing.groupId,
        wave,
        members: [...wing.members],
        phase: wing.phase,
        targetId: wing.targetId,
        heading: wing.heading,
      };
    });
  }

  targetId(ship: ShipState): string | null {
    return this.wingFor(ship)?.targetId ?? null;
  }

  private wingFor(ship: ShipState): FighterWing | undefined {
    return ship.wingIndex === undefined
      ? undefined
      : this.wingsByTeam.get(ship.team)?.[ship.wingIndex];
  }

  onShot(ship: ShipState, target: ShipState | null): void {
    if (ship.hullClass !== "strike_craft" || ship.fighterPhase !== "attack") return;
    if (target?.id === this.targetId(ship) && target?.hullClass !== "strike_craft")
      ship.lastMissionShotTime = this.context.timeElapsed;
    const flakCount = this.flakByShip.get(ship)?.length ?? 0;
    if (this.isShipHealthy(ship) && !this.isUnderSeriousDanger(ship, flakCount)) return;
    this.setPhase(ship, "egress");
  }

  ensureWings(aliveShips: ShipState[]): void {
    const strikeCraft = navigationContext(aliveShips)?.hulls.get("strike_craft") ?? aliveShips;
    let hasUnassigned = false;
    for (let i = 0; i < strikeCraft.length; i++) {
      const ship = strikeCraft[i];
      if (ship.hullClass !== "strike_craft") continue;
      const wing = this.wingFor(ship);
      if (!wing || !wing.members.includes(ship.id)) {
        hasUnassigned = true;
        break;
      }
    }
    if (!hasUnassigned) return;
    const fighterGroups = new Map<string, ShipState[]>();
    const assigned = new Set<string>();
    for (const wing of this.wings) {
      for (const id of wing.members) assigned.add(id);
    }
    for (const ship of strikeCraft) {
      if (ship.hullClass !== "strike_craft" || assigned.has(ship.id)) continue;
      const key = `${ship.team}:${ship.groupId}:${ship.flagshipId ?? "free"}`;
      const wing = fighterGroups.get(key) ?? [];
      wing.push(ship);
      fighterGroups.set(key, wing);
    }
    const enemyCentroids = new Map<number, Vector2>();
    const getEnemyCentroid = (team: number): Vector2 => {
      const cached = enemyCentroids.get(team);
      if (cached) return cached;
      let sx = 0;
      let sy = 0;
      let count = 0;
      for (let i = 0; i < aliveShips.length; i++) {
        const other = aliveShips[i];
        if (!other.isAlive || other.team === team) continue;
        sx += other.pos[0];
        sy += other.pos[1];
        count++;
      }
      const centroid: Vector2 = count > 0 ? [sx / count, sy / count] : [0, 0];
      enemyCentroids.set(team, centroid);
      return centroid;
    };
    for (const fighters of fighterGroups.values()) {
      const { team, groupId } = fighters[0];
      if (!fighters[0].flagshipId) {
        const [cx, cy] = getEnemyCentroid(team);
        fighters.sort((a, b) => {
          const adx = a.pos[0] - cx;
          const ady = a.pos[1] - cy;
          const bdx = b.pos[0] - cx;
          const bdy = b.pos[1] - cy;
          const angleDiff = Math.atan2(ady, adx) - Math.atan2(bdy, bdx);
          if (angleDiff !== 0) return angleDiff;
          const distDiff = adx * adx + ady * ady - (bdx * bdx + bdy * bdy);
          if (distDiff !== 0) return distDiff;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
      } else {
        fighters.sort(
          (a, b) =>
            a.pos[1] - b.pos[1] || a.pos[0] - b.pos[0] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );
      }
      const count = Math.ceil(fighters.length / WING_SIZE);
      const firstIndex = this.wingsByTeam.get(team)?.length ?? 0;
      let offset = 0;
      for (let i = 0; i < count; i++) {
        const size = Math.ceil((fighters.length - offset) / (count - i));
        const members = fighters.slice(offset, offset + size);
        const index = firstIndex + i;
        this.wings.push({
          team,
          groupId,
          index,
          members: members.map((ship) => ship.id),
          membersScratch: [],
          phase: "staging",
          phaseStarted: this.context.timeElapsed,
          launchAt:
            this.context.timeElapsed <= 0.1
              ? this.context.timeElapsed
              : this.context.timeElapsed +
                Math.floor(i / PARALLEL_WINGS_PER_WAVE) * WING_WAVE_DELAY,
          targetId: null,
          heading: members[0].heading,
          rally: [...members[0].pos],
        });
        const teamWings = this.wingsByTeam.get(team) ?? [];
        teamWings[index] = this.wings[this.wings.length - 1];
        this.wingsByTeam.set(team, teamWings);
        members.forEach((ship, slot) => {
          ship.wingIndex = index;
          ship.wingSlot = slot - (size - 1) / 2;
          ship.fighterPhase = "staging";
        });
        offset += size;
      }
    }
  }

  private needsCover(ship: ShipState): boolean {
    return ship.carrierRecovering === true || ship.recoveryStarted !== undefined;
  }

  private shipHpRatio(ship: ShipState): number {
    const maxHp = Math.max(1, ship.shieldMax + ship.armorMax + ship.hullMax);
    return (ship.shieldCurrent + ship.armorCurrent + ship.hullCurrent) / maxHp;
  }

  private isShipHealthy(ship: ShipState): boolean {
    return (
      !this.needsCover(ship) && (ship.shieldOfflineTimer ?? 0) <= 0 && this.shipHpRatio(ship) >= 0.7
    );
  }

  private isUnderSeriousDanger(ship: ShipState, flakCount: number): boolean {
    if ((ship.shieldOfflineTimer ?? 0) > 0 || this.shipHpRatio(ship) < 0.5) return true;
    return flakCount >= 2 && ship.fighterPhase !== "attack";
  }

  private setPhase(ship: ShipState, phase: FighterPhase): void {
    const wasRetreating = ship.fighterPhase === "egress" || ship.fighterPhase === "recover";
    if (!wasRetreating && (phase === "egress" || phase === "recover")) this.onEgress(ship);
    if (ship.hullClass === "strike_craft" && isMosquito(ship)) {
      const time = this.context.timeElapsed;
      if (phase === "egress") {
        if (time >= (ship.egressBoostCooldownUntil ?? 0) && time >= (ship.egressBoostUntil ?? 0)) {
          ship.egressBoostUntil = time + EGRESS_BOOST_DURATION;
          ship.egressBoostCooldownUntil = time + EGRESS_BOOST_COOLDOWN;
        }
      } else if (phase === "attack" && ship.egressBoostUntil !== undefined) {
        ship.egressBoostUntil = undefined;
      }
    }
    ship.fighterPhase = phase;
  }

  private wingDispersal(ship: ShipState, aliveShips: ShipState[]): Vector2 {
    if (ship.hullClass !== "strike_craft") return [0, 0];
    const navigation = navigationContext(aliveShips) ?? prepareNavigationContext(aliveShips);
    const centers = navigation.wingCenters ?? navigation.updateWingCenters(aliveShips);
    if (this.dispersalCenters !== centers) {
      this.dispersalCenters = centers;
      this.dispersalTeams.clear();
      this.dispersalCache.clear();
    }
    const wings = centers.get(ship.team);
    const ownKey = `${ship.groupId}:${ship.wingIndex ?? "unassigned"}`;
    const own = wings?.get(ownKey);
    if (!own || !wings) return [0, 0];
    const cacheKey = `${ship.team}:${ownKey}`;
    const cached = this.dispersalCache.get(cacheKey);
    if (cached && cached.maxSpeed === ship.maxSpeed) return cached.value;

    let teamData = this.dispersalTeams.get(ship.team);
    if (!teamData) {
      const list: Array<{ key: string; pos: Vector2 }> = [];
      const byKey = new Map<string, number>();
      const cells = new Map<number, number[]>();
      let idx = 0;
      for (const [wingKey, wing] of wings) {
        list.push({ key: wingKey, pos: wing.pos });
        byKey.set(wingKey, idx);
        const cx = Math.floor(wing.pos[0] / FIGHTER_DISPERSAL_RADIUS);
        const cy = Math.floor(wing.pos[1] / FIGHTER_DISPERSAL_RADIUS);
        const cellKey = ((cy & 0xffff) << 16) | (cx & 0xffff);
        let bucket = cells.get(cellKey);
        if (!bucket) {
          bucket = [];
          cells.set(cellKey, bucket);
        }
        bucket.push(idx);
        idx++;
      }
      teamData = { list, byKey, cells };
      this.dispersalTeams.set(ship.team, teamData);
    }

    const ownIdx = teamData.byKey.get(ownKey)!;
    const nearby = this.dispersalNearbyScratch;
    nearby.length = 0;
    const cx = Math.floor(own.pos[0] / FIGHTER_DISPERSAL_RADIUS);
    const cy = Math.floor(own.pos[1] / FIGHTER_DISPERSAL_RADIUS);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = teamData.cells.get((((cy + dy) & 0xffff) << 16) | ((cx + dx) & 0xffff));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const peerIdx = bucket[i];
          if (peerIdx !== ownIdx) nearby.push(peerIdx);
        }
      }
    }
    nearby.sort((a, b) => a - b);

    let repulsion: Vector2 = [0, 0];
    for (let i = 0; i < nearby.length; i++) {
      const { key: wingKey, pos: wingPos } = teamData.list[nearby[i]];
      if (
        Math.abs(own.pos[0] - wingPos[0]) >= FIGHTER_DISPERSAL_RADIUS ||
        Math.abs(own.pos[1] - wingPos[1]) >= FIGHTER_DISPERSAL_RADIUS
      )
        continue;
      const delta = vecSub(own.pos, wingPos);
      const distance = vecDistance([0, 0], delta);
      if (distance >= FIGHTER_DISPERSAL_RADIUS) continue;
      const away: Vector2 =
        distance > 1e-6 ? vecScale(delta, 1 / distance) : [0, ownKey < wingKey ? -1 : 1];
      const falloff = (1 - distance / FIGHTER_DISPERSAL_RADIUS) ** 2;
      repulsion = vecAdd(repulsion, vecScale(away, ship.maxSpeed * 0.8 * falloff));
    }
    const result = limitVelocity(repulsion, ship.maxSpeed);
    this.dispersalCache.set(cacheKey, { maxSpeed: ship.maxSpeed, value: result });
    return result;
  }

  updateWings(aliveShips: ShipState[], navContext?: NavigationContext): void {
    const navigation =
      navContext ?? navigationContext(aliveShips) ?? prepareNavigationContext(aliveShips);
    navigation.updateWingCenters(aliveShips);
    this.clearWingGroupScratch();
    const wings = this.wings;
    for (let w = 0; w < wings.length; w++) {
      const wing = wings[w];
      wing.membersScratch.length = 0;
      const groupState = this.getWingGroupScratch(wing.team, wing.groupId);
      this.wingGroupIndexScratch[w] = groupState.count++;
      this.wingGroupByWingScratch[w] = groupState;
      if (wing.lastLaunchAt !== undefined) {
        if (wing.lastLaunchAt > groupState.lastLaunch) {
          groupState.lastLaunch = wing.lastLaunchAt;
          groupState.launchesInWave = 1;
        } else if (wing.lastLaunchAt === groupState.lastLaunch) {
          groupState.launchesInWave++;
        }
      }
    }
    const { timeElapsed } = this.context;
    const reassess = this.reassessScratch;
    reassess.clear();
    this.flakContext = navigation;
    this.flakTime = timeElapsed;
    this.flakByShip.clear();
    const hasCorvettes = navigation.corvettes.length > 0;
    const strikeCraft = navigation.hulls.get("strike_craft") ?? aliveShips;
    for (let i = 0; i < strikeCraft.length; i++) {
      const ship = strikeCraft[i];
      if (ship.hullClass !== "strike_craft") continue;
      const wing = this.wingFor(ship);
      if (wing) wing.membersScratch.push(ship);
      let threats: ShipState[];
      if (hasCorvettes) {
        threats = hostileFlakThreats(ship, aliveShips);
        this.flakByShip.set(ship, threats);
      } else {
        threats = EMPTY_FLAK;
      }
      const tick = fighterTacticalTick(
        ship,
        timeElapsed,
        aliveShips,
        this.context.crewVeterancy?.[ship.team],
      );
      if (tick !== this.decisions.get(ship)) {
        this.decisions.set(ship, tick);
        reassess.add(ship);
        if (!threats.length && !isTorpedoBomber(ship))
          dogfightTarget(ship, aliveShips, timeElapsed);
      }
      if (threats.length) {
        navigation.adjust(navigation.dogfightAssignments, ship, ship.dogfightTargetId, -1);
        ship.dogfightTargetId = undefined;
        const vulnerable = (ship.shieldOfflineTimer ?? 0) > 0 || this.shipHpRatio(ship) < 0.5;
        if (ship.fighterPhase === "intercept" || (threats.length >= 2 && vulnerable))
          this.setPhase(ship, "egress");
      }
    }
    const healthy = this.healthyScratch;
    for (let w = 0; w < wings.length; w++) {
      const wing = wings[w];
      const members = wing.membersScratch;
      if (members.length === 0) continue;
      const leader = members[0];
      const groupState = this.wingGroupByWingScratch[w];
      const groupIndex = this.wingGroupIndexScratch[w];
      const intel = this.context.intelEnabled ? this.context.teamIntel : undefined;
      const retained = wing.targetId ? navigation.byId.get(wing.targetId) : undefined;
      const retainedTarget =
        !reassess.has(leader) &&
        retained &&
        (!intel || intel.isKnown(leader.team, retained)) &&
        withinPursuitTheater(leader, retained, aliveShips)
          ? retained
          : undefined;
      let peelTender: ShipState | undefined;
      if (!retainedTarget && groupIndex % 6 === 0) {
        const tenders = navigation.hulls.get("tender");
        if (tenders) {
          let bestDistSq = Infinity;
          for (let i = 0; i < tenders.length; i++) {
            const enemy = tenders[i];
            if (
              enemy.team === leader.team ||
              !isCombatAlive(enemy) ||
              (intel && !intel.isKnown(leader.team, enemy))
            ) {
              continue;
            }
            const dx = enemy.pos[0] - leader.pos[0];
            const dy = enemy.pos[1] - leader.pos[1];
            const distSq = dx * dx + dy * dy;
            if (
              distSq < bestDistSq ||
              (distSq === bestDistSq && peelTender && enemy.id < peelTender.id)
            ) {
              bestDistSq = distSq;
              peelTender = enemy;
            }
          }
        }
      }
      const wingOrder = resolveGroupOrder(
        this.context,
        wing.team,
        wing.groupId,
        "capitals",
        "optimal_range",
      );
      const target =
        retainedTarget ??
        peelTender ??
        findNavigationTarget(
          leader,
          wingOrder,
          aliveShips,
          undefined,
          this.targetId(leader),
          navigation,
          intel,
          wingOrder.focusTargetId,
        ) ??
        undefined;
      if (wing.targetId !== (target?.id ?? null)) {
        wing.targetId = target?.id ?? null;
        wing.phase = "staging";
        wing.phaseStarted = timeElapsed;
        wing.launchAt =
          target?.hullClass === "scout" || (!wing.hasLaunched && timeElapsed <= 0.1)
            ? timeElapsed
            : timeElapsed + Math.floor(groupIndex / PARALLEL_WINGS_PER_WAVE) * WING_WAVE_DELAY;
        wing.assembledAt = undefined;
        wing.engagementStarted = undefined;
        if (!target) continue;
        let anchor: ShipState | undefined;
        const teamAnchors = navigation.anchorsByTeam.get(wing.team);
        if (teamAnchors) {
          for (let i = 0; i < teamAnchors.length; i++) {
            const candidate = teamAnchors[i];
            if (candidate.hullClass === "battleship" || candidate.hullClass === "cruiser") {
              anchor = candidate;
              break;
            }
          }
        }
        const origin = anchor?.pos ?? leader.pos;
        const ax = target.pos[0] - origin[0];
        const ay = target.pos[1] - origin[1];
        // Freeze each corridor's bearing for the pass, even while individual craft jink.
        wing.heading = fighterIngressHeading(Math.atan2(ay, ax), wing.index);
      }
      if (!target) continue;
      const rallyKey = `${wing.team}:${wing.groupId}:${wing.index}`;
      const cachedRally = navigation.persistentCache
        ? navigation.cache.safeRallyCache.get(rallyKey)
        : undefined;
      const refreshRally =
        cachedRally &&
        cachedRally.tick !== navigation.tick &&
        (navigation.tick + shipPhaseHash(leader.id)) % SAFE_RALLY_STAGGER === 0;
      const wingCos = Math.cos(wing.heading);
      const wingSin = Math.sin(wing.heading);
      const bomberWing = isTorpedoBomber(leader) && isCapitalShip(target);
      const mosquitoWing = isMosquito(leader);
      const wingStandoff = bomberWing ? BOMBER_STANDOFF : FIGHTER_STANDOFF;
      if (
        navigation.persistentCache &&
        cachedRally &&
        !refreshRally &&
        navigation.tick - cachedRally.tick < SAFE_RALLY_STAGGER &&
        cachedRally.fleetSignature === navigation.fleetSignature &&
        cachedRally.target === target &&
        isCombatAlive(target) &&
        cachedRally.heading === wing.heading &&
        cachedRally.standoff === wingStandoff &&
        cachedRally.memberCount === members.length
      ) {
        wing.rally[0] = target.pos[0] + -wingCos * cachedRally.distance;
        wing.rally[1] = target.pos[1] + -wingSin * cachedRally.distance;
      } else {
        wing.rally = safeRally(target, wing.heading, members, aliveShips, wingStandoff);
        if (navigation.persistentCache) {
          navigation.cache.safeRallyCache.set(rallyKey, {
            tick: navigation.tick,
            fleetSignature: navigation.fleetSignature,
            target,
            heading: wing.heading,
            standoff: wingStandoff,
            memberCount: members.length,
            distance: Math.hypot(target.pos[0] - wing.rally[0], target.pos[1] - wing.rally[1]),
          });
        }
      }
      if (target.hullClass !== "scout" && (wing.phase === "staging" || wing.phase === "rejoin")) {
        const ewAnchor = nearestEwAnchor(leader.pos, wing.team, aliveShips, navigation);
        if (ewAnchor && isEwBaitAllowed(leader.pos, ewAnchor, wing.team, navigation)) {
          const dx = wing.rally[0] - ewAnchor.pos[0];
          const dy = wing.rally[1] - ewAnchor.pos[1];
          const dist = Math.hypot(dx, dy);
          if (dist > EW_RALLY_RADIUS) {
            const inv = 1 / dist;
            wing.rally = [
              ewAnchor.pos[0] + dx * inv * EW_RALLY_RADIUS,
              ewAnchor.pos[1] + dy * inv * EW_RALLY_RADIUS,
            ];
          }
        }
      }
      healthy.length = 0;
      for (let i = 0; i < members.length; i++) {
        const ship = members[i];
        const flakCount = this.flakByShip.get(ship)?.length ?? 0;
        const vulnerable = (ship.shieldOfflineTimer ?? 0) > 0 || this.shipHpRatio(ship) < 0.5;
        if (
          !this.needsCover(ship) &&
          (!ship.dogfightTargetId ||
            target.hullClass === "scout" ||
            wing.targetId === ship.dogfightTargetId) &&
          (flakCount < 2 || !vulnerable)
        ) {
          healthy.push(ship);
        }
      }
      let readyCount = 0;
      let rallyAhead = true;
      const rallyX = wing.rally[0];
      const rallyY = wing.rally[1];
      const halfSpan = (healthy.length - 1) / 2;
      for (let i = 0; i < healthy.length; i++) {
        const ship = healthy[i];
        const slot = i - halfSpan;
        ship.wingSlot = slot;
        const [lx, ly] = wingSlotOffset(slot, wing.phase);
        const slotX = rallyX + (lx * wingCos - ly * wingSin);
        const slotY = rallyY + (lx * wingSin + ly * wingCos);
        if (Math.hypot(ship.pos[0] - slotX, ship.pos[1] - slotY) <= WING_RALLY_TOLERANCE) {
          readyCount++;
        }
        if (rallyAhead && (slotX - ship.pos[0]) * wingCos + (slotY - ship.pos[1]) * wingSin < 0) {
          rallyAhead = false;
        }
      }
      if (readyCount > 0 && wing.assembledAt === undefined) wing.assembledAt = timeElapsed;
      const assembled = healthy.length > 0 && readyCount / healthy.length >= 0.6;
      const elapsed = timeElapsed - wing.phaseStarted;
      let phase = wing.phase;
      // Each pilot breaks independently; a spent leader must not cancel a wingmate's shot.
      if (phase === "attack") {
        const engagementTriggerDist = bomberWing ? 2450 : 600;
        if (wing.engagementStarted === undefined) {
          for (let i = 0; i < healthy.length; i++) {
            const ship = healthy[i];
            const dx = ship.pos[0] - target.pos[0];
            const dy = ship.pos[1] - target.pos[1];
            const centerDist = Math.hypot(dx, dy);
            const surfaceDist = bomberWing
              ? centerDist
              : Math.max(0, centerDist - directionalSurfaceRadius(target, dx, dy));
            if (surfaceDist <= engagementTriggerDist) {
              wing.engagementStarted = timeElapsed;
              break;
            }
          }
        }
        const targetEnvelope = bomberWing
          ? 2000
          : mosquitoWing && isCapitalShip(target)
            ? MOSQUITO_PEEL_DIST
            : 75;
        const minClearance = bomberWing
          ? Math.max(target.size + 30, 1800)
          : mosquitoWing && isCapitalShip(target)
            ? MOSQUITO_HARD_EGRESS_DIST
            : 30;
        const engagementElapsed = timeElapsed - (wing.engagementStarted ?? timeElapsed);
        for (let i = 0; i < healthy.length; i++) {
          const ship = healthy[i];
          const dx = ship.pos[0] - target.pos[0];
          const dy = ship.pos[1] - target.pos[1];
          const centerDist = Math.hypot(dx, dy);
          const distance = bomberWing
            ? centerDist
            : Math.max(0, centerDist - directionalSurfaceRadius(target, dx, dy));
          let gunReady = false;
          for (let t = 0; t < ship.turrets.length; t++) {
            if (ship.turrets[t].cooldownTimer <= 0) {
              gunReady = true;
              break;
            }
          }
          const flakCount = this.flakByShip.get(ship)?.length ?? 0;
          const keepAttacking =
            this.isShipHealthy(ship) && !this.isUnderSeriousDanger(ship, flakCount);
          const hardClearanceEgress = distance < minClearance;
          const softShotEgress =
            !keepAttacking &&
            ((ship.lastMissionShotTime ?? -Infinity) >= wing.phaseStarted ||
              (!gunReady && (distance <= targetEnvelope || engagementElapsed >= 6)));
          const firedThisPass = (ship.lastMissionShotTime ?? -Infinity) >= wing.phaseStarted;
          const corvetteFlakEgress =
            ship.maxSpeed > 0 &&
            flakCount > 0 &&
            target.hullClass === "corvette" &&
            (firedThisPass || engagementElapsed >= 4.0) &&
            (engagementElapsed >= 1.5 ||
              (target.pos[0] - ship.pos[0]) * Math.cos(ship.heading) +
                (target.pos[1] - ship.pos[1]) * Math.sin(ship.heading) <
                0);
          if (
            target.hullClass !== "scout" &&
            (hardClearanceEgress || softShotEgress || corvetteFlakEgress)
          )
            this.setPhase(ship, "egress");
        }
      }
      // Launch up to PARALLEL_WINGS_PER_WAVE wings per tier while keeping waves staggered.
      const initialLaunch = !wing.hasLaunched && timeElapsed <= 0.1;
      const lastGroupLaunch = groupState.lastLaunch;
      const groupReadyAt =
        initialLaunch || groupState.launchesInWave < PARALLEL_WINGS_PER_WAVE
          ? lastGroupLaunch
          : lastGroupLaunch + WING_WAVE_DELAY;
      if (
        phase === "staging" &&
        healthy.length > 0 &&
        (target.hullClass === "scout" ||
          ((!wing.hasLaunched ||
            rallyAhead ||
            assembled ||
            timeElapsed - (wing.assembledAt ?? wing.phaseStarted) >= 2.5) &&
            timeElapsed + 1e-9 >= Math.max(wing.launchAt, groupReadyAt)))
      ) {
        phase = "attack";
        wing.hasLaunched = true;
        wing.lastLaunchAt = timeElapsed;
        if (timeElapsed + 1e-9 >= lastGroupLaunch + WING_WAVE_DELAY) {
          groupState.lastLaunch = timeElapsed;
          groupState.launchesInWave = 1;
        } else {
          if (timeElapsed > lastGroupLaunch) groupState.lastLaunch = timeElapsed;
          groupState.launchesInWave++;
        }
      } else if (phase === "attack") {
        let allEgress = true;
        for (let i = 0; i < healthy.length; i++) {
          if (healthy[i].fighterPhase !== "egress") {
            allEgress = false;
            break;
          }
        }
        if (healthy.length === 0 || allEgress) phase = "egress";
      } else if (phase === "egress" && elapsed >= 1.4) {
        phase = "rejoin";
      } else if (phase === "rejoin" && (assembled || elapsed >= 2.5)) {
        phase = "staging";
        wing.launchAt =
          target.hullClass === "scout" ? timeElapsed : timeElapsed + WING_RELAUNCH_DELAY;
      }
      if (phase !== wing.phase) {
        wing.phase = phase;
        wing.phaseStarted = timeElapsed;
        wing.assembledAt = undefined;
        wing.engagementStarted = undefined;
        if (phase === "attack")
          for (let i = 0; i < healthy.length; i++) {
            const ship = healthy[i];
            const dx = ship.pos[0] - target.pos[0];
            const dy = ship.pos[1] - target.pos[1];
            const centerDist = Math.hypot(dx, dy);
            const tooClose = bomberWing
              ? centerDist < Math.max(target.size + 30, 1800)
              : Math.max(0, centerDist - directionalSurfaceRadius(target, dx, dy)) <
                (isMosquito(ship) && isCapitalShip(target) ? MOSQUITO_HARD_EGRESS_DIST : 30);
            this.setPhase(ship, tooClose ? "egress" : "attack");
          }
      }
      for (let i = 0; i < members.length; i++) {
        const ship = members[i];
        const flakCount = this.flakByShip.get(ship)?.length ?? 0;
        const vulnerableUnderFlak =
          flakCount >= 2 && ((ship.shieldOfflineTimer ?? 0) > 0 || this.shipHpRatio(ship) < 0.5);
        this.setPhase(
          ship,
          this.needsCover(ship)
            ? "recover"
            : vulnerableUnderFlak
              ? "egress"
              : ship.dogfightTargetId || target.hullClass === "scout"
                ? "intercept"
                : wing.phase === "attack" && ship.fighterPhase === "egress"
                  ? "egress"
                  : wing.phase,
        );
      }
    }
  }

  updateCycle(
    ship: ShipState,
    target: ShipState,
    dt: number,
    aliveShips: ShipState[],
    navContext?: NavigationContext,
  ): { heading: number; speed: number } {
    const { timeElapsed, projectiles } = this.context;
    const navigation =
      navContext ?? navigationContext(aliveShips) ?? prepareNavigationContext(aliveShips);
    const threats =
      navigation.corvettes.length === 0
        ? EMPTY_FLAK
        : this.flakContext === navigation && this.flakTime === timeElapsed
          ? (this.flakByShip.get(ship) ?? hostileFlakThreats(ship, aliveShips))
          : hostileFlakThreats(ship, aliveShips);
    if (
      (threats.length && ship.fighterPhase === "intercept") ||
      (threats.length >= 2 && this.isUnderSeriousDanger(ship, threats.length))
    ) {
      ship.dogfightTargetId = undefined;
      this.setPhase(ship, "egress");
    }
    const wing = this.wingFor(ship);
    if (!wing) return { heading: ship.heading, speed: 0 };
    const phase = ship.havenState === "seeking" ? "recover" : (ship.fighterPhase ?? wing.phase);
    const previous = this.steering.get(ship);
    const tier = this.context.crewVeterancy?.[ship.team] ?? "pilot";
    const tactics = CREW_TACTICS[tier];
    const tick = fighterTacticalTick(ship, timeElapsed, aliveShips, tier);
    if (previous && previous.tick === tick && previous.phase === phase) return previous;
    // Safe haven management retains shield health, distance, and occupancy scoring.
    let safeHaven =
      ship.safeHavenId !== undefined && ship.safeHavenId !== null
        ? navigation.byId.get(ship.safeHavenId)
        : undefined;
    if (
      safeHaven &&
      (safeHaven.team !== ship.team ||
        !safeHaven.isAlive ||
        (!isCapitalShip(safeHaven) && safeHaven.hullClass !== "corvette"))
    )
      safeHaven = undefined;
    const criticallyWounded = ship.hullCurrent < ship.hullMax * 0.3;
    if (
      criticallyWounded ||
      ship.safeHavenTimer === undefined ||
      ship.safeHavenTimer <= 0 ||
      !safeHaven
    ) {
      const friendlyAnchors = navigation.anchorsByTeam.get(ship.team) ?? [];
      const safeHavenOccupancy = navigation.havenOccupancyByTeam.get(ship.team);
      if (friendlyAnchors.length > 0) {
        let bestAnchor = friendlyAnchors[0];
        let bestScore = -Infinity;
        for (const anchor of friendlyAnchors) {
          const occupancy = safeHavenOccupancy?.get(anchor.id) ?? 0;
          const shieldRatio = anchor.shieldMax > 0 ? anchor.shieldCurrent / anchor.shieldMax : 0;
          const dx = ship.pos[0] - anchor.pos[0];
          const dy = ship.pos[1] - anchor.pos[1];
          const distToAnchor = Math.sqrt(dx * dx + dy * dy);
          const score = criticallyWounded
            ? -distToAnchor
            : shieldRatio * 80 - distToAnchor * 0.15 - occupancy * 50;
          if (score > bestScore) {
            bestScore = score;
            bestAnchor = anchor;
          }
        }
        navigation.setSafeHaven(ship, bestAnchor.id);
        ship.safeHavenTimer = 2.0;
        safeHaven = bestAnchor;
      } else {
        navigation.setSafeHaven(ship, null);
        ship.safeHavenTimer = 1.0;
        safeHaven = undefined;
      }
    } else {
      ship.safeHavenTimer =
        (ship.safeHavenTimer ?? 0) - (previous ? timeElapsed - previous.evaluatedAt : dt);
    }
    const isDamaged = this.needsCover(ship);
    const bomber = isTorpedoBomber(ship) && isCapitalShip(target);
    const bomberMinClearance = bomber ? Math.max(target.size + 30, 1800) : 0;
    const mosquito = isMosquito(ship);
    const shipX = ship.pos[0];
    const shipY = ship.pos[1];
    const targetDx = shipX - target.pos[0];
    const targetDy = shipY - target.pos[1];
    const targetCenterDist = Math.hypot(targetDx, targetDy);
    const targetDistance = bomber
      ? targetCenterDist
      : Math.max(0, targetCenterDist - directionalSurfaceRadius(target, targetDx, targetDy));
    let gunReady = false;
    let liningUp = false;
    for (let i = 0; i < ship.turrets.length; i++) {
      const turret = ship.turrets[i];
      if (turret.cooldownTimer <= 0) {
        gunReady = true;
        if (
          phase === "intercept" ||
          (phase === "attack" && targetDistance <= turret.weapon.range + 120)
        ) {
          liningUp = true;
          break;
        }
      }
    }
    const attackSpeed = ship.maxSpeed;
    const slot = ship.wingSlot ?? 0;
    const wingCos = Math.cos(wing.heading);
    const wingSin = Math.sin(wing.heading);
    const [slotLocalX, slotLocalY] = wingSlotOffset(slot, phase);
    const rallySlotX = wing.rally[0] + (slotLocalX * wingCos - slotLocalY * wingSin);
    const rallySlotY = wing.rally[1] + (slotLocalX * wingSin + slotLocalY * wingCos);
    let intentTargetX = rallySlotX;
    let intentTargetY = rallySlotY;
    switch (phase) {
      case "intercept": {
        const opponent =
          (ship.dogfightTargetId ? navigation.byId.get(ship.dogfightTargetId) : undefined) ??
          target;
        const ox = opponent.pos[0] - shipX;
        const oy = opponent.pos[1] - shipY;
        const distance = Math.hypot(ox, oy);
        if (gunReady && distance > 75) {
          const lead = Math.min(0.8, distance / Math.max(1, ship.maxSpeed));
          intentTargetX = opponent.pos[0] + opponent.velocity[0] * lead;
          intentTargetY = opponent.pos[1] + opponent.velocity[1] * lead;
        } else if ((!gunReady && distance < 190) || distance <= 75) {
          const nx = distance > 1e-6 ? ox / distance : Math.cos(ship.heading);
          const ny = distance > 1e-6 ? oy / distance : Math.sin(ship.heading);
          const peelSide = shipPhaseHash(ship.id) % 2 === 0 ? 1 : -1;
          intentTargetX = shipX + nx * -60 + -ny * (180 * peelSide);
          intentTargetY = shipY + ny * -60 + nx * (180 * peelSide);
        } else {
          const lead = Math.min(0.8, distance / Math.max(1, ship.maxSpeed));
          intentTargetX = opponent.pos[0] + opponent.velocity[0] * lead;
          intentTargetY = opponent.pos[1] + opponent.velocity[1] * lead;
        }
        break;
      }
      case "staging":
      case "rejoin":
        if (bomber && targetCenterDist < bomberMinClearance) {
          const peelSign = wing.index % 2 === 0 ? 1 : -1;
          const nx = targetCenterDist > 1e-6 ? targetDx / targetCenterDist : -wingCos;
          const ny = targetCenterDist > 1e-6 ? targetDy / targetCenterDist : -wingSin;
          const tx = -ny * peelSign;
          const ty = nx * peelSign;
          const outDist = BOMBER_STANDOFF + 180;
          intentTargetX = target.pos[0] + nx * outDist + tx * 280;
          intentTargetY = target.pos[1] + ny * outDist + ty * 280;
        }
        break;
      case "attack": {
        const surfaceRadius = directionalSurfaceRadius(target, targetDx, targetDy);
        const standoff = bomber
          ? BOMBER_STANDOFF
          : surfaceRadius + (mosquito ? MOSQUITO_ATTACK_STANDOFF : 95);
        const toRallyX = rallySlotX - shipX;
        const toRallyY = rallySlotY - shipY;
        const acquiringCorridor =
          toRallyX * wingCos + toRallyY * wingSin > WING_RALLY_TOLERANCE &&
          Math.abs(toRallyX * -wingSin + toRallyY * wingCos) > WING_RALLY_TOLERANCE;
        if (bomber && targetCenterDist < BOMBER_STANDOFF) {
          const peelSign = wing.index % 2 === 0 ? 1 : -1;
          const nx = targetCenterDist > 1e-6 ? targetDx / targetCenterDist : -wingCos;
          const ny = targetCenterDist > 1e-6 ? targetDy / targetCenterDist : -wingSin;
          const tx = -ny * peelSign;
          const ty = nx * peelSign;
          const outDist = BOMBER_STANDOFF + 180;
          intentTargetX = target.pos[0] + nx * outDist + tx * 280;
          intentTargetY = target.pos[1] + ny * outDist + ty * 280;
        } else if (acquiringCorridor) {
          intentTargetX = rallySlotX;
          intentTargetY = rallySlotY;
        } else if (bomber) {
          const peelSign = wing.index % 2 === 0 ? 1 : -1;
          const relX = shipX - target.pos[0];
          const relY = shipY - target.pos[1];
          const angle =
            (Math.abs(relX) > 1e-6 || Math.abs(relY) > 1e-6
              ? Math.atan2(relY, relX)
              : wing.heading + Math.PI) +
            peelSign * 0.28;
          const orbitRadius = BOMBER_STANDOFF + slot * 28;
          intentTargetX = target.pos[0] + Math.cos(angle) * orbitRadius;
          intentTargetY = target.pos[1] + Math.sin(angle) * orbitRadius;
        } else if (mosquito && isCapitalShip(target)) {
          const peelSign = wing.index % 2 === 0 ? 1 : -1;
          const nx = targetCenterDist > 1e-6 ? targetDx / targetCenterDist : -wingCos;
          const ny = targetCenterDist > 1e-6 ? targetDy / targetCenterDist : -wingSin;
          const tx = -ny * peelSign;
          const ty = nx * peelSign;
          if (targetDistance < MOSQUITO_PEEL_DIST) {
            const outDist = standoff + 160;
            intentTargetX = target.pos[0] + nx * outDist + tx * 280;
            intentTargetY = target.pos[1] + ny * outDist + ty * 280;
          } else {
            const angle =
              (targetCenterDist > 1e-6 ? Math.atan2(targetDy, targetDx) : wing.heading + Math.PI) +
              peelSign * 0.35;
            const orbitRadius = standoff + slot * 22;
            intentTargetX = target.pos[0] + Math.cos(angle) * orbitRadius;
            intentTargetY = target.pos[1] + Math.sin(angle) * orbitRadius;
          }
        } else if (isCapitalShip(target) || target.hullClass === "corvette") {
          const wp = fighterShieldWaypoint(ship, target, wing.index % 2 === 0 ? 1 : -1, true);
          intentTargetX = wp[0];
          intentTargetY = wp[1];
        } else {
          const lx = -standoff;
          const ly = slot * 35;
          intentTargetX = target.pos[0] + (lx * wingCos - ly * wingSin);
          intentTargetY = target.pos[1] + (lx * wingSin + ly * wingCos);
        }
        break;
      }
      case "egress":
      case "recover": {
        const peelSign = wing.index % 2 === 0 ? 1 : -1;
        const ewAnchor =
          phase === "egress"
            ? nearestEwAnchor(ship.pos, ship.team, aliveShips, navigation)
            : undefined;
        if (bomber && targetCenterDist < bomberMinClearance) {
          const nx = targetCenterDist > 1e-6 ? targetDx / targetCenterDist : -wingCos;
          const ny = targetCenterDist > 1e-6 ? targetDy / targetCenterDist : -wingSin;
          const tx = -ny * peelSign;
          const ty = nx * peelSign;
          const outDist = BOMBER_STANDOFF + 180;
          intentTargetX = target.pos[0] + nx * outDist + tx * 280;
          intentTargetY = target.pos[1] + ny * outDist + ty * 280;
        } else if (
          phase === "egress" &&
          ewAnchor &&
          (!safeHaven || !isCapitalShip(safeHaven)) &&
          isEwBaitAllowed(ship.pos, ewAnchor, ship.team, navigation)
        ) {
          const lx = -ewAnchor.size - 120;
          const ly = peelSign * 120 + slot * 28;
          intentTargetX = ewAnchor.pos[0] + (lx * wingCos - ly * wingSin);
          intentTargetY = ewAnchor.pos[1] + (lx * wingSin + ly * wingCos);
        } else if (safeHaven) {
          if (phase === "egress" && isCapitalShip(safeHaven)) {
            const wp = fighterShieldWaypoint(ship, safeHaven, peelSign);
            intentTargetX = wp[0];
            intentTargetY = wp[1];
          } else {
            const lx = -safeHaven.size - 55;
            const ly = slot * 28;
            const hCos = phase === "recover" ? Math.cos(safeHaven.heading) : wingCos;
            const hSin = phase === "recover" ? Math.sin(safeHaven.heading) : wingSin;
            intentTargetX = safeHaven.pos[0] + (lx * hCos - ly * hSin);
            intentTargetY = safeHaven.pos[1] + (lx * hSin + ly * hCos);
          }
        } else if (mosquito && isCapitalShip(target) && targetDistance < MOSQUITO_PEEL_DIST) {
          const nx = targetCenterDist > 1e-6 ? targetDx / targetCenterDist : -wingCos;
          const ny = targetCenterDist > 1e-6 ? targetDy / targetCenterDist : -wingSin;
          const tx = -ny * peelSign;
          const ty = nx * peelSign;
          const outDist =
            directionalSurfaceRadius(target, targetDx, targetDy) + MOSQUITO_ATTACK_STANDOFF + 180;
          intentTargetX = target.pos[0] + nx * outDist + tx * 280;
          intentTargetY = target.pos[1] + ny * outDist + ty * 280;
        } else {
          const ly = peelSign * 150;
          intentTargetX = rallySlotX + -ly * wingSin;
          intentTargetY = rallySlotY + ly * wingCos;
        }
        break;
      }
    }
    const intentTarget = this.intentTargetScratch;
    intentTarget[0] = intentTargetX;
    intentTarget[1] = intentTargetY;
    const toIntentX = intentTargetX - shipX;
    const toIntentY = intentTargetY - shipY;
    const toIntentLen = Math.sqrt(toIntentX * toIntentX + toIntentY * toIntentY);
    const direct = this.directScratch;
    direct[0] = toIntentLen > 1e-6 ? toIntentX / toIntentLen : 0;
    direct[1] = toIntentLen > 1e-6 ? toIntentY / toIntentLen : 0;
    const laneAvoidance = spinalEscape(ship, aliveShips, projectiles, timeElapsed);
    const sep = separation(ship, aliveShips, this.separationScratch);
    const dispersal = this.wingDispersal(ship, aliveShips);
    const avoidX = laneAvoidance[0] + sep[0] + dispersal[0];
    const avoidY = laneAvoidance[1] + sep[1] + dispersal[1];
    const recoveryDir =
      phase === "recover" || phase === "egress"
        ? fighterRecoveryDirection(
            ship,
            intentTarget,
            aliveShips,
            timeElapsed,
            undefined,
            navigation,
          )
        : friendlyShieldRecoveryDirection(ship, intentTarget, aliveShips, direct, navigation);
    const rawIntentX = recoveryDir[0] * ship.maxSpeed + avoidX;
    const rawIntentY = recoveryDir[1] * ship.maxSpeed + avoidY;
    const rawIntentLen = Math.sqrt(rawIntentX * rawIntentX + rawIntentY * rawIntentY);
    const intentDirX = rawIntentLen > 1e-6 ? rawIntentX / rawIntentLen : 0;
    const intentDirY = rawIntentLen > 1e-6 ? rawIntentY / rawIntentLen : 0;
    // Score reachable trajectories rather than hypothetical instant maximum-speed turns.
    const shipSpeed = Math.sqrt(
      ship.velocity[0] * ship.velocity[0] + ship.velocity[1] * ship.velocity[1],
    );
    const candidateSpeed = Math.min(attackSpeed, shipSpeed + 120);
    let projectileThreatCount = 0;
    const projectileGrid = navigation.projectileGrid;
    let useProjectileGrid = false;
    let runProjectileScan = projectiles.length > 0;
    if (projectileGrid && runProjectileScan) {
      projectileGrid.ensureBuilt(projectiles);
      runProjectileScan = projectileGrid.queryBounds(ship.pos[0], ship.pos[1], 650, 650);
      useProjectileGrid = true;
    }
    if (runProjectileScan) {
      for (
        let i = useProjectileGrid ? projectileGrid.nextIndex(0) : 0;
        i < projectiles.length;
        i = useProjectileGrid ? projectileGrid.nextIndex(i + 1) : i + 1
      ) {
        const p = projectiles[i];
        if (
          p.ownerTeam === ship.team ||
          (p.weaponType !== "missile" && p.weaponType !== "railgun") ||
          p.hp <= 0 ||
          p.lifetime <= 0
        )
          continue;
        const rx = ship.pos[0] - p.pos[0];
        const ry = ship.pos[1] - p.pos[1];
        if (Math.abs(rx) > 650 || Math.abs(ry) > 650 || rx * rx + ry * ry > 650 * 650) continue;
        let entry = this.projectileThreatPool[projectileThreatCount];
        if (!entry) {
          entry = { vx: 0, vy: 0, rx: 0, ry: 0, horizon: 0 };
          this.projectileThreatPool.push(entry);
        }
        entry.vx = p.velocity[0];
        entry.vy = p.velocity[1];
        entry.rx = rx;
        entry.ry = ry;
        entry.horizon = Math.min(2, p.lifetime);
        projectileThreatCount++;
      }
    }
    const craftRadius = shieldEnvelopeRadius(ship);
    const projectileMargin = 75 * tactics.margin;
    const preparedGrid = navigation.separationGrid;
    const grid = preparedGrid.ships === aliveShips ? preparedGrid : undefined;
    let maxObstacleRadius = 800;
    if (grid) {
      if (
        this.maxObstacleRadiusTick !== navigation.tick ||
        this.maxObstacleRadiusSignature !== navigation.fleetSignature
      ) {
        const noLargeObstacles =
          !navigation.hasCapitalObstacles &&
          navigation.corvettes.length === 0 &&
          navigation.maxNonCapitalObstacleSize < 24 &&
          (!this.context.mapObstacles || this.context.mapObstacles.length === 0);
        let computed = noLargeObstacles ? FIGHTER_CLEARANCE + 24 : 800;
        const corvettes = navigation.hulls.get("corvette");
        if (corvettes) {
          for (let i = 0; i < corvettes.length; i++) {
            const r = flakThreatRadius(corvettes[i]);
            if (r > computed) computed = r;
          }
        }
        this.maxObstacleRadiusTick = navigation.tick;
        this.maxObstacleRadiusSignature = navigation.fleetSignature;
        this.maxObstacleRadiusValue = computed;
      }
      maxObstacleRadius = this.maxObstacleRadiusValue;
    }
    const checkPd = phase === "staging" || phase === "rejoin" || phase === "recover";
    const fighterClearanceSq = FIGHTER_CLEARANCE * FIGHTER_CLEARANCE;
    const obsShip = this.obsShip;
    const obsFlags = this.obsFlags;
    const obsRelX = this.obsRelX;
    const obsRelY = this.obsRelY;
    const obsVelX = this.obsVelX;
    const obsVelY = this.obsVelY;
    const obsDistSq = this.obsDistSq;
    const obsDist = this.obsDist;
    const obsClearance = this.obsClearance;
    const obsHorizon = this.obsHorizon;
    const obsFlakDenialRadius = this.obsFlakDenialRadius;
    const obsFlakFear = this.obsFlakFear;
    const obsPdRange = this.obsPdRange;
    const peerDirX = this.peerDirX;
    const peerDirY = this.peerDirY;
    const peerDistSq = this.peerDistSq;
    const peerDist = this.peerDist;
    let obstacleCount = 0;
    let maxObstacleDistSq = -1;
    let maxObstacleSlot = 0;
    let peerCount = 0;
    let maxPeerDistSq = -1;
    let maxPeerSlot = 0;
    if (grid) {
      const shipIndex = grid.shipIndexByShip.get(ship) ?? -1;
      const shipTeam = ship.team;
      const shipCount = aliveShips.length;
      const posX = grid.posX;
      const posY = grid.posY;
      const velX = grid.velX;
      const velY = grid.velY;
      const hullFlags = grid.hullFlags;
      const teamCode = grid.teamCode;
      const flakRadii = grid.flakRadius;
      const envRadii = grid.radius;
      // Pass 1: same-team strike craft peers within FIGHTER_CLEARANCE (45u).
      grid.queryStrike(shipX, shipY, FIGHTER_CLEARANCE);
      for (let index = grid.nextIndex(0); index < shipCount; index = grid.nextIndex(index + 1)) {
        if (index === shipIndex) continue;
        if (!(hullFlags[index] & GRID_FLAG_ALIVE) || teamCode[index] !== shipTeam) continue;
        const candidate = aliveShips[index];
        if (candidate.isDocked || (shipIndex === -1 && candidate.id === ship.id)) continue;
        const dx = posX[index] - shipX;
        const dy = posY[index] - shipY;
        if (Math.abs(dx) >= FIGHTER_CLEARANCE || Math.abs(dy) >= FIGHTER_CLEARANCE) continue;
        const distSq = dx * dx + dy * dy;
        if (distSq >= fighterClearanceSq || (peerCount === MAX_PEERS && distSq >= maxPeerDistSq)) {
          continue;
        }
        const distance = Math.sqrt(distSq);
        const slot = peerCount < MAX_PEERS ? peerCount++ : maxPeerSlot;
        if (distance < 1e-6) {
          peerDirX[slot] = 0;
          peerDirY[slot] = 0;
        } else {
          peerDirX[slot] = dx / distance;
          peerDirY[slot] = dy / distance;
        }
        peerDistSq[slot] = distSq;
        peerDist[slot] = distance;
        if (peerCount === MAX_PEERS) {
          let bestMax = -1;
          let bestSlot = 0;
          for (let k = 0; k < MAX_PEERS; k++) {
            const d = peerDistSq[k];
            if (d >= bestMax) {
              bestMax = d;
              bestSlot = k;
            }
          }
          maxPeerDistSq = bestMax;
          maxPeerSlot = bestSlot;
        }
      }
      // Pass 2: non-strike obstacles within queryRadius.
      const bomberCraft = isTorpedoBomber(ship);
      const bomberCapClearance = bomberCraft ? 1400 : 0;
      const queryRadius =
        bomberCraft && maxObstacleRadius < bomberCapClearance
          ? bomberCapClearance
          : maxObstacleRadius;
      grid.queryNonStrike(shipX, shipY, queryRadius);
      for (let index = grid.nextIndex(0); index < shipCount; index = grid.nextIndex(index + 1)) {
        if (index === shipIndex || !(hullFlags[index] & GRID_FLAG_ALIVE)) continue;
        const obstacle = aliveShips[index];
        if (obstacle.isDocked || obstacle.isDebris || (shipIndex === -1 && obstacle.id === ship.id))
          continue;
        const relX = posX[index] - shipX;
        const relY = posY[index] - shipY;
        const flakRadius = flakRadii[index];
        const capital = (hullFlags[index] & GRID_FLAG_CAPITAL) !== 0;
        const enemyCapitalBomber = bomberCraft && capital && teamCode[index] !== shipTeam;
        const limit = enemyCapitalBomber
          ? Math.max(flakRadius, bomberCapClearance)
          : flakRadius > 800
            ? flakRadius
            : 800;
        const distSq = relX * relX + relY * relY;
        if (distSq > limit * limit) continue;
        if (obstacleCount === MAX_OBSTACLES && distSq >= maxObstacleDistSq) continue;
        const missionTarget =
          !bomber &&
          liningUp &&
          (obstacle.id === target.id ||
            (phase === "intercept" && obstacle.id === ship.dogfightTargetId));
        const isFlakCorvette = teamCode[index] !== shipTeam && obstacle.hullClass === "corvette";
        const pdRange = checkPd && teamCode[index] !== shipTeam ? getShipMaxPdRange(obstacle) : 0;
        const slot = obstacleCount < MAX_OBSTACLES ? obstacleCount++ : maxObstacleSlot;
        obsShip[slot] = obstacle;
        obsFlags[slot] = (capital ? OBS_FLAG_CAPITAL : 0) | (isFlakCorvette ? OBS_FLAG_FLAK : 0);
        obsRelX[slot] = relX;
        obsRelY[slot] = relY;
        obsVelX[slot] = velX[index];
        obsVelY[slot] = velY[index];
        obsDistSq[slot] = distSq;
        obsDist[slot] = Math.sqrt(distSq);
        const baseClearance =
          craftRadius +
          envRadii[index] +
          (missionTarget
            ? mosquito && capital
              ? MOSQUITO_HARD_EGRESS_DIST
              : 20
            : capital
              ? 95
              : 40);
        obsClearance[slot] = enemyCapitalBomber
          ? Math.max(baseClearance, bomberCapClearance)
          : baseClearance;
        obsHorizon[slot] = missionTarget ? (mosquito && capital ? 0.8 : 0.25) : 1;
        obsFlakDenialRadius[slot] = Math.max(0, flakRadius - obstacle.size * 3);
        obsFlakFear[slot] = 1;
        obsPdRange[slot] = pdRange;
        if (obstacleCount === MAX_OBSTACLES) {
          let bestMax = -1;
          let bestSlot = 0;
          for (let k = 0; k < MAX_OBSTACLES; k++) {
            const d = obsDistSq[k];
            if (d >= bestMax) {
              bestMax = d;
              bestSlot = k;
            }
          }
          maxObstacleDistSq = bestMax;
          maxObstacleSlot = bestSlot;
        }
      }
    } else {
      for (let index = 0; index < aliveShips.length; index++) {
        const candidate = aliveShips[index];
        if (!candidate.isAlive || candidate.isDocked || candidate.id === ship.id) continue;
        if (candidate.hullClass === "strike_craft") {
          if (candidate.team === ship.team) {
            const dx = candidate.pos[0] - shipX;
            const dy = candidate.pos[1] - shipY;
            if (Math.abs(dx) < FIGHTER_CLEARANCE && Math.abs(dy) < FIGHTER_CLEARANCE) {
              const distSq = dx * dx + dy * dy;
              if (
                distSq < fighterClearanceSq &&
                (peerCount < MAX_PEERS || distSq < maxPeerDistSq)
              ) {
                const distance = Math.sqrt(distSq);
                const slot = peerCount < MAX_PEERS ? peerCount++ : maxPeerSlot;
                if (distance < 1e-6) {
                  peerDirX[slot] = 0;
                  peerDirY[slot] = 0;
                } else {
                  peerDirX[slot] = dx / distance;
                  peerDirY[slot] = dy / distance;
                }
                peerDistSq[slot] = distSq;
                peerDist[slot] = distance;
                if (peerCount === MAX_PEERS) {
                  let bestMax = -1;
                  let bestSlot = 0;
                  for (let k = 0; k < MAX_PEERS; k++) {
                    const d = peerDistSq[k];
                    if (d >= bestMax) {
                      bestMax = d;
                      bestSlot = k;
                    }
                  }
                  maxPeerDistSq = bestMax;
                  maxPeerSlot = bestSlot;
                }
              }
            }
          }
          continue;
        }
        if (candidate.isDebris) continue;
        const obstacle = candidate;
        const relX = obstacle.pos[0] - shipX;
        const relY = obstacle.pos[1] - shipY;
        const flakRadius = flakThreatRadius(obstacle);
        const capital = isCapitalShip(obstacle);
        const enemyCapitalBomber = isTorpedoBomber(ship) && capital && obstacle.team !== ship.team;
        const limit = enemyCapitalBomber
          ? Math.max(flakRadius, 1400)
          : flakRadius > 800
            ? flakRadius
            : 800;
        const distSq = relX * relX + relY * relY;
        if (distSq > limit * limit) continue;
        if (obstacleCount === MAX_OBSTACLES && distSq >= maxObstacleDistSq) continue;
        const missionTarget =
          !bomber &&
          liningUp &&
          (obstacle.id === target.id ||
            (phase === "intercept" && obstacle.id === ship.dogfightTargetId));
        const isFlakCorvette = obstacle.team !== ship.team && obstacle.hullClass === "corvette";
        const pdRange = checkPd && obstacle.team !== ship.team ? getShipMaxPdRange(obstacle) : 0;
        const slot = obstacleCount < MAX_OBSTACLES ? obstacleCount++ : maxObstacleSlot;
        obsShip[slot] = obstacle;
        obsFlags[slot] = (capital ? OBS_FLAG_CAPITAL : 0) | (isFlakCorvette ? OBS_FLAG_FLAK : 0);
        obsRelX[slot] = relX;
        obsRelY[slot] = relY;
        obsVelX[slot] = obstacle.velocity[0];
        obsVelY[slot] = obstacle.velocity[1];
        obsDistSq[slot] = distSq;
        obsDist[slot] = Math.sqrt(distSq);
        const baseClearance =
          craftRadius +
          shieldEnvelopeRadius(obstacle) +
          (missionTarget
            ? mosquito && capital
              ? MOSQUITO_HARD_EGRESS_DIST
              : 20
            : capital
              ? 95
              : 40);
        obsClearance[slot] = enemyCapitalBomber ? Math.max(baseClearance, 1400) : baseClearance;
        obsHorizon[slot] = missionTarget ? (mosquito && capital ? 0.8 : 0.25) : 1;
        obsFlakDenialRadius[slot] = Math.max(0, flakRadius - obstacle.size * 3);
        obsFlakFear[slot] = 1;
        obsPdRange[slot] = pdRange;
        if (obstacleCount === MAX_OBSTACLES) {
          let bestMax = -1;
          let bestSlot = 0;
          for (let k = 0; k < MAX_OBSTACLES; k++) {
            const d = obsDistSq[k];
            if (d >= bestMax) {
              bestMax = d;
              bestSlot = k;
            }
          }
          maxObstacleDistSq = bestMax;
          maxObstacleSlot = bestSlot;
        }
      }
    }
    for (let i = 0; i < obstacleCount; i++) {
      if ((obsFlags[i] & OBS_FLAG_FLAK) !== 0) {
        obsFlakFear[i] = swarmFlakFear(ship, obsShip[i]!, aliveShips);
      }
    }
    let bestSector = ship.lastSelectedSector ?? 0;
    let maxScore = -Infinity;
    let maxDangerObserved = 0;
    const maxTurnHalf = ship.turnRate * 0.5;
    const minReachHeading = ship.heading - maxTurnHalf;
    const maxReachHeading = ship.heading + maxTurnHalf;
    const minReachCos = Math.cos(minReachHeading);
    const minReachSin = Math.sin(minReachHeading);
    const maxReachCos = Math.cos(maxReachHeading);
    const maxReachSin = Math.sin(maxReachHeading);
    const lastSelected = ship.lastSelectedSector;
    const lastSelectedRow =
      lastSelected !== undefined && lastSelected >= 0 && lastSelected < SECTORS
        ? lastSelected * SECTORS
        : -1;
    const interestWeight = isDamaged ? 0.6 : 1.2;
    const dangerWeight = isDamaged ? 3.5 : 2.2;
    const isRecoverPhase = phase === "recover";
    const attackFlakSafe =
      phase === "attack" && !isDamaged && !this.isUnderSeriousDanger(ship, threats.length);
    for (let k = 0; k < SECTORS; k++) {
      const sectorAngle = SECTOR_ANGLES[k];
      const angleDelta = normalizeAngle(sectorAngle - ship.heading);
      let candidateX: number;
      let candidateY: number;
      if (angleDelta < -maxTurnHalf) {
        candidateX = minReachCos;
        candidateY = minReachSin;
      } else if (angleDelta > maxTurnHalf) {
        candidateX = maxReachCos;
        candidateY = maxReachSin;
      } else {
        candidateX = SECTOR_COS[k];
        candidateY = SECTOR_SIN[k];
      }
      const velocityX = candidateX * candidateSpeed;
      const velocityY = candidateY * candidateSpeed;
      // Recovery values the eventual sanctuary bearing even when it requires a full turn.
      const interestScore = isRecoverPhase
        ? SECTOR_COS[k] * intentDirX + SECTOR_SIN[k] * intentDirY
        : candidateX * intentDirX + candidateY * intentDirY;
      let dangerScore = 0;
      for (let i = 0; i < projectileThreatCount; i++) {
        const p = this.projectileThreatPool[i];
        const ux = velocityX - p.vx;
        const uy = velocityY - p.vy;
        const uSq = ux * ux + uy * uy + 1e-4;
        const horizon = p.horizon;
        const tStar = clamp(-(p.rx * ux + p.ry * uy) / uSq, 0, horizon);
        const rx = p.rx + ux * tStar;
        const ry = p.ry + uy * tStar;
        const dStar = Math.sqrt(rx * rx + ry * ry);
        if (tStar > 0.04 && dStar < projectileMargin) {
          const missileDanger =
            ((projectileMargin - dStar) / projectileMargin) * (1 - tStar / horizon) * 4.5;
          dangerScore += missileDanger;
        }
      }
      for (let i = 0; i < obstacleCount; i++) {
        const relX = obsRelX[i];
        const relY = obsRelY[i];
        const vx = obsVelX[i] - velocityX;
        const vy = obsVelY[i] - velocityY;
        const horizon = obsHorizon[i];
        const t = clamp(-(relX * vx + relY * vy) / Math.max(1, vx * vx + vy * vy), 0, horizon);
        const dx = relX + vx * t;
        const dy = relY + vy * t;
        const distance = t === 0 ? obsDist[i] : Math.sqrt(dx * dx + dy * dy);
        const clearance = obsClearance[i];
        const flags = obsFlags[i];
        if (distance < clearance)
          dangerScore += ((flags & OBS_FLAG_CAPITAL) !== 0 ? 14 : 6) * (1 - distance / clearance);
        const pdRange = obsPdRange[i];
        if (distance < pdRange) dangerScore += 3 * (1 - distance / pdRange);
        if ((flags & OBS_FLAG_FLAK) !== 0 && distance < obsFlakDenialRadius[i]) {
          const flakWeight = attackFlakSafe ? 0.4 : 8;
          dangerScore += flakWeight * obsFlakFear[i] * (1 - distance / obsFlakDenialRadius[i]);
        }
      }
      if (dangerScore > maxDangerObserved) maxDangerObserved = dangerScore;
      let congestionScore = 0;
      for (let i = 0; i < peerCount; i++) {
        const headingTowardPeer = candidateX * peerDirX[i] + candidateY * peerDirY[i];
        if (headingTowardPeer > 0)
          congestionScore += headingTowardPeer * (1 - peerDist[i] / FIGHTER_CLEARANCE) * 1.8;
      }
      let flickerPenalty = 0;
      if (lastSelectedRow >= 0) {
        flickerPenalty = SECTOR_FLICKER_PENALTY[lastSelectedRow + k];
      } else if (lastSelected !== undefined) {
        const prevAngle = (lastSelected * 2 * Math.PI) / SECTORS;
        const angleDiff = normalizeAngle(sectorAngle - prevAngle);
        flickerPenalty = 0.35 * (1 - Math.cos(angleDiff));
      }
      const score =
        interestScore * interestWeight -
        dangerScore * dangerWeight -
        congestionScore -
        flickerPenalty;
      if (score > maxScore) {
        maxScore = score;
        bestSector = k;
      }
    }
    // Commitment is tier-specific; mission phase changes still break the hold.
    const hold =
      previous?.evasive &&
      previous.phase === phase &&
      timeElapsed - previous.committedAt < tactics.hold;
    if (hold && ship.lastSelectedSector !== undefined) bestSector = ship.lastSelectedSector;
    const changed = ship.lastSelectedSector !== bestSector || previous?.phase !== phase;
    ship.lastSelectedSector = bestSector;
    const finalHeading = (bestSector * 2 * Math.PI) / SECTORS;
    const speed =
      maxDangerObserved > 0.4 ||
      Math.hypot(avoidX, avoidY) > 1 ||
      phase === "attack" ||
      phase === "egress" ||
      phase === "intercept" ||
      phase === "recover"
        ? attackSpeed
        : Math.min(
            ship.maxSpeed * 0.7,
            Math.hypot(shipX - intentTargetX, shipY - intentTargetY) * 1.5,
          );
    const decision = {
      tick,
      phase,
      heading: finalHeading,
      speed,
      committedAt: changed ? timeElapsed : (previous?.committedAt ?? timeElapsed),
      evaluatedAt: timeElapsed,
      evasive: Boolean(hold) || maxDangerObserved > 0.4,
    };
    ship.evasionUntil = decision.evasive ? decision.committedAt + tactics.hold : undefined;
    this.steering.set(ship, decision);
    return decision;
  }
}
