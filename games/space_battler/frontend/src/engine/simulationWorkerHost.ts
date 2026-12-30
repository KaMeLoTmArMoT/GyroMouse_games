import { configureArena, DEFAULT_ARENA_RADIUS } from "./arenaBoundary";
import { FleetBreakdown } from "./fleetBreakdown";
import { buildFleetFromSlots } from "./fleetBuilder";
import {
  getPendingReinforcementWaves,
  getReworkPreset,
  REWORK_PRESETS,
  type ReworkPreset,
  reinforcementsDue,
} from "./reworkPresets";
import { ClientCombatSimulation } from "./simulation";
import { SimulationPresentationMetadataPacker } from "./simulationPresentationMetadata";
import type {
  SimulationWorkerCommand,
  SimulationWorkerEvent,
  SimulationWorkerEventPayload,
  SimulationWorkerRequest,
  SimulationWorkerResponse,
} from "./simulationWorkerMessages";
import {
  packSimulationSnapshot,
  prepareSimulationSnapshotBuffer,
  SnapshotHeader,
} from "./simulationWorkerProtocol";

/** Shared by the module worker and synchronous headless fallback. The browser
 * host yields after EVERY fixed tick, even for a multi-tick STEP request.
 */
export class SimulationWorkerHost {
  simulation: ClientCombatSimulation | null = null;
  private epoch = 0;
  private tick = 0;
  private snapshotSequence = 0;
  private commandSequence = 0;
  private eventSequence = 0;
  private readonly presentation: SimulationPresentationMetadataPacker;
  private stepDurationMs = 0;
  private events: SimulationWorkerEvent[] = [];
  private buffers: ArrayBuffer[] = [];
  private steps: Array<{ requestId: number; remaining: number }> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private channel: MessageChannel | null = null;
  private scheduled = false;
  private lastPublishAtMs = -1;
  private dirty = false;
  private disposed = false;
  private reworkPreset: ReworkPreset | undefined;
  private reworkSeed = 42;
  private readonly send: (message: SimulationWorkerResponse, transfer?: ArrayBuffer[]) => void;
  private readonly synchronous: boolean;

  constructor(
    send: (message: SimulationWorkerResponse, transfer?: ArrayBuffer[]) => void,
    synchronous = false,
  ) {
    this.send = send;
    this.synchronous = synchronous;
    this.presentation = new SimulationPresentationMetadataPacker(synchronous);
    if (!synchronous && typeof MessageChannel !== "undefined") {
      this.channel = new MessageChannel();
      this.channel.port1.onmessage = () => {
        if (!this.scheduled || this.disposed) return;
        this.scheduled = false;
        try {
          this.advance();
          this.schedule();
        } catch (error) {
          this.fail(error);
        }
      };
    }
  }

  receive(message: SimulationWorkerRequest): void {
    if (this.disposed) return;
    try {
      if (message.type === "DISPOSE") {
        this.dispose();
        this.send({ type: "DISPOSED" });
        return;
      }
      if (message.type === "INIT") {
        if (this.simulation) throw new Error("Simulation worker is already initialized");
        this.epoch = message.epoch;
        this.buffers = message.buffers;
        for (const buffer of this.buffers) prepareSimulationSnapshotBuffer(buffer);
        configureArena(message.config.arenaRadius ?? DEFAULT_ARENA_RADIUS);
        const sim = new ClientCombatSimulation(message.config.selectedMap, {
          intelEnabled: message.config.intelEnabled,
          commandLayerEnabled: message.config.commandLayerEnabled,
          commanderEnabled: message.config.commanderEnabled,
          commanderWave: message.config.commanderWave,
        });
        this.simulation = sim;
        sim.crewVeterancy = { ...message.config.crewVeterancy };
        this.reworkSeed = message.config.reworkSeed ?? 42;
        const presetId = message.config.reworkPresetId
          ? REWORK_PRESETS.find((id) => id === message.config.reworkPresetId)
          : undefined;
        this.reworkPreset = presetId ? getReworkPreset(presetId) : undefined;
        const reinforcements = this.reworkPreset?.reinforcements;
        if (reinforcements) {
          const maxWaveTime = reinforcements.waves * reinforcements.intervalS;
          sim.hasPendingReinforcements = () => sim.timeElapsed < maxWaveTime;
        }
        this.attachEvents(sim);
        for (const fleet of message.config.fleets) {
          for (const ship of buildFleetFromSlots(
            fleet.slots,
            fleet.team,
            fleet.baseX,
            fleet.heading,
            fleet.expandedSpacing,
            sim.mapObstacles,
          ))
            sim.addShip(ship);
        }
        for (const ship of message.config.ships ?? []) sim.addShip(structuredClone(ship));
        sim.observer = new FleetBreakdown(sim);
        for (const order of message.config.orders ?? []) sim.setGroupOrder({ ...order });
        this.dirty = true;
        this.publish();
        this.send({ type: "READY", epoch: this.epoch });
        return;
      }
      if (!this.simulation) throw new Error("Simulation worker is not initialized");
      if (message.epoch !== this.epoch) throw new Error("Stale simulation worker epoch");
      switch (message.type) {
        case "RECYCLE":
          prepareSimulationSnapshotBuffer(message.buffer);
          this.buffers.push(message.buffer);
          this.publish();
          break;
        case "COMMAND":
          this.applyCommand(message.command);
          this.commandSequence = message.requestId;
          this.dirty = true;
          this.publish();
          this.send({
            type: "ACK",
            epoch: this.epoch,
            requestId: message.requestId,
            tick: this.tick,
          });
          break;
        case "STEP":
          if (!Number.isSafeInteger(message.ticks) || message.ticks < 1)
            throw new RangeError("STEP ticks must be a positive safe integer");
          this.steps.push({ requestId: message.requestId, remaining: message.ticks });
          if (this.synchronous) {
            try {
              while (this.steps.length > 0) this.advance();
            } catch (error) {
              this.fail(error);
            }
          } else this.schedule();
          break;
        case "CANCEL_STEPS":
          this.scheduled = false;
          if (this.timer !== null) clearTimeout(this.timer);
          this.timer = null;
          for (const step of this.steps) {
            this.send({
              type: "ACK",
              epoch: this.epoch,
              requestId: step.requestId,
              tick: this.tick,
            });
          }
          this.steps = [];
          this.send({
            type: "ACK",
            epoch: this.epoch,
            requestId: message.requestId,
            tick: this.tick,
          });
          break;
      }
    } catch (error) {
      this.send({
        type: "ERROR",
        epoch: this.epoch,
        ...("requestId" in message ? { requestId: message.requestId } : {}),
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  dispose(): void {
    this.disposed = true;
    this.scheduled = false;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.channel) {
      this.channel.port1.onmessage = null;
      this.channel.port1.close();
      this.channel.port2.close();
      this.channel = null;
    }
    this.steps = [];
    this.events = [];
    this.buffers = [];
    this.reworkPreset = undefined;
    this.simulation = null;
  }

  private applyCommand(command: SimulationWorkerCommand): void {
    const sim = this.simulation;
    if (!sim) return;
    if (command.kind === "TARGET_OVERRIDE")
      throw new Error("Explicit target-ID overrides are not supported by the combat engine");
    if (command.kind === "SET_INTEL") {
      sim.setIntelEnabled(command.intelEnabled);
      return;
    }
    if (command.kind === "SET_COMMAND_LAYER") {
      sim.setCommandLayerEnabled(command.commandLayerEnabled);
      return;
    }
    if (command.kind === "GROUP_ORDER") {
      sim.setGroupOrder({ ...command.order });
      return;
    }
    const order = sim.orders.get(command.groupId) ?? {
      groupId: command.groupId,
      priority: "nearest",
      stance: "optimal_range",
    };
    sim.setGroupOrder({
      ...order,
      ...(command.kind === "STANCE" ? { stance: command.stance } : { priority: command.priority }),
    });
  }

  private schedule(): void {
    if (this.disposed || this.scheduled || this.timer !== null || this.steps.length === 0) return;
    if (this.channel) {
      this.scheduled = true;
      this.channel.port2.postMessage(null);
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      try {
        this.advance();
        this.schedule();
      } catch (error) {
        this.fail(error);
      }
    }, 0);
  }

  private advance(): void {
    const step = this.steps[0];
    const sim = this.simulation;
    if (!step || !sim) return;
    if (sim.winner !== -1) {
      this.tick++;
      const prevTimeS = sim.timeElapsed;
      sim.update(1 / 60, (duration) => {
        this.stepDurationMs = duration;
      });
      if (this.reworkPreset?.reinforcements) {
        for (const ship of reinforcementsDue(
          this.reworkPreset,
          this.reworkSeed,
          prevTimeS,
          sim.timeElapsed,
        )) {
          sim.addShip(ship);
        }
      }
      this.dirty = true;
    }
    const remainingAfter = --step.remaining;
    const finished = remainingAfter === 0 || sim.winner === -1;
    const now = performance.now();
    // Coalesce intermediate ticks in multi-tick batches; always publish the last
    // two ticks (for interpolation endpoints), battle end, or every >= 12 ms.
    if (
      finished ||
      remainingAfter <= 1 ||
      this.lastPublishAtMs < 0 ||
      now - this.lastPublishAtMs >= 12
    ) {
      this.publish();
    }
    if (finished) {
      this.steps.shift();
      this.send({ type: "ACK", epoch: this.epoch, requestId: step.requestId, tick: this.tick });
    }
  }

  private fail(error: unknown): void {
    // A tick/pack failure may leave partially advanced authoritative state.
    // Both transports stop instead of continuing or reconstructing from Float32.
    this.dispose();
    this.send({
      type: "ERROR",
      epoch: this.epoch,
      message: error instanceof Error ? error.message : String(error),
    });
  }

  private publish(): void {
    // Reliable events have independent ownership: snapshot starvation/coalescing
    // cannot lose a whole-tick burst larger than the codec's event ring.
    if (this.events.length > 0) {
      const events = this.events;
      this.events = [];
      this.send({ type: "EVENTS", epoch: this.epoch, events });
    }
    this.simulation?.drainAudioEvents();
    if (!this.dirty || !this.simulation || this.buffers.length === 0) return;
    const buffer = this.buffers.pop();
    if (!buffer) return;
    const { header } = prepareSimulationSnapshotBuffer(buffer);
    header[SnapshotHeader.epoch] = this.epoch;
    header[SnapshotHeader.snapshotSequence] = ++this.snapshotSequence;
    header[SnapshotHeader.tick] = this.tick;
    header[SnapshotHeader.lastCommandSequence] = this.commandSequence;
    header[SnapshotHeader.nextEventSequence] = this.eventSequence + 1;
    const { byteLength } = packSimulationSnapshot(this.simulation, buffer);
    this.dirty = false;
    this.lastPublishAtMs = performance.now();
    this.send(
      {
        type: "SNAPSHOT",
        epoch: this.epoch,
        buffer,
        byteLength,
        presentation: this.presentation.pack(
          this.simulation,
          this.reworkPreset?.reinforcements
            ? getPendingReinforcementWaves(
                this.reworkPreset,
                this.reworkSeed,
                this.simulation.timeElapsed,
              )
            : undefined,
        ),
        stepDurationMs: this.stepDurationMs,
        sentAtMs: performance.timeOrigin + performance.now(),
      },
      [buffer],
    );
  }

  private emit(payload: SimulationWorkerEventPayload): void {
    this.events.push({
      ...payload,
      epoch: this.epoch,
      sequence: ++this.eventSequence,
      tick: this.tick,
      time: this.simulation?.timeElapsed ?? 0,
    });
  }

  private attachEvents(sim: ClientCombatSimulation): void {
    sim.onAudioEvent = (event) =>
      this.emit({ kind: "AUDIO", event: { ...event, pos: [...event.pos] } });
    sim.onProjectileFire = (weaponType, pos) =>
      this.emit({ kind: "PROJECTILE_FIRE", weaponType, pos: [...pos] });
    sim.onShieldHit = (pos, intensity) =>
      this.emit({ kind: "SHIELD_HIT", pos: [...pos], intensity });
    sim.onWeaponImpact = (ship, origin, shield, armor, hull) =>
      this.emit({
        kind: "WEAPON_IMPACT",
        shipId: ship.id,
        pos: [...ship.pos],
        origin: [...origin],
        shield,
        armor,
        hull,
      });
    sim.onShipDestroyed = (ship) =>
      this.emit({
        kind: "SHIP_DESTROYED",
        shipId: ship.id,
        pos: [...ship.pos],
        velocity: [...ship.velocity],
        heading: ship.heading,
        size: ship.size,
        team: ship.team,
      });
    sim.onVictory = (winnerTeam) => this.emit({ kind: "VICTORY", winnerTeam });
    sim.onBeamFire = (from, to, color, width, team, channeled = false) =>
      this.emit({ kind: "BEAM_FIRE", from: [...from], to: [...to], color, width, team, channeled });
    sim.onFlakBurst = (pos, radius, team) =>
      this.emit({ kind: "FLAK_BURST", pos: [...pos], radius, team });
  }
}
