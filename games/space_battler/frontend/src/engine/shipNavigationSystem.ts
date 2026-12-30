import type { GroupOrder, ShipState, Vector2 } from "../types/combat";
import { arenaAnticipation } from "./arenaBoundary";
import { moveCarrierLaunch } from "./carrierHangar";
import { type CrewVeterancy, crewDecisionPeriod } from "./crewVeterancy";
import type { FighterMissionSystem } from "./fighterMissionSystem";
import { friendlyShieldRecoveryDirection } from "./fighterRecovery";
import { capitalFinishPriority, damagedTargetPriority, squadFocusPriority } from "./fireControl";
import {
  clampLateralVelocity,
  emergencySkirmishBreakout,
  mapObstacleAvoidanceVelocity,
} from "./flightBehaviors";
import {
  activeArenaRadius,
  arenaVelocity,
  capitalIntent,
  corvetteWolfpack,
  debrisAvoidanceVelocity,
  escortVelocity,
  fleetReturnVelocity,
  limitVelocity,
  missileObstacleCoverVelocity,
  obstacleFlankingVelocity,
  rescueRouteRisk,
  scoutVelocity,
  separation,
  spinalEscape,
  supportVelocity,
  tenderRescueTarget,
  withinPursuitTheater,
} from "./flightControl";
import type { RangePhase } from "./flightCycles";
import { hostileFlakThreats, isCombatAlive } from "./flightThreats";
import {
  clamp,
  compareById,
  normalizeAngle,
  vecAdd,
  vecDistance,
  vecDot,
  vecNormalize,
  vecScale,
  vecSub,
} from "./math2d";
import { blendMediumSquadVelocity } from "./mediumSquadSystem";
import {
  EW_JAM_RADIUS,
  EW_JAM_RADIUS_SQ,
  isJammedByEnemyEw,
  type NavigationContext,
  navigationContext,
  navigationSpatialScale,
  tacticalDensity,
  tacticalSupportRadius,
} from "./navigationContext";
import { obstacleCourseCorrection } from "./obstacleNavigation";
import { GRID_FLAG_CAPITAL } from "./separationSpatialGrid";
import { activeShieldRadius, isCapitalShip, shieldEnvelopeRadius } from "./shieldGeometry";
import { SHIP_DOCTRINES } from "./shipDoctrines";
import { CORVETTE_FLAK_THREAT_RADIUS, flakThreatRadius, HULL_PROFILES } from "./shipProfiles";
import type { ClientCombatSimulation } from "./simulation";
import { resolveGroupOrder } from "./teamCommandLayer";
import type { TeamIntel } from "./teamIntel";

// The denial band keeps three hull radii of clearance; threat awareness keeps six.
export const FLAK_DENIAL_RADIUS = CORVETTE_FLAK_THREAT_RADIUS - HULL_PROFILES.corvette.size * 3;
export const FLAK_THREAT_RANGE = CORVETTE_FLAK_THREAT_RADIUS;

export { hostileFlakThreats };

const fighterDecisions = new WeakMap<
  ShipState,
  {
    tick: number;
    nextAt: number;
    targetTick?: number;
    target?: ShipState | null;
    wingTargetId?: string | null;
  }
>();

const obstacleDecisions = new WeakMap<ShipState, { tick: number; correction: number }>();

const NON_FIGHTER_TARGET_STAGGER = 4;
const STRIKE_STEERING_CADENCE = 3;
const HARMONIC_RENDEZVOUS_GAP = 320;

function harmonicRendezvousDistance(
  a: ShipState,
  b: ShipState,
  gapScale = 1,
): number {
  return shieldEnvelopeRadius(a) + shieldEnvelopeRadius(b) + HARMONIC_RENDEZVOUS_GAP * gapScale;
}

interface CachedStrikeSteering {
  tick: number;
  timeElapsed: number;
  phase: ShipState["fighterPhase"];
  targetId: string | null;
  targetHeading: number;
  desiredSpeed: number;
  hasThrusterVelocity: boolean;
  thrusterVx: number;
  thrusterVy: number;
  flankOrCover: boolean;
}

const strikeSteeringCache = new WeakMap<ShipState, CachedStrikeSteering>();
const strikeThrusterScratch: Vector2 = [0, 0];

const GIANT_TURN_HOLD_S = 2.0;
const GIANT_TURN_DEADBAND = 0.025;
const GIANT_TURN_ENTER_DEADBAND = 0.05;
const GIANT_TURN_REVERSE_OVERRIDE = 0.55;
const GIANT_TURN_WRAP_LOCK = Math.PI - 0.35;

interface GiantTurnState {
  dir: -1 | 0 | 1;
  committedAt: number;
  lastTime: number;
}

const giantTurnStates = new WeakMap<ShipState, GiantTurnState>();

function isGiantShip(ship: ShipState): boolean {
  return (
    ship.hullClass === "dreadnought" ||
    ship.hullModel === "human_obereg_giant" ||
    ship.hullModel === "alien_monolith_giant"
  );
}

/**
 * Hysteresis + minimum hold cooldown for Giant/dreadnought turn direction so
 * small bearing jitter, 5 Hz obstacle toggles, and ±π wrap-arounds do not
 * cause rapid left/right steering reversals.
 */
function applyGiantTurnHysteresis(ship: ShipState, angleDiff: number, time: number): number {
  let state = giantTurnStates.get(ship);
  if (!state || time < state.lastTime) {
    state = { dir: 0, committedAt: time - GIANT_TURN_HOLD_S, lastTime: time };
    giantTurnStates.set(ship, state);
  }
  state.lastTime = time;
  const absDiff = Math.abs(angleDiff);
  if (state.dir !== 0 && absDiff > GIANT_TURN_WRAP_LOCK && Math.sign(angleDiff) !== state.dir) {
    return angleDiff + state.dir * 2 * Math.PI;
  }
  const holdExpired = time - state.committedAt >= GIANT_TURN_HOLD_S;
  if (absDiff <= GIANT_TURN_DEADBAND) {
    if (holdExpired) state.dir = 0;
    return 0;
  }
  const wantedDir: -1 | 1 = angleDiff > 0 ? 1 : -1;
  if (state.dir === 0) {
    if (absDiff < GIANT_TURN_ENTER_DEADBAND) return 0;
    state.dir = wantedDir;
    state.committedAt = time;
    return angleDiff;
  }
  if (wantedDir === state.dir) return angleDiff;
  if (holdExpired) {
    if (absDiff < GIANT_TURN_ENTER_DEADBAND) {
      state.dir = 0;
      return 0;
    }
    state.dir = wantedDir;
    state.committedAt = time;
    return angleDiff;
  }
  if (absDiff >= GIANT_TURN_REVERSE_OVERRIDE) {
    state.dir = wantedDir;
    state.committedAt = time;
    return angleDiff;
  }
  return 0;
}

function shipPhaseHash(id: string): number {
  let seed = 2166136261;
  for (let i = 0; i < id.length; i++) seed = Math.imul(seed ^ id.charCodeAt(i), 16777619);
  seed = Math.imul(seed ^ (seed >>> 16), 0x85ebca6b);
  seed = Math.imul(seed ^ (seed >>> 13), 0xc2b2ae35);
  return (seed ^ (seed >>> 16)) >>> 0;
}

/**
 * After the initial immediate decision, FNV-1a hashes each ship ID and Murmur3
 * mixing produces a stable phase offset. This deterministically spreads tactical
 * decisions across the 60 physics frames per second, avoiding synchronized CPU
 * spikes on frames 0 or 30 while preserving each pilot's decision cadence.
 */
export function fighterTacticalTick(
  ship: ShipState,
  time: number,
  ships: ShipState[],
  tier: CrewVeterancy = "pilot",
): number {
  let state = fighterDecisions.get(ship);
  if (!state) {
    state = { tick: 0, nextAt: time };
    fighterDecisions.set(ship, state);
  }
  if (time + 1e-9 >= state.nextAt) {
    let combat = ship.fighterPhase === "attack" || ship.fighterPhase === "intercept";
    if (!combat) {
      const ctx = navigationContext(ships);
      const thresholdSq = FLAK_THREAT_RANGE * FLAK_THREAT_RANGE;
      if (ctx && ctx.separationGrid.ships === ships && ships.length > 48) {
        const grid = ctx.separationGrid;
        grid.queryCoords(ship.pos[0], ship.pos[1], FLAK_THREAT_RANGE);
        for (
          let index = grid.nextIndex(0);
          index < ships.length;
          index = grid.nextIndex(index + 1)
        ) {
          const enemy = ships[index];
          if (!isCombatAlive(enemy) || enemy.team === ship.team) continue;
          const dx = enemy.pos[0] - ship.pos[0];
          const dy = enemy.pos[1] - ship.pos[1];
          if (dx * dx + dy * dy <= thresholdSq) {
            combat = true;
            break;
          }
        }
      } else {
        const enemies = ctx?.teamEnemies.get(ship.team) ?? ships;
        for (const enemy of enemies) {
          if (!isCombatAlive(enemy) || enemy.team === ship.team) continue;
          const dx = enemy.pos[0] - ship.pos[0];
          const dy = enemy.pos[1] - ship.pos[1];
          if (dx * dx + dy * dy <= thresholdSq) {
            combat = true;
            break;
          }
        }
      }
    }
    const period = crewDecisionPeriod(tier, combat);
    const offset = shipPhaseHash(ship.id) / 4294967296;
    state.tick++;
    state.nextAt = (Math.floor(time / period - offset + 1e-9) + 1 + offset) * period;
  }
  return state.tick;
}

/** Pair-relative clearance remains stable when either hull or haven umbrella changes. */
function shieldClearanceScale(a: ShipState, b: ShipState): number {
  const stockRadius = (ship: ShipState) =>
    shieldEnvelopeRadius({ hullClass: ship.hullClass, size: HULL_PROFILES[ship.hullClass].size });
  return (shieldEnvelopeRadius(a) + shieldEnvelopeRadius(b)) / (stockRadius(a) + stockRadius(b));
}

/** Aim beyond the tangent contact, preserving momentum past the shield flank. */
export function fighterShieldWaypoint(
  ship: ShipState,
  capital: ShipState,
  side: number,
  attack = false,
): Vector2 {
  const clearance = shieldEnvelopeRadius(capital) + shieldEnvelopeRadius(ship);
  // The haven is already in clearance; maneuvering margins scale with the craft itself.
  const scale = ship.size / HULL_PROFILES[ship.hullClass].size;
  const radius = clearance + (attack ? 20 : 95) * scale;
  const offset = vecSub(ship.pos, capital.pos);
  const distance = vecDistance([0, 0], offset);
  const outward =
    distance > 1e-6
      ? vecScale(offset, 1 / distance)
      : ([-Math.cos(ship.heading), -Math.sin(ship.heading)] as Vector2);
  const normal: Vector2 = [-outward[1] * side, outward[0] * side];
  if (distance <= radius)
    return vecAdd(
      capital.pos,
      vecAdd(vecScale(outward, radius + 60 * scale), vecScale(normal, 300 * scale)),
    );
  const contact = vecAdd(
    capital.pos,
    vecAdd(
      vecScale(outward, (radius * radius) / distance),
      vecScale(normal, radius * Math.sqrt(1 - (radius / distance) ** 2)),
    ),
  );
  return vecAdd(
    contact,
    vecScale(vecNormalize(vecSub(contact, ship.pos)), Math.max(240 * scale, radius * 1.15)),
  );
}

export function findNavigationTarget(
  ship: ShipState,
  order: GroupOrder,
  aliveShips: ShipState[],
  previousTargetId?: string,
  wingTargetId?: string | null,
  navContext?: NavigationContext,
  teamIntel?: TeamIntel,
  focusTargetId?: string | null,
): ShipState | null {
  if (ship.hullClass === "strike_craft") {
    const decision = fighterDecisions.get(ship);
    if (focusTargetId) {
      const ctx = navContext ?? navigationContext(aliveShips);
      const focus = ctx?.byId.get(focusTargetId);
      if (
        focus &&
        focus.team !== ship.team &&
        isCombatAlive(focus) &&
        (!teamIntel || teamIntel.isKnown(ship.team, focus)) &&
        safeNavigationTarget(focus, aliveShips, ctx) &&
        withinPursuitTheater(ship, focus, aliveShips)
      ) {
        const dx = focus.pos[0] - ship.pos[0];
        const dy = focus.pos[1] - ship.pos[1];
        if (dx * dx + dy * dy <= 5000 * 5000) {
          if (decision) {
            decision.target = focus;
            decision.targetTick = decision.tick;
            decision.wingTargetId = wingTargetId;
          }
          return focus;
        }
      }
    }
    if (
      decision &&
      decision.targetTick === decision.tick &&
      decision.wingTargetId === wingTargetId &&
      decision.target &&
      decision.target.team !== ship.team &&
      isCombatAlive(decision.target) &&
      (!teamIntel || teamIntel.isKnown(ship.team, decision.target))
    ) {
      const ctx = navContext ?? navigationContext(aliveShips);
      if (
        (ctx
          ? ctx.byId.get(decision.target.id) === decision.target
          : aliveShips.includes(decision.target)) &&
        withinPursuitTheater(ship, decision.target, aliveShips)
      )
        return decision.target;
    }
    const target = selectNavigationTarget(
      ship,
      order,
      aliveShips,
      previousTargetId,
      wingTargetId,
      navContext,
      teamIntel,
    );
    if (decision) {
      decision.target = target;
      decision.targetTick = decision.tick;
      decision.wingTargetId = wingTargetId;
    }
    return target;
  }
  const context = navContext ?? navigationContext(aliveShips);
  if (focusTargetId) {
    const focus = context?.byId.get(focusTargetId);
    if (
      focus &&
      focus.team !== ship.team &&
      isCombatAlive(focus) &&
      (!teamIntel || teamIntel.isKnown(ship.team, focus)) &&
      withinPursuitTheater(ship, focus, aliveShips)
    ) {
      const dx = focus.pos[0] - ship.pos[0];
      const dy = focus.pos[1] - ship.pos[1];
      // Soft B2: only hard-override to focus when it's in local decision range.
      if (dx * dx + dy * dy <= 3500 * 3500) return focus;
    }
  }
  const squadMember = context?.mediumSquads.get(ship);
  if (squadMember && squadMember.slotIndex > 0) {
    const leader = squadMember.leader;
    if (
      isCombatAlive(leader) &&
      context?.byId.get(leader.id) === leader &&
      leader.navigationTargetId
    ) {
      const leaderTarget = context.byId.get(leader.navigationTargetId);
      if (
        leaderTarget &&
        isCombatAlive(leaderTarget) &&
        (leaderTarget.team === ship.team ||
          !teamIntel ||
          teamIntel.isKnown(ship.team, leaderTarget)) &&
        withinPursuitTheater(ship, leaderTarget, aliveShips)
      ) {
        return leaderTarget;
      }
    }
  }
  if (context?.persistentCache) {
    const cached = context.cache.nonFighterTargets.get(ship);
    const refreshTick =
      cached &&
      cached.tick !== context.tick &&
      (context.tick + shipPhaseHash(ship.id)) % NON_FIGHTER_TARGET_STAGGER === 0;
    if (
      cached &&
      !refreshTick &&
      context.tick - cached.tick < NON_FIGHTER_TARGET_STAGGER &&
      cached.fleetSignature === context.fleetSignature &&
      cached.orderPriority === order.priority &&
      cached.orderStance === order.stance &&
      (cached.target === null ||
        (context.byId.get(cached.target.id) === cached.target &&
          isCombatAlive(cached.target) &&
          (!teamIntel || teamIntel.isKnown(ship.team, cached.target)) &&
          withinPursuitTheater(ship, cached.target, aliveShips)))
    ) {
      return cached.target;
    }
    const target = selectNavigationTarget(
      ship,
      order,
      aliveShips,
      previousTargetId,
      wingTargetId,
      context,
      teamIntel,
    );
    context.cache.nonFighterTargets.set(ship, {
      tick: context.tick,
      fleetSignature: context.fleetSignature,
      orderPriority: order.priority,
      orderStance: order.stance,
      target,
    });
    return target;
  }
  return selectNavigationTarget(
    ship,
    order,
    aliveShips,
    previousTargetId,
    wingTargetId,
    navContext,
    teamIntel,
  );
}

const candidatesScratch: ShipState[] = [];
const coarseClusterScratch: Vector2 = [0, 0];
const laneClusterScratch: Vector2 = [0, 0];

function selectNavigationTarget(
  ship: ShipState,
  order: GroupOrder,
  aliveShips: ShipState[],
  previousTargetId?: string,
  wingTargetId?: string | null,
  navContext?: NavigationContext,
  teamIntel?: TeamIntel,
): ShipState | null {
  const fighter = ship.hullClass === "strike_craft";
  const context = navContext ?? navigationContext(aliveShips);
  const enemies = context?.teamEnemies.get(ship.team) ?? aliveShips;
  // Only corvette pursuit needs allied defense anchors; other hulls only inspect enemies.
  const pursuitShips = ship.hullClass === "corvette" ? aliveShips : enemies;
  const combatCapital =
    ship.hullClass === "dreadnought" ||
    ship.hullClass === "battleship" ||
    ship.hullClass === "cruiser";
  const spatialScale = navigationSpatialScale(ship, context);
  let range = 360 * spatialScale;
  let mainGun: ShipState["turrets"][number] | undefined;
  for (const turret of ship.turrets) {
    range = Math.max(range, turret.weapon.range);
    if (!mainGun && (turret.isSpinalGimbal || turret.weapon.weaponType === "missile"))
      mainGun = turret;
  }
  const rangeSquared = range * range;
  let hasNonFighterEnemy = false;
  if (!fighter && ship.hullClass !== "corvette") {
    if (context && !teamIntel) {
      hasNonFighterEnemy = context.hasNonFighterEnemy(ship.team);
    } else {
      for (const enemy of enemies) {
        if (
          enemy.team !== ship.team &&
          isCombatAlive(enemy) &&
          enemy.hullClass !== "strike_craft" &&
          (!teamIntel || teamIntel.isKnown(ship.team, enemy))
        ) {
          hasNonFighterEnemy = true;
          break;
        }
      }
    }
  }
  // O(1) fast path: for strike craft (never in a corvette pack), a valid safe wingTarget
  // is guaranteed to survive filtering and win unconditionally over `best`.
  if (fighter && wingTargetId && context) {
    const wt = context.byId.get(wingTargetId);
    if (
      wt &&
      wt.team !== ship.team &&
      (!teamIntel || teamIntel.isKnown(ship.team, wt)) &&
      navigationCandidate(ship, wt, pursuitShips, hasNonFighterEnemy) &&
      safeNavigationTarget(wt, aliveShips, context)
    ) {
      return wt;
    }
  }
  const capitalPriority =
    ship.hullClass === "carrier" ||
    ship.hullClass === "battleship" ||
    ship.hullClass === "dreadnought" ||
    ship.hullClass === "missile_frigate" ||
    ship.hullClass === "cruiser" ||
    order.priority === "capitals";
  const coordinated =
    ship.hullClass === "corvette" ||
    ship.hullClass === "missile_frigate" ||
    ship.hullClass === "cruiser";
  // Global preferences must be known before scoring; this metadata pass retains no candidates.
  const candidates = candidatesScratch;
  candidates.length = 0;
  let hasSafeTarget = false;
  let hasCapital = false;
  let hasCraft = false;
  let hasCloseCapitalThreat = false;
  const enemyCapitals = context?.teamEnemyCapitals.get(ship.team);
  if (
    context &&
    !coordinated &&
    enemyCapitals &&
    enemyCapitals.length > 0 &&
    (capitalPriority || (fighter && order.priority !== "strike_craft"))
  ) {
    for (let i = 0; i < enemyCapitals.length; i++) {
      const enemy = enemyCapitals[i];
      if (teamIntel && !teamIntel.isKnown(ship.team, enemy)) continue;
      if (!navigationCandidate(ship, enemy, pursuitShips, hasNonFighterEnemy)) continue;
      const safe = !fighter || safeNavigationTarget(enemy, aliveShips, context);
      if (fighter && !safe) continue;
      hasSafeTarget = true;
      hasCapital = true;
      candidates.push(enemy);
      hasCloseCapitalThreat ||=
        combatCapital &&
        closeNavigationThreat(enemy, rangeSquared, navigationDistanceSquared(ship, enemy));
    }
    const allTenders = context.hulls.get("tender");
    if (allTenders) {
      for (let i = 0; i < allTenders.length; i++) {
        const enemy = allTenders[i];
        if (enemy.team === ship.team) continue;
        if (teamIntel && !teamIntel.isKnown(ship.team, enemy)) continue;
        if (!navigationCandidate(ship, enemy, pursuitShips, hasNonFighterEnemy)) continue;
        const safe = !fighter || safeNavigationTarget(enemy, aliveShips, context);
        if (fighter && !safe) continue;
        hasSafeTarget = true;
        candidates.push(enemy);
        hasCloseCapitalThreat ||=
          combatCapital &&
          closeNavigationThreat(enemy, rangeSquared, navigationDistanceSquared(ship, enemy));
      }
    }
  }
  if (
    candidates.length === 0 &&
    fighter &&
    enemies.length > 48 &&
    context &&
    context.separationGrid.ships === aliveShips &&
    (!enemyCapitals || enemyCapitals.length === 0 || order.priority === "strike_craft")
  ) {
    const grid = context.separationGrid;
    grid.query(ship, 768);
    for (
      let index = grid.nextIndex(0);
      index < aliveShips.length;
      index = grid.nextIndex(index + 1)
    ) {
      const enemy = aliveShips[index];
      if (enemy.team === ship.team) continue;
      if (teamIntel && !teamIntel.isKnown(ship.team, enemy)) continue;
      if (!navigationCandidate(ship, enemy, pursuitShips, hasNonFighterEnemy)) continue;
      const safe = safeNavigationTarget(enemy, aliveShips, context);
      if (safe && !hasSafeTarget) {
        hasSafeTarget = true;
        hasCapital = false;
        hasCraft = false;
        hasCloseCapitalThreat = false;
        candidates.length = 0;
      }
      if (hasSafeTarget && !safe) continue;
      candidates.push(enemy);
      hasCapital ||= isCapitalShip(enemy);
      hasCraft ||= enemy.hullClass === "strike_craft" || enemy.hullClass === "corvette";
      if (candidates.length >= 32) break;
    }
  }
  if (candidates.length === 0) {
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (teamIntel && enemy.team !== ship.team && !teamIntel.isKnown(ship.team, enemy)) continue;
      if (!navigationCandidate(ship, enemy, pursuitShips, hasNonFighterEnemy)) continue;
      const safe = !fighter || safeNavigationTarget(enemy, aliveShips, context);
      if (safe && !hasSafeTarget) {
        hasSafeTarget = true;
        hasCapital = false;
        hasCraft = false;
        hasCloseCapitalThreat = false;
        candidates.length = 0;
      }
      if (hasSafeTarget && !safe) continue;
      candidates.push(enemy);
      hasCapital ||= isCapitalShip(enemy);
      hasCraft ||= enemy.hullClass === "strike_craft" || enemy.hullClass === "corvette";
      hasCloseCapitalThreat ||=
        combatCapital &&
        closeNavigationThreat(enemy, rangeSquared, navigationDistanceSquared(ship, enemy));
    }
  }
  const previousId = previousTargetId ?? ship.maneuverTargetId;
  const preferCapital =
    hasCapital && (capitalPriority || (fighter && order.priority !== "strike_craft"));
  const preferCraft = !capitalPriority && order.priority === "strike_craft" && hasCraft;
  const pack = ship.hullClass === "corvette" ? corvetteWolfpack(ship, aliveShips) : undefined;
  const hunter = pack?.[0] ?? ship;
  const localEngagementRadius = Math.min(1000 * spatialScale, Math.max(600 * spatialScale, range));
  const packEngagementRadius = tacticalSupportRadius(hunter) * 1.5;
  const localEngagementRadiusSquared = localEngagementRadius ** 2;
  const packEngagementRadiusSquared = packEngagementRadius ** 2;
  let localBest: ShipState | null = null;
  let localRank = Infinity;
  let localDistanceSquared = Infinity;
  let localPrevious: ShipState | null = null;
  let localPreviousRank = Infinity;
  let localPreviousDistSq = Infinity;
  let wingTarget: ShipState | null = null;
  let firedTarget: ShipState | null = null;
  let best: ShipState | null = null;
  let bestScore = -Infinity;
  let previous: ShipState | null = null;
  let previousScore = -Infinity;
  let previousDistanceSquared = Infinity;
  const flagship =
    order.priority === "screen_and_defend" && ship.flagshipId
      ? (context?.byId.get(ship.flagshipId) ?? aliveShips.find((s) => s.id === ship.flagshipId))
      : undefined;
  const anchor = flagship?.isAlive ? flagship : ship;
  for (let ci = 0; ci < candidates.length; ci++) {
    const enemy = candidates[ci];
    if (!pack) {
      if (fighter && enemy.id === wingTargetId && !wingTarget) wingTarget = enemy;
      if (preferCraft && enemy.hullClass !== "strike_craft" && enemy.hullClass !== "corvette")
        continue;
      if (preferCapital && !isCapitalShip(enemy) && enemy.hullClass !== "tender") {
        if (!coordinated) continue;
        if (navigationDistanceSquared(hunter, enemy) > localEngagementRadiusSquared) continue;
        if (enemy.id !== previousId) {
          const iso = context
            ? (context.isolated.get(enemy) ??
              (tacticalDensity(enemy, aliveShips).get(enemy.team) ?? 1) <= 2)
            : (tacticalDensity(enemy, aliveShips).get(enemy.team) ?? 1) <= 2;
          if (!iso) continue;
        }
      }
    }
    let assignments =
      context?.count(context.navigationAssignments, ship, enemy.id, ship.navigationTargetId) ?? 0;
    if (!context)
      for (const peer of aliveShips) {
        if (
          peer.id !== ship.id &&
          isCombatAlive(peer) &&
          peer.team === ship.team &&
          peer.groupId === ship.groupId &&
          peer.navigationTargetId === enemy.id
        )
          assignments++;
      }
    const density = coordinated ? tacticalDensity(enemy, aliveShips) : undefined;
    const defenders = density?.get(enemy.team) ?? 1;
    const isolated = coordinated && (context?.isolated.get(enemy) ?? defenders <= 2);
    const hunterDistanceSquared = navigationDistanceSquared(hunter, enemy);
    const local = hunterDistanceSquared <= localEngagementRadiusSquared;
    const forceWeight =
      coordinated && local ? clamp((density?.get(ship.team) ?? 0) / defenders - 1, -1, 1) * 1.5 : 0;
    const isolationWeight = isolated && local ? 3 : 0;
    if (pack) {
      const distanceSquared = hunterDistanceSquared;
      if (
        distanceSquared <= packEngagementRadiusSquared &&
        withinPursuitTheater(hunter, enemy, aliveShips)
      ) {
        let baseRank = Infinity;
        if (enemy.hullClass === "corvette") baseRank = 0;
        else if (pack.length >= 2 && enemy.hullClass === "strike_craft" && isolated) baseRank = 1;
        else if (enemy.hullClass !== "strike_craft") baseRank = 2;
        if (teamIntel && !teamIntel.isSpotted(ship.team, enemy)) baseRank += 4;
        baseRank -= isolationWeight + forceWeight;
        const rank = baseRank + Math.max(0, assignments - 3) * 4;
        if (baseRank < Infinity && enemy.id === previousId) {
          localPrevious = enemy;
          localPreviousRank = baseRank;
          localPreviousDistSq = distanceSquared;
        }
        if (
          rank < Infinity &&
          (rank < localRank ||
            (rank === localRank &&
              (distanceSquared < localDistanceSquared ||
                (distanceSquared === localDistanceSquared &&
                  localBest &&
                  compareById(enemy, localBest) < 0))))
        ) {
          localBest = enemy;
          localRank = rank;
          localDistanceSquared = distanceSquared;
        }
      }
    }
    if (fighter && enemy.id === wingTargetId && !wingTarget) wingTarget = enemy;
    if (
      preferCapital &&
      !isCapitalShip(enemy) &&
      enemy.hullClass !== "tender" &&
      !(coordinated && local && (isolated || enemy.id === previousId))
    )
      continue;
    if (preferCraft && enemy.hullClass !== "strike_craft" && enemy.hullClass !== "corvette")
      continue;
    const weaponDistanceSquared =
      hunter === ship ? hunterDistanceSquared : navigationDistanceSquared(ship, enemy);
    const weaponDistance = Math.sqrt(weaponDistanceSquared);
    const distance =
      anchor === ship ? weaponDistance : Math.sqrt(navigationDistanceSquared(anchor, enemy));
    const beyondRange = Math.max(0, weaponDistance / range - 1.15);
    const distancePenalty = combatCapital
      ? beyondRange * 6 + (hasCloseCapitalThreat && beyondRange > 0 ? 8 : 0)
      : 0;
    const nearby = clamp(2 - distance / range, 0, 1);
    const finishPriority = capitalFinishPriority(ship, enemy, aliveShips);
    const focusPriority =
      isolationWeight > 0 && assignments < 4 ? assignments * 0.6 : squadFocusPriority(assignments);
    let ewUmbrellaBonus = 0;
    if (fighter && context && context.ewCount > 0 && (ship.team === 0 || ship.team === 1)) {
      const alliedEw = context.ewByTeam[ship.team];
      for (let ei = 0; ei < alliedEw.length; ei++) {
        const ew = alliedEw[ei];
        const edx = enemy.pos[0] - ew.pos[0];
        const edy = enemy.pos[1] - ew.pos[1];
        const eDistSq = edx * edx + edy * edy;
        if (eDistSq <= EW_JAM_RADIUS_SQ) {
          ewUmbrellaBonus = 0.75;
          break;
        }
        if (eDistSq < 850 * 850) {
          const bonus = 0.75 * (1 - (Math.sqrt(eDistSq) - EW_JAM_RADIUS) / (850 - EW_JAM_RADIUS));
          if (bonus > ewUmbrellaBonus) ewUmbrellaBonus = bonus;
        }
      }
    }
    const score =
      (-distance / range) * 2 +
      nearby * damagedTargetPriority(enemy) +
      finishPriority +
      isolationWeight +
      forceWeight +
      ewUmbrellaBonus +
      // Saturated focus squads must not send a capital through the hostile front line.
      (finishPriority > 0
        ? 0
        : hasCloseCapitalThreat && closeNavigationThreat(enemy, rangeSquared, weaponDistanceSquared)
          ? Math.max(-2, focusPriority) + 2
          : focusPriority) +
      (enemy.id === previousId ? 0.45 : 0) +
      (teamIntel && !teamIntel.isSpotted(ship.team, enemy) ? -3 : 0) +
      (ship.hullClass === "scout" && enemy.hullClass === "ew_frigate" ? -6 : 0) -
      distancePenalty;
    if (!best || score > bestScore) {
      best = enemy;
      bestScore = score;
    }
    if (!previous && enemy.id === previousId) {
      previous = enemy;
      previousScore = score;
      previousDistanceSquared = weaponDistanceSquared;
    }
    if (
      capitalPriority &&
      !firedTarget &&
      enemy.id === mainGun?.currentTargetId &&
      mainGun.sideTargetId !== enemy.id &&
      (!combatCapital || enemy.id === previousId) &&
      (!hasCloseCapitalThreat || weaponDistanceSquared <= rangeSquared) &&
      mainGun.lastFiredTime !== undefined &&
      mainGun.lastFiredTime !==
        (ship.hullClass === "missile_frigate"
          ? ship.skirmishCycle?.lastSalvoShot
          : (ship.broadsideCycle?.lastShot ?? ship.lastManeuverShot))
    )
      firedTarget = enemy;
  }
  if (localBest) {
    if (
      localPrevious &&
      localPrevious !== localBest &&
      (!teamIntel ||
        teamIntel.isSpotted(ship.team, localPrevious) ||
        !teamIntel.isSpotted(ship.team, localBest)) &&
      localRank >= localPreviousRank - 3.5 &&
      (localRank > localPreviousRank || localDistanceSquared >= localPreviousDistSq * 0.85)
    ) {
      return localPrevious;
    }
    return localBest;
  }
  if (wingTarget) return wingTarget;
  if (firedTarget) return firedTarget;
  if (
    previous &&
    (!teamIntel ||
      teamIntel.isSpotted(ship.team, previous) ||
      !best ||
      !teamIntel.isSpotted(ship.team, best)) &&
    !(combatCapital && hasCloseCapitalThreat && previousDistanceSquared > (range * 1.15) ** 2) &&
    bestScore <= previousScore + 0.5 * Math.max(Math.abs(previousScore), 1)
  )
    return previous;
  return best;
}

function navigationDistanceSquared(a: ShipState, b: ShipState): number {
  const dx = a.pos[0] - b.pos[0];
  const dy = a.pos[1] - b.pos[1];
  return dx * dx + dy * dy;
}

function navigationCandidate(
  ship: ShipState,
  enemy: ShipState,
  ships: ShipState[],
  hasNonFighterEnemy: boolean,
): boolean {
  return (
    isCombatAlive(enemy) &&
    enemy.team !== ship.team &&
    withinPursuitTheater(ship, enemy, ships, hasNonFighterEnemy)
  );
}

function closeNavigationThreat(
  enemy: ShipState,
  rangeSquared: number,
  distanceSquared: number,
): boolean {
  return (
    (enemy.hullClass === "dreadnought" ||
      enemy.hullClass === "battleship" ||
      enemy.hullClass === "cruiser") &&
    distanceSquared <= rangeSquared
  );
}

function safeNavigationTarget(
  enemy: ShipState,
  ships: ShipState[],
  context: NavigationContext | undefined,
): boolean {
  if (context) return context.safe.get(enemy) ?? true;
  let threats = 0;
  for (const flak of ships) {
    if (
      isCombatAlive(flak) &&
      flak.team === enemy.team &&
      flak.hullClass === "corvette" &&
      flakThreatRadius(flak) > 0 &&
      navigationDistanceSquared(flak, enemy) <= flakThreatRadius(flak) ** 2 &&
      ++threats >= 2
    )
      return false;
  }
  return true;
}

function shipMaxWeaponRange(ship: ShipState): number {
  let maxRange = 0;
  const turrets = ship.turrets;
  for (let i = 0; i < turrets.length; i++) {
    const range = turrets[i].weapon.range;
    if (range > maxRange) maxRange = range;
  }
  return maxRange;
}

function hasCloseEnemyCapital(
  ship: ShipState,
  aliveShips: ShipState[],
  context: NavigationContext | undefined,
  radius: number,
): boolean {
  const radiusSq = radius * radius;
  const enemyCapitals = context?.teamEnemyCapitals.get(ship.team);
  if (enemyCapitals) {
    for (let i = 0; i < enemyCapitals.length; i++) {
      const cap = enemyCapitals[i];
      if (!isCombatAlive(cap)) continue;
      const dx = cap.pos[0] - ship.pos[0];
      const dy = cap.pos[1] - ship.pos[1];
      if (dx * dx + dy * dy <= radiusSq) return true;
    }
    return false;
  }
  for (let i = 0; i < aliveShips.length; i++) {
    const enemy = aliveShips[i];
    if (enemy.team === ship.team || !isCombatAlive(enemy) || !isCapitalShip(enemy)) continue;
    const dx = enemy.pos[0] - ship.pos[0];
    const dy = enemy.pos[1] - ship.pos[1];
    if (dx * dx + dy * dy <= radiusSq) return true;
  }
  return false;
}

export function computeEffectiveTurnRate(
  baseTurnRate: number,
  speed: number,
  maxLateralG?: number,
  multiplier = 1,
): number {
  const scaled = baseTurnRate * multiplier;
  if (maxLateralG === undefined || !Number.isFinite(maxLateralG)) return scaled;
  return Math.min(scaled, maxLateralG / Math.max(speed, 1));
}

export function updateShipNavigation(
  ship: ShipState,
  target: ShipState | null,
  aliveShips: ShipState[],
  dt: number,
  context: Pick<
    ClientCombatSimulation,
    "shieldHaven" | "orders" | "timeElapsed" | "projectiles" | "ships"
  > &
    Partial<
      Pick<
        ClientCombatSimulation,
        | "mapObstacles"
        | "intelEnabled"
        | "teamIntel"
        | "tickCount"
        | "commandLayerEnabled"
        | "commands"
      >
    >,
  fighterCycle: FighterMissionSystem["updateCycle"],
  navContext?: NavigationContext,
): void {
  if (moveCarrierLaunch(ship, aliveShips, dt, context.timeElapsed)) return;
  const brokePursuit = target !== null && !withinPursuitTheater(ship, target, aliveShips);
  if (brokePursuit) {
    target = null;
    ship.navigationTargetId = undefined;
    ship.maneuverTargetId = undefined;
    ship.dogfightTargetId = undefined;
  }
  if (context.shieldHaven.moveGuest(ship, aliveShips, dt, context.mapObstacles)) return;
  let targetHeading = ship.heading;
  let desiredSpeed = 0;
  let thrusterVelocity: Vector2 | null = null;
  let rangePhase: RangePhase | undefined;
  let evadingOrdnance = false;
  let maintainingStandoff = false;
  let emergencyBreakout = false;
  let avoidingObstacle = false;
  let avoidingDebris = false;
  let returningToArena = false;
  let hasFlankOrCover = false;
  let thrustMultiplier = 1;
  const safeRadius = activeArenaRadius(context.timeElapsed);
  const resolvedNav = navContext ?? navigationContext(aliveShips);
  const isStrikeCraft = ship.hullClass === "strike_craft";
  const simTick = context.tickCount ?? resolvedNav?.tick;
  let cachedStrike: CachedStrikeSteering | undefined;
  let reuseStrikeSteering = false;
  if (isStrikeCraft) {
    cachedStrike = strikeSteeringCache.get(ship);
    if (cachedStrike && simTick !== undefined) {
      const shipIndex =
        resolvedNav?.separationGrid.ships === aliveShips
          ? (resolvedNav.separationGrid.shipIndexByShip.get(ship) ?? shipPhaseHash(ship.id))
          : shipPhaseHash(ship.id);
      const strikePhase = ship.havenState === "seeking" ? "recover" : ship.fighterPhase;
      const targetId = target?.id ?? null;
      reuseStrikeSteering =
        simTick > cachedStrike.tick &&
        simTick - cachedStrike.tick < STRIKE_STEERING_CADENCE &&
        context.timeElapsed >= cachedStrike.timeElapsed &&
        cachedStrike.phase === strikePhase &&
        cachedStrike.targetId === targetId &&
        (simTick + shipIndex) % STRIKE_STEERING_CADENCE !== 0;
    }
  }
  if (reuseStrikeSteering && cachedStrike) {
    targetHeading = cachedStrike.targetHeading;
    desiredSpeed = cachedStrike.desiredSpeed;
    if (cachedStrike.hasThrusterVelocity) {
      strikeThrusterScratch[0] = cachedStrike.thrusterVx;
      strikeThrusterScratch[1] = cachedStrike.thrusterVy;
      thrusterVelocity = strikeThrusterScratch;
    }
    hasFlankOrCover = cachedStrike.flankOrCover;
  } else {
  if (ship.hullClass === "tender") {
    const rescueTarget = tenderRescueTarget(ship, aliveShips);
    if (
      rescueTarget &&
      vecDistance(ship.pos, rescueTarget.pos) >
        harmonicRendezvousDistance(ship, rescueTarget, 0.9) &&
      ship.hullCurrent / Math.max(1, ship.hullMax) >= 0.35
    )
      thrustMultiplier = 1.35;
    thrusterVelocity = limitVelocity(
      vecAdd(
        supportVelocity(ship, aliveShips, rescueTarget, safeRadius),
        separation(ship, aliveShips),
      ),
      ship.maxSpeed * thrustMultiplier,
    );
    targetHeading = Math.atan2(thrusterVelocity[1], thrusterVelocity[0]);
  } else if (ship.hullClass === "ew_frigate") {
    thrusterVelocity = limitVelocity(
      vecAdd(
        supportVelocity(ship, aliveShips, undefined, safeRadius),
        separation(ship, aliveShips),
      ),
      ship.maxSpeed,
    );
    targetHeading = Math.atan2(thrusterVelocity[1], thrusterVelocity[0]);
  } else if (ship.hullClass === "scout") {
    let clusterPos: Vector2 | undefined;
    if (
      !target &&
      context.intelEnabled &&
      context.teamIntel &&
      context.teamIntel.getCoarseClusterPos(
        ship.team,
        context.tickCount ?? 0,
        aliveShips,
        coarseClusterScratch,
      )
    ) {
      laneClusterScratch[0] = coarseClusterScratch[0];
      laneClusterScratch[1] = ship.pos[1] * 0.75 + coarseClusterScratch[1] * 0.25;
      clusterPos = laneClusterScratch;
    }
    const scoutVel = scoutVelocity(
      ship,
      target ?? undefined,
      aliveShips,
      activeArenaRadius(context.timeElapsed),
      clusterPos,
    );
    const avoid = vecAdd(
      separation(ship, aliveShips),
      spinalEscape(ship, aliveShips, context.projectiles, context.timeElapsed),
    );
    thrusterVelocity = limitVelocity(vecAdd(scoutVel, avoid), ship.maxSpeed);
    targetHeading = Math.atan2(thrusterVelocity[1], thrusterVelocity[0]);
  } else if (ship.hullClass === "corvette") {
    let orbit = escortVelocity(ship, target, aliveShips);
    if (
      !target &&
      orbit[0] === 0 &&
      orbit[1] === 0 &&
      context.intelEnabled &&
      context.teamIntel &&
      context.teamIntel.getCoarseClusterPos(
        ship.team,
        context.tickCount ?? 0,
        aliveShips,
        coarseClusterScratch,
      )
    ) {
      const toCluster = vecSub(coarseClusterScratch, ship.pos);
      const clusterDist = Math.hypot(toCluster[0], toCluster[1]);
      if (clusterDist > 1e-6) {
        orbit = [
          (toCluster[0] / clusterDist) * ship.maxSpeed,
          (toCluster[1] / clusterDist) * ship.maxSpeed,
        ];
      }
    }
    const sep = separation(ship, aliveShips);
    const squadCtx = navContext ?? navigationContext(aliveShips);
    const corvetteOrder = resolveGroupOrder(context, ship.team, ship.groupId, "nearest", "optimal_range");
    if (
      corvetteOrder.waypoint &&
      (corvetteOrder.taskState === "engage" || corvetteOrder.taskState === "form") &&
      (!target || safeNavigationTarget(target, aliveShips, squadCtx)) &&
      !hasCloseEnemyCapital(ship, aliveShips, squadCtx, Math.max(shipMaxWeaponRange(ship) * 1.1, 900))
    ) {
      const wpDx = corvetteOrder.waypoint[0] - ship.pos[0];
      const wpDy = corvetteOrder.waypoint[1] - ship.pos[1];
      const wpDist = Math.hypot(wpDx, wpDy);
      if (wpDist > 240) {
        const w = target ? clamp(wpDist / 1800, 0.15, 0.4) : 1.0;
        const wpVx = (wpDx / wpDist) * ship.maxSpeed;
        const wpVy = (wpDy / wpDist) * ship.maxSpeed;
        orbit = [orbit[0] * (1 - w) + wpVx * w, orbit[1] * (1 - w) + wpVy * w];
      }
    }
    orbit = blendMediumSquadVelocity(ship, orbit, sep, squadCtx?.mediumSquads, squadCtx?.byId);
    const sepMag = Math.hypot(sep[0], sep[1]);
    if (sepMag > 1e-6) {
      const sx = sep[0] / sepMag;
      const sy = sep[1] / sepMag;
      const intoSep = orbit[0] * sx + orbit[1] * sy;
      if (intoSep < 0) {
        const damp = clamp(sepMag / (ship.maxSpeed * 0.75), 0, 1);
        orbit = [orbit[0] - sx * intoSep * damp, orbit[1] - sy * intoSep * damp];
      }
    }
    const avoid = vecAdd(
      sep,
      spinalEscape(ship, aliveShips, context.projectiles, context.timeElapsed),
    );
    thrusterVelocity = limitVelocity(vecAdd(orbit, avoid), ship.maxSpeed);
    targetHeading = Math.atan2(thrusterVelocity[1], thrusterVelocity[0]);
  } else if (target && ship.hullClass === "strike_craft") {
    const maneuver = fighterCycle(ship, target, dt, aliveShips, navContext);
    targetHeading = maneuver.heading;
    desiredSpeed = maneuver.speed;
    const aimTarget =
      ship.fighterPhase === "intercept" && ship.dogfightTargetId
        ? (navContext?.byId.get(ship.dogfightTargetId) ?? target)
        : target;
    if (ship.fighterPhase === "attack" || ship.fighterPhase === "intercept") {
      const aimDx = aimTarget.pos[0] - ship.pos[0];
      const aimDy = aimTarget.pos[1] - ship.pos[1];
      const aimDist = Math.sqrt(aimDx * aimDx + aimDy * aimDy);
      const speedLead = ship.maxSpeed * (120 / HULL_PROFILES.strike_craft.speed);
      let canFire = false;
      const turrets = ship.turrets;
      for (let t = 0; t < turrets.length; t++) {
        const turret = turrets[t];
        if (turret.cooldownTimer <= 0 && aimDist <= turret.weapon.range + speedLead) {
          canFire = true;
          break;
        }
      }
      if (canFire) {
        // Slew the nose gun independently of the tangential strafe thrust.
        thrusterVelocity = [
          Math.cos(maneuver.heading) * desiredSpeed,
          Math.sin(maneuver.heading) * desiredSpeed,
        ];
        targetHeading = Math.atan2(aimDy, aimDx);
      }
    } else if (ship.fighterPhase === "staging") {
      const fighterOrder = resolveGroupOrder(context, ship.team, ship.groupId, "nearest", "optimal_range");
      if (fighterOrder.waypoint && safeNavigationTarget(target, aliveShips, resolvedNav)) {
        const wpDx = fighterOrder.waypoint[0] - ship.pos[0];
        const wpDy = fighterOrder.waypoint[1] - ship.pos[1];
        const wpDist = Math.hypot(wpDx, wpDy);
        if (wpDist > 300) {
          const blendX = Math.cos(targetHeading) * 0.7 + (wpDx / wpDist) * 0.3;
          const blendY = Math.sin(targetHeading) * 0.7 + (wpDy / wpDist) * 0.3;
          if (blendX * blendX + blendY * blendY > 1e-6) {
            targetHeading = Math.atan2(blendY, blendX);
          }
        }
      }
    }
  } else if (target) {
    const order = resolveGroupOrder(context, ship.team, ship.groupId, "nearest", "optimal_range");
    const retreatPoint =
      order.taskState === "withdraw" || order.taskState === "regroup"
        ? (order.retreatPoint ?? order.waypoint ?? null)
        : null;
    const intent = capitalIntent(
      ship,
      target,
      aliveShips,
      order,
      context.timeElapsed,
      context.projectiles,
    );
    targetHeading = intent.heading;
    thrusterVelocity = intent.velocity;
    if (retreatPoint && ship.hullClass !== "strike_craft") {
      const dx = retreatPoint[0] - ship.pos[0];
      const dy = retreatPoint[1] - ship.pos[1];
      const dist = Math.hypot(dx, dy);
      if (dist > 160) {
        const nx = dx / dist;
        const ny = dy / dist;
        const retreatSpeed = ship.maxSpeed * (order.taskState === "withdraw" ? 1 : 0.75);
        thrusterVelocity = limitVelocity([nx * retreatSpeed, ny * retreatSpeed], ship.maxSpeed);
        // Keep facing threat while retreating when possible.
        if (order.taskState === "regroup") {
          targetHeading = Math.atan2(target.pos[1] - ship.pos[1], target.pos[0] - ship.pos[0]);
        } else {
          targetHeading = Math.atan2(ny, nx);
        }
        rangePhase = undefined;
      }
    }
    if (ship.hullClass === "missile_frigate" && thrusterVelocity) {
      const squadCtx = navContext ?? navigationContext(aliveShips);
      const member = squadCtx?.mediumSquads.get(ship);
      if (
        squadCtx &&
        member &&
        member.slotIndex > 0 &&
        isCombatAlive(member.leader) &&
        (!squadCtx.byId || squadCtx.byId.get(member.leader.id) === member.leader)
      ) {
        // capitalIntent already computes separation internally; only wingmen needing squad
        // blending recompute it here until FlightIntent exposes separation directly.
        const sep = separation(ship, aliveShips);
        const blended = blendMediumSquadVelocity(
          ship,
          thrusterVelocity,
          sep,
          squadCtx.mediumSquads,
          squadCtx.byId,
        );
        if (blended !== thrusterVelocity) {
          thrusterVelocity = limitVelocity(blended, ship.maxSpeed);
          targetHeading = Math.atan2(thrusterVelocity[1], thrusterVelocity[0]);
        }
      }
    }
    rangePhase = intent.rangePhase;
    evadingOrdnance = intent.evadingOrdnance ?? false;
    if (
      !retreatPoint &&
      !evadingOrdnance &&
      thrusterVelocity &&
      order.waypoint &&
      order.taskState === "engage"
    ) {
      const wpDx = order.waypoint[0] - ship.pos[0];
      const wpDy = order.waypoint[1] - ship.pos[1];
      const distToWp = Math.hypot(wpDx, wpDy);
      if (distToWp > 240) {
        const maxRange = shipMaxWeaponRange(ship);
        if (
          safeNavigationTarget(target, aliveShips, resolvedNav) &&
          !hasCloseEnemyCapital(ship, aliveShips, resolvedNav, maxRange * 1.1)
        ) {
          const w = clamp(distToWp / 1800, 0.15, 0.35);
          const wpVx = (wpDx / distToWp) * ship.maxSpeed;
          const wpVy = (wpDy / distToWp) * ship.maxSpeed;
          thrusterVelocity = limitVelocity(
            [
              thrusterVelocity[0] * (1 - w) + wpVx * w,
              thrusterVelocity[1] * (1 - w) + wpVy * w,
            ],
            ship.maxSpeed,
          );
          targetHeading = Math.atan2(target.pos[1] - ship.pos[1], target.pos[0] - ship.pos[0]);
        }
      }
    }
    // Translational escape must not be clipped by the focused target's bow-ingress envelope.
    maintainingStandoff = ship.hullClass === "carrier";
    if (!maintainingStandoff) {
      let shipMaxRange09 = -Infinity;
      for (const turret of ship.turrets)
        shipMaxRange09 = Math.max(shipMaxRange09, turret.weapon.range * 0.9);
      const damaged =
        ship.shieldCurrent <= 0 ||
        ship.hullCurrent / Math.max(1, ship.hullMax) < 0.4 ||
        (ship.hullClass === "cruiser" &&
          ship.shieldMax > 0 &&
          ship.shieldCurrent <= ship.shieldMax * 0.15);
      const enemies = navigationContext(aliveShips)?.teamEnemies.get(ship.team) ?? aliveShips;
      for (const enemy of enemies) {
        if (!enemy.isAlive || enemy.team === ship.team || enemy.hullClass === "strike_craft")
          continue;
        if (!damaged && !isCapitalShip(enemy)) continue;
        const longRange = ship.hullClass === "battleship" && enemy.hullClass === "dreadnought";
        const standoff = 500 * shieldClearanceScale(ship, enemy);
        const distance = damaged || longRange ? Math.max(standoff, shipMaxRange09) : standoff;
        const dx = enemy.pos[0] - ship.pos[0];
        const dy = enemy.pos[1] - ship.pos[1];
        if (
          dx * dx + dy * dy < distance * distance &&
          intent.velocity[0] * dx + intent.velocity[1] * dy < 0
        ) {
          maintainingStandoff = true;
          break;
        }
      }
    }
  } else if (!brokePursuit && ship.hullClass !== "strike_craft") {
    const idleOrder = resolveGroupOrder(context, ship.team, ship.groupId, "nearest", "optimal_range");
    const waypoint = idleOrder.waypoint;
    if (waypoint && (idleOrder.taskState === "form" || idleOrder.taskState === "engage")) {
      const dx = waypoint[0] - ship.pos[0];
      const dy = waypoint[1] - ship.pos[1];
      const dist = Math.hypot(dx, dy);
      if (dist > 120) {
        const nx = dx / dist;
        const ny = dy / dist;
        thrusterVelocity = limitVelocity(
          vecAdd(vecScale([nx, ny], ship.maxSpeed), separation(ship, aliveShips)),
          ship.maxSpeed,
        );
        targetHeading = Math.atan2(thrusterVelocity[1], thrusterVelocity[0]);
      }
    } else if (
      context.intelEnabled &&
      context.teamIntel &&
      context.teamIntel.getCoarseClusterPos(ship.team, context.tickCount ?? 0, aliveShips, coarseClusterScratch)
    ) {
      laneClusterScratch[0] = coarseClusterScratch[0];
      laneClusterScratch[1] = ship.pos[1] * 0.75 + coarseClusterScratch[1] * 0.25;
      const toCluster = vecSub(laneClusterScratch, ship.pos);
      const clusterDist = Math.hypot(toCluster[0], toCluster[1]);
      if (clusterDist > 1e-6) {
        const moveDir: Vector2 = [toCluster[0] / clusterDist, toCluster[1] / clusterDist];
        thrusterVelocity = limitVelocity(
          vecAdd(vecScale(moveDir, ship.maxSpeed), separation(ship, aliveShips)),
          ship.maxSpeed,
        );
        targetHeading = Math.atan2(thrusterVelocity[1], thrusterVelocity[0]);
      }
    }
  } else if (
    brokePursuit ||
    (navigationContext(aliveShips)?.teamEnemies.get(ship.team) ?? aliveShips).some(
      (enemy) =>
        enemy.team !== ship.team &&
        enemy.isAlive &&
        !enemy.isDocked &&
        enemy.hullClass === "strike_craft",
    )
  ) {
    thrusterVelocity = fleetReturnVelocity(ship, aliveShips);
    targetHeading = Math.atan2(thrusterVelocity[1], thrusterVelocity[0]);
  }
  if (
    ship.hullClass !== "tender" &&
    ship.hullClass !== "strike_craft" &&
    ship.shieldCurrent <= 0 &&
    ship.hullCurrent / Math.max(1, ship.hullMax) < 0.4 &&
    !evadingOrdnance
  ) {
    let tender: ShipState | undefined;
    let bestScore = -Infinity;
    for (const peer of navigationContext(aliveShips)?.hulls.get("tender") ?? aliveShips) {
      if (!isCombatAlive(peer) || peer.team !== ship.team || peer.hullClass !== "tender") continue;
      const risk = rescueRouteRisk(ship, peer, aliveShips);
      if (risk >= 1.5) continue;
      const dx = ship.pos[0] - peer.pos[0];
      const dy = ship.pos[1] - peer.pos[1];
      const reach = harmonicRendezvousDistance(ship, peer);
      const score = 1 / (1 + Math.sqrt(dx * dx + dy * dy) / (reach * 2.4)) - risk;
      if (score > bestScore || (score === bestScore && tender && peer.id < tender.id)) {
        tender = peer;
        bestScore = score;
      }
    }
    if (tender) {
      const dx = tender.pos[0] - ship.pos[0];
      const dy = tender.pos[1] - ship.pos[1];
      const distance = Math.sqrt(dx * dx + dy * dy);
      const towardX = distance < 1e-6 ? 0 : dx / distance;
      const towardY = distance < 1e-6 ? 0 : dy / distance;
      const rendezvousSpeed = clamp(
        (distance - harmonicRendezvousDistance(ship, tender, 0.8)) * 0.6,
        0,
        ship.maxSpeed * 0.6,
      );
      const rendezvousX = tender.velocity[0] + towardX * rendezvousSpeed;
      const rendezvousY = tender.velocity[1] + towardY * rendezvousSpeed;
      const velocity = thrusterVelocity ?? ship.velocity;
      thrusterVelocity = limitVelocity(
        [velocity[0] * 0.3 + rendezvousX * 0.7, velocity[1] * 0.3 + rendezvousY * 0.7],
        ship.maxSpeed,
      );
      // Do not let a breakoff thrust carry the wounded hull out of beam range.
      const outward =
        (thrusterVelocity[0] - tender.velocity[0]) * towardX +
        (thrusterVelocity[1] - tender.velocity[1]) * towardY;
      if (outward < 0)
        thrusterVelocity = [
          thrusterVelocity[0] - towardX * outward,
          thrusterVelocity[1] - towardY * outward,
        ];
      targetHeading = Math.atan2(thrusterVelocity[1], thrusterVelocity[0]);
      rangePhase = undefined;
    }
  }
  if (SHIP_DOCTRINES[ship.hullClass].flight.kind === "skirmish") {
    const breakout = emergencySkirmishBreakout(ship, aliveShips, safeRadius);
    if (breakout) {
      emergencyBreakout = true;
      targetHeading = breakout.heading;
      thrusterVelocity = breakout.velocity;
      rangePhase = undefined;
    }
  }
  let intendedVelocity: Vector2 = thrusterVelocity ?? [
    Math.cos(targetHeading) * desiredSpeed,
    Math.sin(targetHeading) * desiredSpeed,
  ];
  if (ship.hullClass === "strike_craft" && ship.fighterPhase === "egress") {
    const speed = vecDistance([0, 0], intendedVelocity);
    const route = friendlyShieldRecoveryDirection(
      ship,
      vecAdd(
        ship.pos,
        vecScale(
          vecNormalize(intendedVelocity),
          ship.maxSpeed * (900 / HULL_PROFILES.strike_craft.speed),
        ),
      ),
      aliveShips,
      vecNormalize(intendedVelocity),
      navContext,
    );
    thrusterVelocity = vecScale(route, speed);
    intendedVelocity = thrusterVelocity;
    targetHeading = Math.atan2(route[1], route[0]);
  }
  const distFromCenter = Math.hypot(ship.pos[0], ship.pos[1]);
  returningToArena = distFromCenter > safeRadius;
  const cover =
    target &&
    !emergencyBreakout &&
    !evadingOrdnance &&
    !returningToArena &&
    !(ship.shieldCurrent <= 0 && ship.hullCurrent / Math.max(1, ship.hullMax) < 0.4)
      ? missileObstacleCoverVelocity(
          ship,
          target,
          aliveShips,
          intendedVelocity,
          context.mapObstacles,
        )
      : null;
  if (cover) {
    intendedVelocity = cover;
    thrusterVelocity = cover;
    // Preserve salvo aiming; cover changes translation rather than the weapon-facing intent.
    maintainingStandoff = true;
  }
  const flank =
    target &&
    ship.hullClass !== "scout" &&
    !evadingOrdnance &&
    !returningToArena &&
    !(ship.shieldCurrent <= 0 && ship.hullCurrent / Math.max(1, ship.hullMax) < 0.4)
      ? obstacleFlankingVelocity(ship, target, context.mapObstacles)
      : null;
  if (flank) {
    intendedVelocity = flank;
    thrusterVelocity = flank;
    targetHeading = Math.atan2(flank[1], flank[0]);
  }
  const boundaryVelocity = arenaVelocity(ship, intendedVelocity, aliveShips, safeRadius);
  const edgeAnticipation = arenaAnticipation(distFromCenter, safeRadius);
  const boundaryPullingInward =
    returningToArena ||
    ((edgeAnticipation > 0.65 || distFromCenter > safeRadius * 0.85) &&
      vecDot(boundaryVelocity, ship.pos) < 0);
  if (boundaryVelocity !== intendedVelocity) {
    intendedVelocity = boundaryVelocity;
    thrusterVelocity = boundaryVelocity;
    if (boundaryPullingInward) {
      targetHeading = Math.atan2(boundaryVelocity[1], boundaryVelocity[0]);
    }
  }
  const allShips = context.ships ?? aliveShips;
  const tacticalTick = fighterTacticalTick(ship, context.timeElapsed, aliveShips);
  let obstacleDecision = obstacleDecisions.get(ship);
  if (!obstacleDecision) {
    obstacleDecision = { tick: -1, correction: 0 };
    obstacleDecisions.set(ship, obstacleDecision);
  }
  if (obstacleDecision.tick !== tacticalTick) {
    obstacleDecision.tick = tacticalTick;
    obstacleDecision.correction = obstacleCourseCorrection(
      ship,
      allShips,
      intendedVelocity[0],
      intendedVelocity[1],
      ship.hullClass === "strike_craft" && ship.fighterPhase === "attack" ? target : null,
    );
  }
  // Preserve weapon-facing heading during active engagement; use lateral thrusters for avoidance.
  // Missile frigates turn into avoidance courses instead of crab-walking sideways at high speed.
  const preserveWeaponHeading =
    ship.hullClass !== "missile_frigate" &&
    rangePhase === "engage" &&
    !returningToArena &&
    !boundaryPullingInward &&
    !flank;
  avoidingObstacle =
    cover !== null || flank !== null || Math.abs(obstacleDecision.correction) > 1e-6;
  if (Math.abs(obstacleDecision.correction) > 1e-6) {
    const course =
      Math.atan2(intendedVelocity[1], intendedVelocity[0]) + obstacleDecision.correction;
    const speed = Math.hypot(intendedVelocity[0], intendedVelocity[1]);
    intendedVelocity[0] = Math.cos(course) * speed;
    intendedVelocity[1] = Math.sin(course) * speed;
    thrusterVelocity = intendedVelocity;
    if (!preserveWeaponHeading) targetHeading = course;
  }
  const debrisVelocity = debrisAvoidanceVelocity(ship, intendedVelocity, allShips);
  avoidingDebris = vecDistance(debrisVelocity, intendedVelocity) > 1e-6;
  if (avoidingDebris) {
    thrusterVelocity = debrisVelocity;
    if (!preserveWeaponHeading) targetHeading = Math.atan2(debrisVelocity[1], debrisVelocity[0]);
  }
  let postAvoidVelocity = debrisVelocity;
  if (
    returningToArena &&
    distFromCenter > 1e-6 &&
    (avoidingDebris || Math.abs(obstacleDecision.correction) > 1e-6)
  ) {
    const inwardX = -ship.pos[0] / distFromCenter;
    const inwardY = -ship.pos[1] / distFromCenter;
    const inwardComp = postAvoidVelocity[0] * inwardX + postAvoidVelocity[1] * inwardY;
    const minInward = ship.maxSpeed * 0.35;
    if (inwardComp < minInward) {
      const tangX = -inwardY;
      const tangY = inwardX;
      const tangComp = postAvoidVelocity[0] * tangX + postAvoidVelocity[1] * tangY;
      const maxTang = Math.sqrt(Math.max(0, ship.maxSpeed * ship.maxSpeed - minInward * minInward));
      const clampedTang = clamp(tangComp, -maxTang, maxTang);
      postAvoidVelocity = [
        inwardX * minInward + tangX * clampedTang,
        inwardY * minInward + tangY * clampedTang,
      ];
      intendedVelocity = postAvoidVelocity;
      thrusterVelocity = postAvoidVelocity;
      targetHeading = Math.atan2(postAvoidVelocity[1], postAvoidVelocity[0]);
    }
  }
  // Map solids take priority over repair rendezvous, cached ship avoidance and debris steering.
  const mapVelocity = mapObstacleAvoidanceVelocity(ship, postAvoidVelocity, context.mapObstacles);
  if (mapVelocity !== postAvoidVelocity) {
    avoidingObstacle = true;
    thrusterVelocity = mapVelocity;
    if (!preserveWeaponHeading) targetHeading = Math.atan2(mapVelocity[1], mapVelocity[0]);
  }
  hasFlankOrCover = Boolean(flank || cover);
  if (isStrikeCraft && simTick !== undefined) {
    const strikePhase = ship.havenState === "seeking" ? "recover" : ship.fighterPhase;
    const targetId = target?.id ?? null;
    if (cachedStrike) {
      cachedStrike.tick = simTick;
      cachedStrike.timeElapsed = context.timeElapsed;
      cachedStrike.phase = strikePhase;
      cachedStrike.targetId = targetId;
      cachedStrike.targetHeading = targetHeading;
      cachedStrike.desiredSpeed = desiredSpeed;
      cachedStrike.hasThrusterVelocity = thrusterVelocity !== null;
      cachedStrike.thrusterVx = thrusterVelocity ? thrusterVelocity[0] : 0;
      cachedStrike.thrusterVy = thrusterVelocity ? thrusterVelocity[1] : 0;
      cachedStrike.flankOrCover = hasFlankOrCover;
    } else {
      strikeSteeringCache.set(ship, {
        tick: simTick,
        timeElapsed: context.timeElapsed,
        phase: strikePhase,
        targetId,
        targetHeading,
        desiredSpeed,
        hasThrusterVelocity: thrusterVelocity !== null,
        thrusterVx: thrusterVelocity ? thrusterVelocity[0] : 0,
        thrusterVy: thrusterVelocity ? thrusterVelocity[1] : 0,
        flankOrCover: hasFlankOrCover,
      });
    }
  }
  }
  const ewTurnMult =
    ship.hullClass === "strike_craft" &&
    isJammedByEnemyEw(
      ship.pos[0],
      ship.pos[1],
      ship.team,
      navContext ?? navigationContext(aliveShips),
    )
      ? 0.8
      : 1;
  const extra = ship as ShipState & {
    maxLateralG?: number;
    subsystems?: {
      thrusters?: { ratio?: number };
      mainEngines?: { ratio?: number };
    };
  };
  const thrusterRatio = extra.subsystems?.thrusters?.ratio ?? 1;
  const mainEngineRatio = extra.subsystems?.mainEngines?.ratio ?? 1;
  let warpBoostMult = 1;
  if (ship.warpBoostUntil !== undefined) {
    let cancelWarpBoost = context.timeElapsed >= ship.warpBoostUntil;
    if (!cancelWarpBoost && target !== null) {
      let maxRange = 0;
      const turrets = ship.turrets;
      for (let i = 0; i < turrets.length; i++) {
        const range = turrets[i].weapon.range;
        if (range > maxRange) maxRange = range;
      }
      const dx = ship.pos[0] - target.pos[0];
      const dy = ship.pos[1] - target.pos[1];
      const threshold = maxRange + Math.max(target.size, 0) + 100;
      if (dx * dx + dy * dy <= threshold * threshold) {
        cancelWarpBoost = true;
      }
    }
    if (cancelWarpBoost) {
      ship.warpBoostUntil = undefined;
    } else {
      const WARP_TARGET_SPEED = 340;
      warpBoostMult = clamp(WARP_TARGET_SPEED / Math.max(1, ship.maxSpeed), 2.0, 4.5);
    }
  }
  if (warpBoostMult === 1 && ship.egressBoostUntil !== undefined) {
    if (context.timeElapsed >= ship.egressBoostUntil) {
      ship.egressBoostUntil = undefined;
    } else {
      warpBoostMult = 1.5;
    }
  }
  thrustMultiplier *= mainEngineRatio * warpBoostMult;
  const currentSpeed = Math.hypot(ship.velocity[0], ship.velocity[1]);
  const maxTurnRate = computeEffectiveTurnRate(
    ship.turnRate,
    currentSpeed,
    extra.maxLateralG,
    thrustMultiplier * ewTurnMult * thrusterRatio,
  );
  const rawAngleDiff = normalizeAngle(targetHeading - ship.heading);
  const angleDiff = isGiantShip(ship)
    ? applyGiantTurnHysteresis(ship, rawAngleDiff, context.timeElapsed)
    : rawAngleDiff;
  let turnStep: number;
  const currentRate = ship.angularVelocity ?? 0;
  if (isCapitalShip(ship) && Math.abs(currentRate) > 1e-6) {
    const angularAccel = maxTurnRate * 4;
    const stopRate = Math.sqrt(2 * angularAccel * Math.abs(angleDiff));
    const desiredRate = Math.sign(angleDiff) * Math.min(maxTurnRate, stopRate);
    const clampedCurrent = clamp(currentRate, -maxTurnRate, maxTurnRate);
    const nextRate =
      clampedCurrent + clamp(desiredRate - clampedCurrent, -angularAccel * dt, angularAccel * dt);
    turnStep =
      Math.sign(nextRate) === Math.sign(angleDiff) && Math.abs(nextRate * dt) > Math.abs(angleDiff)
        ? angleDiff
        : nextRate * dt;
  } else {
    turnStep = clamp(angleDiff, -maxTurnRate * dt, maxTurnRate * dt);
  }
  ship.heading = normalizeAngle(ship.heading + turnStep);
  const forwardX = Math.cos(ship.heading);
  const forwardY = Math.sin(ship.heading);
  const rightX = -forwardY;
  const rightY = forwardX;
  const currentForwardSpeed = ship.velocity[0] * forwardX + ship.velocity[1] * forwardY;
  const currentLateralSpeed = ship.velocity[0] * rightX + ship.velocity[1] * rightY;
  if (thrusterVelocity)
    desiredSpeed = thrusterVelocity[0] * forwardX + thrusterVelocity[1] * forwardY;
  if (warpBoostMult !== 1) desiredSpeed *= warpBoostMult;
  const maxReverseRatio = ship.hullModel === "alien_monolith_giant" ? 0.58 : 0.35;
  desiredSpeed = Math.max(desiredSpeed, -ship.maxSpeed * maxReverseRatio);
  const lateralDamping =
    ship.hullClass === "scout" ? 10.0 : ship.hullClass === "strike_craft" ? 2.5 : 5.0;
  const newLateralSpeed = thrusterVelocity
    ? currentLateralSpeed +
      clamp(
        thrusterVelocity[0] * rightX + thrusterVelocity[1] * rightY - currentLateralSpeed,
        -110 * thrustMultiplier * dt,
        110 * thrustMultiplier * dt,
      )
    : currentLateralSpeed * Math.max(0, 1 - dt * lateralDamping);
  const forwardAccel =
    (ship.hullClass === "scout" ? 280.0 : ship.hullClass === "strike_craft" ? 240.0 : 110.0) *
    thrustMultiplier;
  const speedError = desiredSpeed - currentForwardSpeed;
  const forwardStep = clamp(speedError, -forwardAccel * dt, forwardAccel * dt);
  const newForwardSpeed = currentForwardSpeed + forwardStep;
  let controlledX = forwardX * newForwardSpeed + rightX * newLateralSpeed;
  let controlledY = forwardY * newForwardSpeed + rightY * newLateralSpeed;
  if (hasFlankOrCover && context.mapObstacles) {
    // Bound actual momentum, not just desired thrust, at the same tangent envelope.
    for (const obstacle of context.mapObstacles) {
      const dx = obstacle.pos[0] - ship.pos[0];
      const dy = obstacle.pos[1] - ship.pos[1];
      const distance = Math.hypot(dx, dy);
      if (distance < 1e-6) continue;
      const clearance = activeShieldRadius(ship) + obstacle.radius + 60;
      const nx = dx / distance;
      const ny = dy / distance;
      const closing =
        (controlledX - obstacle.velocity[0]) * nx + (controlledY - obstacle.velocity[1]) * ny;
      const safeClosing = Math.max(0, (distance - clearance) / 0.5);
      if (closing > safeClosing) {
        controlledX -= nx * (closing - safeClosing);
        controlledY -= ny * (closing - safeClosing);
      }
    }
  }
  // Wings can cross another capital's shield while intercepting or rejoining.
  // Preserve tangential flight, but bound closing speed by the remaining clearance.
  if (ship.hullClass === "strike_craft") {
    const ctx = navContext ?? navigationContext(aliveShips);
    if (!ctx || ctx.aliveCapitals.length > 0) {
      const shipPosX = ship.pos[0];
      const shipPosY = ship.pos[1];
      const shipClearanceBase = shieldEnvelopeRadius(ship) + ship.size * 3;
      const capitals = ctx ? ctx.aliveCapitals : aliveShips;
      const useReachBound = ctx !== undefined && ctx.separationGrid.ships === aliveShips;
      // +10 u/s margin conservatively covers intra-tick capital acceleration (<2 u/s).
      const maxCapitalBound = useReachBound
        ? ctx.separationGrid.maxObstacleBound() +
          shipClearanceBase +
          0.5 * (ctx.separationGrid.maxObstacleSpeedBound() + 10) +
          1
        : Infinity;
      const initialReach = useReachBound
        ? maxCapitalBound + 0.5 * (Math.abs(controlledX) + Math.abs(controlledY))
        : Infinity;
      let maxReachSq = useReachBound ? initialReach * initialReach : Infinity;
      const useGrid = useReachBound && ctx.aliveCapitals.length > 16;
      const grid = useGrid ? ctx.separationGrid : undefined;
      const hullFlags = grid?.hullFlags;
      if (grid) {
        const queryRadius =
          initialReach + (grid.maxObstacleSpeedBound() + 10) * Math.max(dt, 0.05);
        grid.queryNonStrike(shipPosX, shipPosY, queryRadius);
      }
      const list = grid ? aliveShips : capitals;
      const listLen = list.length;
      for (
        let index = grid ? grid.nextIndex(0) : 0;
        index < listLen;
        index = grid ? grid.nextIndex(index + 1) : index + 1
      ) {
        if (hullFlags && (hullFlags[index] & GRID_FLAG_CAPITAL) === 0) continue;
        const capital = list[index];
        if (!capital.isAlive || (!ctx && !isCapitalShip(capital))) continue;
        const dx = capital.pos[0] - shipPosX;
        const dy = capital.pos[1] - shipPosY;
        const distSq = dx * dx + dy * dy;
        if (distSq >= maxReachSq || distSq < 1e-12) continue;
        const relVx = controlledX - capital.velocity[0];
        const relVy = controlledY - capital.velocity[1];
        if (relVx * dx + relVy * dy <= 0) continue;
        const distance = Math.sqrt(distSq);
        const clearance = shieldEnvelopeRadius(capital) + shipClearanceBase;
        const inverseDistance = 1 / distance;
        const towardX = dx * inverseDistance;
        const towardY = dy * inverseDistance;
        const closing = relVx * towardX + relVy * towardY;
        const safeClosing = Math.max(0, (distance - clearance) / 0.5);
        if (closing > safeClosing) {
          const excessClosing = closing - safeClosing;
          controlledX = controlledX - towardX * excessClosing;
          controlledY = controlledY - towardY * excessClosing;
          if (useReachBound) {
            const reach = maxCapitalBound + 0.5 * (Math.abs(controlledX) + Math.abs(controlledY));
            maxReachSq = reach * reach;
          }
        }
      }
    }
  }
  if (ship.hullClass === "scout") {
    const controlledVelocity = clampLateralVelocity(
      ship,
      [controlledX, controlledY],
      0.25,
      "engage",
    );
    controlledX = controlledVelocity[0];
    controlledY = controlledVelocity[1];
  } else if (
    ship.hullClass === "missile_frigate" &&
    !evadingOrdnance &&
    !avoidingDebris &&
    !avoidingObstacle &&
    !returningToArena
  ) {
    const flight = SHIP_DOCTRINES.missile_frigate.flight;
    const lateralSpeedRatio = flight.kind === "skirmish" ? flight.lateralSpeedRatio : 0.25;
    const controlledVelocity = clampLateralVelocity(
      ship,
      [controlledX, controlledY],
      lateralSpeedRatio,
      rangePhase ?? "engage",
    );
    controlledX = controlledVelocity[0];
    controlledY = controlledVelocity[1];
  } else if (
    rangePhase &&
    !evadingOrdnance &&
    !maintainingStandoff &&
    !avoidingDebris &&
    !avoidingObstacle &&
    !returningToArena
  ) {
    const flight = SHIP_DOCTRINES[ship.hullClass].flight;
    if (flight.kind === "capital" || flight.kind === "skirmish") {
      const lateralSpeedRatio =
        ship.hullModel === "human_obereg_giant" ? 0.18 : flight.lateralSpeedRatio;
      const controlledVelocity = clampLateralVelocity(
        ship,
        [controlledX, controlledY],
        lateralSpeedRatio,
        rangePhase,
      );
      controlledX = controlledVelocity[0];
      controlledY = controlledVelocity[1];
    }
  }
  const speed = Math.sqrt(controlledX * controlledX + controlledY * controlledY);
  const maxSpeed = ship.maxSpeed * thrustMultiplier;
  if (speed > maxSpeed) {
    const scale = maxSpeed / speed;
    controlledX = controlledX * scale;
    controlledY = controlledY * scale;
  }
  ship.velocity = [controlledX, controlledY];
  ship.pos = [ship.pos[0] + ship.velocity[0] * dt, ship.pos[1] + ship.velocity[1] * dt];
}
