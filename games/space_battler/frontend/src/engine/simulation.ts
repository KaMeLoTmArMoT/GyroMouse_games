// Fixed-step coordinator: missions, navigation, contacts, and weapons share one firing instant.
import type {
  CombatAudioCue,
  CombatAudioEvent,
  CombatLogEvent,
  GroupOrder,
  ProjectileState,
  ShipState,
  TeamBattleStats,
  TurretMountState,
  Vector2,
  WeaponType,
} from "../types/combat";
import { activeArenaRadius, applyArenaRadiation } from "./arenaBoundary";
import {
  type BattleMapId,
  createMapObstacles,
  type MapObstacle,
  resolveMapContacts,
  updateMapObstacles,
} from "./battleMaps";
import {
  type ActiveBeam,
  type BeamChannel,
  type BeamFireCallback,
  BeamLaserSystem,
} from "./beamLaserSystem";
import { moveCarrierRecovery, updateCarrierHangars } from "./carrierHangar";
import { CollisionContactSolver } from "./collisionContactSolver";
import { CommanderPlanner } from "./commanderPlanner";
import type { CombatObserver } from "./combatTelemetry";
import { CommandTelemetry } from "./commandTelemetry";
import type { CrewVeterancy } from "./crewVeterancy";
import { canRegenShield, tickCrewRepair } from "./damageModel";
import { FighterMissionSystem, type FighterWingVisual } from "./fighterMissionSystem";
import {
  type AcquireShipPrecomputed,
  acquireMountTarget,
  prepareFireControlContext,
  type SimOpCounters,
} from "./fireControl";
import { redeployFleetRemnants } from "./fleetBuilder";
import { HarmonicShieldSystem } from "./harmonicShieldSystem";
import { compareById, normalizeAngle, vecAdd, vecAddScaledInto, vecScale } from "./math2d";
import {
  isJammedByEnemyEw,
  type NavigationContext,
  NavigationNeighborhoodCache,
  navigationContext,
  prepareNavigationContext,
} from "./navigationContext";
import { type FlakBurstCallback, ProjectileEngine } from "./projectileEngine";
import { isCapitalShip } from "./shieldGeometry";
import { ShieldHavenSystem } from "./shieldHaven";
import { findNavigationTarget, updateShipNavigation } from "./shipNavigationSystem";
import { isDecisiveHull } from "./shipProfiles";
import { ShipWeaponSystem } from "./shipWeaponSystem";
import { MAX_WORKER_SHIPS } from "./simulationWorkerProtocol";
import { TeamBlackboard } from "./teamBlackboard";
import {
  type CommandIssueResult,
  type CommandSource,
  resolveGroupOrder as resolveCommandGroupOrder,
  type TeamCommand,
  type TeamCommandInput,
  TeamCommandLayer,
} from "./teamCommandLayer";
import { TeamIntel } from "./teamIntel";
import { TurretPool } from "./turretPool";

export type { ActiveBeam, BeamFireCallback } from "./beamLaserSystem";
export { type FighterWingVisual, WING_WAVE_DELAY } from "./fighterMissionSystem";
export { createSimOpCounters, type SimOpCounters } from "./fireControl";
export type { FlakBurstCallback } from "./projectileEngine";

interface PendingShot {
  kind: "beam" | "weapon";
  channel: BeamChannel | null;
  ship: ShipState | null;
  turret: TurretMountState | null;
  aim: Vector2;
  targetShip: ShipState | null;
  targetMissile: ProjectileState | null;
  ewJammed: boolean;
}

const FIXED_STEP = 1 / 60;

export class ClientCombatSimulation {
  mapObstacles: MapObstacle[];
  readonly selectedMap: BattleMapId;
  intelEnabled: boolean;
  commandLayerEnabled: boolean;
  readonly commanderEnabled: boolean;
  readonly commandTelemetry: CommandTelemetry;
  readonly commands: TeamCommandLayer;
  readonly blackboard = new TeamBlackboard();
  commander?: CommanderPlanner;
  readonly teamIntel = new TeamIntel();
  readonly turretPool = new TurretPool();
  tickCount = 0;
  private nextShipSlot = 0;
  private readonly freeShipSlots: number[] = [];
  private readonly commanderWave: 1 | 2;
  constructor(
    selectedMap: BattleMapId = "empty_void",
    options?: {
      intelEnabled?: boolean;
      commandLayerEnabled?: boolean;
      commanderEnabled?: boolean;
      commanderWave?: 1 | 2;
    },
  ) {
    this.selectedMap = selectedMap;
    this.intelEnabled = options?.intelEnabled ?? false;
    this.commanderEnabled = options?.commanderEnabled ?? false;
    this.commandLayerEnabled = options?.commandLayerEnabled ?? this.commanderEnabled;
    this.commanderWave = options?.commanderWave ?? 1;
    this.commandTelemetry = new CommandTelemetry();
    this.commands = new TeamCommandLayer(this.commandTelemetry);
    if (this.commanderEnabled) this.commander = new CommanderPlanner({ wave: this.commanderWave });
    this.mapObstacles = createMapObstacles(selectedMap);
  }

  setIntelEnabled(enabled: boolean): void {
    if (this.intelEnabled === enabled) return;
    this.intelEnabled = enabled;
    if (enabled) {
      this.aliveShipsBuffer.length = 0;
      this.activeWrecksBuffer.length = 0;
      for (const ship of this.ships) {
        this.allocateShipSlot(ship);
        if (ship.isAlive && !ship.isDocked && !ship.isDebris) {
          this.aliveShipsBuffer.push(ship);
        } else if (ship.isDebris) {
          this.activeWrecksBuffer.push(ship);
        }
      }
      const navContext = prepareNavigationContext(
        this.aliveShipsBuffer,
        this.neighborhoodCache,
        this.activeWrecksBuffer,
        this.ships,
      );
      this.teamIntel.update(
        this.tickCount,
        0,
        this.aliveShipsBuffer,
        navContext,
        this.mapObstacles,
      );
    } else {
      this.teamIntel.clear();
    }
  }

  setCommandLayerEnabled(enabled: boolean): void {
    if (this.commandLayerEnabled === enabled) return;
    this.commandLayerEnabled = enabled;
    if (enabled) {
      if (!this.commander) this.commander = new CommanderPlanner({ wave: this.commanderWave });
    } else {
      for (const cmd of this.commands.listActive(this.timeElapsed)) {
        this.commands.revoke(cmd.team, cmd.groupId, this.timeElapsed);
      }
    }
  }
  readonly shieldHaven = new ShieldHavenSystem();
  private readonly releaseMapGuest = (ship: ShipState): void => {
    if (ship.havenState === "tethered") this.shieldHaven.release(ship.id);
  };
  readonly harmonicShields = new HarmonicShieldSystem();
  ships: ShipState[] = [];
  get projectiles(): ProjectileState[] {
    return this.projectileEngine.projectiles;
  }
  set projectiles(projectiles: ProjectileState[]) {
    this.projectileEngine.projectiles = projectiles;
  }
  activeBeams: ActiveBeam[] = [];
  orders: Map<number, GroupOrder> = new Map();
  crewVeterancy: Partial<Record<number, CrewVeterancy>> = {};
  timeElapsed = 0;
  private accumulator = 0;
  private previousPositions = new Map<string, Vector2>();
  private readonly combatShipsBuffer: ShipState[] = [];
  private readonly wrecksBuffer: ShipState[] = [];
  private readonly activeWrecksBuffer: ShipState[] = [];
  private readonly externalShipsBuffer: ShipState[] = [];
  private readonly aliveShipsBuffer: ShipState[] = [];
  private readonly collisionShipsBuffer: ShipState[] = [];
  private readonly sortedAliveShipsBuffer: ShipState[] = [];
  private readonly projectileShipsBuffer: ShipState[] = [];
  private readonly navigationTargets = new Map<string, ShipState | null>();
  private readonly previousTargets = new Map<string, string | undefined>();
  private readonly movements = new Map<
    string,
    { pos: Vector2; velocity: Vector2; heading: number; angularVelocity: number }
  >();
  private readonly movementPool: Array<{
    pos: Vector2;
    velocity: Vector2;
    heading: number;
    angularVelocity: number;
  }> = [];
  private readonly pendingShots: PendingShot[] = [];
  private readonly pendingShotPool: PendingShot[] = [];
  private readonly missileLocks: Array<{ targetId: string; weapon: TurretMountState["weapon"] }> =
    [];
  private readonly softTargetLoads = new Map<string, number>();
  private readonly shipByIdMap = new Map<string, ShipState>();
  private neighborhoodCache = new NavigationNeighborhoodCache();
  private readonly fighterMissions = new FighterMissionSystem(this, (ship) =>
    this.emitAudioEvent("fighter_egress", ship.pos, ship.team, ship.id),
  );
  private readonly contactSolver = new CollisionContactSolver(this, (ship, team) =>
    this.weapons.destroyShip(ship, team),
  );
  private readonly projectileEngine = new ProjectileEngine({
    applyShipDamage: (...args) => this.weapons.applyDamage(...args),
    onMissileIntercept: (projectile, team, source, laserSource) => {
      this.stats[team].missilesIntercepted++;
      this.addCombatLog(`Hostile torpedo intercepted by ${source}!`, team, "intercept");
      if (laserSource)
        this.emitAudioEvent("laser_intercept", projectile.pos, team, laserSource.id, projectile.id);
    },
    onDetonate: (...args) => this.onFlakBurst?.(...args),
    onFlakAudio: (flak) =>
      this.emitAudioEvent("flak_burst", flak.pos, flak.ownerTeam, flak.ownerId),
  });
  private readonly beamLaserSystem = new BeamLaserSystem({
    getTime: () => this.timeElapsed,
    getProjectiles: () => this.projectiles,
    getMapObstacles: () => this.mapObstacles,
    updateTurretAim: (turret, dt, ship, targetPos) =>
      this.weapons.updateTurretAim(turret, dt, ship, targetPos),
    applyShipDamage: (channel, damage, origin) =>
      this.weapons.applyDamage(
        channel.target as ShipState,
        damage,
        channel.weapon,
        channel.ship.team,
        channel.ship.id,
        channel.turret.id,
        origin,
        channel,
      ),
    damageMissile: (channel, damage) =>
      this.projectileEngine.damageProjectile(
        channel.target as ProjectileState,
        damage,
        channel.ship.team,
        "beam battery",
        channel.ship,
      ),
    onBeamFire: (...args) => this.onBeamFire?.(...args),
    onWeaponFired: (ship, weapon) => {
      if (this.intelEnabled) this.teamIntel.onWeaponFired(this.tickCount, ship, weapon);
    },
  });
  private readonly weapons = new ShipWeaponSystem(
    this,
    this.fighterMissions,
    this.beamLaserSystem,
    this.projectileEngine,
    (ship, turret, pos) =>
      this.emitAudioEvent(
        "torpedo_launch",
        pos,
        ship.team,
        ship.id,
        turret.currentTargetId ?? undefined,
      ),
  );
  private get beamChannels(): Map<TurretMountState, BeamChannel> {
    return this.beamLaserSystem.channels;
  }
  onBeamFire: BeamFireCallback | null = null;
  onFlakBurst: FlakBurstCallback | null = null;
  onProjectileFire?: (type: WeaponType, pos: Vector2) => void;
  onShieldHit?: (pos: Vector2, intensity: number) => void;
  onWeaponImpact?: (
    ship: ShipState,
    origin: Vector2,
    shield: boolean,
    armor: boolean,
    hull: boolean,
  ) => void;
  onShipDestroyed?: (ship: ShipState) => void;
  onVictory?: (winnerTeam: number) => void;
  onAudioEvent?: (event: CombatAudioEvent) => void;
  hasPendingReinforcements?: () => boolean;
  // Bounded pending cues remain available when a consumer attaches after fleet creation.
  audioEvents: CombatAudioEvent[] = [];
  observer?: CombatObserver;
  opCounters?: SimOpCounters;
  stats: Record<number, TeamBattleStats> = {
    0: {
      damageDealt: 0,
      shieldDamageAbsorbed: 0,
      missilesIntercepted: 0,
      shipsLost: 0,
      recentDamageWindow: [],
    },
    1: {
      damageDealt: 0,
      shieldDamageAbsorbed: 0,
      missilesIntercepted: 0,
      shipsLost: 0,
      recentDamageWindow: [],
    },
  };
  combatLog: CombatLogEvent[] = [];
  winner: number | null = null;
  winnerDeclaredTime: number | null = null;

  getFighterWingVisuals(): FighterWingVisual[] {
    return this.fighterMissions.getVisuals();
  }

  getRollingDPS(team: number): number {
    const window = this.stats[team]?.recentDamageWindow ?? [];
    if (window.length === 0) return 0;
    const totalDmg = window.reduce((sum, w) => sum + w.damage, 0);
    return Math.round(totalDmg / 2.5);
  }

  addCombatLog(text: string, team: number, type: "kill" | "intercept" | "critical" = "kill"): void {
    const mins = Math.floor(this.timeElapsed / 60);
    const secs = Math.floor(this.timeElapsed % 60);
    const timeStr = `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    this.combatLog.unshift({
      id: `log_${this.combatLog.length}_${Math.random().toString(36).substring(2, 6)}`,
      time: this.timeElapsed,
      text: `[${timeStr}] ${text}`,
      team,
      type,
    });
    if (this.combatLog.length > 30) this.combatLog.pop();
  }

  private allocateShipSlot(ship: ShipState): void {
    if (!this.intelEnabled || ship.isDebris || ship.shipSlot !== undefined) return;
    if (this.freeShipSlots.length > 0) {
      ship.shipSlot = this.freeShipSlots.pop()!;
    } else if (this.nextShipSlot < MAX_WORKER_SHIPS) {
      ship.shipSlot = this.nextShipSlot++;
    }
  }

  addShip(ship: ShipState): boolean {
    const turretCount = ship.turrets.length;
    const startIndex = this.turretPool.allocate(turretCount);
    if (startIndex === null) return false;
    ship.turretStartIndex = startIndex;
    ship.turretCount = turretCount;
    ship.havenParentId ??= null;
    ship.havenSlotId ??= null;
    ship.havenState ??= "none";
    ship.havenGuestCount ??= 0;
    this.allocateShipSlot(ship);
    this.ships.push(ship);
    this.shipByIdMap.set(ship.id, ship);
    if (ship.isAlive) this.emitAudioEvent("warp_ingress", ship.pos, ship.team, ship.id);
    return true;
  }

  getShipById(id: string): ShipState | undefined {
    return this.shipByIdMap.get(id);
  }

  spawnCapitalWrecks(ship: ShipState): void {
    if (ship.isDebris || !isCapitalShip(ship)) return;
    const count = ship.hullClass === "cruiser" ? 2 : 3;
    for (let i = 0; i < count; i++) {
      const angle = ship.heading + (i * Math.PI * 2) / count;
      const direction: Vector2 = [Math.cos(angle), Math.sin(angle)];
      this.ships.push({
        id: `${ship.id}_wreck_${i}`,
        name: `${ship.name} wreck`,
        team: -1,
        groupId: -1,
        hullClass: ship.hullClass,
        pos: vecAdd(ship.pos, vecScale(direction, ship.size * 0.35)),
        velocity: vecAdd(ship.velocity, vecScale(direction, 8)),
        heading: angle,
        angularVelocity: i % 2 === 0 ? 0.12 : -0.16,
        maxSpeed: 0,
        turnRate: 0,
        size: ship.size * 0.28,
        shieldMax: 0,
        shieldCurrent: 0,
        shieldRegen: 0,
        shieldDelayTimer: 0,
        armorMax: 0,
        armorCurrent: 0,
        armorRating: 0,
        hullMax: 75,
        hullCurrent: 75,
        turrets: [],
        cost: 0,
        isAlive: true,
        isDebris: true,
        debrisLifetime: 16 + i,
      });
    }
  }

  drainAudioEvents(): CombatAudioEvent[] {
    const events = this.audioEvents;
    this.audioEvents = [];
    return events;
  }

  private emitAudioEvent(
    type: CombatAudioCue,
    pos: Vector2,
    team: number,
    sourceId: string,
    targetId?: string,
  ): void {
    const event: CombatAudioEvent = {
      type,
      time: this.timeElapsed,
      pos: [...pos],
      team,
      sourceId,
      ...(targetId ? { targetId } : {}),
    };
    this.audioEvents.push(event);
    if (this.audioEvents.length > 256) this.audioEvents.shift();
    this.onAudioEvent?.(event);
  }

  setGroupOrder(order: GroupOrder): void {
    this.orders.set(order.groupId, order);
  }

  issueTeamCommand(input: TeamCommandInput): CommandIssueResult {
    if (!this.commandLayerEnabled) {
      const safeInput = (input ?? {}) as Partial<TeamCommandInput>;
      this.commandTelemetry.record({
        time: this.timeElapsed,
        team: typeof safeInput.team === "number" ? safeInput.team : -1,
        groupId: typeof safeInput.groupId === "number" ? safeInput.groupId : -1,
        kind: "rejected",
        reason: "command layer disabled",
        ...(safeInput.source !== undefined ? { source: safeInput.source } : {}),
      });
      return { accepted: false, rejectedReason: "disabled" };
    }
    return this.commands.issue(this.timeElapsed, input);
  }

  revokeTeamCommand(team: number, groupId: number, source?: CommandSource): boolean {
    if (!this.commandLayerEnabled) return false;
    return this.commands.revoke(team, groupId, this.timeElapsed, source);
  }

  getActiveTeamCommand(team: number, groupId: number): TeamCommand | undefined {
    if (!this.commandLayerEnabled) return undefined;
    return this.commands.getActive(team, groupId, this.timeElapsed);
  }

  getActiveTeamCommands(): TeamCommand[] {
    if (!this.commandLayerEnabled) return [];
    return this.commands.listActive(this.timeElapsed);
  }

  resolveGroupOrder(
    team: number,
    groupId: number,
    defaultPriority: GroupOrder["priority"] = "nearest",
    defaultStance: GroupOrder["stance"] = "optimal_range",
  ): GroupOrder {
    return resolveCommandGroupOrder(this, team, groupId, defaultPriority, defaultStance);
  }

  continueBattleWithRemnants(): void {
    this.ships = this.ships.filter((ship) => ship.isAlive && !ship.isDebris);
    this.tickCount = 0;
    this.nextShipSlot = 0;
    this.freeShipSlots.length = 0;
    this.teamIntel.clear();
    this.turretPool.reset();
    this.shipByIdMap.clear();
    for (const ship of this.ships) {
      ship.shipSlot = undefined;
      this.allocateShipSlot(ship);
      const startIndex = this.turretPool.allocate(ship.turrets.length);
      if (startIndex !== null) {
        ship.turretStartIndex = startIndex;
        ship.turretCount = ship.turrets.length;
      }
      this.shipByIdMap.set(ship.id, ship);
    }
    redeployFleetRemnants(this.ships, this.mapObstacles);
    this.projectiles = [];
    this.activeBeams = [];
    this.beamLaserSystem.clear();
    this.harmonicShields.clear();
    this.shieldHaven.clear();
    this.fighterMissions.clear();
    this.contactSolver.clear();
    this.previousPositions.clear();
    this.combatShipsBuffer.length = 0;
    this.wrecksBuffer.length = 0;
    this.activeWrecksBuffer.length = 0;
    this.externalShipsBuffer.length = 0;
    this.aliveShipsBuffer.length = 0;
    this.collisionShipsBuffer.length = 0;
    this.sortedAliveShipsBuffer.length = 0;
    this.projectileShipsBuffer.length = 0;
    this.navigationTargets.clear();
    this.previousTargets.clear();
    for (const entry of this.movements.values()) this.movementPool.push(entry);
    this.movements.clear();
    this.pendingShots.length = 0;
    this.pendingShotPool.length = 0;
    this.missileLocks.length = 0;
    this.neighborhoodCache = new NavigationNeighborhoodCache();
    this.accumulator = 0;
    this.timeElapsed = 0;
    this.commander = this.commanderEnabled
      ? new CommanderPlanner({ wave: this.commanderWave })
      : undefined;
    this.mapObstacles = createMapObstacles(this.selectedMap);
    this.audioEvents = [];
    for (const ship of this.ships)
      this.emitAudioEvent("warp_ingress", ship.pos, ship.team, ship.id);
    this.winner = null;
    this.winnerDeclaredTime = null;
    this.combatLog = [];
    this.weapons.resetDamageTotals();
    for (const team of [0, 1]) {
      this.stats[team] = {
        damageDealt: 0,
        shieldDamageAbsorbed: 0,
        missilesIntercepted: 0,
        shipsLost: 0,
        recentDamageWindow: [],
      };
    }
  }

  update(dt: number, onStepDuration?: (durationMs: number) => void): void {
    if (!Number.isFinite(dt) || dt <= 0 || this.winner === -1) return;
    this.accumulator += dt;
    // Bound catch-up work after a suspended render; retain the remaining combat time.
    let steps = 0;
    while (this.accumulator + 1e-9 >= FIXED_STEP && steps++ < 240 && this.winner !== -1) {
      this.accumulator = Math.max(0, this.accumulator - FIXED_STEP);
      if (onStepDuration) {
        const start = performance.now();
        this.tick(FIXED_STEP);
        onStepDuration(performance.now() - start);
      } else {
        this.tick(FIXED_STEP);
      }
    }
  }

  onPhaseTiming?: (phase: string, ms: number) => void;

  private tick(dt: number): void {
    const safeRadius = activeArenaRadius(this.timeElapsed + dt);
    const onPhase = this.onPhaseTiming;
    if (!onPhase) {
      this.stepLifecycle(dt, safeRadius);
      const navContext = this.buildBroadphase();
      this.solveNavigation(dt, navContext);
      this.resolveCollisions(dt);
      this.resolveFireControl(dt);
      this.stepProjectilesAndHazards(dt, safeRadius);
      this.emitTelemetryAndOutcome(dt);
      this.tickCount++;
      return;
    }
    let t0 = performance.now();
    this.stepLifecycle(dt, safeRadius);
    let t1 = performance.now();
    onPhase("lifecycle", t1 - t0);
    t0 = t1;
    const navContext = this.buildBroadphase();
    t1 = performance.now();
    onPhase("broadphase", t1 - t0);
    t0 = t1;
    this.solveNavigation(dt, navContext);
    t1 = performance.now();
    onPhase("nav", t1 - t0);
    t0 = t1;
    this.resolveCollisions(dt);
    t1 = performance.now();
    onPhase("col", t1 - t0);
    t0 = t1;
    this.resolveFireControl(dt);
    t1 = performance.now();
    onPhase("fc", t1 - t0);
    t0 = t1;
    this.stepProjectilesAndHazards(dt, safeRadius);
    t1 = performance.now();
    onPhase("proj.step", t1 - t0);
    t0 = t1;
    this.emitTelemetryAndOutcome(dt);
    t1 = performance.now();
    onPhase("telemetry", t1 - t0);
    this.tickCount++;
  }

  private stepLifecycle(dt: number, safeRadius = activeArenaRadius(this.timeElapsed + dt)): void {
    this.timeElapsed += dt;
    if (this.commandLayerEnabled) {
      this.commands.prune(this.timeElapsed);
      if (this.tickCount % 30 === 0) this.blackboard.prune(this.timeElapsed);
    }
    this.commander?.update(this);
    updateMapObstacles(this.mapObstacles, this.timeElapsed);
    let write = 0;
    for (let i = 0; i < this.ships.length; i++) {
      const ship = this.ships[i];
      if (!ship.isDebris || ship.isAlive) this.ships[write++] = ship;
    }
    this.ships.length = write;
    const beforeHangarCount = this.ships.length;
    updateCarrierHangars(this.ships, this.timeElapsed, (ship, amount) =>
      this.observer?.onShieldRegen(ship, amount),
    );
    if (this.ships.length > beforeHangarCount) {
      let writeHangar = beforeHangarCount;
      for (let i = beforeHangarCount; i < this.ships.length; i++) {
        const launched = this.ships[i];
        const startIndex = this.turretPool.allocate(launched.turrets.length);
        if (startIndex === null) continue;
        launched.turretStartIndex = startIndex;
        launched.turretCount = launched.turrets.length;
        this.allocateShipSlot(launched);
        this.ships[writeHangar++] = launched;
      }
      this.ships.length = writeHangar;
    }
    const combatShips = this.combatShipsBuffer;
    const wrecks = this.wrecksBuffer;
    const activeWrecks = this.activeWrecksBuffer;
    const externalShips = this.externalShipsBuffer;
    const aliveShips = this.aliveShipsBuffer;
    combatShips.length = 0;
    wrecks.length = 0;
    activeWrecks.length = 0;
    externalShips.length = 0;
    aliveShips.length = 0;
    this.previousPositions.clear();
    for (const ship of this.ships) {
      if (ship.isDebris) {
        wrecks.push(ship);
        this.previousPositions.set(ship.id, [ship.pos[0], ship.pos[1]]);
      } else {
        combatShips.push(ship);
        if (!ship.isDocked) {
          if (!ship.carrierRecovering) externalShips.push(ship);
          if (ship.isAlive) {
            aliveShips.push(ship);
            this.previousPositions.set(ship.id, [ship.pos[0], ship.pos[1]]);
          }
        }
      }
    }
    for (const wreck of wrecks) {
      wreck.debrisLifetime = Math.max(0, (wreck.debrisLifetime ?? 0) - dt);
      wreck.isAlive = wreck.debrisLifetime > 0;
      vecAddScaledInto(wreck.pos, wreck.pos, wreck.velocity, dt);
      wreck.heading = normalizeAngle(wreck.heading + (wreck.angularVelocity ?? 0) * dt);
      if (wreck.isAlive) activeWrecks.push(wreck);
    }
    // Observe broken shields before this step's regeneration can obscure the entry trigger.
    this.shieldHaven.update(externalShips, this.timeElapsed);
    const hasBeamChannels = this.beamChannels.size > 0;
    for (const ship of combatShips) {
      if (!ship.isAlive || ship.isDocked) continue;
      if (ship.subsystems) {
        tickCrewRepair(ship, FIXED_STEP, 0.012);
      }
      for (const turret of ship.turrets)
        if (!hasBeamChannels || !this.beamChannels.has(turret))
          turret.cooldownTimer = Math.max(0, turret.cooldownTimer - dt);
      if (ship.shieldOfflineTimer) {
        ship.shieldOfflineTimer = Math.max(0, ship.shieldOfflineTimer - dt);
      }
      if (ship.shieldDelayTimer > 0) {
        ship.shieldDelayTimer = Math.max(0, ship.shieldDelayTimer - dt);
      } else if (
        canRegenShield(ship) &&
        ship.shieldCurrent < ship.shieldMax &&
        ship.pos[0] * ship.pos[0] + ship.pos[1] * ship.pos[1] <= safeRadius * safeRadius
      ) {
        const before = this.observer ? ship.shieldCurrent : 0;
        ship.shieldCurrent = Math.min(ship.shieldMax, ship.shieldCurrent + ship.shieldRegen * dt);
        this.observer?.onShieldRegen(ship, ship.shieldCurrent - before);
      }
    }
    // Reaching full shields ends support before subsequent impacts can reopen the deficit.
    this.harmonicShields.cleanup(combatShips, this.timeElapsed - dt);
  }

  private buildBroadphase(): NavigationContext {
    const aliveShips = this.aliveShipsBuffer;
    this.ensureFighterWings(aliveShips);
    const navContext = prepareNavigationContext(
      aliveShips,
      this.neighborhoodCache,
      this.activeWrecksBuffer,
      this.ships,
    );
    if (this.intelEnabled) {
      this.teamIntel.update(this.tickCount, FIXED_STEP, aliveShips, navContext, this.mapObstacles);
    }
    this.fighterMissions.updateWings(aliveShips, navContext);
    return navContext;
  }

  private solveNavigation(dt: number, navContext: NavigationContext): void {
    const aliveShips = this.aliveShipsBuffer;
    const navigationTargets = this.navigationTargets;
    const movements = this.movements;
    const previousTargets = this.previousTargets;
    navigationTargets.clear();
    for (const entry of movements.values()) this.movementPool.push(entry);
    movements.clear();
    previousTargets.clear();
    // Allocate small focus squads in stable order, independent of the render/storage order.
    const sortedAliveShips = this.sortedAliveShipsBuffer;
    sortedAliveShips.length = 0;
    for (const ship of aliveShips) {
      previousTargets.set(ship.id, ship.navigationTargetId);
      ship.navigationTargetId = undefined;
      sortedAliveShips.push(ship);
    }
    navContext.navigationAssignments.clear();
    navContext.capitalAssignments.clear();
    sortedAliveShips.sort(compareById);
    for (const ship of sortedAliveShips) {
      const order = resolveCommandGroupOrder(
        this,
        ship.team,
        ship.groupId,
        "nearest",
        "optimal_range",
      );
      const target = findNavigationTarget(
        ship,
        order,
        aliveShips,
        previousTargets.get(ship.id),
        this.fighterMissions.targetId(ship),
        navContext,
        this.intelEnabled ? this.teamIntel : undefined,
        order.focusTargetId,
      );
      ship.navigationTargetId = target?.id;
      navContext.adjust(navContext.navigationAssignments, ship, target?.id, 1);
      navigationTargets.set(ship.id, target);
    }
    for (const ship of aliveShips) {
      const target = navigationTargets.get(ship.id) ?? null;
      const prevPos = ship.pos;
      const prevVel = ship.velocity;
      const prevHeading = ship.heading;
      if (!moveCarrierRecovery(ship, aliveShips, dt, this.timeElapsed, this.projectiles))
        this.updateShipMovement(ship, target, aliveShips, dt, navContext);
      let move = this.movementPool.pop();
      if (move) {
        move.pos = ship.pos;
        move.velocity = ship.velocity;
        move.heading = ship.heading;
        move.angularVelocity = normalizeAngle(ship.heading - prevHeading) / dt;
      } else {
        move = {
          pos: ship.pos,
          velocity: ship.velocity,
          heading: ship.heading,
          angularVelocity: normalizeAngle(ship.heading - prevHeading) / dt,
        };
      }
      movements.set(ship.id, move);
      ship.pos = prevPos;
      ship.velocity = prevVel;
      ship.heading = prevHeading;
    }
    for (const ship of aliveShips) {
      const move = movements.get(ship.id);
      if (move) {
        ship.pos = move.pos;
        ship.velocity = move.velocity;
        ship.heading = move.heading;
        ship.angularVelocity = move.angularVelocity;
      }
    }
  }

  private resolveCollisions(dt: number): void {
    const combatShips = this.combatShipsBuffer;
    const aliveShips = this.aliveShipsBuffer;
    const activeWrecks = this.activeWrecksBuffer;
    this.shieldHaven.refreshAmplification(combatShips);
    const collisionShips = this.collisionShipsBuffer;
    collisionShips.length = 0;
    for (let i = 0; i < aliveShips.length; i++) collisionShips.push(aliveShips[i]);
    for (let i = 0; i < activeWrecks.length; i++) collisionShips.push(activeWrecks[i]);
    this.resolveShipCollisions(collisionShips, dt, false);
    this.contactSolver.resolveCruiserClearance(aliveShips);
    this.shieldHaven.attachGuests(aliveShips, dt);
    this.resolveShipCollisions(collisionShips, dt, true, undefined, true);
    resolveMapContacts(
      collisionShips,
      this.mapObstacles,
      this.previousPositions,
      dt,
      this.releaseMapGuest,
    );
    this.shieldHaven.refreshAmplification(combatShips);
  }

  private acquirePendingShot(): PendingShot {
    return (
      this.pendingShotPool.pop() ?? {
        kind: "weapon",
        channel: null,
        ship: null,
        turret: null,
        aim: [0, 0],
        targetShip: null,
        targetMissile: null,
        ewJammed: false,
      }
    );
  }

  private resolveFireControl(dt: number): void {
    const aliveShips = this.aliveShipsBuffer;
    const navigationTargets = this.navigationTargets;
    // All mounts decide at one common firing instant, before simultaneous shots resolve.
    const pendingShots = this.pendingShots;
    pendingShots.length = 0;
    prepareFireControlContext(aliveShips, this.projectiles, true, true);
    const missileLocks = this.missileLocks;
    missileLocks.length = 0;
    const navCtx = navigationContext(aliveShips);
    const shipPrecomputed: AcquireShipPrecomputed = {
      cosH: 1,
      sinH: 0,
      ewJammed: false,
      navCtx,
      opCounters: this.opCounters,
    };
    const hasBeamChannels = this.beamChannels.size > 0;
    const solutionAimScratch: Vector2 = [0, 0];
    const solutionScratch = {
      kind: "ship" as "ship" | "missile",
      target: null as unknown as ShipState | ProjectileState,
      aim: solutionAimScratch,
      score: 0,
    };
    const teamIntelArg = this.intelEnabled ? this.teamIntel : undefined;
    for (const ship of aliveShips) {
      if (!ship.isAlive) continue;
      const primaryTarget = navigationTargets.get(ship.id) ?? null;
      const trackSoftTargets = ship.turrets.length >= 6;
      const softTargetLoads = trackSoftTargets ? this.softTargetLoads : undefined;
      if (softTargetLoads) softTargetLoads.clear();
      const ewJammed =
        ship.hullClass === "strike_craft" &&
        isJammedByEnemyEw(ship.pos[0], ship.pos[1], ship.team, navCtx);
      const cosH = Math.cos(ship.heading);
      const sinH = Math.sin(ship.heading);
      shipPrecomputed.cosH = cosH;
      shipPrecomputed.sinH = sinH;
      shipPrecomputed.ewJammed = ewJammed;
      shipPrecomputed.focusTargetId = this.commandLayerEnabled
        ? (this.getActiveTeamCommand(ship.team, ship.groupId)?.focusTargetId ?? null)
        : null;
      for (const turret of ship.turrets) {
        const channel = hasBeamChannels ? this.beamChannels.get(turret) : undefined;
        if (channel) {
          if (this.beamLaserSystem.prepareBeam(channel, dt)) {
            const shot = this.acquirePendingShot();
            shot.kind = "beam";
            shot.channel = channel;
            pendingShots.push(shot);
          }
          continue;
        }
        const solution = acquireMountTarget(
          ship,
          turret,
          primaryTarget,
          aliveShips,
          this.projectiles,
          missileLocks,
          this.mapObstacles,
          teamIntelArg,
          this.tickCount,
          softTargetLoads,
          shipPrecomputed,
          solutionScratch,
          solutionAimScratch,
        );
        if (
          softTargetLoads &&
          solution?.kind === "ship" &&
          (solution.target as ShipState).hullClass === "strike_craft"
        ) {
          const targetId = solution.target.id;
          softTargetLoads.set(targetId, (softTargetLoads.get(targetId) ?? 0) + 1);
        }
        turret.currentTargetId = solution?.target.id ?? null;
        turret.currentTargetKind = solution?.kind;
        const aimed = this.weapons.updateTurretAim(
          turret,
          dt,
          ship,
          solution?.aim ?? primaryTarget?.pos ?? null,
          ewJammed,
          cosH,
          sinH,
        );
        if (this.observer && (turret.id.endsWith("_port") || turret.id.endsWith("_stbd")))
          this.observer.onMountDecision(ship, turret, Boolean(solution), aimed, dt);
        if (!solution || !aimed || turret.cooldownTimer > 0) continue;
        const targetShip = solution.kind === "ship" ? (solution.target as ShipState) : null;
        const targetMissile =
          solution.kind === "missile" ? (solution.target as ProjectileState) : null;
        if (targetShip && turret.weapon.weaponType === "missile")
          missileLocks.push({ targetId: targetShip.id, weapon: turret.weapon });
        const shot = this.acquirePendingShot();
        shot.kind = "weapon";
        shot.ship = ship;
        shot.turret = turret;
        shot.aim[0] = solution.aim[0];
        shot.aim[1] = solution.aim[1];
        shot.targetShip = targetShip;
        shot.targetMissile = targetMissile;
        shot.ewJammed = ewJammed;
        pendingShots.push(shot);
      }
    }
    for (let i = 0; i < pendingShots.length; i++) {
      const shot = pendingShots[i];
      if (shot.kind === "beam") {
        this.updateBeam(shot.channel!, true);
      } else {
        this.fireWeapon(
          shot.ship!,
          shot.turret!,
          shot.aim,
          shot.targetShip,
          shot.targetMissile,
          shot.ewJammed,
        );
      }
      shot.channel = null;
      shot.ship = null;
      shot.turret = null;
      shot.targetShip = null;
      shot.targetMissile = null;
      this.pendingShotPool.push(shot);
    }
    pendingShots.length = 0;
  }

  private stepProjectilesAndHazards(
    dt: number,
    safeRadius = activeArenaRadius(this.timeElapsed),
  ): void {
    const combatShips = this.combatShipsBuffer;
    const aliveShips = this.aliveShipsBuffer;
    const projectileShips = this.projectileShipsBuffer;
    projectileShips.length = 0;
    for (const ship of this.ships) {
      if (ship.isAlive && !ship.isDocked) projectileShips.push(ship);
    }
    this.updateProjectiles(dt, projectileShips);
    this.harmonicShields.update(
      combatShips,
      this.timeElapsed,
      dt,
      this.onBeamFire,
      (recipient, amount) => this.observer?.onShieldRegen(recipient, amount),
    );
    for (const ship of aliveShips) {
      if (
        !ship.isAlive ||
        ship.pos[0] * ship.pos[0] + ship.pos[1] * ship.pos[1] <= safeRadius * safeRadius
      ) {
        continue;
      }
      const before = this.observer
        ? [ship.shieldCurrent, ship.armorCurrent, ship.hullCurrent]
        : null;
      applyArenaRadiation(ship, dt, safeRadius);
      if (before) this.observer?.onDamage(ship, undefined, undefined, "radiation", before);
      if (ship.shieldCurrent <= 0) this.shieldHaven.releaseGuests(ship.id);
      if (ship.hullCurrent <= 0) this.weapons.destroyShip(ship);
    }
    this.shieldHaven.cleanup(combatShips);
  }

  private emitTelemetryAndOutcome(dt: number): void {
    const activeBeams = this.activeBeams;
    activeBeams.length = 0;
    const laserBeams = this.beamLaserSystem.collectActiveBeams();
    for (let i = 0; i < laserBeams.length; i++) activeBeams.push(laserBeams[i]);
    const harmonicBeams = this.harmonicShields.collectActiveBeams();
    for (let i = 0; i < harmonicBeams.length; i++) activeBeams.push(harmonicBeams[i]);
    const cutoff = this.timeElapsed - 2.5;
    for (let team = 0; team <= 1; team++) {
      const window = this.stats[team].recentDamageWindow;
      let write = 0;
      for (let i = 0; i < window.length; i++) {
        if (window[i].time > cutoff) window[write++] = window[i];
      }
      window.length = write;
    }
    this.updateWinnerState();
    this.observer?.onTick(this.timeElapsed, dt, this.ships, this.projectiles);
  }

  private updateWinnerState(): void {
    if (this.winner === null && this.timeElapsed > 1.0) {
      if (!(this.hasPendingReinforcements?.() ?? false)) {
        let blueAlive = false;
        let redAlive = false;
        let blueDecisive = 0;
        let redDecisive = 0;
        for (const s of this.ships) {
          if (!s.isAlive) continue;
          if (s.team === 0) {
            blueAlive = true;
            if (isDecisiveHull(s.hullClass)) blueDecisive++;
          } else if (s.team === 1) {
            redAlive = true;
            if (isDecisiveHull(s.hullClass)) redDecisive++;
          }
        }
        if (blueDecisive === 0 && redDecisive > 0) {
          this.winner = 1;
          this.winnerDeclaredTime = this.timeElapsed;
          this.addCombatLog(
            blueAlive
              ? "Alien fleet neutralized all Terran combat vessels!"
              : "Alien fleet destroyed all Terran vessels!",
            1,
            "critical",
          );
        } else if (redDecisive === 0 && blueDecisive > 0) {
          this.winner = 0;
          this.winnerDeclaredTime = this.timeElapsed;
          this.addCombatLog(
            redAlive
              ? "Terran fleet neutralized all Alien combat vessels!"
              : "Terran fleet achieved complete tactical victory!",
            0,
            "critical",
          );
        } else if (blueDecisive === 0 && redDecisive === 0) {
          if (!blueAlive && redAlive) {
            this.winner = 1;
            this.winnerDeclaredTime = this.timeElapsed;
            this.addCombatLog("Alien fleet destroyed all Terran vessels!", 1, "critical");
          } else if (!redAlive && blueAlive) {
            this.winner = 0;
            this.winnerDeclaredTime = this.timeElapsed;
            this.addCombatLog("Terran fleet achieved complete tactical victory!", 0, "critical");
          }
        }
      }
      if (this.timeElapsed >= 300.0 && this.winner === null) {
        this.winner = -1;
        this.winnerDeclaredTime = 300.0;
        this.addCombatLog("Tactical Stalemate: 300s combat limit reached.", -1, "critical");
      }
      if (this.winner !== null) this.onVictory?.(this.winner);
    }
  }

  private ensureFighterWings(aliveShips: ShipState[]): void {
    this.fighterMissions.ensureWings(aliveShips);
  }

  private updateFighterCycle(
    ship: ShipState,
    target: ShipState,
    dt: number,
    aliveShips: ShipState[],
    navContext?: NavigationContext,
  ): { heading: number; speed: number } {
    return this.fighterMissions.updateCycle(ship, target, dt, aliveShips, navContext);
  }

  private updateShipMovement(
    ship: ShipState,
    target: ShipState | null,
    aliveShips: ShipState[],
    dt: number,
    navContext?: NavigationContext,
  ): void {
    updateShipNavigation(
      ship,
      target,
      aliveShips,
      dt,
      this,
      (...args) => this.updateFighterCycle(...args),
      navContext,
    );
  }

  private resolveShipCollisions(
    aliveShips: ShipState[],
    dt: number,
    tetheredPass: boolean,
    repulsorSteps?: Map<string, number>,
    reuseRepulsorSteps = false,
  ): void {
    this.contactSolver.resolveShipCollisions(
      aliveShips,
      dt,
      tetheredPass,
      repulsorSteps,
      reuseRepulsorSteps,
    );
  }

  private fireWeapon(
    ship: ShipState,
    turret: TurretMountState,
    targetPos: Vector2,
    targetShip: ShipState | null,
    targetMissile: ProjectileState | null = null,
    ewJammed = false,
  ): void {
    this.weapons.fireWeapon(ship, turret, targetPos, targetShip, targetMissile, ewJammed);
  }

  private updateBeam(channel: BeamChannel, aimed: boolean): void {
    this.beamLaserSystem.updateBeam(channel, aimed);
  }

  private updateProjectiles(dt: number, aliveShips: ShipState[]): void {
    this.projectileEngine.updateProjectiles(
      dt,
      aliveShips,
      this.previousPositions,
      this.mapObstacles,
      this.intelEnabled ? this.teamIntel : undefined,
      this.tickCount,
      this.opCounters,
    );
  }
}
