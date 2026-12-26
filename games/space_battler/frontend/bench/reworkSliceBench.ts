import { spawn } from "node:child_process";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { configureArena, DEFAULT_ARENA_RADIUS } from "../src/engine/arenaBoundary";
import {
  REWORK_PRESETS,
  type ReworkPresetId,
  assembleReworkPreset,
  assembleReworkStressScenario,
  getReworkPreset,
  reinforcementsDue,
} from "../src/engine/reworkPresets";
import {
  createAlienNoseSniperGiant,
  createCorvette,
  createCruiser,
  createFrigate,
  createHumanBroadsideGiant,
  createMosquito,
  createTorpedoBomber,
} from "../src/engine/reworkProfiles";
import { ClientCombatSimulation, createSimOpCounters } from "../src/engine/simulation";
import { SimulationPresentationMetadataPacker } from "../src/engine/simulationPresentationMetadata";
import {
  createSimulationSnapshotBuffer,
  MAX_WORKER_PROJECTILES,
  packSimulationSnapshot,
} from "../src/engine/simulationWorkerProtocol";
import type { ShipState } from "../src/types/combat";

const FIXED_STEP = 1 / 60;
const STRESS_TICKS = 300; // 5 seconds at 60 Hz
const PROJ_STRESS_WARMUP_TICKS = 60; // 1 second at 60 Hz
const DEFAULT_MAX_TIME_S = 300;
const SAMPLE_TICKS = 30; // 0.5s
const SWING_WINDOW = 40; // 20s in samples
const LEAD_DEADBAND = 0.03;
const DOUBT_BAND = 0.15;
const MIXED_STRIKE_SEEDS = [1, 7, 19, 42, 99];
const DEFAULT_SEEDS = [42];

type PresetArg = ReworkPresetId[] | "all" | "stress" | "proj-stress" | "mega-stress" | "capital-wall";
type OutputFormat = "table" | "json";

interface CliOptions {
  preset: PresetArg;
  seeds: number[] | null;
  maxTime: number;
  format: OutputFormat;
  jobs: number;
  profile: boolean;
  counters: boolean;
  ticks: number | null;
}

interface PresetRunResult {
  preset: ReworkPresetId;
  seed: number;
  winner: string;
  outcome: "win" | "loss" | "timeout";
  timeS: number;
  defShieldPct: number;
  defArmorPct: number;
  defHullPct: number;
  atkAlive: number;
  atkTotal: number;
  leadChanges: number;
  timeInDoubtPct: number;
  maxSwing: number;
  comebackDepth: number;
  lateDecisionPct: number;
  reinforcementsSpawned?: number;
  maxProjectiles?: number;
  hitProjectileCap?: boolean;
}

interface RollupRow {
  group: string;
  runs: number;
  wins: number;
  losses: number;
  timeouts: number;
}

function parseArgs(argv: string[]): CliOptions {
  let preset: PresetArg = "all";
  let seeds: number[] | null = null;
  let maxTime = DEFAULT_MAX_TIME_S;
  let format: OutputFormat = "table";
  let jobs = Math.min(4, Math.max(1, os.cpus().length - 1));
  let profile = false;
  let counters = false;
  let ticks: number | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--profile") {
      profile = true;
    } else if (arg === "--counters") {
      counters = true;
    } else if (arg === "--ticks" && next) {
      const parsed = Number(next);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --ticks "${next}". Expected positive integer.`);
      }
      ticks = parsed;
      i++;
    } else if (arg === "--preset" && next) {
      if (
        next === "all" ||
        next === "stress" ||
        next === "proj-stress" ||
        next === "mega-stress" ||
        next === "capital-wall"
      ) {
        preset = next;
      } else {
        const list = next.split(",").map((s) => s.trim());
        if (list.length === 0 || list.some((p) => !REWORK_PRESETS.includes(p as ReworkPresetId))) {
          throw new Error(
            `Unknown preset "${next}". Valid: ${REWORK_PRESETS.join(", ")}, all, stress, proj-stress, mega-stress, capital-wall`,
          );
        }
        preset = list as ReworkPresetId[];
      }
      i++;
    } else if (arg === "--seeds" && next) {
      const parsed = next.split(",").map((s) => Number(s.trim()));
      if (parsed.length === 0 || parsed.some((n) => !Number.isInteger(n))) {
        throw new Error(`Invalid --seeds "${next}". Expected comma-separated integers.`);
      }
      seeds = parsed;
      i++;
    } else if (arg === "--max-time" && next) {
      const parsed = Number(next);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --max-time "${next}". Expected positive number of seconds.`);
      }
      maxTime = parsed;
      i++;
    } else if (arg === "--format" && next) {
      if (next !== "table" && next !== "json") {
        throw new Error(`Invalid --format "${next}". Expected "table" or "json".`);
      }
      format = next;
      i++;
    } else if (arg === "--jobs" && next) {
      const parsed = Number(next);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --jobs "${next}". Expected positive integer.`);
      }
      jobs = parsed;
      i++;
    } else {
      throw new Error(`Unknown or incomplete argument "${arg}".`);
    }
  }

  return { preset, seeds, maxTime, format, jobs, profile, counters, ticks };
}

function createBenchRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** High-projectile multi-class combat scenario starting inside weapon range (2k-5k active projectiles). */
function assembleProjStressScenario(seed = 42): ShipState[] {
  const rng = createBenchRng(seed);
  const ships: ShipState[] = [];

  // 16 Capitals (8/side: 6 Human Broadside Giants oriented broadside + 2 Alien Giants) + 16 Cruisers (8/side)
  for (let i = 0; i < 6; i++) {
    const y = (i - 2.5) * 340;
    ships.push(createHumanBroadsideGiant(0, [-1400, y], Math.PI / 2, `ps_human_giant_0_${i}`));
    ships.push(createHumanBroadsideGiant(1, [1400, y], -Math.PI / 2, `ps_human_giant_1_${i}`));
  }
  for (let i = 0; i < 2; i++) {
    const y = (i - 0.5) * 760;
    ships.push(createAlienNoseSniperGiant(0, [-1650, y], 0, `ps_alien_giant_0_${i}`));
    ships.push(createAlienNoseSniperGiant(1, [1650, y], Math.PI, `ps_alien_giant_1_${i}`));
  }
  for (let i = 0; i < 8; i++) {
    const y = (i - 3.5) * 240;
    ships.push(createCruiser(0, [-1520, y], 0, `ps_cruiser_0_${i}`));
    ships.push(createCruiser(1, [1520, y], Math.PI, `ps_cruiser_1_${i}`));
  }

  // 24 Frigates (12/side) + 32 Corvettes (16/side: rapid rotary PD + flak screens)
  for (let team = 0; team < 2; team++) {
    const heading = team === 0 ? 0 : Math.PI;
    const fBaseX = team === 0 ? -1180 : 1180;
    for (let i = 0; i < 12; i++) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = fBaseX + (team === 0 ? -col * 120 : col * 120) + (rng() - 0.5) * 25;
      const y = (row - 2.5) * 250 + (rng() - 0.5) * 25;
      ships.push(createFrigate(team, [x, y], heading, `ps_frigate_${team}_${i}`));
    }
    const cBaseX = team === 0 ? -880 : 880;
    for (let i = 0; i < 16; i++) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = cBaseX + (team === 0 ? -col * 110 : col * 110) + (rng() - 0.5) * 25;
      const y = (row - 3.5) * 190 + (rng() - 0.5) * 25;
      ships.push(createCorvette(team, [x, y], heading, `ps_corvette_${team}_${i}`));
    }
  }

  // 240 Torpedo Bombers (120/side) for heavy torpedo/missile saturation (~500+ torps)
  for (let team = 0; team < 2; team++) {
    const baseX = team === 0 ? -1550 : 1550;
    const heading = team === 0 ? 0 : Math.PI;
    for (let i = 0; i < 120; i++) {
      const col = i % 5;
      const row = Math.floor(i / 5);
      const x = baseX + (team === 0 ? -col * 80 : col * 80) + (rng() - 0.5) * 25;
      const y = (row - 11.5) * 85 + (rng() - 0.5) * 25;
      ships.push(createTorpedoBomber(team, [x, y], heading, `ps_bomber_${team}_${i}`));
    }
  }

  // 160 Mosquitoes (80/side) -> 400 total strike craft
  for (let team = 0; team < 2; team++) {
    const baseX = team === 0 ? -680 : 680;
    const heading = team === 0 ? 0 : Math.PI;
    for (let i = 0; i < 80; i++) {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const x = baseX + (team === 0 ? -col * 75 : col * 75) + (rng() - 0.5) * 20;
      const y = (row - 9.5) * 85 + (rng() - 0.5) * 20;
      ships.push(createMosquito(team, [x, y], heading, `ps_mosq_${team}_${i}`, i % 2 === 0));
    }
  }

  return ships;
}

/** 2× proj-stress (~976 ships, ~3,584 turrets): 2 staggered battle lines inside DEFAULT_ARENA_RADIUS = 7000. */
function assembleMegaStressScenario(seed = 42): ShipState[] {
  const rng = createBenchRng(seed);
  const ships: ShipState[] = [];

  for (let team = 0; team < 2; team++) {
    const dir = team === 0 ? -1 : 1;
    const heading = team === 0 ? 0 : Math.PI;
    const broadside = team === 0 ? Math.PI / 2 : -Math.PI / 2;

    // 12 Human Broadside Giants (2 lines of 6)
    for (let i = 0; i < 12; i++) {
      const line = Math.floor(i / 6);
      const slot = i % 6;
      const x = dir * (1600 + line * 520);
      const y = (slot - 2.5) * 420 + (line === 1 ? 210 : 0);
      ships.push(createHumanBroadsideGiant(team, [x, y], broadside, `ms_human_giant_${team}_${i}`));
    }
    // 4 Alien Sniper Giants (2 lines of 2)
    for (let i = 0; i < 4; i++) {
      const line = Math.floor(i / 2);
      const slot = i % 2;
      const x = dir * (2500 + line * 500);
      const y = (slot - 0.5) * 900 + (line === 1 ? 300 : -300);
      ships.push(createAlienNoseSniperGiant(team, [x, y], heading, `ms_alien_giant_${team}_${i}`));
    }
    // 16 Cruisers (2 lines of 8)
    for (let i = 0; i < 16; i++) {
      const line = Math.floor(i / 8);
      const slot = i % 8;
      const x = dir * (1900 + line * 420);
      const y = (slot - 3.5) * 320 + (line === 1 ? 160 : 0);
      ships.push(createCruiser(team, [x, y], heading, `ms_cruiser_${team}_${i}`));
    }
    // 24 Frigates (2 lines of 12)
    for (let i = 0; i < 24; i++) {
      const line = Math.floor(i / 12);
      const slot = i % 12;
      const x = dir * (1240 + line * 220) + (rng() - 0.5) * 25;
      const y = (slot - 5.5) * 240 + (line === 1 ? 120 : 0) + (rng() - 0.5) * 25;
      ships.push(createFrigate(team, [x, y], heading, `ms_frigate_${team}_${i}`));
    }
    // 32 Corvettes (2 lines of 16)
    for (let i = 0; i < 32; i++) {
      const line = Math.floor(i / 16);
      const slot = i % 16;
      const x = dir * (900 + line * 160) + (rng() - 0.5) * 25;
      const y = (slot - 7.5) * 190 + (line === 1 ? 95 : 0) + (rng() - 0.5) * 25;
      ships.push(createCorvette(team, [x, y], heading, `ms_corvette_${team}_${i}`));
    }
    // 240 Torpedo Bombers
    for (let i = 0; i < 240; i++) {
      const col = i % 8;
      const row = Math.floor(i / 8);
      const x = dir * (1400 + col * 85) + (rng() - 0.5) * 25;
      const y = (row - 14.5) * 105 + (rng() - 0.5) * 25;
      ships.push(createTorpedoBomber(team, [x, y], heading, `ms_bomber_${team}_${i}`));
    }
    // 160 Mosquitoes
    for (let i = 0; i < 160; i++) {
      const col = i % 5;
      const row = Math.floor(i / 5);
      const x = dir * (650 + col * 75) + (rng() - 0.5) * 20;
      const y = (row - 15.5) * 95 + (rng() - 0.5) * 20;
      ships.push(createMosquito(team, [x, y], heading, `ms_mosq_${team}_${i}`, i % 2 === 0));
    }
  }

  return ships;
}

/** Capital-heavy wall (~192 ships, ~3,200+ turrets, 0 strike craft) inside DEFAULT_ARENA_RADIUS = 7000. */
function assembleCapitalWallScenario(seed = 42): ShipState[] {
  const rng = createBenchRng(seed);
  const ships: ShipState[] = [];

  for (let team = 0; team < 2; team++) {
    const dir = team === 0 ? -1 : 1;
    const heading = team === 0 ? 0 : Math.PI;
    const broadside = team === 0 ? Math.PI / 2 : -Math.PI / 2;

    // 20 Human Broadside Giants (2 staggered walls of 10)
    for (let i = 0; i < 20; i++) {
      const line = Math.floor(i / 10);
      const slot = i % 10;
      const x = dir * (1450 + line * 520);
      const y = (slot - 4.5) * 380 + (line === 1 ? 190 : 0);
      ships.push(createHumanBroadsideGiant(team, [x, y], broadside, `cw_human_giant_${team}_${i}`));
    }
    // 8 Alien Sniper Giants (2 staggered lines of 4)
    for (let i = 0; i < 8; i++) {
      const line = Math.floor(i / 4);
      const slot = i % 4;
      const x = dir * (2450 + line * 500);
      const y = (slot - 1.5) * 780 + (line === 1 ? 260 : 0);
      ships.push(createAlienNoseSniperGiant(team, [x, y], heading, `cw_alien_giant_${team}_${i}`));
    }
    // 20 Cruisers (2 lines of 10)
    for (let i = 0; i < 20; i++) {
      const line = Math.floor(i / 10);
      const slot = i % 10;
      const x = dir * (1850 + line * 380);
      const y = (slot - 4.5) * 320 + (line === 1 ? 160 : 0);
      ships.push(createCruiser(team, [x, y], heading, `cw_cruiser_${team}_${i}`));
    }
    // 24 Frigates (2 lines of 12)
    for (let i = 0; i < 24; i++) {
      const line = Math.floor(i / 12);
      const slot = i % 12;
      const x = dir * (1150 + line * 220) + (rng() - 0.5) * 20;
      const y = (slot - 5.5) * 260 + (line === 1 ? 130 : 0) + (rng() - 0.5) * 20;
      ships.push(createFrigate(team, [x, y], heading, `cw_frigate_${team}_${i}`));
    }
    // 24 Corvettes (2 lines of 12)
    for (let i = 0; i < 24; i++) {
      const line = Math.floor(i / 12);
      const slot = i % 12;
      const x = dir * (820 + line * 170) + (rng() - 0.5) * 20;
      const y = (slot - 5.5) * 240 + (line === 1 ? 120 : 0) + (rng() - 0.5) * 20;
      ships.push(createCorvette(team, [x, y], heading, `cw_corvette_${team}_${i}`));
    }
  }

  return ships;
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function runStress(
  format: OutputFormat,
  profile: boolean,
  mode: "stress" | "proj-stress" | "mega-stress" | "capital-wall" = "stress",
  counters = false,
  ticks = STRESS_TICKS,
): void {
  configureArena(DEFAULT_ARENA_RADIUS);
  const sim = new ClientCombatSimulation("empty_void");
  const ships =
    mode === "proj-stress"
      ? assembleProjStressScenario(42)
      : mode === "mega-stress"
        ? assembleMegaStressScenario(42)
        : mode === "capital-wall"
          ? assembleCapitalWallScenario(42)
          : assembleReworkStressScenario(42);
  for (const ship of ships) {
    if (!sim.addShip(ship)) throw new Error(`Failed to add ship ${ship.id}`);
  }

  const warmupTicks =
    mode === "proj-stress" || mode === "mega-stress" || mode === "capital-wall"
      ? PROJ_STRESS_WARMUP_TICKS
      : 0;
  for (let i = 0; i < warmupTicks; i++) {
    sim.update(FIXED_STEP);
  }

  const phaseSamples = new Map<string, number[]>();
  const collectProfile =
    profile || mode === "proj-stress" || mode === "mega-stress" || mode === "capital-wall";
  const collectCounters = profile || counters;
  const opCounters = collectCounters ? createSimOpCounters() : undefined;
  if (opCounters) sim.opCounters = opCounters;
  if (collectProfile) {
    sim.onPhaseTiming = (phase, ms) => {
      let arr = phaseSamples.get(phase);
      if (!arr) {
        arr = [];
        phaseSamples.set(phase, arr);
      }
      arr.push(ms);
    };
  }

  const buffer = createSimulationSnapshotBuffer();
  const metadataPacker = collectProfile ? new SimulationPresentationMetadataPacker(false) : null;
  if (metadataPacker) metadataPacker.pack(sim);

  const durations: number[] = [];
  const snapPackDurations: number[] = [];
  const metaPackDurations: number[] = [];
  let sumProjectiles = 0;
  let maxProjectiles = 0;
  let maxMissiles = 0;
  let maxNonMissiles = 0;
  let byteLength = 0;

  for (let i = 0; i < ticks; i++) {
    const start = performance.now();
    sim.update(FIXED_STEP);
    durations.push(performance.now() - start);

    const projCount = sim.projectiles.length;
    sumProjectiles += projCount;
    if (projCount > maxProjectiles) maxProjectiles = projCount;
    if (collectProfile) {
      let missiles = 0;
      for (let p = 0; p < projCount; p++) {
        if (sim.projectiles[p].weaponType === "missile") missiles++;
      }
      if (missiles > maxMissiles) maxMissiles = missiles;
      const nonMissiles = projCount - missiles;
      if (nonMissiles > maxNonMissiles) maxNonMissiles = nonMissiles;

      const ps0 = performance.now();
      byteLength = packSimulationSnapshot(sim, buffer).byteLength;
      snapPackDurations.push(performance.now() - ps0);

      const pm0 = performance.now();
      metadataPacker!.pack(sim);
      metaPackDurations.push(performance.now() - pm0);
    }
  }

  if (!collectProfile) {
    byteLength = packSimulationSnapshot(sim, buffer).byteLength;
  }

  const sorted = [...durations].sort((a, b) => a - b);
  const avg = durations.reduce((acc, v) => acc + v, 0) / durations.length;
  const p95 = percentile(sorted, 0.95);
  const p99 = percentile(sorted, 0.99);
  const max = sorted[sorted.length - 1];
  const avgProjectiles = sumProjectiles / ticks;
  const hitProjectileCap = maxProjectiles >= MAX_WORKER_PROJECTILES;

  const phases: Record<string, { avgMs: number; p95Ms: number; maxMs: number }> = {};
  if (collectProfile) {
    for (const [phase, samples] of phaseSamples) {
      const s = [...samples].sort((a, b) => a - b);
      const pAvg = samples.reduce((acc, v) => acc + v, 0) / samples.length;
      phases[phase] = {
        avgMs: Number(pAvg.toFixed(3)),
        p95Ms: Number(percentile(s, 0.95).toFixed(3)),
        maxMs: Number(s[s.length - 1].toFixed(3)),
      };
    }
  }

  const snapPackAvg =
    snapPackDurations.length > 0
      ? snapPackDurations.reduce((a, v) => a + v, 0) / snapPackDurations.length
      : undefined;
  const metaPackAvg =
    metaPackDurations.length > 0
      ? metaPackDurations.reduce((a, v) => a + v, 0) / metaPackDurations.length
      : undefined;

  if (format === "json") {
    console.log(
      JSON.stringify(
        {
          mode,
          warmupTicks,
          ticks,
          ships: sim.ships.length,
          activeTurrets: sim.turretPool.activeCount,
          byteLength,
          avgMs: Number(avg.toFixed(3)),
          p95Ms: Number(p95.toFixed(3)),
          p99Ms: Number(p99.toFixed(3)),
          maxMs: Number(max.toFixed(3)),
          avgProjectiles: Number(avgProjectiles.toFixed(1)),
          maxProjectiles,
          hitProjectileCap,
          ...(collectProfile
            ? {
                maxMissiles,
                maxNonMissiles,
                snapshotPackAvgMs: Number((snapPackAvg ?? 0).toFixed(3)),
                metadataPackAvgMs: Number((metaPackAvg ?? 0).toFixed(3)),
                phases,
              }
            : {}),
          ...(opCounters ? { opCounters } : {}),
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(
    `reworkSliceBench [${mode}] (${warmupTicks > 0 ? `${warmupTicks} warmup + ` : ""}${ticks} ticks / ${(ticks / 60).toFixed(1)}s @ 60Hz)`,
  );
  console.log(`  ships:          ${sim.ships.length}`);
  console.log(`  activeTurrets:  ${sim.turretPool.activeCount}`);
  console.log(`  byteLength:     ${byteLength}`);
  console.log(`  avg ms/tick:    ${avg.toFixed(3)}`);
  console.log(`  p95 ms/tick:    ${p95.toFixed(3)}`);
  console.log(`  p99 ms/tick:    ${p99.toFixed(3)}`);
  console.log(`  max ms/tick:    ${max.toFixed(3)}`);
  console.log(`  avgProjectiles: ${avgProjectiles.toFixed(1)}`);
  console.log(`  maxProjectiles: ${maxProjectiles}${hitProjectileCap ? " [HIT CAP]" : ""}`);
  if (collectProfile) {
    console.log(`  maxMissiles:    ${maxMissiles} | maxNonMissiles: ${maxNonMissiles}`);
    console.log(
      `  transport/tick: snapshotPack=${(snapPackAvg ?? 0).toFixed(3)} ms | metadataPack=${(metaPackAvg ?? 0).toFixed(3)} ms`,
    );
    console.log("  phases (avg / p95 / max ms):");
    for (const [phase, stat] of Object.entries(phases)) {
      console.log(
        `    ${phase.padEnd(12)} ${stat.avgMs.toFixed(3).padStart(7)} / ${stat.p95Ms.toFixed(3).padStart(7)} / ${stat.maxMs.toFixed(3).padStart(7)}`,
      );
    }
  }
  if (opCounters) {
    console.log("  opCounters (deterministic total):");
    console.log(
      `    gridCellsScanned=${opCounters.gridCellsScanned} candidatesTested=${opCounters.candidatesTested} losChecks=${opCounters.losChecks} missileThreatCalls=${opCounters.missileThreatCalls} projectileHitTests=${opCounters.projectileHitTests}`,
    );
  }
}

function pct(current: number, max: number): number {
  return max > 0 ? Math.max(0, Math.min(100, (current / max) * 100)) : 0;
}

function computeTension(
  shares: number[],
  times: number[],
  outcome: "win" | "loss" | "timeout",
  tEnd: number,
): Pick<PresetRunResult, "leadChanges" | "timeInDoubtPct" | "maxSwing" | "comebackDepth" | "lateDecisionPct"> {
  let leader = 0;
  let leadChanges = 0;
  let tLastFlip = 0;
  let doubt = 0;
  let maxSwing = 0;
  for (let i = 0; i < shares.length; i++) {
    const d = shares[i] - 0.5;
    if (Math.abs(d) < DOUBT_BAND) doubt++;
    if (Math.abs(d) > LEAD_DEADBAND) {
      const side = d > 0 ? 1 : -1;
      if (leader !== 0 && side !== leader) {
        leadChanges++;
        tLastFlip = times[i];
      }
      leader = side;
    }
    if (i >= SWING_WINDOW) maxSwing = Math.max(maxSwing, Math.abs(shares[i] - shares[i - SWING_WINDOW]));
  }
  let comebackDepth = 0;
  if (outcome !== "timeout" && shares.length > 0) {
    const winnerShares = outcome === "win" ? shares : shares.map((s) => 1 - s);
    comebackDepth = Math.max(0, 0.5 - Math.min(...winnerShares));
  }
  // High = the final lead was established late in the match.
  const lateDecisionPct = tEnd > 0 ? (tLastFlip / tEnd) * 100 : 0;
  return {
    leadChanges,
    timeInDoubtPct: shares.length ? (doubt / shares.length) * 100 : 0,
    maxSwing: Number(maxSwing.toFixed(3)),
    comebackDepth: Number(comebackDepth.toFixed(3)),
    lateDecisionPct: Number(lateDecisionPct.toFixed(1)),
  };
}

function runPreset(preset: ReworkPresetId, seed: number, maxTime: number): PresetRunResult {
  configureArena(DEFAULT_ARENA_RADIUS);
  const sim = new ClientCombatSimulation("empty_void");
  const presetConfig = getReworkPreset(preset);
  const reinforcements = presetConfig.reinforcements;
  const maxWaveTime = reinforcements ? reinforcements.waves * reinforcements.intervalS : 0;
  if (reinforcements) {
    sim.hasPendingReinforcements = () => sim.timeElapsed < maxWaveTime;
  }
  const ships = assembleReworkPreset(preset, seed);
  for (const ship of ships) {
    if (!sim.addShip(ship)) throw new Error(`Failed to add ship ${ship.id}`);
  }

  const maxTicks = Math.round(maxTime / FIXED_STEP);
  const scheduledReinforcementsPerSide = reinforcements
    ? reinforcements.waves * reinforcements.perSide
    : 0;
  const atkTotal = ships.filter((s) => s.team === 1).length + scheduledReinforcementsPerSide;
  let team0Alive = ships.filter((s) => s.team === 0).length;
  let team1Alive = ships.filter((s) => s.team === 1).length;
  let reinforcementsSpawned = 0;
  let maxProjectiles = 0;
  const shares: number[] = [];
  const sampleTimes: number[] = [];

  for (let tick = 0; tick < maxTicks; tick++) {
    const prevTimeS = sim.timeElapsed;
    sim.update(FIXED_STEP);
    const due = reinforcementsDue(presetConfig, seed, prevTimeS, sim.timeElapsed);
    for (const ship of due) {
      if (!sim.addShip(ship)) throw new Error(`Failed to add reinforcement ${ship.id}`);
      reinforcementsSpawned++;
    }
    if (sim.projectiles.length > maxProjectiles) maxProjectiles = sim.projectiles.length;
    team0Alive = 0;
    team1Alive = 0;
    let hp0 = 0;
    let hp1 = 0;
    for (const s of sim.ships) {
      if (!s.isAlive || s.isDebris) continue;
      const hp = s.shieldCurrent + s.armorCurrent + s.hullCurrent;
      if (s.team === 0) {
        team0Alive++;
        hp0 += hp;
      } else if (s.team === 1) {
        team1Alive++;
        hp1 += hp;
      }
    }
    if ((tick + 1) % SAMPLE_TICKS === 0 && hp0 + hp1 > 0) {
      shares.push(hp0 / (hp0 + hp1));
      sampleTimes.push(sim.timeElapsed);
    }
    const wavesPending = reinforcements !== undefined && sim.timeElapsed < maxWaveTime;
    if (!wavesPending && (team0Alive === 0 || team1Alive === 0)) break;
  }

  const def = sim.ships.find((s) => s.team === 0 && !s.isDebris);
  const defAlive = Boolean(def?.isAlive);
  const isMirrored =
    preset === "mosquito_vs_mosquito" ||
    preset === "mosquito_warp_waves" ||
    preset === "bomber_vs_bomber" ||
    preset === "mixed_strike_vs_mixed_strike" ||
    preset === "cruiser_vs_cruiser" ||
    preset === "frigate_vs_frigate" ||
    preset === "corvette_vs_corvette" ||
    preset === "giant_frigate_vs_giant_frigate";
  const isFleetVsFleet =
    preset === "giant_vs_giant" || preset === "fleet_vs_fleet" || preset === "fleet_line_battle";
  const defLabel = isMirrored
    ? "Blue"
    : preset === "cruisers_vs_frigates"
      ? "Cruisers"
      : preset === "frigates_vs_corvettes"
        ? "Frigates"
        : preset.startsWith("corvettes_vs_")
          ? "Corvettes"
          : preset.startsWith("alien_")
            ? "Alien"
            : isFleetVsFleet
              ? "Human"
              : "Giant";
  const atkLabel = isMirrored
    ? "Red"
    : preset === "cruisers_vs_frigates"
      ? "Frigates"
      : preset === "frigates_vs_corvettes"
        ? "Corvettes"
        : isFleetVsFleet
          ? "Alien"
          : "Strike";

  let outcome: "win" | "loss" | "timeout" = "timeout";
  let winner = "Timeout";
  if (team0Alive > 0 && team1Alive === 0) {
    outcome = "win";
    winner = defLabel;
  } else if (team0Alive === 0 && team1Alive > 0) {
    outcome = "loss";
    winner = atkLabel;
  }

  const tension = computeTension(shares, sampleTimes, outcome, sim.timeElapsed);

  return {
    preset,
    seed,
    winner,
    outcome,
    timeS: Number(sim.timeElapsed.toFixed(1)),
    defShieldPct: Number((defAlive && def ? pct(def.shieldCurrent, def.shieldMax) : 0).toFixed(1)),
    defArmorPct: Number((defAlive && def ? pct(def.armorCurrent, def.armorMax) : 0).toFixed(1)),
    defHullPct: Number((defAlive && def ? pct(def.hullCurrent, def.hullMax) : 0).toFixed(1)),
    atkAlive: team1Alive,
    atkTotal,
    ...tension,
    ...(reinforcements ? { reinforcementsSpawned } : {}),
    maxProjectiles,
    hitProjectileCap: maxProjectiles >= MAX_WORKER_PROJECTILES,
  };
}

function buildRollup(runs: PresetRunResult[]): RollupRow[] {
  const groups: { group: string; match: (p: ReworkPresetId) => boolean }[] = [
    {
      group: "Human Giant Defending",
      match: (p) =>
        (p.startsWith("giant_vs_") && p !== "giant_vs_giant") ||
        p === "giant_escort_vs_mixed_strike",
    },
    { group: "Alien Giant Defending", match: (p) => p.startsWith("alien_vs_") },
    {
      group: "Giant vs Giant",
      match: (p) => p === "giant_vs_giant" || p === "giant_frigate_vs_giant_frigate",
    },
    {
      group: "Cruiser & Frigate",
      match: (p) =>
        p === "cruiser_vs_cruiser" ||
        p === "cruisers_vs_frigates" ||
        p === "frigate_vs_frigate" ||
        p === "frigates_vs_corvettes",
    },
    {
      group: "Corvette",
      match: (p) =>
        p === "corvette_vs_corvette" ||
        p === "corvettes_vs_80_mosquitoes" ||
        p === "corvettes_vs_16_bombers",
    },
    {
      group: "Fleet vs Fleet",
      match: (p) => p === "fleet_vs_fleet" || p === "fleet_line_battle",
    },
    {
      group: "Mirrored Strike",
      match: (p) =>
        p === "mosquito_vs_mosquito" ||
        p === "mosquito_warp_waves" ||
        p === "bomber_vs_bomber" ||
        p === "mixed_strike_vs_mixed_strike",
    },
  ];

  return groups
    .map(({ group, match }) => {
      const subset = runs.filter((r) => match(r.preset));
      return {
        group,
        runs: subset.length,
        wins: subset.filter((r) => r.outcome === "win").length,
        losses: subset.filter((r) => r.outcome === "loss").length,
        timeouts: subset.filter((r) => r.outcome === "timeout").length,
      };
    })
    .filter((row) => row.runs > 0);
}

function printTensionAverages(runs: PresetRunResult[], pW: number): void {
  console.log("\nTension (avg over seeds)");
  console.log(`${"Preset".padEnd(pW)} | Runs | LdChg | Doubt% | Swing | Comeback | Late%`);
  const byPreset = new Map<string, PresetRunResult[]>();
  for (const r of runs) byPreset.set(r.preset, [...(byPreset.get(r.preset) ?? []), r]);
  const avg = (rs: PresetRunResult[], f: (r: PresetRunResult) => number) =>
    rs.reduce((a, r) => a + f(r), 0) / rs.length;
  for (const [preset, rs] of byPreset) {
    console.log(
      `${preset.padEnd(pW)} | ${String(rs.length).padStart(4)} | ${avg(rs, (r) => r.leadChanges).toFixed(1).padStart(5)} | ${avg(rs, (r) => r.timeInDoubtPct).toFixed(0).padStart(6)} | ${avg(rs, (r) => r.maxSwing).toFixed(2).padStart(5)} | ${avg(rs, (r) => r.comebackDepth).toFixed(2).padStart(8)} | ${avg(rs, (r) => r.lateDecisionPct).toFixed(0).padStart(5)}`,
    );
  }
}

function printTable(runs: PresetRunResult[], rollup: RollupRow[]): void {
  const pW = Math.max(6, ...runs.map((r) => r.preset.length));
  const sep = `${"-".repeat(pW)} | ---- | ------- | ------ | ---------------- | -------- | ----- | ------ | ----- | -------- | -----`;
  console.log(`${"Preset".padEnd(pW)} | Seed | Winner  | Time   | Def SH/AR/HU%    | Atk Left | LdChg | Doubt% | Swing | Comeback | Late%`);
  console.log(sep);
  for (const r of runs) {
    const def = `${r.defShieldPct.toFixed(1)}/${r.defArmorPct.toFixed(1)}/${r.defHullPct.toFixed(1)}%`;
    console.log(
      `${r.preset.padEnd(pW)} | ${String(r.seed).padStart(4)} | ${r.winner.padEnd(7)} | ${`${r.timeS.toFixed(1)}s`.padStart(6)} | ${def.padEnd(16)} | ${`${r.atkAlive}/${r.atkTotal}`.padEnd(8)} | ${String(r.leadChanges).padStart(5)} | ${r.timeInDoubtPct.toFixed(0).padStart(6)} | ${r.maxSwing.toFixed(2).padStart(5)} | ${r.comebackDepth.toFixed(2).padStart(8)} | ${r.lateDecisionPct.toFixed(0).padStart(5)}`,
    );
  }

  printTensionAverages(runs, pW);
  console.log("\nGroup                 | Runs | Wins | Losses | Timeouts");
  console.log("---------------------- | ---- | ---- | ------ | --------");
  for (const row of rollup) {
    console.log(
      `${row.group.padEnd(22)} | ${String(row.runs).padStart(4)} | ${String(row.wins).padStart(4)} | ${String(row.losses).padStart(6)} | ${String(row.timeouts).padStart(8)}`,
    );
  }
}

interface BenchTask {
  preset: ReworkPresetId;
  seed: number;
}

function runTaskInChild(task: BenchTask, maxTime: number): Promise<PresetRunResult> {
  const scriptPath = fileURLToPath(import.meta.url);
  const args = [
    ...process.execArgv,
    scriptPath,
    "--preset",
    task.preset,
    "--seeds",
    String(task.seed),
    "--max-time",
    String(maxTime),
    "--format",
    "json",
    "--jobs",
    "1",
  ];

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`Worker failed for ${task.preset}#${task.seed} (exit ${code}): ${stderr.trim()}`));
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as { runs: PresetRunResult[] };
        if (parsed.runs.length !== 1) {
          throw new Error(`Expected 1 run result, got ${parsed.runs.length}`);
        }
        resolve(parsed.runs[0]);
      } catch (err) {
        reject(new Error(`Failed to parse worker output for ${task.preset}#${task.seed}: ${String(err)}`));
      }
    });
  });
}

async function runTasksParallel(
  tasks: BenchTask[],
  maxTime: number,
  jobs: number,
): Promise<PresetRunResult[]> {
  const results = new Array<PresetRunResult>(tasks.length);
  let nextIdx = 0;
  const workerCount = Math.min(jobs, tasks.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= tasks.length) return;
      results[idx] = await runTaskInChild(tasks[idx], maxTime);
    }
  });

  await Promise.all(workers);
  return results;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (
    opts.preset === "stress" ||
    opts.preset === "proj-stress" ||
    opts.preset === "mega-stress" ||
    opts.preset === "capital-wall"
  ) {
    runStress(opts.format, opts.profile, opts.preset, opts.counters, opts.ticks ?? STRESS_TICKS);
    return;
  }

  const presets: ReworkPresetId[] = opts.preset === "all" ? [...REWORK_PRESETS] : opts.preset;
  const tasks: BenchTask[] = [];
  for (const preset of presets) {
    const seeds = opts.seeds ?? (preset.endsWith("_mixed_strike") ? MIXED_STRIKE_SEEDS : DEFAULT_SEEDS);
    for (const seed of seeds) {
      tasks.push({ preset, seed });
    }
  }

  const runs =
    opts.jobs <= 1 || tasks.length <= 1
      ? tasks.map((task) => runPreset(task.preset, task.seed, opts.maxTime))
      : await runTasksParallel(tasks, opts.maxTime, opts.jobs);

  const rollup = buildRollup(runs);
  if (opts.format === "json") {
    console.log(JSON.stringify({ runs, rollup }, null, 2));
  } else {
    printTable(runs, rollup);
  }
}

void main();
