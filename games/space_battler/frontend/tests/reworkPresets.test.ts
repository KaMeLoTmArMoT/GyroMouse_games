import { describe, expect, it } from "vitest";
import { assembleSimulation } from "../src/App";
import { activeArenaRadius, DEFAULT_ARENA_RADIUS } from "../src/engine/arenaBoundary";
import type { BattleMapId } from "../src/engine/battleMaps";
import {
  assembleReworkPreset,
  assembleReworkStressScenario,
  getPendingReinforcementWaves,
  getReworkPreset,
  REWORK_PRESETS,
  type ReworkPresetId,
  reinforcementsDue,
} from "../src/engine/reworkPresets";
import { ClientCombatSimulation } from "../src/engine/simulation";
import { SimulationWorkerHost } from "../src/engine/simulationWorkerHost";
import {
  createSimulationSnapshotBuffer,
  MAX_WORKER_MOUNTS,
  MAX_WORKER_SHIPS,
  packSimulationSnapshot,
  SIMULATION_SNAPSHOT_BYTE_LENGTH,
} from "../src/engine/simulationWorkerProtocol";
import { TurretPool } from "../src/engine/turretPool";

const FIXED_STEP = 1 / 60;
const EXPECTED_COUNTS: Record<ReworkPresetId, { total: number; team0: number; team1: number }> = {
  giant_vs_giant: { total: 2, team0: 1, team1: 1 },
  giant_vs_100_mosquitoes: { total: 101, team0: 1, team1: 100 },
  giant_vs_200_mosquitoes: { total: 201, team0: 1, team1: 200 },
  giant_vs_20_bombers: { total: 19, team0: 1, team1: 18 },
  giant_vs_mixed_strike: { total: 107, team0: 1, team1: 106 },
  alien_vs_100_mosquitoes: { total: 101, team0: 1, team1: 100 },
  alien_vs_200_mosquitoes: { total: 201, team0: 1, team1: 200 },
  alien_vs_20_bombers: { total: 32, team0: 1, team1: 31 },
  alien_vs_mixed_strike: { total: 113, team0: 1, team1: 112 },
  cruiser_vs_cruiser: { total: 4, team0: 2, team1: 2 },
  cruisers_vs_frigates: { total: 7, team0: 2, team1: 5 },
  fleet_line_battle: { total: 14, team0: 7, team1: 7 },
  frigate_vs_frigate: { total: 8, team0: 4, team1: 4 },
  frigates_vs_corvettes: { total: 8, team0: 2, team1: 6 },
  giant_frigate_vs_giant_frigate: { total: 6, team0: 3, team1: 3 },
  corvette_vs_corvette: { total: 12, team0: 6, team1: 6 },
  corvettes_vs_80_mosquitoes: { total: 86, team0: 6, team1: 80 },
  corvettes_vs_16_bombers: { total: 20, team0: 4, team1: 16 },
  giant_escort_vs_mixed_strike: { total: 170, team0: 4, team1: 166 },
  mosquito_vs_mosquito: { total: 100, team0: 50, team1: 50 },
  mosquito_warp_waves: { total: 600, team0: 300, team1: 300 },
  bomber_vs_bomber: { total: 40, team0: 20, team1: 20 },
  mixed_strike_vs_mixed_strike: { total: 128, team0: 64, team1: 64 },
  fleet_vs_fleet: { total: 130, team0: 65, team1: 65 },
  carrier_vs_carrier: { total: 34, team0: 17, team1: 17 },
  giant_tender_vs_mixed_strike: { total: 112, team0: 2, team1: 110 },
  capital_warp_waves: { total: 38, team0: 19, team1: 19 },
  dreadnought_armada_vs_carrier_swarm: { total: 465, team0: 205, team1: 260 },
  alien_siege_vs_human_relief_waves: { total: 419, team0: 180, team1: 239 },
  twin_carrier_taskforce_vs_mosquito_tempest: { total: 476, team0: 158, team1: 318 },
  drill_cruiser_frigate_2_3: { total: 10, team0: 5, team1: 5 },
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
  it("exposes all 31 expected preset ids", () => {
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
      "cruiser_vs_cruiser",
      "cruisers_vs_frigates",
      "fleet_line_battle",
      "frigate_vs_frigate",
      "frigates_vs_corvettes",
      "giant_frigate_vs_giant_frigate",
      "corvette_vs_corvette",
      "corvettes_vs_80_mosquitoes",
      "corvettes_vs_16_bombers",
      "giant_escort_vs_mixed_strike",
      "mosquito_vs_mosquito",
      "mosquito_warp_waves",
      "bomber_vs_bomber",
      "mixed_strike_vs_mixed_strike",
      "fleet_vs_fleet",
      "carrier_vs_carrier",
      "giant_tender_vs_mixed_strike",
      "capital_warp_waves",
      "dreadnought_armada_vs_carrier_swarm",
      "alien_siege_vs_human_relief_waves",
      "twin_carrier_taskforce_vs_mosquito_tempest",
      "drill_cruiser_frigate_2_3",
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

  it("giant_vs_mixed_strike spawns 1 giant vs 16 bombers + 90 mosquitoes", () => {
    const ships = assembleReworkPreset("giant_vs_mixed_strike", 42);
    const team0 = ships.filter((s) => s.team === 0);
    const bombers = ships.filter((s) => s.team === 1 && s.id.startsWith("bomber_"));
    const mosquitoes = ships.filter((s) => s.team === 1 && s.id.startsWith("mosquito_"));
    expect(team0).toHaveLength(1);
    expect(bombers).toHaveLength(16);
    expect(mosquitoes).toHaveLength(90);
  });

  it("alien_vs_mixed_strike mirrors 1 Alien giant vs 22 bombers + 90 mosquitoes", () => {
    const ships = assembleReworkPreset("alien_vs_mixed_strike", 42);
    const team0 = ships.filter((s) => s.team === 0);
    const bombers = ships.filter((s) => s.team === 1 && s.id.startsWith("bomber_"));
    const mosquitoes = ships.filter((s) => s.team === 1 && s.id.startsWith("mosquito_"));
    expect(team0).toHaveLength(1);
    expect(team0[0].hullModel).toBe("alien_monolith_giant");
    expect(bombers).toHaveLength(22);
    expect(mosquitoes).toHaveLength(90);
  });

  it("cruiser presets spawn exact hullModels, equal cost, and escorts abreast/behind Giant", () => {
    const duel = assembleReworkPreset("cruiser_vs_cruiser", 42);
    expect(duel.filter((s) => s.team === 0 && s.hullModel === "cruiser")).toHaveLength(2);
    expect(duel.filter((s) => s.team === 1 && s.hullModel === "cruiser")).toHaveLength(2);
    expect(duel.filter((s) => s.team === 0).every((s) => s.turrets.length === 8)).toBe(true);
    expect(duel.filter((s) => s.team === 1).every((s) => s.turrets.length === 8)).toBe(true);

    const vsFrig = assembleReworkPreset("cruisers_vs_frigates", 42);
    const blueCost = vsFrig.filter((s) => s.team === 0).reduce((sum, s) => sum + s.cost, 0);
    const redCost = vsFrig.filter((s) => s.team === 1).reduce((sum, s) => sum + s.cost, 0);
    expect(blueCost).toBe(12000);
    expect(redCost).toBe(12000);

    const line = assembleReworkPreset("fleet_line_battle", 42);
    const humanGiant = line.find((s) => s.id === "human_giant_0")!;
    const alienGiant = line.find((s) => s.id === "alien_giant_0")!;
    for (const s of line.filter((x) => x.team === 0 && x.id !== humanGiant.id)) {
      expect(s.pos[0]).toBeLessThanOrEqual(humanGiant.pos[0]);
    }
    for (const s of line.filter((x) => x.team === 1 && x.id !== alienGiant.id)) {
      expect(s.pos[0]).toBeGreaterThanOrEqual(alienGiant.pos[0]);
    }
  });

  it("corvette presets spawn exact corvette hullModel counts and turret layouts", () => {
    const duel = assembleReworkPreset("corvette_vs_corvette", 42);
    expect(duel.filter((s) => s.team === 0 && s.hullModel === "corvette")).toHaveLength(6);
    expect(duel.filter((s) => s.team === 1 && s.hullModel === "corvette")).toHaveLength(6);
    expect(duel.every((s) => s.turrets.length === 3)).toBe(true);

    const vsMosq = assembleReworkPreset("corvettes_vs_80_mosquitoes", 42);
    expect(vsMosq.filter((s) => s.team === 0 && s.hullModel === "corvette")).toHaveLength(6);
    expect(vsMosq.filter((s) => s.team === 1 && s.hullModel === "mosquito")).toHaveLength(80);

    const vsBomb = assembleReworkPreset("corvettes_vs_16_bombers", 42);
    expect(vsBomb.filter((s) => s.team === 0 && s.hullModel === "corvette")).toHaveLength(4);
    expect(vsBomb.filter((s) => s.team === 1 && s.hullModel === "torpedo_bomber")).toHaveLength(16);

    const escort = assembleReworkPreset("giant_escort_vs_mixed_strike", 42);
    expect(escort.filter((s) => s.team === 0 && s.hullModel === "human_obereg_giant")).toHaveLength(
      1,
    );
    expect(escort.filter((s) => s.team === 0 && s.hullModel === "corvette")).toHaveLength(3);
    expect(escort.filter((s) => s.team === 1 && s.hullModel === "mosquito")).toHaveLength(130);
    expect(escort.filter((s) => s.team === 1 && s.hullModel === "torpedo_bomber")).toHaveLength(36);
  });

  it("mosquito_vs_mosquito mirrors 50 vs 50 mosquitoes west vs east", () => {
    const ships = assembleReworkPreset("mosquito_vs_mosquito", 42);
    const blue = ships.filter((s) => s.team === 0);
    const red = ships.filter((s) => s.team === 1);
    expect(blue).toHaveLength(50);
    expect(red).toHaveLength(50);
    expect(blue.every((s) => s.pos[0] < 0 && s.heading === 0 && s.hullModel === "mosquito")).toBe(
      true,
    );
    expect(
      red.every((s) => s.pos[0] > 0 && s.heading === Math.PI && s.hullModel === "mosquito"),
    ).toBe(true);
  });

  it("bomber_vs_bomber mirrors 20 vs 20 torpedo bombers west vs east", () => {
    const ships = assembleReworkPreset("bomber_vs_bomber", 42);
    const blue = ships.filter((s) => s.team === 0);
    const red = ships.filter((s) => s.team === 1);
    expect(blue).toHaveLength(20);
    expect(red).toHaveLength(20);
    expect(
      blue.every((s) => s.pos[0] < 0 && s.heading === 0 && s.hullModel === "torpedo_bomber"),
    ).toBe(true);
    expect(
      red.every((s) => s.pos[0] > 0 && s.heading === Math.PI && s.hullModel === "torpedo_bomber"),
    ).toBe(true);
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
    expect(Math.hypot(alien.pos[0] - human.pos[0], alien.pos[1] - human.pos[1])).toBeCloseTo(
      4800,
      5,
    );
    expect(ships.filter((s) => s.team === 0 && s.hullModel === "mosquito")).toHaveLength(50);
    expect(ships.filter((s) => s.team === 0 && s.hullModel === "torpedo_bomber")).toHaveLength(14);
    expect(ships.filter((s) => s.team === 1 && s.hullModel === "mosquito")).toHaveLength(50);
    expect(ships.filter((s) => s.team === 1 && s.hullModel === "torpedo_bomber")).toHaveLength(14);

    // 3 vertical wing bands (top / center / bottom) with gaps > row spacing, mirrored West vs East
    for (const [hullModel, minGap] of [
      ["mosquito", 200],
      ["torpedo_bomber", 280],
    ] as const) {
      const blue = ships.filter((s) => s.team === 0 && s.hullModel === hullModel);
      const red = ships.filter((s) => s.team === 1 && s.hullModel === hullModel);
      const blueYs = blue.map((s) => s.pos[1]).sort((a, b) => a - b);
      const redYs = red.map((s) => s.pos[1]).sort((a, b) => a - b);
      let blueBands = 1;
      for (let i = 1; i < blueYs.length; i++) {
        if (blueYs[i] - blueYs[i - 1] > minGap) blueBands++;
      }
      expect(blueBands).toBe(3);
      expect(redYs).toEqual(blueYs);
      for (let i = 0; i < blue.length; i++) {
        expect(red[i].pos[0]).toBeCloseTo(-blue[i].pos[0], 5);
        expect(red[i].pos[1]).toBeCloseTo(blue[i].pos[1], 5);
      }
    }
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

  it("mosquito_warp_waves fires deterministic reinforcement waves at 60/120/180/240s totaling 1400 ships", () => {
    const preset = getReworkPreset("mosquito_warp_waves");
    expect(preset.reinforcements).toBeDefined();
    const initial = assembleReworkPreset("mosquito_warp_waves", 42);
    const seenIds = new Set(initial.map((s) => s.id));
    expect(seenIds.size).toBe(600);

    // Non-boundary intervals produce nothing
    expect(reinforcementsDue(preset, 42, 0, 59.99)).toHaveLength(0);
    expect(reinforcementsDue(preset, 42, 60, 60.5)).toHaveLength(0);
    expect(reinforcementsDue(preset, 42, 240, 300)).toHaveLength(0);

    let totalReinforcements = 0;
    for (const t of [60, 120, 180, 240]) {
      const waveA = reinforcementsDue(preset, 42, t - 0.1, t);
      const waveB = reinforcementsDue(preset, 42, t - 0.1, t);
      expect(waveA).toHaveLength(200);
      // Team 0 strictly before team 1
      expect(waveA.slice(0, 100).every((s) => s.team === 0)).toBe(true);
      expect(waveA.slice(100).every((s) => s.team === 1)).toBe(true);
      // Deterministic across repeated calls
      expect(waveA.map((s) => [s.id, s.pos[0], s.pos[1], s.heading])).toEqual(
        waveB.map((s) => [s.id, s.pos[0], s.pos[1], s.heading]),
      );
      // Duplicate call at same boundary after crossing fires nothing
      expect(reinforcementsDue(preset, 42, t, t + 0.1)).toHaveLength(0);

      for (const ship of waveA) {
        expect(seenIds.has(ship.id)).toBe(false);
        seenIds.add(ship.id);
        expect(Math.hypot(ship.pos[0], ship.pos[1]) + ship.size).toBeLessThan(DEFAULT_ARENA_RADIUS);
      }
      totalReinforcements += waveA.length;
    }

    expect(totalReinforcements).toBe(800);
    expect(initial.length + totalReinforcements).toBe(1400);
    expect(initial.length + totalReinforcements).toBeLessThanOrEqual(MAX_WORKER_SHIPS);
  });

  it("spawns late reinforcement waves and preview zones inside activeArenaRadius(waveTimeS)", () => {
    const presetIds: ReworkPresetId[] = [
      "mosquito_warp_waves",
      "capital_warp_waves",
      "alien_siege_vs_human_relief_waves",
      "twin_carrier_taskforce_vs_mosquito_tempest",
    ];
    for (const id of presetIds) {
      const preset = getReworkPreset(id);
      const reinforcements = preset.reinforcements!;
      for (let wave = 1; wave <= reinforcements.waves; wave++) {
        const waveTimeS = wave * reinforcements.intervalS;
        const safeRadius = activeArenaRadius(waveTimeS);
        const pending = getPendingReinforcementWaves(preset, 42, waveTimeS - 0.5);
        expect(pending.length).toBeGreaterThan(0);
        for (const zone of pending) {
          expect(Math.hypot(zone.x, zone.y)).toBeLessThan(safeRadius);
        }
        const waveShips = reinforcementsDue(preset, 42, waveTimeS - 0.1, waveTimeS);
        expect(waveShips.length).toBeGreaterThan(0);
        for (const ship of waveShips) {
          expect(Math.hypot(ship.pos[0], ship.pos[1]) + ship.size).toBeLessThan(safeRadius);
        }
      }
    }
  });

  it("defers team victory while reinforcements remain pending and still allows timeout", () => {
    const sim = new ClientCombatSimulation("empty_void");
    const ships = assembleReworkPreset("mosquito_vs_mosquito", 42);
    const blue = ships.find((s) => s.team === 0)!;
    sim.addShip(blue);
    let pending = true;
    sim.hasPendingReinforcements = () => pending;

    sim.timeElapsed = 10;
    sim.update(FIXED_STEP);
    expect(sim.winner).toBeNull();

    // Timeout stalemate is still allowed at 300s even if reinforcements remain pending
    sim.timeElapsed = 300;
    sim.update(FIXED_STEP);
    expect(sim.winner).toBe(-1);

    // Once reinforcements finish, a surviving side wins immediately
    const sim2 = new ClientCombatSimulation("empty_void");
    const freshBlue = assembleReworkPreset("mosquito_vs_mosquito", 42).find((s) => s.team === 0)!;
    sim2.addShip(freshBlue);
    sim2.hasPendingReinforcements = () => pending;
    sim2.timeElapsed = 10;
    sim2.update(FIXED_STEP);
    expect(sim2.winner).toBeNull();
    pending = false;
    sim2.update(FIXED_STEP);
    expect(sim2.winner).toBe(0);
  });

  it.each<{
    mapId: BattleMapId;
    expectedCount: number;
    expectedKind: "asteroid" | "station";
  }>([
    { mapId: "megaboulder", expectedCount: 1, expectedKind: "asteroid" },
    { mapId: "twin_pillars", expectedCount: 2, expectedKind: "asteroid" },
    { mapId: "drifting_field", expectedCount: 8, expectedKind: "asteroid" },
    { mapId: "orbital_station", expectedCount: 1, expectedKind: "station" },
  ])(
    "preserves selectedMap ($mapId) obstacles when assembling a rework preset and initializing worker host",
    ({ mapId, expectedCount, expectedKind }) => {
      const sim = assembleSimulation(
        [],
        [],
        mapId,
        { blue: "pilot", red: "pilot" },
        false,
        "giant_vs_giant",
      );
      expect(sim.selectedMap).toBe(mapId);
      expect(sim.mapObstacles).toHaveLength(expectedCount);
      for (const obstacle of sim.mapObstacles) {
        expect(obstacle.kind).toBe(expectedKind);
        if (expectedKind === "asteroid") {
          expect(typeof obstacle.variantIndex).toBe("number");
        } else {
          expect(obstacle.variantIndex).toBeUndefined();
        }
      }

      const host = new SimulationWorkerHost(() => {}, true);
      try {
        host.receive({
          type: "INIT",
          epoch: 1,
          buffers: [createSimulationSnapshotBuffer()],
          config: {
            selectedMap: sim.selectedMap,
            arenaRadius: DEFAULT_ARENA_RADIUS,
            crewVeterancy: sim.crewVeterancy,
            fleets: [],
            ships: sim.ships,
            orders: [...sim.orders.values()],
            intelEnabled: false,
          },
        });
        expect(host.simulation?.selectedMap).toBe(mapId);
        expect(host.simulation?.mapObstacles).toHaveLength(expectedCount);
        for (const obstacle of host.simulation?.mapObstacles ?? []) {
          expect(obstacle.kind).toBe(expectedKind);
          if (expectedKind === "asteroid") {
            expect(typeof obstacle.variantIndex).toBe("number");
          } else {
            expect(obstacle.variantIndex).toBeUndefined();
          }
        }
      } finally {
        host.dispose();
      }
    },
  );
});
