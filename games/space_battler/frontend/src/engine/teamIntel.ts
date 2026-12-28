import type { HullClass, IntelView, ProjectileState, ShipState, Vector2, WeaponDefinition } from "../types/combat";
import { type MapObstacle, mapObstacleHitFraction } from "./battleMaps";
import { isInAlliedEwAura, isJammedByEnemyEw, type NavigationContext } from "./navigationContext";
import { isCapitalShip } from "./shieldGeometry";
import { MAX_WORKER_SHIPS } from "./simulationWorkerProtocol";

export const INTEL_UNSEEN = 0 as const;
export const INTEL_GHOST = 1 as const;
export const INTEL_SPOTTED = 2 as const;
export type IntelStatus = typeof INTEL_UNSEEN | typeof INTEL_GHOST | typeof INTEL_SPOTTED;

const UNGUIDED_PROJECTILE_REVEAL_RADIUS_SQ = 1800 * 1800;

export function shipIntelStatus(
  ship: Pick<ShipState, "team" | "intelBlueStatus" | "intelRedStatus">,
  intelView: IntelView,
  fogOfWarEnabled: boolean,
): IntelStatus {
  if (!fogOfWarEnabled || intelView === "god") return INTEL_SPOTTED;
  if (intelView === "blue") {
    if (ship.team === 0) return INTEL_SPOTTED;
    if (ship.team === 1) return (ship.intelBlueStatus ?? INTEL_SPOTTED) as IntelStatus;
    return INTEL_SPOTTED;
  }
  if (ship.team === 1) return INTEL_SPOTTED;
  if (ship.team === 0) return (ship.intelRedStatus ?? INTEL_SPOTTED) as IntelStatus;
  return INTEL_SPOTTED;
}

export function isProjectileVisibleInIntel(
  proj: Pick<ProjectileState, "ownerTeam" | "targetId" | "pos">,
  ships: readonly ShipState[],
  intelView: IntelView,
  fogOfWarEnabled: boolean,
): boolean {
  if (!fogOfWarEnabled || intelView === "god") return true;
  const viewerTeam = intelView === "blue" ? 0 : 1;
  if (proj.ownerTeam === viewerTeam) return true;
  if (proj.targetId) {
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (s.id === proj.targetId) {
        return shipIntelStatus(s, intelView, fogOfWarEnabled) !== INTEL_UNSEEN;
      }
    }
  }
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s.isAlive || s.isDocked || s.team !== viewerTeam) continue;
    const dx = s.pos[0] - proj.pos[0];
    const dy = s.pos[1] - proj.pos[1];
    if (dx * dx + dy * dy <= UNGUIDED_PROJECTILE_REVEAL_RADIUS_SQ) return true;
  }
  return false;
}

/** Ticks a spotted contact remains `spotted` after its last detection before decaying to `ghost`. */
export const SPOT_HOLD_TICKS = 24;
/** Staggered sensor sweep cadence: 6 Hz at 60 Hz simulation step. */
export const SWEEP_INTERVAL_TICKS = 10;
/** Ghost persistence duration in ticks (~4s small hulls, ~12s capitals at 60 Hz). */
export const SMALL_GHOST_TICKS = 240;
export const CAPITAL_GHOST_TICKS = 720;
/** Gunfire / incoming-hit ghost ping durations in ticks. */
export const STRIKE_CRAFT_PING_TICKS = 90;
export const ESCORT_PING_TICKS = 150;
export const HEAVY_PING_TICKS = 240;
const SECTOR_COUNT = 16;
const CLUSTER_CACHE_INTERVAL = 20;

export interface SensorProfile {
  radarRadius: number;
  opticsRadius: number;
  opticsCosHalfAngle: number;
  signature: number;
}

const COS_45_DEG = Math.SQRT1_2;

export const SENSOR_PROFILES: Record<HullClass, SensorProfile> = {
  scout: {
    radarRadius: 3000,
    opticsRadius: 1800,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 0.65,
  },
  strike_craft: {
    radarRadius: 1600,
    opticsRadius: 2400,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 0.65,
  },
  corvette: {
    radarRadius: 2200,
    opticsRadius: 3100,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 1.0,
  },
  missile_frigate: {
    radarRadius: 2300,
    opticsRadius: 3300,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 1.2,
  },
  ew_frigate: {
    radarRadius: 2400,
    opticsRadius: 1400,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 1.0,
  },
  tender: {
    radarRadius: 2200,
    opticsRadius: 3100,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 1.3,
  },
  cruiser: {
    radarRadius: 2500,
    opticsRadius: 3600,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 1.7,
  },
  carrier: {
    radarRadius: 3200,
    opticsRadius: 4500,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 2.2,
  },
  battleship: {
    radarRadius: 2800,
    opticsRadius: 4200,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 2.4,
  },
  dreadnought: {
    radarRadius: 2800,
    opticsRadius: 4000,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 2.6,
  },
};

export interface TeamIntelStore {
  readonly status: Uint8Array;
  readonly lastX: Float64Array;
  readonly lastY: Float64Array;
  readonly lastVx: Float64Array;
  readonly lastVy: Float64Array;
  readonly lastHeading: Float64Array;
  readonly lastSeenTick: Int32Array;
  readonly ghostExpireTick: Int32Array;
}

function createTeamStore(): TeamIntelStore {
  return {
    status: new Uint8Array(MAX_WORKER_SHIPS),
    lastX: new Float64Array(MAX_WORKER_SHIPS),
    lastY: new Float64Array(MAX_WORKER_SHIPS),
    lastVx: new Float64Array(MAX_WORKER_SHIPS),
    lastVy: new Float64Array(MAX_WORKER_SHIPS),
    lastHeading: new Float64Array(MAX_WORKER_SHIPS),
    lastSeenTick: new Int32Array(MAX_WORKER_SHIPS),
    ghostExpireTick: new Int32Array(MAX_WORKER_SHIPS),
  };
}

function clearTeamStore(store: TeamIntelStore): void {
  store.status.fill(0);
  store.lastX.fill(0);
  store.lastY.fill(0);
  store.lastVx.fill(0);
  store.lastVy.fill(0);
  store.lastHeading.fill(0);
  store.lastSeenTick.fill(0);
  store.ghostExpireTick.fill(0);
}

function ghostDurationTicks(ship: ShipState): number {
  return isCapitalShip(ship) ? CAPITAL_GHOST_TICKS : SMALL_GHOST_TICKS;
}

function pingDurationTicks(ship: ShipState, weapon?: WeaponDefinition): number {
  if (ship.hullClass === "strike_craft") return STRIKE_CRAFT_PING_TICKS;
  if (
    isCapitalShip(ship) ||
    (weapon &&
      (weapon.damage >= 100 ||
        weapon.range >= 900 ||
        weapon.weaponType === "beam_laser" ||
        weapon.weaponType === "missile"))
  ) {
    return HEAVY_PING_TICKS;
  }
  return ESCORT_PING_TICKS;
}

function markSpotted(store: TeamIntelStore, slot: number, enemy: ShipState, tick: number): void {
  store.status[slot] = INTEL_SPOTTED;
  store.lastX[slot] = enemy.pos[0];
  store.lastY[slot] = enemy.pos[1];
  store.lastVx[slot] = enemy.velocity[0];
  store.lastVy[slot] = enemy.velocity[1];
  store.lastHeading[slot] = enemy.heading;
  store.lastSeenTick[slot] = tick;
}

const EW_GHOST_OFFSET = 120;

function canDetect(
  observer: ShipState,
  hx: number,
  hy: number,
  profile: SensorProfile,
  enemy: ShipState,
  mapObstacles: readonly MapObstacle[],
  navContext?: NavigationContext,
): boolean {
  const sig = SENSOR_PROFILES[enemy.hullClass].signature;
  const dx = enemy.pos[0] - observer.pos[0];
  const dy = enemy.pos[1] - observer.pos[1];
  const distSq = dx * dx + dy * dy;

  const radarMultiplier = isJammedByEnemyEw(
    observer.pos[0],
    observer.pos[1],
    observer.team,
    navContext,
  )
    ? 0.55
    : 1;
  const radarR = profile.radarRadius * radarMultiplier * sig;
  if (distSq > radarR * radarR) {
    const opticsR = profile.opticsRadius * sig;
    if (distSq > opticsR * opticsR) return false;
    if (distSq > 0) {
      const dot = dx * hx + dy * hy;
      const cosSq = profile.opticsCosHalfAngle * profile.opticsCosHalfAngle;
      if (dot <= 0 || dot * dot < distSq * cosSq) return false;
    }
  }

  if (mapObstacles.length > 0) {
    return mapObstacleHitFraction(mapObstacles, observer.pos, enemy.pos) >= 1;
  }
  return true;
}

/**
 * Per-team sensor & fog-of-war state backed by zero-alloc flat typed arrays.
 * `teams[0]` holds Blue's knowledge of Red ships; `teams[1]` holds Red's knowledge of Blue ships.
 */
export class TeamIntel {
  readonly teams: readonly [TeamIntelStore, TeamIntelStore] = [
    createTeamStore(),
    createTeamStore(),
  ];
  private readonly knownEnemyCounts = new Int32Array(2);
  private readonly sectorWeight = new Float64Array(SECTOR_COUNT);
  private readonly sectorSumX = new Float64Array(SECTOR_COUNT);
  private readonly sectorSumY = new Float64Array(SECTOR_COUNT);
  private readonly clusterBucket = new Int32Array([-1, -1]);
  private readonly clusterSector = new Int32Array([-1, -1]);
  private readonly clusterValid = new Uint8Array(2);
  private readonly clusterX = new Float64Array(2);
  private readonly clusterY = new Float64Array(2);
  private lastNavContext?: NavigationContext;

  setNavContext(navContext?: NavigationContext): void {
    this.lastNavContext = navContext;
  }

  clear(): void {
    clearTeamStore(this.teams[0]);
    clearTeamStore(this.teams[1]);
    this.knownEnemyCounts.fill(0);
    this.clusterBucket.fill(-1);
    this.clusterSector.fill(-1);
    this.clusterValid.fill(0);
    this.lastNavContext = undefined;
  }

  update(
    tick: number,
    dt: number,
    aliveShips: ShipState[],
    navContext: NavigationContext,
    mapObstacles: readonly MapObstacle[],
  ): void {
    this.lastNavContext = navContext;
    this.knownEnemyCounts[0] = 0;
    this.knownEnemyCounts[1] = 0;
    // Pass 1: O(N) TTL decay and ghost dead-reckoning over alive ships.
    for (let i = 0; i < aliveShips.length; i++) {
      const ship = aliveShips[i];
      const slot = ship.shipSlot;
      if (slot === undefined || slot < 0 || slot >= MAX_WORKER_SHIPS) continue;
      if (ship.team !== 0 && ship.team !== 1) continue;
      const observerTeam = ship.team === 0 ? 1 : 0;
      const store = this.teams[observerTeam];
      const st = store.status[slot];
      if (st === INTEL_SPOTTED) {
        if (tick - store.lastSeenTick[slot] > SPOT_HOLD_TICKS) {
          store.status[slot] = INTEL_GHOST;
          store.ghostExpireTick[slot] = tick + ghostDurationTicks(ship);
        }
        this.knownEnemyCounts[observerTeam]++;
      } else if (st === INTEL_GHOST) {
        if (tick >= store.ghostExpireTick[slot]) {
          store.status[slot] = INTEL_UNSEEN;
        } else {
          store.lastX[slot] += store.lastVx[slot] * dt;
          store.lastY[slot] += store.lastVy[slot] * dt;
          this.knownEnemyCounts[observerTeam]++;
        }
      }
    }

    // Pass 2: Staggered 6 Hz sensor sweep using 1.0x sensor radius + separate capital pass.
    const grid = navContext.separationGrid;
    const capitals = navContext.aliveCapitals;

    for (let i = 0; i < aliveShips.length; i++) {
      const ship = aliveShips[i];
      const slot = ship.shipSlot;
      if (slot === undefined || slot < 0 || slot >= MAX_WORKER_SHIPS) continue;
      if (ship.team !== 0 && ship.team !== 1) continue;
      if (tick !== 0 && (tick + slot) % SWEEP_INTERVAL_TICKS !== 0) continue;

      const observerTeam = ship.team;
      const store = this.teams[observerTeam];
      const profile = SENSOR_PROFILES[ship.hullClass];
      const sensorMaxRadius = Math.max(profile.radarRadius, profile.opticsRadius);
      const hx = Math.cos(ship.heading);
      const hy = Math.sin(ship.heading);

      grid.query(ship, sensorMaxRadius);
      for (
        let index = grid.nextIndex(0);
        index < aliveShips.length;
        index = grid.nextIndex(index + 1)
      ) {
        const enemy = aliveShips[index];
        if (enemy.team === observerTeam || (enemy.team !== 0 && enemy.team !== 1)) continue;
        if (!enemy.isAlive || enemy.isDocked || enemy.isDebris) continue;
        const enemySlot = enemy.shipSlot;
        if (enemySlot === undefined || enemySlot < 0 || enemySlot >= MAX_WORKER_SHIPS) continue;
        if (store.status[enemySlot] === INTEL_SPOTTED && tick - store.lastSeenTick[enemySlot] <= 2) {
          continue;
        }
        if (canDetect(ship, hx, hy, profile, enemy, mapObstacles, navContext)) {
          if (store.status[enemySlot] === INTEL_UNSEEN) this.knownEnemyCounts[observerTeam]++;
          markSpotted(store, enemySlot, enemy, tick);
        }
      }

      // Capitals have signature > 1.0 and can be detected beyond 1.0x base sensorMaxRadius.
      for (let c = 0; c < capitals.length; c++) {
        const capital = capitals[c];
        if (capital.team === observerTeam || (capital.team !== 0 && capital.team !== 1)) continue;
        if (!capital.isAlive || capital.isDocked || capital.isDebris) continue;
        const capSlot = capital.shipSlot;
        if (capSlot === undefined || capSlot < 0 || capSlot >= MAX_WORKER_SHIPS) continue;
        if (store.status[capSlot] === INTEL_SPOTTED && tick - store.lastSeenTick[capSlot] <= 2) {
          continue;
        }
        if (canDetect(ship, hx, hy, profile, capital, mapObstacles, navContext)) {
          if (store.status[capSlot] === INTEL_UNSEEN) this.knownEnemyCounts[observerTeam]++;
          markSpotted(store, capSlot, capital, tick);
        }
      }
    }
  }

  getStatus(team: number, slot: number): IntelStatus {
    if ((team !== 0 && team !== 1) || slot < 0 || slot >= MAX_WORKER_SHIPS) {
      return INTEL_UNSEEN;
    }
    return this.teams[team].status[slot] as IntelStatus;
  }

  isKnown(team: number, enemy: ShipState): boolean {
    const slot = enemy.shipSlot;
    if (slot === undefined) return false;
    return this.getStatus(team, slot) !== INTEL_UNSEEN;
  }

  isSpotted(team: number, enemy: ShipState): boolean {
    const slot = enemy.shipSlot;
    if (slot === undefined) return false;
    return this.getStatus(team, slot) === INTEL_SPOTTED;
  }

  getGhostPos(team: number, slot: number, out: Vector2): boolean {
    if ((team !== 0 && team !== 1) || slot < 0 || slot >= MAX_WORKER_SHIPS) return false;
    const store = this.teams[team];
    if (store.status[slot] === INTEL_UNSEEN) return false;
    out[0] = store.lastX[slot];
    out[1] = store.lastY[slot];
    return true;
  }

  getKnownEnemyCount(team: number): number {
    if (team !== 0 && team !== 1) return 0;
    return this.knownEnemyCounts[team];
  }

  getCoarseClusterPos(
    team: number,
    tick: number,
    aliveShips: readonly ShipState[],
    out: Vector2,
  ): boolean {
    if (team !== 0 && team !== 1) return false;
    const bucket = Math.floor(tick / CLUSTER_CACHE_INTERVAL);
    if (this.clusterBucket[team] !== bucket) {
      this.sectorWeight.fill(0);
      this.sectorSumX.fill(0);
      this.sectorSumY.fill(0);
      for (let i = 0; i < aliveShips.length; i++) {
        const enemy = aliveShips[i];
        if (
          !enemy.isAlive ||
          enemy.isDocked ||
          enemy.isDebris ||
          enemy.team === team ||
          (enemy.team !== 0 && enemy.team !== 1)
        ) {
          continue;
        }
        const angle = Math.atan2(enemy.pos[1], enemy.pos[0]);
        const sector =
          Math.floor(((angle + Math.PI) / (Math.PI * 2)) * SECTOR_COUNT) & (SECTOR_COUNT - 1);
        const w = isCapitalShip(enemy) ? 4 : 1;
        this.sectorWeight[sector] += w;
        this.sectorSumX[sector] += enemy.pos[0] * w;
        this.sectorSumY[sector] += enemy.pos[1] * w;
      }
      let bestSector = -1;
      let bestWeight = 0;
      for (let s = 0; s < SECTOR_COUNT; s++) {
        const w = this.sectorWeight[s];
        if (w > bestWeight) {
          bestWeight = w;
          bestSector = s;
        }
      }
      const prevSector = this.clusterValid[team] ? this.clusterSector[team] : -1;
      const prevWeight = prevSector >= 0 ? this.sectorWeight[prevSector] : 0;
      if (prevSector >= 0 && prevWeight > 0 && bestWeight <= prevWeight * 1.25) {
        this.clusterSector[team] = prevSector;
        this.clusterX[team] = this.sectorSumX[prevSector] / prevWeight;
        this.clusterY[team] = this.sectorSumY[prevSector] / prevWeight;
        this.clusterValid[team] = 1;
      } else if (bestSector >= 0) {
        // Mark sectors connected to bestSector through contiguous non-zero sectors so wide
        // frontlines aggregate cleanly while disconnected rival clusters stay distinct.
        let connectedMask = 1 << bestSector;
        for (let step = 1; step < SECTOR_COUNT; step++) {
          const s = (bestSector + step) & (SECTOR_COUNT - 1);
          if (this.sectorWeight[s] <= 0) break;
          connectedMask |= 1 << s;
        }
        for (let step = 1; step < SECTOR_COUNT; step++) {
          const s = (bestSector - step + SECTOR_COUNT) & (SECTOR_COUNT - 1);
          if ((connectedMask & (1 << s)) !== 0 || this.sectorWeight[s] <= 0) break;
          connectedMask |= 1 << s;
        }
        const minWeight = bestWeight * 0.35;
        let aggCount = 0;
        let aggWeight = 0;
        let aggSumX = 0;
        let aggSumY = 0;
        for (let s = 0; s < SECTOR_COUNT; s++) {
          const w = this.sectorWeight[s];
          if (w < minWeight) continue;
          const diff = Math.abs(s - bestSector);
          const circDist = Math.min(diff, SECTOR_COUNT - diff);
          if (circDist <= 3 || (connectedMask & (1 << s)) !== 0 || w === bestWeight) {
            aggCount++;
            aggWeight += w;
            aggSumX += this.sectorSumX[s];
            aggSumY += this.sectorSumY[s];
          }
        }
        this.clusterSector[team] = aggCount === 1 ? bestSector : -1;
        this.clusterX[team] = aggSumX / aggWeight;
        this.clusterY[team] = aggSumY / aggWeight;
        this.clusterValid[team] = 1;
      } else {
        this.clusterSector[team] = -1;
        this.clusterValid[team] = 0;
      }
      this.clusterBucket[team] = bucket;
    }
    if (!this.clusterValid[team]) return false;
    out[0] = this.clusterX[team];
    out[1] = this.clusterY[team];
    return true;
  }

  private setGhostPing(
    observerTeam: 0 | 1,
    slot: number,
    ship: ShipState,
    tick: number,
    duration: number,
  ): void {
    const store = this.teams[observerTeam];
    const prevStatus = store.status[slot];
    if (prevStatus === INTEL_SPOTTED) return;
    if (prevStatus === INTEL_UNSEEN) this.knownEnemyCounts[observerTeam]++;
    store.status[slot] = INTEL_GHOST;
    let ghostX = ship.pos[0];
    let ghostY = ship.pos[1];
    if (isInAlliedEwAura(ship, this.lastNavContext)) {
      let h = ((slot + 1) * 2654435761) ^ (tick * 2246822519);
      h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
      const ghostOffset = Math.max(EW_GHOST_OFFSET, ship.size * 0.6);
      ghostX += (((h & 0xffff) / 0xffff) * 2 - 1) * ghostOffset;
      ghostY += ((((h >>> 16) & 0xffff) / 0xffff) * 2 - 1) * ghostOffset;
    }
    store.lastX[slot] = ghostX;
    store.lastY[slot] = ghostY;
    store.lastVx[slot] = ship.velocity[0];
    store.lastVy[slot] = ship.velocity[1];
    store.lastHeading[slot] = ship.heading;
    store.lastSeenTick[slot] = tick;
    const expire = tick + duration;
    if (prevStatus !== INTEL_GHOST || expire > store.ghostExpireTick[slot]) {
      store.ghostExpireTick[slot] = expire;
    }
  }

  onShipDestroyed(ship: ShipState): void {
    const slot = ship.shipSlot;
    if (slot === undefined || slot < 0 || slot >= MAX_WORKER_SHIPS) return;
    if (this.teams[0].status[slot] !== INTEL_UNSEEN && this.knownEnemyCounts[0] > 0) {
      this.knownEnemyCounts[0]--;
    }
    if (this.teams[1].status[slot] !== INTEL_UNSEEN && this.knownEnemyCounts[1] > 0) {
      this.knownEnemyCounts[1]--;
    }
    this.teams[0].status[slot] = INTEL_UNSEEN;
    this.teams[1].status[slot] = INTEL_UNSEEN;
  }

  onWeaponFired(tick: number, shooter: ShipState, weapon?: WeaponDefinition): void {
    const slot = shooter.shipSlot;
    if (slot === undefined || slot < 0 || slot >= MAX_WORKER_SHIPS) return;
    if (!shooter.isAlive || shooter.isDocked || shooter.isDebris) return;
    if (shooter.team !== 0 && shooter.team !== 1) return;
    const enemyTeam: 0 | 1 = shooter.team === 0 ? 1 : 0;
    this.setGhostPing(enemyTeam, slot, shooter, tick, pingDurationTicks(shooter, weapon));
  }

  onDamageImpact(tick: number, attacker: ShipState | undefined, victim: ShipState): void {
    if (!attacker || !attacker.isAlive || attacker.isDebris) return;
    const slot = attacker.shipSlot;
    if (slot === undefined || slot < 0 || slot >= MAX_WORKER_SHIPS) return;
    if (attacker.team !== 0 && attacker.team !== 1) return;
    if (victim.team !== 0 && victim.team !== 1) return;
    if (attacker.team === victim.team) return;
    this.setGhostPing(victim.team, slot, attacker, tick, pingDurationTicks(attacker));
  }
}
