// Stage A baseline/control harness for commander AI evaluation.
// Run: npx tsx games/space_battler/frontend/bench/commanderBench.ts [--fixtures ...]
//      [--seeds 42,7,1] [--max-time 120] [--format table|json] [--no-swap]
//      [--command-layer] [--no-verify]
//      [--telemetry] [--ab] [--fast] [--compare <previous-bench.json>]
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { configureArena, DEFAULT_ARENA_RADIUS } from "../src/engine/arenaBoundary";
import { CommanderPlanner } from "../src/engine/commanderPlanner";
import { fleetAdvantage } from "../src/engine/fleetAdvantage";
import { ClientCombatSimulation } from "../src/engine/simulation";
import { compareRunSets, type ComparableRun, type RunSetComparison } from "./commanderCompare";
import {
  auditSymmetricFleet,
  buildCommanderFixture,
  COMMANDER_FIXTURES,
  type CommanderFixtureId,
  isCommanderFixtureId,
  swapFixtureTeams,
} from "./commanderFixtures";
import {
  CommanderBattleTelemetry,
  type CommanderBattleTelemetryReport,
} from "./commanderTelemetry";

const FIXED_STEP = 1 / 60;
const DEFAULT_SEEDS = [42, 7, 1];
const DEFAULT_MAX_TIME = 300;

interface CliOptions {
  fixtures: CommanderFixtureId[];
  seeds: number[];
  maxTime: number;
  format: "table" | "json";
  sideSwap: boolean;
  commandLayer: boolean;
  commander: boolean;
  commanderWave: 1 | 2;
  commanderSide: "both" | "team0" | "team1";
  verify: boolean;
  telemetry: boolean;
  ab: boolean;
  fast: boolean;
  compareFile?: string;
}

interface TeamVitals {
  ships: number;
  alive: number;
  hp: number;
  armor: number;
  shield: number;
}

interface BenchRunResult {
  fixture: CommanderFixtureId;
  seed: number;
  swapped: boolean;
  commandLayer: boolean;
  commander: boolean;
  commanderWave: 1 | 2 | null;
  commanderSide: "both" | "team0" | "team1" | "off";
  winner: number | null;
  winnerLabel: string;
  winnerSide: "left" | "right" | "draw" | "cap";
  winnerTeam: number | null;
  leftTeam: 0 | 1;
  timeS: number;
  vitals: [TeamVitals, TeamVitals];
  alive: [number, number];
  powerShare: [number, number];
  leftShare: number;
  ticks: number;
  checksum: string;
  commandEvents: number;
  commanderDecisions: number;
  updateAvgMs: number;
  updateP95Ms: number;
  updateMaxMs: number;
  telemetry?: CommanderBattleTelemetryReport;
}

interface FixtureSummary {
  fixture: CommanderFixtureId;
  symmetric: boolean;
  runs: number;
  leftWins: number;
  rightWins: number;
  team0Wins: number;
  team1Wins: number;
  draws: number;
  caps: number;
  avgTimeS: number;
  avgLeftShare: number;
  avgTeam0Share: number;
  avgAlive: [number, number];
  avgHp: [number, number];
  avgArmor: [number, number];
  avgShield: [number, number];
  avgUpdateMs: number;
  maxUpdateMs: number;
  determinismOk: boolean | null;
}

function parseArgs(argv: string[]): CliOptions {
  let fixtures: CommanderFixtureId[] = COMMANDER_FIXTURES.map((fixture) => fixture.id);
  let seeds = DEFAULT_SEEDS;
  let maxTime = DEFAULT_MAX_TIME;
  let format: "table" | "json" = "table";
  let sideSwap = true;
  let commandLayer = false;
  let commander = false;
  let commanderWave: 1 | 2 = 1;
  let commanderSide: "both" | "team0" | "team1" = "both";
  let verify = true;
  let telemetry = false;
  let ab = false;
  let fast = false;
  let compareFile: string | undefined;
  let seedsExplicit = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--fixtures" && next) {
      const list = next.split(",").map((value) => value.trim());
      if (list.length === 0 || list.some((value) => !isCommanderFixtureId(value))) {
        throw new Error(
          `Unknown fixture "${next}". Valid: ${COMMANDER_FIXTURES.map((f) => f.id).join(", ")}`,
        );
      }
      fixtures = list as CommanderFixtureId[];
      i++;
    } else if (arg === "--seeds" && next) {
      const parsed = next.split(",").map((value) => Number(value.trim()));
      if (parsed.length === 0 || parsed.some((value) => !Number.isInteger(value))) {
        throw new Error(`Invalid --seeds "${next}". Expected comma-separated integers.`);
      }
      seeds = parsed;
      seedsExplicit = true;
      i++;
    } else if (arg === "--max-time" && next) {
      const parsed = Number(next);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --max-time "${next}". Expected positive seconds.`);
      }
      maxTime = parsed;
      i++;
    } else if (arg === "--format" && next) {
      if (next !== "table" && next !== "json") {
        throw new Error(`Invalid --format "${next}". Expected "table" or "json".`);
      }
      format = next;
      i++;
    } else if (arg === "--no-swap") {
      sideSwap = false;
    } else if (arg === "--command-layer") {
      commandLayer = true;
    } else if (arg === "--commander") {
      commander = true;
      commandLayer = true;
    } else if (arg === "--commander-wave" && next) {
      const parsed = Number(next);
      if (parsed !== 1 && parsed !== 2) {
        throw new Error(`Invalid --commander-wave "${next}". Expected 1 or 2.`);
      }
      commanderWave = parsed;
      commander = true;
      commandLayer = true;
      i++;
    } else if (arg === "--commander-side" && next) {
      if (next !== "both" && next !== "team0" && next !== "team1") {
        throw new Error(`Invalid --commander-side "${next}". Expected both, team0, or team1.`);
      }
      commanderSide = next;
      i++;
    } else if (arg === "--no-verify") {
      verify = false;
    } else if (arg === "--telemetry") {
      telemetry = true;
    } else if (arg === "--ab") {
      ab = true;
    } else if (arg === "--fast") {
      fast = true;
    } else if (arg === "--compare" && next) {
      compareFile = next;
      i++;
    } else {
      throw new Error(`Unknown or incomplete argument "${arg}".`);
    }
  }
  if (ab && compareFile) throw new Error("Use either --ab or --compare, not both.");
  if (ab) telemetry = true;
  if (fast && !seedsExplicit) seeds = [42, 7];
  if (fast) verify = false;
  return {
    fixtures,
    seeds,
    maxTime,
    format,
    sideSwap,
    commandLayer,
    commander,
    commanderWave,
    commanderSide,
    verify,
    telemetry,
    ab,
    fast,
    ...(compareFile ? { compareFile } : {}),
  };
}

function stateChecksum(sim: ClientCombatSimulation): string {
  const snapshot = {
    time: sim.timeElapsed,
    tick: sim.tickCount,
    winner: sim.winner,
    ships: sim.ships.map((ship) => ({
      id: ship.id,
      team: ship.team,
      pos: ship.pos,
      velocity: ship.velocity,
      heading: ship.heading,
      shield: ship.shieldCurrent,
      armor: ship.armorCurrent,
      hull: ship.hullCurrent,
      alive: ship.isAlive,
      docked: ship.isDocked ?? false,
      target: ship.navigationTargetId ?? null,
    })),
    projectiles: sim.projectiles.map((projectile) => ({
      id: projectile.id,
      pos: projectile.pos,
      velocity: projectile.velocity,
      hp: projectile.hp,
      lifetime: projectile.lifetime,
      targetId: projectile.targetId,
    })),
    stats: sim.stats,
  };
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex").slice(0, 16);
}

function meanX(ships: readonly { team: number; pos: [number, number] }[], team: number): number {
  let sum = 0;
  let count = 0;
  for (const ship of ships) {
    if (ship.team !== team) continue;
    sum += ship.pos[0];
    count++;
  }
  return count > 0 ? sum / count : 0;
}

function runFixture(
  fixture: CommanderFixtureId,
  seed: number,
  swapped: boolean,
  maxTime: number,
  options: Pick<
    CliOptions,
    "commandLayer" | "commander" | "commanderWave" | "commanderSide" | "telemetry"
  >,
): BenchRunResult {
  configureArena(DEFAULT_ARENA_RADIUS);
  const ships = buildCommanderFixture(fixture, seed);
  if (swapped) swapFixtureTeams(ships);
  const leftTeam: 0 | 1 = meanX(ships, 0) <= meanX(ships, 1) ? 0 : 1;

  const plannerTeams: readonly (0 | 1)[] =
    options.commander && options.commanderSide === "team0"
      ? [0]
      : options.commander && options.commanderSide === "team1"
        ? [1]
        : [0, 1];
  const commanderActive = options.commander && options.commanderSide === "both";
  const sim = new ClientCombatSimulation("empty_void", {
    commandLayerEnabled: options.commandLayer || options.commander,
    commanderEnabled: commanderActive,
    commanderWave: options.commanderWave,
  });
  for (const ship of ships) {
    if (!sim.addShip(ship)) throw new Error(`Failed to add ship ${ship.id}`);
  }
  if (options.commander && options.commanderSide !== "both") {
    sim.commander = new CommanderPlanner({
      wave: options.commanderWave,
      teams: plannerTeams,
    });
  }
  const telemetry = options.telemetry ? new CommanderBattleTelemetry(sim) : undefined;
  if (telemetry) sim.observer = telemetry;

  const maxTicks = Math.round(maxTime / FIXED_STEP);
  const durations: number[] = [];
  let ticks = 0;
  for (let tick = 0; tick < maxTicks; tick++) {
    telemetry?.beginTick(sim);
    const start = performance.now();
    sim.update(FIXED_STEP);
    durations.push(performance.now() - start);
    telemetry?.endTick(sim, sim.commander, FIXED_STEP, plannerTeams);
    ticks++;
    if (sim.winner !== null) break;
  }

  const sorted = [...durations].sort((a, b) => a - b);
  const avg = durations.reduce((sum, value) => sum + value, 0) / Math.max(1, durations.length);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  const max = sorted[sorted.length - 1] ?? 0;
  const [share0, share1] = fleetAdvantage(sim.ships, null);
  const vitals: [TeamVitals, TeamVitals] = [
    { ships: 0, alive: 0, hp: 0, armor: 0, shield: 0 },
    { ships: 0, alive: 0, hp: 0, armor: 0, shield: 0 },
  ];
  for (const ship of sim.ships) {
    if (ship.isDebris || (ship.team !== 0 && ship.team !== 1)) continue;
    const v = vitals[ship.team];
    v.ships++;
    if (!ship.isAlive) continue;
    v.alive++;
    v.hp += Math.max(0, ship.hullCurrent);
    v.armor += Math.max(0, ship.armorCurrent);
    v.shield += Math.max(0, ship.shieldCurrent);
  }
  const alive: [number, number] = [vitals[0].alive, vitals[1].alive];
  const winner = sim.winner;
  const winnerTeam = winner === 0 || winner === 1 ? winner : null;
  const winnerLabel = winner === 0 ? "T0" : winner === 1 ? "T1" : winner === -1 ? "draw" : "cap";
  const winnerSide =
    winnerTeam === null
      ? winner === -1
        ? "draw"
        : "cap"
      : winnerTeam === leftTeam
        ? "left"
        : "right";

  return {
    fixture,
    seed,
    swapped,
    commandLayer: options.commandLayer || options.commander,
    commander: options.commander,
    commanderWave: options.commander ? options.commanderWave : null,
    commanderSide: options.commander ? options.commanderSide : "off",
    winner,
    winnerLabel,
    winnerSide,
    winnerTeam,
    leftTeam,
    timeS: sim.timeElapsed,
    vitals,
    alive,
    powerShare: [share0, share1],
    leftShare: leftTeam === 0 ? share0 : share1,
    ticks,
    checksum: stateChecksum(sim),
    commandEvents: sim.commandTelemetry.snapshot().length,
    commanderDecisions: sim.commander?.totalDecisions ?? 0,
    updateAvgMs: avg,
    updateP95Ms: p95,
    updateMaxMs: max,
    ...(telemetry ? { telemetry: telemetry.report() } : {}),
  };
}

function pad(value: string | number, width: number): string {
  return String(value).padEnd(width);
}

function printRun(row: BenchRunResult): void {
  const v0 = row.vitals[0];
  const v1 = row.vitals[1];
  console.log(
    `${pad(row.fixture, 24)} seed=${pad(row.seed, 4)} swap=${pad(row.swapped ? "y" : "n", 1)} ` +
      `winner=${pad(row.winnerLabel, 4)} side=${pad(row.winnerSide, 5)} ` +
      `t=${pad(row.timeS.toFixed(1), 6)} alive=${pad(`${row.alive[0]}/${row.alive[1]}`, 7)} ` +
      `hp=${pad(`${Math.round(v0.hp)}/${Math.round(v1.hp)}`, 11)} ` +
      `arm=${pad(`${Math.round(v0.armor)}/${Math.round(v1.armor)}`, 11)} ` +
      `sh=${pad(`${Math.round(v0.shield)}/${Math.round(v1.shield)}`, 11)} ` +
      `share=${pad(`${row.leftShare.toFixed(1)}%`, 6)} ` +
      `upd=${row.updateAvgMs.toFixed(2)}/${row.updateP95Ms.toFixed(2)}/${row.updateMaxMs.toFixed(2)}`,
  );
}

function summarize(
  fixture: CommanderFixtureId,
  symmetric: boolean,
  rows: readonly BenchRunResult[],
  determinismOk: boolean | null,
): FixtureSummary {
  const summary: FixtureSummary = {
    fixture,
    symmetric,
    runs: rows.length,
    leftWins: 0,
    rightWins: 0,
    team0Wins: 0,
    team1Wins: 0,
    draws: 0,
    caps: 0,
    avgTimeS: 0,
    avgLeftShare: 0,
    avgTeam0Share: 0,
    avgAlive: [0, 0],
    avgHp: [0, 0],
    avgArmor: [0, 0],
    avgShield: [0, 0],
    avgUpdateMs: 0,
    maxUpdateMs: 0,
    determinismOk,
  };
  for (const row of rows) {
    if (row.winnerSide === "left") summary.leftWins++;
    else if (row.winnerSide === "right") summary.rightWins++;
    else if (row.winner === -1) summary.draws++;
    else summary.caps++;
    if (row.winnerTeam === 0) summary.team0Wins++;
    else if (row.winnerTeam === 1) summary.team1Wins++;
    summary.avgTimeS += row.timeS;
    summary.avgLeftShare += row.leftShare;
    summary.avgTeam0Share += row.powerShare[0];
    summary.avgAlive[0] += row.alive[0];
    summary.avgAlive[1] += row.alive[1];
    summary.avgHp[0] += row.vitals[0].hp;
    summary.avgHp[1] += row.vitals[1].hp;
    summary.avgArmor[0] += row.vitals[0].armor;
    summary.avgArmor[1] += row.vitals[1].armor;
    summary.avgShield[0] += row.vitals[0].shield;
    summary.avgShield[1] += row.vitals[1].shield;
    summary.avgUpdateMs += row.updateAvgMs;
    summary.maxUpdateMs = Math.max(summary.maxUpdateMs, row.updateMaxMs);
  }
  const count = Math.max(1, rows.length);
  summary.avgTimeS /= count;
  summary.avgLeftShare /= count;
  summary.avgTeam0Share /= count;
  summary.avgAlive[0] /= count;
  summary.avgAlive[1] /= count;
  summary.avgHp[0] /= count;
  summary.avgHp[1] /= count;
  summary.avgArmor[0] /= count;
  summary.avgArmor[1] /= count;
  summary.avgShield[0] /= count;
  summary.avgShield[1] /= count;
  summary.avgUpdateMs /= count;
  return summary;
}

function printSummary(summary: FixtureSummary): void {
  console.log(
    `${pad(summary.fixture, 24)} runs=${pad(summary.runs, 3)} leftW=${pad(summary.leftWins, 2)} ` +
      `rightW=${pad(summary.rightWins, 2)} T0W=${pad(summary.team0Wins, 2)} T1W=${pad(summary.team1Wins, 2)} ` +
      `draw=${pad(summary.draws, 2)} cap=${pad(summary.caps, 2)} ` +
      `avgT=${summary.avgTimeS.toFixed(1)}s avgShareT0=${summary.avgTeam0Share.toFixed(1)}% ` +
      `alive=${summary.avgAlive[0].toFixed(1)}/${summary.avgAlive[1].toFixed(1)} ` +
      `hp=${Math.round(summary.avgHp[0])}/${Math.round(summary.avgHp[1])} ` +
      `arm=${Math.round(summary.avgArmor[0])}/${Math.round(summary.avgArmor[1])} ` +
      `sh=${Math.round(summary.avgShield[0])}/${Math.round(summary.avgShield[1])} ` +
      `upd=${summary.avgUpdateMs.toFixed(2)}/${summary.maxUpdateMs.toFixed(2)}ms ` +
      `det=${summary.determinismOk === null ? "n/a" : summary.determinismOk ? "OK" : "FAIL"}`,
  );
}

function loadComparableRuns(path: string): ComparableRun[] {
  let parsed: unknown;
  try {
    const raw = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Failed to read --compare file "${path}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const rows = Array.isArray(parsed) ? parsed : (parsed as { runs?: unknown })?.runs;
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`Invalid --compare file "${path}": expected non-empty runs array`);
  }
  for (const row of rows) {
    const candidate = row as Partial<ComparableRun> | null;
    if (
      !candidate ||
      typeof candidate.fixture !== "string" ||
      typeof candidate.seed !== "number" ||
      typeof candidate.swapped !== "boolean" ||
      !Array.isArray(candidate.vitals) ||
      candidate.vitals.length !== 2 ||
      !Array.isArray(candidate.alive) ||
      candidate.alive.length !== 2 ||
      !Array.isArray(candidate.powerShare) ||
      candidate.powerShare.length !== 2 ||
      typeof candidate.timeS !== "number"
    ) {
      throw new Error(`Invalid --compare file "${path}": malformed run row`);
    }
  }
  return rows as ComparableRun[];
}

function formatSigned(value: number, digits = 1): string {
  const rounded = Number(value.toFixed(digits));
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded.toFixed(digits)}`;
}

function printComparison(
  comparison: RunSetComparison,
  controlLabel: string,
  candidateLabel: string,
  modeNote?: string,
): void {
  console.log("");
  console.log(
    `=== PAIRED COMPARISON (${controlLabel} -> ${candidateLabel}) pairs=${comparison.pairs} ` +
      `aggregation=${comparison.aggregationMode}` +
      (comparison.unmatchedControl || comparison.unmatchedCandidate
        ? ` unmatched control=${comparison.unmatchedControl} candidate=${comparison.unmatchedCandidate}`
        : "") +
      " ===",
  );
  if (modeNote) console.log(`mode: ${modeNote}`);
  console.log("stability counts are candidate better/worse/equal vs control on paired runs");
  for (const entry of comparison.fixtures) {
    for (const slot of [0, 1] as const) {
      const label = comparison.slotLabels[slot];
      const d = entry.delta;
      const s = entry.stability[slot];
      console.log(
        `${pad(entry.fixture, 24)} pairs=${pad(entry.pairs, 3)} ${pad(label, 4)} ` +
          `dAlive=${formatSigned(d.alive[slot], 2)} dHP=${formatSigned(d.hp[slot], 0)} ` +
          `dArm=${formatSigned(d.armor[slot], 0)} dSh=${formatSigned(d.shield[slot], 0)} ` +
          `dShare=${formatSigned(d.powerShare[slot], 1)} ` +
          `wins=${entry.control.wins[slot]}->${entry.candidate.wins[slot]} ` +
          `alive=${s.aliveBetter}/${s.aliveWorse}/${s.aliveEqual} ` +
          `structure=${s.structureBetter}/${s.structureWorse}/${s.structureEqual}`,
      );
    }
    if (entry.telemetryDelta) {
      const t = entry.telemetryDelta;
      for (const slot of [0, 1] as const) {
        const label = comparison.slotLabels[slot];
        console.log(
          `  ${pad(label, 4)} telemetry delta outOfCombat%=${formatSigned(t.outOfCombatShare[slot], 1)} ` +
            `focusDmg%=${formatSigned(t.focusDamageShare[slot], 1)} ` +
            `overkill%=${formatSigned(t.overkillShare[slot], 1)} ` +
            `focusSwitches=${formatSigned(t.focusSwitches[slot], 1)} ` +
            `formS=${formatSigned(t.formS[slot], 1)} ` +
            `directiveChanges=${formatSigned(t.directiveChanges[slot], 1)}`,
        );
      }
    }
  }
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const previousRows = options.compareFile ? loadComparableRuns(options.compareFile) : undefined;
  const runs: BenchRunResult[] = [];
  const controlRuns: BenchRunResult[] = [];
  const summaries: FixtureSummary[] = [];
  const audit: Array<{ fixture: CommanderFixtureId; ok: boolean; detail: string }> = [];

  for (const fixtureInfo of COMMANDER_FIXTURES) {
    if (!options.fixtures.includes(fixtureInfo.id)) continue;
    const fixture = fixtureInfo.id;
    const auditShips = buildCommanderFixture(fixture, options.seeds[0] ?? 42);
    if (fixtureInfo.symmetric) {
      const result = auditSymmetricFleet(auditShips);
      audit.push({ fixture, ok: result.ok, detail: result.detail });
      if (options.format === "table") {
        console.log(
          `fixture audit ${fixture}: ${result.ok ? "OK" : "MISMATCH"} (${result.detail})`,
        );
      }
    } else {
      const counts = [0, 0];
      for (const ship of auditShips) {
        if (ship.team === 0 || ship.team === 1) counts[ship.team]++;
      }
      audit.push({
        fixture,
        ok: counts[0] > 0 && counts[1] > 0,
        detail: `asymmetric ${counts[0]}v${counts[1]} ships`,
      });
      if (options.format === "table") {
        console.log(`fixture audit ${fixture}: OK (asymmetric ${counts[0]}v${counts[1]} ships)`);
      }
    }

    const fixtureRows: BenchRunResult[] = [];
    let determinismOk: boolean | null = null;
    const orientations = options.sideSwap ? [false, true] : [false];
    for (const seed of options.seeds) {
      for (const swapped of orientations) {
        const result = runFixture(fixture, seed, swapped, options.maxTime, options);
        runs.push(result);
        fixtureRows.push(result);
        if (options.format === "table") printRun(result);
        if (options.ab) {
          controlRuns.push(
            runFixture(fixture, seed, swapped, options.maxTime, {
              commandLayer: false,
              commander: false,
              commanderWave: options.commanderWave,
              commanderSide: "both",
              telemetry: options.telemetry,
            }),
          );
        }

        if (options.verify && determinismOk === null) {
          const repeat = runFixture(fixture, seed, swapped, options.maxTime, options);
          determinismOk =
            repeat.checksum === result.checksum &&
            repeat.winner === result.winner &&
            repeat.timeS === result.timeS;
          if (options.format === "table") {
            console.log(`  determinism rerun ${fixture}: ${determinismOk ? "OK" : "FAIL"}`);
          }
        }
      }
    }
    const summary = summarize(fixtureInfo.id, fixtureInfo.symmetric, fixtureRows, determinismOk);
    summaries.push(summary);
    if (options.format === "table") {
      console.log("");
      printSummary(summary);
      console.log("");
    }
  }

  let comparison: RunSetComparison | undefined;
  if (options.ab) comparison = compareRunSets(controlRuns, runs);
  else if (previousRows) comparison = compareRunSets(previousRows, runs);

  if (options.format === "json") {
    console.log(
      JSON.stringify(
        {
          options: {
            fixtures: options.fixtures,
            seeds: options.seeds,
            maxTime: options.maxTime,
            sideSwap: options.sideSwap,
            commandLayer: options.commandLayer,
            commander: options.commander,
            commanderWave: options.commanderWave,
            commanderSide: options.commanderSide,
            verify: options.verify,
            telemetry: options.telemetry,
            ab: options.ab,
            fast: options.fast,
            ...(options.compareFile ? { compareFile: options.compareFile } : {}),
          },
          audit,
          runs,
          summaries,
          ...(comparison ? { comparison } : {}),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (comparison) {
    const modeNote =
      comparison.aggregationMode === "role"
        ? "one-sided commander aggregated by role (CMD vs BASE)"
        : options.ab && options.commander && options.commanderSide === "both"
          ? "symmetric (ON, ON) vs (OFF, OFF) — both teams run commander; use --commander-side team0|team1 for one-sided A/B"
          : options.commander && options.commanderSide === "both"
            ? "symmetric (ON, ON) team-indexed comparison (T0/T1)"
            : "team-indexed comparison (T0/T1)";
    printComparison(
      comparison,
      options.ab ? "commander-off control" : (options.compareFile ?? "previous"),
      options.ab ? "candidate" : "current",
      modeNote,
    );
  }

  console.log("=== SUMMARY ===");
  for (const summary of summaries) printSummary(summary);
  const failedAudit = audit.some((entry) => !entry.ok);
  const failedDeterminism = summaries.some((summary) => summary.determinismOk === false);
  if (failedAudit || failedDeterminism) {
    throw new Error("Commander harness self-check failed");
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
