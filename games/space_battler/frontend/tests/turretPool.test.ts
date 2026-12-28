import { describe, expect, it, vi } from "vitest";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { ClientCombatSimulation } from "../src/engine/simulation";
import { MAX_WORKER_MOUNTS } from "../src/engine/simulationWorkerProtocol";
import { TurretPool } from "../src/engine/turretPool";

describe("TurretPool", () => {
  it("uses MAX_WORKER_MOUNTS = 32768 by default", () => {
    const pool = new TurretPool();
    expect(MAX_WORKER_MOUNTS).toBe(32768);
    expect(pool.capacity).toBe(32768);
    expect(pool.activeCount).toBe(0);
  });

  it("allocates sequential non-overlapping spans and tracks activeCount", () => {
    const pool = new TurretPool();
    expect(pool.allocate(4)).toBe(0);
    expect(pool.activeCount).toBe(4);
    expect(pool.allocate(0)).toBe(4);
    expect(pool.activeCount).toBe(4);
    expect(pool.allocate(12)).toBe(4);
    expect(pool.activeCount).toBe(16);
    expect(pool.allocate(3)).toBe(16);
    expect(pool.activeCount).toBe(19);
  });

  it("accepts exact capacity boundary and rejects overflow without advancing cursor", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pool = new TurretPool();
    expect(pool.canAllocate(32768)).toBe(true);
    expect(pool.allocate(32760)).toBe(0);
    expect(pool.canAllocate(8)).toBe(true);
    expect(pool.canAllocate(9)).toBe(false);
    expect(pool.allocate(8)).toBe(32760);
    expect(pool.activeCount).toBe(32768);
    expect(pool.allocate(1)).toBeNull();
    expect(pool.activeCount).toBe(32768);
    expect(pool.allocate(0)).toBe(32768);
    warnSpy.mockRestore();
  });

  it("resets cursor to 0 between matches", () => {
    const pool = new TurretPool();
    expect(pool.allocate(100)).toBe(0);
    expect(pool.activeCount).toBe(100);
    pool.reset();
    expect(pool.activeCount).toBe(0);
    expect(pool.allocate(50)).toBe(0);
    expect(pool.activeCount).toBe(50);
  });

  it("rejects negative and non-integer counts", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pool = new TurretPool();
    expect(pool.allocate(-1)).toBeNull();
    expect(pool.allocate(1.5)).toBeNull();
    expect(pool.activeCount).toBe(0);
    warnSpy.mockRestore();
  });

  it("assigns turretStartIndex/turretCount in ClientCombatSimulation and rejects full pool spawns", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sim = new ClientCombatSimulation();
    const ships = buildFleetFromSlots(
      [
        { id: "c1", hullClass: "cruiser", groupId: 1 },
        { id: "v1", hullClass: "corvette", groupId: 1 },
      ],
      0,
      -200,
      0,
    );
    expect(sim.addShip(ships[0])).toBe(true);
    expect(ships[0].turretStartIndex).toBe(0);
    expect(ships[0].turretCount).toBe(ships[0].turrets.length);

    expect(sim.addShip(ships[1])).toBe(true);
    expect(ships[1].turretStartIndex).toBe(ships[0].turrets.length);
    expect(ships[1].turretCount).toBe(ships[1].turrets.length);
    expect(sim.turretPool.activeCount).toBe(ships[0].turrets.length + ships[1].turrets.length);

    const overflow = buildFleetFromSlots(
      [{ id: "o1", hullClass: "cruiser", groupId: 1 }],
      0,
      -300,
      0,
    )[0];
    sim.turretPool.allocate(MAX_WORKER_MOUNTS - sim.turretPool.activeCount);
    const countBefore = sim.ships.length;
    expect(sim.addShip(overflow)).toBe(false);
    expect(sim.ships.length).toBe(countBefore);

    sim.continueBattleWithRemnants();
    expect(sim.turretPool.activeCount).toBe(ships[0].turrets.length + ships[1].turrets.length);
    expect(ships[0].turretStartIndex).toBe(0);
    expect(ships[1].turretStartIndex).toBe(ships[0].turrets.length);
    warnSpy.mockRestore();
  });
});
