import type { ProjectileState, ShipState, Vector2, WeaponDefinition } from "../types/combat";
import { ARENA_RADIUS } from "./arenaBoundary";
import { circleContactFraction, type MapObstacle, mapObstacleHitFraction } from "./battleMaps";
import { guidedObstacleAvoidanceAngle, type SimOpCounters, sweptHit } from "./fireControl";
import { clamp, normalizeAngle, vecAdd, vecScale, vecSub } from "./math2d";
import { EW_JAM_RADIUS_SQ, isJammedByEnemyEw, navigationContext } from "./navigationContext";
import {
  activeShieldRadius,
  directionalSurfaceRadius,
  hullEllipseAxes,
  shieldEnvelopeRadius,
} from "./shieldGeometry";
import { isHeavyTorpedo, pointDefenseMode } from "./shipProfiles";
import { SPATIAL_CELL_SIZE } from "./spatialGridConstants";
import type { TeamIntel } from "./teamIntel";
import { WasmHotLoops } from "./wasmHotLoops";

const COS_30 = Math.cos(Math.PI / 6);
const SIN_30 = 0.5;
const MISSILE_SEEKER_RANGE = 1200;
const MISSILE_SEEKER_RANGE_SQ = MISSILE_SEEKER_RANGE * MISSILE_SEEKER_RANGE;
const MISSILE_SEEKER_HALF_CONE = Math.PI / 4;
const MAX_FLAK_SHIP_TARGETS = 3;
const TORPEDO_WEAVE_AMPLITUDE = 35;
const TORPEDO_WEAVE_OMEGA = 3.0;
const TORPEDO_WEAVE_MAX_OFFSET = 0.25;
const TORPEDO_WEAVE_FADE_BASE = 240;
const TORPEDO_WEAVE_FADE_RADIUS_SCALE = 1.5;

function missileIdHash(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return h;
}

function sweptHitScalar(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
): number | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const c = x0 * x0 + y0 * y0 - radius * radius;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy;
  if (a < 1e-10) return null;
  const b = 2 * (x0 * dx + y0 * dy);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}

/** Exact swept-segment hit fraction against an oriented local-space ellipse (unit-circle transform). */
function sweptEllipseHit(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  heading: number,
  rx: number,
  ry: number,
): number | null {
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const lx0 = (x0 * cos + y0 * sin) / rx;
  const ly0 = (-x0 * sin + y0 * cos) / ry;
  const lx1 = (x1 * cos + y1 * sin) / rx;
  const ly1 = (-x1 * sin + y1 * cos) / ry;
  return sweptHitScalar(lx0, ly0, lx1, ly1, 1);
}

export type FlakBurstCallback = (pos: Vector2, radius: number, ownerTeam: number) => void;

export type BallisticKind = "railgun" | "ap" | "he" | "torpedo";

export interface BallisticMeta {
  kind: BallisticKind;
  penBudget?: number;
  thinCost?: number;
  armingThreshold?: number;
  unarmedPierces?: number;
  fuseDelay?: number;
  fuseArmed?: boolean;
  fuseRemaining?: number;
  aoeRadius?: number;
  aoeDamage?: number;
  piercedIds?: Set<string>;
}

const DEFAULT_ARMING_THRESHOLD = 14;
const DEFAULT_RAILGUN_PEN_BUDGET = 1.0;
const DEFAULT_RAILGUN_THIN_COST = 0.35;
const DEFAULT_AP_THIN_COST = 0.175;
const DEFAULT_AP_FUSE_DELAY = 0.12;
const ballisticMetaMap = new WeakMap<ProjectileState, BallisticMeta>();

export function setBallisticMeta(projectile: ProjectileState, meta: BallisticMeta): BallisticMeta {
  const stored: BallisticMeta = { ...meta };
  if ((stored.kind === "railgun" || stored.kind === "ap") && !stored.piercedIds) {
    stored.piercedIds = new Set();
  }
  ballisticMetaMap.set(projectile, stored);
  return stored;
}

export function getBallisticMeta(projectile: ProjectileState): BallisticMeta | undefined {
  return ballisticMetaMap.get(projectile);
}

interface ProjectileContext {
  // Shared damage resolution owns shield havens, layer accounting, telemetry and impact VFX.
  applyShipDamage(
    ship: ShipState,
    damage: number,
    weapon: WeaponDefinition,
    attackerTeam: number,
    attackerId: string,
    mountId: string | undefined,
    origin: Vector2,
  ): void;
  onMissileIntercept(
    projectile: ProjectileState,
    team: number,
    source: string,
    laserSource?: ShipState,
  ): void;
  onDetonate: FlakBurstCallback;
  onFlakAudio(flak: ProjectileState): void;
}

/** Fixed-step ordnance motion and impact resolution, in projectile storage order. */
export class ProjectileEngine {
  projectiles: ProjectileState[] = [];
  private readonly context: ProjectileContext;
  private readonly hotLoops = new WasmHotLoops();
  private readonly activeMissiles: ProjectileState[] = [];
  private readonly activeProjectiles: ProjectileState[] = [];
  private readonly shipIndices = new Map<string, number>();
  private readonly shipById = new Map<string, ShipState>();
  private readonly starts = new Map<string, Vector2>();

  // Spatial grid scratch storage (rebuilt lazily per tick when needed).
  private gridBuilt = false;
  private gridWidth = 0;
  private gridOrigin = 0;
  private gridAllBinaryTeams = true;
  private gridHeads = new Int32Array(0);
  private gridHeadsByTeam: [Int32Array, Int32Array] = [new Int32Array(0), new Int32Array(0)];
  private gridNext = new Int32Array(256);
  private gridNodeShip = new Int32Array(256);
  private gridCandidates = new Uint32Array(8);
  private gridWordCount = 0;
  private hitFirst = Infinity;

  // Missile spatial grid scratch storage (rebuilt lazily per tick when needed).
  private missileGridBuilt = false;
  private missileGridHeads = new Int32Array(0);
  private missileGridNext = new Int32Array(256);
  private missileGridCandidates = new Uint32Array(8);
  private missileGridWordCount = 0;
  private maxMissileExtent = 0;
  private opCounters?: SimOpCounters;

  constructor(context: ProjectileContext) {
    this.context = context;
  }

  private gridCell(coord: number): number {
    return Math.max(
      0,
      Math.min(this.gridWidth - 1, Math.floor((coord + this.gridOrigin) / SPATIAL_CELL_SIZE)),
    );
  }

  private growGridNodes(): void {
    const nextCap = Math.max(256, this.gridNext.length * 2);
    const next = new Int32Array(nextCap);
    next.set(this.gridNext);
    this.gridNext = next;
    const nodeShip = new Int32Array(nextCap);
    nodeShip.set(this.gridNodeShip);
    this.gridNodeShip = nodeShip;
  }

  private ensureGrid(aliveShips: ShipState[], shipSweeps: Float64Array): void {
    if (this.gridBuilt) return;
    this.gridBuilt = true;
    const shipCount = aliveShips.length;
    const origin = ARENA_RADIUS;
    const width = Math.max(1, Math.ceil((2 * origin) / SPATIAL_CELL_SIZE));
    const cellCount = width * width;
    if (width !== this.gridWidth) {
      this.gridWidth = width;
      this.gridHeads = new Int32Array(cellCount);
      this.gridHeadsByTeam = [new Int32Array(cellCount), new Int32Array(cellCount)];
    } else if (this.gridHeadsByTeam[0].length !== cellCount) {
      this.gridHeadsByTeam = [new Int32Array(cellCount), new Int32Array(cellCount)];
    }
    this.gridOrigin = origin;
    this.gridWordCount = Math.ceil(shipCount / 32);
    if (this.gridWordCount > this.gridCandidates.length) {
      this.gridCandidates = new Uint32Array(Math.max(this.gridWordCount, this.gridCandidates.length * 2));
    }
    if (shipCount > this.gridNext.length) {
      const capacity = Math.max(shipCount, this.gridNext.length * 2);
      this.gridNext = new Int32Array(capacity);
      this.gridNodeShip = new Int32Array(capacity);
    }

    let allBinaryTeams = true;
    for (let i = 0; i < shipCount; i++) {
      const team = aliveShips[i].team;
      if (team !== 0 && team !== 1) {
        allBinaryTeams = false;
        break;
      }
    }
    this.gridAllBinaryTeams = allBinaryTeams;
    if (allBinaryTeams) {
      this.gridHeadsByTeam[0].fill(-1);
      this.gridHeadsByTeam[1].fill(-1);
    } else {
      this.gridHeads.fill(-1);
    }

    let nodeCount = 0;
    for (let i = 0; i < shipCount; i++) {
      const ship = aliveShips[i];
      const offset = i * 5;
      const ox = shipSweeps[offset];
      const oy = shipSweeps[offset + 1];
      const ex = ox + shipSweeps[offset + 2];
      const ey = oy + shipSweeps[offset + 3];
      const radius = Math.max(shieldEnvelopeRadius(ship), ship.size);
      const minX = this.gridCell((ox < ex ? ox : ex) - radius);
      const maxX = this.gridCell((ox > ex ? ox : ex) + radius);
      const minY = this.gridCell((oy < ey ? oy : ey) - radius);
      const maxY = this.gridCell((oy > ey ? oy : ey) + radius);
      const heads = allBinaryTeams ? this.gridHeadsByTeam[ship.team] : this.gridHeads;
      for (let y = minY; y <= maxY; y++) {
        const rowOffset = y * width;
        for (let x = minX; x <= maxX; x++) {
          if (nodeCount >= this.gridNext.length) this.growGridNodes();
          const cell = rowOffset + x;
          this.gridNodeShip[nodeCount] = i;
          this.gridNext[nodeCount] = heads[cell];
          heads[cell] = nodeCount;
          nodeCount++;
        }
      }
    }
  }

  private queryShipCandidates(
    minWorldX: number,
    maxWorldX: number,
    minWorldY: number,
    maxWorldY: number,
    ownerTeam: number,
  ): void {
    const minX = this.gridCell(minWorldX);
    const maxX = this.gridCell(maxWorldX);
    const minY = this.gridCell(minWorldY);
    const maxY = this.gridCell(maxWorldY);
    const candidates = this.gridCandidates;
    candidates.fill(0, 0, this.gridWordCount);
    const width = this.gridWidth;
    const heads =
      this.gridAllBinaryTeams && (ownerTeam === 0 || ownerTeam === 1)
        ? this.gridHeadsByTeam[ownerTeam ^ 1]
        : this.gridHeads;
    const next = this.gridNext;
    const nodeShip = this.gridNodeShip;
    const opCounters = this.opCounters;
    for (let y = minY; y <= maxY; y++) {
      const rowOffset = y * width;
      for (let x = minX; x <= maxX; x++) {
        if (opCounters) opCounters.gridCellsScanned++;
        for (let node = heads[rowOffset + x]; node !== -1; node = next[node]) {
          const idx = nodeShip[node];
          candidates[idx >>> 5] |= 1 << (idx & 31);
        }
      }
    }
  }

  private ensureMissileGrid(activeMissiles: ProjectileState[], dt: number): void {
    if (this.missileGridBuilt) return;
    this.missileGridBuilt = true;
    const missileCount = activeMissiles.length;
    const origin = ARENA_RADIUS;
    const width = Math.max(1, Math.ceil((2 * origin) / SPATIAL_CELL_SIZE));
    if (width !== this.gridWidth) {
      this.gridWidth = width;
      this.gridHeads = new Int32Array(width * width);
      this.missileGridHeads = new Int32Array(width * width);
    } else if (this.missileGridHeads.length !== width * width) {
      this.missileGridHeads = new Int32Array(width * width);
    }
    this.gridOrigin = origin;
    if (missileCount > this.missileGridNext.length) {
      const capacity = Math.max(missileCount, this.missileGridNext.length * 2);
      this.missileGridNext = new Int32Array(capacity);
      this.missileGridCandidates = new Uint32Array(Math.ceil(capacity / 32));
    }
    this.missileGridWordCount = Math.ceil(missileCount / 32);
    this.missileGridHeads.fill(-1);
    let maxExtent = 0;
    const starts = this.starts;
    for (let i = 0; i < missileCount; i++) {
      const m = activeMissiles[i];
      const old = starts.get(m.id) ?? m.pos;
      const cell = this.gridCell(old[1]) * width + this.gridCell(old[0]);
      this.missileGridNext[i] = this.missileGridHeads[cell];
      this.missileGridHeads[cell] = i;
      const curSpeed = Math.hypot(m.velocity[0], m.velocity[1]);
      const maxSpeed = m.weapon?.missileMaxSpeed
        ? Math.max(curSpeed, m.weapon.missileMaxSpeed)
        : curSpeed + (m.weapon?.missileAccel ?? 0) * dt;
      const extent = maxSpeed * Math.min(dt, m.lifetime) + (m.weapon?.hitRadius ?? 0);
      if (extent > maxExtent) maxExtent = extent;
    }
    this.maxMissileExtent = maxExtent;
  }

  private queryMissileCandidates(
    minWorldX: number,
    maxWorldX: number,
    minWorldY: number,
    maxWorldY: number,
  ): void {
    const minX = this.gridCell(minWorldX);
    const maxX = this.gridCell(maxWorldX);
    const minY = this.gridCell(minWorldY);
    const maxY = this.gridCell(maxWorldY);
    const candidates = this.missileGridCandidates;
    candidates.fill(0, 0, this.missileGridWordCount);
    const width = this.gridWidth;
    const heads = this.missileGridHeads;
    const next = this.missileGridNext;
    const opCounters = this.opCounters;
    for (let y = minY; y <= maxY; y++) {
      const rowOffset = y * width;
      for (let x = minX; x <= maxX; x++) {
        if (opCounters) opCounters.gridCellsScanned++;
        for (let idx = heads[rowOffset + x]; idx !== -1; idx = next[idx]) {
          candidates[idx >>> 5] |= 1 << (idx & 31);
        }
      }
    }
  }

  private reacquireMissileTarget(
    p: ProjectileState,
    currentAngle: number,
    aliveShips: ShipState[],
    shipSweeps: Float64Array,
    maxRangeSq = Infinity,
    mapObstacles?: readonly MapObstacle[],
  ): ShipState | undefined {
    const shipCount = aliveShips.length;
    if (shipCount === 0) return undefined;
    this.ensureGrid(aliveShips, shipSweeps);

    const mx = p.pos[0];
    const my = p.pos[1];
    const dirX = Math.cos(currentAngle);
    const dirY = Math.sin(currentAngle);
    // Inward normals for the +/-30 deg seeker cone boundaries.
    const n1x = dirX * SIN_30 + dirY * COS_30;
    const n1y = dirY * SIN_30 - dirX * COS_30;
    const n2x = dirX * SIN_30 - dirY * COS_30;
    const n2y = dirY * SIN_30 + dirX * COS_30;

    const width = this.gridWidth;
    const origin = this.gridOrigin;
    const heads =
      this.gridAllBinaryTeams && (p.ownerTeam === 0 || p.ownerTeam === 1)
        ? this.gridHeadsByTeam[p.ownerTeam ^ 1]
        : this.gridHeads;
    const nodeShip = this.gridNodeShip;
    const cx = this.gridCell(mx);
    const cy = this.gridCell(my);
    const maxRing = Math.max(cx, width - 1 - cx, cy, width - 1 - cy);

    let closest = maxRangeSq;
    let bestIndex = Infinity;
    let target: ShipState | undefined;

    for (let r = 0; r <= maxRing; r++) {
      if (r > 0 && closest < Infinity) {
        const minRingDist = (r - 1) * SPATIAL_CELL_SIZE;
        if (minRingDist * minRingDist > closest) break;
      }

      const xStart = Math.max(0, cx - r);
      const xEnd = Math.min(width - 1, cx + r);
      const yStart = Math.max(0, cy - r);
      const yEnd = Math.min(width - 1, cy + r);

      for (let y = yStart; y <= yEnd; y++) {
        const onYEdge = y === cy - r || y === cy + r;
        const rowOffset = y * width;
        const cellMinY = y === 0 ? -Infinity : y * SPATIAL_CELL_SIZE - origin;
        const cellMaxY = y === width - 1 ? Infinity : (y + 1) * SPATIAL_CELL_SIZE - origin;

        for (let x = xStart; x <= xEnd; x++) {
          if (r > 0 && !onYEdge && x !== cx - r && x !== cx + r) continue;
          if (this.opCounters) this.opCounters.gridCellsScanned++;
          const head = heads[rowOffset + x];
          if (head === -1) continue;

          const cellMinX = x === 0 ? -Infinity : x * SPATIAL_CELL_SIZE - origin;
          const cellMaxX = x === width - 1 ? Infinity : (x + 1) * SPATIAL_CELL_SIZE - origin;

          // Distance prune against current best target.
          if (closest < Infinity) {
            const dx = mx < cellMinX ? cellMinX - mx : mx > cellMaxX ? mx - cellMaxX : 0;
            const dy = my < cellMinY ? cellMinY - my : my > cellMaxY ? my - cellMaxY : 0;
            if (dx * dx + dy * dy > closest) continue;
          }

          // Cone prune: if the cell AABB lies strictly outside either 30-deg half-plane, skip it.
          const maxN1 =
            ((n1x >= 0 ? cellMaxX : cellMinX) - mx) * n1x +
            ((n1y >= 0 ? cellMaxY : cellMinY) - my) * n1y;
          if (maxN1 < -1e-6) continue;
          const maxN2 =
            ((n2x >= 0 ? cellMaxX : cellMinX) - mx) * n2x +
            ((n2y >= 0 ? cellMaxY : cellMinY) - my) * n2y;
          if (maxN2 < -1e-6) continue;

          for (let node = head; node !== -1; node = this.gridNext[node]) {
            const idx = nodeShip[node];
            const candidate = aliveShips[idx];
            if (!candidate.isAlive || candidate.isDebris || candidate.team === p.ownerTeam)
              continue;
            const dx = candidate.pos[0] - mx;
            const dy = candidate.pos[1] - my;
            const distance = dx * dx + dy * dy;
            if (distance > closest) continue;
            const angle = normalizeAngle(Math.atan2(dy, dx) - currentAngle);
            if (Math.abs(angle) <= Math.PI / 6) {
              if (
                (!mapObstacles?.length ||
                  mapObstacleHitFraction(mapObstacles, p.pos, candidate.pos) >= 1) &&
                (distance < closest || idx < bestIndex)
              ) {
                target = candidate;
                closest = distance;
                bestIndex = idx;
              }
            }
          }
        }
      }
    }

    return target;
  }

  updateProjectiles(
    dt: number,
    aliveShips: ShipState[],
    previousPositions: ReadonlyMap<string, Vector2>,
    mapObstacles?: readonly MapObstacle[],
    teamIntel?: TeamIntel,
    tick?: number,
    opCounters?: SimOpCounters,
  ): void {
    this.opCounters = opCounters;
    const shipCount = aliveShips.length;
    const navCtx = navigationContext(aliveShips);
    let fallbackEw: ShipState[] | undefined;
    if (!navCtx) {
      for (let i = 0; i < shipCount; i++) {
        const s = aliveShips[i];
        if (s.hullClass === "ew_frigate" && s.isAlive && !s.isDocked && !s.isDebris) {
          if (!fallbackEw) fallbackEw = [];
          fallbackEw.push(s);
        }
      }
    }
    const hotLoops = this.hotLoops;
    hotLoops.ensureCapacity(shipCount);
    const shipSweeps = hotLoops.shipSweeps;
    const shipById = this.shipById;
    shipById.clear();
    const shipIndices = this.shipIndices;
    shipIndices.clear();
    this.gridBuilt = false;
    this.missileGridBuilt = false;
    for (let i = 0; i < shipCount; i++) {
      const ship = aliveShips[i];
      shipById.set(ship.id, ship);
      shipIndices.set(ship.id, i);
      const old = previousPositions.get(ship.id) ?? ship.pos;
      const offset = i * 5;
      shipSweeps[offset] = old[0];
      shipSweeps[offset + 1] = old[1];
      shipSweeps[offset + 2] = ship.pos[0] - old[0];
      shipSweeps[offset + 3] = ship.pos[1] - old[1];
      hotLoops.shipFlags[i * 2] = ship.team;
      hotLoops.updateShip(i, activeShieldRadius(ship), ship.isAlive);
    }
    const active = this.activeProjectiles;
    active.length = 0;
    const activeMissiles = this.activeMissiles;
    activeMissiles.length = 0;
    const starts = this.starts;
    starts.clear();
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      starts.set(p.id, p.pos);
      if (p.weaponType === "missile" && p.hp > 0 && p.lifetime > 0) activeMissiles.push(p);
    }
    for (const p of this.projectiles) {
      if (p.hp <= 0 || p.lifetime <= 0) continue;
      const step = Math.min(dt, p.lifetime);

      // Lost locks acquire the closest hostile within a forward 60-degree seeker arc.
      if (p.weaponType === "missile" && p.targetId) {
        const currentAngle = Math.atan2(p.velocity[1], p.velocity[0]);
        let target = shipById.get(p.targetId);
        if (target && (!target.isAlive || target.isDebris || target.team === p.ownerTeam))
          target = undefined;
        if (target && teamIntel && !teamIntel.isSpotted(p.ownerTeam, target)) {
          if ((((tick ?? 0) + missileIdHash(p.id)) & 3) === 0) {
            const dx = target.pos[0] - p.pos[0];
            const dy = target.pos[1] - p.pos[1];
            const distSq = dx * dx + dy * dy;
            const inCone =
              distSq <= MISSILE_SEEKER_RANGE_SQ &&
              Math.abs(normalizeAngle(Math.atan2(dy, dx) - currentAngle)) <=
                MISSILE_SEEKER_HALF_CONE;
            const hasLos =
              inCone &&
              (!mapObstacles?.length ||
                mapObstacleHitFraction(mapObstacles, p.pos, target.pos) >= 1);
            if (!hasLos) {
              target = undefined;
              p.targetId = null;
            }
          }
        }
        let jammed = false;
        if (navCtx) {
          jammed = isJammedByEnemyEw(p.pos[0], p.pos[1], p.ownerTeam, navCtx);
        } else if (fallbackEw) {
          for (let e = 0; e < fallbackEw.length; e++) {
            const j = fallbackEw[e];
            if (j.team === p.ownerTeam) continue;
            const jdx = p.pos[0] - j.pos[0];
            const jdy = p.pos[1] - j.pos[1];
            if (jdx * jdx + jdy * jdy <= EW_JAM_RADIUS_SQ) {
              jammed = true;
              break;
            }
          }
        }
        if (!target && !jammed) {
          target = this.reacquireMissileTarget(
            p,
            currentAngle,
            aliveShips,
            shipSweeps,
            teamIntel ? MISSILE_SEEKER_RANGE_SQ : Infinity,
            teamIntel ? mapObstacles : undefined,
          );
          if (target) p.targetId = target.id;
        }
        const curSpeed = Math.hypot(p.velocity[0], p.velocity[1]);
        if (curSpeed > 1) {
          const toTarget = target ? vecSub(target.pos, p.pos) : null;
          const distance = toTarget ? Math.hypot(toTarget[0], toTarget[1]) : curSpeed * p.lifetime;
          const desiredAngle =
            toTarget && distance > 10 ? Math.atan2(toTarget[1], toTarget[0]) : currentAngle;
          const heavy = isHeavyTorpedo(p);
          const turnRate = (p.weapon?.missileTurnRate ?? (heavy ? 0.8 : 2.5)) * (jammed ? 0.7 : 1);
          const avoidance = mapObstacles
            ? guidedObstacleAvoidanceAngle(
                p.pos,
                currentAngle,
                desiredAngle,
                curSpeed / turnRate,
                distance,
                mapObstacles,
              )
            : null;
          const targetAngleDiff = normalizeAngle((avoidance ?? desiredAngle) - currentAngle);
          // Obstacle escape is independent of the heavy torpedo's target seeker cone.
          if (
            avoidance !== null ||
            (target && distance > 10 && (!heavy || Math.abs(targetAngleDiff) < Math.PI / 3))
          ) {
            let steerAngle = avoidance ?? desiredAngle;
            if (avoidance === null && (heavy || p.weapon?.ballisticKind === "torpedo")) {
              const age = Math.max(0, (p.weapon?.fuelDuration ?? 5) - p.lifetime);
              const phase = ((missileIdHash(p.id) >>> 0) % 6283) / 1000;
              let fadeScale = 1;
              if (target && toTarget) {
                const surfaceRadius = directionalSurfaceRadius(
                  target,
                  -toTarget[0],
                  -toTarget[1],
                );
                const fadeDist = Math.max(
                  0,
                  TORPEDO_WEAVE_FADE_BASE - surfaceRadius * TORPEDO_WEAVE_FADE_RADIUS_SCALE,
                );
                if (fadeDist > 0) {
                  const distToSurface = Math.max(0, distance - surfaceRadius);
                  if (distToSurface < fadeDist) {
                    fadeScale = clamp(distToSurface / fadeDist, 0, 1);
                  }
                }
              }
              const maxBias = clamp(
                (TORPEDO_WEAVE_AMPLITUDE * TORPEDO_WEAVE_OMEGA) / Math.max(1, curSpeed),
                0,
                TORPEDO_WEAVE_MAX_OFFSET,
              );
              steerAngle += Math.cos(TORPEDO_WEAVE_OMEGA * age + phase) * maxBias * fadeScale;
            }
            const angleDiff = normalizeAngle(steerAngle - currentAngle);
            const maxTurn = turnRate * step;
            const turn = clamp(angleDiff, -maxTurn, maxTurn);
            const newAngle = currentAngle + turn;
            p.velocity = [Math.cos(newAngle) * curSpeed, Math.sin(newAngle) * curSpeed];
          }
        }
      }
      if (p.weaponType === "missile") {
        const accel = p.weapon?.missileAccel;
        if (accel && accel > 0) {
          const curSpeed = Math.hypot(p.velocity[0], p.velocity[1]);
          if (curSpeed > 0) {
            const maxSpeed = p.weapon?.missileMaxSpeed ?? curSpeed;
            const nextSpeed = Math.min(maxSpeed, curSpeed + accel * step);
            if (nextSpeed !== curSpeed) {
              const scale = nextSpeed / curSpeed;
              p.velocity = [p.velocity[0] * scale, p.velocity[1] * scale];
            }
          }
        }
      }

      const start = starts.get(p.id) ?? p.pos;
      const end = vecAdd(start, vecScale(p.velocity, step));
      const meta = ballisticMetaMap.get(p);

      // Armed fuse countdown (AP after 2nd thin target or thick target, or delayed HE/torpedo).
      if (meta?.fuseArmed) {
        const remaining = (meta.fuseRemaining ?? 0) - step;
        const fuseT = step > 0 ? clamp((meta.fuseRemaining ?? 0) / step, 0, 1) : 0;
        p.lifetime = Math.max(0, p.lifetime - dt);
        if (remaining <= 1e-9) {
          p.pos = vecAdd(start, vecScale(vecSub(end, start), fuseT));
          this.detonateBlast(p, meta, aliveShips, shipSweeps);
          p.hp = 0;
          p.lifetime = 0;
        } else {
          meta.fuseRemaining = remaining;
          p.pos = end;
          if (p.lifetime > 1e-9) active.push(p);
        }
        continue;
      }

      // Railgun / AP piercing path (strictly 2D, skips already-pierced ship IDs).
      if (meta && (meta.kind === "railgun" || meta.kind === "ap")) {
        const fraction = step / dt;
        let obstacleT = Infinity;
        if (mapObstacles) {
          for (const obstacle of mapObstacles) {
            const t = circleContactFraction(
              start[0] - obstacle.previousPos[0],
              start[1] - obstacle.previousPos[1],
              end[0] - start[0] - (obstacle.pos[0] - obstacle.previousPos[0]) * fraction,
              end[1] - start[1] - (obstacle.pos[1] - obstacle.previousPos[1]) * fraction,
              obstacle.radius,
            );
            if (t < obstacleT && Number.isFinite(t)) obstacleT = t;
          }
        }
        const hits = this.collectPiercingHits(
          start,
          end,
          fraction,
          p.ownerTeam,
          meta,
          aliveShips,
          shipSweeps,
        );
        const armingThreshold = meta.armingThreshold ?? DEFAULT_ARMING_THRESHOLD;
        const thinCost =
          meta.thinCost ??
          (meta.kind === "railgun" ? DEFAULT_RAILGUN_THIN_COST : DEFAULT_AP_THIN_COST);
        let penBudget = meta.penBudget ?? DEFAULT_RAILGUN_PEN_BUDGET;
        let terminated = false;
        let armedThisTick = false;

        if (!meta.piercedIds) meta.piercedIds = new Set();

        for (let h = 0; h < hits.length; h++) {
          const hit = hits[h];
          if (hit.t > obstacleT) break;
          const ship = aliveShips[hit.index];
          meta.piercedIds.add(ship.id);
          const hitPos = vecAdd(start, vecScale(vecSub(end, start), Math.min(hit.t, 1)));
          const parentId = ship.havenParentId;
          this.context.applyShipDamage(
            ship,
            p.damage,
            p.weapon,
            p.ownerTeam,
            p.ownerId,
            p.ownerMountId,
            hitPos,
          );
          this.refreshDamagedShip(hit.index, aliveShips, parentId);

          const isThin = ship.size <= armingThreshold;
          if (meta.kind === "railgun") {
            if (isThin) {
              penBudget = Math.max(0, penBudget - thinCost);
              if (penBudget <= 1e-9) {
                penBudget = 0;
                p.pos = hitPos;
                terminated = true;
                break;
              }
            } else {
              // Thick target consumes remaining penetration budget and stops projectile.
              penBudget = 0;
              p.pos = hitPos;
              terminated = true;
              break;
            }
          } else {
            // AP projectile: unarmedPierces ignores 1st thin target, arms on 2nd or any thick target.
            if (isThin) {
              const pierces = (meta.unarmedPierces ?? 0) + 1;
              meta.unarmedPierces = pierces;
              penBudget = Math.max(0, penBudget - thinCost);
              if (pierces >= 2) {
                const fuseDelay = meta.fuseDelay ?? DEFAULT_AP_FUSE_DELAY;
                const postHitStep = step * (1 - Math.min(hit.t, 1));
                meta.fuseArmed = true;
                if (fuseDelay <= postHitStep + 1e-9) {
                  const detT = Math.min(1, hit.t + (step > 0 ? fuseDelay / step : 0));
                  p.pos = vecAdd(start, vecScale(vecSub(end, start), detT));
                  this.detonateBlast(p, meta, aliveShips, shipSweeps);
                  terminated = true;
                } else {
                  meta.fuseRemaining = fuseDelay - postHitStep;
                  armedThisTick = true;
                }
                break;
              }
              if (penBudget <= 1e-9) {
                penBudget = 0;
                p.pos = hitPos;
                terminated = true;
                break;
              }
            } else {
              // Thick target arms AP fuse immediately.
              const fuseDelay = meta.fuseDelay ?? DEFAULT_AP_FUSE_DELAY;
              const postHitStep = step * (1 - Math.min(hit.t, 1));
              meta.fuseArmed = true;
              if (fuseDelay <= postHitStep + 1e-9) {
                const detT = Math.min(1, hit.t + (step > 0 ? fuseDelay / step : 0));
                p.pos = vecAdd(start, vecScale(vecSub(end, start), detT));
                this.detonateBlast(p, meta, aliveShips, shipSweeps);
                terminated = true;
              } else {
                meta.fuseRemaining = fuseDelay - postHitStep;
                armedThisTick = true;
              }
              break;
            }
          }
        }

        meta.penBudget = penBudget;
        p.lifetime = Math.max(0, p.lifetime - dt);
        if (terminated) {
          p.hp = 0;
          p.lifetime = 0;
        } else if (!armedThisTick && Number.isFinite(obstacleT) && obstacleT <= 1) {
          p.pos = vecAdd(start, vecScale(vecSub(end, start), obstacleT));
          p.hp = 0;
          p.lifetime = 0;
        } else {
          p.pos = end;
          if (p.lifetime > 1e-9) active.push(p);
        }
        continue;
      }

      const flak = p.weapon.flak;
      const fraction = step / dt;
      const victimIndex = this.findProjectileShipHit(
        aliveShips,
        shipSweeps,
        start[0],
        start[1],
        end[0],
        end[1],
        fraction,
        flak?.triggerRadius ?? 0,
        p.ownerTeam,
        shipIndices.get(p.targetId ?? "") ?? -1,
      );
      let first = this.hitFirst;
      let victim: ShipState | null = victimIndex === -1 ? null : aliveShips[victimIndex];
      let intercepted: ProjectileState | null = null;
      let blocked = false;
      if ((flak || pointDefenseMode(p.weapon) === "rotary") && activeMissiles.length > 0) {
        this.ensureMissileGrid(activeMissiles, dt);
        const pad = (flak?.triggerRadius ?? 5) + this.maxMissileExtent;
        this.queryMissileCandidates(
          Math.min(start[0], end[0]) - pad,
          Math.max(start[0], end[0]) + pad,
          Math.min(start[1], end[1]) - pad,
          Math.max(start[1], end[1]) + pad,
        );
        const candidates = this.missileGridCandidates;
        const wordCount = this.missileGridWordCount;
        for (let word = 0; word < wordCount; word++) {
          let bits = candidates[word];
          const base = word << 5;
          while (bits !== 0) {
            const lsb = bits & -bits;
            const i = base + (31 - Math.clz32(lsb));
            bits ^= lsb;
            const missile = activeMissiles[i];
            if (missile.ownerTeam === p.ownerTeam || missile.hp <= 0 || missile.lifetime <= 0)
              continue;
            if (opCounters) opCounters.projectileHitTests++;
            const old = starts.get(missile.id) ?? missile.pos;
            const finish = vecAdd(
              old,
              vecScale(missile.velocity, Math.min(step, missile.lifetime)),
            );
            const hitRadius = (flak?.triggerRadius ?? 5) + (missile.weapon?.hitRadius ?? 0);
            const t = sweptHit(vecSub(start, old), vecSub(end, finish), hitRadius);
            if (t !== null && t < first) {
              first = t;
              victim = null;
              intercepted = missile;
            }
          }
        }
      }
      // Motion is clipped to remaining fuel; no missile can steer or survive beyond it.
      if (mapObstacles) {
        for (const obstacle of mapObstacles) {
          const fraction = step / dt;
          const t = circleContactFraction(
            start[0] - obstacle.previousPos[0],
            start[1] - obstacle.previousPos[1],
            end[0] - start[0] - (obstacle.pos[0] - obstacle.previousPos[0]) * fraction,
            end[1] - start[1] - (obstacle.pos[1] - obstacle.previousPos[1]) * fraction,
            obstacle.radius,
          );
          if (t <= first && Number.isFinite(t)) {
            first = t;
            victim = null;
            intercepted = null;
            blocked = true;
          }
        }
      }
      p.lifetime = Math.max(0, p.lifetime - dt);
      p.pos = vecAdd(start, vecScale(vecSub(end, start), Math.min(first, 1)));
      if (blocked) {
        p.hp = 0;
        p.lifetime = 0;
      } else if (flak && (Number.isFinite(first) || p.lifetime <= 1e-9)) {
        const elapsed = step * Math.min(first, 1);
        this.detonateFlak(p, aliveShips, activeMissiles, shipSweeps, starts, elapsed, dt);
      } else if (intercepted) {
        this.damageProjectile(intercepted, 15, p.ownerTeam, "rotary PD");
        p.hp = 0;
      } else if (victim) {
        if (meta && (meta.kind === "he" || meta.kind === "torpedo")) {
          const fuseDelay = meta.fuseDelay ?? 0;
          if (fuseDelay > 1e-9) {
            meta.fuseArmed = true;
            meta.fuseRemaining = fuseDelay;
            if (p.lifetime > 1e-9) active.push(p);
          } else {
            this.detonateBlast(p, meta, aliveShips, shipSweeps);
            p.hp = 0;
            p.lifetime = 0;
          }
        } else {
          const parentId = victim.havenParentId;
          this.context.applyShipDamage(
            victim,
            p.damage,
            p.weapon,
            p.ownerTeam,
            p.ownerId,
            p.ownerMountId,
            p.pos,
          );
          this.refreshDamagedShip(victimIndex, aliveShips, parentId);
          p.hp = 0;
        }
      } else if (p.lifetime > 1e-9) {
        active.push(p);
      }
    }
    const out = this.projectiles;
    out.length = 0;
    for (let i = 0; i < active.length; i++) {
      const p = active[i];
      if (p.hp > 0) out.push(p);
    }
    this.opCounters = undefined;
  }

  private refreshDamagedShip(
    index: number,
    ships: ShipState[],
    parentId: string | null | undefined,
  ): void {
    const ship = ships[index];
    if (!ship.isAlive) {
      // Destruction refreshes tender amplification, potentially changing other envelopes.
      for (let i = 0; i < ships.length; i++)
        this.hotLoops.updateShip(i, activeShieldRadius(ships[i]), ships[i].isAlive);
      return;
    }
    this.hotLoops.updateShip(index, activeShieldRadius(ship), ship.isAlive);
    // Haven protection can absorb damage on the parent instead of the struck guest.
    const parentIndex = parentId ? this.shipIndices.get(parentId) : undefined;
    if (parentIndex !== undefined) {
      const parent = ships[parentIndex];
      this.hotLoops.updateShip(parentIndex, activeShieldRadius(parent), parent.isAlive);
    }
  }

  private detonateFlak(
    flak: ProjectileState,
    aliveShips: ShipState[],
    activeMissiles: ProjectileState[],
    shipSweeps: Float64Array,
    starts: ReadonlyMap<string, Vector2>,
    elapsed: number,
    dt: number,
  ): void {
    const profile = flak.weapon.flak;
    if (!profile) return;
    const ratio = elapsed / dt;
    if (aliveShips.length > 0) {
      this.ensureGrid(aliveShips, shipSweeps);
      const queryRadius = profile.blastRadius;
      this.queryShipCandidates(
        flak.pos[0] - queryRadius,
        flak.pos[0] + queryRadius,
        flak.pos[1] - queryRadius,
        flak.pos[1] + queryRadius,
        flak.ownerTeam,
      );
      const candidates = this.gridCandidates;
      const wordCount = this.gridWordCount;
      const hits: { index: number; ship: ShipState; distSq: number; falloff: number }[] = [];
      for (let word = 0; word < wordCount; word++) {
        let bits = candidates[word];
        const base = word << 5;
        while (bits !== 0) {
          const lsb = bits & -bits;
          const i = base + (31 - Math.clz32(lsb));
          bits ^= lsb;
          const ship = aliveShips[i];
          if (!ship.isAlive || ship.team === flak.ownerTeam) continue;
          const offset = i * 5;
          const dx = flak.pos[0] - (shipSweeps[offset] + shipSweeps[offset + 2] * ratio);
          const dy = flak.pos[1] - (shipSweeps[offset + 1] + shipSweeps[offset + 3] * ratio);
          const shield = activeShieldRadius(ship);
          const bound = Math.max(shield, ship.size) + profile.blastRadius;
          if (dx > bound || dx < -bound || dy > bound || dy < -bound) continue;
          const distSq = dx * dx + dy * dy;
          const dist = Math.sqrt(distSq);
          const surface = dist >= shield ? dist - shield : Math.max(0, dist - ship.size);
          const falloff = clamp(
            (profile.blastRadius - surface) / (profile.blastRadius - profile.triggerRadius),
            0,
            1,
          );
          if (falloff <= 0) continue;
          hits.push({ index: i, ship, distSq, falloff });
        }
      }
      if (hits.length > MAX_FLAK_SHIP_TARGETS) {
        hits.sort((a, b) => a.distSq - b.distSq || a.index - b.index);
        hits.length = MAX_FLAK_SHIP_TARGETS;
        hits.sort((a, b) => a.index - b.index);
      }
      for (let h = 0; h < hits.length; h++) {
        const { index, ship, falloff } = hits[h];
        const weapon =
          ship.hullClass === "strike_craft"
            ? { ...flak.weapon, shieldMultiplier: 1, armorMultiplier: 1, hullMultiplier: 1 }
            : flak.weapon;
        const parentId = ship.havenParentId;
        this.context.applyShipDamage(
          ship,
          flak.damage * falloff,
          weapon,
          flak.ownerTeam,
          flak.ownerId,
          flak.ownerMountId,
          flak.pos,
        );
        this.refreshDamagedShip(index, aliveShips, parentId);
      }
    }

    if (activeMissiles.length > 0) {
      this.ensureMissileGrid(activeMissiles, dt);
      const queryRadius = profile.blastRadius + this.maxMissileExtent;
      this.queryMissileCandidates(
        flak.pos[0] - queryRadius,
        flak.pos[0] + queryRadius,
        flak.pos[1] - queryRadius,
        flak.pos[1] + queryRadius,
      );
      const candidates = this.missileGridCandidates;
      const wordCount = this.missileGridWordCount;
      for (let word = 0; word < wordCount; word++) {
        let bits = candidates[word];
        const base = word << 5;
        while (bits !== 0) {
          const lsb = bits & -bits;
          const i = base + (31 - Math.clz32(lsb));
          bits ^= lsb;
          const other = activeMissiles[i];
          if (other.ownerTeam === flak.ownerTeam || other.hp <= 0 || other.lifetime <= 0) continue;
          const old = starts.get(other.id) ?? other.pos;
          const dx = flak.pos[0] - (old[0] + other.velocity[0] * elapsed);
          const dy = flak.pos[1] - (old[1] + other.velocity[1] * elapsed);
          const radius = profile.blastRadius + (other.weapon?.hitRadius ?? 0);
          if (dx > radius || dx < -radius || dy > radius || dy < -radius) continue;
          if (Math.sqrt(dx * dx + dy * dy) <= radius) {
            if (!isHeavyTorpedo(other)) {
              // Light missiles retain their stable dispersion cap; armored torpedoes take every hit.
              let dispersion = 2166136261;
              for (let c = 0; c < other.id.length; c++)
                dispersion = Math.imul(dispersion ^ other.id.charCodeAt(c), 16777619);
              dispersion ^= dispersion >>> 16;
              dispersion = Math.imul(dispersion, 0x85ebca6b);
              dispersion ^= dispersion >>> 13;
              dispersion = Math.imul(dispersion, 0xc2b2ae35);
              dispersion ^= dispersion >>> 16;
              if ((dispersion >>> 0) / 0x100000000 >= 0.9) continue;
            }
            this.damageProjectile(other, profile.missileDamage, flak.ownerTeam, "flak burst");
          }
        }
      }
    }

    this.context.onDetonate([...flak.pos], profile.blastRadius, flak.ownerTeam);
    this.context.onFlakAudio(flak);
  }

  private findProjectileShipHit(
    aliveShips: ShipState[],
    shipSweeps: Float64Array,
    sx: number,
    sy: number,
    ex: number,
    ey: number,
    fraction: number,
    trigger: number,
    team: number,
    target: number,
  ): number {
    const shipCount = aliveShips.length;
    if (shipCount === 0) {
      this.hitFirst = Infinity;
      return -1;
    }
    let victim = -1;
    let first = Infinity;
    let bestDistance = Infinity;
    const opCounters = this.opCounters;

    if (shipCount <= 32) {
      for (let i = 0; i < shipCount; i++) {
        const ship = aliveShips[i];
        if (!ship.isAlive || ship.team === team) continue;
        if (opCounters) opCounters.projectileHitTests++;
        const offset = i * 5;
        const ox = shipSweeps[offset];
        const oy = shipSweeps[offset + 1];
        const x0 = sx - ox;
        const y0 = sy - oy;
        const x1 = ex - (ox + shipSweeps[offset + 2] * fraction);
        const y1 = ey - (oy + shipSweeps[offset + 3] * fraction);
        const radius = shipSweeps[offset + 4] + trigger;
        if (
          (x0 > radius && x1 > radius) ||
          (x0 < -radius && x1 < -radius) ||
          (y0 > radius && y1 > radius) ||
          (y0 < -radius && y1 < -radius)
        ) {
          continue;
        }
        const axes = ship.shieldCurrent <= 0 ? hullEllipseAxes(ship) : null;
        const t = axes
          ? sweptEllipseHit(x0, y0, x1, y1, ship.heading, axes[0] + trigger, axes[1] + trigger)
          : sweptHitScalar(x0, y0, x1, y1, radius);
        if (t === null) continue;
        const distance = Math.sqrt(x0 * x0 + y0 * y0);
        if (
          t < first ||
          (t === first && (i === target || (victim !== -1 && distance < bestDistance)))
        ) {
          first = t;
          victim = i;
          bestDistance = distance;
        }
      }
      this.hitFirst = first;
      return victim;
    }

    this.ensureGrid(aliveShips, shipSweeps);
    this.queryShipCandidates(
      (sx < ex ? sx : ex) - trigger,
      (sx > ex ? sx : ex) + trigger,
      (sy < ey ? sy : ey) - trigger,
      (sy > ey ? sy : ey) + trigger,
      team,
    );
    const candidates = this.gridCandidates;
    const wordCount = this.gridWordCount;

    for (let word = 0; word < wordCount; word++) {
      let bits = candidates[word];
      const base = word << 5;
      while (bits !== 0) {
        const lsb = bits & -bits;
        const i = base + (31 - Math.clz32(lsb));
        bits ^= lsb;
        const ship = aliveShips[i];
        if (!ship.isAlive || ship.team === team) continue;
        if (opCounters) opCounters.projectileHitTests++;
        const offset = i * 5;
        const ox = shipSweeps[offset];
        const oy = shipSweeps[offset + 1];
        const x0 = sx - ox;
        const y0 = sy - oy;
        const x1 = ex - (ox + shipSweeps[offset + 2] * fraction);
        const y1 = ey - (oy + shipSweeps[offset + 3] * fraction);
        const radius = shipSweeps[offset + 4] + trigger;
        if (
          (x0 > radius && x1 > radius) ||
          (x0 < -radius && x1 < -radius) ||
          (y0 > radius && y1 > radius) ||
          (y0 < -radius && y1 < -radius)
        ) {
          continue;
        }
        const axes = ship.shieldCurrent <= 0 ? hullEllipseAxes(ship) : null;
        const t = axes
          ? sweptEllipseHit(x0, y0, x1, y1, ship.heading, axes[0] + trigger, axes[1] + trigger)
          : sweptHitScalar(x0, y0, x1, y1, radius);
        if (t === null) continue;
        const distance = Math.sqrt(x0 * x0 + y0 * y0);
        if (
          t < first ||
          (t === first && (i === target || (victim !== -1 && distance < bestDistance)))
        ) {
          first = t;
          victim = i;
          bestDistance = distance;
        }
      }
    }
    this.hitFirst = first;
    return victim;
  }

  private collectPiercingHits(
    start: Vector2,
    end: Vector2,
    fraction: number,
    ownerTeam: number,
    meta: BallisticMeta,
    aliveShips: ShipState[],
    shipSweeps: Float64Array,
  ): Array<{ index: number; t: number }> {
    const hits: Array<{ index: number; t: number }> = [];
    if (aliveShips.length === 0) return hits;
    this.ensureGrid(aliveShips, shipSweeps);
    this.queryShipCandidates(
      Math.min(start[0], end[0]),
      Math.max(start[0], end[0]),
      Math.min(start[1], end[1]),
      Math.max(start[1], end[1]),
      ownerTeam,
    );
    const candidates = this.gridCandidates;
    const wordCount = this.gridWordCount;
    const opCounters = this.opCounters;
    const piercedIds = meta.piercedIds;
    const sx = start[0];
    const sy = start[1];
    const ex = end[0];
    const ey = end[1];
    for (let word = 0; word < wordCount; word++) {
      let bits = candidates[word];
      const base = word << 5;
      while (bits !== 0) {
        const lsb = bits & -bits;
        const i = base + (31 - Math.clz32(lsb));
        bits ^= lsb;
        const ship = aliveShips[i];
        if (!ship.isAlive || ship.isDebris || ship.team === ownerTeam) continue;
        if (piercedIds?.has(ship.id)) continue;
        if (opCounters) opCounters.projectileHitTests++;
        const offset = i * 5;
        const ox = shipSweeps[offset];
        const oy = shipSweeps[offset + 1];
        const x0 = sx - ox;
        const y0 = sy - oy;
        const x1 = ex - (ox + shipSweeps[offset + 2] * fraction);
        const y1 = ey - (oy + shipSweeps[offset + 3] * fraction);
        const radius = shipSweeps[offset + 4];
        if (
          (x0 > radius && x1 > radius) ||
          (x0 < -radius && x1 < -radius) ||
          (y0 > radius && y1 > radius) ||
          (y0 < -radius && y1 < -radius)
        ) {
          continue;
        }
        const axes = ship.shieldCurrent <= 0 ? hullEllipseAxes(ship) : null;
        const t = axes
          ? sweptEllipseHit(x0, y0, x1, y1, ship.heading, axes[0], axes[1])
          : sweptHitScalar(x0, y0, x1, y1, radius);
        if (t !== null) hits.push({ index: i, t });
      }
    }
    if (hits.length > 1) hits.sort((a, b) => a.t - b.t || a.index - b.index);
    return hits;
  }

  private detonateBlast(
    p: ProjectileState,
    meta: BallisticMeta,
    aliveShips: ShipState[],
    shipSweeps: Float64Array,
  ): void {
    const radius = meta.aoeRadius ?? 0;
    const damage = meta.aoeDamage ?? p.damage;
    this.applyAoeExplosion(
      p.pos,
      radius,
      damage,
      p.weapon,
      p.ownerTeam,
      p.ownerId,
      p.ownerMountId,
      aliveShips,
      shipSweeps,
    );
    this.context.onDetonate([...p.pos], radius, p.ownerTeam);
  }

  /** Shared 2D linear-falloff AoE blast used by HE, torpedo, and armed AP rounds. */
  applyAoeExplosion(
    center: Vector2,
    radius: number,
    damage: number,
    weapon: WeaponDefinition,
    ownerTeam: number,
    ownerId: string,
    ownerMountId: string | undefined,
    aliveShips: ShipState[],
    shipSweeps?: Float64Array,
  ): void {
    if (radius <= 0 || damage <= 0 || aliveShips.length === 0) return;
    const cx = center[0];
    const cy = center[1];
    if (shipSweeps) {
      this.ensureGrid(aliveShips, shipSweeps);
      this.queryShipCandidates(cx - radius, cx + radius, cy - radius, cy + radius, ownerTeam);
      const candidates = this.gridCandidates;
      const wordCount = this.gridWordCount;
      for (let word = 0; word < wordCount; word++) {
        let bits = candidates[word];
        const base = word << 5;
        while (bits !== 0) {
          const lsb = bits & -bits;
          const i = base + (31 - Math.clz32(lsb));
          bits ^= lsb;
          const ship = aliveShips[i];
          if (!ship.isAlive || ship.isDebris || ship.team === ownerTeam) continue;
          const dx = cx - ship.pos[0];
          const dy = cy - ship.pos[1];
          const surfaceRadius = directionalSurfaceRadius(ship, dx, dy);
          const bound = surfaceRadius + radius;
          if (dx > bound || dx < -bound || dy > bound || dy < -bound) continue;
          const surfaceDist = Math.max(0, Math.hypot(dx, dy) - surfaceRadius);
          if (surfaceDist >= radius) continue;
          const falloff = clamp(1 - surfaceDist / radius, 0, 1);
          if (falloff <= 0) continue;
          const parentId = ship.havenParentId;
          this.context.applyShipDamage(
            ship,
            damage * falloff,
            weapon,
            ownerTeam,
            ownerId,
            ownerMountId,
            center,
          );
          this.refreshDamagedShip(i, aliveShips, parentId);
        }
      }
      return;
    }
    for (let i = 0; i < aliveShips.length; i++) {
      const ship = aliveShips[i];
      if (!ship.isAlive || ship.isDebris || ship.team === ownerTeam) continue;
      const dx = cx - ship.pos[0];
      const dy = cy - ship.pos[1];
      const surfaceRadius = directionalSurfaceRadius(ship, dx, dy);
      const bound = surfaceRadius + radius;
      if (dx > bound || dx < -bound || dy > bound || dy < -bound) continue;
      const surfaceDist = Math.max(0, Math.hypot(dx, dy) - surfaceRadius);
      if (surfaceDist >= radius) continue;
      const falloff = clamp(1 - surfaceDist / radius, 0, 1);
      if (falloff <= 0) continue;
      this.context.applyShipDamage(
        ship,
        damage * falloff,
        weapon,
        ownerTeam,
        ownerId,
        ownerMountId,
        center,
      );
    }
  }

  damageProjectile(
    projectile: ProjectileState,
    damage: number,
    team: number,
    source: string,
    laserSource?: ShipState,
  ): void {
    if (projectile.hp <= 0 || projectile.lifetime <= 0) return;
    projectile.hp = Math.max(0, projectile.hp - damage);
    if (projectile.hp > 0) return;
    projectile.lifetime = 0;
    this.context.onMissileIntercept(projectile, team, source, laserSource);
  }
}
