// Visual effects state management (lasers, explosions, shield impacts, engine particles)

import type { ActiveBeam } from "../engine/simulation";
import { INTEL_SPOTTED, isProjectileVisibleInIntel, shipIntelStatus } from "../engine/teamIntel";
import type { HullClass, IntelView, ProjectileState, ShipState, Vector2 } from "../types/combat";

const NOZZLE_TABLE: Record<HullClass, { blue: readonly Vector2[]; red: readonly Vector2[] }> = {
  carrier: {
    blue: [
      [-1.04, -0.35],
      [-1.04, 0.35],
    ],
    red: [
      [-1.04, -0.35],
      [-1.04, 0.35],
    ],
  },
  dreadnought: {
    blue: [
      [-1.05, -0.3],
      [-1.05, -0.1],
      [-1.05, 0.1],
      [-1.05, 0.3],
    ],
    red: [
      [-1.05, -0.3],
      [-1.05, -0.1],
      [-1.05, 0.1],
      [-1.05, 0.3],
    ],
  },
  missile_frigate: {
    blue: [
      [-0.82, -0.25],
      [-0.82, 0.25],
    ],
    red: [
      [-0.82, -0.25],
      [-0.82, 0.25],
    ],
  },
  ew_frigate: {
    blue: [
      [-0.82, -0.25],
      [-0.82, 0.25],
    ],
    red: [
      [-0.82, -0.25],
      [-0.82, 0.25],
    ],
  },
  tender: {
    blue: [
      [-0.82, -0.25],
      [-0.82, 0.25],
    ],
    red: [
      [-0.82, -0.25],
      [-0.82, 0.25],
    ],
  },
  strike_craft: {
    blue: [
      [-0.59, -0.32],
      [-0.59, 0.32],
    ],
    red: [
      [-0.43, -0.27],
      [-0.43, 0.27],
    ],
  },
  scout: {
    blue: [
      [-0.86, -0.16],
      [-0.86, 0.16],
    ],
    red: [
      [-0.78, -0.18],
      [-0.78, 0.18],
    ],
  },
  corvette: {
    blue: [
      [-0.65, -0.32],
      [-0.65, 0.32],
    ],
    red: [
      [-0.51, -0.3],
      [-0.51, 0.3],
    ],
  },
  cruiser: {
    blue: [
      [-0.98, -0.2],
      [-0.98, 0],
      [-0.98, 0.2],
    ],
    red: [
      [-0.85, -0.24],
      [-0.85, 0],
      [-0.85, 0.24],
    ],
  },
  battleship: {
    blue: [
      [-1.13, -0.27],
      [-1.13, -0.09],
      [-1.13, 0.09],
      [-1.13, 0.27],
    ],
    red: [
      [-0.69, -0.42],
      [-0.45, -0.24],
      [-0.45, 0.24],
      [-0.69, 0.42],
    ],
  },
};

// Nozzle centers in hull-local coordinates, matching the ship detail artwork.
// Giant hull exits match humanGiantHull.ts (exitX=-326/400, bellYs=[-78,-28,28,78]/400)
// and alienGiantHull.ts (center=-0.72-0.095, flanks=-0.71-0.088 at y=±0.145).
const HUMAN_GIANT_NOZZLES: readonly Vector2[] = [
  [-0.815, -0.195],
  [-0.815, -0.07],
  [-0.815, 0.07],
  [-0.815, 0.195],
];

const ALIEN_GIANT_NOZZLES: readonly Vector2[] = [
  [-0.798, -0.145],
  [-0.815, 0],
  [-0.798, 0.145],
];

const HUMAN_MOSQUITO_NOZZLES: readonly Vector2[] = [
  [-0.9, -0.145],
  [-0.9, 0.145],
];

const ALIEN_MOSQUITO_NOZZLES: readonly Vector2[] = [
  [-0.89, -0.145],
  [-0.89, 0.145],
];

const HUMAN_BOMBER_NOZZLES: readonly Vector2[] = [
  [-0.88, -0.27],
  [-0.88, 0.27],
];

const ALIEN_BOMBER_NOZZLES: readonly Vector2[] = [
  [-0.84, -0.27],
  [-0.84, 0.27],
];

const HUMAN_CARRIER_NOZZLES: readonly Vector2[] = [
  [-0.95, -0.34],
  [-0.95, -0.22],
  [-0.95, 0.22],
  [-0.95, 0.34],
];

const ALIEN_CARRIER_NOZZLES: readonly Vector2[] = [
  [-0.89, -0.25],
  [-0.91, -0.14],
  [-0.91, 0.14],
  [-0.89, 0.25],
];

const HUMAN_TENDER_NOZZLES: readonly Vector2[] = [
  [-0.85, -0.25],
  [-0.85, 0.25],
];

const ALIEN_TENDER_NOZZLES: readonly Vector2[] = [
  [-0.82, -0.22],
  [-0.82, 0.22],
];

export function engineNozzles(ship: ShipState): readonly Vector2[] {
  if (ship.hullModel === "human_obereg_giant") return HUMAN_GIANT_NOZZLES;
  if (ship.hullModel === "alien_monolith_giant") return ALIEN_GIANT_NOZZLES;
  if (ship.hullModel === "carrier") {
    return ship.team === 0 ? HUMAN_CARRIER_NOZZLES : ALIEN_CARRIER_NOZZLES;
  }
  if (ship.hullModel === "tender") {
    return ship.team === 0 ? HUMAN_TENDER_NOZZLES : ALIEN_TENDER_NOZZLES;
  }
  if (ship.hullModel === "mosquito") {
    return ship.team === 0 ? HUMAN_MOSQUITO_NOZZLES : ALIEN_MOSQUITO_NOZZLES;
  }
  if (ship.hullModel === "torpedo_bomber") {
    return ship.team === 0 ? HUMAN_BOMBER_NOZZLES : ALIEN_BOMBER_NOZZLES;
  }
  const entry = NOZZLE_TABLE[ship.hullClass];
  return ship.team === 0 ? entry.blue : entry.red;
}

export function engineSpeed(ship: ShipState): number {
  return ship.maxSpeed > 0 ? Math.min(1, Math.hypot(...ship.velocity) / ship.maxSpeed) : 0;
}

export function hasFighterHazard(ship: ShipState): boolean {
  return (
    ship.isAlive &&
    ship.hullClass === "strike_craft" &&
    (ship.fighterPhase === "recover" || (ship.hullMax > 0 && ship.hullCurrent < ship.hullMax * 0.4))
  );
}

export function damageState(ship: ShipState): {
  scarred: boolean;
  burning: boolean;
  critical: boolean;
} {
  const critical = ship.hullMax > 0 && ship.hullCurrent < ship.hullMax * 0.3;
  return {
    scarred: ship.armorMax > 0 && ship.armorCurrent < ship.armorMax * 0.5,
    burning: ship.armorCurrent <= 0 && ship.hullCurrent < ship.hullMax * 0.7,
    critical,
  };
}

export interface LaserBeamEffect {
  id: string;
  from: Vector2;
  to: Vector2;
  color: string;
  width: number;
  ownerTeam: number;
  remainingDuration: number;
  maxDuration: number;
  active?: boolean;
  harmonic?: boolean;
}

export interface ShieldImpactEffect {
  id: string;
  shipId: string;
  pos: Vector2;
  shipRadius: number;
  impactAngle: number;
  remainingDuration: number;
}

export interface ParticleEffect {
  pos: Vector2;
  velocity: Vector2;
  color: string;
  radius: number;
  remainingDuration: number;
  maxDuration: number;
  /** Optional world-space streak length for velocity-aligned exhaust trails (0 = circle). */
  streakLength?: number;
  /** Optional unit aft axis for nozzle-aligned exhaust streaks (overrides velocity direction). */
  axisX?: number;
  axisY?: number;
}

export interface WarpGateEffect {
  id: string;
  pos: Vector2;
  heading: number;
  radius: number;
  team: number;
  remainingDuration: number;
  maxDuration: number;
  shipId?: string;
}

export interface FlakBurstEffect {
  pos: Vector2;
  ownerTeam: number;
  radius: number;
  maxRadius: number;
  remainingDuration: number;
  maxDuration: number;
}

export interface DebrisShard {
  pos: Vector2;
  velocity: Vector2;
  angle: number;
  rotationSpeed: number;
  points: [number, number][];
  color: string;
  accentColor: string;
  size: number;
  remainingDuration: number;
  maxDuration: number;
}

export interface ShipExplosionEffect {
  pos: Vector2;
  maxRadius: number;
  delay: number;
  remainingDuration: number;
  maxDuration: number;
}

export interface ExpiredProjectileEffect {
  projectile: ProjectileState;
  remainingDuration: number;
  maxDuration: number;
}

/**
 * In-place compaction with optional object recycling pool.
 * Preserves live element order with zero array allocations.
 */
function compactInPlace<T>(
  items: T[],
  keep: (item: T) => boolean,
  freePool?: T[],
  maxPool = 512,
): void {
  let write = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (keep(item)) {
      items[write++] = item;
    } else if (freePool && freePool.length < maxPool) {
      freePool.push(item);
    }
  }
  items.length = write;
}

const EXPLOSION_PROFILES = {
  strike_craft: { particles: 10, shards: 2, duration: 0.4, cores: 1 },
  scout: { particles: 16, shards: 4, duration: 0.55, cores: 1 },
  corvette: { particles: 25, shards: 6, duration: 0.7, cores: 1 },
  missile_frigate: { particles: 35, shards: 8, duration: 0.9, cores: 2 },
  ew_frigate: { particles: 35, shards: 8, duration: 0.9, cores: 2 },
  tender: { particles: 35, shards: 8, duration: 0.9, cores: 2 },
  cruiser: { particles: 60, shards: 14, duration: 1.4, cores: 3 },
  battleship: { particles: 80, shards: 30, duration: 1.8, cores: 3 },
  dreadnought: { particles: 110, shards: 45, duration: 2.2, cores: 4 },
  carrier: { particles: 100, shards: 38, duration: 2, cores: 4 },
} as const;

export class VisualEffectsManager {
  warpGates: WarpGateEffect[] = [];
  beams: LaserBeamEffect[] = [];
  shieldImpacts: ShieldImpactEffect[] = [];
  particles: ParticleEffect[] = [];
  engineParticles: ParticleEffect[] = [];
  smokeParticles: ParticleEffect[] = [];
  sparkParticles: ParticleEffect[] = [];
  flakBursts: FlakBurstEffect[] = [];
  debrisShards: DebrisShard[] = [];
  shipExplosionCores: ShipExplosionEffect[] = [];
  shipShockwaves: ShipExplosionEffect[] = [];
  expiredProjectiles: ExpiredProjectileEffect[] = [];
  impactDecals = new WeakMap<ShipState, Vector2[]>();

  private particlePool: ParticleEffect[] = [];
  private activeIdsScratch = new Set<string>();
  private beamMapScratch = new Map<string, LaserBeamEffect>();

  private allocParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    color: string,
    radius: number,
    remainingDuration: number,
    maxDuration: number,
    streakLength = 0,
    axisX?: number,
    axisY?: number,
  ): ParticleEffect {
    const recycled = this.particlePool.pop();
    if (recycled) {
      recycled.pos[0] = x;
      recycled.pos[1] = y;
      recycled.velocity[0] = vx;
      recycled.velocity[1] = vy;
      recycled.color = color;
      recycled.radius = radius;
      recycled.remainingDuration = remainingDuration;
      recycled.maxDuration = maxDuration;
      recycled.streakLength = streakLength;
      recycled.axisX = axisX;
      recycled.axisY = axisY;
      return recycled;
    }
    return {
      pos: [x, y],
      velocity: [vx, vy],
      color,
      radius,
      remainingDuration,
      maxDuration,
      streakLength,
      axisX,
      axisY,
    };
  }

  captureExpiredProjectiles(previous: ProjectileState[], active: ProjectileState[]): void {
    if (previous.length === 0) return;
    const activeIds = this.activeIdsScratch;
    activeIds.clear();
    for (let i = 0; i < active.length; i++) {
      activeIds.add(active[i].id);
    }
    for (let i = 0; i < previous.length; i++) {
      const projectile = previous[i];
      if (
        activeIds.has(projectile.id) ||
        projectile.hp <= 0 ||
        projectile.lifetime > 0 ||
        projectile.weapon.flak ||
        (projectile.weaponType !== "plasma" &&
          projectile.weaponType !== "railgun" &&
          projectile.weaponType !== "point_defense" &&
          projectile.weaponType !== "missile")
      )
        continue;
      const duration =
        projectile.weaponType === "plasma"
          ? 0.4
          : projectile.weaponType === "railgun"
            ? 0.35
            : projectile.weaponType === "point_defense"
              ? 0.25
              : 1.1;
      if (this.expiredProjectiles.length >= 500) this.expiredProjectiles.shift();
      this.expiredProjectiles.push({
        projectile: { ...projectile, pos: [...projectile.pos], velocity: [...projectile.velocity] },
        remainingDuration: duration,
        maxDuration: duration,
      });
    }
  }

  addWarpGate(pos: Vector2, heading: number, radius: number, team: number): void {
    this.warpGates.push({
      id: Math.random().toString(36).substring(2, 9),
      pos: [pos[0], pos[1]],
      heading,
      radius,
      team,
      remainingDuration: 0.8,
      maxDuration: 0.8,
    });
  }

  triggerFleetWarpIn(ships: ShipState[]): void {
    this.warpGates.length = 0;
    for (let i = 0; i < ships.length; i++) {
      const ship = ships[i];
      if (!ship.isAlive || ship.isDocked) continue;
      this.addWarpGate(ship.pos, ship.heading, ship.size * 1.5, ship.team);
      this.warpGates[this.warpGates.length - 1].shipId = ship.id;
    }
  }

  updateWarpGates(dt: number): void {
    compactInPlace(this.warpGates, (gate) => {
      const elapsed = gate.maxDuration - gate.remainingDuration;
      gate.remainingDuration -= dt;
      if (elapsed < 0.5 && elapsed + dt >= 0.5) {
        const color = gate.team === 0 ? "#00f0ff" : "#c084fc";
        for (let i = 0; i < 5 && this.sparkParticles.length < 400; i++) {
          const angle = gate.heading + (i - 2) * 0.16;
          const speed = 140 + i * 15;
          this.sparkParticles.push(
            this.allocParticle(
              gate.pos[0],
              gate.pos[1],
              Math.cos(angle) * speed,
              Math.sin(angle) * speed,
              color,
              1,
              0.25,
              0.25,
            ),
          );
        }
      }
      return gate.remainingDuration > 0;
    });
  }

  render(ctx: CanvasRenderingContext2D): void {
    if (this.warpGates.length === 0) return;
    for (let i = 0; i < this.warpGates.length; i++) {
      const gate = this.warpGates[i];
      const elapsed = gate.maxDuration - gate.remainingDuration;
      const opening = Math.min(1, elapsed / 0.2);
      const closing = Math.min(1, gate.remainingDuration / 0.3);
      const scale = opening * closing;
      if (scale <= 0) continue;
      const primary = gate.team === 0 ? "#00f0ff" : "#c084fc";
      const secondary = gate.team === 0 ? "#38bdf8" : "#f43f5e";
      ctx.save();
      ctx.translate(gate.pos[0], gate.pos[1]);
      ctx.rotate(gate.heading);
      ctx.globalAlpha = Math.min(1, opening * 2) * closing;
      ctx.strokeStyle = primary;
      ctx.lineWidth = Math.max(1.5, gate.radius * 0.045);
      ctx.beginPath();
      ctx.ellipse(
        0,
        0,
        gate.radius * (0.05 + 0.28 * scale),
        gate.radius * scale,
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      ctx.strokeStyle = secondary;
      ctx.globalAlpha *= 0.6;
      ctx.beginPath();
      ctx.ellipse(
        0,
        0,
        gate.radius * (0.1 + 0.38 * scale),
        gate.radius * scale * 1.12,
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      if (elapsed >= 0.2 && elapsed < 0.5) {
        ctx.globalAlpha *= 0.65 + 0.35 * Math.sin(elapsed * 42);
        ctx.beginPath();
        ctx.moveTo(-gate.radius * 0.18, -gate.radius * 0.7);
        ctx.lineTo(gate.radius * 0.18, -gate.radius * 1.1);
        ctx.moveTo(-gate.radius * 0.18, gate.radius * 0.7);
        ctx.lineTo(gate.radius * 0.18, gate.radius * 1.1);
        ctx.stroke();
      }
      if (elapsed >= 0.5) {
        ctx.globalAlpha = (1 - closing) * closing * 3;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.ellipse(
          0,
          0,
          gate.radius * 0.16 * closing,
          gate.radius * 0.55 * closing,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
      ctx.restore();
    }
  }

  addBeam(
    from: Vector2,
    to: Vector2,
    color: string,
    width: number,
    ownerTeam: number,
    duration = 0.12,
  ): void {
    if (this.beams.length >= 300) this.beams.shift();
    this.beams.push({
      id: Math.random().toString(36).substring(2, 9),
      from: [from[0], from[1]],
      to: [to[0], to[1]],
      color,
      width,
      ownerTeam,
      remainingDuration: duration,
      maxDuration: duration,
    });
  }

  syncBeams(beams: ActiveBeam[]): void {
    const byId = this.beamMapScratch;
    byId.clear();
    for (let i = 0; i < this.beams.length; i++) {
      const effect = this.beams[i];
      effect.active = false;
      byId.set(effect.id, effect);
    }
    for (let i = 0; i < beams.length; i++) {
      const beam = beams[i];
      let effect = byId.get(beam.id);
      if (!effect) {
        if (this.beams.length >= 300) this.beams.shift();
        effect = {
          id: beam.id,
          from: [beam.from[0], beam.from[1]],
          to: [beam.to[0], beam.to[1]],
          color: beam.color ?? (beam.ownerTeam === 0 ? "#38bdf8" : "#ef4444"),
          width: 2.8,
          ownerTeam: beam.ownerTeam,
          remainingDuration: 0.16,
          maxDuration: 0.16,
          harmonic: beam.harmonic,
        };
        this.beams.push(effect);
        byId.set(beam.id, effect);
      } else {
        effect.from[0] = beam.from[0];
        effect.from[1] = beam.from[1];
        effect.to[0] = beam.to[0];
        effect.to[1] = beam.to[1];
        effect.remainingDuration = effect.maxDuration;
      }
      effect.active = true;
    }
  }

  addShieldImpact(shipId: string, pos: Vector2, shipRadius: number, impactAngle: number): void {
    if (this.shieldImpacts.length >= 200) this.shieldImpacts.shift();
    this.shieldImpacts.push({
      id: Math.random().toString(36).substring(2, 9),
      shipId,
      pos: [pos[0], pos[1]],
      shipRadius,
      impactAngle,
      remainingDuration: 0.35,
    });
  }

  addImpactSparks(pos: Vector2, impactAngle: number): void {
    const count = 16 + Math.floor(Math.random() * 9);
    for (let i = 0; i < count && this.sparkParticles.length < 400; i++) {
      const angle = impactAngle + (Math.random() - 0.5) * Math.PI;
      const speed = 55 + Math.random() * 120;
      const lifetime = 0.15 + Math.random() * 0.2;
      this.sparkParticles.push(
        this.allocParticle(
          pos[0],
          pos[1],
          Math.cos(angle) * speed,
          Math.sin(angle) * speed,
          i % 2 === 0 ? "#fff7c2" : "#fb923c",
          1,
          lifetime,
          lifetime,
        ),
      );
    }
    this.pushParticle(pos[0], pos[1], 0, 0, "#fbbf24", 5, 0.18, 0.18);
  }

  addDamageDecal(ship: ShipState, impactAngle: number): void {
    const angle = impactAngle - ship.heading;
    let decals = this.impactDecals.get(ship);
    if (!decals) {
      decals = [];
      this.impactDecals.set(ship, decals);
    }
    if (decals.length >= 12) decals.shift();
    decals.push([Math.cos(angle) * ship.size * 0.45, Math.sin(angle) * ship.size * 0.22]);
  }

  addHullImpact(pos: Vector2, impactAngle: number): void {
    this.addExplosion(pos, 18, "#ef4420");
    for (let i = 0; i < 5 && this.smokeParticles.length < 400; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 10 + Math.random() * 35;
      const lifetime = 0.7 + Math.random() * 0.5;
      this.smokeParticles.push(
        this.allocParticle(
          pos[0],
          pos[1],
          Math.cos(angle) * speed,
          Math.sin(angle) * speed,
          "#202127",
          3 + Math.random() * 4,
          lifetime,
          lifetime,
        ),
      );
    }
    const hullColors = ["#334155", "#475569", "#64748b"];
    for (let i = 0; i < 5 && this.debrisShards.length < 200; i++) {
      const angle = impactAngle + (Math.random() - 0.5) * Math.PI * 2;
      const speed = 40 + Math.random() * 100;
      const lifetime = 0.8 + Math.random() * 0.7;
      const hotEmber = i === 0;
      const points: [number, number][] = [
        [-0.95 - Math.random() * 0.25, -0.25 - Math.random() * 0.3],
        [0.45 + Math.random() * 0.55, -0.35 - Math.random() * 0.25],
        [0.85 + Math.random() * 0.3, 0.15 + Math.random() * 0.3],
      ];
      if (i % 2 === 0) {
        points.push([-0.3 - Math.random() * 0.25, 0.25 + Math.random() * 0.35]);
      }
      this.debrisShards.push({
        pos: [pos[0], pos[1]],
        velocity: [Math.cos(angle) * speed, Math.sin(angle) * speed],
        angle,
        rotationSpeed: (Math.random() - 0.5) * 6,
        points,
        color: hotEmber ? "#475569" : hullColors[Math.floor(Math.random() * hullColors.length)],
        accentColor: hotEmber ? "#fb923c" : "#1e293b",
        size: 1.2 + Math.random() * 1.6,
        remainingDuration: lifetime,
        maxDuration: lifetime,
      });
    }
  }

  private pushParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    color: string,
    radius: number,
    remainingDuration: number,
    maxDuration: number,
  ): void {
    if (this.particles.length < 1200) {
      this.particles.push(
        this.allocParticle(x, y, vx, vy, color, radius, remainingDuration, maxDuration),
      );
    }
  }

  addFlakBurst(pos: Vector2, maxRadius: number, ownerTeam: number): void {
    if (this.flakBursts.length >= 200) this.flakBursts.shift();
    this.flakBursts.push({
      pos: [pos[0], pos[1]],
      ownerTeam,
      radius: 4,
      maxRadius,
      remainingDuration: 0.35,
      maxDuration: 0.35,
    });

    const shrapnelCount = 12;
    for (let i = 0; i < shrapnelCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 90 + Math.random() * 170;
      this.pushParticle(
        pos[0],
        pos[1],
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        ownerTeam === 0
          ? Math.random() > 0.45
            ? "#fb923c"
            : "#facc15"
          : Math.random() > 0.45
            ? "#ef4444"
            : "#f472b6",
        1.2 + Math.random() * 2.0,
        0.25 + Math.random() * 0.3,
        0.55,
      );
    }
  }

  addExplosion(pos: Vector2, count = 18, color = "#f97316"): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 40 + Math.random() * 120;
      this.pushParticle(
        pos[0],
        pos[1],
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        Math.random() > 0.4 ? color : "#facc15",
        1.5 + Math.random() * 2.5,
        0.3 + Math.random() * 0.4,
        0.7,
      );
    }
  }

  addShipExplosion(ship: ShipState): void {
    const profile = EXPLOSION_PROFILES[ship.hullClass] ?? EXPLOSION_PROFILES.cruiser;
    const capital = profile.cores > 1;

    if (this.shipShockwaves.length >= 100) this.shipShockwaves.shift();
    this.shipShockwaves.push({
      pos: [ship.pos[0], ship.pos[1]],
      maxRadius: ship.size * 2.5,
      delay: 0,
      remainingDuration: profile.duration,
      maxDuration: profile.duration,
    });

    const cos = Math.cos(ship.heading);
    const sin = Math.sin(ship.heading);
    for (let i = 0; i < profile.cores; i++) {
      if (this.shipExplosionCores.length >= 300) this.shipExplosionCores.shift();
      const offset = i === 0 ? 0 : (i === 1 ? -0.55 : 0.55) * ship.size;
      const duration = profile.duration * (i === 0 ? 0.75 : 0.65);
      this.shipExplosionCores.push({
        pos: [ship.pos[0] + cos * offset, ship.pos[1] + sin * offset],
        maxRadius: ship.size * (i === 0 ? 1.1 : 0.8),
        delay: i * 0.18,
        remainingDuration: duration,
        maxDuration: duration,
      });
    }

    for (let i = 0; i < profile.particles; i++) {
      const angle = Math.random() * Math.PI * 2;
      const smoke = capital && i % 3 === 0;
      const speed = (smoke ? 15 : 45) + Math.random() * (smoke ? 35 : 100 + ship.size);
      const lifetime = profile.duration * (0.65 + Math.random() * 0.35);
      this.pushParticle(
        ship.pos[0],
        ship.pos[1],
        ship.velocity[0] * 0.25 + Math.cos(angle) * speed,
        ship.velocity[1] * 0.25 + Math.sin(angle) * speed,
        smoke ? (i % 2 === 0 ? "#4a302b" : "#9a3412") : i % 2 === 0 ? "#fb923c" : "#facc15",
        smoke ? ship.size * (0.1 + Math.random() * 0.12) : 1 + Math.random() * (capital ? 3 : 2),
        lifetime,
        lifetime,
      );
    }

    const overflow = this.debrisShards.length + profile.shards - 200;
    if (overflow > 0) this.debrisShards.splice(0, overflow);
    for (let i = 0; i < profile.shards; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 25 + Math.random() * (55 + ship.size);
      const lifetime = 1.5 + Math.random() * 2;
      const points: [number, number][] = [
        [-0.9, -0.35 - Math.random() * 0.35],
        [0.35 + Math.random() * 0.65, -0.65],
        [0.8, 0.2 + Math.random() * 0.5],
      ];
      if (i % 2 === 0) points.push([-0.35, 0.5 + Math.random() * 0.5]);
      this.debrisShards.push({
        pos: [ship.pos[0], ship.pos[1]],
        velocity: [
          ship.velocity[0] * 0.3 + Math.cos(angle) * speed,
          ship.velocity[1] * 0.3 + Math.sin(angle) * speed,
        ],
        angle: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 2.5,
        points,
        color: ship.team === 0 ? "#334155" : "#481c29",
        accentColor: ship.team === 0 ? "#67b9cf" : "#be4053",
        size: Math.max(1.2, ship.size * (0.08 + Math.random() * 0.1)),
        remainingDuration: lifetime,
        maxDuration: lifetime,
      });
    }
  }

  update(
    dt: number,
    ships: ShipState[] = [],
    projectiles: ProjectileState[] = [],
    intelView: IntelView = "god",
    fogOfWarEnabled = false,
  ): void {
    compactInPlace(this.expiredProjectiles, (effect) => {
      effect.remainingDuration -= dt;
      effect.projectile.pos[0] += effect.projectile.velocity[0] * dt;
      effect.projectile.pos[1] += effect.projectile.velocity[1] * dt;
      return effect.remainingDuration > 0;
    });

    compactInPlace(this.beams, (b) => {
      if (!b.active) b.remainingDuration -= dt;
      return b.remainingDuration > 0;
    });

    compactInPlace(this.shieldImpacts, (s) => {
      s.remainingDuration -= dt;
      return s.remainingDuration > 0;
    });

    compactInPlace(this.flakBursts, (f) => {
      f.remainingDuration -= dt;
      const progress = 1 - Math.max(0, f.remainingDuration) / f.maxDuration;
      f.radius = 4 + (f.maxRadius - 4) * progress;
      return f.remainingDuration > 0;
    });

    const updateExplosion = (effect: ShipExplosionEffect) => {
      const activeDt = Math.max(0, dt - effect.delay);
      effect.delay = Math.max(0, effect.delay - dt);
      effect.remainingDuration -= activeDt;
      return effect.remainingDuration > 0;
    };
    compactInPlace(this.shipExplosionCores, updateExplosion);
    compactInPlace(this.shipShockwaves, updateExplosion);

    const debrisDamping = 0.98 ** (dt * 60);
    compactInPlace(this.debrisShards, (shard) => {
      shard.remainingDuration -= dt;
      shard.pos[0] += shard.velocity[0] * dt;
      shard.pos[1] += shard.velocity[1] * dt;
      shard.angle += shard.rotationSpeed * dt;
      shard.velocity[0] *= debrisDamping;
      shard.velocity[1] *= debrisDamping;
      return shard.remainingDuration > 0;
    });

    compactInPlace(
      this.particles,
      (p) => {
        p.remainingDuration -= dt;
        p.pos[0] += p.velocity[0] * dt;
        p.pos[1] += p.velocity[1] * dt;
        p.velocity[0] *= 0.95;
        p.velocity[1] *= 0.95;
        return p.remainingDuration > 0;
      },
      this.particlePool,
    );

    compactInPlace(
      this.engineParticles,
      (p) => {
        p.remainingDuration -= dt;
        p.pos[0] += p.velocity[0] * dt;
        p.pos[1] += p.velocity[1] * dt;
        return p.remainingDuration > 0;
      },
      this.particlePool,
    );

    compactInPlace(
      this.smokeParticles,
      (p) => {
        p.remainingDuration -= dt;
        p.pos[0] += p.velocity[0] * dt;
        p.pos[1] += p.velocity[1] * dt;
        p.radius += dt * 3;
        return p.remainingDuration > 0;
      },
      this.particlePool,
    );

    const sparkDamping = 0.95 ** (dt * 60);
    compactInPlace(
      this.sparkParticles,
      (p) => {
        p.remainingDuration -= dt;
        p.pos[0] += p.velocity[0] * dt;
        p.pos[1] += p.velocity[1] * dt;
        p.velocity[0] *= sparkDamping;
        p.velocity[1] *= sparkDamping;
        return p.remainingDuration > 0;
      },
      this.particlePool,
    );

    const filterIntel = fogOfWarEnabled && (intelView === "blue" || intelView === "red");

    for (let i = 0; i < projectiles.length; i++) {
      const projectile = projectiles[i];
      if (projectile.weaponType !== "missile") continue;
      if (
        filterIntel &&
        !isProjectileVisibleInIntel(projectile, ships, intelView, fogOfWarEnabled)
      ) {
        continue;
      }
      if (projectile.hp < projectile.maxHp) {
        const speed = Math.hypot(projectile.velocity[0], projectile.velocity[1]);
        const dx = speed > 0 ? projectile.velocity[0] / speed : 0;
        const dy = speed > 0 ? projectile.velocity[1] / speed : 0;
        const damage = Math.min(1, 1 - projectile.hp / projectile.maxHp);
        const px = projectile.pos[0] - dx * 5;
        const py = projectile.pos[1] - dy * 5;
        if (
          this.smokeParticles.length < 400 &&
          Math.random() < Math.min(1, dt * (4 + damage * 12))
        ) {
          const lifetime = 0.4 + Math.random() * 0.3;
          this.smokeParticles.push(
            this.allocParticle(px, py, -dx * 12, -dy * 12, "#353035", 1.5, lifetime, lifetime),
          );
        }
        if (
          this.sparkParticles.length < 400 &&
          Math.random() < Math.min(1, dt * (2 + damage * 8))
        ) {
          const lifetime = 0.15 + Math.random() * 0.15;
          this.sparkParticles.push(
            this.allocParticle(
              px,
              py,
              -dx * 25 + (Math.random() - 0.5) * 20,
              -dy * 25 + (Math.random() - 0.5) * 20,
              "#fb923c",
              1,
              lifetime,
              lifetime,
            ),
          );
        }
      }
      if (Math.random() >= Math.min(1, dt * 24)) continue;
      const speed = Math.hypot(projectile.velocity[0], projectile.velocity[1]);
      if (speed === 0) continue;
      const dx = projectile.velocity[0] / speed;
      const dy = projectile.velocity[1] / speed;
      const blue = projectile.ownerTeam === 0;
      const lifetime = 0.3 + Math.random() * 0.25;
      const x = projectile.pos[0] - dx * 10;
      const y = projectile.pos[1] - dy * 10;
      const vx = -dx * 18 + (Math.random() - 0.5) * 12;
      const vy = -dy * 18 + (Math.random() - 0.5) * 12;
      const color = blue
        ? Math.random() < 0.5
          ? "#e2e8f0"
          : "#94a3b8"
        : Math.random() < 0.5
          ? "#a855f7"
          : "#dc2626";
      const radius = blue ? 2.5 : 1.5;
      if (blue) {
        if (this.smokeParticles.length < 400) {
          this.smokeParticles.push(
            this.allocParticle(x, y, vx, vy, color, radius, lifetime, lifetime),
          );
        }
      } else {
        this.pushParticle(x, y, vx, vy, color, radius, lifetime, lifetime);
      }
    }

    for (let i = 0; i < ships.length; i++) {
      const ship = ships[i];
      if (!ship.isAlive || ship.isDocked) continue;
      if (filterIntel && shipIntelStatus(ship, intelView, fogOfWarEnabled) !== INTEL_SPOTTED) {
        continue;
      }
      const { scarred, burning, critical } = damageState(ship);
      const cos = Math.cos(ship.heading);
      const sin = Math.sin(ship.heading);
      if ((scarred || burning || critical) && this.smokeParticles.length < 400) {
        if (Math.random() < Math.min(1, dt * (critical ? 16 : 4))) {
          const localX = (Math.random() * 0.6 - 0.3) * ship.size;
          const localY = (Math.random() * 0.4 - 0.2) * ship.size;
          const lifetime = 0.8 + Math.random() * 0.6;
          this.smokeParticles.push(
            this.allocParticle(
              ship.pos[0] + localX * cos - localY * sin,
              ship.pos[1] + localX * sin + localY * cos,
              ship.velocity[0] - cos * 18,
              ship.velocity[1] - sin * 18,
              critical ? "#08090c" : "#64656a",
              Math.max(2, ship.size * (critical ? 0.2 : 0.07)),
              lifetime,
              lifetime,
            ),
          );
        }
      }
      if ((scarred || critical) && Math.random() < Math.min(1, dt * (critical ? 5 : 0.8))) {
        const side = Math.random() < 0.5 ? -1 : 1;
        this.addImpactSparks(
          [
            ship.pos[0] + (0.25 * cos - side * 0.2 * sin) * ship.size,
            ship.pos[1] + (0.25 * sin + side * 0.2 * cos) * ship.size,
          ],
          ship.heading + side * Math.PI * 0.5,
        );
      }
      const isGiant =
        ship.hullModel === "human_obereg_giant" || ship.hullModel === "alien_monolith_giant";
      const speed = engineSpeed(ship);
      if (!isGiant && speed < 0.05) continue;
      const nozzles = engineNozzles(ship);
      const exhaustColor = ship.team === 0 ? "#38bdf8" : "#f97316";
      const coreColor = ship.team === 0 ? "#e0f2fe" : "#fef08a";
      if (isGiant) {
        const thrust = Math.max(0.18, speed);
        const outerRadius = ship.size * (0.022 + thrust * 0.026);
        const innerRadius = outerRadius * 0.48;
        const spawnChance = Math.min(1, dt * (10 + 26 * thrust));
        const giantOuterColor =
          ship.hullModel === "alien_monolith_giant" ? "#22d3ee" : exhaustColor;
        const giantCoreColor = ship.hullModel === "alien_monolith_giant" ? "#dcfbff" : coreColor;
        for (let j = 0; j < nozzles.length; j++) {
          if (this.engineParticles.length >= 600) break;
          if (Math.random() >= spawnChance) continue;
          const [nx, ny] = nozzles[j];
          const isCenterBell =
            (ship.hullModel === "human_obereg_giant" && (j === 1 || j === 2)) ||
            (ship.hullModel === "alien_monolith_giant" && j === 1);
          const bellScale = isCenterBell ? 1.16 : 0.96;
          const spawnX = ship.pos[0] + (nx * cos - ny * sin) * ship.size;
          const spawnY = ship.pos[1] + (nx * sin + ny * cos) * ship.size;
          const exhaustSpeed = (34 + thrust * 72) * bellScale;
          const jitter = (Math.random() - 0.5) * 8;
          const lifetime = (0.28 + Math.random() * 0.22) * (0.65 + thrust * 0.55);
          this.engineParticles.push(
            this.allocParticle(
              spawnX,
              spawnY,
              ship.velocity[0] - cos * exhaustSpeed - sin * jitter,
              ship.velocity[1] - sin * exhaustSpeed + cos * jitter,
              giantOuterColor,
              outerRadius * bellScale,
              lifetime,
              lifetime,
            ),
          );
          if (this.engineParticles.length < 600) {
            const coreLife = lifetime * 0.48;
            this.engineParticles.push(
              this.allocParticle(
                spawnX + cos * innerRadius * 0.35,
                spawnY + sin * innerRadius * 0.35,
                ship.velocity[0] - cos * exhaustSpeed * 0.55,
                ship.velocity[1] - sin * exhaustSpeed * 0.55,
                giantCoreColor,
                innerRadius * bellScale,
                coreLife,
                coreLife,
              ),
            );
          }
        }
        continue;
      }
      const isMosquito = ship.hullModel === "mosquito";
      const isBomber = ship.hullModel === "torpedo_bomber";
      const isSmallFast = isMosquito || isBomber || ship.hullClass === "strike_craft";
      const exhaustRadius = isMosquito
        ? ship.size * (0.042 + speed * 0.016)
        : isBomber
          ? ship.size * (0.046 + speed * 0.018)
          : Math.max(0.28, ship.size * 0.045) * (0.7 + speed * 0.3);
      const trailOuterColor = isBomber && ship.team === 1 ? "#22d3ee" : exhaustColor;
      const trailCoreColor = isBomber && ship.team === 1 ? "#dcfbff" : coreColor;
      const spawnChance = isSmallFast
        ? Math.min(1, dt * (28 + 42 * speed))
        : Math.min(1, dt * (14 + 28 * speed));
      if (Math.random() >= spawnChance) continue;
      const worldSpeed = Math.hypot(ship.velocity[0], ship.velocity[1]);
      const exhaustSpeed = isMosquito
        ? 45 + speed * 58
        : isBomber
          ? 38 + speed * 44
          : 18 + speed * 38;
      // Continuous tapered streak length scaled to ship size and speed so fast craft never dot.
      const baseStreakLength = Math.max(
        exhaustRadius * 3.8,
        ship.size * (0.45 + speed * 0.55) + worldSpeed * (isSmallFast ? 0.014 : 0.01),
      );
      const lifetime = isMosquito
        ? 0.13 + Math.random() * 0.05
        : isBomber
          ? 0.18 + Math.random() * 0.07
          : 0.22 + Math.random() * 0.12;
      for (let j = 0; j < nozzles.length; j++) {
        if (this.engineParticles.length >= 600) break;
        const [x, y] = nozzles[j];
        const spawnX = ship.pos[0] + (x * cos - y * sin) * ship.size;
        const spawnY = ship.pos[1] + (x * sin + y * cos) * ship.size;
        this.engineParticles.push(
          this.allocParticle(
            spawnX,
            spawnY,
            ship.velocity[0] - cos * exhaustSpeed,
            ship.velocity[1] - sin * exhaustSpeed,
            trailOuterColor,
            exhaustRadius,
            lifetime,
            lifetime,
            baseStreakLength,
            -cos,
            -sin,
          ),
        );
        if (speed > 0.55 && this.engineParticles.length < 560) {
          const coreLife = lifetime * 0.5;
          this.engineParticles.push(
            this.allocParticle(
              spawnX,
              spawnY,
              ship.velocity[0] - cos * exhaustSpeed * 0.5,
              ship.velocity[1] - sin * exhaustSpeed * 0.5,
              trailCoreColor,
              exhaustRadius * 0.48,
              coreLife,
              coreLife,
              baseStreakLength * 0.72,
              -cos,
              -sin,
            ),
          );
        }
      }
    }
  }
}
