import type {
  ProjectileState,
  ShipState,
  SubsystemKey,
  SubsystemState,
  TargetPriority,
  Vector2,
} from "../types/combat";
import { carrierFabricationProgress } from "./carrierHangar";
import { FleetBreakdown } from "./fleetBreakdown";
import type { PendingWarpWave } from "./reworkPresets";
import type { ShieldHavenLease } from "./shieldHaven";
import type { ClientCombatSimulation, FighterWingVisual } from "./simulation";
import type { FleetDirective, GroupRole, GroupTaskState } from "./teamCommandLayer";

export interface CommandOverlayEntry {
  team: number;
  groupId: number;
  focusTargetId: string | null;
  waypoint: Vector2 | null;
  retreatPoint: Vector2 | null;
  role?: GroupRole;
  directive?: FleetDirective;
  priority?: TargetPriority;
  taskState?: GroupTaskState;
}

export interface ShipDynamicState {
  fighterPhase: ShipState["fighterPhase"];
  havenState: ShipState["havenState"];
  havenParentId: ShipState["havenParentId"];
  havenSlotId: ShipState["havenSlotId"];
  safeHavenId: ShipState["safeHavenId"];
  navigationTargetId: ShipState["navigationTargetId"];
  maneuverTargetId: ShipState["maneuverTargetId"];
  dogfightTargetId: ShipState["dogfightTargetId"];
  capitalManeuver: ShipState["capitalManeuver"];
  escapeUntil: ShipState["escapeUntil"];
  shieldDelayTimer: number;
  shieldOfflineTimer: ShipState["shieldOfflineTimer"];
  carrierRecovering: ShipState["carrierRecovering"];
  hangarTurnaroundUntil: ShipState["hangarTurnaroundUntil"];
  hangarLaunchAt: ShipState["hangarLaunchAt"];
  debrisLifetime: ShipState["debrisLifetime"];
  reactorDetonated: ShipState["reactorDetonated"];
  flagshipId: ShipState["flagshipId"];
  broadsideCycle?: ShipState["broadsideCycle"];
  armorSectors?: ShipState["armorSectors"];
  subsystems?: ShipState["subsystems"];
}

export interface MissileDynamicState {
  index: number;
  targetId: string | null;
  hp: number;
  maxHp: number;
}

export interface SimulationPresentationMetadata {
  shipIds: string[];
  projectileIds: string[];
  newShips: ShipState[];
  newProjectiles: ProjectileState[];
  shipState: ShipDynamicState[];
  turretTargetIds: Array<string | null>;
  turretTargetKinds: Uint8Array;
  missileState: MissileDynamicState[];
  activeBeams: ClientCombatSimulation["activeBeams"];
  wings: FighterWingVisual[];
  leases: ShieldHavenLease[];
  winner: number | null;
  winnerDeclaredTime: number | null;
  stats: ClientCombatSimulation["stats"];
  combatLog: ClientCombatSimulation["combatLog"];
  rollingDps: [number, number];
  tenderStates: Record<
    string,
    ReturnType<ClientCombatSimulation["harmonicShields"]["getTenderState"]>
  >;
  carrierFabrication: Record<string, ReturnType<typeof carrierFabricationProgress>>;
  fleetBreakdownText?: { team0: string; team1: string; full: string };
  pendingWarpWaves?: PendingWarpWave[];
  activeCommands?: CommandOverlayEntry[];
}

const FLEET_BREAKDOWN_INTERVAL = 15;

function cloneSubsystems(
  subsystems: Record<SubsystemKey, SubsystemState>,
): Record<SubsystemKey, SubsystemState> {
  return {
    reactor: { health: subsystems.reactor.health, repairCap: subsystems.reactor.repairCap },
    crew: { health: subsystems.crew.health, repairCap: subsystems.crew.repairCap },
    mainEngines: {
      health: subsystems.mainEngines.health,
      repairCap: subsystems.mainEngines.repairCap,
    },
    thrusters: { health: subsystems.thrusters.health, repairCap: subsystems.thrusters.repairCap },
    shieldDeflectors: {
      health: subsystems.shieldDeflectors.health,
      repairCap: subsystems.shieldDeflectors.repairCap,
    },
  };
}

export class SimulationPresentationMetadataPacker {
  private ships = new WeakSet<ShipState>();
  private projectiles = new WeakSet<ProjectileState>();
  private readonly cloneForSameThread: boolean;
  private packCount = 0;
  private cachedFleetBreakdown: { team0: string; team1: string; full: string } | undefined;
  private lastWinner: number | null = null;

  constructor(cloneForSameThread = true) {
    this.cloneForSameThread = cloneForSameThread;
  }

  pack(
    sim: ClientCombatSimulation,
    pendingWarpWaves?: PendingWarpWave[],
  ): SimulationPresentationMetadata {
    const ships = sim.ships;
    const projectiles = sim.projectiles;
    const shipCount = ships.length;
    const projCount = projectiles.length;
    const clone = this.cloneForSameThread;

    let totalTurrets = 0;
    for (let i = 0; i < shipCount; i++) totalTurrets += ships[i].turrets.length;

    const shipIds = new Array<string>(shipCount);
    const shipState = new Array<ShipDynamicState>(shipCount);
    const turretTargetIds = new Array<string | null>(totalTurrets);
    const turretTargetKinds = new Uint8Array(totalTurrets);
    const newShips: ShipState[] = [];
    const tenderStates: SimulationPresentationMetadata["tenderStates"] = {};
    const carrierFabrication: SimulationPresentationMetadata["carrierFabrication"] = {};
    const leases: ShieldHavenLease[] = [];

    let turretCursor = 0;
    for (let i = 0; i < shipCount; i++) {
      const ship = ships[i];
      shipIds[i] = ship.id;
      if (!this.ships.has(ship)) {
        this.ships.add(ship);
        newShips.push(clone ? structuredClone(ship) : ship);
      }

      const dynamic: ShipDynamicState = {
        fighterPhase: ship.fighterPhase,
        havenState: ship.havenState,
        havenParentId: ship.havenParentId,
        havenSlotId: ship.havenSlotId,
        safeHavenId: ship.safeHavenId,
        navigationTargetId: ship.navigationTargetId,
        maneuverTargetId: ship.maneuverTargetId,
        dogfightTargetId: ship.dogfightTargetId,
        capitalManeuver: ship.capitalManeuver,
        escapeUntil: ship.escapeUntil,
        shieldDelayTimer: ship.shieldDelayTimer,
        shieldOfflineTimer: ship.shieldOfflineTimer,
        carrierRecovering: ship.carrierRecovering,
        hangarTurnaroundUntil: ship.hangarTurnaroundUntil,
        hangarLaunchAt: ship.hangarLaunchAt,
        debrisLifetime: ship.debrisLifetime,
        reactorDetonated: ship.reactorDetonated,
        flagshipId: ship.flagshipId,
      };
      if (ship.broadsideCycle !== undefined) {
        dynamic.broadsideCycle = clone ? { ...ship.broadsideCycle } : ship.broadsideCycle;
      }
      if (ship.armorSectors !== undefined) {
        const a = ship.armorSectors;
        dynamic.armorSectors = clone
          ? [a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7]]
          : a;
      }
      if (ship.subsystems !== undefined) {
        dynamic.subsystems = clone ? cloneSubsystems(ship.subsystems) : ship.subsystems;
      }
      shipState[i] = dynamic;

      const turrets = ship.turrets;
      for (let j = 0; j < turrets.length; j++) {
        const turret = turrets[j];
        turretTargetIds[turretCursor] = turret.currentTargetId;
        turretTargetKinds[turretCursor] =
          turret.currentTargetKind === "missile" ? 2 : turret.currentTargetKind === "ship" ? 1 : 0;
        turretCursor++;
      }

      if (!ship.isDebris) {
        if (ship.hullClass === "tender") {
          tenderStates[ship.id] = sim.harmonicShields.getTenderState(ship.id, sim.timeElapsed);
        } else if (ship.hullClass === "carrier") {
          carrierFabrication[ship.id] = carrierFabricationProgress(ship, sim.timeElapsed);
        }
      }

      const lease = sim.shieldHaven.getLease(ship.id);
      if (lease) leases.push({ ...lease });
    }

    const projectileIds = new Array<string>(projCount);
    const newProjectiles: ProjectileState[] = [];
    const missileState: MissileDynamicState[] = [];
    for (let i = 0; i < projCount; i++) {
      const projectile = projectiles[i];
      projectileIds[i] = projectile.id;
      if (!this.projectiles.has(projectile)) {
        this.projectiles.add(projectile);
        newProjectiles.push(clone ? structuredClone(projectile) : projectile);
      }
      if (
        projectile.weaponType === "missile" ||
        projectile.hp !== projectile.maxHp ||
        projectile.targetId !== null
      ) {
        missileState.push({
          index: i,
          targetId: projectile.targetId,
          hp: projectile.hp,
          maxHp: projectile.maxHp,
        });
      }
    }

    let fleetBreakdownText: { team0: string; team1: string; full: string } | undefined;
    if (sim.observer instanceof FleetBreakdown) {
      if (
        this.cachedFleetBreakdown === undefined ||
        this.packCount % FLEET_BREAKDOWN_INTERVAL === 0 ||
        sim.winner !== this.lastWinner
      ) {
        this.cachedFleetBreakdown = {
          team0: sim.observer.format(0),
          team1: sim.observer.format(1),
          full: sim.observer.format(),
        };
      }
      fleetBreakdownText = this.cachedFleetBreakdown;
    } else {
      this.cachedFleetBreakdown = undefined;
    }
    this.packCount++;
    this.lastWinner = sim.winner;

    let stats: ClientCombatSimulation["stats"];
    if (clone) {
      const s0 = sim.stats[0];
      const s1 = sim.stats[1];
      stats = {
        0: {
          damageDealt: s0.damageDealt,
          shieldDamageAbsorbed: s0.shieldDamageAbsorbed,
          missilesIntercepted: s0.missilesIntercepted,
          shipsLost: s0.shipsLost,
          recentDamageWindow: s0.recentDamageWindow.map((entry) => ({
            time: entry.time,
            damage: entry.damage,
          })),
        },
        1: {
          damageDealt: s1.damageDealt,
          shieldDamageAbsorbed: s1.shieldDamageAbsorbed,
          missilesIntercepted: s1.missilesIntercepted,
          shipsLost: s1.shipsLost,
          recentDamageWindow: s1.recentDamageWindow.map((entry) => ({
            time: entry.time,
            damage: entry.damage,
          })),
        },
      };
    } else {
      stats = sim.stats;
    }

    const activeBeams = clone
      ? sim.activeBeams.map((beam) => ({
          ...beam,
          from: [beam.from[0], beam.from[1]] as [number, number],
          to: [beam.to[0], beam.to[1]] as [number, number],
        }))
      : sim.activeBeams;

    const combatLog = clone ? sim.combatLog.slice() : sim.combatLog;

    let activeCommands: CommandOverlayEntry[] | undefined;
    if (sim.commandLayerEnabled) {
      const active = sim.commands.listActive(sim.timeElapsed);
      if (active.length > 0) {
        activeCommands = active.map((cmd) => ({
          team: cmd.team,
          groupId: cmd.groupId,
          focusTargetId: cmd.focusTargetId,
          waypoint: cmd.waypoint ? (clone ? [cmd.waypoint[0], cmd.waypoint[1]] : cmd.waypoint) : null,
          retreatPoint: cmd.retreatPoint
            ? clone
              ? [cmd.retreatPoint[0], cmd.retreatPoint[1]]
              : cmd.retreatPoint
            : null,
          role: cmd.role,
          directive: cmd.directive,
          priority: cmd.order.priority,
          taskState: cmd.taskState,
        }));
      }
    }

    return {
      shipIds,
      projectileIds,
      newShips,
      newProjectiles,
      shipState,
      turretTargetIds,
      turretTargetKinds,
      missileState,
      activeBeams,
      wings: sim.getFighterWingVisuals(),
      winner: sim.winner,
      winnerDeclaredTime: sim.winnerDeclaredTime,
      stats,
      combatLog,
      rollingDps: [sim.getRollingDPS(0), sim.getRollingDPS(1)],
      tenderStates,
      carrierFabrication,
      fleetBreakdownText,
      leases,
      pendingWarpWaves:
        pendingWarpWaves && pendingWarpWaves.length > 0
          ? clone
            ? pendingWarpWaves.map((w) => ({ ...w }))
            : pendingWarpWaves
          : undefined,
      activeCommands,
    };
  }
}
