import { createHash } from "node:crypto";
import { Worker as NodeWorker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FleetBreakdown } from "../src/engine/fleetBreakdown";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { ClientCombatSimulation } from "../src/engine/simulation";
import { SimulationWorkerClient } from "../src/engine/simulationWorkerClient";
import { SimulationWorkerHost } from "../src/engine/simulationWorkerHost";
import type {
  SimulationWorkerConfig,
  SimulationWorkerRequest,
  SimulationWorkerResponse,
} from "../src/engine/simulationWorkerMessages";
import {
  acknowledgeSimulationSnapshotEvents,
  appendSimulationSnapshotEvent,
  createSimulationSnapshotBuffer,
  EVENT_BYTE_OFFSET,
  EVENT_STRIDE,
  EventFlags,
  EventType,
  EventWord,
  HEADER_WORDS,
  MAX_WORKER_EVENTS,
  MAX_WORKER_MOUNTS,
  MAX_WORKER_PROJECTILES,
  MAX_WORKER_SHIPS,
  MOUNT_BYTE_OFFSET,
  MOUNT_STRIDE,
  MountWord,
  PROJECTILE_BYTE_OFFSET,
  PROJECTILE_STRIDE,
  ProjectileFlags,
  ProjectileWord,
  packSimulationSnapshot,
  prepareSimulationSnapshotBuffer,
  RenderInterpolationState,
  SHIP_BYTE_OFFSET,
  SHIP_STATE_FLAGS_MASK,
  SHIP_STRIDE,
  ShipFlags,
  ShipWord,
  SIMULATION_SNAPSHOT_BYTE_LENGTH,
  SIMULATION_SNAPSHOT_VERSION,
  SnapshotHeader,
  unpackSimulationSnapshot,
  WORKER_HULL_CLASSES,
  WORKER_WEAPON_TYPES,
} from "../src/engine/simulationWorkerProtocol";

const config: SimulationWorkerConfig = {
  fleets: [0, 1].map((team) => ({
    slots: (["cruiser", "corvette", "missile_frigate"] as const).map((hullClass, index) => ({
      id: `${team}_${index}`,
      hullClass,
      groupId: index + 1,
    })),
    team,
    baseX: team === 0 ? -260 : 260,
    heading: team === 0 ? 0 : Math.PI,
  })),
};

// Run the real host through asynchronous messages and real buffer detachment.
class TransferWorker {
  static instances: TransferWorker[] = [];
  onmessage: ((event: MessageEvent<SimulationWorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  detachedSnapshots = 0;
  snapshots = 0;
  readonly host: SimulationWorkerHost;

  constructor(
    readonly url: URL,
    readonly options: WorkerOptions,
  ) {
    TransferWorker.instances.push(this);
    this.host = new SimulationWorkerHost((message, transfer = []) => {
      const cloned = structuredClone(message, { transfer });
      if (message.type === "SNAPSHOT") {
        this.snapshots++;
        if (message.buffer.byteLength === 0) this.detachedSnapshots++;
      }
      queueMicrotask(() => {
        if (!this.terminated)
          this.onmessage?.({ data: cloned } as MessageEvent<SimulationWorkerResponse>);
      });
    });
  }

  postMessage(message: SimulationWorkerRequest, transfer: ArrayBuffer[] = []): void {
    const cloned = structuredClone(message, { transfer });
    queueMicrotask(() => {
      if (!this.terminated) this.host.receive(cloned);
    });
  }

  terminate(): void {
    this.terminated = true;
    this.host.dispose();
  }
}

function baseline(): ClientCombatSimulation {
  const sim = new ClientCombatSimulation(config.selectedMap);
  for (const fleet of config.fleets)
    for (const ship of buildFleetFromSlots(fleet.slots, fleet.team, fleet.baseX, fleet.heading))
      sim.addShip(ship);
  sim.observer = new FleetBreakdown(sim);
  return sim;
}

function combatHash(sim: ClientCombatSimulation): string {
  // Only pre-existing cosmetic log IDs use Math.random and need normalization.
  return createHash("sha256")
    .update(
      JSON.stringify({
        ships: sim.ships,
        projectiles: sim.projectiles,
        beams: sim.activeBeams,
        obstacles: sim.mapObstacles,
        stats: sim.stats,
        time: sim.timeElapsed,
        winner: sim.winner,
        winnerDeclaredTime: sim.winnerDeclaredTime,
        orders: [...sim.orders],
        log: sim.combatLog.map(({ id: _id, ...event }) => event),
      }),
    )
    .digest("hex");
}

function expectRenderParity(actual: ArrayBuffer, expected: ArrayBuffer): void {
  const actualViews = prepareSimulationSnapshotBuffer(actual);
  const expectedViews = prepareSimulationSnapshotBuffer(expected);
  const header = expected.slice(0, HEADER_WORDS * 4);
  // Publication cadence depends on returned-buffer availability, not combat.
  new Int32Array(header)[SnapshotHeader.snapshotSequence] =
    actualViews.header[SnapshotHeader.snapshotSequence];
  expect(new Uint8Array(actual, 0, HEADER_WORDS * 4)).toEqual(new Uint8Array(header));
  for (const [offset, countWord, stride] of [
    [SHIP_BYTE_OFFSET, SnapshotHeader.shipCount, SHIP_STRIDE],
    [MOUNT_BYTE_OFFSET, SnapshotHeader.mountCount, MOUNT_STRIDE],
    [PROJECTILE_BYTE_OFFSET, SnapshotHeader.projectileCount, PROJECTILE_STRIDE],
  ]) {
    const length = expectedViews.header[countWord] * stride * 4;
    expect(new Uint8Array(actual, offset, length)).toEqual(
      new Uint8Array(expected, offset, length),
    );
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  TransferWorker.instances = [];
});
afterEach(() => {
  for (const worker of TransferWorker.instances) worker.terminate();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("simulation worker host and client", () => {
  it("starts a fresh worker from redeployed survivors with damage and loadouts preserved", async () => {
    vi.stubGlobal("Worker", TransferWorker);
    const previous = baseline();
    previous.ships[0].hullCurrent -= 50;
    previous.ships[0].armorCurrent -= 20;
    previous.ships[0].shieldCurrent = 0;
    previous.ships[1].isAlive = false;
    previous.timeElapsed = 300;
    previous.winner = -1;
    previous.continueBattleWithRemnants();
    const expected = structuredClone(previous.ships);
    const client = new SimulationWorkerClient({
      fleets: [],
      ships: previous.ships,
      crewVeterancy: { 0: "ace", 1: "veteran" },
    });
    await client.ready;
    const authoritative = TransferWorker.instances[0].host.simulation;
    expect(authoritative?.ships).toEqual(expected);
    expect(authoritative?.ships).not.toBe(previous.ships);
    expect(authoritative?.ships[0].hullCurrent).toBe(previous.ships[0].hullMax - 50);
    expect(authoritative?.ships[0].armorCurrent).toBe(previous.ships[0].armorMax - 20);
    expect(authoritative?.ships[0].shieldCurrent).toBe(previous.ships[0].shieldMax);
    expect(authoritative?.crewVeterancy).toEqual({ 0: "ace", 1: "veteran" });
    expect(authoritative?.observer).toBeInstanceOf(FleetBreakdown);
    expect(client.latestSnapshot?.presentation?.winner).toBeNull();
    expect(client.latestSnapshot?.presentation?.combatLog).toEqual([]);
    expect(client.latestSnapshot?.timeElapsed).toBe(0);
    const stepped = client.step(2);
    await vi.runAllTimersAsync();
    expect(await stepped).toBe(2);
    await client.dispose();
  });

  it("toggles commandLayerEnabled on and off via SET_COMMAND_LAYER", async () => {
    vi.stubGlobal("Worker", TransferWorker);
    const client = new SimulationWorkerClient(config);
    await client.ready;
    const authoritative = TransferWorker.instances[0].host.simulation;
    expect(authoritative?.commandLayerEnabled).toBe(false);
    expect(authoritative?.commander).toBeUndefined();
    expect(client.latestSnapshot?.presentation?.activeCommands).toBeUndefined();

    await client.command({ kind: "SET_COMMAND_LAYER", commandLayerEnabled: true });
    expect(authoritative?.commandLayerEnabled).toBe(true);
    expect(authoritative?.commander).toBeDefined();

    const stepped = client.step(2);
    await vi.runAllTimersAsync();
    await stepped;
    expect(authoritative?.getActiveTeamCommands().length).toBeGreaterThan(0);
    expect(client.latestSnapshot?.presentation?.activeCommands?.length).toBeGreaterThan(0);

    await client.command({ kind: "SET_COMMAND_LAYER", commandLayerEnabled: false });
    expect(authoritative?.commandLayerEnabled).toBe(false);
    expect(authoritative?.commands.listActive(authoritative.timeElapsed)).toHaveLength(0);
    expect(client.latestSnapshot?.presentation?.activeCommands).toBeUndefined();
    await client.dispose();
  });
  it("runs the production worker entry on an OS thread with snapshot and event parity", async () => {
    vi.useRealTimers();
    class ThreadWorker {
      onmessage: ((event: MessageEvent<SimulationWorkerResponse>) => void) | null = null;
      onerror: ((event: { message: string }) => void) | null = null;
      onmessageerror: (() => void) | null = null;
      readonly thread = new NodeWorker(
        new URL("./fixtures/simulationWorkerThread.mjs", import.meta.url),
      );
      constructor() {
        this.thread.on("message", (data) =>
          this.onmessage?.({ data } as MessageEvent<SimulationWorkerResponse>),
        );
        this.thread.on("error", (error) => this.onerror?.({ message: error.message }));
        this.thread.on("messageerror", () => this.onmessageerror?.());
      }
      postMessage(message: SimulationWorkerRequest, transfer: ArrayBuffer[]): void {
        this.thread.postMessage(message, transfer);
      }
      terminate(): void {
        void this.thread.terminate();
      }
    }
    vi.stubGlobal("Worker", ThreadWorker);
    const remote = new SimulationWorkerClient(config);
    vi.stubGlobal("Worker", undefined);
    const local = new SimulationWorkerClient(config);
    try {
      await Promise.all([remote.ready, local.ready]);
      const order = { groupId: 1, stance: "brawl", priority: "capitals" } as const;
      await Promise.all([
        remote.command({ kind: "GROUP_ORDER", order }),
        local.command({ kind: "GROUP_ORDER", order }),
      ]);
      expect(await remote.step(180)).toBe(await local.step(180));
      await vi.waitFor(() =>
        expect(remote.latestSnapshot?.views?.header[SnapshotHeader.tick]).toBe(180),
      );
      const actual = remote.latestSnapshot?.views?.buffer;
      const expected = local.latestSnapshot?.views?.buffer;
      if (!actual || !expected) throw new Error("Missing threaded snapshots");
      expectRenderParity(actual, expected);
      expect(remote.drainEvents()).toEqual(local.drainEvents());
    } finally {
      await Promise.all([remote.dispose(), local.dispose()]);
    }
  });

  it("dispatches group policies at tick boundaries and streams transferred snapshots", async () => {
    vi.stubGlobal("Worker", TransferWorker);
    const client = new SimulationWorkerClient(config);
    await client.ready;
    const worker = TransferWorker.instances[0];
    expect(worker.url.pathname).toContain("simulation.worker.ts");
    expect(worker.options).toEqual({ type: "module" });
    expect(client.status).toBe("ready");
    expect(client.latestSnapshot?.shipCount).toBe(6);
    expect(client.drainEvents().filter((event) => event.kind === "AUDIO")).toHaveLength(6);
    await client.command({ kind: "STANCE", groupId: 1, stance: "brawl" });
    await client.command({ kind: "TARGET_PRIORITY", groupId: 1, priority: "capitals" });
    expect(worker.host.simulation?.orders.get(1)).toEqual({
      groupId: 1,
      stance: "brawl",
      priority: "capitals",
    });
    const oldBuffer = client.previousSnapshot?.views?.buffer;
    const stepped = client.step(4);
    await vi.runAllTimersAsync();
    expect(await stepped).toBe(4);
    expect(oldBuffer?.byteLength).toBe(0);
    expect(client.latestSnapshot?.timeElapsed).toBe(4 / 60);
    expect(client.previousSnapshot?.views?.buffer.byteLength).toBe(SIMULATION_SNAPSHOT_BYTE_LENGTH);
    expect(client.previousSnapshot?.views?.header[SnapshotHeader.tick]).toBe(3);
    expect(client.latestSnapshot?.views?.header[SnapshotHeader.tick]).toBe(4);
    expect(client.latestSnapshot?.views?.header[SnapshotHeader.lastCommandSequence]).toBe(2);
    expect(worker.snapshots).toBe(5);
    expect(worker.detachedSnapshots).toBe(worker.snapshots);
    await client.dispose();
    expect(client.status).toBe("disposed");
    expect(worker.terminated).toBe(true);
    expect(worker.host.simulation).toBeNull();
  });

  it("matches synchronous authoritative combat bit-for-bit and preserves event order", async () => {
    vi.stubGlobal("Worker", TransferWorker);
    const remote = new SimulationWorkerClient(config);
    await remote.ready;
    vi.stubGlobal("Worker", undefined);
    const local = new SimulationWorkerClient(config);
    await local.ready;
    const reference = baseline();
    expect(local.mode).toBe("synchronous");
    expect(remote.drainEvents()).toEqual(local.drainEvents());
    for (const ticks of [120, 60]) {
      const order = { groupId: 1, stance: "brawl", priority: "nearest" } as const;
      await remote.command({ kind: "GROUP_ORDER", order });
      await local.command({ kind: "GROUP_ORDER", order });
      reference.setGroupOrder(order);
      const advanced = remote.step(ticks);
      await local.step(ticks);
      for (let i = 0; i < ticks; i++) reference.update(1 / 60);
      await vi.runAllTimersAsync();
      await advanced;
      const authoritative = TransferWorker.instances[0].host.simulation;
      if (!authoritative) throw new Error("Missing authoritative worker simulation");
      expect(combatHash(authoritative)).toBe(combatHash(reference));
      const events = remote.drainEvents();
      expect(events).toEqual(local.drainEvents());
      expect(
        events.some((event) => event.kind === "BEAM_FIRE" || event.kind === "PROJECTILE_FIRE"),
      ).toBe(true);
      const sequences = events.map((event) => event.sequence);
      expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
      const buffer = remote.latestSnapshot?.views?.buffer;
      if (!buffer) throw new Error("Missing snapshot");
      // Preserve unused capacity and host stamps, repack active fields from the
      // independent full-precision reference, and compare every backing byte.
      const expected = buffer.slice(0);
      packSimulationSnapshot(reference, expected);
      expect(new Uint8Array(buffer)).toEqual(new Uint8Array(expected));
      expect(new Uint8Array(local.latestSnapshot?.views?.buffer ?? new ArrayBuffer(0))).toEqual(
        new Uint8Array(buffer),
      );
    }
    expect(reference.stats[0].damageDealt + reference.stats[1].damageDealt).toBeGreaterThan(0);
    await remote.dispose();
    await local.dispose();
  });

  it("continues ticks without free buffers and never drops event bursts", async () => {
    const responses: SimulationWorkerResponse[] = [];
    const host = new SimulationWorkerHost((message, transfer = []) => {
      responses.push(structuredClone(message, { transfer }));
    });
    host.receive({ type: "INIT", epoch: 8, config, buffers: [createSimulationSnapshotBuffer()] });
    const initial = responses.find((message) => message.type === "SNAPSHOT");
    if (!initial || initial.type !== "SNAPSHOT") throw new Error("Missing initial snapshot");
    const pos: [number, number] = [10, 20];
    for (let i = 0; i < 300; i++) host.simulation?.onShieldHit?.(pos, i);
    pos[0] = 999;
    host.receive({ type: "STEP", epoch: 8, requestId: 1, ticks: 3 });
    await vi.runAllTimersAsync();
    expect(host.simulation?.timeElapsed).toBe(3 / 60);
    expect(responses.filter((message) => message.type === "SNAPSHOT")).toHaveLength(1);
    const events = responses.flatMap((message) =>
      message.type === "EVENTS" ? message.events : [],
    );
    expect(events.filter((event) => event.kind === "SHIELD_HIT")).toHaveLength(300);
    expect(
      events.find((event) => event.kind === "SHIELD_HIT" && event.pos[0] === 10),
    ).toBeDefined();
    host.receive({ type: "RECYCLE", epoch: 8, buffer: initial.buffer });
    const snapshots = responses.filter((message) => message.type === "SNAPSHOT");
    expect(snapshots).toHaveLength(2);
    expect(prepareSimulationSnapshotBuffer(snapshots[1].buffer).header[SnapshotHeader.tick]).toBe(
      3,
    );
    host.receive({ type: "DISPOSE" });
    expect(responses.at(-1)).toEqual({ type: "DISPOSED" });
  });

  it("rejects invalid commands and stale epochs, and supports construction fallback", async () => {
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("Unsupported worker");
        }
      },
    );
    const client = new SimulationWorkerClient(config);
    await client.ready;
    expect(client.mode).toBe("synchronous");
    await expect(client.step(0)).rejects.toThrow("positive safe integer");
    await expect(
      client.command({ kind: "TARGET_OVERRIDE", shipId: "0_0", targetId: "1_0" }),
    ).rejects.toThrow("not supported");
    expect(await client.step()).toBe(1);
    const responses: SimulationWorkerResponse[] = [];
    const host = new SimulationWorkerHost((message) => responses.push(message), true);
    host.receive({ type: "INIT", epoch: 4, config, buffers: [] });
    host.receive({ type: "STEP", epoch: 3, requestId: 9, ticks: 1 });
    expect(responses.at(-1)).toMatchObject({
      type: "ERROR",
      requestId: 9,
      message: "Stale simulation worker epoch",
    });
    expect(host.simulation?.timeElapsed).toBe(0);
    host.dispose();
    await client.dispose();
    await expect(client.step()).rejects.toThrow("disposed");
  });

  it("cancels in-flight steps and makes disposal idempotent", async () => {
    vi.stubGlobal("Worker", TransferWorker);
    const client = new SimulationWorkerClient(config);
    await client.ready;
    const rejected = expect(client.step(100)).rejects.toThrow("disposed");
    const disposal = client.dispose();
    expect(client.dispose()).toBe(disposal);
    await rejected;
    await disposal;
    await vi.runAllTimersAsync();
    expect(client.latestSnapshot).toBeNull();
    expect(client.previousSnapshot).toBeNull();
    expect(client.drainEvents()).toEqual([]);
    expect(TransferWorker.instances[0].host.simulation).toBeNull();
    await client.dispose();
  });

  it("fails closed on runtime errors without restarting from a render snapshot", async () => {
    vi.stubGlobal("Worker", TransferWorker);
    const client = new SimulationWorkerClient(config);
    await client.ready;
    const rejected = expect(client.step(2)).rejects.toThrow("decoding");
    TransferWorker.instances[0].onmessageerror?.();
    await rejected;
    expect(client.status).toBe("failed");
    expect(TransferWorker.instances[0].terminated).toBe(true);
    await client.dispose();
  });

  it("terminates an unresponsive worker after the graceful shutdown deadline", async () => {
    vi.stubGlobal("Worker", TransferWorker);
    const client = new SimulationWorkerClient(config);
    await client.ready;
    vi.spyOn(TransferWorker.instances[0], "postMessage").mockImplementation(() => {});
    const disposed = client.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    await disposed;
    expect(client.status).toBe("disposed");
    expect(TransferWorker.instances[0].terminated).toBe(true);
  });
});

function mixedSimulation(): ClientCombatSimulation {
  const sim = new ClientCombatSimulation();
  for (const team of [0, 1]) {
    const ships = buildFleetFromSlots(
      WORKER_HULL_CLASSES.map((hullClass, index) => ({
        id: `${team}_${index}`,
        hullClass,
        groupId: index + 1,
      })),
      team,
      team === 0 ? -700 : 700,
      team === 0 ? 0 : Math.PI,
    );
    for (const ship of ships) sim.addShip(ship);
  }
  for (let i = 0; i < sim.ships.length; i++) {
    const ship = sim.ships[i];
    ship.pos = [-1200 + i * 143.7, 0.1 - i * 28.3];
    ship.velocity = [Math.sin(i) * 13.2, Math.cos(i) * -9.7];
    ship.heading = Math.PI / (i + 1);
    ship.hullCurrent -= i * 0.3;
    ship.shieldCurrent -= i * 0.7;
    ship.armorCurrent -= i * 0.9;
    for (let j = 0; j < ship.turrets.length; j++) {
      ship.turrets[j].currentLocalAngle = 0.1 + (j * Math.PI) / 9;
      ship.turrets[j].cooldownTimer = 0.2 + j * 0.07;
      if (j % 2 === 0) ship.turrets[j].lastFiredTime = 3.1 + j;
    }
  }
  sim.ships[1].isDocked = true;
  sim.ships[2].isAlive = false;
  sim.spawnCapitalWrecks(sim.ships[0]);
  sim.timeElapsed = 123.1234567890123;
  sim.projectiles = WORKER_WEAPON_TYPES.map((weaponType, index): ProjectileState => {
    const owner = sim.ships[index];
    const weapon = owner.turrets[0].weapon;
    return {
      id: `shot_${index}`,
      weaponType,
      weapon,
      damage: weapon.damage,
      ownerId: owner.id,
      ownerTeam: owner.team,
      pos: [7.1 + index * 53.9, -index * 17.3],
      velocity: [987.1 - index * 73.4, index * 51.6],
      lifetime: 0.37 + index * 1.1,
      targetId: null,
      hp: 10,
      maxHp: 10,
      isFlakBurst: index % 2 === 0,
    };
  });
  return sim;
}

afterEach(() => vi.unstubAllGlobals());

describe("transferable simulation snapshot protocol", () => {
  it("lays out aligned, contiguous overlapping views on a single backing buffer", () => {
    const buffer = createSimulationSnapshotBuffer();
    const views = prepareSimulationSnapshotBuffer(buffer);
    expect(MAX_WORKER_SHIPS).toBe(2048);
    expect(MAX_WORKER_PROJECTILES).toBe(6144);
    expect(MAX_WORKER_MOUNTS).toBe(32768);
    expect(MAX_WORKER_EVENTS).toBe(1024);
    expect(SIMULATION_SNAPSHOT_VERSION).toBe(3);
    expect(SHIP_STRIDE).toBe(24);
    expect(SIMULATION_SNAPSHOT_BYTE_LENGTH).toBe(983104);
    expect(SHIP_BYTE_OFFSET).toBe(HEADER_WORDS * 4);
    expect(MOUNT_BYTE_OFFSET).toBe(SHIP_BYTE_OFFSET + MAX_WORKER_SHIPS * SHIP_STRIDE * 4);
    expect(PROJECTILE_BYTE_OFFSET).toBe(MOUNT_BYTE_OFFSET + MAX_WORKER_MOUNTS * MOUNT_STRIDE * 4);
    expect(EVENT_BYTE_OFFSET).toBe(
      PROJECTILE_BYTE_OFFSET + MAX_WORKER_PROJECTILES * PROJECTILE_STRIDE * 4,
    );
    expect(buffer.byteLength).toBe(EVENT_BYTE_OFFSET + MAX_WORKER_EVENTS * EVENT_STRIDE * 4);
    expect(buffer.byteLength).toBe(SIMULATION_SNAPSHOT_BYTE_LENGTH);
    for (const view of [
      views.header,
      views.time,
      views.shipsFloat,
      views.shipsInt,
      views.mountsFloat,
      views.mountsInt,
      views.projectilesFloat,
      views.projectilesInt,
      views.eventsFloat,
      views.eventsInt,
      views.eventsTime,
    ]) {
      expect(view.buffer).toBe(buffer);
      expect(view.byteOffset % view.BYTES_PER_ELEMENT).toBe(0);
    }
    expect(views.shipsFloat.byteOffset).toBe(views.shipsInt.byteOffset);
    expect(views.eventsFloat.byteOffset).toBe(views.eventsTime.byteOffset);
    expect(prepareSimulationSnapshotBuffer(buffer)).toBe(views);
  });

  it("round-trips every ship class, all turret spans and projectile types with exact Float32 fidelity", () => {
    const sim = mixedSimulation();
    const before = structuredClone({ ships: sim.ships, projectiles: sim.projectiles });
    const buffer = createSimulationSnapshotBuffer();
    const views = prepareSimulationSnapshotBuffer(buffer);
    views.header[SnapshotHeader.epoch] = 7;
    views.header[SnapshotHeader.snapshotSequence] = 92;
    views.header[SnapshotHeader.tick] = 7387;
    views.header[SnapshotHeader.metadataRevision] = 3;
    views.header[SnapshotHeader.lastCommandSequence] = 19;
    expect(packSimulationSnapshot(sim, buffer).byteLength).toBe(buffer.byteLength);
    const state = new RenderInterpolationState();
    unpackSimulationSnapshot(buffer, state);
    expect(state.views).toBe(views);
    expect(state.shipCount).toBe(sim.ships.length);
    expect(state.projectileCount).toBe(sim.projectiles.length);
    expect(state.timeElapsed).toBe(sim.timeElapsed); // Float64, no quantization.
    expect(views.header[SnapshotHeader.version]).toBe(SIMULATION_SNAPSHOT_VERSION);
    expect(views.header[SnapshotHeader.epoch]).toBe(7);
    expect(views.header[SnapshotHeader.snapshotSequence]).toBe(92);
    expect(views.header[SnapshotHeader.tick]).toBe(7387);
    expect(views.header[SnapshotHeader.metadataRevision]).toBe(3);
    expect(views.header[SnapshotHeader.lastCommandSequence]).toBe(19);
    let mountIndex = 0;
    for (let i = 0; i < sim.ships.length; i++) {
      const ship = sim.ships[i];
      const row = i * SHIP_STRIDE;
      const floatFields = [
        [ShipWord.posX, ship.pos[0]],
        [ShipWord.posY, ship.pos[1]],
        [ShipWord.velX, ship.velocity[0]],
        [ShipWord.velY, ship.velocity[1]],
        [ShipWord.heading, ship.heading],
        [ShipWord.hullCurrent, ship.hullCurrent],
        [ShipWord.hullMax, ship.hullMax],
        [ShipWord.shieldCurrent, ship.shieldCurrent],
        [ShipWord.shieldMax, ship.shieldMax],
        [ShipWord.armorCurrent, ship.armorCurrent],
        [ShipWord.armorMax, ship.armorMax],
      ];
      for (const [offset, value] of floatFields)
        expect(views.shipsFloat[row + offset]).toBe(Math.fround(value));
      expect(views.shipsInt[row + ShipWord.team]).toBe(ship.team);
      expect(WORKER_HULL_CLASSES[views.shipsInt[row + ShipWord.hullClassIndex]]).toBe(
        ship.hullClass,
      );
      expect(views.shipsInt[row + ShipWord.flags] & SHIP_STATE_FLAGS_MASK).toBe(
        (ship.isAlive ? ShipFlags.alive : 0) |
          (ship.isDocked ? ShipFlags.docked : 0) |
          (ship.isDebris ? ShipFlags.debris : 0),
      );
      expect(views.shipsInt[row + ShipWord.mountStart]).toBe(mountIndex);
      expect(views.shipsInt[row + ShipWord.mountCount]).toBe(ship.turrets.length);
      for (const mount of ship.turrets) {
        const offset = mountIndex++ * MOUNT_STRIDE;
        expect(views.mountsFloat[offset + MountWord.angle]).toBe(
          Math.fround(mount.currentLocalAngle),
        );
        expect(views.mountsFloat[offset + MountWord.cooldown]).toBe(
          Math.fround(mount.cooldownTimer),
        );
        expect(views.mountsFloat[offset + MountWord.lastFiredTime]).toBe(
          mount.lastFiredTime === undefined ? Number.NaN : Math.fround(mount.lastFiredTime),
        );
        expect(WORKER_WEAPON_TYPES[views.mountsInt[offset + MountWord.weaponType]]).toBe(
          mount.weapon.weaponType,
        );
      }
    }
    expect(state.mountCount).toBe(mountIndex);
    for (let i = 0; i < sim.projectiles.length; i++) {
      const shot = sim.projectiles[i];
      const row = i * PROJECTILE_STRIDE;
      expect(views.projectilesFloat[row + ProjectileWord.posX]).toBe(Math.fround(shot.pos[0]));
      expect(views.projectilesFloat[row + ProjectileWord.posY]).toBe(Math.fround(shot.pos[1]));
      expect(views.projectilesFloat[row + ProjectileWord.velX]).toBe(Math.fround(shot.velocity[0]));
      expect(views.projectilesFloat[row + ProjectileWord.velY]).toBe(Math.fround(shot.velocity[1]));
      expect(views.projectilesFloat[row + ProjectileWord.lifetime]).toBe(
        Math.fround(shot.lifetime),
      );
      expect(views.projectilesInt[row + ProjectileWord.team]).toBe(shot.ownerTeam);
      expect(WORKER_WEAPON_TYPES[views.projectilesInt[row + ProjectileWord.type]]).toBe(
        shot.weaponType,
      );
      expect(views.projectilesInt[row + ProjectileWord.flags]).toBe(
        shot.isFlakBurst ? ProjectileFlags.flakBurst : 0,
      );
    }
    expect({ ships: sim.ships, projectiles: sim.projectiles }).toEqual(before);
  });

  it("preserves signed zero and representable values, quantizing only the render copy", () => {
    const sim = mixedSimulation();
    sim.ships[0].pos = [-0, 1024.125];
    sim.ships[0].velocity = [0.1, -0.1];
    const buffer = createSimulationSnapshotBuffer();
    packSimulationSnapshot(sim, buffer);
    const state = new RenderInterpolationState();
    unpackSimulationSnapshot(buffer, state);
    const views = prepareSimulationSnapshotBuffer(buffer);
    expect(Object.is(views.shipsFloat[ShipWord.posX], -0)).toBe(true);
    expect(views.shipsFloat[ShipWord.posY]).toBe(1024.125);
    expect(views.shipsFloat[ShipWord.velX]).toBe(Math.fround(0.1));
    expect(views.shipsFloat[ShipWord.velX]).not.toBe(0.1);
    expect(sim.ships[0].velocity[0]).toBe(0.1);
    views.shipsFloat[ShipWord.posY] = 64;
    expect(state.views?.shipsFloat[ShipWord.posY]).toBe(64); // Decode is zero-copy.
    expect(sim.ships[0].pos[1]).toBe(1024.125);
  });

  it("supports maximum capacities and ignores stale rows after the snapshot shrinks", () => {
    const sim = mixedSimulation();
    const ship = sim.ships[0];
    sim.ships = Array(MAX_WORKER_SHIPS).fill(ship);
    sim.projectiles = Array(MAX_WORKER_PROJECTILES).fill(sim.projectiles[0]);
    const buffer = createSimulationSnapshotBuffer();
    const state = new RenderInterpolationState();
    packSimulationSnapshot(sim, buffer);
    unpackSimulationSnapshot(buffer, state);
    expect(state.shipCount).toBe(MAX_WORKER_SHIPS);
    expect(state.projectileCount).toBe(MAX_WORKER_PROJECTILES);
    const views = prepareSimulationSnapshotBuffer(buffer);
    expect(views.shipsFloat[(MAX_WORKER_SHIPS - 1) * SHIP_STRIDE + ShipWord.posX]).toBe(
      Math.fround(ship.pos[0]),
    );
    sim.ships.length = 1;
    sim.projectiles.length = 0;
    packSimulationSnapshot(sim, buffer);
    unpackSimulationSnapshot(buffer, state);
    expect(state.shipCount).toBe(1);
    expect(state.projectileCount).toBe(0);
    expect(state.mountCount).toBe(ship.turrets.length);
    sim.ships.length = 0;
    packSimulationSnapshot(sim, buffer);
    unpackSimulationSnapshot(buffer, state);
    expect(state.shipCount).toBe(0);
    expect(state.mountCount).toBe(0);
    ship.turrets = Array(MAX_WORKER_MOUNTS).fill(ship.turrets[0]);
    sim.ships = [ship];
    packSimulationSnapshot(sim, buffer);
    unpackSimulationSnapshot(buffer, state);
    expect(state.mountCount).toBe(MAX_WORKER_MOUNTS);
    expect(views.mountsFloat[(MAX_WORKER_MOUNTS - 1) * MOUNT_STRIDE + MountWord.angle]).toBe(
      Math.fround(ship.turrets[0].currentLocalAngle),
    );
  });

  it.each(["ships", "projectiles", "mounts"] as const)(
    "rejects overflowing %s without corrupting the last complete snapshot",
    (kind) => {
      const sim = mixedSimulation();
      const buffer = createSimulationSnapshotBuffer();
      packSimulationSnapshot(sim, buffer);
      const before = new Uint8Array(buffer.slice(0));
      if (kind === "ships") sim.ships = Array(MAX_WORKER_SHIPS + 1).fill(sim.ships[0]);
      if (kind === "projectiles")
        sim.projectiles = Array(MAX_WORKER_PROJECTILES + 1).fill(sim.projectiles[0]);
      if (kind === "mounts")
        sim.ships[0].turrets = Array(MAX_WORKER_MOUNTS + 1).fill(sim.ships[0].turrets[0]);
      expect(() => packSimulationSnapshot(sim, buffer)).toThrow(RangeError);
      expect(new Uint8Array(buffer)).toEqual(before);
    },
  );

  it("rebinds views on actual transfer and rejects detached sender buffers", () => {
    const sim = mixedSimulation();
    const buffer = createSimulationSnapshotBuffer();
    packSimulationSnapshot(sim, buffer);
    appendSimulationSnapshotEvent(buffer, EventType.shipExplosion, sim.timeElapsed, 0, 0, 32, 64);
    const senderViews = prepareSimulationSnapshotBuffer(buffer);
    const received = structuredClone(buffer, { transfer: [buffer] });
    expect(buffer.byteLength).toBe(0);
    expect(senderViews.shipsFloat.length).toBe(0);
    expect(() => packSimulationSnapshot(sim, buffer)).toThrow(RangeError);
    const state = new RenderInterpolationState();
    unpackSimulationSnapshot(received, state);
    expect(state.timeElapsed).toBe(sim.timeElapsed);
    expect(state.views?.buffer).toBe(received);
    expect(state.views).not.toBe(senderViews);
    expect(state.eventCount).toBe(1);
    expect(state.views?.eventsInt[EventWord.type]).toBe(EventType.shipExplosion);
    const recycled = structuredClone(received, { transfer: [received] });
    expect(() => unpackSimulationSnapshot(received, state)).toThrow(RangeError);
    packSimulationSnapshot(sim, recycled);
    unpackSimulationSnapshot(recycled, state);
    expect(state.shipCount).toBe(sim.ships.length);
  });

  it("rejects malformed buffers, counts and mount spans before changing the destination", () => {
    const buffer = createSimulationSnapshotBuffer();
    const sim = mixedSimulation();
    packSimulationSnapshot(sim, buffer);
    const state = new RenderInterpolationState();
    unpackSimulationSnapshot(buffer, state);
    const goodViews = state.views;
    expect(() => unpackSimulationSnapshot(new ArrayBuffer(16), state)).toThrow(RangeError);
    const bad = buffer.slice(0);
    const badViews = prepareSimulationSnapshotBuffer(bad);
    for (const [field, value] of [
      [SnapshotHeader.version, 100],
      [SnapshotHeader.byteLength, 0],
      [SnapshotHeader.shipCount, -1],
      [SnapshotHeader.shipCount, MAX_WORKER_SHIPS + 1],
      [SnapshotHeader.projectileCount, MAX_WORKER_PROJECTILES + 1],
      [SnapshotHeader.mountCount, MAX_WORKER_MOUNTS + 1],
      [SnapshotHeader.eventCount, MAX_WORKER_EVENTS + 1],
      [SnapshotHeader.eventHead, MAX_WORKER_EVENTS],
    ]) {
      const original = badViews.header[field];
      badViews.header[field] = value;
      expect(() => unpackSimulationSnapshot(bad, state)).toThrow(RangeError);
      expect(state.views).toBe(goodViews);
      badViews.header[field] = original;
    }
    badViews.shipsInt[ShipWord.mountStart] = state.mountCount;
    expect(() => unpackSimulationSnapshot(bad, state)).toThrow(RangeError);
    expect(state.views).toBe(goodViews);
  });

  it("reuses buffers, all views and the result object across 400-ship hot-path publications", () => {
    const sim = mixedSimulation();
    sim.ships = Array(400).fill(sim.ships[0]);
    sim.projectiles = Array(300).fill(sim.projectiles[0]);
    const buffer = createSimulationSnapshotBuffer();
    const state = new RenderInterpolationState();
    const result = packSimulationSnapshot(sim, buffer);
    unpackSimulationSnapshot(buffer, state);
    const views = state.views;
    const allocations = vi.fn(() => {
      throw new Error("Unexpected hot-path allocation");
    });
    for (const name of ["ArrayBuffer", "Float32Array", "Float64Array", "Int32Array"])
      vi.stubGlobal(name, allocations);
    let reused = true;
    for (let i = 0; i < 1000; i++) {
      reused = reused && packSimulationSnapshot(sim, buffer) === result;
      appendSimulationSnapshotEvent(buffer, EventType.hit, i / 60, 0, 0, i, -i);
      acknowledgeSimulationSnapshotEvents(buffer, i + 1);
      unpackSimulationSnapshot(buffer, state);
      reused = reused && state.views === views;
    }
    vi.unstubAllGlobals();
    expect(allocations).not.toHaveBeenCalled();
    expect(reused).toBe(true);
    expect(prepareSimulationSnapshotBuffer(buffer)).toBe(views);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("leaves authoritative combat parity and synchronous callbacks unchanged", () => {
    function battle(): ClientCombatSimulation {
      const sim = new ClientCombatSimulation();
      for (const team of [0, 1])
        for (const ship of buildFleetFromSlots(
          [{ id: "cruiser", hullClass: "cruiser", groupId: 1 }],
          team,
          team === 0 ? -400 : 400,
          team === 0 ? 0 : Math.PI,
        ))
          sim.addShip(ship);
      return sim;
    }
    const reference = battle();
    const observed = battle();
    const buffer = createSimulationSnapshotBuffer();
    const state = new RenderInterpolationState();
    let referenceBeams = 0;
    let observedBeams = 0;
    reference.onBeamFire = () => {
      referenceBeams++;
    };
    observed.onBeamFire = () => {
      observedBeams++;
    };
    const callback = observed.onBeamFire;
    for (let i = 0; i < 12; i++) {
      reference.update(1 / 60);
      observed.update(1 / 60);
      packSimulationSnapshot(observed, buffer);
      unpackSimulationSnapshot(buffer, state);
    }
    expect(observed.ships).toEqual(reference.ships);
    expect(observed.projectiles).toEqual(reference.projectiles);
    expect(observed.activeBeams).toEqual(reference.activeBeams);
    expect(observed.stats).toEqual(reference.stats);
    expect(observed.timeElapsed).toBe(reference.timeElapsed);
    expect(observed.winner).toBe(reference.winner);
    expect(observed.audioEvents).toEqual(reference.audioEvents);
    expect(observed.combatLog.map(({ id: _id, ...entry }) => entry)).toEqual(
      reference.combatLog.map(({ id: _id, ...entry }) => entry),
    );
    expect(observed.onBeamFire).toBe(callback);
    expect(referenceBeams).toBeGreaterThan(0);
    expect(reference.projectiles.length).toBeGreaterThan(0);
    expect(observedBeams).toBe(referenceBeams);
  });
});

describe("snapshot combat event ring", () => {
  it("round-trips event-time impact, shield, explosion and beam scalars independently of packing", () => {
    const sim = mixedSimulation();
    const buffer = createSimulationSnapshotBuffer();
    const time = 12.1234567890123;
    for (const type of [
      EventType.hit,
      EventType.shieldImpact,
      EventType.shipExplosion,
      EventType.beamStrike,
    ])
      expect(
        appendSimulationSnapshotEvent(
          buffer,
          type,
          time,
          2,
          -1,
          19.1,
          -9.7,
          27.3,
          15.9,
          0.3,
          EventFlags.shield | EventFlags.hull,
          Math.PI,
          68,
          1.3,
          -7.1,
        ),
      ).toBe(true);
    sim.ships[2].pos[0] = 999;
    packSimulationSnapshot(sim, buffer);
    packSimulationSnapshot(sim, buffer); // No event consumption or replay production.
    const state = new RenderInterpolationState();
    unpackSimulationSnapshot(buffer, state);
    expect(state.eventCount).toBe(4);
    const views = prepareSimulationSnapshotBuffer(buffer);
    for (let i = 0; i < 4; i++) {
      const row = i * EVENT_STRIDE;
      expect(views.eventsInt[row + EventWord.type]).toBe(i + 1);
      expect(views.eventsInt[row + EventWord.sequence]).toBe(i + 1);
      expect(views.eventsInt[row + EventWord.shipIndex]).toBe(2);
      expect(views.eventsInt[row + EventWord.team]).toBe(-1);
      expect(views.eventsInt[row + EventWord.flags]).toBe(EventFlags.shield | EventFlags.hull);
      for (const [word, value] of [
        [EventWord.posX, 19.1],
        [EventWord.posY, -9.7],
        [EventWord.otherX, 27.3],
        [EventWord.otherY, 15.9],
        [EventWord.magnitude, 0.3],
        [EventWord.heading, Math.PI],
        [EventWord.size, 68],
        [EventWord.velX, 1.3],
        [EventWord.velY, -7.1],
      ])
        expect(views.eventsFloat[row + word]).toBe(Math.fround(value));
      expect(views.eventsTime[(i * EVENT_STRIDE) / 2 + 7]).toBe(time);
    }
  });

  it("wraps in order and applies acknowledgements without overwriting undelivered events", () => {
    const buffer = createSimulationSnapshotBuffer();
    for (let i = 0; i < MAX_WORKER_EVENTS; i++)
      expect(appendSimulationSnapshotEvent(buffer, EventType.hit, i / 60, 0, 0, i, 0)).toBe(true);
    const before = buffer.slice(0);
    expect(appendSimulationSnapshotEvent(buffer, EventType.shipExplosion, 5, 0, 0, 1000, 0)).toBe(
      false,
    );
    expect(new Uint8Array(buffer)).toEqual(new Uint8Array(before));
    acknowledgeSimulationSnapshotEvents(buffer, 192);
    acknowledgeSimulationSnapshotEvents(buffer, 192); // Duplicate ack is harmless.
    for (let i = MAX_WORKER_EVENTS; i < MAX_WORKER_EVENTS + 192; i++)
      expect(appendSimulationSnapshotEvent(buffer, EventType.hit, i / 60, 0, 0, i, 0)).toBe(true);
    const state = new RenderInterpolationState();
    unpackSimulationSnapshot(buffer, state);
    expect(state.eventHead).toBe(192);
    expect(state.eventCount).toBe(MAX_WORKER_EVENTS);
    const views = prepareSimulationSnapshotBuffer(buffer);
    for (let i = 0; i < state.eventCount; i++) {
      const index = (state.eventHead + i) % MAX_WORKER_EVENTS;
      expect(views.eventsInt[index * EVENT_STRIDE + EventWord.sequence]).toBe(193 + i);
      expect(views.eventsFloat[index * EVENT_STRIDE + EventWord.posX]).toBe(192 + i);
    }
    acknowledgeSimulationSnapshotEvents(buffer, MAX_WORKER_EVENTS + 192);
    unpackSimulationSnapshot(buffer, state);
    expect(state.eventCount).toBe(0);
    appendSimulationSnapshotEvent(buffer, EventType.shieldImpact, 8, -1, 1, 0, 0);
    expect(views.eventsInt[state.eventHead * EVENT_STRIDE + EventWord.sequence]).toBe(
      MAX_WORKER_EVENTS + 193,
    );
  });
});
