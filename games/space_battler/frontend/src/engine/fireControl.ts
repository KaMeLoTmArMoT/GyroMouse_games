import type {
  ProjectileState,
  ShipState,
  TurretMountState,
  Vector2,
  WeaponDefinition,
} from "../types/combat";
import { ARENA_RADIUS } from "./arenaBoundary";
import { circleContactFraction, type MapObstacle } from "./battleMaps";
import {
  clamp,
  compareById,
  normalizeAngle,
  rotatePoint,
  vecAdd,
  vecDot,
  vecSub,
} from "./math2d";
import {
  isJammedByEnemyEw,
  type NavigationContext,
  navigationContext,
} from "./navigationContext";
import {
  activeShieldRadius,
  directionalSurfaceRadius,
  hullEllipseAxes,
} from "./shieldGeometry";
import {
  isHeavyTorpedo,
  pointDefenseMode,
  projectileLifetime,
  projectileMaxHp,
} from "./shipProfiles";
import { SPATIAL_CELL_SIZE } from "./spatialGridConstants";
import { INTEL_GHOST, INTEL_UNSEEN, type TeamIntel } from "./teamIntel";

const BLIND_FIRE_GHOST_AGE_TICKS = 150;
const STAGGER_REACQUIRE_INTERVAL = 8;
const STAGGER_PD_REACQUIRE_INTERVAL = 4;
const STAGGER_MIN_SHIPS = 32;
export const COMMAND_FOCUS_FIRE_BONUS = 1.5;

export function mountPosition(ship: ShipState, turret: TurretMountState): Vector2 {
  return vecAdd(ship.pos, rotatePoint(turret.offset, ship.heading));
}

export function fullCircle(turret: TurretMountState): boolean {
  return turret.baseArc[1] - turret.baseArc[0] >= Math.PI * 2 - 1e-6;
}

function unwrapArcAngle(angle: number, minArc: number, wrapped: boolean): number {
  const normalized = normalizeAngle(angle);
  return wrapped && normalized < minArc ? normalized + Math.PI * 2 : normalized;
}

export function inMountArc(
  ship: ShipState,
  turret: TurretMountState,
  point: Vector2,
  cosH?: number,
  sinH?: number,
): boolean {
  const minArc = turret.baseArc[0];
  const maxArc = turret.baseArc[1];
  if (maxArc - minArc >= Math.PI * 2 - 1e-6) return true;
  const c = cosH ?? Math.cos(ship.heading);
  const s = sinH ?? Math.sin(ship.heading);
  const ox = turret.offset[0];
  const oy = turret.offset[1];
  const dx = point[0] - (ship.pos[0] + (ox * c - oy * s));
  const dy = point[1] - (ship.pos[1] + (ox * s + oy * c));
  const span = minArc > maxArc ? Math.PI * 2 - minArc + maxArc : maxArc - minArc;
  const halfArc = span * 0.5;
  const midAngle = ship.heading + minArc + halfArc;
  const cosHalf = Math.cos(halfArc);
  const dot = dx * Math.cos(midAngle) + dy * Math.sin(midAngle);
  const distSq = dx * dx + dy * dy;
  return cosHalf >= 0
    ? dot >= 0 && dot * dot >= distSq * (cosHalf * cosHalf)
    : dot >= 0 || dot * dot <= distSq * (cosHalf * cosHalf);
}

export function slewTurret(turret: TurretMountState, desiredLocal: number, dt: number): void {
  const maxStep = turret.trackingSpeed * dt;
  if (fullCircle(turret)) {
    const bearing = normalizeAngle(desiredLocal);
    const current = normalizeAngle(turret.currentLocalAngle);
    const diff = normalizeAngle(bearing - current);
    turret.currentLocalAngle = normalizeAngle(current + clamp(diff, -maxStep, maxStep));
    return;
  }
  const [minArc, maxArc] = turret.baseArc;
  const wrapped = minArc > maxArc;
  // Unwrap wrapped aft sectors so bounded slew crosses the stern, never the bow.
  const end = wrapped ? maxArc + Math.PI * 2 : maxArc;
  const bearing = unwrapArcAngle(desiredLocal, minArc, wrapped);
  const goal =
    bearing >= minArc && bearing <= end
      ? bearing
      : Math.abs(normalizeAngle(bearing - minArc)) <= Math.abs(normalizeAngle(bearing - end))
        ? minArc
        : end;
  const current = clamp(unwrapArcAngle(turret.currentLocalAngle, minArc, wrapped), minArc, end);
  // Bounded mounts must traverse inside their sector, never wrap through the forbidden arc.
  turret.currentLocalAngle = normalizeAngle(current + clamp(goal - current, -maxStep, maxStep));
}

// Projectiles do not inherit shooter velocity, so intercepts use absolute target velocity.
export function interceptTime(relative: Vector2, velocity: Vector2, speed: number): number | null {
  return interceptTimeScalar(relative[0], relative[1], velocity[0], velocity[1], speed);
}

function interceptTimeScalar(
  relativeX: number,
  relativeY: number,
  velocityX: number,
  velocityY: number,
  speed: number,
): number | null {
  const a = velocityX * velocityX + velocityY * velocityY - speed * speed;
  const b = 2 * (relativeX * velocityX + relativeY * velocityY);
  const c = relativeX * relativeX + relativeY * relativeY;
  if (c < 1e-8) return 0;
  if (Math.abs(a) < 1e-8) return b < 0 ? -c / b : null;
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return null;
  const root = Math.sqrt(discriminant);
  const first = (-b - root) / (2 * a);
  const second = (-b + root) / (2 * a);
  return first >= 0 ? (second >= 0 ? Math.min(first, second) : first) : second >= 0 ? second : null;
}

// Earliest contact along a relative swept segment, including initial overlap.
export function sweptHit(start: Vector2, end: Vector2, radius: number): number | null {
  const delta = vecSub(end, start);
  const c = vecDot(start, start) - radius * radius;
  if (c <= 0) return 0;
  const a = vecDot(delta, delta);
  if (a < 1e-10) return null;
  const b = 2 * vecDot(start, delta);
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return null;
  const t = (-b - Math.sqrt(discriminant)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}

function obstacleTangentAngle(
  pos: Vector2,
  currentAngle: number,
  obstacle: MapObstacle,
  turnRadius: number,
): number {
  const dx = obstacle.pos[0] - pos[0];
  const dy = obstacle.pos[1] - pos[1];
  const bearing = Math.atan2(dy, dx);
  // A turn-radius buffer gives bounded-rate guidance room to reach the tangent.
  const offset = Math.asin(Math.min(1, (obstacle.radius + turnRadius) / Math.hypot(dx, dy)));
  const left = normalizeAngle(bearing + offset);
  const right = normalizeAngle(bearing - offset);
  return Math.abs(normalizeAngle(left - currentAngle)) <=
    Math.abs(normalizeAngle(right - currentAngle))
    ? left
    : right;
}

/** Local tangent guidance; only stationary solids participate in route avoidance. */
export function guidedObstacleAvoidanceAngle(
  pos: Vector2,
  currentAngle: number,
  desiredAngle: number,
  turnRadius: number,
  targetDistance: number,
  obstacles: readonly MapObstacle[],
): number | null {
  let nearest = Infinity;
  let heading: number | null = null;
  for (const obstacle of obstacles) {
    if (obstacle.orbitSpeed !== 0 || obstacle.velocity[0] !== 0 || obstacle.velocity[1] !== 0)
      continue;
    const dx = pos[0] - obstacle.pos[0];
    const dy = pos[1] - obstacle.pos[1];
    const distance = Math.hypot(dx, dy);
    const surface = distance - obstacle.radius;
    if (surface > 2 * turnRadius || surface >= targetDistance || surface >= nearest) continue;
    const lookahead = Math.min(targetDistance, distance + turnRadius);
    const threatened = (angle: number) => {
      const vx = Math.cos(angle);
      const vy = Math.sin(angle);
      return (
        dx * vx + dy * vy < 0 &&
        circleContactFraction(
          dx,
          dy,
          vx * lookahead,
          vy * lookahead,
          obstacle.radius + turnRadius,
        ) <= 1
      );
    };
    if (!threatened(desiredAngle) && !threatened(currentAngle)) continue;
    nearest = surface;
    heading = obstacleTangentAngle(pos, currentAngle, obstacle, turnRadius);
  }
  return heading;
}

export interface SimOpCounters {
  gridCellsScanned: number;
  candidatesTested: number;
  losChecks: number;
  missileThreatCalls: number;
  projectileHitTests: number;
}

export function createSimOpCounters(): SimOpCounters {
  return {
    gridCellsScanned: 0,
    candidatesTested: 0,
    losChecks: 0,
    missileThreatCalls: 0,
    projectileHitTests: 0,
  };
}

export interface FireSolution {
  kind: "ship" | "missile";
  target: ShipState | ProjectileState;
  aim: Vector2;
  score: number;
}

export function damagedTargetPriority(target: ShipState): number {
  return (
    1.5 * clamp(1 - target.shieldCurrent / Math.max(1, target.shieldMax), 0, 1) +
    2 * clamp(1 - target.armorCurrent / Math.max(1, target.armorMax), 0, 1) +
    4 * clamp(1 - target.hullCurrent / Math.max(1, target.hullMax), 0, 1)
  );
}

export function squadFocusPriority(assignments: number): number {
  return assignments < 3 ? assignments * 0.6 : 1.2 - (assignments - 2) * 4;
}

export function closeToKillTarget(ship: ShipState, target: ShipState): boolean {
  return (
    (ship.hullClass === "dreadnought" ||
      ship.hullClass === "battleship" ||
      ship.hullClass === "cruiser" ||
      ship.hullClass === "missile_frigate") &&
    (target.hullClass === "carrier" ||
      target.hullClass === "dreadnought" ||
      target.hullClass === "battleship" ||
      target.hullClass === "cruiser") &&
    target.shieldCurrent <= 0 &&
    (target.hullClass === "carrier" || target.hullCurrent < target.hullMax * 0.4) &&
    (target.pos[0] - ship.pos[0]) * target.velocity[0] +
      (target.pos[1] - ship.pos[1]) * target.velocity[1] >
      Math.hypot(target.pos[0] - ship.pos[0], target.pos[1] - ship.pos[1]) * target.maxSpeed * 0.5
  );
}

export function capitalFinishPriority(
  ship: ShipState,
  target: ShipState,
  ships: ShipState[],
): number {
  if (
    (ship.hullClass !== "dreadnought" && ship.hullClass !== "battleship") ||
    !closeToKillTarget(ship, target)
  )
    return 0;
  let assignments = 0;
  const context = navigationContext(ships);
  if (context)
    assignments =
      (context.capitalAssignments.get(ship.team)?.get(target.id) ?? 0) -
      Number(ship.navigationTargetId === target.id);
  else
    for (const peer of ships) {
      if (
        peer !== ship &&
        peer.isAlive &&
        !peer.isDocked &&
        !peer.isDebris &&
        peer.team === ship.team &&
        (peer.hullClass === "dreadnought" || peer.hullClass === "battleship") &&
        peer.navigationTargetId === target.id
      )
        assignments++;
    }
  return 3 + Math.min(assignments, 4) * 1.5;
}

export interface MissileLock {
  targetId: string;
  weapon: WeaponDefinition;
}

function missileCapacity(target: ShipState): number {
  switch (target.hullClass) {
    case "strike_craft":
      return 2;
    case "scout":
      return 3;
    case "corvette":
      return 6;
    case "cruiser":
      return 14;
    default:
      return Infinity;
  }
}

function missileWeight(target: ShipState, heavy: boolean): number {
  return heavy ? (target.hullClass === "strike_craft" ? 2 : 3) : 1;
}

const defendedContexts = new WeakMap<ShipState[], Map<ShipState, ShipState[]>>();
const defendedLazyContexts = new WeakMap<
  ShipState[],
  { teams: Map<number, ShipState[]>; byId: Map<string, ShipState>; cache: Map<ShipState, ShipState[]> }
>();
const missileContexts = new WeakMap<ShipState[], MissileContext>();

const FC_FLAG_ELIGIBLE = 1 << 0;
const FC_FLAG_CAPITAL = 1 << 1;
const FC_FLAG_STRIKE_CRAFT = 1 << 2;
const FC_FLAG_FIGHTER_ATTACK = 1 << 3;
const FC_FLAG_ELLIPSE = 1 << 4;
const FC_FLAG_SCOUT = 1 << 5;

const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI * 0.5;
const THREE_HALF_PI = Math.PI * 1.5;

function arcIntersectsRange(s: number, e: number, qMin: number, qMax: number): boolean {
  return (
    (s <= qMax && e >= qMin) ||
    (s <= qMax + TWO_PI && e >= qMin + TWO_PI) ||
    (s <= qMax - TWO_PI && e >= qMin - TWO_PI)
  );
}

/**
 * Conservative 4-bit ship-local quadrant mask for a turret's angular arc [minArc, minArc + span].
 * Bit 0: (+X,+Y) [0, π/2], Bit 1: (-X,+Y) [π/2, π], Bit 2: (-X,-Y) [π, 3π/2], Bit 3: (+X,-Y) [3π/2, 2π].
 */
function computeTurretLocalQuadMask(minArc: number, span: number, circular: boolean): number {
  if (circular) return 15;
  let start = minArc % TWO_PI;
  if (start < 0) start += TWO_PI;
  const s = start - 1e-5;
  const e = start + span + 1e-5;
  let mask = 0;
  if (arcIntersectsRange(s, e, 0, HALF_PI)) mask |= 1;
  if (arcIntersectsRange(s, e, HALF_PI, Math.PI)) mask |= 2;
  if (arcIntersectsRange(s, e, Math.PI, THREE_HALF_PI)) mask |= 4;
  if (arcIntersectsRange(s, e, THREE_HALF_PI, TWO_PI)) mask |= 8;
  return mask || 15;
}

const sectorBoundsScratch = new Float64Array(4);

/**
 * Exact minimal AABB [minX, maxX, minY, maxY] of the circular sector centered at (cx, cy)
 * with radius `radius` and world-space angular interval [worldMin, worldMin + span].
 */
function computeSectorBounds(
  cx: number,
  cy: number,
  radius: number,
  worldMin: number,
  span: number,
): Float64Array {
  const a0 = worldMin;
  const a1 = worldMin + span;
  const x0 = cx + Math.cos(a0) * radius;
  const y0 = cy + Math.sin(a0) * radius;
  const x1 = cx + Math.cos(a1) * radius;
  const y1 = cy + Math.sin(a1) * radius;
  let minX = cx < x0 ? cx : x0;
  if (x1 < minX) minX = x1;
  let maxX = cx > x0 ? cx : x0;
  if (x1 > maxX) maxX = x1;
  let minY = cy < y0 ? cy : y0;
  if (y1 < minY) minY = y1;
  let maxY = cy > y0 ? cy : y0;
  if (y1 > maxY) maxY = y1;

  let start = a0 % TWO_PI;
  if (start < 0) start += TWO_PI;
  const s = start - 1e-6;
  const e = start + span + 1e-6;
  if ((s <= 0 && e >= 0) || (s <= TWO_PI && e >= TWO_PI)) maxX = cx + radius;
  if ((s <= HALF_PI && e >= HALF_PI) || (s <= HALF_PI + TWO_PI && e >= HALF_PI + TWO_PI))
    maxY = cy + radius;
  if ((s <= Math.PI && e >= Math.PI) || (s <= Math.PI + TWO_PI && e >= Math.PI + TWO_PI))
    minX = cx - radius;
  if (
    (s <= THREE_HALF_PI && e >= THREE_HALF_PI) ||
    (s <= THREE_HALF_PI + TWO_PI && e >= THREE_HALF_PI + TWO_PI)
  )
    minY = cy - radius;

  sectorBoundsScratch[0] = minX;
  sectorBoundsScratch[1] = maxX;
  sectorBoundsScratch[2] = minY;
  sectorBoundsScratch[3] = maxY;
  return sectorBoundsScratch;
}

const singleCandidateScratch = new Int32Array(1);
const singleMaskScratch = new Uint8Array([15]);

interface FireControlShipSoA {
  ships: ShipState[] | undefined;
  count: number;
  capacity: number;
  posX: Float64Array;
  posY: Float64Array;
  velX: Float64Array;
  velY: Float64Array;
  radius: Float64Array;
  surfaceBound: Float64Array;
  hpRatio: Float64Array;
  damagedPriority: Float64Array;
  teamCode: Uint8Array;
  flags: Uint8Array;
  gridBuilt: boolean;
  gridWidth: number;
  gridOrigin: number;
  gridHeadsByTeam: [Int32Array, Int32Array];
  gridNext: Int32Array;
  gridCandidates: Uint32Array;
  gridWordCount: number;
  maxSurfaceBound: number;
  maxSurfaceBoundByTeam: [number, number];
  maxLightSurfaceBoundByTeam: [number, number];
  lightCountByTeam: [number, number];
  cachedShip: ShipState | undefined;
  cachedShipTick: number;
  cachedShipX: number;
  cachedShipY: number;
  cachedShipHeading: number;
  cachedShipHasIntel: boolean;
  cachedShipEnemyCount: number;
  cachedShipPdCount: number;
  cachedShipPdRange: number;
  shipEnemyCandidates: Int32Array;
  shipEnemyMasks: Uint8Array;
  shipPdCandidates: Int32Array;
  shipPdMasks: Uint8Array;
}

const fireControlSoA: FireControlShipSoA = {
  ships: undefined,
  count: 0,
  capacity: 256,
  posX: new Float64Array(256),
  posY: new Float64Array(256),
  velX: new Float64Array(256),
  velY: new Float64Array(256),
  radius: new Float64Array(256),
  surfaceBound: new Float64Array(256),
  hpRatio: new Float64Array(256),
  damagedPriority: new Float64Array(256),
  teamCode: new Uint8Array(256),
  flags: new Uint8Array(256),
  gridBuilt: false,
  gridWidth: 0,
  gridOrigin: 0,
  gridHeadsByTeam: [new Int32Array(0), new Int32Array(0)],
  gridNext: new Int32Array(256),
  gridCandidates: new Uint32Array(8),
  gridWordCount: 0,
  maxSurfaceBound: 0,
  maxSurfaceBoundByTeam: [0, 0],
  maxLightSurfaceBoundByTeam: [0, 0],
  lightCountByTeam: [0, 0],
  cachedShip: undefined,
  cachedShipTick: -1,
  cachedShipX: 0,
  cachedShipY: 0,
  cachedShipHeading: 0,
  cachedShipHasIntel: false,
  cachedShipEnemyCount: 0,
  cachedShipPdCount: 0,
  cachedShipPdRange: 0,
  shipEnemyCandidates: new Int32Array(256),
  shipEnemyMasks: new Uint8Array(256),
  shipPdCandidates: new Int32Array(256),
  shipPdMasks: new Uint8Array(256),
};

function ensureFireControlSoACapacity(length: number): void {
  if (length <= fireControlSoA.capacity) return;
  const capacity = Math.max(length, fireControlSoA.capacity * 2);
  fireControlSoA.capacity = capacity;
  fireControlSoA.posX = new Float64Array(capacity);
  fireControlSoA.posY = new Float64Array(capacity);
  fireControlSoA.velX = new Float64Array(capacity);
  fireControlSoA.velY = new Float64Array(capacity);
  fireControlSoA.radius = new Float64Array(capacity);
  fireControlSoA.surfaceBound = new Float64Array(capacity);
  fireControlSoA.hpRatio = new Float64Array(capacity);
  fireControlSoA.damagedPriority = new Float64Array(capacity);
  fireControlSoA.teamCode = new Uint8Array(capacity);
  fireControlSoA.flags = new Uint8Array(capacity);
  fireControlSoA.gridNext = new Int32Array(capacity);
  fireControlSoA.gridCandidates = new Uint32Array(Math.ceil(capacity / 32));
  fireControlSoA.shipEnemyCandidates = new Int32Array(capacity);
  fireControlSoA.shipEnemyMasks = new Uint8Array(capacity);
  fireControlSoA.shipPdCandidates = new Int32Array(capacity);
  fireControlSoA.shipPdMasks = new Uint8Array(capacity);
}

function getShipEnemyCandidates(
  ship: ShipState,
  shipTeam: number,
  cosH: number,
  sinH: number,
  currentTick: number,
  hasIntel: boolean,
  opCounters?: SimOpCounters,
): number {
  const sx = ship.pos[0];
  const sy = ship.pos[1];
  const heading = ship.heading;
  if (
    fireControlSoA.cachedShip === ship &&
    fireControlSoA.cachedShipTick === currentTick &&
    fireControlSoA.cachedShipX === sx &&
    fireControlSoA.cachedShipY === sy &&
    fireControlSoA.cachedShipHeading === heading &&
    fireControlSoA.cachedShipHasIntel === hasIntel
  ) {
    return fireControlSoA.cachedShipEnemyCount;
  }
  const turrets = ship.turrets;
  let maxRange = 0;
  let maxMountOffsetSq = 0;
  let maxAbsOx = 0;
  let maxAbsOy = 0;
  let maxPdRange = 0;
  for (let t = 0; t < turrets.length; t++) {
    const tr = turrets[t];
    const r = tr.weapon.range;
    if (r > maxRange) maxRange = r;
    if (tr.weapon.weaponType === "point_defense" && r > maxPdRange) maxPdRange = r;
    const ox = tr.offset[0];
    const oy = tr.offset[1];
    const absOx = ox < 0 ? -ox : ox;
    const absOy = oy < 0 ? -oy : oy;
    if (absOx > maxAbsOx) maxAbsOx = absOx;
    if (absOy > maxAbsOy) maxAbsOy = absOy;
    const offSq = ox * ox + oy * oy;
    if (offSq > maxMountOffsetSq) maxMountOffsetSq = offSq;
  }
  const maxMountOffset = Math.sqrt(maxMountOffsetSq);
  const marginX = maxAbsOx + 1e-3;
  const marginY = maxAbsOy + 1e-3;
  const {
    posX,
    posY,
    surfaceBound,
    teamCode,
    flags,
    count,
    shipEnemyCandidates,
    shipEnemyMasks,
    shipPdCandidates,
    shipPdMasks,
  } = fireControlSoA;
  const baseReach = maxRange + maxMountOffset + 1e-4;
  const buildPdTier = !hasIntel && maxPdRange > 0 && maxPdRange < maxRange;
  const pdBaseReach = maxPdRange + maxMountOffset + 1e-4;
  let cachedCount = 0;
  let cachedPdCount = 0;
  let usedGrid = false;
  if (fireControlSoA.gridBuilt && !hasIntel && (shipTeam === 0 || shipTeam === 1)) {
    const enemyTeam = shipTeam ^ 1;
    const queryRadius =
      maxRange + maxMountOffset + fireControlSoA.maxSurfaceBoundByTeam[enemyTeam];
    const pad = Math.max(1, queryRadius) * Number.EPSILON * 8 + 1e-4;
    const minX = fcGridCell(sx - queryRadius - pad);
    const maxX = fcGridCell(sx + queryRadius + pad);
    const minY = fcGridCell(sy - queryRadius - pad);
    const maxY = fcGridCell(sy + queryRadius + pad);
    const width = fireControlSoA.gridWidth;
    if ((maxX - minX + 1) * (maxY - minY + 1) < width * width) {
      usedGrid = true;
      const candidates = fireControlSoA.gridCandidates;
      candidates.fill(0, 0, fireControlSoA.gridWordCount);
      const heads = fireControlSoA.gridHeadsByTeam[enemyTeam];
      const next = fireControlSoA.gridNext;
      for (let cy = minY; cy <= maxY; cy++) {
        const row = cy * width;
        for (let cx = minX; cx <= maxX; cx++) {
          if (opCounters) opCounters.gridCellsScanned++;
          for (let idx = heads[row + cx]; idx !== -1; idx = next[idx]) {
            candidates[idx >>> 5] |= 1 << (idx & 31);
          }
        }
      }
      for (let idx = nextFcGridIndex(0); idx < count; idx = nextFcGridIndex(idx + 1)) {
        if (opCounters) opCounters.candidatesTested++;
        const dx = posX[idx] - sx;
        const dy = posY[idx] - sy;
        const distSq = dx * dx + dy * dy;
        const sb = surfaceBound[idx];
        const r = baseReach + sb;
        if (distSq > r * r) continue;
        const lx = dx * cosH + dy * sinH;
        const ly = -dx * sinH + dy * cosH;
        const posXOk = lx >= -marginX;
        const negXOk = lx <= marginX;
        const posYOk = ly >= -marginY;
        const negYOk = ly <= marginY;
        const mask =
          (posXOk && posYOk ? 1 : 0) |
          (negXOk && posYOk ? 2 : 0) |
          (negXOk && negYOk ? 4 : 0) |
          (posXOk && negYOk ? 8 : 0);
        shipEnemyCandidates[cachedCount] = idx;
        shipEnemyMasks[cachedCount] = mask;
        cachedCount++;
        if (buildPdTier) {
          const pr = pdBaseReach + sb;
          if (distSq <= pr * pr) {
            shipPdCandidates[cachedPdCount] = idx;
            shipPdMasks[cachedPdCount] = mask;
            cachedPdCount++;
          }
        }
      }
    }
  }
  if (!usedGrid) {
    for (let idx = 0; idx < count; idx++) {
      if (opCounters) opCounters.candidatesTested++;
      if ((flags[idx] & FC_FLAG_ELIGIBLE) === 0 || teamCode[idx] === shipTeam) continue;
      let mask = 15;
      if (!hasIntel) {
        const dx = posX[idx] - sx;
        const dy = posY[idx] - sy;
        const distSq = dx * dx + dy * dy;
        const sb = surfaceBound[idx];
        const r = baseReach + sb;
        if (distSq > r * r) continue;
        const lx = dx * cosH + dy * sinH;
        const ly = -dx * sinH + dy * cosH;
        const posXOk = lx >= -marginX;
        const negXOk = lx <= marginX;
        const posYOk = ly >= -marginY;
        const negYOk = ly <= marginY;
        mask =
          (posXOk && posYOk ? 1 : 0) |
          (negXOk && posYOk ? 2 : 0) |
          (negXOk && negYOk ? 4 : 0) |
          (posXOk && negYOk ? 8 : 0);
        if (buildPdTier) {
          const pr = pdBaseReach + sb;
          if (distSq <= pr * pr) {
            shipPdCandidates[cachedPdCount] = idx;
            shipPdMasks[cachedPdCount] = mask;
            cachedPdCount++;
          }
        }
      }
      shipEnemyCandidates[cachedCount] = idx;
      shipEnemyMasks[cachedCount] = mask;
      cachedCount++;
    }
  }
  fireControlSoA.cachedShip = ship;
  fireControlSoA.cachedShipTick = currentTick;
  fireControlSoA.cachedShipX = sx;
  fireControlSoA.cachedShipY = sy;
  fireControlSoA.cachedShipHeading = heading;
  fireControlSoA.cachedShipHasIntel = hasIntel;
  fireControlSoA.cachedShipEnemyCount = cachedCount;
  fireControlSoA.cachedShipPdCount = cachedPdCount;
  fireControlSoA.cachedShipPdRange = buildPdTier ? maxPdRange : 0;
  return cachedCount;
}

function fcGridCell(coord: number): number {
  return Math.max(
    0,
    Math.min(
      fireControlSoA.gridWidth - 1,
      Math.floor((coord + fireControlSoA.gridOrigin) / SPATIAL_CELL_SIZE),
    ),
  );
}

function nextFcGridIndex(start: number): number {
  const candidates = fireControlSoA.gridCandidates;
  const wordCount = fireControlSoA.gridWordCount;
  let word = start >>> 5;
  if (word >= wordCount) return fireControlSoA.count;
  let bits = candidates[word] & (-1 << (start & 31));
  while (true) {
    if (bits !== 0) return (word << 5) + (31 - Math.clz32(bits & -bits));
    if (++word >= wordCount) return fireControlSoA.count;
    bits = candidates[word];
  }
}

export interface AcquireShipPrecomputed {
  cosH: number;
  sinH: number;
  ewJammed: boolean;
  navCtx: NavigationContext | undefined;
  opCounters?: SimOpCounters;
  focusTargetId?: string | null;
}

const acquireMuzzleScratch: Vector2 = [0, 0];

interface MissileGrid {
  originX: number;
  originY: number;
  invCell: number;
  width: number;
  height: number;
  heads: Int32Array;
  next: Int32Array;
}

interface MissileThreatCache {
  arrival: Float64Array;
  urgent: Uint8Array;
}

let shipMissileIndicesScratch = new Int32Array(128);

function ensureShipMissileScratchCapacity(length: number): Int32Array {
  if (length > shipMissileIndicesScratch.length) {
    shipMissileIndicesScratch = new Int32Array(Math.max(length, shipMissileIndicesScratch.length * 2));
  }
  return shipMissileIndicesScratch;
}

interface MissileContext {
  projectiles: ProjectileState[];
  stablePayloads: boolean;
  missileById: Map<string, ProjectileState>;
  missilesByTarget: Map<string, ProjectileState[]>;
  incomingPayloadByTarget: Map<string, MissilePayload>;
  reservations: WeakMap<MissileLock[], { count: number; byTarget: Map<string, MissilePayload> }>;
  enemyMissilesByTeam: Map<number, ProjectileState[]>;
  enemyMissileGrids: Map<number, MissileGrid | null>;
  missileThreatByTeam: Map<number, MissileThreatCache>;
  cachedShip: ShipState | undefined;
  cachedShipX: number;
  cachedShipY: number;
  cachedShipMissileCount: number;
}

interface MissilePayload {
  light: number;
  heavy: number;
  damage: number;
  insuranceDamage: number;
}

function addMissilePayload(
  ledger: Map<string, MissilePayload>,
  targetId: string,
  damage: number,
  heavy: boolean,
): void {
  let payload = ledger.get(targetId);
  if (!payload) {
    payload = { light: 0, heavy: 0, damage: 0, insuranceDamage: 0 };
    ledger.set(targetId, payload);
  }
  if (heavy) payload.heavy++;
  else payload.light++;
  payload.damage += damage;
  payload.insuranceDamage = Math.max(payload.insuranceDamage, damage);
}

function indexMissiles(
  ships: ShipState[],
  projectiles: ProjectileState[],
  defendingTeam?: number,
  stablePayloads = false,
): MissileContext {
  const missileById = new Map<string, ProjectileState>();
  const missilesByTarget = new Map<string, ProjectileState[]>();
  const incomingPayloadByTarget = new Map<string, MissilePayload>();
  const targetTeams = new Map(ships.map((ship) => [ship.id, ship.team]));
  const enemyMissilesByTeam = new Map<number, ProjectileState[]>();
  if (defendingTeam !== undefined) enemyMissilesByTeam.set(defendingTeam, []);
  for (const ship of ships)
    if (!enemyMissilesByTeam.has(ship.team)) enemyMissilesByTeam.set(ship.team, []);
  for (const missile of projectiles) {
    if (missile.weaponType !== "missile" || !(missile.hp > 0) || !(missile.lifetime > 0)) continue;
    missileById.set(missile.id, missile);
    if (missile.targetId !== null) {
      const incoming = missilesByTarget.get(missile.targetId);
      if (incoming) incoming.push(missile);
      else missilesByTarget.set(missile.targetId, [missile]);
      if (missile.ownerTeam !== targetTeams.get(missile.targetId))
        addMissilePayload(
          incomingPayloadByTarget,
          missile.targetId,
          missile.damage,
          isHeavyTorpedo(missile),
        );
    }
    for (const [team, enemies] of enemyMissilesByTeam)
      if (team !== missile.ownerTeam) enemies.push(missile);
  }
  return {
    projectiles,
    stablePayloads,
    missileById,
    missilesByTarget,
    incomingPayloadByTarget,
    reservations: new WeakMap(),
    enemyMissilesByTeam,
    enemyMissileGrids: new Map(),
    missileThreatByTeam: new Map(),
    cachedShip: undefined,
    cachedShipX: 0,
    cachedShipY: 0,
    cachedShipMissileCount: 0,
  };
}

function getEnemyMissileGrid(
  index: MissileContext,
  team: number,
  missiles: ProjectileState[],
): MissileGrid | null {
  if (index.enemyMissileGrids.has(team)) return index.enemyMissileGrids.get(team) ?? null;
  if (missiles.length < 16) {
    index.enemyMissileGrids.set(team, null);
    return null;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < missiles.length; i++) {
    const [x, y] = missiles[i].pos;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const maxDim = 32;
  const cellSize = Math.max(256, (maxX - minX) / (maxDim - 1), (maxY - minY) / (maxDim - 1));
  const invCell = 1 / cellSize;
  const width = Math.min(maxDim, Math.max(1, Math.floor((maxX - minX) * invCell) + 1));
  const height = Math.min(maxDim, Math.max(1, Math.floor((maxY - minY) * invCell) + 1));
  const heads = new Int32Array(width * height).fill(-1);
  const next = new Int32Array(missiles.length);
  for (let i = 0; i < missiles.length; i++) {
    const [x, y] = missiles[i].pos;
    const cx = Math.min(width - 1, Math.max(0, Math.floor((x - minX) * invCell)));
    const cy = Math.min(height - 1, Math.max(0, Math.floor((y - minY) * invCell)));
    const cell = cy * width + cx;
    next[i] = heads[cell];
    heads[cell] = i;
  }
  const grid: MissileGrid = { originX: minX, originY: minY, invCell, width, height, heads, next };
  index.enemyMissileGrids.set(team, grid);
  return grid;
}

export function prepareFireControlContext(
  ships: ShipState[],
  projectiles?: ProjectileState[],
  cache = true,
  stablePayloads = false,
): Map<ShipState, ShipState[]> {
  const teams = new Map<number, ShipState[]>();
  const byId = new Map<string, ShipState>();
  const useGrid = cache && ships.length > 32;
  if (cache) ensureFireControlSoACapacity(ships.length);
  if (useGrid) {
    const origin = ARENA_RADIUS;
    const width = Math.max(1, Math.ceil((2 * origin) / SPATIAL_CELL_SIZE));
    if (width !== fireControlSoA.gridWidth) {
      fireControlSoA.gridWidth = width;
      fireControlSoA.gridHeadsByTeam = [
        new Int32Array(width * width),
        new Int32Array(width * width),
      ];
    }
    fireControlSoA.gridOrigin = origin;
    fireControlSoA.gridWordCount = Math.ceil(ships.length / 32);
    fireControlSoA.gridHeadsByTeam[0].fill(-1);
    fireControlSoA.gridHeadsByTeam[1].fill(-1);
    fireControlSoA.maxSurfaceBound = 0;
  }
  const {
    posX,
    posY,
    velX,
    velY,
    radius,
    surfaceBound,
    hpRatio,
    damagedPriority,
    teamCode,
    flags,
    gridHeadsByTeam,
    gridNext,
    gridWidth,
  } = fireControlSoA;
  const gridHeads0 = gridHeadsByTeam[0];
  const gridHeads1 = gridHeadsByTeam[1];
  let maxSurfaceBound = 0;
  let maxSurfaceBound0 = 0;
  let maxSurfaceBound1 = 0;
  let maxLightSurfaceBound0 = 0;
  let maxLightSurfaceBound1 = 0;
  let lightCount0 = 0;
  let lightCount1 = 0;
  let allBinaryTeams = true;
  for (let i = 0; i < ships.length; i++) {
    const ship = ships[i];
    byId.set(ship.id, ship);
    const capital =
      ship.hullClass === "carrier" ||
      ship.hullClass === "battleship" ||
      ship.hullClass === "dreadnought" ||
      ship.hullClass === "cruiser";
    if (cache) {
      const px = ship.pos[0];
      const py = ship.pos[1];
      const bound = activeShieldRadius(ship);
      const eligible = ship.isAlive && !ship.isDocked && !ship.isDebris;
      const isStrikeCraft = ship.hullClass === "strike_craft";
      const isScout = ship.hullClass === "scout";
      posX[i] = px;
      posY[i] = py;
      velX[i] = ship.velocity[0];
      velY[i] = ship.velocity[1];
      radius[i] = ship.size;
      surfaceBound[i] = bound;
      hpRatio[i] = ship.hullCurrent / Math.max(1, ship.hullMax);
      damagedPriority[i] = damagedTargetPriority(ship);
      teamCode[i] = ship.team;
      flags[i] =
        (eligible ? FC_FLAG_ELIGIBLE : 0) |
        (capital ? FC_FLAG_CAPITAL : 0) |
        (isStrikeCraft ? FC_FLAG_STRIKE_CRAFT : 0) |
        (ship.fighterPhase === "attack" ? FC_FLAG_FIGHTER_ATTACK : 0) |
        (ship.shieldCurrent <= 0 && hullEllipseAxes(ship) !== null ? FC_FLAG_ELLIPSE : 0) |
        (isScout ? FC_FLAG_SCOUT : 0);
      if (eligible) {
        if (ship.team === 0) {
          if (bound > maxSurfaceBound0) maxSurfaceBound0 = bound;
          if (isStrikeCraft || isScout) {
            lightCount0++;
            if (bound > maxLightSurfaceBound0) maxLightSurfaceBound0 = bound;
          }
          if (useGrid) {
            const cell = fcGridCell(py) * gridWidth + fcGridCell(px);
            gridNext[i] = gridHeads0[cell];
            gridHeads0[cell] = i;
          }
        } else if (ship.team === 1) {
          if (bound > maxSurfaceBound1) maxSurfaceBound1 = bound;
          if (isStrikeCraft || isScout) {
            lightCount1++;
            if (bound > maxLightSurfaceBound1) maxLightSurfaceBound1 = bound;
          }
          if (useGrid) {
            const cell = fcGridCell(py) * gridWidth + fcGridCell(px);
            gridNext[i] = gridHeads1[cell];
            gridHeads1[cell] = i;
          }
        } else {
          allBinaryTeams = false;
        }
        if (bound > maxSurfaceBound) maxSurfaceBound = bound;
      }
    }
    if (!ship.isAlive || !capital) continue;
    const team = teams.get(ship.team) ?? [];
    team.push(ship);
    teams.set(ship.team, team);
  }
  if (cache) {
    fireControlSoA.ships = ships;
    fireControlSoA.count = ships.length;
    fireControlSoA.gridBuilt = useGrid && allBinaryTeams;
    fireControlSoA.maxSurfaceBound = maxSurfaceBound;
    fireControlSoA.maxSurfaceBoundByTeam[0] = maxSurfaceBound0;
    fireControlSoA.maxSurfaceBoundByTeam[1] = maxSurfaceBound1;
    fireControlSoA.maxLightSurfaceBoundByTeam[0] = maxLightSurfaceBound0;
    fireControlSoA.maxLightSurfaceBoundByTeam[1] = maxLightSurfaceBound1;
    fireControlSoA.lightCountByTeam[0] = lightCount0;
    fireControlSoA.lightCountByTeam[1] = lightCount1;
    fireControlSoA.cachedShip = undefined;
    const defended = new Map<ShipState, ShipState[]>();
    defendedContexts.delete(ships);
    defendedLazyContexts.set(ships, { teams, byId, cache: defended });
    if (projectiles) {
      let hasActiveMissile = false;
      for (let i = 0; i < projectiles.length; i++) {
        const p = projectiles[i];
        if (p.weaponType === "missile" && p.hp > 0 && p.lifetime > 0) {
          hasActiveMissile = true;
          break;
        }
      }
      missileContexts.set(
        ships,
        hasActiveMissile
          ? indexMissiles(ships, projectiles, undefined, stablePayloads)
          : {
              projectiles,
              stablePayloads,
              missileById: new Map(),
              missilesByTarget: new Map(),
              incomingPayloadByTarget: new Map(),
              reservations: new WeakMap(),
              enemyMissilesByTeam: new Map(),
              enemyMissileGrids: new Map(),
              missileThreatByTeam: new Map(),
              cachedShip: undefined,
              cachedShipX: 0,
              cachedShipY: 0,
              cachedShipMissileCount: 0,
            },
      );
    } else missileContexts.delete(ships);
    return defended;
  }
  const defended = new Map<ShipState, ShipState[]>();
  for (const ship of ships) {
    const peers = [ship, ...(teams.get(ship.team) ?? []).filter((peer) => peer.id !== ship.id)];
    const flagship = ship.flagshipId ? byId.get(ship.flagshipId) : undefined;
    if (flagship?.isAlive && flagship.team === ship.team && !peers.includes(flagship))
      peers.push(flagship);
    defended.set(ship, peers);
  }
  return defended;
}

function hasClearLineOfSight(
  muzzle: Vector2,
  x: number,
  y: number,
  guided: boolean,
  launchSpread: number,
  turnRadius: number,
  mapObstacles?: readonly MapObstacle[],
): boolean {
  if (!mapObstacles || mapObstacles.length === 0) return true;
  const [muzzleX, muzzleY] = muzzle;
  const distance = Math.hypot(x - muzzleX, y - muzzleY);
  const launchAngle = Math.atan2(y - muzzleY, x - muzzleX) + launchSpread;
  for (const obstacle of mapObstacles) {
    const staticGuided =
      guided &&
      obstacle.orbitSpeed === 0 &&
      obstacle.velocity[0] === 0 &&
      obstacle.velocity[1] === 0;
    if (staticGuided && Math.hypot(x - obstacle.pos[0], y - obstacle.pos[1]) <= obstacle.radius)
      return false;
    if (
      circleContactFraction(
        muzzleX - obstacle.pos[0],
        muzzleY - obstacle.pos[1],
        staticGuided ? Math.cos(launchAngle) * distance : x - muzzleX,
        staticGuided ? Math.sin(launchAngle) * distance : y - muzzleY,
        obstacle.radius,
      ) <= 1
    ) {
      if (
        !staticGuided ||
        Math.hypot(muzzleX - obstacle.pos[0], muzzleY - obstacle.pos[1]) <= obstacle.radius
      )
        return false;
      const tangent = obstacleTangentAngle(muzzle, launchAngle, obstacle, turnRadius);
      const side = normalizeAngle(tangent - launchAngle) >= 0 ? 1 : -1;
      // The maximum-rate turn circle must not cross the solid before escaping.
      const centerX = muzzleX - side * Math.sin(launchAngle) * turnRadius;
      const centerY = muzzleY + side * Math.cos(launchAngle) * turnRadius;
      const separation = Math.hypot(centerX - obstacle.pos[0], centerY - obstacle.pos[1]);
      if (Math.abs(separation - turnRadius) <= obstacle.radius) return false;
    }
  }
  return true;
}

function isAntiCapitalTorpedo(ship: ShipState, weapon: WeaponDefinition): boolean {
  return weapon.ballisticKind === "torpedo" || ship.hullModel === "torpedo_bomber";
}

function canAllocateGuidedMissile(
  enemy: ShipState,
  weapon: WeaponDefinition,
  index: MissileContext,
  reservedPayloadByTarget: Map<string, MissilePayload> | undefined,
): boolean {
  if (
    weapon.ballisticKind === "torpedo" &&
    (enemy.hullClass === "strike_craft" || enemy.hullClass === "scout")
  ) {
    return false;
  }
  // Standalone callers may mutate payloads between scans. Simulation opts into
  // stable totals only while simultaneous launch decisions precede all impacts.
  if (!index.stablePayloads) {
    index.incomingPayloadByTarget.delete(enemy.id);
    for (const missile of index.missilesByTarget.get(enemy.id) ?? [])
      if (missile.hp > 0 && missile.lifetime > 0 && missile.ownerTeam !== enemy.team)
        addMissilePayload(
          index.incomingPayloadByTarget,
          enemy.id,
          missile.damage,
          isHeavyTorpedo(missile),
        );
  }
  const payload = index.incomingPayloadByTarget.get(enemy.id);
  const reserved = reservedPayloadByTarget?.get(enemy.id);
  const incoming =
    (payload?.light ?? 0) +
    (reserved?.light ?? 0) +
    ((payload?.heavy ?? 0) + (reserved?.heavy ?? 0)) * missileWeight(enemy, true);
  const inFlightDamage = (payload?.damage ?? 0) + (reserved?.damage ?? 0);
  const insuranceDamage = Math.max(
    payload?.insuranceDamage ?? 0,
    reserved?.insuranceDamage ?? 0,
  );
  // Remove one committed payload from the estimate: exactly one insurance shot
  // may follow the lethal allocation, including reservations at this firing instant.
  const effectiveHealth = enemy.hullCurrent + enemy.armorCurrent + enemy.shieldCurrent;
  if (inFlightDamage - insuranceDamage >= effectiveHealth) return false;
  return incoming + missileWeight(enemy, projectileMaxHp(weapon) >= 120) <= missileCapacity(enemy);
}

function scoreShipCandidate(
  ship: ShipState,
  turret: TurretMountState,
  enemy: ShipState,
  primary: ShipState | null,
  ships: ShipState[],
  muzzleX: number,
  muzzleY: number,
  defense: ReturnType<typeof pointDefenseMode>,
  defendedFleet: () => ShipState[],
  focusTargetId?: string | null,
): { role: number; priority: number } {
  const weapon = turret.weapon;
  const capital =
    enemy.hullClass === "carrier" ||
    enemy.hullClass === "battleship" ||
    enemy.hullClass === "dreadnought" ||
    enemy.hullClass === "cruiser";
  let role = enemy.id === primary?.id ? 2 : 0;
  if ((turret.isSpinalGimbal || weapon.weaponType === "missile") && capital) role += 3;
  if (weapon.weaponType !== "point_defense" && enemy.hullClass === "tender") role += 1.5;
  if (
    !isAntiCapitalTorpedo(ship, weapon) &&
    (weapon.weaponType === "point_defense" || ship.hullClass === "strike_craft") &&
    enemy.hullClass === "strike_craft"
  )
    role += 3;
  role += damagedTargetPriority(enemy);
  if (weapon.weaponType !== "point_defense") role += capitalFinishPriority(ship, enemy, ships);
  if (focusTargetId && weapon.weaponType !== "point_defense" && enemy.id === focusTargetId)
    role += COMMAND_FOCUS_FIRE_BONUS;
  let priority = 0;
  if (enemy.hullClass === "strike_craft") {
    const dx = muzzleX - enemy.pos[0];
    const dy = muzzleY - enemy.pos[1];
    if (defense === "flak" && Math.sqrt(dx * dx + dy * dy) < 350) priority = 3;
    if (defense === "rotary") {
      if (enemy.fighterPhase === "attack") priority = 2;
      else {
        for (const defended of defendedFleet()) {
          if (
            (enemy.pos[0] - defended.pos[0]) * (enemy.velocity[0] - defended.velocity[0]) +
              (enemy.pos[1] - defended.pos[1]) * (enemy.velocity[1] - defended.velocity[1]) <
            0
          ) {
            priority = 2;
            break;
          }
        }
      }
    }
  }
  return { role, priority };
}

function isCapitalHull(hullClass: ShipState["hullClass"]): boolean {
  return (
    hullClass === "carrier" ||
    hullClass === "battleship" ||
    hullClass === "dreadnought" ||
    hullClass === "cruiser"
  );
}

const missileThreatScratch = { role: 0, priority: 0 };

function scoreMissileThreat(
  missile: ProjectileState,
  defendedFleet: ShipState[],
  defense: ReturnType<typeof pointDefenseMode>,
): { role: number; priority: number } | null {
  let arrival = Infinity;
  let urgentTorpedo = false;
  for (const defended of defendedFleet) {
    const rx = missile.pos[0] - defended.pos[0];
    const ry = missile.pos[1] - defended.pos[1];
    const vx = missile.velocity[0] - defended.velocity[0];
    const vy = missile.velocity[1] - defended.velocity[1];
    const t = -(rx * vx + ry * vy) / Math.max(vx * vx + vy * vy, 1e-6);
    if (t < 0 || t > missile.lifetime) continue;
    const closestX = rx + vx * t;
    const closestY = ry + vy * t;
    const hitRadius = defended.size + Math.max(80, defended.size * 0.25);
    if (closestX * closestX + closestY * closestY < hitRadius * hitRadius) {
      arrival = Math.min(arrival, t);
      const urgentRadius = defended.size + 300;
      if (
        isHeavyTorpedo(missile) &&
        isCapitalHull(defended.hullClass) &&
        rx * rx + ry * ry < urgentRadius * urgentRadius
      )
        urgentTorpedo = true;
    }
  }
  if (!Number.isFinite(arrival)) return null;
  let priority = 3;
  if (defense === "flak") priority = isHeavyTorpedo(missile) ? 1 : 2;
  if (defense === "rotary") {
    priority = isHeavyTorpedo(missile) ? 0 : 1;
    if (urgentTorpedo) priority = 3;
  }
  missileThreatScratch.role = 10 + 2 / (1 + arrival);
  missileThreatScratch.priority = priority;
  return missileThreatScratch;
}

function scoreMissileThreatCached(
  missile: ProjectileState,
  missileIdx: number,
  enemyMissilesLength: number,
  ship: ShipState,
  defense: ReturnType<typeof pointDefenseMode>,
  index: MissileContext,
  lazy: { teams: Map<number, ShipState[]>; byId: Map<string, ShipState>; cache: Map<ShipState, ShipState[]> },
): { role: number; priority: number } | null {
  const team = ship.team;
  let cache = index.missileThreatByTeam.get(team);
  if (!cache) {
    cache = {
      arrival: new Float64Array(enemyMissilesLength).fill(-1),
      urgent: new Uint8Array(enemyMissilesLength),
    };
    index.missileThreatByTeam.set(team, cache);
  }
  const mx = missile.pos[0];
  const my = missile.pos[1];
  const mvx = missile.velocity[0];
  const mvy = missile.velocity[1];
  const mLife = missile.lifetime;
  let arrival = cache.arrival[missileIdx];
  if (arrival < 0) {
    let baseArrival = Infinity;
    let baseUrgent = 0;
    const teamCapitals = lazy.teams.get(team);
    if (teamCapitals) {
      const heavy = isHeavyTorpedo(missile);
      for (let c = 0; c < teamCapitals.length; c++) {
        const cap = teamCapitals[c];
        const rx = mx - cap.pos[0];
        const ry = my - cap.pos[1];
        const vx = mvx - cap.velocity[0];
        const vy = mvy - cap.velocity[1];
        const t = -(rx * vx + ry * vy) / Math.max(vx * vx + vy * vy, 1e-6);
        if (t < 0 || t > mLife) continue;
        const closestX = rx + vx * t;
        const closestY = ry + vy * t;
        const hitRadius = cap.size + Math.max(80, cap.size * 0.25);
        if (closestX * closestX + closestY * closestY < hitRadius * hitRadius) {
          if (t < baseArrival) baseArrival = t;
          if (heavy) {
            const urgentRadius = cap.size + 300;
            if (rx * rx + ry * ry < urgentRadius * urgentRadius) baseUrgent = 1;
          }
        }
      }
    }
    cache.arrival[missileIdx] = baseArrival;
    cache.urgent[missileIdx] = baseUrgent;
    arrival = baseArrival;
  }
  let urgentTorpedo = cache.urgent[missileIdx] !== 0;
  const shipIsCap = isCapitalHull(ship.hullClass);
  if (!shipIsCap || !ship.isAlive) {
    const rx = mx - ship.pos[0];
    const ry = my - ship.pos[1];
    const vx = mvx - ship.velocity[0];
    const vy = mvy - ship.velocity[1];
    const t = -(rx * vx + ry * vy) / Math.max(vx * vx + vy * vy, 1e-6);
    if (t >= 0 && t <= mLife) {
      const closestX = rx + vx * t;
      const closestY = ry + vy * t;
      const hitRadius = ship.size + Math.max(80, ship.size * 0.25);
      if (closestX * closestX + closestY * closestY < hitRadius * hitRadius) {
        if (t < arrival) arrival = t;
        if (!urgentTorpedo && shipIsCap && isHeavyTorpedo(missile)) {
          const urgentRadius = ship.size + 300;
          if (rx * rx + ry * ry < urgentRadius * urgentRadius) urgentTorpedo = true;
        }
      }
    }
  }
  if (ship.flagshipId) {
    const flagship = lazy.byId.get(ship.flagshipId);
    if (
      flagship &&
      flagship !== ship &&
      flagship.isAlive &&
      flagship.team === team &&
      !isCapitalHull(flagship.hullClass)
    ) {
      const rx = mx - flagship.pos[0];
      const ry = my - flagship.pos[1];
      const vx = mvx - flagship.velocity[0];
      const vy = mvy - flagship.velocity[1];
      const t = -(rx * vx + ry * vy) / Math.max(vx * vx + vy * vy, 1e-6);
      if (t >= 0 && t <= mLife) {
        const closestX = rx + vx * t;
        const closestY = ry + vy * t;
        const hitRadius = flagship.size + Math.max(80, flagship.size * 0.25);
        if (closestX * closestX + closestY * closestY < hitRadius * hitRadius) {
          if (t < arrival) arrival = t;
        }
      }
    }
  }
  if (!Number.isFinite(arrival)) return null;
  let priority = 3;
  if (defense === "flak") priority = isHeavyTorpedo(missile) ? 1 : 2;
  if (defense === "rotary") {
    priority = isHeavyTorpedo(missile) ? 0 : 1;
    if (urgentTorpedo) priority = 3;
  }
  missileThreatScratch.role = 10 + 2 / (1 + arrival);
  missileThreatScratch.priority = priority;
  return missileThreatScratch;
}

function getShipMissileCandidates(
  ship: ShipState,
  index: MissileContext,
  enemyMissiles: ProjectileState[],
  grid: MissileGrid | null,
  opCounters?: SimOpCounters,
): number {
  const sx = ship.pos[0];
  const sy = ship.pos[1];
  if (index.cachedShip === ship && index.cachedShipX === sx && index.cachedShipY === sy) {
    return index.cachedShipMissileCount;
  }
  const turrets = ship.turrets;
  const isBattleship = ship.hullClass === "battleship";
  let pdCount = 0;
  let maxRange = 0;
  let maxOffsetSq = 0;
  for (let t = 0; t < turrets.length; t++) {
    const tr = turrets[t];
    const wType = tr.weapon.weaponType;
    if (wType !== "point_defense" && !(isBattleship && wType === "beam_laser")) continue;
    pdCount++;
    if (tr.weapon.range > maxRange) maxRange = tr.weapon.range;
    const ox = tr.offset[0];
    const oy = tr.offset[1];
    const offSq = ox * ox + oy * oy;
    if (offSq > maxOffsetSq) maxOffsetSq = offSq;
  }
  if (pdCount < 2) return -1;
  const reach = maxRange + Math.sqrt(maxOffsetSq) + Math.max(1, maxRange) * 1e-9 + 1e-4;
  const reachSq = reach * reach;
  const out = ensureShipMissileScratchCapacity(enemyMissiles.length);
  const shipTeam = ship.team;
  let outCount = 0;
  if (grid) {
    const minCx = Math.max(0, Math.floor((sx - reach - grid.originX) * grid.invCell));
    const maxCx = Math.min(grid.width - 1, Math.floor((sx + reach - grid.originX) * grid.invCell));
    const minCy = Math.max(0, Math.floor((sy - reach - grid.originY) * grid.invCell));
    const maxCy = Math.min(
      grid.height - 1,
      Math.floor((sy + reach - grid.originY) * grid.invCell),
    );
    for (let cy = minCy; cy <= maxCy; cy++) {
      const row = cy * grid.width;
      for (let cx = minCx; cx <= maxCx; cx++) {
        if (opCounters) opCounters.gridCellsScanned++;
        for (let i = grid.heads[row + cx]; i !== -1; i = grid.next[i]) {
          if (opCounters) opCounters.candidatesTested++;
          const missile = enemyMissiles[i];
          if (
            missile.ownerTeam === shipTeam ||
            missile.weaponType !== "missile" ||
            missile.hp <= 0 ||
            missile.lifetime <= 0
          )
            continue;
          const dx = missile.pos[0] - sx;
          const dy = missile.pos[1] - sy;
          if (dx * dx + dy * dy <= reachSq) out[outCount++] = i;
        }
      }
    }
  } else {
    for (let i = 0; i < enemyMissiles.length; i++) {
      if (opCounters) opCounters.candidatesTested++;
      const missile = enemyMissiles[i];
      if (
        missile.ownerTeam === shipTeam ||
        missile.weaponType !== "missile" ||
        missile.hp <= 0 ||
        missile.lifetime <= 0
      )
        continue;
      const dx = missile.pos[0] - sx;
      const dy = missile.pos[1] - sy;
      if (dx * dx + dy * dy <= reachSq) out[outCount++] = i;
    }
  }
  index.cachedShip = ship;
  index.cachedShipX = sx;
  index.cachedShipY = sy;
  index.cachedShipMissileCount = outCount;
  return outCount;
}

interface AcquireEvalState {
  bestTarget: ShipState | ProjectileState | undefined;
  bestKind: FireSolution["kind"];
  bestAimX: number;
  bestAimY: number;
  bestScore: number;
  bestPriority: number;
  currentTarget: ShipState | ProjectileState | undefined;
  currentKind: FireSolution["kind"];
  currentAimX: number;
  currentAimY: number;
  currentScore: number;
  currentFinishScore: number;
  currentPriority: number;
  finishTarget: ShipState | ProjectileState | undefined;
  finishKind: FireSolution["kind"];
  finishAimX: number;
  finishAimY: number;
  finishScore: number;
  finishPriority: number;
  hasPrimary: boolean;
  hasShip: boolean;
}

const acquireEvalState: AcquireEvalState = {
  bestTarget: undefined,
  bestKind: "ship",
  bestAimX: 0,
  bestAimY: 0,
  bestScore: 0,
  bestPriority: 0,
  currentTarget: undefined,
  currentKind: "ship",
  currentAimX: 0,
  currentAimY: 0,
  currentScore: 0,
  currentFinishScore: 0,
  currentPriority: 0,
  finishTarget: undefined,
  finishKind: "ship",
  finishAimX: 0,
  finishAimY: 0,
  finishScore: 0,
  finishPriority: 0,
  hasPrimary: false,
  hasShip: false,
};

function resetAcquireEvalState(): AcquireEvalState {
  const s = acquireEvalState;
  s.bestTarget = undefined;
  s.bestKind = "ship";
  s.bestAimX = 0;
  s.bestAimY = 0;
  s.bestScore = 0;
  s.bestPriority = 0;
  s.currentTarget = undefined;
  s.currentKind = "ship";
  s.currentAimX = 0;
  s.currentAimY = 0;
  s.currentScore = 0;
  s.currentFinishScore = 0;
  s.currentPriority = 0;
  s.finishTarget = undefined;
  s.finishKind = "ship";
  s.finishAimX = 0;
  s.finishAimY = 0;
  s.finishScore = 0;
  s.finishPriority = 0;
  s.hasPrimary = false;
  s.hasShip = false;
  return s;
}

function isBetterAcquireTarget(
  target: ShipState | ProjectileState,
  score: number,
  priority: number,
  incumbent: ShipState | ProjectileState | undefined,
  incumbentScore: number,
  incumbentPriority: number,
): boolean {
  return (
    !incumbent ||
    priority > incumbentPriority ||
    (priority === incumbentPriority &&
      (score > incumbentScore || (score === incumbentScore && compareById(target, incumbent) < 0)))
  );
}

function inMountArcVector(
  dx: number,
  dy: number,
  circular: boolean,
  midCos: number,
  midSin: number,
  cosHalf: number,
  cosHalfSq: number,
): boolean {
  if (circular) return true;
  const dot = dx * midCos + dy * midSin;
  const distSq = dx * dx + dy * dy;
  return cosHalf >= 0
    ? dot >= 0 && dot * dot >= distSq * cosHalfSq
    : dot >= 0 || dot * dot <= distSq * cosHalfSq;
}

function evaluateAcquireScalar(
  state: AcquireEvalState,
  muzzle: Vector2,
  muzzleX: number,
  muzzleY: number,
  shipHeading: number,
  circular: boolean,
  wrapped: boolean,
  midCos: number,
  midSin: number,
  cosHalf: number,
  cosHalfSq: number,
  guided: boolean,
  launchSpread: number,
  turnRadius: number,
  mapObstacles: readonly MapObstacle[] | undefined,
  weapon: WeaponDefinition,
  lifetime: number,
  trackingSpeed: number,
  turret: TurretMountState,
  primaryId: string | undefined,
  target: ShipState | ProjectileState,
  kind: "ship" | "missile",
  role: number,
  priority: number,
  tx: number,
  ty: number,
  tvx: number,
  tvy: number,
  targetSurfaceRadius = 0,
  opCounters?: SimOpCounters,
): void {
  const hasMapObstacles = Boolean(mapObstacles && mapObstacles.length > 0);
  if (hasMapObstacles) {
    if (opCounters) opCounters.losChecks++;
    if (!hasClearLineOfSight(muzzle, tx, ty, guided, launchSpread, turnRadius, mapObstacles))
      return;
  }
  const dx = tx - muzzleX;
  const dy = ty - muzzleY;
  const distance = Math.sqrt(dx * dx + dy * dy);
  let aimX = tx;
  let aimY = ty;
  if (weapon.projectileSpeed > 0) {
    const t = interceptTimeScalar(dx, dy, tvx, tvy, weapon.projectileSpeed);
    if (
      t === null ||
      (t > lifetime &&
        (targetSurfaceRadius <= 0 || t - targetSurfaceRadius / weapon.projectileSpeed > lifetime))
    )
      return;
    aimX += tvx * t;
    aimY += tvy * t;
    if (
      !inMountArcVector(
        aimX - muzzleX,
        aimY - muzzleY,
        circular,
        midCos,
        midSin,
        cosHalf,
        cosHalfSq,
      )
    )
      return;
    if (hasMapObstacles) {
      if (opCounters) opCounters.losChecks++;
      if (!hasClearLineOfSight(muzzle, aimX, aimY, guided, launchSpread, turnRadius, mapObstacles))
        return;
    }
  }
  const local = normalizeAngle(Math.atan2(aimY - muzzleY, aimX - muzzleX) - shipHeading);
  const error = local - turret.currentLocalAngle;
  const turn = Math.abs(circular || wrapped ? normalizeAngle(error) : error) / trackingSpeed;
  const score = role - distance / weapon.range - 0.4 * turn;
  if (
    isBetterAcquireTarget(
      target,
      score,
      priority,
      state.bestTarget,
      state.bestScore,
      state.bestPriority,
    )
  ) {
    state.bestTarget = target;
    state.bestKind = kind;
    state.bestAimX = aimX;
    state.bestAimY = aimY;
    state.bestScore = score;
    state.bestPriority = priority;
  }
  const retained = target.id === turret.currentTargetId && kind === turret.currentTargetKind;
  let bonus = 0;
  if (kind === "ship") {
    state.hasShip = true;
    state.hasPrimary ||= target.id === primaryId;
    const enemy = target as ShipState;
    const salvos =
      (enemy.shieldCurrent / Math.max(0.01, weapon.shieldMultiplier) +
        enemy.armorCurrent / Math.max(0.01, weapon.armorMultiplier) +
        enemy.hullCurrent / Math.max(0.01, weapon.hullMultiplier)) /
      Math.max(1, weapon.damage);
    if (salvos <= 2) bonus = 3;
  }
  const candidateFinishScore = bonus ? score + bonus : score;
  if (
    isBetterAcquireTarget(
      target,
      candidateFinishScore,
      priority,
      state.finishTarget,
      state.finishScore,
      state.finishPriority,
    )
  ) {
    state.finishTarget = target;
    state.finishKind = kind;
    state.finishAimX = aimX;
    state.finishAimY = aimY;
    state.finishScore = candidateFinishScore;
    state.finishPriority = priority;
  }
  if (retained) {
    state.currentTarget = target;
    state.currentKind = kind;
    state.currentAimX = aimX;
    state.currentAimY = aimY;
    state.currentScore = score;
    state.currentFinishScore = candidateFinishScore;
    state.currentPriority = priority;
  }
}

function getDefendedFleet(ships: ShipState[], ship: ShipState): ShipState[] {
  const lazy = defendedLazyContexts.get(ships);
  if (lazy) {
    let peers = lazy.cache.get(ship);
    if (!peers) {
      const teamCaps = lazy.teams.get(ship.team);
      peers = [ship];
      if (teamCaps) {
        for (let i = 0; i < teamCaps.length; i++) {
          if (teamCaps[i].id !== ship.id) peers.push(teamCaps[i]);
        }
      }
      const flagship = ship.flagshipId ? lazy.byId.get(ship.flagshipId) : undefined;
      if (flagship?.isAlive && flagship.team === ship.team && !peers.includes(flagship))
        peers.push(flagship);
      lazy.cache.set(ship, peers);
    }
    return peers;
  }
  return (defendedContexts.get(ships) ?? prepareFireControlContext(ships, undefined, false)).get(
    ship,
  ) ?? [ship];
}

function buildFireSolution(
  kind: FireSolution["kind"],
  target: ShipState | ProjectileState,
  aimX: number,
  aimY: number,
  projectileSpeed: number,
  score: number,
  out?: FireSolution,
  outAim?: Vector2,
): FireSolution {
  if (out) {
    out.kind = kind;
    out.target = target;
    if (projectileSpeed > 0) {
      const aimBuf = outAim ?? [0, 0];
      aimBuf[0] = aimX;
      aimBuf[1] = aimY;
      out.aim = aimBuf;
    } else {
      out.aim = target.pos;
    }
    out.score = score;
    return out;
  }
  return {
    kind,
    target,
    aim: projectileSpeed > 0 ? [aimX, aimY] : target.pos,
    score,
  };
}

function validateRetainedTarget(
  ship: ShipState,
  turret: TurretMountState,
  primaryId: string | undefined,
  ships: ShipState[],
  projectiles: ProjectileState[],
  muzzle: Vector2,
  muzzleX: number,
  muzzleY: number,
  rangeSq: number,
  lifetime: number,
  circular: boolean,
  midCos: number,
  midSin: number,
  cosHalf: number,
  cosHalfSq: number,
  guided: boolean,
  launchSpread: number,
  turnRadius: number,
  mapObstacles: readonly MapObstacle[] | undefined,
  weapon: WeaponDefinition,
  navCtx: NavigationContext | undefined,
  missileIndex: MissileContext | undefined,
  reservedPayloadByTarget: Map<string, MissilePayload> | undefined,
  intelStore: TeamIntel["teams"][number] | undefined,
  allowBlindFire: boolean,
  currentTick: number,
  opCounters: SimOpCounters | undefined,
  out: FireSolution | undefined,
  outAim: Vector2 | undefined,
): FireSolution | null {
  const targetId = turret.currentTargetId;
  if (!targetId) return null;
  const hasMapObstacles = Boolean(mapObstacles && mapObstacles.length > 0);

  if (turret.currentTargetKind === "missile") {
    const index = missileIndex ?? indexMissiles(ships, projectiles, ship.team);
    const missile = index.missileById.get(targetId);
    if (!missile || missile.hp <= 0 || missile.lifetime <= 0 || missile.ownerTeam === ship.team)
      return null;
    const mx = missile.pos[0];
    const my = missile.pos[1];
    const dx = mx - muzzleX;
    const dy = my - muzzleY;
    if (dx * dx + dy * dy > rangeSq) return null;
    if (!inMountArcVector(dx, dy, circular, midCos, midSin, cosHalf, cosHalfSq)) return null;
    if (hasMapObstacles) {
      if (opCounters) opCounters.losChecks++;
      if (!hasClearLineOfSight(muzzle, mx, my, guided, launchSpread, turnRadius, mapObstacles))
        return null;
    }
    let aimX = mx;
    let aimY = my;
    if (weapon.projectileSpeed > 0) {
      const t = interceptTimeScalar(
        dx,
        dy,
        missile.velocity[0],
        missile.velocity[1],
        weapon.projectileSpeed,
      );
      if (t === null || t > lifetime) return null;
      aimX += missile.velocity[0] * t;
      aimY += missile.velocity[1] * t;
      if (
        !inMountArcVector(aimX - muzzleX, aimY - muzzleY, circular, midCos, midSin, cosHalf, cosHalfSq)
      )
        return null;
      if (hasMapObstacles) {
        if (opCounters) opCounters.losChecks++;
        if (
          !hasClearLineOfSight(muzzle, aimX, aimY, guided, launchSpread, turnRadius, mapObstacles)
        )
          return null;
      }
    }
    return buildFireSolution("missile", missile, aimX, aimY, weapon.projectileSpeed, 0, out, outAim);
  }

  const existingTarget =
    navCtx?.byId.get(targetId) ?? defendedLazyContexts.get(ships)?.byId.get(targetId);
  if (
    !existingTarget ||
    !existingTarget.isAlive ||
    existingTarget.isDocked ||
    existingTarget.isDebris ||
    existingTarget.team === ship.team
  )
    return null;
  const antiCapitalTorpedo = isAntiCapitalTorpedo(ship, weapon);
  if (
    antiCapitalTorpedo &&
    (existingTarget.hullClass === "strike_craft" || existingTarget.hullClass === "scout")
  )
    return null;
  if (
    ship.hullClass === "strike_craft" &&
    !antiCapitalTorpedo &&
    existingTarget.hullClass !== "strike_craft" &&
    existingTarget.hullClass !== "scout" &&
    (ship.fighterPhase !== "attack" || existingTarget.id !== primaryId)
  )
    return null;

  let tx: number;
  let ty: number;
  let tvx: number;
  let tvy: number;
  if (intelStore) {
    const slot = existingTarget.shipSlot;
    const intelStatus = slot !== undefined ? intelStore.status[slot] : INTEL_UNSEEN;
    if (intelStatus === INTEL_UNSEEN) return null;
    if (intelStatus === INTEL_GHOST) {
      if (
        !allowBlindFire ||
        currentTick - intelStore.lastSeenTick[slot!] > BLIND_FIRE_GHOST_AGE_TICKS
      )
        return null;
      tx = intelStore.lastX[slot!];
      ty = intelStore.lastY[slot!];
      tvx = intelStore.lastVx[slot!];
      tvy = intelStore.lastVy[slot!];
    } else {
      tx = existingTarget.pos[0];
      ty = existingTarget.pos[1];
      tvx = existingTarget.velocity[0];
      tvy = existingTarget.velocity[1];
    }
  } else {
    tx = existingTarget.pos[0];
    ty = existingTarget.pos[1];
    tvx = existingTarget.velocity[0];
    tvy = existingTarget.velocity[1];
  }

  const dx = tx - muzzleX;
  const dy = ty - muzzleY;
  const surfRadius = directionalSurfaceRadius(existingTarget, dx, dy);
  const effectiveRange = weapon.range + surfRadius;
  if (dx * dx + dy * dy > effectiveRange * effectiveRange) return null;
  if (!inMountArcVector(dx, dy, circular, midCos, midSin, cosHalf, cosHalfSq)) return null;
  if (guided) {
    const index = missileIndex ?? indexMissiles(ships, projectiles, ship.team);
    if (!canAllocateGuidedMissile(existingTarget, weapon, index, reservedPayloadByTarget))
      return null;
  }
  if (hasMapObstacles) {
    if (opCounters) opCounters.losChecks++;
    if (!hasClearLineOfSight(muzzle, tx, ty, guided, launchSpread, turnRadius, mapObstacles))
      return null;
  }

  let aimX = tx;
  let aimY = ty;
  if (weapon.projectileSpeed > 0) {
    const t = interceptTimeScalar(dx, dy, tvx, tvy, weapon.projectileSpeed);
    if (
      t === null ||
      (t > lifetime &&
        (surfRadius <= 0 || t - surfRadius / weapon.projectileSpeed > lifetime))
    )
      return null;
    aimX += tvx * t;
    aimY += tvy * t;
    if (
      !inMountArcVector(aimX - muzzleX, aimY - muzzleY, circular, midCos, midSin, cosHalf, cosHalfSq)
    )
      return null;
    if (hasMapObstacles) {
      if (opCounters) opCounters.losChecks++;
      if (!hasClearLineOfSight(muzzle, aimX, aimY, guided, launchSpread, turnRadius, mapObstacles))
        return null;
    }
  }
  if (existingTarget.id !== primaryId) turret.sideTargetId = existingTarget.id;
  return buildFireSolution(
    "ship",
    existingTarget,
    aimX,
    aimY,
    weapon.projectileSpeed,
    0,
    out,
    outAim,
  );
}

export function acquireMountTarget(
  ship: ShipState,
  turret: TurretMountState,
  primary: ShipState | null,
  ships: ShipState[],
  projectiles: ProjectileState[],
  missileLocks: MissileLock[] = [],
  mapObstacles?: readonly MapObstacle[],
  teamIntel?: TeamIntel,
  tick?: number,
  softTargetLoads?: Map<string, number>,
  shipPrecomputed?: AcquireShipPrecomputed,
  out?: FireSolution,
  outAim?: Vector2,
): FireSolution | null {
  turret.sideTargetId = undefined;
  const weapon = turret.weapon;
  const navCtx = shipPrecomputed ? shipPrecomputed.navCtx : navigationContext(ships);
  const staggerMod =
    weapon.weaponType === "point_defense"
      ? STAGGER_PD_REACQUIRE_INTERVAL
      : STAGGER_REACQUIRE_INTERVAL;
  const shipIndex =
    (navCtx?.separationGrid.ships === ships
      ? navCtx.separationGrid.shipIndexByShip.get(ship)
      : undefined) ??
    ship.shipSlot ??
    0;
  const isScanTick =
    tick === undefined ||
    tick <= 0 ||
    ships.length <= STAGGER_MIN_SHIPS ||
    (tick + shipIndex) % staggerMod === 0;
  if (!isScanTick && !turret.currentTargetId) return null;

  const opCounters = shipPrecomputed?.opCounters;
  const cosH = shipPrecomputed ? shipPrecomputed.cosH : Math.cos(ship.heading);
  const sinH = shipPrecomputed ? shipPrecomputed.sinH : Math.sin(ship.heading);
  const muzzleX = ship.pos[0] + (turret.offset[0] * cosH - turret.offset[1] * sinH);
  const muzzleY = ship.pos[1] + (turret.offset[0] * sinH + turret.offset[1] * cosH);
  const muzzle = acquireMuzzleScratch;
  muzzle[0] = muzzleX;
  muzzle[1] = muzzleY;
  const rangeSq = weapon.range * weapon.range;
  const lifetime = projectileLifetime(weapon);
  const [minArc, maxArc] = turret.baseArc;
  const circular = maxArc - minArc >= Math.PI * 2 - 1e-6;
  const wrapped = minArc > maxArc;
  let midCos = 1;
  let midSin = 0;
  let cosHalf = -1;
  let cosHalfSq = 1;
  let span = TWO_PI;
  if (!circular) {
    span = wrapped ? TWO_PI - minArc + maxArc : maxArc - minArc;
    const halfArc = span * 0.5;
    const midAngle = ship.heading + minArc + halfArc;
    midCos = Math.cos(midAngle);
    midSin = Math.sin(midAngle);
    cosHalf = Math.cos(halfArc);
    cosHalfSq = cosHalf * cosHalf;
  }
  const guided = weapon.weaponType === "missile";
  const turnRadius = weapon.projectileSpeed / (projectileMaxHp(weapon) >= 120 ? 0.8 : 2.5);
  const launchSpread =
    guided && ship.hullClass === "missile_frigate"
      ? (([5, -5, 30, -30][ship.turrets.indexOf(turret)] ?? 0) * Math.PI) / 180
      : 0;
  const primaryId = primary?.id;

  // Snapshot live payloads once; append firing reservations in mount order.
  let missileIndex = missileContexts.get(ships);
  if (missileIndex?.projectiles !== projectiles) missileIndex = undefined;
  let reservedPayloadByTarget: Map<string, MissilePayload> | undefined;
  if (guided) {
    if (!missileIndex) missileIndex = indexMissiles(ships, projectiles, ship.team);
    const index = missileIndex;
    let reservations = index.reservations.get(missileLocks);
    if (!reservations) {
      reservations = { count: 0, byTarget: new Map() };
      index.reservations.set(missileLocks, reservations);
    }
    while (reservations.count < missileLocks.length) {
      const lock = missileLocks[reservations.count++];
      addMissilePayload(
        reservations.byTarget,
        lock.targetId,
        lock.weapon.damage,
        projectileMaxHp(lock.weapon) >= 120,
      );
    }
    reservedPayloadByTarget = reservations.byTarget;
  }

  const intelStore =
    teamIntel && (ship.team === 0 || ship.team === 1) ? teamIntel.teams[ship.team] : undefined;
  const allowBlindFire =
    weapon.projectileSpeed > 0 &&
    (ship.hullClass !== "strike_craft" || guided || weapon.range >= 600);
  const currentTick = tick ?? 0;

  if (!isScanTick) {
    return validateRetainedTarget(
      ship,
      turret,
      primaryId,
      ships,
      projectiles,
      muzzle,
      muzzleX,
      muzzleY,
      rangeSq,
      lifetime,
      circular,
      midCos,
      midSin,
      cosHalf,
      cosHalfSq,
      guided,
      launchSpread,
      turnRadius,
      mapObstacles,
      weapon,
      navCtx,
      missileIndex,
      reservedPayloadByTarget,
      intelStore,
      allowBlindFire,
      currentTick,
      opCounters,
      out,
      outAim,
    );
  }

  const ewTrackingMult = shipPrecomputed
    ? shipPrecomputed.ewJammed
      ? 0.8
      : 1
    : ship.hullClass === "strike_craft" &&
        isJammedByEnemyEw(ship.pos[0], ship.pos[1], ship.team, navCtx)
      ? 0.8
      : 1;
  const trackingSpeed = Math.max(0.01, turret.trackingSpeed * ewTrackingMult);
  const defense = pointDefenseMode(weapon);
  const softTargetPenalty = weapon.weaponType === "point_defense" ? 10 : 8;
  const applySoftLoadPenalty =
    softTargetLoads !== undefined && softTargetLoads.size > 0 && ship.turrets.length >= 6;
  const focusId = shipPrecomputed?.focusTargetId ?? null;
  let defendedShips: ShipState[] | undefined;
  const antiCapitalTorpedo = isAntiCapitalTorpedo(ship, weapon);
  const state = resetAcquireEvalState();
  if (fireControlSoA.ships === ships && fireControlSoA.count === ships.length) {
    const { posX, posY, velX, velY, surfaceBound, damagedPriority, teamCode, flags, count } =
      fireControlSoA;
    const shipTeam = ship.team;
    const shipIsStrikeCraft = ship.hullClass === "strike_craft";
    const isStrikeCraftAttack = shipIsStrikeCraft && ship.fighterPhase === "attack";
    const isPdOrFighter = weapon.weaponType === "point_defense" || shipIsStrikeCraft;
    const isSpinalOrMissile = Boolean(turret.isSpinalGimbal) || guided;
    const notPointDefense = weapon.weaponType !== "point_defense";
    const enemyCount = navCtx?.teamEnemies.get(shipTeam)?.length ?? count;
    const capCandidates = enemyCount > 48;
    const maxCandidates = shipIsStrikeCraft ? 32 : 48;
    let evaluated = 0;
    let skipShipLoop = false;
    let useShipCache = false;
    let shipCacheList = fireControlSoA.shipEnemyCandidates;
    let shipCacheMasks = fireControlSoA.shipEnemyMasks;
    let shipCacheCount = 0;
    let turretQuadMask = 15;
    let useGrid = false;
    if (ship.turrets.length >= 4) {
      useShipCache = true;
      const fullCacheCount = getShipEnemyCandidates(
        ship,
        shipTeam,
        cosH,
        sinH,
        currentTick,
        intelStore !== undefined,
        opCounters,
      );
      if (
        !intelStore &&
        fireControlSoA.cachedShipPdRange > 0 &&
        weapon.range <= fireControlSoA.cachedShipPdRange
      ) {
        shipCacheList = fireControlSoA.shipPdCandidates;
        shipCacheMasks = fireControlSoA.shipPdMasks;
        shipCacheCount = fireControlSoA.cachedShipPdCount;
      } else {
        shipCacheList = fireControlSoA.shipEnemyCandidates;
        shipCacheMasks = fireControlSoA.shipEnemyMasks;
        shipCacheCount = fullCacheCount;
      }
      if (!intelStore) {
        turretQuadMask = computeTurretLocalQuadMask(minArc, span, circular);
      }
    } else if (
      shipIsStrikeCraft &&
      !antiCapitalTorpedo &&
      !intelStore &&
      (shipTeam === 0 || shipTeam === 1)
    ) {
      const enemyTeam = shipTeam ^ 1;
      let primaryIdx = -1;
      let primaryLookupKnown = false;
      if (isStrikeCraftAttack && primary) {
        if (navCtx?.separationGrid.ships === ships) {
          const idx = navCtx.separationGrid.shipIndexByShip.get(primary);
          if (idx !== undefined) {
            primaryLookupKnown = true;
            if ((flags[idx] & FC_FLAG_ELIGIBLE) !== 0 && teamCode[idx] !== shipTeam) {
              primaryIdx = idx;
            }
          }
        }
      } else {
        primaryLookupKnown = true;
      }
      if (primaryLookupKnown && fireControlSoA.lightCountByTeam[enemyTeam] === 0) {
        if (primaryIdx === -1) {
          skipShipLoop = true;
        } else {
          useShipCache = true;
          singleCandidateScratch[0] = primaryIdx;
          shipCacheList = singleCandidateScratch;
          shipCacheMasks = singleMaskScratch;
          shipCacheCount = 1;
        }
      } else if (fireControlSoA.gridBuilt) {
        const boundMax = primaryLookupKnown
          ? fireControlSoA.maxLightSurfaceBoundByTeam[enemyTeam]
          : fireControlSoA.maxSurfaceBoundByTeam[enemyTeam];
        const queryRadius = weapon.range + boundMax;
        const pad = Math.max(1, queryRadius) * Number.EPSILON * 8;
        let minX: number;
        let maxX: number;
        let minY: number;
        let maxY: number;
        if (!circular) {
          const bounds = computeSectorBounds(
            muzzleX,
            muzzleY,
            queryRadius,
            ship.heading + minArc,
            span,
          );
          minX = fcGridCell(bounds[0] - pad);
          maxX = fcGridCell(bounds[1] + pad);
          minY = fcGridCell(bounds[2] - pad);
          maxY = fcGridCell(bounds[3] + pad);
        } else {
          minX = fcGridCell(muzzleX - queryRadius - pad);
          maxX = fcGridCell(muzzleX + queryRadius + pad);
          minY = fcGridCell(muzzleY - queryRadius - pad);
          maxY = fcGridCell(muzzleY + queryRadius + pad);
        }
        const width = fireControlSoA.gridWidth;
        if ((maxX - minX + 1) * (maxY - minY + 1) < width * width) {
          useGrid = true;
          const candidates = fireControlSoA.gridCandidates;
          candidates.fill(0, 0, fireControlSoA.gridWordCount);
          const heads = fireControlSoA.gridHeadsByTeam[enemyTeam];
          const next = fireControlSoA.gridNext;
          if (primaryLookupKnown) {
            const lightMask = FC_FLAG_STRIKE_CRAFT | FC_FLAG_SCOUT;
            for (let cy = minY; cy <= maxY; cy++) {
              const row = cy * width;
              for (let cx = minX; cx <= maxX; cx++) {
                if (opCounters) opCounters.gridCellsScanned++;
                for (let idx = heads[row + cx]; idx !== -1; idx = next[idx]) {
                  if ((flags[idx] & lightMask) !== 0) {
                    candidates[idx >>> 5] |= 1 << (idx & 31);
                  }
                }
              }
            }
            if (primaryIdx !== -1) {
              candidates[primaryIdx >>> 5] |= 1 << (primaryIdx & 31);
            }
          } else {
            for (let cy = minY; cy <= maxY; cy++) {
              const row = cy * width;
              for (let cx = minX; cx <= maxX; cx++) {
                if (opCounters) opCounters.gridCellsScanned++;
                for (let idx = heads[row + cx]; idx !== -1; idx = next[idx]) {
                  candidates[idx >>> 5] |= 1 << (idx & 31);
                }
              }
            }
          }
        }
      }
    } else if (
      fireControlSoA.gridBuilt &&
      (!intelStore || !allowBlindFire) &&
      (shipTeam === 0 || shipTeam === 1)
    ) {
      const enemyTeam = shipTeam ^ 1;
      const queryRadius = weapon.range + fireControlSoA.maxSurfaceBoundByTeam[enemyTeam];
      const pad = Math.max(1, queryRadius) * Number.EPSILON * 8;
      let minX: number;
      let maxX: number;
      let minY: number;
      let maxY: number;
      if (!circular) {
        const bounds = computeSectorBounds(
          muzzleX,
          muzzleY,
          queryRadius,
          ship.heading + minArc,
          span,
        );
        minX = fcGridCell(bounds[0] - pad);
        maxX = fcGridCell(bounds[1] + pad);
        minY = fcGridCell(bounds[2] - pad);
        maxY = fcGridCell(bounds[3] + pad);
      } else {
        minX = fcGridCell(muzzleX - queryRadius - pad);
        maxX = fcGridCell(muzzleX + queryRadius + pad);
        minY = fcGridCell(muzzleY - queryRadius - pad);
        maxY = fcGridCell(muzzleY + queryRadius + pad);
      }
      const width = fireControlSoA.gridWidth;
      if ((maxX - minX + 1) * (maxY - minY + 1) < width * width) {
        useGrid = true;
        const candidates = fireControlSoA.gridCandidates;
        candidates.fill(0, 0, fireControlSoA.gridWordCount);
        const heads = fireControlSoA.gridHeadsByTeam[enemyTeam];
        const next = fireControlSoA.gridNext;
        for (let cy = minY; cy <= maxY; cy++) {
          const row = cy * width;
          for (let cx = minX; cx <= maxX; cx++) {
            if (opCounters) opCounters.gridCellsScanned++;
            for (let idx = heads[row + cx]; idx !== -1; idx = next[idx]) {
              candidates[idx >>> 5] |= 1 << (idx & 31);
            }
          }
        }
      }
    }
    if (!skipShipLoop) {
      for (
        let iter = useShipCache ? 0 : useGrid ? nextFcGridIndex(0) : 0;
        useShipCache ? iter < shipCacheCount : iter < count;
        iter = useShipCache ? iter + 1 : useGrid ? nextFcGridIndex(iter + 1) : iter + 1
      ) {
        if (useShipCache && (shipCacheMasks[iter] & turretQuadMask) === 0) continue;
        if (opCounters) opCounters.candidatesTested++;
        const i = useShipCache ? shipCacheList[iter] : iter;
        const f = flags[i];
        if (!useShipCache && !useGrid && ((f & FC_FLAG_ELIGIBLE) === 0 || teamCode[i] === shipTeam))
          continue;
        const isEnemyStrikeCraft = (f & FC_FLAG_STRIKE_CRAFT) !== 0;
        const isEnemyScout = (f & FC_FLAG_SCOUT) !== 0;
        if (antiCapitalTorpedo && (isEnemyStrikeCraft || isEnemyScout)) continue;
        if (
          shipIsStrikeCraft &&
          !antiCapitalTorpedo &&
          !isEnemyStrikeCraft &&
          !isEnemyScout &&
          (!isStrikeCraftAttack || ships[i].id !== primaryId)
        )
          continue;
        const enemy = ships[i];
        let isGhost = false;
        let tx: number;
        let ty: number;
        let tvx: number;
        let tvy: number;
        if (intelStore) {
          const slot = enemy.shipSlot;
          const intelStatus = slot !== undefined ? intelStore.status[slot] : INTEL_UNSEEN;
          if (intelStatus === INTEL_UNSEEN) continue;
          isGhost = intelStatus === INTEL_GHOST;
          if (isGhost) {
            if (
              !allowBlindFire ||
              currentTick - intelStore.lastSeenTick[slot!] > BLIND_FIRE_GHOST_AGE_TICKS
            ) {
              continue;
            }
            tx = intelStore.lastX[slot!];
            ty = intelStore.lastY[slot!];
            tvx = intelStore.lastVx[slot!];
            tvy = intelStore.lastVy[slot!];
          } else {
            tx = posX[i];
            ty = posY[i];
            tvx = velX[i];
            tvy = velY[i];
          }
        } else {
          tx = posX[i];
          ty = posY[i];
          tvx = velX[i];
          tvy = velY[i];
        }
        const dxMuzzle = tx - muzzleX;
        const dyMuzzle = ty - muzzleY;
        const distSq = dxMuzzle * dxMuzzle + dyMuzzle * dyMuzzle;
        const boundRange = weapon.range + surfaceBound[i];
        if (distSq > boundRange * boundRange) continue;
        let surfRadius = surfaceBound[i];
        if ((f & FC_FLAG_ELLIPSE) !== 0) {
          surfRadius = directionalSurfaceRadius(enemy, dxMuzzle, dyMuzzle);
          const effectiveRange = weapon.range + surfRadius;
          if (distSq > effectiveRange * effectiveRange) continue;
        }
        if (!inMountArcVector(dxMuzzle, dyMuzzle, circular, midCos, midSin, cosHalf, cosHalfSq))
          continue;
        if (guided) {
          if (!missileIndex) missileIndex = indexMissiles(ships, projectiles, ship.team);
          if (!canAllocateGuidedMissile(enemy, weapon, missileIndex, reservedPayloadByTarget))
            continue;
        }
        let role = enemy.id === primaryId ? 2 : 0;
        if (isSpinalOrMissile && (f & FC_FLAG_CAPITAL) !== 0) role += 3;
        if (!antiCapitalTorpedo && isPdOrFighter && isEnemyStrikeCraft) role += 3;
        role += damagedPriority[i];
        if (applySoftLoadPenalty && isEnemyStrikeCraft) {
          const load = softTargetLoads.get(enemy.id) ?? 0;
          if (load > 0) role -= load * softTargetPenalty;
        }
        if (notPointDefense) role += capitalFinishPriority(ship, enemy, ships);
        if (focusId && !isGhost && notPointDefense && enemy.id === focusId)
          role += COMMAND_FOCUS_FIRE_BONUS;
        let priority = isGhost ? -1 : 0;
        if (!isGhost && isEnemyStrikeCraft) {
          if (defense === "flak" && distSq < 122500) priority = 3;
          if (defense === "rotary") {
            if ((f & FC_FLAG_FIGHTER_ATTACK) !== 0) priority = 2;
            else {
              if (!defendedShips) defendedShips = getDefendedFleet(ships, ship);
              const fleet = defendedShips;
              for (let d = 0; d < fleet.length; d++) {
                const defended = fleet[d];
                if (
                  (tx - defended.pos[0]) * (tvx - defended.velocity[0]) +
                    (ty - defended.pos[1]) * (tvy - defended.velocity[1]) <
                  0
                ) {
                  priority = 2;
                  break;
                }
              }
            }
          }
        }
        evaluateAcquireScalar(
          state,
          muzzle,
          muzzleX,
          muzzleY,
          ship.heading,
          circular,
          wrapped,
          midCos,
          midSin,
          cosHalf,
          cosHalfSq,
          guided,
          launchSpread,
          turnRadius,
          mapObstacles,
          weapon,
          lifetime,
          trackingSpeed,
          turret,
          primaryId,
          enemy,
          "ship",
          role,
          priority,
          tx,
          ty,
          tvx,
          tvy,
          surfRadius,
          opCounters,
        );
        if (capCandidates && ++evaluated >= maxCandidates) break;
      }
    }
  } else {
    const enemies = navCtx?.teamEnemies.get(ship.team) ?? ships;
    const resolveDefended = () => (defendedShips ??= getDefendedFleet(ships, ship));
    for (let i = 0; i < enemies.length; i++) {
      if (opCounters) opCounters.candidatesTested++;
      const enemy = enemies[i];
      if (!enemy.isAlive || enemy.isDocked || enemy.isDebris || enemy.team === ship.team) continue;
      if (
        antiCapitalTorpedo &&
        (enemy.hullClass === "strike_craft" || enemy.hullClass === "scout")
      )
        continue;
      if (
        ship.hullClass === "strike_craft" &&
        !antiCapitalTorpedo &&
        enemy.hullClass !== "strike_craft" &&
        enemy.hullClass !== "scout" &&
        (ship.fighterPhase !== "attack" || enemy.id !== primaryId)
      )
        continue;
      let isGhost = false;
      let tx: number;
      let ty: number;
      let tvx: number;
      let tvy: number;
      if (intelStore) {
        const slot = enemy.shipSlot;
        const intelStatus = slot !== undefined ? intelStore.status[slot] : INTEL_UNSEEN;
        if (intelStatus === INTEL_UNSEEN) continue;
        isGhost = intelStatus === INTEL_GHOST;
        if (isGhost) {
          if (
            !allowBlindFire ||
            currentTick - intelStore.lastSeenTick[slot!] > BLIND_FIRE_GHOST_AGE_TICKS
          ) {
            continue;
          }
          tx = intelStore.lastX[slot!];
          ty = intelStore.lastY[slot!];
          tvx = intelStore.lastVx[slot!];
          tvy = intelStore.lastVy[slot!];
        } else {
          tx = enemy.pos[0];
          ty = enemy.pos[1];
          tvx = enemy.velocity[0];
          tvy = enemy.velocity[1];
        }
      } else {
        tx = enemy.pos[0];
        ty = enemy.pos[1];
        tvx = enemy.velocity[0];
        tvy = enemy.velocity[1];
      }
      const dxMuzzle = tx - muzzleX;
      const dyMuzzle = ty - muzzleY;
      const surfRadius = directionalSurfaceRadius(enemy, dxMuzzle, dyMuzzle);
      const effectiveRange = weapon.range + surfRadius;
      if (dxMuzzle * dxMuzzle + dyMuzzle * dyMuzzle > effectiveRange * effectiveRange) continue;
      if (!inMountArcVector(dxMuzzle, dyMuzzle, circular, midCos, midSin, cosHalf, cosHalfSq))
        continue;
      if (guided) {
        if (!missileIndex) missileIndex = indexMissiles(ships, projectiles, ship.team);
        if (!canAllocateGuidedMissile(enemy, weapon, missileIndex, reservedPayloadByTarget))
          continue;
      }
      const scored = scoreShipCandidate(
        ship,
        turret,
        enemy,
        primary,
        ships,
        muzzleX,
        muzzleY,
        defense,
        resolveDefended,
        isGhost ? null : focusId,
      );
      let role = scored.role;
      if (applySoftLoadPenalty && enemy.hullClass === "strike_craft") {
        const load = softTargetLoads.get(enemy.id) ?? 0;
        if (load > 0) role -= load * softTargetPenalty;
      }
      evaluateAcquireScalar(
        state,
        muzzle,
        muzzleX,
        muzzleY,
        ship.heading,
        circular,
        wrapped,
        midCos,
        midSin,
        cosHalf,
        cosHalfSq,
        guided,
        launchSpread,
        turnRadius,
        mapObstacles,
        weapon,
        lifetime,
        trackingSpeed,
        turret,
        primaryId,
        enemy,
        "ship",
        role,
        isGhost ? -1 : scored.priority,
        tx,
        ty,
        tvx,
        tvy,
        surfRadius,
        opCounters,
      );
    }
  }

  const defensiveBeam =
    ship.hullClass === "battleship" && weapon.weaponType === "beam_laser" && !state.hasShip;
  if (weapon.weaponType === "point_defense" || defensiveBeam) {
    if (!missileIndex) missileIndex = indexMissiles(ships, projectiles, ship.team);
    const index = missileIndex;
    const enemyMissiles = index.enemyMissilesByTeam.get(ship.team);
    if (enemyMissiles && enemyMissiles.length > 0) {
      const lazyDefended = index.stablePayloads ? defendedLazyContexts.get(ships) : undefined;
      const grid = getEnemyMissileGrid(index, ship.team, enemyMissiles);
      const shipMissileCount =
        index.stablePayloads && ship.turrets.length >= 4
          ? getShipMissileCandidates(ship, index, enemyMissiles, grid, opCounters)
          : -1;
      if (shipMissileCount >= 0) {
        for (let ci = 0; ci < shipMissileCount; ci++) {
          if (opCounters) opCounters.candidatesTested++;
          const i = shipMissileIndicesScratch[ci];
          const missile = enemyMissiles[i];
          const mx = missile.pos[0];
          const my = missile.pos[1];
          const dxM = mx - muzzleX;
          const dyM = my - muzzleY;
          if (dxM * dxM + dyM * dyM > rangeSq) continue;
          if (!inMountArcVector(dxM, dyM, circular, midCos, midSin, cosHalf, cosHalfSq)) continue;
          if (opCounters) opCounters.missileThreatCalls++;
          const scored = lazyDefended
            ? scoreMissileThreatCached(
                missile,
                i,
                enemyMissiles.length,
                ship,
                defense,
                index,
                lazyDefended,
              )
            : scoreMissileThreat(missile, (defendedShips ??= getDefendedFleet(ships, ship)), defense);
          if (!scored) continue;
          evaluateAcquireScalar(
            state,
            muzzle,
            muzzleX,
            muzzleY,
            ship.heading,
            circular,
            wrapped,
            midCos,
            midSin,
            cosHalf,
            cosHalfSq,
            guided,
            launchSpread,
            turnRadius,
            mapObstacles,
            weapon,
            lifetime,
            trackingSpeed,
            turret,
            primaryId,
            missile,
            "missile",
            scored.role,
            scored.priority,
            mx,
            my,
            missile.velocity[0],
            missile.velocity[1],
            0,
            opCounters,
          );
        }
      } else if (grid) {
        const padding = Math.max(1, weapon.range) * 1e-9;
        const reach = weapon.range + padding;
        const minCx = Math.max(0, Math.floor((muzzleX - reach - grid.originX) * grid.invCell));
        const maxCx = Math.min(
          grid.width - 1,
          Math.floor((muzzleX + reach - grid.originX) * grid.invCell),
        );
        const minCy = Math.max(0, Math.floor((muzzleY - reach - grid.originY) * grid.invCell));
        const maxCy = Math.min(
          grid.height - 1,
          Math.floor((muzzleY + reach - grid.originY) * grid.invCell),
        );
        for (let cy = minCy; cy <= maxCy; cy++) {
          const row = cy * grid.width;
          for (let cx = minCx; cx <= maxCx; cx++) {
            if (opCounters) opCounters.gridCellsScanned++;
            for (let i = grid.heads[row + cx]; i !== -1; i = grid.next[i]) {
              if (opCounters) opCounters.candidatesTested++;
              const missile = enemyMissiles[i];
              if (
                missile.ownerTeam === ship.team ||
                missile.weaponType !== "missile" ||
                missile.hp <= 0 ||
                missile.lifetime <= 0
              )
                continue;
              const mx = missile.pos[0];
              const my = missile.pos[1];
              const dxM = mx - muzzleX;
              const dyM = my - muzzleY;
              if (dxM * dxM + dyM * dyM > rangeSq) continue;
              if (!inMountArcVector(dxM, dyM, circular, midCos, midSin, cosHalf, cosHalfSq))
                continue;
              if (opCounters) opCounters.missileThreatCalls++;
              const scored = lazyDefended
                ? scoreMissileThreatCached(
                    missile,
                    i,
                    enemyMissiles.length,
                    ship,
                    defense,
                    index,
                    lazyDefended,
                  )
                : scoreMissileThreat(
                    missile,
                    (defendedShips ??= getDefendedFleet(ships, ship)),
                    defense,
                  );
              if (!scored) continue;
              evaluateAcquireScalar(
                state,
                muzzle,
                muzzleX,
                muzzleY,
                ship.heading,
                circular,
                wrapped,
                midCos,
                midSin,
                cosHalf,
                cosHalfSq,
                guided,
                launchSpread,
                turnRadius,
                mapObstacles,
                weapon,
                lifetime,
                trackingSpeed,
                turret,
                primaryId,
                missile,
                "missile",
                scored.role,
                scored.priority,
                mx,
                my,
                missile.velocity[0],
                missile.velocity[1],
                0,
                opCounters,
              );
            }
          }
        }
      } else {
        for (let i = 0; i < enemyMissiles.length; i++) {
          if (opCounters) opCounters.candidatesTested++;
          const missile = enemyMissiles[i];
          if (
            missile.ownerTeam === ship.team ||
            missile.weaponType !== "missile" ||
            missile.hp <= 0 ||
            missile.lifetime <= 0
          )
            continue;
          const mx = missile.pos[0];
          const my = missile.pos[1];
          const dxM = mx - muzzleX;
          const dyM = my - muzzleY;
          if (dxM * dxM + dyM * dyM > rangeSq) continue;
          if (!inMountArcVector(dxM, dyM, circular, midCos, midSin, cosHalf, cosHalfSq)) continue;
          if (opCounters) opCounters.missileThreatCalls++;
          const scored = lazyDefended
            ? scoreMissileThreatCached(
                missile,
                i,
                enemyMissiles.length,
                ship,
                defense,
                index,
                lazyDefended,
              )
            : scoreMissileThreat(missile, (defendedShips ??= getDefendedFleet(ships, ship)), defense);
          if (!scored) continue;
          evaluateAcquireScalar(
            state,
            muzzle,
            muzzleX,
            muzzleY,
            ship.heading,
            circular,
            wrapped,
            midCos,
            midSin,
            cosHalf,
            cosHalfSq,
            guided,
            launchSpread,
            turnRadius,
            mapObstacles,
            weapon,
            lifetime,
            trackingSpeed,
            turret,
            primaryId,
            missile,
            "missile",
            scored.role,
            scored.priority,
            mx,
            my,
            missile.velocity[0],
            missile.velocity[1],
            0,
            opCounters,
          );
        }
      }
    }
  }
  let { bestTarget, bestKind, bestAimX, bestAimY, bestScore, bestPriority, currentScore } = state;
  if (!state.hasPrimary) {
    bestTarget = state.finishTarget;
    bestKind = state.finishKind;
    bestAimX = state.finishAimX;
    bestAimY = state.finishAimY;
    bestScore = state.finishScore;
    bestPriority = state.finishPriority;
    currentScore = state.currentFinishScore;
  }
  if (!bestTarget) return null;
  const retainCurrent =
    defense !== "laser" &&
    state.currentTarget !== undefined &&
    bestPriority === state.currentPriority &&
    bestScore <= currentScore + 0.2 * Math.max(Math.abs(currentScore), 1);
  const target = retainCurrent && state.currentTarget ? state.currentTarget : bestTarget;
  const kind = retainCurrent ? state.currentKind : bestKind;
  if (kind === "ship" && target.id !== primaryId) turret.sideTargetId = target.id;
  const finalScore = retainCurrent ? currentScore : bestScore;
  if (out) {
    out.kind = kind;
    out.target = target;
    if (weapon.projectileSpeed > 0) {
      const aimBuf = outAim ?? [0, 0];
      aimBuf[0] = retainCurrent ? state.currentAimX : bestAimX;
      aimBuf[1] = retainCurrent ? state.currentAimY : bestAimY;
      out.aim = aimBuf;
    } else {
      out.aim = target.pos;
    }
    out.score = finalScore;
    return out;
  }
  return {
    kind,
    target,
    aim:
      weapon.projectileSpeed > 0
        ? [
            retainCurrent ? state.currentAimX : bestAimX,
            retainCurrent ? state.currentAimY : bestAimY,
          ]
        : target.pos,
    score: finalScore,
  };
}
