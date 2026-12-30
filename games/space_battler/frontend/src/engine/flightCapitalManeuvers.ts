import type {
  GroupOrder,
  ProjectileState,
  ShipState,
  TurretMountState,
  Vector2,
} from "../types/combat";
import { ARENA_RADIUS, activeArenaRadius, arenaAnticipation, arenaVelocity } from "./arenaBoundary";
import {
  closeToKillTarget,
  damagedTargetPriority,
  interceptTime,
  mountPosition,
  squadFocusPriority,
} from "./fireControl";
import {
  BroadsideWeaveBlock,
  calculateSeparation,
  clampLateralVelocity,
  type FlightIntent,
  HitAndRunSkirmishBlock,
  limitVelocity,
  OrdnanceAvoidanceBlock,
  StandoffApproachBlock,
  salvoReload,
} from "./flightBehaviors";
import { classifyRange, reduceBroadsideCycle, reduceSkirmishCycle } from "./flightCycles";
import { fleetReturnVelocity, withinPursuitTheater } from "./flightSupportEscort";
import { isCombatAlive } from "./flightThreats";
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
import { type NavigationContext, navigationContext, shipPhaseHash } from "./navigationContext";
import { isCapitalShip, shieldEnvelopeRadius } from "./shieldGeometry";
import { type CapitalFlightDoctrine, SHIP_DOCTRINES } from "./shipDoctrines";

export const FIGHTER_DISPERSAL_RADIUS = 200;
export const BROADSIDE_FLIP_COOLDOWN = 52; // 45-60 s spec range

export function shouldFlipBroadside(
  activeSideRatio: number,
  oppositeSideRatio: number,
  timeSinceLastFlip: number,
  cooldownSeconds = BROADSIDE_FLIP_COOLDOWN,
): boolean {
  return (
    activeSideRatio < 0.25 &&
    oppositeSideRatio > activeSideRatio + 0.2 &&
    timeSinceLastFlip >= cooldownSeconds
  );
}

export function fighterIngressHeading(bearing: number, wingIndex: number): number {
  const flank = [0, 1, -1][wingIndex % 3];
  return normalizeAngle(bearing + (flank * 40 * Math.PI) / 180);
}

// Sample wing density at echelon centers so every wingmate receives the same soft push.
// Short-range hull separation still handles individual craft without breaking the echelon.
export function fighterDispersal(ship: ShipState, ships: ShipState[]): Vector2 {
  if (ship.hullClass !== "strike_craft") return [0, 0];
  const key = (craft: ShipState) => `${craft.groupId}:${craft.wingIndex ?? "unassigned"}`;
  const wings = new Map<string, { sum: Vector2; count: number }>();
  for (const peer of ships) {
    if (!peer.isAlive || peer.team !== ship.team || peer.hullClass !== "strike_craft") continue;
    const wingKey = key(peer);
    const wing = wings.get(wingKey) ?? { sum: [0, 0], count: 0 };
    wing.sum = vecAdd(wing.sum, peer.pos);
    wing.count++;
    wings.set(wingKey, wing);
  }
  const ownKey = key(ship);
  const own = wings.get(ownKey);
  if (!own) return [0, 0];
  const center = vecScale(own.sum, 1 / own.count);
  let repulsion: Vector2 = [0, 0];
  for (const [wingKey, wing] of wings) {
    if (wingKey === ownKey) continue;
    const delta = vecSub(center, vecScale(wing.sum, 1 / wing.count));
    const distance = vecDistance([0, 0], delta);
    if (distance >= FIGHTER_DISPERSAL_RADIUS) continue;
    const away: Vector2 =
      distance > 1e-6 ? vecScale(delta, 1 / distance) : [0, ownKey < wingKey ? -1 : 1];
    const falloff = (1 - distance / FIGHTER_DISPERSAL_RADIUS) ** 2;
    repulsion = vecAdd(repulsion, vecScale(away, ship.maxSpeed * 0.8 * falloff));
  }
  return limitVelocity(repulsion, ship.maxSpeed);
}

function damageStandoffWeight(ship: ShipState): number {
  const shield = ship.shieldCurrent / Math.max(1, ship.shieldMax);
  const hull = ship.hullCurrent / Math.max(1, ship.hullMax);
  if (ship.hullClass === "missile_frigate") {
    let recovering = frigateShieldRecovery.has(ship);
    if (!recovering && shield <= 0) {
      frigateShieldRecovery.add(ship);
      recovering = true;
    } else if (recovering && shield >= FRIGATE_SHIELD_PULLBACK_EXIT) {
      frigateShieldRecovery.delete(ship);
      recovering = false;
    }
    return recovering || hull < 0.4 ? 1 : 0;
  }
  return shield <= 0 || hull < 0.4 ? 1 : 0;
}

// Predict shared corridors before hull separation must brake a head-on encounter.
function skirmishSpacing(ship: ShipState, ships: ShipState[]): Vector2 {
  let spacing: Vector2 = [0, 0];
  const preparedGrid = navigationContext(ships)?.separationGrid;
  const grid = preparedGrid?.ships === ships ? preparedGrid : undefined;
  grid?.query(ship, 600);
  for (
    let index = grid ? grid.nextIndex(0) : 0;
    index < ships.length;
    index = grid ? grid.nextIndex(index + 1) : index + 1
  ) {
    const peer = ships[index];
    if (!peer.isAlive || peer.id === ship.id || peer.hullClass === "strike_craft") continue;
    const delta = vecSub(peer.pos, ship.pos);
    const distance = vecDistance([0, 0], delta);
    if (distance < 1e-6 || distance > 600) continue;
    const direction = vecScale(delta, 1 / distance);
    const relative = vecSub(peer.velocity, ship.velocity);
    const arrival = clamp(-vecDot(delta, relative) / Math.max(1, vecDot(relative, relative)), 0, 3);
    const clearance = ship.size + peer.size + 100;
    const miss = vecDistance([0, 0], vecAdd(delta, vecScale(relative, arrival)));
    if (peer.team === ship.team) {
      if (distance < clearance * 2)
        spacing = vecSub(
          spacing,
          vecScale(direction, ship.maxSpeed * 0.4 * (1 - distance / (clearance * 2))),
        );
    } else if (arrival > 0 && miss < clearance) {
      // Reciprocal bearings produce opposite world-space offsets: both pass to their right.
      spacing = vecAdd(
        spacing,
        vecScale([-direction[1], direction[0]], ship.maxSpeed * 0.5 * (1 - miss / clearance)),
      );
    }
  }
  return spacing;
}

function defensiveStandoff(
  ship: ShipState,
  ships: ShipState[],
  velocity: Vector2,
  radius: number,
  finishingTarget?: ShipState,
): Vector2 {
  const damaged = damageStandoffWeight(ship) > 0;
  let correctedX = velocity[0];
  let correctedY = velocity[1];
  let changed = false;
  const nav = navigationContext(ships);
  const enemies =
    (damaged
      ? nav?.teamEnemies.get(ship.team)
      : nav?.teamEnemyCapitals.get(ship.team)) ?? ships;
  for (let i = 0; i < enemies.length; i++) {
    const enemy = enemies[i];
    // Fighter runs already manage their own clearance; capitals must not chase their
    // rapidly changing bearings with full-speed defensive translation.
    if (
      !enemy.isAlive ||
      enemy === finishingTarget ||
      enemy.team === ship.team ||
      enemy.hullClass === "strike_craft" ||
      (!damaged && !isCapitalShip(enemy))
    )
      continue;
    const dx = ship.pos[0] - enemy.pos[0];
    const dy = ship.pos[1] - enemy.pos[1];
    // Prediction uses actual momentum, not the progressively projected desired velocity.
    const dvx = ship.velocity[0] - enemy.velocity[0];
    const dvy = ship.velocity[1] - enemy.velocity[1];
    const longRange = ship.hullClass === "battleship" && enemy.hullClass === "dreadnought";
    const minimum = damaged || longRange ? radius : 500;
    const relativeSpeedBound = Math.abs(dvx) + Math.abs(dvy);
    const bound =
      minimum + (relativeSpeedBound * relativeSpeedBound) / 220 + 0.5 * relativeSpeedBound + 1e-6;
    const distanceSquared = dx * dx + dy * dy;
    if (distanceSquared >= bound * bound) continue;
    const distance = Math.sqrt(distanceSquared);
    if (distance < 1e-6) continue;
    const inverseDistance = 1 / distance;
    const towardX = (enemy.pos[0] - ship.pos[0]) * inverseDistance;
    const towardY = (enemy.pos[1] - ship.pos[1]) * inverseDistance;
    const closing = Math.max(0, dvx * towardX + dvy * towardY);
    const predictedDistance = distance - closing * (closing / 220 + 0.5);
    if (predictedDistance >= minimum) continue;
    const retreat = clamp((minimum - predictedDistance) * 0.7, 0, ship.maxSpeed * 0.65);
    const blend = clamp((minimum - predictedDistance) / 20, 0, 1);
    const inward = correctedX * towardX + correctedY * towardY;
    if (inward > -retreat) {
      correctedX -= towardX * (inward + retreat) * blend;
      correctedY -= towardY * (inward + retreat) * blend;
      changed = true;
    }
  }
  return changed ? [correctedX, correctedY] : velocity;
}

export function spinalEscape(
  ship: ShipState,
  ships: ShipState[],
  projectiles: ProjectileState[],
  time: number,
): Vector2 {
  return OrdnanceAvoidanceBlock(ship, projectiles, ships, time);
}

function primaryGun(ship: ShipState, mount: "spinal" | "missile"): TurretMountState | undefined {
  return ship.turrets.find((t) =>
    mount === "spinal" ? t.isSpinalGimbal : t.weapon.weaponType === "missile",
  );
}

function interceptBearing(
  ship: ShipState,
  target: ShipState,
  gun: TurretMountState | undefined,
  dx: number,
  dy: number,
): number {
  let aimX = dx;
  let aimY = dy;
  if (gun) {
    const intercept = interceptTime(
      vecSub(target.pos, mountPosition(ship, gun)),
      target.velocity,
      gun.weapon.projectileSpeed,
    );
    if (intercept !== null) {
      aimX = target.pos[0] + target.velocity[0] * intercept - ship.pos[0];
      aimY = target.pos[1] + target.velocity[1] * intercept - ship.pos[1];
    }
  }
  return Math.atan2(aimY, aimX);
}

function updateBroadsideManeuver(
  ship: ShipState,
  target: ShipState,
  gun: TurretMountState | undefined,
  aimBearing: number,
  doctrine: CapitalFlightDoctrine,
  dx: number,
  dy: number,
  distance: number,
): void {
  const returnTime =
    Math.abs(normalizeAngle(aimBearing - ship.heading)) / Math.max(ship.turnRate, 0.01);
  const relativeX = target.velocity[0] - ship.velocity[0];
  const relativeY = target.velocity[1] - ship.velocity[1];
  const bearingRate = Math.abs(dx * relativeY - dy * relativeX) / Math.max(1, distance * distance);
  const slot = Number(ship.id.split("_").at(-1)) || 0;
  const fallbackSide = slot % 2 === 0 ? 1 : -1;
  let initialSide = ship.broadsideSide;
  if (initialSide === undefined) {
    if (ship.hullModel === "human_obereg_giant") {
      const starboardError = Math.abs(
        normalizeAngle(aimBearing - doctrine.broadside.arcOffset - ship.heading),
      );
      const portError = Math.abs(
        normalizeAngle(aimBearing + doctrine.broadside.arcOffset - ship.heading),
      );
      initialSide = portError < starboardError ? -1 : starboardError < portError ? 1 : fallbackSide;
    } else {
      initialSide = fallbackSide;
    }
  }
  // Import legacy capital state once, then expose reducer output to existing callers.
  const previous =
    ship.broadsideCycle ??
    (ship.maneuverTargetId
      ? {
          phase: ship.capitalManeuver ?? "bow_acquire",
          targetId: ship.maneuverTargetId,
          side: initialSide,
          lastShot: ship.lastManeuverShot,
        }
      : undefined);
  const cycle = reduceBroadsideCycle(previous, {
    targetId: target.id,
    initialSide,
    lastShot: gun?.lastFiredTime,
    cooldown: gun?.cooldownTimer ?? 0,
    reacquireTime: returnTime + 0.25 + bearingRate * 2,
    alternateAfterShot: doctrine.broadside.alternateAfterShot,
  });
  ship.broadsideCycle = cycle;
  ship.capitalManeuver = cycle.phase;
  ship.maneuverTargetId = cycle.targetId;
  ship.broadsideSide = cycle.side;
  ship.lastManeuverShot = cycle.lastShot;
}

function standoffDistance(
  ship: ShipState,
  target: ShipState,
  gun: TurretMountState | undefined,
  order: GroupOrder,
  doctrine: CapitalFlightDoctrine,
): number {
  let offensiveRange = 0;
  let secondaryRange = 0;
  for (const turret of ship.turrets) {
    if (turret.weapon.weaponType === "point_defense") continue;
    offensiveRange = Math.max(offensiveRange, turret.weapon.range);
    if (turret !== gun) secondaryRange = Math.max(secondaryRange, turret.weapon.range);
  }
  const primaryRange = gun?.weapon.range ?? (ship.hullClass === "carrier" ? 1140 : offensiveRange);
  secondaryRange ||= primaryRange;
  const nominal =
    order.stance === "max_range"
      ? Math.min(primaryRange * 0.85, Math.max(1500, doctrine.optimalDistanceLimit ?? 1500))
      : order.stance === "brawl"
        ? doctrine.brawlDistance
        : Math.min(secondaryRange * 0.9, doctrine.optimalDistanceLimit);
  const shieldRatio = ship.shieldCurrent / Math.max(1, ship.shieldMax);
  // Keep both weapon roles in range during defensive broadsides.
  return Math.max(
    nominal +
      (order.stance === "optimal_range" ? 60 * clamp((0.35 - shieldRatio) / 0.35, 0, 1) : 0),
    target.hullClass === "strike_craft" ? 0 : secondaryRange * 0.9 * damageStandoffWeight(ship),
  );
}

function fleetBearing(
  ship: ShipState,
  target: ShipState,
  sumX: number,
  sumY: number,
  count: number,
): number {
  const inverseCount = count ? 1 / count : 0;
  const centerX = count ? sumX * inverseCount : target.pos[0];
  const centerY = count ? sumY * inverseCount : target.pos[1];
  return Math.atan2(centerY - ship.pos[1], centerX - ship.pos[0]);
}

export function carrierStandoffVelocity(
  ship: ShipState,
  ships: ShipState[],
  safeRadius = ARENA_RADIUS,
): Vector2 {
  const context = navigationContext(ships);
  let enemyCenter: Vector2;
  let anchor: Vector2;
  let drift: Vector2;
  let enemies: readonly ShipState[];
  if (context) {
    const centroid = context.getTeamCentroid(ship.team);
    if (centroid.enemyCombatCount === 0) return [0, 0];
    const invEnemy = 1 / centroid.enemyCombatCount;
    enemyCenter = [centroid.enemyCombatSumX * invEnemy, centroid.enemyCombatSumY * invEnemy];
    if (centroid.capitalCount > 0) {
      const invCap = 1 / centroid.capitalCount;
      anchor = [centroid.capitalSumX * invCap, centroid.capitalSumY * invCap];
      drift = [centroid.capitalVx * invCap, centroid.capitalVy * invCap];
    } else {
      anchor = enemyCenter;
      drift = [0, 0];
    }
    enemies = context.teamEnemyCapitals.get(ship.team) ?? ships;
  } else {
    const filteredEnemies = ships.filter((peer) => isCombatAlive(peer) && peer.team !== ship.team);
    if (!filteredEnemies.length) return [0, 0];
    const capitals = ships.filter(
      (peer) =>
        isCombatAlive(peer) &&
        peer.team === ship.team &&
        ["battleship", "dreadnought", "cruiser"].includes(peer.hullClass),
    );
    const center = (peers: ShipState[]) =>
      vecScale(
        peers.reduce<Vector2>((sum, peer) => vecAdd(sum, peer.pos), [0, 0]),
        1 / peers.length,
      );
    enemyCenter = center(filteredEnemies);
    anchor = capitals.length ? center(capitals) : enemyCenter;
    drift = capitals.length
      ? vecScale(
          capitals.reduce<Vector2>((sum, peer) => vecAdd(sum, peer.velocity), [0, 0]),
          1 / capitals.length,
        )
      : ([0, 0] as Vector2);
    enemies = filteredEnemies;
  }
  const hasCapitals = context
    ? context.getTeamCentroid(ship.team).capitalCount > 0
    : anchor !== enemyCenter;
  const forward = vecNormalize(vecSub(enemyCenter, hasCapitals ? anchor : ship.pos));
  const direction: Vector2 =
    vecDistance([0, 0], forward) > 1e-6
      ? forward
      : [Math.cos(ship.heading), Math.sin(ship.heading)];
  let station = vecSub(anchor, vecScale(direction, 1400));
  const allies = context?.teams.get(ship.team) ?? ships;
  let carrierIndex = 0;
  let carrierCount = 0;
  for (let i = 0; i < allies.length; i++) {
    const peer = allies[i];
    if (peer.isAlive && peer.team === ship.team && peer.hullClass === "carrier") {
      if (peer.id < ship.id) carrierIndex++;
      carrierCount++;
    }
  }
  if (carrierCount > 1) {
    const slot = carrierIndex - (carrierCount - 1) / 2;
    const lateral = slot * 450;
    const echelon = Math.abs(slot) * 150;
    const perp: Vector2 = [-direction[1], direction[0]];
    station = vecAdd(vecSub(station, vecScale(direction, echelon)), vecScale(perp, lateral));
  }
  const maxStationRadius = Math.min(safeRadius * 0.8, Math.max(0, safeRadius - 220));
  const stationDist = Math.hypot(station[0], station[1]);
  if (stationDist > maxStationRadius && stationDist > 1e-6) {
    station = vecScale(station, maxStationRadius / stationDist);
  }
  let velocity = vecAdd(drift, vecScale(vecSub(station, ship.pos), 0.6));
  for (const enemy of enemies) {
    if (!isCombatAlive(enemy) || enemy.team === ship.team || !isCapitalShip(enemy)) continue;
    const distance = vecDistance(ship.pos, enemy.pos);
    if (distance >= 1500) continue;
    const toward =
      distance > 1e-6 ? vecScale(vecSub(enemy.pos, ship.pos), 1 / distance) : direction;
    const retreatSpeed = Math.min(ship.maxSpeed, Math.max(0, (1400 - distance) * 0.8));
    const closing = vecDot(vecSub(velocity, enemy.velocity), toward);
    if (closing > -retreatSpeed)
      velocity = vecSub(velocity, vecScale(toward, closing + retreatSpeed));
  }
  const shipDist = Math.hypot(ship.pos[0], ship.pos[1]);
  if (shipDist > maxStationRadius && shipDist > 1e-6) {
    const outward: Vector2 = [ship.pos[0] / shipDist, ship.pos[1] / shipDist];
    const radial = vecDot(velocity, outward);
    const pullIn = Math.min(ship.maxSpeed * 0.8, (shipDist - maxStationRadius) * 0.6);
    if (radial > -pullIn) {
      velocity = vecSub(velocity, vecScale(outward, radial + pullIn));
    }
  }
  return limitVelocity(vecAdd(velocity, calculateSeparation(ship, ships)), ship.maxSpeed);
}

interface TeamCapitalStats {
  enemySumX: number;
  enemySumY: number;
  enemyCount: number;
  hasHostileDreadnought: boolean;
  hasNonFighterEnemy: boolean;
  weaveCount: number;
  skirmishLeaders: Map<ShipState["hullClass"], ShipState>;
}

const teamCapitalStatsCache = new WeakMap<NavigationContext, Map<number, TeamCapitalStats>>();
const cruiserShieldRecovery = new WeakSet<ShipState>();
const CRUISER_SHIELD_PULLBACK_ENTER = 0.15;
const CRUISER_SHIELD_PULLBACK_EXIT = 0.5;
const frigateShieldRecovery = new WeakSet<ShipState>();
const FRIGATE_SHIELD_PULLBACK_EXIT = 0.35;
const missileTubesScratch: TurretMountState[] = [];
const CAPITAL_INTENT_STAGGER = 4;

function getTeamCapitalStats(context: NavigationContext, team: number): TeamCapitalStats {
  let byTeam = teamCapitalStatsCache.get(context);
  if (!byTeam) {
    byTeam = new Map<number, TeamCapitalStats>();
    teamCapitalStatsCache.set(context, byTeam);
  }
  let stats = byTeam.get(team);
  if (stats) return stats;
  const centroid = context.getTeamCentroid(team);
  let weaveCount = 0;
  const skirmishLeaders = new Map<ShipState["hullClass"], ShipState>();
  const allies = context.teams.get(team);
  if (allies) {
    for (let i = 0; i < allies.length; i++) {
      const peer = allies[i];
      if (!peer.isAlive) continue;
      const peerDoctrine = SHIP_DOCTRINES[peer.hullClass].flight;
      if (peerDoctrine.kind === "skirmish" && !skirmishLeaders.has(peer.hullClass)) {
        skirmishLeaders.set(peer.hullClass, peer);
      }
      if (peerDoctrine.kind === "capital" && peerDoctrine.formationWeave) {
        weaveCount++;
      }
    }
  }
  stats = {
    enemySumX: centroid.enemySumX,
    enemySumY: centroid.enemySumY,
    enemyCount: centroid.enemyCount,
    hasHostileDreadnought: centroid.hasHostileDreadnought,
    hasNonFighterEnemy: centroid.hasNonFighterEnemy,
    weaveCount,
    skirmishLeaders,
  };
  byTeam.set(team, stats);
  return stats;
}

export function capitalIntent(
  ship: ShipState,
  target: ShipState,
  ships: ShipState[],
  order: GroupOrder,
  time = 0,
  projectiles: ProjectileState[] = [],
): FlightIntent {
  const flight = SHIP_DOCTRINES[ship.hullClass].flight;
  const context = navigationContext(ships);
  let hasHostileDreadnought = false;
  let hasNonFighterEnemy = false;
  let formationWeaveCount = 0;
  let leader: ShipState | undefined;
  let enemySumX = 0;
  let enemySumY = 0;
  let enemyCount = 0;
  if (context) {
    const stats = getTeamCapitalStats(context, ship.team);
    enemySumX = stats.enemySumX;
    enemySumY = stats.enemySumY;
    enemyCount = stats.enemyCount;
    hasHostileDreadnought = stats.hasHostileDreadnought;
    hasNonFighterEnemy = stats.hasNonFighterEnemy;
    leader = flight.kind === "skirmish" ? stats.skirmishLeaders.get(ship.hullClass) : undefined;
    formationWeaveCount =
      stats.weaveCount - Number(flight.kind === "capital" && flight.formationWeave);
  } else {
    for (const peer of ships) {
      if (!peer.isAlive) continue;
      if (peer.team !== ship.team) {
        // Bearing includes docked/debris enemies; pursuit's presence predicate does not.
        enemySumX += peer.pos[0];
        enemySumY += peer.pos[1];
        enemyCount++;
        hasHostileDreadnought ||= peer.hullClass === "dreadnought";
        hasNonFighterEnemy ||=
          !peer.isDocked && !peer.isDebris && peer.hullClass !== "strike_craft";
        continue;
      }
      if (
        flight.kind === "skirmish" &&
        peer.hullClass === ship.hullClass &&
        (!leader || compareById(peer, leader) < 0)
      )
        leader = peer;
      const peerDoctrine = SHIP_DOCTRINES[peer.hullClass].flight;
      if (peer.id !== ship.id && peerDoctrine.kind === "capital" && peerDoctrine.formationWeave)
        formationWeaveCount++;
    }
  }
  if (!withinPursuitTheater(ship, target, ships, hasNonFighterEnemy)) {
    ship.navigationTargetId = undefined;
    ship.maneuverTargetId = undefined;
    const velocity = fleetReturnVelocity(ship, ships);
    return { heading: Math.atan2(velocity[1], velocity[0]), velocity, rangePhase: "engage" };
  }
  const dx = target.pos[0] - ship.pos[0];
  const dy = target.pos[1] - ship.pos[1];
  if (ship.hullClass === "carrier") {
    return {
      heading: Math.atan2(dy, dx),
      velocity: carrierStandoffVelocity(ship, ships, activeArenaRadius(time)),
      rangePhase: "engage",
    };
  }
  // Non-capital callers historically used the cruiser movement envelope.
  const doctrine =
    flight.kind === "capital" || flight.kind === "skirmish"
      ? flight
      : (SHIP_DOCTRINES.cruiser.flight as CapitalFlightDoctrine);
  const damagedWeight = damageStandoffWeight(ship);
  const cachedDecision = context?.persistentCache
    ? context.cache.capitalIntentDecisions.get(ship)
    : undefined;
  const refreshDecision =
    cachedDecision &&
    cachedDecision.tick !== context!.tick &&
    (context!.tick + shipPhaseHash(ship.id)) % CAPITAL_INTENT_STAGGER === 0;
  const useCachedDecision = Boolean(
    context?.persistentCache &&
      cachedDecision &&
      !refreshDecision &&
      context.tick - cachedDecision.tick < CAPITAL_INTENT_STAGGER &&
      cachedDecision.fleetSignature === context.fleetSignature &&
      cachedDecision.target === target &&
      isCombatAlive(target) &&
      cachedDecision.orderPriority === order.priority &&
      cachedDecision.orderStance === order.stance &&
      cachedDecision.damagedWeight === damagedWeight,
  );
  const gun = useCachedDecision ? cachedDecision!.gun : primaryGun(ship, doctrine.primaryMount);
  const distance = Math.sqrt(dx * dx + dy * dy);
  const aimBearing = interceptBearing(ship, target, gun, dx, dy);
  if (closeToKillTarget(ship, target) && damagedWeight === 0) {
    const clearance = ship.size + target.size + 120;
    const approach = StandoffApproachBlock(ship, target, clearance, 0, {
      ...doctrine.approach,
      standoffThreshold: clearance + 50,
      aimBearing,
      forwardSpeedRatio: 1,
      dx,
      dy,
      distance,
    });
    let velocity = vecAdd(approach.velocity, calculateSeparation(ship, ships));
    const evasive = OrdnanceAvoidanceBlock(ship, projectiles, ships, time, "torpedo", velocity);
    const evadingOrdnance = evasive !== velocity;
    velocity = evasive;
    return {
      ...approach,
      evadingOrdnance,
      velocity: limitVelocity(
        defensiveStandoff(ship, ships, velocity, clearance, target),
        ship.maxSpeed,
      ),
    };
  }
  if (doctrine.kind === "skirmish") {
    missileTubesScratch.length = 0;
    for (let i = 0; i < ship.turrets.length; i++) {
      const turret = ship.turrets[i];
      if (turret.weapon.weaponType === "missile") missileTubesScratch.push(turret);
    }
    const salvo = salvoReload(missileTubesScratch, ship.skirmishCycle?.lastSalvoShot);
    const slot = Number(ship.id.split("_").at(-1)) || 0;
    const leaderSlot = leader ? Number(leader.id.split("_").at(-1)) || 0 : slot;
    const cooperativeSide = leaderSlot % 2 === 0 ? 1 : -1;
    const previousPhase = ship.skirmishCycle?.phase;
    ship.skirmishCycle = reduceSkirmishCycle(ship.skirmishCycle, {
      targetId: target.id,
      initialSide: cooperativeSide,
      reload: salvo.reloadRatio * salvo.reloadDuration,
      salvoComplete: salvo.salvoComplete,
      lastShot: salvo.lastShot,
      breakoffReload: doctrine.breakoffReload,
      reacquireReload: doctrine.reacquireReload,
    });
    const safeRadius = activeArenaRadius(time);
    if (
      ship.skirmishCycle.phase === "breakoff" &&
      previousPhase !== "breakoff" &&
      arenaAnticipation(vecDistance([0, 0], ship.pos), safeRadius) > 0
    ) {
      const bearing = Math.atan2(dy, dx);
      const side = ship.skirmishCycle.side;
      const radial = (angle: number) => vecDot(ship.pos, [Math.cos(angle), Math.sin(angle)]);
      if (
        radial(bearing - side * doctrine.breakoffAngle) <
        radial(bearing + side * doctrine.breakoffAngle)
      )
        ship.skirmishCycle.side = -side;
    }
    const effectiveDesiredDistance = Math.min(
      Math.max(
        doctrine.desiredDistance,
        (gun?.weapon.range ?? doctrine.desiredDistance) * 0.9 * damageStandoffWeight(ship),
      ),
      safeRadius * 0.75,
    );
    const effectiveStandoffRadius = Math.min(
      Math.max(doctrine.desiredDistance, (gun?.weapon.range ?? 0) * 0.9),
      safeRadius * 0.75,
    );
    let intent = HitAndRunSkirmishBlock(
      ship,
      target,
      doctrine.breakoffAngle,
      ship.maxSpeed * doctrine.breakoffSpeedRatio,
      {
        doctrine: {
          ...doctrine,
          desiredDistance: effectiveDesiredDistance,
        },
        engagementRange: gun?.weapon.range ?? doctrine.desiredDistance,
        ships,
        safeRadius,
      },
    );
    if (ship.skirmishCycle.phase === "breakoff" && intent.rangePhase !== "approach") {
      const corrected = arenaVelocity(ship, intent.velocity, ships, safeRadius);
      if (vecDistance([0, 0], corrected) > 1e-6) {
        const heading = Math.atan2(corrected[1], corrected[0]);
        intent = {
          ...intent,
          heading,
          velocity: vecScale(
            [Math.cos(heading), Math.sin(heading)],
            vecDistance([0, 0], intent.velocity),
          ),
        };
      }
    }
    const sep = calculateSeparation(ship, ships);
    const rawVelocity = vecAdd(vecAdd(intent.velocity, skirmishSpacing(ship, ships)), sep);
    const evasiveVelocity = OrdnanceAvoidanceBlock(
      ship,
      projectiles,
      ships,
      time,
      "torpedo",
      rawVelocity,
    );
    if (evasiveVelocity !== rawVelocity) {
      const combined = vecAdd(evasiveVelocity, sep);
      return {
        ...intent,
        velocity: limitVelocity(
          defensiveStandoff(
            ship,
            ships,
            vecDistance([0, 0], sep) > 1e-4 ? combined : evasiveVelocity,
            effectiveStandoffRadius,
          ),
          ship.maxSpeed,
        ),
        evadingOrdnance: true,
      };
    }
    const clampedVelocity =
      ship.hullClass === "missile_frigate" || intent.rangePhase === "approach"
        ? clampLateralVelocity(
            { heading: intent.heading, maxSpeed: ship.maxSpeed },
            rawVelocity,
            doctrine.lateralSpeedRatio,
            intent.rangePhase ?? "engage",
          )
        : rawVelocity;
    const retreatVelocity = defensiveStandoff(
      ship,
      ships,
      clampedVelocity,
      effectiveStandoffRadius,
    );
    const finalVelocity = limitVelocity(retreatVelocity, ship.maxSpeed);
    let heading = intent.heading;
    if (retreatVelocity !== clampedVelocity) {
      const speed = Math.hypot(finalVelocity[0], finalVelocity[1]);
      if (speed > 1e-6) heading = Math.atan2(finalVelocity[1], finalVelocity[0]);
    }
    return {
      ...intent,
      heading,
      velocity: finalVelocity,
    };
  }
  updateBroadsideManeuver(ship, target, gun, aimBearing, doctrine, dx, dy, distance);
  const noseSniperGiant = ship.hullModel === "alien_monolith_giant";
  const broadsideGiant = ship.hullModel === "human_obereg_giant";
  const side = ship.broadsideCycle?.side ?? 1;
  let radius: number;
  let standoffThreshold: number;
  if (useCachedDecision) {
    radius = cachedDecision!.radius;
    standoffThreshold = cachedDecision!.standoffThreshold;
  } else {
    const maxOffensiveRange = broadsideGiant
      ? ship.turrets.reduce(
          (max, t) =>
            t.weapon.weaponType === "point_defense" ? max : Math.max(max, t.weapon.range),
          0,
        )
      : 0;
    const sniperRange = noseSniperGiant ? (gun?.weapon.range ?? 0) : 0;
    radius = Math.max(
      standoffDistance(ship, target, gun, order, doctrine),
      ship.hullClass === "battleship" && hasHostileDreadnought
        ? (gun?.weapon.range ?? 0) * 0.85
        : 0,
      broadsideGiant ? maxOffensiveRange * 0.9 : 0,
      noseSniperGiant ? sniperRange * 0.95 : 0,
    );
    const threshold = doctrine.standoffThreshold;
    standoffThreshold = broadsideGiant
      ? maxOffensiveRange
      : noseSniperGiant
        ? sniperRange
        : "distance" in threshold
          ? threshold.distance
          : radius + threshold.margin;
    if (context?.persistentCache) {
      context.cache.capitalIntentDecisions.set(ship, {
        tick: context.tick,
        fleetSignature: context.fleetSignature,
        target,
        orderPriority: order.priority,
        orderStance: order.stance,
        damagedWeight,
        gun,
        radius,
        standoffThreshold,
        hasHostileDreadnought,
        hasNonFighterEnemy,
      });
    }
  }
  const rangePhase = classifyRange(distance, standoffThreshold);
  const closing = rangePhase === "approach";
  const boundary = clamp(
    (vecDistance([0, 0], ship.pos) - (activeArenaRadius(time) - 200)) / 200,
    0,
    1,
  );
  const lateralSpeedRatio = broadsideGiant ? 0.18 : doctrine.lateralSpeedRatio;
  const line = doctrine.formationWeave && !closing && formationWeaveCount > 0;
  const slot = Number(ship.id.split("_").at(-1)) || 0;
  const phase = time * 0.35 + slot * 2.1;
  const rawLateralBias =
    closing || noseSniperGiant
      ? 0
      : line
        ? ship.maxSpeed * 0.25 * Math.cos(phase)
        : boundary * ship.maxSpeed * 0.6 * side;
  const lateralBias = broadsideGiant ? rawLateralBias * 0.5 : rawLateralBias;
  const hasSpinalGimbal =
    doctrine.primaryMount === "spinal" && ship.turrets.some((mount) => mount.isSpinalGimbal);
  const reverseAlongHull = (noseSniperGiant || hasSpinalGimbal) && distance < radius;
  const curvedFlank =
    broadsideGiant &&
    closing &&
    distance > standoffThreshold * 0.9 &&
    distance < standoffThreshold * 1.1;
  let flankHeading: number | undefined;
  let flankDir: Vector2 | undefined;
  if (curvedFlank) {
    const farOffset = 0;
    const nearOffset = Math.min(doctrine.broadside.arcOffset, (60 * Math.PI) / 180);
    const nearBlend = clamp(
      (standoffThreshold * 1.1 - distance) / Math.max(1, standoffThreshold * 0.2),
      0,
      1,
    );
    const smoothBlend = nearBlend * nearBlend * (3 - 2 * nearBlend);
    const approachArcOffset = farOffset + (nearOffset - farOffset) * smoothBlend;
    flankHeading = normalizeAngle(Math.atan2(dy, dx) - side * approachArcOffset);
    flankDir = [Math.cos(flankHeading), Math.sin(flankHeading)];
  }
  const approach = StandoffApproachBlock(ship, target, radius, lateralBias, {
    ...doctrine.approach,
    reverseSpeedRatio: noseSniperGiant ? 0.58 : doctrine.approach.reverseSpeedRatio,
    standoffThreshold,
    aimBearing,
    reverseScale: doctrine.boundaryRetreatDamping ? 1 - boundary : 1,
    radialBias: line && !noseSniperGiant ? ship.maxSpeed * 0.2 * Math.sin(phase) : 0,
    direction: reverseAlongHull
      ? [Math.cos(ship.heading), Math.sin(ship.heading)]
      : flankDir,
    dx,
    dy,
    distance,
  });
  if (flankHeading !== undefined) approach.heading = flankHeading;
  const weaving =
    !noseSniperGiant &&
    !approach.closing &&
    (doctrine.broadside.continuous || ship.broadsideCycle?.phase === "broadside_hold");
  const intent = weaving
    ? BroadsideWeaveBlock(ship, target, doctrine.broadside.arcOffset, side, standoffThreshold, {
        bearing:
          doctrine.broadside.bearing === "fleet"
            ? fleetBearing(ship, target, enemySumX, enemySumY, enemyCount)
            : aimBearing,
        radialSpeed: approach.radialSpeed,
        lateralBias,
        dx,
        dy,
        distance,
      })
    : approach;
  let velocity = vecAdd(intent.velocity, calculateSeparation(ship, ships));
  if (rangePhase === "engage")
    velocity = clampLateralVelocity(ship, velocity, lateralSpeedRatio);
  if (doctrine.avoidTorpedoes)
    velocity = OrdnanceAvoidanceBlock(ship, projectiles, ships, time, "torpedo", velocity);
  if (rangePhase === "approach")
    velocity = clampLateralVelocity(
      { heading: intent.heading, maxSpeed: ship.maxSpeed },
      velocity,
      lateralSpeedRatio,
      rangePhase,
    );
  const retreatVelocity = defensiveStandoff(ship, ships, velocity, radius);
  let finalVelocity = limitVelocity(retreatVelocity, ship.maxSpeed);
  let heading = intent.heading;
  if (ship.hullClass === "cruiser") {
    const shieldRatio = ship.shieldMax > 0 ? ship.shieldCurrent / ship.shieldMax : 1;
    let inShieldRecovery = cruiserShieldRecovery.has(ship);
    if (!inShieldRecovery && ship.shieldMax > 0 && shieldRatio <= CRUISER_SHIELD_PULLBACK_ENTER) {
      cruiserShieldRecovery.add(ship);
      inShieldRecovery = true;
    } else if (
      inShieldRecovery &&
      (ship.shieldMax <= 0 || shieldRatio >= CRUISER_SHIELD_PULLBACK_EXIT)
    ) {
      cruiserShieldRecovery.delete(ship);
      inShieldRecovery = false;
    }
    if (
      damagedWeight > 0 &&
      (retreatVelocity !== velocity || finalVelocity[0] * dx + finalVelocity[1] * dy < 0)
    ) {
      const speed = Math.hypot(finalVelocity[0], finalVelocity[1]);
      if (speed > 1e-6) {
        heading = Math.atan2(finalVelocity[1], finalVelocity[0]);
        finalVelocity = vecScale(finalVelocity, ship.maxSpeed / speed);
      }
    } else if (inShieldRecovery && boundary < 0.65 && distance < radius) {
      let hasAlly = false;
      for (let i = 0; i < ships.length; i++) {
        const peer = ships[i];
        if (peer.isAlive && !peer.isDebris && peer.team === ship.team && peer.id !== ship.id) {
          hasAlly = true;
          break;
        }
      }
      if (hasAlly) {
        const threatX = enemyCount > 0 ? enemySumX / enemyCount : target.pos[0];
        const threatY = enemyCount > 0 ? enemySumY / enemyCount : target.pos[1];
        const awayX = ship.pos[0] - threatX;
        const awayY = ship.pos[1] - threatY;
        const awayDist = Math.hypot(awayX, awayY);
        if (awayDist > 1e-6) {
          const dirX = awayX / awayDist;
          const dirY = awayY / awayDist;
          finalVelocity = [dirX * ship.maxSpeed, dirY * ship.maxSpeed];
          heading = Math.atan2(dirY, dirX);
        }
      }
    }
  }
  return {
    ...intent,
    heading,
    velocity: finalVelocity,
  };
}

export function dogfightTarget(
  ship: ShipState,
  ships: ShipState[],
  time: number,
): ShipState | null {
  const context = navigationContext(ships);
  const previousId = ship.dogfightTargetId;
  let best: ShipState | null = null;
  let bestScore = -Infinity;
  let current: ShipState | null = null;
  let currentScore = -Infinity;
  const grid = context?.separationGrid.ships === ships ? context.separationGrid : undefined;
  const shipPosX = ship.pos[0];
  const shipPosY = ship.pos[1];
  const shipVelX = ship.velocity[0];
  const shipVelY = ship.velocity[1];
  grid?.query(ship, 600);
  let evaluated = 0;
  for (
    let index = grid ? grid.nextIndex(0) : 0;
    index < ships.length;
    index = grid ? grid.nextIndex(index + 1) : index + 1
  ) {
    const enemy = ships[index];
    if (
      !isCombatAlive(enemy) ||
      enemy.team === ship.team ||
      (enemy.hullClass !== "strike_craft" && enemy.hullClass !== "scout")
    )
      continue;
    const rx = enemy.pos[0] - shipPosX;
    const ry = enemy.pos[1] - shipPosY;
    const distSq = rx * rx + ry * ry;
    if (distSq > 600 * 600 || !withinPursuitTheater(ship, enemy, ships)) continue;
    const vx = enemy.velocity[0] - shipVelX;
    const vy = enemy.velocity[1] - shipVelY;
    const distance = Math.sqrt(distSq);
    const t = clamp(-(rx * vx + ry * vy) / Math.max(1e-6, vx * vx + vy * vy), 0, 1.5);
    const ax = rx + vx * t;
    const ay = ry + vy * t;
    const approach = Math.sqrt(ax * ax + ay * ay);
    const threat = distance <= 600 || (t > 0 && approach < 120);
    const retained =
      enemy.id === ship.dogfightTargetId &&
      distance <= 600 &&
      time - (ship.lastThreatTime ?? 0) < 1;
    if (!threat && !retained) continue;
    const angle = Math.abs(normalizeAngle(Math.atan2(ry, rx) - ship.heading));
    const assignments = context
      ? context.count(context.dogfightAssignments, ship, enemy.id, previousId)
      : ships.filter(
          (s) =>
            s.isAlive &&
            s.id !== ship.id &&
            s.team === ship.team &&
            s.groupId === ship.groupId &&
            s.dogfightTargetId === enemy.id,
        ).length;
    const score =
      3 * clamp(1 - approach / 600, 0, 1) +
      2 * clamp(1 - angle / (Math.PI / 4), 0, 1) +
      damagedTargetPriority(enemy) +
      squadFocusPriority(assignments) -
      distance / 600;
    if (enemy.id === ship.dogfightTargetId) {
      current = enemy;
      currentScore = score;
      if (threat) ship.lastThreatTime = time;
    }
    if (score > bestScore) {
      best = enemy;
      bestScore = score;
    }
    if (++evaluated >= 24) break;
  }
  if (current && bestScore <= currentScore + 0.2 * Math.max(1, Math.abs(currentScore)))
    return current;
  if (best) ship.lastThreatTime = time;
  ship.dogfightTargetId = best?.id;
  if (context) {
    context.adjust(context.dogfightAssignments, ship, previousId, -1);
    context.adjust(context.dogfightAssignments, ship, ship.dogfightTargetId, 1);
  }
  return best;
}

export function safeRally(
  target: ShipState,
  heading: number,
  members: ShipState[],
  enemies: ShipState[],
  standoff: number,
): Vector2 {
  const bx = -Math.cos(heading);
  const by = -Math.sin(heading);
  let footprint = 0;
  for (let i = 0; i < members.length; i++) {
    const s = members[i];
    const f = Math.abs(s.wingSlot ?? 0) * 60 + s.size;
    if (f > footprint) footprint = f;
  }
  const team = members[0]?.team;
  const context = navigationContext(enemies);
  const pdEnemies =
    context && team !== undefined ? context.pointDefenseEnemiesByTeam.get(team) : undefined;
  const list = pdEnemies ?? enemies;
  const targetX = target.pos[0];
  const targetY = target.pos[1];
  let distance = standoff;
  for (let i = 0; i < list.length; i++) {
    const enemy = list[i];
    if (!enemy.isAlive || enemy.team === team) continue;
    const enemyX = enemy.pos[0];
    const enemyY = enemy.pos[1];
    const eCos = Math.cos(enemy.heading);
    const eSin = Math.sin(enemy.heading);
    const turrets = enemy.turrets;
    for (let t = 0; t < turrets.length; t++) {
      const mount = turrets[t];
      if (mount.weapon.weaponType !== "point_defense") continue;
      const mx = enemyX + mount.offset[0] * eCos - mount.offset[1] * eSin;
      const my = enemyY + mount.offset[0] * eSin + mount.offset[1] * eCos;
      const ox = mx - targetX;
      const oy = my - targetY;
      const along = ox * bx + oy * by;
      const crossSq = Math.max(0, ox * ox + oy * oy - along * along);
      const radius = mount.weapon.range + 80 + footprint;
      const radiusSq = radius * radius;
      if (crossSq < radiusSq) {
        const candidate = along + Math.sqrt(radiusSq - crossSq);
        if (candidate > distance) distance = candidate;
      }
    }
  }
  const isMosquitoWing = members.length > 0 && members.every((m) => m.hullModel === "mosquito");
  if (isMosquitoWing) {
    // Keep mosquito wings cohesive instead of throwing staging/egress past long-range flak.
    const maxDistance = Math.max(standoff, shieldEnvelopeRadius(target) + 520);
    if (distance > maxDistance) distance = maxDistance;
  }
  return [targetX + bx * distance, targetY + by * distance];
}
