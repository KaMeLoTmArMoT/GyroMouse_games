import type { ShipState, Vector2 } from "../types/combat";
import { circleContactFraction, type MapObstacle } from "./battleMaps";
import { clamp, normalizeAngle } from "./math2d";
import { navigationContext } from "./navigationContext";
import { activeShieldRadius, isCapitalShip } from "./shieldGeometry";

/** Nearby shadow station on the existing standoff vector, outside the solid envelope. */
export function obstacleMissileCoverStation(
  ship: ShipState,
  target: ShipState,
  obstacles: readonly MapObstacle[],
  standoff: number,
  missileRange: number,
): { station: Vector2; obstacle: MapObstacle } | null {
  const dx = ship.pos[0] - target.pos[0];
  const dy = ship.pos[1] - target.pos[1];
  const distance = Math.hypot(dx, dy);
  if (distance < 1e-6) return null;
  const nx = dx / distance;
  const ny = dy / distance;
  const shield = activeShieldRadius(ship);
  let best: { station: Vector2; obstacle: MapObstacle } | null = null;
  let bestTravel = Infinity;
  for (const obstacle of obstacles) {
    // Small rocks cannot shelter the full shield silhouette.
    if (obstacle.radius <= shield * 2) continue;
    const ox = obstacle.pos[0] - target.pos[0];
    const oy = obstacle.pos[1] - target.pos[1];
    const along = ox * nx + oy * ny;
    const cross = Math.abs(ox * ny - oy * nx);
    if (
      along <= obstacle.radius ||
      along > distance + ship.maxSpeed * 2 ||
      cross > obstacle.radius + shield + ship.maxSpeed * 2
    )
      continue;
    const threatDistance = Math.hypot(ox, oy);
    const radius = Math.max(obstacle.radius + shield + 60, standoff - threatDistance);
    if (threatDistance + radius > missileRange * 0.95) continue;
    const station: Vector2 = [
      obstacle.pos[0] + (ox / threatDistance) * radius,
      obstacle.pos[1] + (oy / threatDistance) * radius,
    ];
    const travel = Math.hypot(station[0] - ship.pos[0], station[1] - ship.pos[1]);
    if (travel > Math.max(standoff * 0.5, obstacle.radius * 2)) continue;
    if (travel < bestTravel || (travel === bestTravel && best && obstacle.id < best.obstacle.id)) {
      best = { station, obstacle };
      bestTravel = travel;
    }
  }
  return best;
}

interface ObstacleSideCache {
  courseId?: string;
  courseSide?: -1 | 1;
  mapId?: string;
  mapSide?: -1 | 1;
  flankId?: string;
  flankSide?: -1 | 1;
}

const obstacleSideCache = new WeakMap<ShipState, ObstacleSideCache>();

function getSideCache(ship: ShipState): ObstacleSideCache {
  let cache = obstacleSideCache.get(ship);
  if (!cache) {
    cache = {};
    obstacleSideCache.set(ship, cache);
  }
  return cache;
}

/** Route past the first firing-line blocker, using the swept steering envelope. */
export function obstacleFlankingWaypoint(
  ship: ShipState,
  target: ShipState,
  obstacles: readonly MapObstacle[],
  muzzle: Vector2 = ship.pos,
  aim: Vector2 = target.pos,
): Vector2 | null {
  let blocker: MapObstacle | undefined;
  let firstContact = Infinity;
  for (const obstacle of obstacles) {
    // Fire control requires both the current target and its intercept to be visible.
    const contact = Math.min(
      circleContactFraction(
        muzzle[0] - obstacle.pos[0],
        muzzle[1] - obstacle.pos[1],
        target.pos[0] - muzzle[0],
        target.pos[1] - muzzle[1],
        obstacle.radius,
      ),
      circleContactFraction(
        muzzle[0] - obstacle.pos[0],
        muzzle[1] - obstacle.pos[1],
        aim[0] - muzzle[0],
        aim[1] - muzzle[1],
        obstacle.radius,
      ),
    );
    if (
      contact < firstContact ||
      (contact < Infinity && contact === firstContact && blocker && obstacle.id < blocker.id)
    ) {
      firstContact = contact;
      blocker = obstacle;
    }
  }
  if (!blocker) {
    const cache = obstacleSideCache.get(ship);
    if (cache) cache.flankId = undefined;
    return null;
  }
  const radius = activeShieldRadius(ship) + blocker.radius + 60;
  const dx = ship.pos[0] - blocker.pos[0];
  const dy = ship.pos[1] - blocker.pos[1];
  const distance = Math.hypot(dx, dy);
  const nx = distance > 1e-6 ? dx / distance : -Math.cos(ship.heading);
  const ny = distance > 1e-6 ? dy / distance : -Math.sin(ship.heading);
  const cache = getSideCache(ship);
  let side: -1 | 1;
  if (cache.flankId === blocker.id && cache.flankSide !== undefined) {
    side = cache.flankSide;
  } else {
    const raw =
      Math.sign(nx * (aim[1] - blocker.pos[1]) - ny * (aim[0] - blocker.pos[0])) ||
      (ship.id < blocker.id ? -1 : 1);
    side = raw < 0 ? -1 : 1;
    cache.flankId = blocker.id;
    cache.flankSide = side;
  }
  const tx = -ny * side;
  const ty = nx * side;
  if (distance <= radius) {
    // An embedded/near-boundary ship moves outward as it walks the perimeter.
    return [blocker.pos[0] + nx * radius + tx * radius, blocker.pos[1] + ny * radius + ty * radius];
  }
  const radial = (radius * radius) / distance;
  const lateral = radius * Math.sqrt(1 - (radius / distance) ** 2);
  const contactX = blocker.pos[0] + nx * radial + tx * lateral;
  const contactY = blocker.pos[1] + ny * radial + ty * lateral;
  const routeX = contactX - ship.pos[0];
  const routeY = contactY - ship.pos[1];
  const extension = radius / Math.hypot(routeX, routeY);
  // Aim beyond contact so arrival does not brake to zero at the tangent point.
  return [contactX + routeX * extension, contactY + routeY * extension];
}

interface CourseCorrectionState {
  firstContact: number;
  obstacle?: ShipState;
  px: number;
  py: number;
  clearance: number;
}

function evaluateShipObstacle(
  ship: ShipState,
  shipX: number,
  shipY: number,
  shipShield: number,
  sizeLimit: number,
  vx: number,
  vy: number,
  horizon: number,
  attackTarget: ShipState | null,
  obstacle: ShipState,
  state: CourseCorrectionState,
): void {
  // The fighter attack cycle already routes its firing pass tangent to this shield.
  if (obstacle === attackTarget) return;
  if (obstacle === ship || obstacle.isDocked || (!obstacle.isAlive && !obstacle.isDebris)) return;
  // Capitals never yield to small craft; wrecks must have a substantial hull.
  if (!isCapitalShip(obstacle) && obstacle.size < sizeLimit) return;
  const rx = obstacle.pos[0] - shipX;
  const ry = obstacle.pos[1] - shipY;
  const dx = vx - obstacle.velocity[0];
  const dy = vy - obstacle.velocity[1];
  const closing = rx * dx + ry * dy;
  if (closing <= 0) return;
  const relativeSpeedSquared = dx * dx + dy * dy;
  const tStar = clamp(closing / relativeSpeedSquared, 0, horizon);
  const clearance = shipShield + activeShieldRadius(obstacle) + 60;
  const cx = rx - dx * tStar;
  const cy = ry - dy * tStar;
  if (cx * cx + cy * cy >= clearance * clearance) return;
  const discriminant =
    closing * closing - relativeSpeedSquared * (rx * rx + ry * ry - clearance * clearance);
  const contact = Math.max(
    0,
    (closing - Math.sqrt(Math.max(0, discriminant))) / relativeSpeedSquared,
  );
  if (contact >= state.firstContact) return;
  state.firstContact = contact;
  state.obstacle = obstacle;
  state.px = rx + obstacle.velocity[0] * tStar;
  state.py = ry + obstacle.velocity[1] * tStar;
  state.clearance = clearance;
}

/** Allocation-free swept clearance query; returns a course correction in radians. */
export function obstacleCourseCorrection(
  ship: ShipState,
  ships: ShipState[],
  vx: number,
  vy: number,
  attackTarget: ShipState | null = null,
  mapObstacles?: readonly MapObstacle[],
): number {
  const speed = Math.hypot(vx, vy);
  if (speed < 1) return 0;
  const context = ships.length > 0 ? navigationContext(ships) : undefined;
  const sizeLimit = isCapitalShip(ship) ? 80 : 30;
  const skipShipObstacles =
    ships.length === 0 ||
    (context !== undefined &&
      !context.hasCapitalObstacles &&
      context.maxNonCapitalObstacleSize < sizeLimit);
  if (skipShipObstacles && (!mapObstacles || mapObstacles.length === 0)) return 0;
  const horizon = Math.min(15, 750 / speed);
  const heading = Math.atan2(vy, vx);
  const state: CourseCorrectionState = {
    firstContact: Infinity,
    obstacle: undefined,
    px: 0,
    py: 0,
    clearance: 0,
  };
  if (!skipShipObstacles) {
    const grid = context?.separationGrid;
    const gridShips = grid?.ships;
    const shipShield = activeShieldRadius(ship);
    const shipX = ship.pos[0];
    const shipY = ship.pos[1];

    if (context && grid && gridShips) {
      const maxObstacleBound = grid.maxObstacleBound();
      const maxObstacleSpeedBound = grid.maxObstacleSpeedBound();
      const baseBound = shipShield + 60 + maxObstacleBound;
      const maxBoundX = baseBound + horizon * (Math.abs(vx) + maxObstacleSpeedBound);
      const maxBoundY = baseBound + horizon * (Math.abs(vy) + maxObstacleSpeedBound);
      const largeObstacles = context.largeObstacles;
      for (let i = 0; i < largeObstacles.length; i++) {
        const obstacle = largeObstacles[i];
        const rx = obstacle.pos[0] - shipX;
        if (rx > maxBoundX || rx < -maxBoundX) continue;
        const ry = obstacle.pos[1] - shipY;
        if (ry > maxBoundY || ry < -maxBoundY) continue;
        evaluateShipObstacle(
          ship,
          shipX,
          shipY,
          shipShield,
          sizeLimit,
          vx,
          vy,
          horizon,
          attackTarget,
          obstacle,
          state,
        );
      }
      if (gridShips !== ships) {
        const wrecks = context.activeWrecks;
        for (let i = 0; i < wrecks.length; i++) {
          evaluateShipObstacle(
            ship,
            shipX,
            shipY,
            shipShield,
            sizeLimit,
            vx,
            vy,
            horizon,
            attackTarget,
            wrecks[i],
            state,
          );
        }
      }
    } else {
      for (let i = 0; i < ships.length; i++) {
        evaluateShipObstacle(
          ship,
          shipX,
          shipY,
          shipShield,
          sizeLimit,
          vx,
          vy,
          horizon,
          attackTarget,
          ships[i],
          state,
        );
      }
    }
  }
  let firstContact = state.firstContact;
  let correction = 0;
  if (state.obstacle) {
    const cache = getSideCache(ship);
    const distance = Math.hypot(state.px, state.py);
    const bearing = Math.atan2(state.py, state.px);
    const angleToObstacle = normalizeAngle(heading - bearing);
    let side: -1 | 1;
    if (
      cache.courseId === state.obstacle.id &&
      cache.courseSide !== undefined &&
      Math.abs(angleToObstacle) < 0.5
    ) {
      side = cache.courseSide;
    } else {
      const raw = Math.sign(angleToObstacle) || (ship.id < state.obstacle.id ? -1 : 1);
      side = raw < 0 ? -1 : 1;
      cache.courseId = state.obstacle.id;
      cache.courseSide = side;
    }
    const tangent = Math.asin(Math.min(1, state.clearance / Math.max(1, distance)));
    correction = normalizeAngle(bearing + side * (tangent + 0.08) - heading);
  } else if (!skipShipObstacles) {
    const cache = obstacleSideCache.get(ship);
    if (cache) cache.courseId = undefined;
  }
  if (!mapObstacles) return correction;
  let winningMapObstacle: MapObstacle | undefined;
  let mapPx = 0;
  let mapPy = 0;
  let mapClearance = 0;
  for (const obstacle of mapObstacles) {
    const rx = obstacle.pos[0] - ship.pos[0];
    const ry = obstacle.pos[1] - ship.pos[1];
    const dx = vx - obstacle.velocity[0];
    const dy = vy - obstacle.velocity[1];
    const closing = rx * dx + ry * dy;
    const relativeSpeedSquared = dx * dx + dy * dy;
    if (closing <= 0 || relativeSpeedSquared < 1e-6) continue;
    const tStar = clamp(closing / relativeSpeedSquared, 0, horizon);
    const clearance = activeShieldRadius(ship) + obstacle.radius + 60;
    const cx = rx - dx * tStar;
    const cy = ry - dy * tStar;
    if (cx * cx + cy * cy >= clearance * clearance) continue;
    const discriminant =
      closing * closing - relativeSpeedSquared * (rx * rx + ry * ry - clearance * clearance);
    const contact = Math.max(
      0,
      (closing - Math.sqrt(Math.max(0, discriminant))) / relativeSpeedSquared,
    );
    if (contact >= firstContact) continue;
    firstContact = contact;
    winningMapObstacle = obstacle;
    mapPx = rx + obstacle.velocity[0] * tStar;
    mapPy = ry + obstacle.velocity[1] * tStar;
    mapClearance = clearance;
  }
  if (winningMapObstacle) {
    const cache = getSideCache(ship);
    const bearing = Math.atan2(mapPy, mapPx);
    const angleToObstacle = normalizeAngle(heading - bearing);
    let side: -1 | 1;
    if (
      cache.mapId === winningMapObstacle.id &&
      cache.mapSide !== undefined &&
      Math.abs(angleToObstacle) < 0.5
    ) {
      side = cache.mapSide;
    } else {
      const raw = Math.sign(angleToObstacle) || (ship.id < winningMapObstacle.id ? -1 : 1);
      side = raw < 0 ? -1 : 1;
      cache.mapId = winningMapObstacle.id;
      cache.mapSide = side;
    }
    const tangent = Math.asin(Math.min(1, mapClearance / Math.max(1, Math.hypot(mapPx, mapPy))));
    correction = normalizeAngle(bearing + side * (tangent + 0.08) - heading);
  } else if (mapObstacles.length > 0) {
    const cache = obstacleSideCache.get(ship);
    if (cache) cache.mapId = undefined;
  }
  return correction;
}
