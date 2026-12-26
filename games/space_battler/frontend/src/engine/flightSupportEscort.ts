import type { ShipState, Vector2 } from "../types/combat";
import {
  formationVelocity,
  LowHealthRetreatBlock,
  limitVelocity,
  StandoffApproachBlock,
} from "./flightBehaviors";
import { isCombatAlive } from "./flightThreats";
import {
  clamp,
  compareById,
  rotatePoint,
  vecAdd,
  vecDistance,
  vecDot,
  vecNormalize,
  vecScale,
  vecSub,
} from "./math2d";
import {
  antiKitePursuitLimit,
  distanceSquared,
  navigationContext,
  shipPhaseHash,
} from "./navigationContext";
import { GRID_FLAG_ALIVE, GRID_FLAG_STRIKE_CRAFT } from "./separationSpatialGrid";
import { activeShieldRadius, escortCapitalStandoff, isCapitalShip, isHeavyCapitalShip } from "./shieldGeometry";
import { SHIP_DOCTRINES } from "./shipDoctrines";

// Same world-space chirality for reciprocal opponents; never derived from heading error.
export function orbitVelocity(ship: ShipState, target: ShipState, radius = 300): Vector2 {
  const distance = vecDistance(ship.pos, target.pos);
  const n: Vector2 =
    distance > 1e-6
      ? vecScale(vecSub(target.pos, ship.pos), 1 / distance)
      : [ship.id < target.id ? 1 : -1, 0];
  const error = distance - radius;
  const tangent = ship.maxSpeed * 0.55 * clamp(1 - Math.abs(error) / radius, 0.25, 1);
  const approach = StandoffApproachBlock(ship, target, radius, tangent, {
    radialGain: 0.7,
    deadband: 25,
    reverseSpeedRatio: 0.65,
    forwardSpeedRatio: 0.7,
    standoffThreshold: radius,
    aimBearing: Math.atan2(n[1], n[0]),
    direction: n,
  });
  // Limited feed-forward prevents mutually chasing velocities from saturating both ships.
  return vecAdd(vecScale(target.velocity, 0.35), approach.velocity);
}

const SUPPORT_CADENCE = 5;
const ESCORT_CADENCE = 5;

export function tenderRescueTarget(ship: ShipState, ships: ShipState[]): ShipState | undefined {
  const context = navigationContext(ships);
  if (context?.persistentCache) {
    const cached = context.cache.supportDecisions.get(ship);
    const refreshTick =
      cached &&
      cached.rescueTick !== context.tick &&
      (context.tick + shipPhaseHash(ship.id)) % SUPPORT_CADENCE === 0;
    const rt = cached?.rescueTarget;
    if (
      cached &&
      !refreshTick &&
      cached.rescueTick > 0 &&
      context.tick - cached.rescueTick < SUPPORT_CADENCE &&
      cached.fleetSignature === context.fleetSignature &&
      (!rt ||
        (context.byId.get(rt.id) === rt &&
          isCombatAlive(rt) &&
          rt.team === ship.team &&
          ((isCapitalShip(rt) && rt.shieldCurrent < rt.shieldMax) ||
            rt.shieldCurrent <= 0 ||
            rt.hullCurrent < rt.hullMax ||
            ((rt.shieldDelayTimer > 0 && rt.shieldCurrent < rt.shieldMax * 0.4) || (rt.shieldOfflineTimer ?? 0) > 0))))
    ) {
      return rt;
    }
  }
  let best: ShipState | undefined;
  let bestScore = -Infinity;
  let capital: ShipState | undefined;
  let capitalScore = -Infinity;
  let hasCapital = false;
  for (const peer of navigationContext(ships)?.teams.get(ship.team) ?? ships) {
    if (!isCombatAlive(peer) || peer.team !== ship.team || peer.id === ship.id || peer.hullClass === "tender")
      continue;
    hasCapital ||= isCapitalShip(peer);
    if (
      !(
        (isCapitalShip(peer) && peer.shieldCurrent < peer.shieldMax) ||
        peer.shieldCurrent <= 0 ||
        peer.hullCurrent < peer.hullMax ||
        ((peer.shieldDelayTimer > 0 && peer.shieldCurrent < peer.shieldMax * 0.4) || (peer.shieldOfflineTimer ?? 0) > 0)
      )
    )
      continue;
    // Capitals provide a shield shadow: crossfire changes our station,
    // rather than vetoing or penalizing the very rescue they need.
    const risk = isCapitalShip(peer) ? 0 : rescueRouteRisk(ship, peer, ships);
    if (risk >= 1.5) continue;
    const importance =
      peer.hullClass === "dreadnought"
        ? 6
        : peer.hullClass === "battleship"
          ? 5
          : peer.hullClass === "carrier"
            ? 4
            : peer.hullClass === "cruiser"
              ? 3
              : peer.hullClass === "missile_frigate"
                ? 2
                : 1;
    const criticality =
      2 * Number(peer.shieldCurrent <= 0) +
      3 * clamp(1 - peer.hullCurrent / Math.max(1, peer.hullMax), 0, 1);
    const score =
      (importance + criticality) / (1 + vecDistance(ship.pos, peer.pos) / 1200) - risk * 6;
    if (isCapitalShip(peer)) {
      // Keep the assigned restoration tether until recovery or loss, even as
      // incoming damage makes another ally's rescue score more urgent.
      if (peer.id === ship.flagshipId) return peer;
      if (score > capitalScore || (score === capitalScore && capital && peer.id < capital.id)) {
        capital = peer;
        capitalScore = score;
      }
      continue;
    }
    if (score > bestScore || (score === bestScore && best && peer.id < best.id)) {
      best = peer;
      bestScore = score;
    }
  }
  const result = capital ?? (hasCapital ? undefined : best);
  if (context?.persistentCache) {
    const existing = context.cache.supportDecisions.get(ship);
    if (existing) {
      existing.fleetSignature = context.fleetSignature;
      existing.rescueTick = context.tick;
      existing.rescueTarget = result;
    } else {
      context.cache.supportDecisions.set(ship, {
        tick: 0,
        fleetSignature: context.fleetSignature,
        rescueTick: context.tick,
        rescueTarget: result,
        anchor: undefined,
        threat: undefined,
        routeRisk: 0,
        hasRescueTarget: false,
        rescueTargetId: undefined,
      });
    }
  }
  return result;
}

/** Allocation-free exposure along the rendezvous segment. */
export function rescueRouteRisk(ship: ShipState, target: ShipState, ships: ShipState[]): number {
  const dx = target.pos[0] - ship.pos[0];
  const dy = target.pos[1] - ship.pos[1];
  const lengthSquared = dx * dx + dy * dy;
  let risk = 0;
  for (const enemy of navigationContext(ships)?.teamEnemyCapitals.get(ship.team) ?? ships) {
    if (!isCombatAlive(enemy) || enemy.team === ship.team || !isCapitalShip(enemy)) continue;
    let range = 0;
    for (const turret of enemy.turrets) {
      if (turret.weapon.weaponType !== "point_defense")
        range = Math.max(range, turret.weapon.range);
    }
    if (range <= 0) continue;
    const t = clamp(
      ((enemy.pos[0] - ship.pos[0]) * dx + (enemy.pos[1] - ship.pos[1]) * dy) /
        Math.max(1, lengthSquared),
      0,
      1,
    );
    const distance = Math.hypot(
      enemy.pos[0] - ship.pos[0] - dx * t,
      enemy.pos[1] - ship.pos[1] - dy * t,
    );
    risk += clamp(1 - distance / range, 0, 1);
  }
  return risk;
}

const flagshipCountsScratch = new Map<string, number>();
const escortScratch: ShipState[] = [];

interface EwClusterCell {
  count: number;
  sumX: number;
  sumY: number;
  sumVx: number;
  sumVy: number;
}
const EW_CLUSTER_CELL_SIZE = 500;
const EW_CLUSTER_STANDOFF = 220;
const EW_DISPERSION_RADIUS = 800;
const EW_AURA_SPREAD = 800;
const SCOUT_ENEMY_STANDOFF_FLOOR = 650;
const ewClusterCellsScratch = new Map<number, EwClusterCell>();
const ewClusterCellPool: EwClusterCell[] = [];

function ewClusterKey(cx: number, cy: number): number {
  return ((cy & 0xffff) << 16) | (cx & 0xffff);
}

/**
 * Steers an unanchored `ew_frigate` toward the centroid of its largest friendly
 * combat cluster, ~220u behind the enemy engagement edge so its 600u EW aura
 * covers the fight.
 */
function ewClusterVelocity(
  ship: ShipState,
  allies: readonly ShipState[],
  enemies: readonly ShipState[],
): Vector2 | null {
  for (const cell of ewClusterCellsScratch.values()) ewClusterCellPool.push(cell);
  ewClusterCellsScratch.clear();

  let combatCount = 0;
  let ewCount = 0;
  let ewIndex = 0;
  let dispX = 0;
  let dispY = 0;
  for (let i = 0; i < allies.length; i++) {
    const peer = allies[i];
    if (!isCombatAlive(peer) || peer.team !== ship.team) continue;
    if (peer.hullClass === "ew_frigate") {
      ewCount++;
      if (peer.id !== ship.id) {
        if (compareById(peer, ship) < 0) ewIndex++;
        const dx = ship.pos[0] - peer.pos[0];
        const dy = ship.pos[1] - peer.pos[1];
        const distSq = dx * dx + dy * dy;
        if (distSq < EW_DISPERSION_RADIUS * EW_DISPERSION_RADIUS && distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const strength = (1 - dist / EW_DISPERSION_RADIUS) * ship.maxSpeed * 0.75;
          dispX += (dx / dist) * strength;
          dispY += (dy / dist) * strength;
        }
      }
      continue;
    }
    if (peer.id === ship.id || peer.hullClass === "tender") continue;
    combatCount++;
    const cx = Math.floor(peer.pos[0] / EW_CLUSTER_CELL_SIZE);
    const cy = Math.floor(peer.pos[1] / EW_CLUSTER_CELL_SIZE);
    const key = ewClusterKey(cx, cy);
    let cell = ewClusterCellsScratch.get(key);
    if (!cell) {
      cell = ewClusterCellPool.pop() ?? { count: 0, sumX: 0, sumY: 0, sumVx: 0, sumVy: 0 };
      cell.count = 0;
      cell.sumX = 0;
      cell.sumY = 0;
      cell.sumVx = 0;
      cell.sumVy = 0;
      ewClusterCellsScratch.set(key, cell);
    }
    cell.count++;
    cell.sumX += peer.pos[0];
    cell.sumY += peer.pos[1];
    cell.sumVx += peer.velocity[0];
    cell.sumVy += peer.velocity[1];
  }
  if (combatCount === 0) return null;

  let bestCount = 0;
  let bestDistSq = Infinity;
  let bestKey = Infinity;
  let bestX = 0;
  let bestY = 0;
  let bestVx = 0;
  let bestVy = 0;

  for (const key of ewClusterCellsScratch.keys()) {
    const cx = (key << 16) >> 16;
    const cy = key >> 16;
    let count = 0;
    let sumX = 0;
    let sumY = 0;
    let sumVx = 0;
    let sumVy = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const neighbor = ewClusterCellsScratch.get(ewClusterKey(cx + dx, cy + dy));
        if (!neighbor) continue;
        count += neighbor.count;
        sumX += neighbor.sumX;
        sumY += neighbor.sumY;
        sumVx += neighbor.sumVx;
        sumVy += neighbor.sumVy;
      }
    }
    const centerX = sumX / count;
    const centerY = sumY / count;
    const distSq = (centerX - ship.pos[0]) ** 2 + (centerY - ship.pos[1]) ** 2;
    if (
      count > bestCount ||
      (count === bestCount &&
        (distSq < bestDistSq || (distSq === bestDistSq && key < bestKey)))
    ) {
      bestCount = count;
      bestDistSq = distSq;
      bestKey = key;
      bestX = centerX;
      bestY = centerY;
      bestVx = sumVx / count;
      bestVy = sumVy / count;
    }
  }

  let nearestEnemy: ShipState | undefined;
  let nearestEnemyDistSq = Infinity;
  for (let i = 0; i < enemies.length; i++) {
    const enemy = enemies[i];
    if (!isCombatAlive(enemy) || enemy.team === ship.team) continue;
    const distSq = (enemy.pos[0] - bestX) ** 2 + (enemy.pos[1] - bestY) ** 2;
    if (
      distSq < nearestEnemyDistSq ||
      (distSq === nearestEnemyDistSq && nearestEnemy && compareById(enemy, nearestEnemy) < 0)
    ) {
      nearestEnemy = enemy;
      nearestEnemyDistSq = distSq;
    }
  }

  let stationX = bestX;
  let stationY = bestY;
  let fx = 1;
  let fy = 0;
  if (nearestEnemy && nearestEnemyDistSq > 1e-6) {
    const inv = 1 / Math.sqrt(nearestEnemyDistSq);
    fx = (nearestEnemy.pos[0] - bestX) * inv;
    fy = (nearestEnemy.pos[1] - bestY) * inv;
    stationX = bestX - fx * EW_CLUSTER_STANDOFF;
    stationY = bestY - fy * EW_CLUSTER_STANDOFF;
  }
  if (ewCount > 1) {
    const lateralOffset = (ewIndex - (ewCount - 1) / 2) * EW_AURA_SPREAD;
    stationX += -fy * lateralOffset;
    stationY += fx * lateralOffset;
  }

  return [
    bestVx + (stationX - ship.pos[0]) * 0.6 + dispX,
    bestVy + (stationY - ship.pos[1]) * 0.6 + dispY,
  ];
}

export function supportVelocity(
  ship: ShipState,
  ships: ShipState[],
  rescueTarget = tenderRescueTarget(ship, ships),
  safeRadius?: number,
): Vector2 {
  const doctrine = SHIP_DOCTRINES[ship.hullClass].flight;
  if (doctrine.kind !== "support") return [0, 0];
  const context = navigationContext(ships);
  let anchor: ShipState | undefined = rescueTarget;
  let threat: ShipState | undefined;
  let cachedRouteRisk: number | undefined;

  if (context?.persistentCache) {
    const cached = context.cache.supportDecisions.get(ship);
    const refreshTick =
      cached &&
      cached.tick !== context.tick &&
      (context.tick + shipPhaseHash(ship.id)) % SUPPORT_CADENCE === 0;
    if (
      cached &&
      !refreshTick &&
      cached.tick > 0 &&
      context.tick - cached.tick < SUPPORT_CADENCE &&
      cached.fleetSignature === context.fleetSignature &&
      cached.hasRescueTarget === Boolean(rescueTarget) &&
      cached.rescueTargetId === rescueTarget?.id &&
      (!cached.anchor ||
        (context.byId.get(cached.anchor.id) === cached.anchor &&
          isCombatAlive(cached.anchor) &&
          cached.anchor.team === ship.team)) &&
      (!cached.threat ||
        (context.byId.get(cached.threat.id) === cached.threat &&
          cached.threat.isAlive &&
          cached.threat.team !== ship.team))
    ) {
      anchor = rescueTarget ?? cached.anchor;
      threat = cached.threat;
      cachedRouteRisk = cached.routeRisk;
    }
  }

  if (cachedRouteRisk === undefined) {
    if (!anchor) {
      const teamAllies = context?.teams.get(ship.team) ?? ships;
      let bestIsCapital = false;
      let bestIsFlagship = false;
      let bestShieldDamaged = false;
      let bestDist = Infinity;
      for (let i = 0; i < teamAllies.length; i++) {
        const peer = teamAllies[i];
        if (
          !isCombatAlive(peer) ||
          peer.team !== ship.team ||
          peer.id === ship.id ||
          peer.hullClass === "tender" ||
          (peer.hullClass === "strike_craft" && peer.shieldCurrent >= peer.shieldMax)
        )
          continue;
        const peerIsCapital = isCapitalShip(peer);
        if (!peerIsCapital) {
          if (bestIsCapital) continue;
          if (rescueRouteRisk(ship, peer, ships) >= 1.5) continue;
        }
        const peerIsFlagship = peer.id === ship.flagshipId;
        const peerShieldDamaged = peer.shieldCurrent < peer.shieldMax;
        const peerDist = vecDistance(ship.pos, peer.pos);
        let better = !anchor;
        if (!better && anchor) {
          if (peerIsCapital !== bestIsCapital) better = peerIsCapital;
          else if (peerIsFlagship !== bestIsFlagship) better = peerIsFlagship;
          else if (peerShieldDamaged !== bestShieldDamaged) better = peerShieldDamaged;
          else if (peerDist !== bestDist) better = peerDist < bestDist;
          else better = compareById(peer, anchor) < 0;
        }
        if (better) {
          anchor = peer;
          bestIsCapital = peerIsCapital;
          bestIsFlagship = peerIsFlagship;
          bestShieldDamaged = peerShieldDamaged;
          bestDist = peerDist;
        }
      }
    }
    const teamEnemies = context?.teamEnemies.get(ship.team) ?? ships;
    let threatDist = Infinity;
    for (let i = 0; i < teamEnemies.length; i++) {
      const peer = teamEnemies[i];
      if (!peer.isAlive || peer.team === ship.team) continue;
      const dist = vecDistance(ship.pos, peer.pos);
      if (!threat || dist < threatDist || (dist === threatDist && compareById(peer, threat) < 0)) {
        threat = peer;
        threatDist = dist;
      }
    }
    cachedRouteRisk = anchor && isCapitalShip(anchor) ? rescueRouteRisk(ship, anchor, ships) : 0;
    if (context?.persistentCache) {
      const existing = context.cache.supportDecisions.get(ship);
      if (existing) {
        existing.tick = context.tick;
        existing.fleetSignature = context.fleetSignature;
        existing.anchor = anchor;
        existing.threat = threat;
        existing.routeRisk = cachedRouteRisk;
        existing.hasRescueTarget = Boolean(rescueTarget);
        existing.rescueTargetId = rescueTarget?.id;
      } else {
        context.cache.supportDecisions.set(ship, {
          tick: context.tick,
          fleetSignature: context.fleetSignature,
          rescueTick: 0,
          rescueTarget: undefined,
          anchor,
          threat,
          routeRisk: cachedRouteRisk,
          hasRescueTarget: Boolean(rescueTarget),
          rescueTargetId: rescueTarget?.id,
        });
      }
    }
  }
  const isolated = !anchor;
  const damaged = ship.hullCurrent / ship.hullMax < (doctrine.retreat.hullRatio ?? 0);
  if (ship.hullClass === "ew_frigate" && !damaged) {
    const teamAllies = context?.teams.get(ship.team) ?? ships;
    const teamEnemies = context?.teamEnemies.get(ship.team) ?? ships;
    let carrierThreatened = false;
    const closeThreatDistSq = 700 * 700;
    for (let i = 0; i < teamAllies.length; i++) {
      const ally = teamAllies[i];
      if (!isCombatAlive(ally) || ally.team !== ship.team || ally.hullClass !== "carrier") continue;
      for (let j = 0; j < teamEnemies.length; j++) {
        const enemy = teamEnemies[j];
        if (!isCombatAlive(enemy) || enemy.team === ship.team) continue;
        const dx = enemy.pos[0] - ally.pos[0];
        const dy = enemy.pos[1] - ally.pos[1];
        if (dx * dx + dy * dy <= closeThreatDistSq) {
          carrierThreatened = true;
          break;
        }
      }
      if (carrierThreatened) break;
    }
    if (!carrierThreatened) {
      const clusterVel = ewClusterVelocity(ship, teamAllies, teamEnemies);
      if (clusterVel) return clusterVel;
    }
  }
  if (
    anchor &&
    isCapitalShip(anchor) &&
    (rescueTarget ||
      damaged ||
      ship.shieldCurrent < ship.shieldMax ||
      cachedRouteRisk > 0)
  ) {
    ship.flagshipId = anchor.id;
    let shadowStation = tenderShieldShadowStation(ship, anchor, ships);
    if (safeRadius !== undefined) {
      const maxR = safeRadius * 0.84;
      const dist = Math.hypot(shadowStation[0], shadowStation[1]);
      if (dist > maxR && dist > 1e-6) shadowStation = vecScale(shadowStation, maxR / dist);
    }
    return formationVelocity(ship, anchor, shadowStation);
  }
  if ((isolated || damaged) && threat) {
    const away = vecNormalize(vecSub(ship.pos, threat.pos));
    const retreat = vecScale(away, ship.maxSpeed);
    let velocity = anchor
      ? vecAdd(
          vecScale(retreat, 0.75),
          vecScale(vecNormalize(vecSub(anchor.pos, ship.pos)), ship.maxSpeed * 0.25),
        )
      : retreat;
    if (safeRadius !== undefined) {
      const maxR = safeRadius * 0.84;
      const dist = Math.hypot(ship.pos[0], ship.pos[1]);
      if (dist > maxR && dist > 1e-6) {
        const outward: Vector2 = [ship.pos[0] / dist, ship.pos[1] / dist];
        const radial = vecDot(velocity, outward);
        const pullIn = Math.min(ship.maxSpeed * 0.8, (dist - maxR) * 0.6);
        if (radial > -pullIn) {
          velocity = vecSub(velocity, vecScale(outward, radial + pullIn));
        }
      }
    }
    return velocity;
  }
  if (!anchor) return [0, 0];
  const forward = threat
    ? vecNormalize(vecSub(threat.pos, anchor.pos))
    : ([Math.cos(anchor.heading), Math.sin(anchor.heading)] as Vector2);
  let station = vecSub(anchor.pos, vecScale(forward, doctrine.desiredDistance));
  if (safeRadius !== undefined) {
    const maxR = safeRadius * 0.84;
    const dist = Math.hypot(station[0], station[1]);
    if (dist > maxR && dist > 1e-6) station = vecScale(station, maxR / dist);
  }
  return formationVelocity(ship, anchor, station);
}

function tenderShieldShadowStation(
  ship: ShipState,
  anchor: ShipState,
  ships: ShipState[],
): Vector2 {
  let incoming: Vector2 = [0, 0];
  let nearest: ShipState | undefined;
  let nearestDistance = Infinity;
  // Preserve source accumulation order and reuse the phase-local enemy worklist.
  for (const enemy of navigationContext(ships)?.teamEnemies.get(ship.team) ?? ships) {
    if (!isCombatAlive(enemy) || enemy.team === ship.team) continue;
    let range = 0;
    for (const turret of enemy.turrets) {
      if (turret.weapon.weaponType !== "point_defense")
        range = Math.max(range, turret.weapon.range);
    }
    if (range <= 0) continue;
    const delta = vecSub(enemy.pos, anchor.pos);
    const distance = Math.hypot(...delta);
    if (
      distance < nearestDistance ||
      (distance === nearestDistance && enemy.id < (nearest?.id ?? "\uffff"))
    ) {
      nearest = enemy;
      nearestDistance = distance;
    }
    incoming = vecAdd(incoming, vecScale(vecNormalize(delta), clamp(1 - distance / range, 0, 1)));
  }
  const forward =
    Math.hypot(...incoming) > 1e-6
      ? vecNormalize(incoming)
      : nearest && nearestDistance > 1e-6
        ? vecNormalize(vecSub(nearest.pos, anchor.pos))
        : ([Math.cos(anchor.heading), Math.sin(anchor.heading)] as Vector2);
  // Tenders are not haven guests. Stay immediately behind the contact envelope
  // so the capital intercepts incoming shots without repulsor/separation ejection.
  const clearance = Math.max(
    activeShieldRadius(anchor) + activeShieldRadius(ship) + 30,
    isHeavyCapitalShip(anchor) ? 0 : escortCapitalStandoff(ship, anchor),
  );
  const rear = vecScale(forward, -1);
  const offset = vecSub(ship.pos, anchor.pos);
  const station = vecScale(rear, clearance);
  const route = vecSub(station, offset);
  const t = clamp(-vecDot(offset, route) / Math.max(1, vecDot(route, route)), 0, 1);
  if (
    vecDot(offset, rear) < clearance &&
    (vecDot(offset, rear) < 0 || Math.hypot(...offset) >= clearance) &&
    Math.hypot(...vecAdd(offset, vecScale(route, t))) < clearance
  ) {
    // Walk the shield perimeter instead of steering through the capital hull.
    const radial = Math.hypot(...offset) > 1e-6 ? vecNormalize(offset) : forward;
    const side =
      Math.sign(radial[0] * rear[1] - radial[1] * rear[0]) || (ship.id < anchor.id ? -1 : 1);
    const tangent: Vector2 = [-radial[1] * side, radial[0] * side];
    return vecAdd(anchor.pos, vecAdd(vecScale(radial, clearance), vecScale(tangent, clearance)));
  }
  return vecAdd(anchor.pos, station);
}

export function escortVelocity(
  ship: ShipState,
  target: ShipState | null,
  ships: ShipState[],
): Vector2 {
  const context = navigationContext(ships);
  const allies = context?.teams.get(ship.team) ?? ships;
  const enemies = context?.teamEnemies.get(ship.team) ?? ships;
  const flakEligible =
    ship.hullClass === "corvette" &&
    ship.shieldCurrent / Math.max(1, ship.shieldMax) >= 0.4 &&
    ship.turrets.some(
      (turret) => turret.weapon.weaponType === "point_defense" && turret.weapon.flak,
    );
  let anchor: ShipState | undefined;
  let cachedStandoff = 0;
  let flakCapital: ShipState | undefined;
  let flakThreat: ShipState | undefined;
  let flakStandoff = 0;
  let usedCache = false;

  if (context?.persistentCache) {
    const cached = context.cache.escortDecisions.get(ship);
    const refreshTick =
      cached &&
      cached.tick !== context.tick &&
      (context.tick + shipPhaseHash(ship.id)) % ESCORT_CADENCE === 0;
    if (
      cached &&
      !refreshTick &&
      context.tick - cached.tick < ESCORT_CADENCE &&
      cached.fleetSignature === context.fleetSignature &&
      cached.flakChecked === flakEligible &&
      (!cached.flakCapital ||
        (context.byId.get(cached.flakCapital.id) === cached.flakCapital &&
          isCombatAlive(cached.flakCapital) &&
          cached.flakCapital.team === ship.team)) &&
      (!cached.flakThreat ||
        (context.byId.get(cached.flakThreat.id) === cached.flakThreat &&
          isCombatAlive(cached.flakThreat) &&
          cached.flakThreat.team !== ship.team)) &&
      (!cached.anchor ||
        (context.byId.get(cached.anchor.id) === cached.anchor &&
          isCombatAlive(cached.anchor) &&
          cached.anchor.team === ship.team &&
          isCapitalShip(cached.anchor)))
    ) {
      usedCache = true;
      anchor = cached.anchor;
      cachedStandoff = cached.standoff;
      flakCapital = cached.flakCapital;
      flakThreat = cached.flakThreat;
      flakStandoff = cached.flakStandoff;
    }
  }

  if (!usedCache) {
    if (flakEligible) {
      let bestDistance = Infinity;
      let threatDistance = Infinity;
      const allyAnchors = context?.anchorsByTeam.get(ship.team) ?? allies;
      const grid = context?.separationGrid;
      const gridShips = grid?.ships;
      const aliveStrikeCraftMask = GRID_FLAG_ALIVE | GRID_FLAG_STRIKE_CRAFT;
      for (const ally of allyAnchors) {
        if (
          !isCombatAlive(ally) ||
          ally.team !== ship.team ||
          (ally.hullClass !== "carrier" &&
            ally.hullClass !== "battleship" &&
            ally.hullClass !== "dreadnought")
        )
          continue;
        const dx = ship.pos[0] - ally.pos[0];
        const dy = ship.pos[1] - ally.pos[1];
        const distSq = dx * dx + dy * dy;
        if (distSq > 1440000) continue;
        const distance = Math.sqrt(distSq);
        if (distance > bestDistance) continue;
        if (grid && gridShips) {
          grid.query(ally, 900);
          for (
            let index = grid.nextIndex(0);
            index < gridShips.length;
            index = grid.nextIndex(index + 1)
          ) {
            if ((grid.hullFlags[index] & aliveStrikeCraftMask) !== aliveStrikeCraftMask) continue;
            const enemy = gridShips[index];
            if (!isCombatAlive(enemy) || enemy.team === ship.team) continue;
            const proxX = ally.pos[0] - enemy.pos[0];
            const proxY = ally.pos[1] - enemy.pos[1];
            const proximitySquared = proxX * proxX + proxY * proxY;
            if (proximitySquared > 810000) continue;
            const proximity = Math.sqrt(proximitySquared);
            if (
              distance < bestDistance ||
              (distance === bestDistance &&
                (proximity < threatDistance ||
                  (proximity === threatDistance && enemy.id < (flakThreat?.id ?? "\uffff"))))
            ) {
              flakCapital = ally;
              flakThreat = enemy;
              bestDistance = distance;
              threatDistance = proximity;
            }
          }
        } else {
          for (const enemy of enemies) {
            if (
              !isCombatAlive(enemy) ||
              enemy.team === ship.team ||
              enemy.hullClass !== "strike_craft"
            )
              continue;
            const proxX = ally.pos[0] - enemy.pos[0];
            const proxY = ally.pos[1] - enemy.pos[1];
            const proximitySquared = proxX * proxX + proxY * proxY;
            if (proximitySquared > 810000) continue;
            const proximity = Math.sqrt(proximitySquared);
            if (
              distance < bestDistance ||
              (distance === bestDistance &&
                (proximity < threatDistance ||
                  (proximity === threatDistance && enemy.id < (flakThreat?.id ?? "\uffff"))))
            ) {
              flakCapital = ally;
              flakThreat = enemy;
              bestDistance = distance;
              threatDistance = proximity;
            }
          }
        }
      }
      if (flakCapital && flakThreat) {
        flakStandoff = clamp(escortCapitalStandoff(ship, flakCapital), 300, 400);
      }
    }
    if (!flakCapital || !flakThreat) {
      anchor = allies.find(
        (s) =>
          isCombatAlive(s) && s.team === ship.team && s.id === ship.flagshipId && isCapitalShip(s),
      );
      if (!anchor) {
        flagshipCountsScratch.clear();
        for (let i = 0; i < allies.length; i++) {
          const peer = allies[i];
          if (peer.flagshipId !== undefined) {
            flagshipCountsScratch.set(
              peer.flagshipId,
              (flagshipCountsScratch.get(peer.flagshipId) ?? 0) + 1,
            );
          }
        }
        const candidateCapitals = context?.anchorsByTeam.get(ship.team) ?? allies;
        let bestCount = Infinity;
        for (let i = 0; i < candidateCapitals.length; i++) {
          const s = candidateCapitals[i];
          if (!isCombatAlive(s) || s.team !== ship.team || !isCapitalShip(s)) continue;
          const count = flagshipCountsScratch.get(s.id) ?? 0;
          if (!anchor || count < bestCount || (count === bestCount && compareById(s, anchor) < 0)) {
            anchor = s;
            bestCount = count;
          }
        }
        ship.flagshipId = anchor?.id;
      }
      cachedStandoff = anchor ? escortCapitalStandoff(ship, anchor) : 0;
    }
    if (context?.persistentCache) {
      context.cache.escortDecisions.set(ship, {
        tick: context.tick,
        fleetSignature: context.fleetSignature,
        anchor,
        standoff: cachedStandoff,
        flakChecked: flakEligible,
        flakCapital,
        flakThreat,
        flakStandoff,
      });
    }
  }

  if (flakCapital && flakThreat) {
    // Lead the incoming vector in the capital's frame, while keeping the screen tethered.
    const predicted = vecAdd(
      vecSub(flakThreat.pos, flakCapital.pos),
      vecScale(vecSub(flakThreat.velocity, flakCapital.velocity), 2),
    );
    const bearing =
      vecDistance([0, 0], predicted) > 1e-6
        ? vecNormalize(predicted)
        : vecNormalize(vecSub(flakThreat.pos, flakCapital.pos));
    const direction =
      vecDistance([0, 0], bearing) > 1e-6
        ? bearing
        : ([Math.cos(flakCapital.heading), Math.sin(flakCapital.heading)] as Vector2);
    const station = vecAdd(flakCapital.pos, vecScale(direction, flakStandoff));
    return limitVelocity(formationVelocity(ship, flakCapital, station), ship.maxSpeed);
  }
  if (target && !withinPursuitTheater(ship, target, ships)) target = null;
  const pack = corvetteWolfpack(ship, ships);
  if (!anchor && !target) {
    const hunter = pack[0] ?? ship;
    let closestDistance = Infinity;
    // Share the pack leader's ingress bearing even before a pursuit lock is assigned.
    for (const enemy of enemies) {
      if (!isCombatAlive(enemy) || enemy.team === ship.team) continue;
      const distance = distanceSquared(hunter, enemy);
      if (
        distance < closestDistance ||
        (distance === closestDistance && target && compareById(enemy, target) < 0)
      ) {
        target = enemy;
        closestDistance = distance;
      }
    }
  }
  let engagementDistance = target?.hullClass === "cruiser" ? 230 : 300;
  if (target?.hullClass === "corvette") {
    for (const turret of ship.turrets)
      engagementDistance = Math.max(engagementDistance, turret.weapon.range * 0.8);
  }
  if (!anchor) {
    if (!target) return [0, 0];
    const leader = pack[0] ?? ship;
    const leaderDist = ship === leader ? 0 : vecDistance(ship.pos, leader.pos);
    const cohesion =
      ship === leader || leaderDist < 120
        ? ([0, 0] as Vector2)
        : vecScale(vecSub(leader.pos, ship.pos), 0.25);
    let orbit = orbitVelocity(ship, target, engagementDistance);
    const dx = target.pos[0] - ship.pos[0];
    const dy = target.pos[1] - ship.pos[1];
    const dist = Math.hypot(dx, dy);
    if (dist > 1e-6 && dist < engagementDistance * 1.35) {
      const nx = dx / dist;
      const ny = dy / dist;
      const tx = -ny;
      const ty = nx;
      const shieldRatio = ship.shieldCurrent / Math.max(1, ship.shieldMax);
      if (shieldRatio < 0.35) {
        const inward = orbit[0] * nx + orbit[1] * ny;
        if (inward < 0) {
          const back = -inward;
          orbit = [
            orbit[0] - nx * inward * 0.7 + tx * back * 0.7,
            orbit[1] - ny * inward * 0.7 + ty * back * 0.7,
          ];
        }
      } else if (pack.length >= 2) {
        const packIdx = pack.indexOf(ship);
        const flankSide = packIdx >= 0 ? (packIdx % 2 === 0 ? 1 : -1) : 1;
        orbit = vecAdd(orbit, [
          tx * flankSide * ship.maxSpeed * 0.12,
          ty * flankSide * ship.maxSpeed * 0.12,
        ]);
      }
    }
    return limitVelocity(vecAdd(orbit, cohesion), ship.maxSpeed);
  }
  const index = Number(ship.id.split("_").at(-1)) || 0;
  const side = index % 2 === 0 ? 1 : -1;
  const shieldRatio = ship.shieldCurrent / Math.max(1, ship.shieldMax);
  const sortie = clamp((shieldRatio - 0.4) / 0.3, 0, 1);
  const tether = 380 + sortie * 220;
  const closeOffset: Vector2 = [
    Math.max(45, 120 - Math.floor(index / 2) * 45),
    side * (150 + Math.floor(index / 2) * 45),
  ];
  // Healthy pickets occupy a forward/lateral screen even when capitals fight at long range.
  const screenOffset = vecScale(
    vecNormalize([1, side * (0.5 + Math.floor(index / 2) * 0.15)]),
    550,
  );
  // Keep every recovery/screen station forward-lateral, outside both hulls and rear exhaust.
  const offset = vecAdd(vecScale(closeOffset, 1 - sortie), vecScale(screenOffset, sortie));
  const stationOffset = vecScale(
    vecNormalize(offset),
    Math.max(vecDistance([0, 0], offset), cachedStandoff),
  );
  const station = vecAdd(anchor.pos, rotatePoint(stationOffset, anchor.heading));
  const doctrine = SHIP_DOCTRINES[ship.hullClass].flight;
  if (doctrine.kind === "escort") {
    const retreat = LowHealthRetreatBlock(ship, anchor, station, doctrine.retreat);
    if (retreat) return retreat;
  }
  const stationVelocity = formationVelocity(ship, anchor, station);
  const wolfpackAnchorLimit =
    target?.hullClass === "strike_craft" ? Math.max(1200, antiKitePursuitLimit(anchor, context)) : 900;
  if (target && pack.length >= 2 && vecDistance(ship.pos, anchor.pos) <= wolfpackAnchorLimit) {
    const radius = isCapitalShip(target)
      ? Math.max(300, escortCapitalStandoff(ship, target))
      : engagementDistance;
    const leader = pack[0];
    const cohesion =
      ship === leader ? ([0, 0] as Vector2) : vecScale(vecSub(leader.pos, ship.pos), 0.25);
    return limitVelocity(vecAdd(orbitVelocity(ship, target, radius), cohesion), ship.maxSpeed);
  }
  let enemyStrikeCount = 0;
  let hasEnemyCapital = false;
  if (target?.hullClass === "strike_craft") {
    const cachedStrikeCount = context?.enemyStrikeCountByTeam.get(ship.team);
    if (cachedStrikeCount !== undefined && context) {
      enemyStrikeCount = cachedStrikeCount;
      hasEnemyCapital = (context.teamEnemyCapitals.get(ship.team)?.length ?? 0) > 0;
    } else {
      for (let i = 0; i < enemies.length; i++) {
        const enemy = enemies[i];
        if (!isCombatAlive(enemy) || enemy.team === ship.team) continue;
        if (enemy.hullClass === "strike_craft") enemyStrikeCount++;
        else if (isCapitalShip(enemy)) hasEnemyCapital = true;
        if (enemyStrikeCount >= 3 && hasEnemyCapital) break;
      }
    }
  }
  const huntStrikeSwarm =
    target?.hullClass === "strike_craft" && (enemyStrikeCount >= 3 || !hasEnemyCapital);
  const anchorTargetLimit = huntStrikeSwarm ? 1200 + sortie * 400 : 600 + sortie * 600;
  const shipTargetLimit = huntStrikeSwarm ? 1200 : 600;
  const effectiveTether = huntStrikeSwarm ? Math.max(tether, 1200 * sortie) : tether;
  if (
    !target ||
    vecDistance(target.pos, anchor.pos) > anchorTargetLimit ||
    vecDistance(target.pos, ship.pos) > shipTargetLimit ||
    vecDistance(ship.pos, anchor.pos) > effectiveTether
  )
    return stationVelocity;
  if (vecDistance(ship.pos, target.pos) < engagementDistance)
    return orbitVelocity(ship, target, engagementDistance);
  return vecAdd(
    vecScale(stationVelocity, 0.65),
    vecScale(orbitVelocity(ship, target, engagementDistance), 0.35),
  );
}

export function fleetDefenseAnchor(ship: ShipState, ships: ShipState[]): ShipState | undefined {
  const context = navigationContext(ships);
  if (context) return context.anchors.get(ship);
  let best: ShipState | undefined;
  let bestIsFlagship = false;
  let bestDist = Infinity;
  for (let i = 0; i < ships.length; i++) {
    const peer = ships[i];
    if (!isCombatAlive(peer) || peer.team !== ship.team || peer.id === ship.id || !isCapitalShip(peer))
      continue;
    const isFlagship = peer.id === ship.flagshipId;
    const dist = vecDistance(ship.pos, peer.pos);
    let better = !best;
    if (!better && best) {
      if (isFlagship !== bestIsFlagship) better = isFlagship;
      else if (dist !== bestDist) better = dist < bestDist;
      else better = compareById(peer, best) < 0;
    }
    if (better) {
      best = peer;
      bestIsFlagship = isFlagship;
      bestDist = dist;
    }
  }
  return best;
}

const PURSUED_TARGETS = Symbol("pursuedTargets");
type ShipWithPursuits = ShipState & { [PURSUED_TARGETS]?: Set<string> };

export function withinPursuitTheater(
  ship: ShipState,
  target: ShipState,
  ships: ShipState[],
  hasNonFighterEnemy?: boolean,
): boolean {
  if (target.hullClass !== "strike_craft") return true;
  if (ship.hullClass === "strike_craft") {
    const dx = ship.pos[0] - target.pos[0];
    const dy = ship.pos[1] - target.pos[1];
    if (dx * dx + dy * dy <= 360000) {
      const tracked = ship as ShipWithPursuits;
      let pursued = tracked[PURSUED_TARGETS];
      if (!pursued) {
        pursued = new Set<string>();
        tracked[PURSUED_TARGETS] = pursued;
      }
      pursued.add(target.id);
      return true;
    }
    if (ship.dogfightTargetId) return false;
    const pursued = (ship as ShipWithPursuits)[PURSUED_TARGETS];
    return !pursued || !pursued.has(target.id);
  }
  if (ship.hullClass !== "corvette") {
    // Only an all-fighter enemy remnant warrants leaving the tactical battle area.
    const ctx = navigationContext(ships);
    const otherHulls =
      hasNonFighterEnemy ??
      (ctx
        ? ctx.hasNonFighterEnemy(ship.team)
        : ships.some(
            (enemy) =>
              isCombatAlive(enemy) && enemy.team !== ship.team && enemy.hullClass !== "strike_craft",
          ));
    if (!otherHulls) return true;
    const limit = antiKitePursuitLimit(ship, ctx);
    return distanceSquared(ship, target) <= limit * limit;
  }
  const anchor = fleetDefenseAnchor(ship, ships);
  if (!anchor) return true;
  const ctx = navigationContext(ships);
  const baseLimit = antiKitePursuitLimit(anchor, ctx);
  let enemyStrikeCount = ctx?.enemyStrikeCountByTeam.get(ship.team);
  if (enemyStrikeCount === undefined) {
    const enemies = ctx?.teamEnemies.get(ship.team) ?? ships;
    enemyStrikeCount = 0;
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (isCombatAlive(enemy) && enemy.team !== ship.team && enemy.hullClass === "strike_craft") {
        enemyStrikeCount++;
        if (enemyStrikeCount >= 3) break;
      }
    }
  }
  const limit = enemyStrikeCount >= 3 ? Math.max(baseLimit, 1200) : baseLimit;
  const sdx = ship.pos[0] - target.pos[0];
  const sdy = ship.pos[1] - target.pos[1];
  const maxShipDist = enemyStrikeCount >= 3 ? limit : 600;
  if (sdx * sdx + sdy * sdy > maxShipDist * maxShipDist) return false;
  const adx = anchor.pos[0] - target.pos[0];
  const ady = anchor.pos[1] - target.pos[1];
  return adx * adx + ady * ady <= limit * limit;
}

export function corvetteWolfpack(ship: ShipState, ships: ShipState[]): ShipState[] {
  if (ship.hullClass !== "corvette") return [];
  const context = navigationContext(ships);
  const cached = context?.packs.get(ship);
  if (cached) return cached;
  const anchor = fleetDefenseAnchor(ship, ships);
  const teamAllies = context?.teams.get(ship.team) ?? ships;
  escortScratch.length = 0;
  for (let i = 0; i < teamAllies.length; i++) {
    const peer = teamAllies[i];
    if (
      isCombatAlive(peer) &&
      peer.team === ship.team &&
      peer.hullClass === "corvette" &&
      (!anchor ||
        (fleetDefenseAnchor(peer, ships)?.id === anchor.id &&
          vecDistance(peer.pos, anchor.pos) <= 900))
    ) {
      escortScratch.push(peer);
    }
  }
  if (!context) escortScratch.sort(compareById);
  if (anchor && escortScratch.length < 2) {
    let anchorThreatenedByCapital = false;
    const enemyCapitals = context?.teamEnemyCapitals.get(ship.team) ?? ships;
    for (let i = 0; i < enemyCapitals.length; i++) {
      const enemy = enemyCapitals[i];
      if (!isCombatAlive(enemy) || enemy.team === ship.team || !isCapitalShip(enemy)) continue;
      if (vecDistance(enemy.pos, anchor.pos) <= 1200) {
        anchorThreatenedByCapital = true;
        break;
      }
    }
    if (!anchorThreatenedByCapital) {
      flagshipCountsScratch.clear();
      for (let i = 0; i < teamAllies.length; i++) {
        const peer = teamAllies[i];
        if (!isCombatAlive(peer) || peer.team !== ship.team || peer.hullClass !== "corvette")
          continue;
        const peerAnchor = fleetDefenseAnchor(peer, ships);
        if (peerAnchor && vecDistance(peer.pos, peerAnchor.pos) <= 900) {
          flagshipCountsScratch.set(
            peerAnchor.id,
            (flagshipCountsScratch.get(peerAnchor.id) ?? 0) + 1,
          );
        }
      }
      escortScratch.length = 0;
      for (let i = 0; i < teamAllies.length; i++) {
        const peer = teamAllies[i];
        if (!isCombatAlive(peer) || peer.team !== ship.team || peer.hullClass !== "corvette")
          continue;
        const peerAnchor = fleetDefenseAnchor(peer, ships);
        if (
          !peerAnchor ||
          vecDistance(peer.pos, peerAnchor.pos) > 900 ||
          (flagshipCountsScratch.get(peerAnchor.id) ?? 0) <= 1
        ) {
          escortScratch.push(peer);
        }
      }
      if (!context) escortScratch.sort(compareById);
    }
  }
  // Reserve one local picket per capital when >= 3 escorts guard it;
  // when <= 2 escorts guard an anchor, don't starve wolfpack formation.
  const start = anchor && escortScratch.length > 2 ? 1 : 0;
  const hunterCount = escortScratch.length - start;
  const index = escortScratch.indexOf(ship, start);
  if (index < start || hunterCount < 2) return [];
  const relativeIndex = index - start;
  const groups = Math.ceil(hunterCount / 3);
  let offset = 0;
  for (let group = 0; group < groups; group++) {
    const size = Math.ceil((hunterCount - offset) / (groups - group));
    if (relativeIndex < offset + size) {
      const pack = escortScratch.slice(start + offset, start + offset + size);
      if (context) for (const peer of pack) context.packs.set(peer, pack);
      return pack;
    }
    offset += size;
  }
  return [];
}

export function fleetReturnVelocity(ship: ShipState, ships: ShipState[]): Vector2 {
  const anchor = fleetDefenseAnchor(ship, ships);
  if (!anchor) return vecScale(vecNormalize(vecScale(ship.pos, -1)), ship.maxSpeed * 0.5);
  const station = vecAdd(
    anchor.pos,
    rotatePoint([-250, ship.id < anchor.id ? -300 : 300], anchor.heading),
  );
  return limitVelocity(formationVelocity(ship, anchor, station), ship.maxSpeed);
}

/**
 * Wide perimeter flank orbit & friendly-scout dispersion.
 * Orbits enemy cluster at ~780u standoff (within 700-850u), spreads away from
 * friendly scouts, and stays inside safeRadius * 0.85.
 */
export function scoutVelocity(
  ship: ShipState,
  target: ShipState | undefined,
  ships: ShipState[],
  safeRadius: number,
  clusterPos?: Vector2,
): Vector2 {
  const doctrine = SHIP_DOCTRINES.scout.flight;
  const standoff = doctrine.kind === "recon" ? doctrine.standoffDistance : 780;
  const context = navigationContext(ships);

  let centerX = 0;
  let centerY = 0;
  let hasCenter = false;

  const enemies = context?.teamEnemies.get(ship.team) ?? ships;
  let nearestEnemy: ShipState | undefined;
  let nearestEnemyDistSq = Infinity;
  let sumX = 0;
  let sumY = 0;
  let enemyCount = 0;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (!isCombatAlive(e) || e.team === ship.team) continue;
    const edx = ship.pos[0] - e.pos[0];
    const edy = ship.pos[1] - e.pos[1];
    const eDistSq = edx * edx + edy * edy;
    if (eDistSq < nearestEnemyDistSq) {
      nearestEnemyDistSq = eDistSq;
      nearestEnemy = e;
    }
    if (!clusterPos) {
      sumX += e.pos[0];
      sumY += e.pos[1];
      enemyCount++;
    }
  }

  if (clusterPos) {
    centerX = clusterPos[0];
    centerY = clusterPos[1];
    hasCenter = true;
  } else {
    if (enemyCount > 0) {
      centerX = sumX / enemyCount;
      centerY = sumY / enemyCount;
      hasCenter = true;
    } else if (target && isCombatAlive(target)) {
      centerX = target.pos[0];
      centerY = target.pos[1];
      hasCenter = true;
    }
  }

  // Spread away from friendly scouts to cover separate perimeter sectors.
  let dispX = 0;
  let dispY = 0;
  const allies = context?.teams.get(ship.team) ?? ships;
  const dispersionRadius = 520;
  for (let i = 0; i < allies.length; i++) {
    const peer = allies[i];
    if (!isCombatAlive(peer) || peer.team !== ship.team || peer.id === ship.id || peer.hullClass !== "scout")
      continue;
    const dx = ship.pos[0] - peer.pos[0];
    const dy = ship.pos[1] - peer.pos[1];
    const distSq = dx * dx + dy * dy;
    if (distSq < dispersionRadius * dispersionRadius && distSq > 1e-6) {
      const dist = Math.sqrt(distSq);
      const strength = (1 - dist / dispersionRadius) * ship.maxSpeed * 0.75;
      dispX += (dx / dist) * strength;
      dispY += (dy / dist) * strength;
    }
  }

  const chirality = (shipPhaseHash(ship.id) & 1) === 0 ? 1 : -1;
  let vx = 0;
  let vy = 0;

  if (hasCenter) {
    const dx = ship.pos[0] - centerX;
    const dy = ship.pos[1] - centerY;
    const dist = Math.hypot(dx, dy);
    const outX = dist > 1e-6 ? dx / dist : chirality;
    const outY = dist > 1e-6 ? dy / dist : 0;
    const tanX = -outY * chirality;
    const tanY = outX * chirality;
    const radialWeight = clamp((standoff - dist) / 220, -1, 1);
    const tangentSpeed = ship.maxSpeed * 0.85;
    const radialSpeed = ship.maxSpeed * 0.65 * radialWeight;
    vx = tanX * tangentSpeed + outX * radialSpeed + dispX;
    vy = tanY * tangentSpeed + outY * radialSpeed + dispY;
  } else {
    // No enemy contacts: patrol an outer ring inside safeRadius * 0.85.
    const posDist = Math.hypot(ship.pos[0], ship.pos[1]);
    const patrolRadius = safeRadius * 0.65;
    const outX = posDist > 1e-6 ? ship.pos[0] / posDist : chirality;
    const outY = posDist > 1e-6 ? ship.pos[1] / posDist : 0;
    const tanX = -outY * chirality;
    const tanY = outX * chirality;
    const radialWeight = clamp((patrolRadius - posDist) / 250, -1, 1);
    vx = tanX * ship.maxSpeed * 0.75 + outX * ship.maxSpeed * 0.5 * radialWeight + dispX;
    vy = tanY * ship.maxSpeed * 0.75 + outY * ship.maxSpeed * 0.5 * radialWeight + dispY;
  }

  // Nearest-enemy standoff floor: push outward when < 650u so orbiting the
  // enemy centroid at 780u never grazes an outer-edge ship (e.g. ew_frigate).
  if (nearestEnemy && nearestEnemyDistSq < SCOUT_ENEMY_STANDOFF_FLOOR * SCOUT_ENEMY_STANDOFF_FLOOR) {
    const dist = Math.sqrt(nearestEnemyDistSq);
    const awayX = dist > 1e-6 ? (ship.pos[0] - nearestEnemy.pos[0]) / dist : chirality;
    const awayY = dist > 1e-6 ? (ship.pos[1] - nearestEnemy.pos[1]) / dist : 0;
    const floorT = clamp((SCOUT_ENEMY_STANDOFF_FLOOR - dist) / 200, 0, 1);
    const inwardDot = -(vx * awayX + vy * awayY);
    if (inwardDot > 0) {
      vx += awayX * inwardDot * floorT;
      vy += awayY * inwardDot * floorT;
    }
    vx += awayX * ship.maxSpeed * 0.85 * floorT;
    vy += awayY * ship.maxSpeed * 0.85 * floorT;
  }

  // Keep scout inside safeRadius * 0.85 perimeter.
  const perimeterLimit = safeRadius * 0.85;
  const posDist = Math.hypot(ship.pos[0], ship.pos[1]);
  if (posDist > perimeterLimit * 0.9 && posDist > 1e-6) {
    const inX = -ship.pos[0] / posDist;
    const inY = -ship.pos[1] / posDist;
    const boundaryT = clamp((posDist - perimeterLimit * 0.9) / (perimeterLimit * 0.1), 0, 1.5);
    const outwardDot = -(vx * inX + vy * inY);
    if (outwardDot > 0) {
      vx += inX * outwardDot * clamp(boundaryT, 0, 1);
      vy += inY * outwardDot * clamp(boundaryT, 0, 1);
    }
    vx += inX * ship.maxSpeed * 0.65 * boundaryT;
    vy += inY * ship.maxSpeed * 0.65 * boundaryT;
  }

  return limitVelocity([vx, vy], ship.maxSpeed);
}
