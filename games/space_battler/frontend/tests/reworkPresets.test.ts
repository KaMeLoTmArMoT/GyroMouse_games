import { describe, expect, it } from "vitest";
import { DEFAULT_ARENA_RADIUS } from "../src/engine/arenaBoundary";
import {
  assembleReworkPreset,
  assembleReworkStressScenario,
  REWORK_PRESETS,
  type ReworkPresetId,
} from "../src/engine/reworkPresets";
import { ClientCombatSimulation } from "../src/engine/simulation";
import {
  createSimulationSnapshotBuffer,
  MAX_WORKER_MOUNTS,
  packSimulationSnapshot,
  SIMULATION_SNAPSHOT_BYTE_LENGTH,
} from "../src/engine/simulationWorkerProtocol";
import { TurretPool } from "../src/engine/turretPool";

const FIXED_STEP = 1 / 60;
const EXPECTED_COUNTS: Record<ReworkPresetId, { total: number; team0: number; team1: number }> = {
  giant_vs_giant: { total: 2, team0: 1, team1: 1 },
  giant_vs_100_mosquitoes: { total: 101, team0: 1, team1: 100 },
  giant_vs_200_mosquitoes: { total: 201, team0: 1, team1: 200 },
  giant_vs_20_bombers: { total: 21, team0: 1, team1: 20 },
  giant_vs_mixed_strike: { total: 179, team0: 1, team1: 178 },
  alien_vs_100_mosquitoes: { total: 101, team0: 1, team1: 100 },
  alien_vs_200_mosquitoes: { total: 201, team0: 1, team1: 200 },
  alien_vs_20_bombers: { total: 21, team0: 1, team1: 20 },
  alien_vs_mixed_strike: { total: 179, team0: 1, team1: 178 },
  mosquito_vs_mosquito: { total: 100, team0: 50, team1: 50 },
  bomber_vs_bomber: { total: 40, team0: 20, team1: 20 },
  mixed_strike_vs_mixed_strike: { total: 128, team0: 64, team1: 64 },
  fleet_vs_fleet: { total: 130, team0: 65, team1: 65 },
};

function runTicksAndSnapshot(preset: ReworkPresetId, seed: number, ticks: number): Uint8Array {
  const sim = new ClientCombatSimulation("empty_void");
  for (const ship of assembleReworkPreset(preset, seed)) {
    expect(sim.addShip(ship)).toBe(true);
  }
  for (let i = 0; i < ticks; i++) {
    sim.update(FIXED_STEP);
  }
  const buffer = createSimulationSnapshotBuffer();
  const { byteLength } = packSimulationSnapshot(sim, buffer);
  expect(byteLength).toBe(SIMULATION_SNAPSHOT_BYTE_LENGTH);
  return new Uint8Array(buffer);
}

describe("rework presets", () => {
  it("exposes all 13 expected preset ids", () => {
    expect(REWORK_PRESETS).toEqual([
      "giant_vs_giant",
      "giant_vs_100_mosquitoes",
      "giant_vs_200_mosquitoes",
      "giant_vs_20_bombers",
      "giant_vs_mixed_strike",
      "alien_vs_100_mosquitoes",
      "alien_vs_200_mosquitoes",
      "alien_vs_20_bombers",
      "alien_vs_mixed_strike",
      "mosquito_vs_mosquito",
      "bomber_vs_bomber",
      "mixed_strike_vs_mixed_strike",
      "fleet_vs_fleet",
    ]);
  });

  for (const preset of REWORK_PRESETS) {
    it(`${preset}: spawns exact counts, fits arena & TurretPool, and is deterministic`, () => {
      const ships = assembleReworkPreset(preset, 42);
      const expected = EXPECTED_COUNTS[preset];

      expect(ships).toHaveLength(expected.total);
      expect(ships.filter((s) => s.team === 0)).toHaveLength(expected.team0);
      expect(ships.filter((s) => s.team === 1)).toHaveLength(expected.team1);

      const pool = new TurretPool(MAX_WORKER_MOUNTS);
      for (const ship of ships) {
        const dist = Math.hypot(ship.pos[0], ship.pos[1]);
        expect(dist + ship.size).toBeLessThan(DEFAULT_ARENA_RADIUS);
        const start = pool.allocate(ship.turrets.length);
        expect(start).not.toBeNull();
      }
      expect(pool.activeCount).toBeLessThanOrEqual(MAX_WORKER_MOUNTS);

      const runA = runTicksAndSnapshot(preset, 42, 60);
      const runB = runTicksAndSnapshot(preset, 42, 60);
      expect(Buffer.from(runA).equals(Buffer.from(runB))).toBe(true);
    });
  }

  it("giant_vs_giant separates giants by ~4680u", () => {
    const [human, alien] = assembleReworkPreset("giant_vs_giant", 42);
    const dist = Math.hypot(alien.pos[0] - human.pos[0], alien.pos[1] - human.pos[1]);
    expect(dist).toBeCloseTo(4680, 5);
  });

  it("giant_vs_100_mosquitoes includes both piloted and drone mosquitoes", () => {
    const ships = assembleReworkPreset("giant_vs_100_mosquitoes", 42);
    const mosquitoes = ships.slice(1);
    const piloted = mosquitoes.filter((s) => Number.isFinite(s.maxLateralG)).length;
    const drones = mosquitoes.filter((s) => !Number.isFinite(s.maxLateralG)).length;
    expect(piloted).toBeGreaterThan(0);
    expect(drones).toBeGreaterThan(0);
    expect(piloted + drones).toBe(100);
  });

  it("giant_vs_mixed_strike spawns 1 giant vs 28 bombers + 150 mosquitoes", () => {
    const ships = assembleReworkPreset("giant_vs_mixed_strike", 42);
    const team0 = ships.filter((s) => s.team === 0);
    const bombers = ships.filter((s) => s.team === 1 && s.id.startsWith("bomber_"));
    const mosquitoes = ships.filter((s) => s.team === 1 && s.id.startsWith("mosquito_"));
    expect(team0).toHaveLength(1);
    expect(bombers).toHaveLength(28);
    expect(mosquitoes).toHaveLength(150);
  });

  it("alien_vs_mixed_strike mirrors 1 Alien giant vs 28 bombers + 150 mosquitoes", () => {
    const ships = assembleReworkPreset("alien_vs_mixed_strike", 42);
    const team0 = ships.filter((s) => s.team === 0);
    const bombers = ships.filter((s) => s.team === 1 && s.id.startsWith("bomber_"));
    const mosquitoes = ships.filter((s) => s.team === 1 && s.id.startsWith("mosquito_"));
    expect(team0).toHaveLength(1);
    expect(team0[0].hullModel).toBe("alien_monolith_giant");
    expect(bombers).toHaveLength(28);
    expect(mosquitoes).toHaveLength(150);
  });

  it("mosquito_vs_mosquito mirrors 50 vs 50 mosquitoes west vs east", () => {
    const ships = assembleReworkPreset("mosquito_vs_mosquito", 42);
    const blue = ships.filter((s) => s.team === 0);
    const red = ships.filter((s) => s.team === 1);
    expect(blue).toHaveLength(50);
    expect(red).toHaveLength(50);
    expect(blue.every((s) => s.pos[0] < 0 && s.heading === 0 && s.hullModel === "mosquito")).toBe(true);
    expect(red.every((s) => s.pos[0] > 0 && s.heading === Math.PI && s.hullModel === "mosquito")).toBe(true);
  });

  it("bomber_vs_bomber mirrors 20 vs 20 torpedo bombers west vs east", () => {
    const ships = assembleReworkPreset("bomber_vs_bomber", 42);
    const blue = ships.filter((s) => s.team === 0);
    const red = ships.filter((s) => s.team === 1);
    expect(blue).toHaveLength(20);
    expect(red).toHaveLength(20);
    expect(blue.every((s) => s.pos[0] < 0 && s.heading === 0 && s.hullModel === "torpedo_bomber")).toBe(true);
    expect(red.every((s) => s.pos[0] > 0 && s.heading === Math.PI && s.hullModel === "torpedo_bomber")).toBe(true);
  });

  it("mixed_strike_vs_mixed_strike mirrors 50 mosquitoes + 14 bombers west vs east", () => {
    const ships = assembleReworkPreset("mixed_strike_vs_mixed_strike", 42);
    const blue = ships.filter((s) => s.team === 0);
    const red = ships.filter((s) => s.team === 1);
    expect(blue.filter((s) => s.hullModel === "mosquito")).toHaveLength(50);
    expect(blue.filter((s) => s.hullModel === "torpedo_bomber")).toHaveLength(14);
    expect(red.filter((s) => s.hullModel === "mosquito")).toHaveLength(50);
    expect(red.filter((s) => s.hullModel === "torpedo_bomber")).toHaveLength(14);
    expect(blue.every((s) => s.pos[0] < 0 && s.heading === 0)).toBe(true);
    expect(red.every((s) => s.pos[0] > 0 && s.heading === Math.PI)).toBe(true);
  });

  it("fleet_vs_fleet separates Human and Alien giants by 4800u with mirrored escort screens", () => {
    const ships = assembleReworkPreset("fleet_vs_fleet", 42);
    const human = ships.find((s) => s.id === "human_giant_0")!;
    const alien = ships.find((s) => s.id === "alien_giant_0")!;
    expect(human.team).toBe(0);
    expect(alien.team).toBe(1);
    expect(human.pos).toEqual([-2400, 0]);
    expect(alien.pos).toEqual([2400, 0]);
    expect(Math.hypot(alien.pos[0] - human.pos[0], alien.pos[1] - human.pos[1])).toBeCloseTo(4800, 5);
    expect(ships.filter((s) => s.team === 0 && s.hullModel === "mosquito")).toHaveLength(50);
    expect(ships.filter((s) => s.team === 0 && s.hullModel === "torpedo_bomber")).toHaveLength(14);
    expect(ships.filter((s) => s.team === 1 && s.hullModel === "mosquito")).toHaveLength(50);
    expect(ships.filter((s) => s.team === 1 && s.hullModel === "torpedo_bomber")).toHaveLength(14);
  });

  it("assembleReworkStressScenario spawns 4 giants + 250 mosquitoes = 498 turrets inside arena", () => {
    const ships = assembleReworkStressScenario(42);
    expect(ships).toHaveLength(254);

    const pool = new TurretPool(MAX_WORKER_MOUNTS);
    for (const ship of ships) {
      const dist = Math.hypot(ship.pos[0], ship.pos[1]);
      expect(dist + ship.size).toBeLessThan(DEFAULT_ARENA_RADIUS);
      expect(pool.allocate(ship.turrets.length)).not.toBeNull();
    }
    expect(pool.activeCount).toBe(498);
  });
});
