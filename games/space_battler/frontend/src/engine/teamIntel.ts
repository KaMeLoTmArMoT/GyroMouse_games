import type { HullClass, ShipState, Vector2 } from "../types/combat";
import { type MapObstacle, mapObstacleHitFraction } from "./battleMaps";
import type { NavigationContext } from "./navigationContext";
import { isCapitalShip } from "./shieldGeometry";
import { MAX_WORKER_SHIPS } from "./simulationWorkerProtocol";

export const INTEL_UNSEEN = 0 as const;
export const INTEL_GHOST = 1 as const;
export const INTEL_SPOTTED = 2 as const;
export type IntelStatus = typeof INTEL_UNSEEN | typeof INTEL_GHOST | typeof INTEL_SPOTTED;

/** Ticks a spotted contact remains `spotted` after its last detection before decaying to `ghost`. */
export const SPOT_HOLD_TICKS = 12;
/** Staggered sensor sweep cadence: 3 Hz at 60 Hz simulation step. */
export const SWEEP_INTERVAL_TICKS = 20;
/** Ghost persistence duration in ticks (~4s small hulls, ~12s capitals at 60 Hz). */
export const SMALL_GHOST_TICKS = 240;
export const CAPITAL_GHOST_TICKS = 720;

export interface SensorProfile {
  radarRadius: number;
  opticsRadius: number;
  opticsCosHalfAngle: number;
  signature: number;
}

const COS_45_DEG = Math.SQRT1_2;

export const SENSOR_PROFILES: Record<HullClass, SensorProfile> = {
  strike_craft: {
    radarRadius: 550,
    opticsRadius: 850,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 0.65,
  },
  corvette: {
    radarRadius: 750,
    opticsRadius: 1100,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 1.0,
  },
  missile_frigate: {
    radarRadius: 850,
    opticsRadius: 1250,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 1.2,
  },
  tender: {
    radarRadius: 800,
    opticsRadius: 1150,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 1.3,
  },
  cruiser: {
    radarRadius: 950,
    opticsRadius: 1400,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 1.7,
  },
  carrier: {
    radarRadius: 1200,
    opticsRadius: 1700,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 2.2,
  },
  battleship: {
    radarRadius: 1050,
    opticsRadius: 1550,
    opticsCosHalfAngle: COS_45_DEG,
    signature: 2.4,
  },
  dreadnought: {
    radarRadius: 1100,
    opticsRadius: 1650,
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

function markSpotted(store: TeamIntelStore, slot: number, enemy: ShipState, tick: number): void {
  store.status[slot] = INTEL_SPOTTED;
  store.lastX[slot] = enemy.pos[0];
  store.lastY[slot] = enemy.pos[1];
  store.lastVx[slot] = enemy.velocity[0];
  store.lastVy[slot] = enemy.velocity[1];
  store.lastHeading[slot] = enemy.heading;
  store.lastSeenTick[slot] = tick;
}

function canDetect(
  observer: ShipState,
  hx: number,
  hy: number,
  profile: SensorProfile,
  enemy: ShipState,
  mapObstacles: readonly MapObstacle[],
): boolean {
  const sig = SENSOR_PROFILES[enemy.hullClass].signature;
  const dx = enemy.pos[0] - observer.pos[0];
  const dy = enemy.pos[1] - observer.pos[1];
  const distSq = dx * dx + dy * dy;

  const radarR = profile.radarRadius * sig;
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

  clear(): void {
    clearTeamStore(this.teams[0]);
    clearTeamStore(this.teams[1]);
  }

  update(
    tick: number,
    dt: number,
    aliveShips: ShipState[],
    navContext: NavigationContext,
    mapObstacles: readonly MapObstacle[],
  ): void {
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
      } else if (st === INTEL_GHOST) {
        if (tick >= store.ghostExpireTick[slot]) {
          store.status[slot] = INTEL_UNSEEN;
        } else {
          store.lastX[slot] += store.lastVx[slot] * dt;
          store.lastY[slot] += store.lastVy[slot] * dt;
        }
      }
    }

    // Pass 2: Staggered 3 Hz sensor sweep using 1.0x sensor radius + separate capital pass.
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
        if (canDetect(ship, hx, hy, profile, enemy, mapObstacles)) {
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
        if (canDetect(ship, hx, hy, profile, capital, mapObstacles)) {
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

  onShipDestroyed(ship: ShipState): void {
    const slot = ship.shipSlot;
    if (slot === undefined || slot < 0 || slot >= MAX_WORKER_SHIPS) return;
    this.teams[0].status[slot] = INTEL_UNSEEN;
    this.teams[1].status[slot] = INTEL_UNSEEN;
  }

  onWeaponFired(ship: ShipState, tick: number): void {
    const slot = ship.shipSlot;
    if (slot === undefined || slot < 0 || slot >= MAX_WORKER_SHIPS) return;
    if (ship.team !== 0 && ship.team !== 1) return;
    const enemyTeam = ship.team === 0 ? 1 : 0;
    markSpotted(this.teams[enemyTeam], slot, ship, tick);
  }

  onDamageImpact(attackerTeam: number, target: ShipState, tick: number): void {
    const slot = target.shipSlot;
    if (slot === undefined || slot < 0 || slot >= MAX_WORKER_SHIPS) return;
    if (attackerTeam !== 0 && attackerTeam !== 1) return;
    if (target.team === attackerTeam) return;
    markSpotted(this.teams[attackerTeam], slot, target, tick);
  }
}
