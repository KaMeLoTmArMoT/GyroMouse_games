import { spawn } from "node:child_process";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { configureArena, DEFAULT_ARENA_RADIUS } from "../src/engine/arenaBoundary";
import {
  REWORK_PRESETS,
  type ReworkPresetId,
  assembleReworkPreset,
  assembleReworkStressScenario,
} from "../src/engine/reworkPresets";
import { ClientCombatSimulation } from "../src/engine/simulation";
import {
  createSimulationSnapshotBuffer,
  packSimulationSnapshot,
} from "../src/engine/simulationWorkerProtocol";

const FIXED_STEP = 1 / 60;
const STRESS_TICKS = 300; // 5 seconds at 60 Hz
const DEFAULT_MAX_TIME_S = 180;
const MIXED_STRIKE_SEEDS = [1, 7, 19, 42, 99];
const DEFAULT_SEEDS = [42];

type PresetArg = ReworkPresetId[] | "all" | "stress";
type OutputFormat = "table" | "json";

interface CliOptions {
  preset: PresetArg;
  seeds: number[] | null;
  maxTime: number;
  format: OutputFormat;
  jobs: number;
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

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--preset" && next) {
      if (next === "all" || next === "stress") {
        preset = next;
      } else {
        const list = next.split(",").map((s) => s.trim());
        if (list.length === 0 || list.some((p) => !REWORK_PRESETS.includes(p as ReworkPresetId))) {
          throw new Error(`Unknown preset "${next}". Valid: ${REWORK_PRESETS.join(", ")}, all, stress`);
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

  return { preset, seeds, maxTime, format, jobs };
}

function runStress(format: OutputFormat): void {
  configureArena(DEFAULT_ARENA_RADIUS);
  const sim = new ClientCombatSimulation("empty_void");
  const ships = assembleReworkStressScenario(42);
  for (const ship of ships) {
    if (!sim.addShip(ship)) throw new Error(`Failed to add ship ${ship.id}`);
  }

  const durations: number[] = [];
  for (let i = 0; i < STRESS_TICKS; i++) {
    const start = performance.now();
    sim.update(FIXED_STEP);
    durations.push(performance.now() - start);
  }

  const buffer = createSimulationSnapshotBuffer();
  const { byteLength } = packSimulationSnapshot(sim, buffer);
  const sorted = [...durations].sort((a, b) => a - b);
  const avg = durations.reduce((acc, v) => acc + v, 0) / durations.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const max = sorted[sorted.length - 1];

  if (format === "json") {
    console.log(
      JSON.stringify(
        {
          mode: "stress",
          ticks: STRESS_TICKS,
          ships: sim.ships.length,
          activeTurrets: sim.turretPool.activeCount,
          byteLength,
          avgMs: Number(avg.toFixed(3)),
          p95Ms: Number(p95.toFixed(3)),
          maxMs: Number(max.toFixed(3)),
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log("reworkSliceBench (300 ticks / 5s @ 60Hz)");
  console.log(`  ships:        ${sim.ships.length}`);
  console.log(`  activeTurrets:${sim.turretPool.activeCount}`);
  console.log(`  byteLength:   ${byteLength}`);
  console.log(`  avg ms/tick:  ${avg.toFixed(3)}`);
  console.log(`  p95 ms/tick:  ${p95.toFixed(3)}`);
  console.log(`  max ms/tick:  ${max.toFixed(3)}`);
}

function pct(current: number, max: number): number {
  return max > 0 ? Math.max(0, Math.min(100, (current / max) * 100)) : 0;
}

function runPreset(preset: ReworkPresetId, seed: number, maxTime: number): PresetRunResult {
  configureArena(DEFAULT_ARENA_RADIUS);
  const sim = new ClientCombatSimulation("empty_void");
  const ships = assembleReworkPreset(preset, seed);
  for (const ship of ships) {
    if (!sim.addShip(ship)) throw new Error(`Failed to add ship ${ship.id}`);
  }

  const maxTicks = Math.round(maxTime / FIXED_STEP);
  const atkTotal = ships.filter((s) => s.team === 1).length;
  let team0Alive = 1;
  let team1Alive = atkTotal;

  for (let tick = 0; tick < maxTicks; tick++) {
    sim.update(FIXED_STEP);
    team0Alive = 0;
    team1Alive = 0;
    for (const s of sim.ships) {
      if (!s.isAlive || s.isDebris) continue;
      if (s.team === 0) team0Alive++;
      else if (s.team === 1) team1Alive++;
    }
    if (team0Alive === 0 || team1Alive === 0) break;
  }

  const def = sim.ships.find((s) => s.team === 0 && !s.isDebris);
  const defAlive = Boolean(def?.isAlive);
  const isMirroredSwarm =
    preset === "mosquito_vs_mosquito" ||
    preset === "bomber_vs_bomber" ||
    preset === "mixed_strike_vs_mixed_strike";
  const isFleetVsFleet = preset === "giant_vs_giant" || preset === "fleet_vs_fleet";
  const defLabel = isMirroredSwarm
    ? "Blue"
    : preset.startsWith("alien_")
      ? "Alien"
      : isFleetVsFleet
        ? "Human"
        : "Giant";
  const atkLabel = isMirroredSwarm ? "Red" : isFleetVsFleet ? "Alien" : "Strike";

  let outcome: "win" | "loss" | "timeout" = "timeout";
  let winner = "Timeout";
  if (team0Alive > 0 && team1Alive === 0) {
    outcome = "win";
    winner = defLabel;
  } else if (team0Alive === 0 && team1Alive > 0) {
    outcome = "loss";
    winner = atkLabel;
  }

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
  };
}

function buildRollup(runs: PresetRunResult[]): RollupRow[] {
  const groups: { group: string; match: (p: ReworkPresetId) => boolean }[] = [
    { group: "Human Giant Defending", match: (p) => p.startsWith("giant_vs_") && p !== "giant_vs_giant" },
    { group: "Alien Giant Defending", match: (p) => p.startsWith("alien_vs_") },
    { group: "Giant vs Giant", match: (p) => p === "giant_vs_giant" },
    { group: "Fleet vs Fleet", match: (p) => p === "fleet_vs_fleet" },
    {
      group: "Mirrored Strike",
      match: (p) =>
        p === "mosquito_vs_mosquito" ||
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

function printTable(runs: PresetRunResult[], rollup: RollupRow[]): void {
  const pW = Math.max(6, ...runs.map((r) => r.preset.length));
  const sep = `${"-".repeat(pW)} | ---- | ------- | ------ | ---------------- | --------`;
  console.log(`${"Preset".padEnd(pW)} | Seed | Winner  | Time   | Def SH/AR/HU%    | Atk Left`);
  console.log(sep);
  for (const r of runs) {
    const def = `${r.defShieldPct.toFixed(1)}/${r.defArmorPct.toFixed(1)}/${r.defHullPct.toFixed(1)}%`;
    console.log(
      `${r.preset.padEnd(pW)} | ${String(r.seed).padStart(4)} | ${r.winner.padEnd(7)} | ${`${r.timeS.toFixed(1)}s`.padStart(6)} | ${def.padEnd(16)} | ${r.atkAlive}/${r.atkTotal}`,
    );
  }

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
  if (opts.preset === "stress") {
    runStress(opts.format);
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
