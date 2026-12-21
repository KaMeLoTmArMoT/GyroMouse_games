import type { ProjectileState, ShipState, Vector2, WeaponDefinition } from "../types/combat";
import { ARENA_RADIUS } from "./arenaBoundary";
import { circleContactFraction, type MapObstacle, mapObstacleHitFraction } from "./battleMaps";
import { guidedObstacleAvoidanceAngle, sweptHit } from "./fireControl";
import {
  EW_JAM_RADIUS_SQ,
  isJammedByEnemyEw,
  navigationContext,
} from "./navigationContext";
import { clamp, normalizeAngle, vecAdd, vecScale, vecSub } from "./math2d";
import { activeShieldRadius, shieldEnvelopeRadius } from "./shieldGeometry";
import { isHeavyTorpedo, pointDefenseMode } from "./shipProfiles";
import type { TeamIntel } from "./teamIntel";
import { WasmHotLoops } from "./wasmHotLoops";

const GRID_CELL_SIZE = 256;
const COS_30 = Math.cos(Math.PI / 6);
const SIN_30 = 0.5;
const MISSILE_SEEKER_RANGE = 450;
const MISSILE_SEEKER_RANGE_SQ = MISSILE_SEEKER_RANGE * MISSILE_SEEKER_RANGE;
const MISSILE_SEEKER_HALF_CONE = Math.PI / 4;
const MAX_FLAK_SHIP_TARGETS = 3;

function missileIdHash(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return h;
}

export type FlakBurstCallback = (pos: Vector2, radius: number, ownerTeam: number) => void;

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
  private gridHeads = new Int32Array(0);
  private gridNext = new Int32Array(256);
  private gridCandidates = new Uint32Array(8);
  private gridWordCount = 0;
  private maxShipExtent = 0;

  constructor(context: ProjectileContext) {
    this.context = context;
  }

  private gridCell(coord: number): number {
    return Math.max(
      0,
      Math.min(this.gridWidth - 1, Math.floor((coord + this.gridOrigin) / GRID_CELL_SIZE)),
    );
  }

  private ensureGrid(aliveShips: ShipState[], shipSweeps: Float64Array): void {
    if (this.gridBuilt) return;
    this.gridBuilt = true;
    const shipCount = aliveShips.length;
    const origin = ARENA_RADIUS;
    const width = Math.max(1, Math.ceil((2 * origin) / GRID_CELL_SIZE));
    if (width !== this.gridWidth) {
      this.gridWidth = width;
      this.gridHeads = new Int32Array(width * width);
    }
    this.gridOrigin = origin;
    if (shipCount > this.gridNext.length) {
      const capacity = Math.max(shipCount, this.gridNext.length * 2);
      this.gridNext = new Int32Array(capacity);
      this.gridCandidates = new Uint32Array(Math.ceil(capacity / 32));
    }
    this.gridWordCount = Math.ceil(shipCount / 32);
    this.gridHeads.fill(-1);
    let maxExtent = 0;
    for (let i = 0; i < shipCount; i++) {
      const ship = aliveShips[i];
      const cell = this.gridCell(ship.pos[1]) * width + this.gridCell(ship.pos[0]);
      this.gridNext[i] = this.gridHeads[cell];
      this.gridHeads[cell] = i;
      const offset = i * 5;
      const moveX = Math.abs(shipSweeps[offset + 2]);
      const moveY = Math.abs(shipSweeps[offset + 3]);
      const extent =
        Math.max(shieldEnvelopeRadius(ship), ship.size) + (moveX > moveY ? moveX : moveY);
      if (extent > maxExtent) maxExtent = extent;
    }
    this.maxShipExtent = maxExtent;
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
    const cx = this.gridCell(mx);
    const cy = this.gridCell(my);
    const maxRing = Math.max(cx, width - 1 - cx, cy, width - 1 - cy);

    let closest = maxRangeSq;
    let bestIndex = Infinity;
    let target: ShipState | undefined;

    for (let r = 0; r <= maxRing; r++) {
      if (r > 0 && closest < Infinity) {
        const minRingDist = (r - 1) * GRID_CELL_SIZE;
        if (minRingDist * minRingDist > closest) break;
      }

      const xStart = Math.max(0, cx - r);
      const xEnd = Math.min(width - 1, cx + r);
      const yStart = Math.max(0, cy - r);
      const yEnd = Math.min(width - 1, cy + r);

      for (let y = yStart; y <= yEnd; y++) {
        const onYEdge = y === cy - r || y === cy + r;
        const rowOffset = y * width;
        const cellMinY = y === 0 ? -Infinity : y * GRID_CELL_SIZE - origin;
        const cellMaxY = y === width - 1 ? Infinity : (y + 1) * GRID_CELL_SIZE - origin;

        for (let x = xStart; x <= xEnd; x++) {
          if (r > 0 && !onYEdge && x !== cx - r && x !== cx + r) continue;
          const head = this.gridHeads[rowOffset + x];
          if (head === -1) continue;

          const cellMinX = x === 0 ? -Infinity : x * GRID_CELL_SIZE - origin;
          const cellMaxX = x === width - 1 ? Infinity : (x + 1) * GRID_CELL_SIZE - origin;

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

          for (let idx = head; idx !== -1; idx = this.gridNext[idx]) {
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
                (!mapObstacles?.length || mapObstacleHitFraction(mapObstacles, p.pos, candidate.pos) >= 1) &&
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
  ): void {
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
          const turnRate = (heavy ? 0.8 : 2.5) * (jammed ? 0.7 : 1);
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
          const angleDiff = normalizeAngle((avoidance ?? desiredAngle) - currentAngle);
          // Obstacle escape is independent of the heavy torpedo's target seeker cone.
          if (
            avoidance !== null ||
            (target && distance > 10 && (!heavy || Math.abs(angleDiff) < Math.PI / 3))
          ) {
            const maxTurn = turnRate * step;
            const turn = clamp(angleDiff, -maxTurn, maxTurn);
            const newAngle = currentAngle + turn;
            p.velocity = [Math.cos(newAngle) * curSpeed, Math.sin(newAngle) * curSpeed];
          }
        }
      }

      const start = starts.get(p.id) ?? p.pos;
      const end = vecAdd(start, vecScale(p.velocity, step));
      const flak = p.weapon.flak;
      const fraction = step / dt;
      const victimIndex = hotLoops.findProjectileShipHitWasm(
        shipCount,
        start[0],
        start[1],
        end[0],
        end[1],
        fraction,
        flak?.triggerRadius ?? 0,
        p.ownerTeam,
        shipIndices.get(p.targetId ?? "") ?? -1,
      );
      let first = hotLoops.first;
      let victim: ShipState | null = victimIndex === -1 ? null : aliveShips[victimIndex];
      let intercepted: ProjectileState | null = null;
      let blocked = false;
      if (flak || pointDefenseMode(p.weapon) === "rotary") {
        for (const missile of activeMissiles) {
          if (missile.ownerTeam === p.ownerTeam || missile.hp <= 0 || missile.lifetime <= 0)
            continue;
          const old = starts.get(missile.id) ?? missile.pos;
          const finish = vecAdd(old, vecScale(missile.velocity, Math.min(step, missile.lifetime)));
          const t = sweptHit(vecSub(start, old), vecSub(end, finish), flak?.triggerRadius ?? 5);
          if (t !== null && t < first) {
            first = t;
            victim = null;
            intercepted = missile;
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
      const queryRadius = profile.blastRadius + this.maxShipExtent;
      const minX = this.gridCell(flak.pos[0] - queryRadius);
      const maxX = this.gridCell(flak.pos[0] + queryRadius);
      const minY = this.gridCell(flak.pos[1] - queryRadius);
      const maxY = this.gridCell(flak.pos[1] + queryRadius);
      const candidates = this.gridCandidates;
      const wordCount = this.gridWordCount;
      candidates.fill(0, 0, wordCount);
      const width = this.gridWidth;
      for (let y = minY; y <= maxY; y++) {
        const rowOffset = y * width;
        for (let x = minX; x <= maxX; x++) {
          for (let idx = this.gridHeads[rowOffset + x]; idx !== -1; idx = this.gridNext[idx]) {
            candidates[idx >>> 5] |= 1 << (idx & 31);
          }
        }
      }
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

    for (const other of activeMissiles) {
      if (other.ownerTeam === flak.ownerTeam || other.hp <= 0 || other.lifetime <= 0) continue;
      const old = starts.get(other.id) ?? other.pos;
      const dx = flak.pos[0] - (old[0] + other.velocity[0] * elapsed);
      const dy = flak.pos[1] - (old[1] + other.velocity[1] * elapsed);
      const radius = profile.blastRadius;
      if (dx > radius || dx < -radius || dy > radius || dy < -radius) continue;
      if (Math.sqrt(dx * dx + dy * dy) <= radius) {
        if (!isHeavyTorpedo(other)) {
          // Light missiles retain their stable dispersion cap; armored torpedoes take every hit.
          let dispersion = 2166136261;
          for (let i = 0; i < other.id.length; i++)
            dispersion = Math.imul(dispersion ^ other.id.charCodeAt(i), 16777619);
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

    this.context.onDetonate([...flak.pos], profile.blastRadius, flak.ownerTeam);
    this.context.onFlakAudio(flak);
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
