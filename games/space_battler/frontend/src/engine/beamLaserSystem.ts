import type {
  ProjectileState,
  ShipState,
  TurretMountState,
  Vector2,
  WeaponDefinition,
} from "../types/combat";
import { type MapObstacle, mapObstacleHitFraction } from "./battleMaps";
import { inMountArc, mountPosition } from "./fireControl";
import { vecAdd, vecDistance, vecNormalize, vecScale, vecSub } from "./math2d";
import { directionalSurfaceRadius } from "./shieldGeometry";

const BEAM_TICK_FRAMES = 6;
const BEAM_TICKS = 12;

export interface BeamChannel {
  ship: ShipState;
  turret: TurretMountState;
  target: ShipState | ProjectileState;
  kind: "ship" | "missile";
  weapon: WeaponDefinition;
  frames: number;
}

export interface ActiveBeam {
  id: string;
  from: Vector2;
  to: Vector2;
  ownerTeam: number;
  color?: string;
  harmonic?: boolean;
}

export type BeamFireCallback = (
  from: Vector2,
  to: Vector2,
  color: string,
  width: number,
  ownerTeam: number,
  channeled?: boolean,
) => void;

interface BeamLaserContext {
  getTime(): number;
  getProjectiles(): readonly ProjectileState[];
  getMapObstacles?(): readonly MapObstacle[];
  updateTurretAim(
    turret: TurretMountState,
    dt: number,
    ship: ShipState,
    targetPos: Vector2,
  ): boolean;
  // Shared damage resolution owns layer accounting, impact telemetry and destruction.
  applyShipDamage(channel: BeamChannel, damage: number, origin: Vector2): void;
  damageMissile(channel: BeamChannel, damage: number): void;
  onBeamFire: BeamFireCallback;
  onWeaponFired?(ship: ShipState, weapon: WeaponDefinition): void;
}

export class BeamLaserSystem {
  readonly channels = new Map<TurretMountState, BeamChannel>();
  private readonly context: BeamLaserContext;

  constructor(context: BeamLaserContext) {
    this.context = context;
  }

  clear(): void {
    this.channels.clear();
  }

  startBeam(
    ship: ShipState,
    turret: TurretMountState,
    target: ShipState | ProjectileState,
    kind: BeamChannel["kind"],
  ): void {
    const channel: BeamChannel = {
      ship,
      turret,
      target,
      kind,
      weapon: { ...turret.weapon },
      frames: 0,
    };
    this.channels.set(turret, channel);
    this.context.onWeaponFired?.(ship, turret.weapon);
    const visual = this.context.getMapObstacles?.().length ? this.beamVisual(channel) : null;
    this.context.onBeamFire(
      visual?.from ?? mountPosition(ship, turret),
      visual?.to ?? target.pos,
      ship.team === 0 ? "#38bdf8" : "#ef4444",
      2.8,
      ship.team,
      true,
    );
  }

  prepareBeam(channel: BeamChannel, dt: number): boolean {
    const { ship, turret, target, kind, weapon } = channel;
    const live =
      kind === "ship"
        ? (target as ShipState).isAlive && !(target as ShipState).isDocked
        : (target as ProjectileState).hp > 0 &&
          (target as ProjectileState).lifetime > 0 &&
          this.context.getProjectiles().includes(target as ProjectileState);
    if (
      !live ||
      vecDistance(mountPosition(ship, turret), target.pos) > weapon.range ||
      !inMountArc(ship, turret, target.pos)
    ) {
      this.finishBeam(turret);
      return false;
    }
    turret.currentTargetId = target.id;
    turret.currentTargetKind = kind;
    if (this.context.updateTurretAim(turret, dt, ship, target.pos)) return true;
    this.finishBeam(turret);
    return false;
  }

  updateBeam(channel: BeamChannel, aimed: boolean): void {
    channel.frames++;
    if (aimed && channel.frames % BEAM_TICK_FRAMES === 0) {
      this.context.onWeaponFired?.(channel.ship, channel.weapon);
      const damage = channel.weapon.damage / BEAM_TICKS;
      const from = mountPosition(channel.ship, channel.turret);
      const distance = vecDistance(from, channel.target.pos);
      const targetRadius =
        channel.kind === "ship"
          ? directionalSurfaceRadius(
              channel.target as ShipState,
              from[0] - channel.target.pos[0],
              from[1] - channel.target.pos[1],
            )
          : 0;
      const obstacles = this.context.getMapObstacles?.();
      const blocked =
        obstacles &&
        mapObstacleHitFraction(obstacles, from, channel.target.pos) <
          Math.max(0, 1 - targetRadius / Math.max(distance, 1e-9));
      if (!blocked && channel.kind === "ship") {
        this.context.applyShipDamage(channel, damage, from);
      } else if (!blocked) {
        this.context.damageMissile(channel, damage);
      }
    }
    if (channel.frames >= BEAM_TICK_FRAMES * BEAM_TICKS) this.finishBeam(channel.turret);
  }

  finishBeam(turret: TurretMountState): void {
    this.channels.delete(turret);
    turret.cooldownTimer = turret.weapon.cooldown;
    turret.lastFiredTime = this.context.getTime();
  }

  collectActiveBeams(): ActiveBeam[] {
    // Resolve deaths after simultaneous shots, before the renderer observes channel removal.
    for (const [turret, channel] of this.channels) {
      if (
        !channel.ship.isAlive ||
        channel.ship.isDocked ||
        (channel.kind === "ship" && (channel.target as ShipState).isDocked) ||
        (channel.kind === "ship" && !(channel.target as ShipState).isAlive) ||
        (channel.kind === "missile" && (channel.target as ProjectileState).hp <= 0)
      )
        this.finishBeam(turret);
    }
    // Missing active IDs let the effects renderer fade the last visible endpoints.
    return [...this.channels.values()].map((channel) => this.beamVisual(channel));
  }

  private beamVisual(channel: BeamChannel): ActiveBeam {
    const { ship, turret, target, kind } = channel;
    const angle = ship.heading + turret.currentLocalAngle;
    const from = vecAdd(mountPosition(ship, turret), [
      Math.cos(angle) * turret.barrelLength,
      Math.sin(angle) * turret.barrelLength,
    ]);
    const direction = vecNormalize(vecSub(from, target.pos));
    const radius =
      kind === "ship"
        ? directionalSurfaceRadius(target as ShipState, direction[0], direction[1])
        : 0;
    const to = vecAdd(
      target.pos,
      vecScale(direction, Math.min(radius, vecDistance(from, target.pos))),
    );
    const obstacles = this.context.getMapObstacles?.();
    if (obstacles) {
      const t = mapObstacleHitFraction(obstacles, from, to);
      if (Number.isFinite(t)) {
        to[0] = from[0] + (to[0] - from[0]) * t;
        to[1] = from[1] + (to[1] - from[1]) * t;
      }
    }
    return { id: `${ship.id}:${turret.id}`, from, to, ownerTeam: ship.team };
  }
}
