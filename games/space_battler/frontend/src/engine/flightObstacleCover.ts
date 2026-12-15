import type { ShipState, TurretMountState, Vector2 } from "../types/combat";
import type { MapObstacle } from "./battleMaps";
import { interceptTime, mountPosition } from "./fireControl";
import { calculateSeparation, limitVelocity } from "./flightBehaviors";
import { isActiveWreck, isCombatAlive } from "./flightThreats";
import { clamp, vecAdd, vecDistance, vecDot, vecNormalize, vecScale, vecSub } from "./math2d";
import { navigationContext } from "./navigationContext";
import { obstacleFlankingWaypoint, obstacleMissileCoverStation } from "./obstacleNavigation";
import { activeShieldRadius } from "./shieldGeometry";
import { SHIP_DOCTRINES } from "./shipDoctrines";

/** Direct-fire hulls must translate even when their normal standoff thrust is zero. */
export function obstacleFlankingVelocity(
  ship: ShipState,
  target: ShipState,
  obstacles?: readonly MapObstacle[],
): Vector2 | null {
  if (
    !obstacles?.length ||
    ship.hullClass === "strike_craft" ||
    ship.hullClass === "tender" ||
    ship.hullClass === "carrier"
  )
    return null;
  const directFire = (turret: TurretMountState) =>
    turret.weapon.weaponType !== "missile" && turret.weapon.weaponType !== "point_defense";
  const gun =
    ship.turrets.find((turret) => turret.isSpinalGimbal && directFire(turret)) ??
    ship.turrets.find(directFire);
  if (!gun) return null;
  const muzzle = mountPosition(ship, gun);
  const intercept = interceptTime(
    vecSub(target.pos, muzzle),
    target.velocity,
    gun.weapon.projectileSpeed,
  );
  const aim =
    intercept === null ? target.pos : vecAdd(target.pos, vecScale(target.velocity, intercept));
  const waypoint = obstacleFlankingWaypoint(ship, target, obstacles, muzzle, aim);
  return waypoint ? vecScale(vecNormalize(vecSub(waypoint, ship.pos)), ship.maxSpeed) : null;
}

/** Guided-only standoff hulls can keep firing without exposing their own firing line. */
export function missileObstacleCoverVelocity(
  ship: ShipState,
  target: ShipState,
  ships: ShipState[],
  desired: Vector2,
  obstacles?: readonly MapObstacle[],
): Vector2 | null {
  const directFireHull = (peer: ShipState) =>
    peer.hullClass === "battleship" ||
    peer.hullClass === "cruiser" ||
    peer.hullClass === "dreadnought";
  if (!obstacles?.length || !directFireHull(target)) return null;
  const flight = SHIP_DOCTRINES[ship.hullClass].flight;
  if (
    flight.kind !== "skirmish" &&
    !(
      flight.kind === "capital" &&
      ship.turrets.every(
        (turret) =>
          turret.weapon.weaponType === "missile" || turret.weapon.weaponType === "point_defense",
      )
    )
  )
    return null;
  let missileRange = 0;
  for (const turret of ship.turrets)
    if (turret.weapon.weaponType === "missile")
      missileRange = Math.max(missileRange, turret.weapon.range);
  if (missileRange <= 0) return null;
  const standoff =
    flight.kind === "skirmish"
      ? flight.desiredDistance
      : Math.min(missileRange * 0.9, flight.optimalDistanceLimit);
  const cover = obstacleMissileCoverStation(ship, target, obstacles, standoff, missileRange);
  if (!cover) return null;
  let exposed = 0;
  let retreat: Vector2 = [0, 0];
  let directThreats = 0;
  // The phase-local capital worklist retains source accumulation order.
  for (const enemy of navigationContext(ships)?.teamEnemyCapitals.get(ship.team) ?? ships) {
    if (!isCombatAlive(enemy) || enemy.team === ship.team || !directFireHull(enemy)) continue;
    let range = 0;
    for (const turret of enemy.turrets)
      if (turret.weapon.weaponType !== "missile" && turret.weapon.weaponType !== "point_defense")
        range = Math.max(range, turret.weapon.range);
    if (range <= 0) continue;
    const distance = Math.min(
      vecDistance(enemy.pos, ship.pos),
      vecDistance(enemy.pos, cover.station),
    );
    if (distance > range + ship.maxSpeed * 2) continue;
    directThreats++;
    const ray = vecSub(cover.station, enemy.pos);
    const offset = vecSub(cover.obstacle.pos, enemy.pos);
    const t = clamp(vecDot(offset, ray) / Math.max(1, vecDot(ray, ray)), 0, 1);
    const miss = vecDistance(offset, vecScale(ray, t));
    // Fade before the full hull leaves the shadow, rather than flipping at ray contact.
    const exposure = clamp(
      (miss - cover.obstacle.radius + activeShieldRadius(ship)) /
        Math.max(1, activeShieldRadius(ship) * 2),
      0,
      1,
    );
    const urgency = clamp((range + ship.maxSpeed * 2 - distance) / (ship.maxSpeed * 2), 0, 1);
    exposed += exposure * urgency;
    retreat = vecAdd(retreat, vecScale(vecNormalize(vecSub(ship.pos, enemy.pos)), urgency));
  }
  if (directThreats === 0) return null;
  const escapeWeight = clamp(exposed, 0, 1);
  const stationVelocity = limitVelocity(
    vecAdd(
      vecAdd(cover.obstacle.velocity, vecScale(vecSub(cover.station, ship.pos), 0.6)),
      calculateSeparation(ship, ships),
    ),
    ship.maxSpeed,
  );
  const away =
    Math.hypot(...retreat) > 1e-6
      ? vecNormalize(retreat)
      : vecNormalize(vecSub(ship.pos, cover.obstacle.pos));
  const escapeVelocity = vecScale(away, ship.maxSpeed);
  // Keep a small share of the existing kite trajectory when cover is compromised.
  return limitVelocity(
    vecAdd(
      vecScale(stationVelocity, 1 - escapeWeight),
      vecScale(vecAdd(vecScale(escapeVelocity, 0.8), vecScale(desired, 0.2)), escapeWeight),
    ),
    ship.maxSpeed,
  );
}

// Individual envelopes leave a slit open only above diameter + 15 units.
export function debrisAvoidanceVelocity(
  ship: ShipState,
  desired: Vector2,
  ships: ShipState[],
): Vector2 {
  const horizon = 2.5;
  const activeWrecks = navigationContext(ships)?.activeWrecks;
  if (activeWrecks?.length === 0) return desired;
  const wrecks = (activeWrecks ?? ships).filter(isActiveWreck);
  if (wrecks.length === 0) return desired;
  const heavy = ["cruiser", "battleship", "carrier", "dreadnought"].includes(ship.hullClass);
  const groups: ShipState[][] = [];
  const pending = new Set(wrecks);
  for (const wreck of wrecks) {
    if (!pending.delete(wreck)) continue;
    const group = [wreck];
    if (heavy) {
      for (let i = 0; i < group.length; i++) {
        for (const peer of pending) {
          const member = group[i];
          const now = vecDistance(member.pos, peer.pos);
          const projected = vecDistance(
            vecAdd(member.pos, vecScale(member.velocity, horizon)),
            vecAdd(peer.pos, vecScale(peer.velocity, horizon)),
          );
          if (Math.min(now, projected) > member.size + peer.size + ship.size * 2 + 15) continue;
          pending.delete(peer);
          group.push(peer);
        }
      }
    }
    groups.push(group);
  }
  let result = desired;
  let strongest = 0;
  for (const group of groups) {
    const center = vecScale(
      group.reduce((sum, wreck) => vecAdd(sum, wreck.pos), [0, 0]),
      1 / group.length,
    );
    const velocity = vecScale(
      group.reduce((sum, wreck) => vecAdd(sum, wreck.velocity), [0, 0]),
      1 / group.length,
    );
    // Enclose both present and projected extents, including differential wreck drift.
    const radius =
      Math.max(
        ...group.map(
          (wreck) =>
            wreck.size +
            Math.max(
              vecDistance(wreck.pos, center),
              vecDistance(
                vecAdd(wreck.pos, vecScale(wreck.velocity, horizon)),
                vecAdd(center, vecScale(velocity, horizon)),
              ),
            ),
        ),
      ) +
      ship.size +
      7.5;
    const displacement = vecSub(center, ship.pos);
    const distance = Math.hypot(...displacement);
    if (distance < 1e-6) continue;
    const toward = vecScale(displacement, 1 / distance);
    // Check actual momentum as well as intended thrust, so stationary ships evade incoming wrecks.
    for (const motion of [ship.velocity, desired]) {
      const relative = vecSub(velocity, motion);
      const speedSquared = vecDot(relative, relative);
      const time =
        speedSquared > 1e-6 ? clamp(-vecDot(displacement, relative) / speedSquared, 0, horizon) : 0;
      const closest = vecAdd(displacement, vecScale(relative, time));
      const miss = Math.hypot(...closest);
      if (miss >= radius || (time === 0 && distance > radius)) continue;
      const urgency = (1 - miss / radius) * (1 - time / (horizon * 2));
      if (urgency <= strongest) continue;
      strongest = urgency;
      const tangent: Vector2 = [-toward[1], toward[0]];
      const sideOffset = vecDot(closest, tangent);
      const side = Math.abs(sideOffset) > 1e-6 ? -Math.sign(sideOffset) : 1;
      const lateral = Math.min(ship.maxSpeed, (radius - miss + 15) / Math.max(0.5, time));
      const closing = vecDot(vecSub(desired, velocity), toward);
      const safeClosing = Math.max(0, (distance - radius) / horizon);
      result = vecAdd(
        vecSub(desired, vecScale(toward, Math.max(0, closing - safeClosing))),
        vecScale(tangent, side * lateral),
      );
    }
  }
  return strongest > 0 ? limitVelocity(result, ship.maxSpeed) : desired;
}
