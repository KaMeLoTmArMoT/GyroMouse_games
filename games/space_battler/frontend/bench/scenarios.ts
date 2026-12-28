import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { cpus } from "node:os";
import { dirname } from "node:path";
import { performance } from "node:perf_hooks";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { BattleMapId } from "../src/engine/battleMaps";
import type { FleetSlot } from "../src/engine/fleetBuilder";
import type { ClientCombatSimulation } from "../src/engine/simulation";
import type { HullClass } from "../src/types/combat";

type ScenarioKey = "A" | "B" | "C" | "D";
type PhaseKey = "nav" | "fc" | "col" | "proj" | "other";

interface ScenarioSpec {
  key: ScenarioKey;
  name: string;
  map: BattleMapId;
  spawnX: number;
  fleet: Array<{
    hullClass: HullClass;
    count: number;
    groupId?: number;
    wingSize?: 0 | 8 | 16;
    escortCount?: 0 | 1 | 2;
  }>;
}

const STEP = 1 / 60;
const TICKS = 900;
const MID_FIGHT_TICK = 60;
const DEFAULT_BASELINE_PATH = "games/space_battler/frontend/bench/scenarios.baseline.json";
const DEFAULT_THRESHOLD_PCT = 10;
const MIN_REGRESSION_FLOOR_MS = 0.05;

const TRACKED_SUBPHASES = [
  "nav.prepCtx",
  "nav.shipNav",
  "FighterSys",
  "fc.acquire",
  "col",
  "proj",
] as const;
type TrackedSubPhaseKey = (typeof TRACKED_SUBPHASES)[number];
type SubPhaseMetrics = Record<TrackedSubPhaseKey, number>;

interface ScenarioBaseline {
  key: ScenarioKey;
  name: string;
  initialShips: number;
  aliveEnd: number;
  maxProj: number;
  avg: number;
  p50: number;
  p95: number;
  max: number;
  subPhasesMsPerTick: SubPhaseMetrics;
}

interface BaselineFile {
  version: 1;
  ticks: number;
  passes: number;
  generatedAt: string;
  node: string;
  cpu: string;
  scenarios: Partial<Record<ScenarioKey, ScenarioBaseline>>;
}

type AnyFn = (...args: unknown[]) => unknown;
type BenchSetter = (wrapped: AnyFn | null) => void;

const MODULE_FUNCTIONS: Record<string, string[]> = {
  "fireControl.ts": ["acquireMountTarget", "prepareFireControlContext"],
  "navigationContext.ts": ["prepareNavigationContext"],
  "shipNavigationSystem.ts": ["findNavigationTarget", "updateShipNavigation"],
  "carrierHangar.ts": ["moveCarrierRecovery"],
};

const benchOriginals: Record<string, AnyFn> = {};
const benchSetters: Record<string, BenchSetter> = {};

function installModuleHooks(): void {
  const g = globalThis as Record<string, unknown>;
  g.__spaceBattlerBenchOriginals = benchOriginals;
  g.__spaceBattlerBenchSetters = benchSetters;

  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (result.format !== "module") return result;
      const entry = Object.entries(MODULE_FUNCTIONS).find(([file]) =>
        url.endsWith(`/engine/${file}`),
      );
      if (!entry || !result.source) return result;
      const source =
        typeof result.source === "string"
          ? result.source
          : Buffer.from(result.source).toString("utf8");
      const patchCode = entry[1]
        .map(
          (fn) =>
            `const __orig_${fn} = ${fn};\n` +
            `globalThis.__spaceBattlerBenchOriginals[${JSON.stringify(fn)}] = __orig_${fn};\n` +
            `globalThis.__spaceBattlerBenchSetters[${JSON.stringify(fn)}] = (w) => { ${fn} = w ?? __orig_${fn}; };`,
        )
        .join("\n");
      const mapIdx = source.lastIndexOf("//# sourceMappingURL=");
      const patched =
        mapIdx >= 0
          ? `${source.slice(0, mapIdx)}\n${patchCode}\n${source.slice(mapIdx)}`
          : `${source}\n${patchCode}\n`;
      return { ...result, source: patched };
    },
  });
}

const SCENARIOS: ScenarioSpec[] = [
  {
    key: "A",
    name: "Missiles & Fighters",
    map: "empty_void",
    spawnX: 850,
    fleet: [
      { hullClass: "carrier", count: 2, groupId: 1, wingSize: 16, escortCount: 2 },
      { hullClass: "missile_frigate", count: 4, groupId: 2 },
      { hullClass: "strike_craft", count: 8, groupId: 3 },
      { hullClass: "corvette", count: 4, groupId: 4 },
    ],
  },
  {
    key: "B",
    name: "Shields & Tenders",
    map: "empty_void",
    spawnX: 850,
    fleet: [
      { hullClass: "dreadnought", count: 1, groupId: 1 },
      { hullClass: "battleship", count: 2, groupId: 1 },
      { hullClass: "tender", count: 3, groupId: 2 },
      { hullClass: "cruiser", count: 3, groupId: 3 },
      { hullClass: "corvette", count: 6, groupId: 4 },
    ],
  },
  {
    key: "C",
    name: "Dense Obstacles",
    map: "drifting_field",
    spawnX: 800,
    fleet: [
      { hullClass: "cruiser", count: 4, groupId: 1 },
      { hullClass: "corvette", count: 12, groupId: 2 },
      { hullClass: "strike_craft", count: 24, groupId: 3 },
    ],
  },
  {
    key: "D",
    name: "Mixed Large Fleet",
    map: "drifting_field",
    spawnX: 900,
    fleet: [
      { hullClass: "carrier", count: 2, groupId: 1, wingSize: 16, escortCount: 1 },
      { hullClass: "dreadnought", count: 1, groupId: 1 },
      { hullClass: "battleship", count: 2, groupId: 2 },
      { hullClass: "tender", count: 2, groupId: 3 },
      { hullClass: "cruiser", count: 4, groupId: 4 },
      { hullClass: "missile_frigate", count: 4, groupId: 5 },
      { hullClass: "corvette", count: 10, groupId: 6 },
      { hullClass: "strike_craft", count: 16, groupId: 7 },
    ],
  },
];

interface EngineModules {
  BeamLaserSystem: typeof import("../src/engine/beamLaserSystem").BeamLaserSystem;
  CollisionContactSolver: typeof import("../src/engine/collisionContactSolver").CollisionContactSolver;
  FighterMissionSystem: typeof import("../src/engine/fighterMissionSystem").FighterMissionSystem;
  buildFleetFromSlots: typeof import("../src/engine/fleetBuilder").buildFleetFromSlots;
  HarmonicShieldSystem: typeof import("../src/engine/harmonicShieldSystem").HarmonicShieldSystem;
  ProjectileEngine: typeof import("../src/engine/projectileEngine").ProjectileEngine;
  ShieldHavenSystem: typeof import("../src/engine/shieldHaven").ShieldHavenSystem;
  ShipWeaponSystem: typeof import("../src/engine/shipWeaponSystem").ShipWeaponSystem;
  ClientCombatSimulation: typeof import("../src/engine/simulation").ClientCombatSimulation;
}

async function loadEngineModules(): Promise<EngineModules> {
  const [
    { BeamLaserSystem },
    { CollisionContactSolver },
    { FighterMissionSystem },
    { buildFleetFromSlots },
    { HarmonicShieldSystem },
    { ProjectileEngine },
    { ShieldHavenSystem },
    { ShipWeaponSystem },
    { ClientCombatSimulation },
  ] = await Promise.all([
    import("../src/engine/beamLaserSystem"),
    import("../src/engine/collisionContactSolver"),
    import("../src/engine/fighterMissionSystem"),
    import("../src/engine/fleetBuilder"),
    import("../src/engine/harmonicShieldSystem"),
    import("../src/engine/projectileEngine"),
    import("../src/engine/shieldHaven"),
    import("../src/engine/shipWeaponSystem"),
    import("../src/engine/simulation"),
  ]);
  return {
    BeamLaserSystem,
    CollisionContactSolver,
    FighterMissionSystem,
    buildFleetFromSlots,
    HarmonicShieldSystem,
    ProjectileEngine,
    ShieldHavenSystem,
    ShipWeaponSystem,
    ClientCombatSimulation,
  };
}

type SimulationSpec = Pick<ScenarioSpec, "map" | "spawnX" | "fleet"> & { key: string };

function createSimulation(
  spec: SimulationSpec,
  engines: EngineModules,
  intelEnabled = false,
): ClientCombatSimulation {
  const sim = new engines.ClientCombatSimulation(spec.map, { intelEnabled });
  for (const team of [0, 1]) {
    const slots: FleetSlot[] = spec.fleet.flatMap((entry, idx) =>
      Array.from({ length: entry.count }, (_, i) => ({
        id: `${spec.key}_${team}_${idx}_${i}`,
        hullClass: entry.hullClass,
        groupId: entry.groupId ?? 1,
        wingSize: entry.wingSize,
        escortCount: entry.escortCount,
      })),
    );
    const ships = engines.buildFleetFromSlots(
      slots,
      team,
      team === 0 ? -spec.spawnX : spec.spawnX,
      team === 0 ? 0 : Math.PI,
      false,
      sim.mapObstacles,
    );
    for (const ship of ships) sim.addShip(ship);
  }
  return sim;
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))];
}

function runInstrumentedPass(
  spec: SimulationSpec,
  engines: EngineModules,
  ticks = TICKS,
  detailedPhases = false,
  intelEnabled = false,
) {
  const sim = createSimulation(spec, engines, intelEnabled);
  const subPhases = new Map<string, { phase: PhaseKey; selfMs: number; calls: number }>();
  const stack: Array<{ childMs: number }> = [];
  const restores: Array<() => void> = [];

  const wrapTimed = (subKey: string, phase: PhaseKey, original: AnyFn): AnyFn => {
    const metric = subPhases.get(subKey) ?? { phase, selfMs: 0, calls: 0 };
    subPhases.set(subKey, metric);
    return function (this: unknown, ...args: unknown[]) {
      const frame = { childMs: 0 };
      stack.push(frame);
      const t0 = performance.now();
      try {
        return original.apply(this, args);
      } finally {
        const elapsed = performance.now() - t0;
        stack.pop();
        metric.calls++;
        metric.selfMs += elapsed - frame.childMs;
        const parent = stack.at(-1);
        if (parent) parent.childMs += elapsed;
      }
    };
  };

  const patch = (proto: object, key: string, subKey: string, phase: PhaseKey) => {
    const record = proto as Record<string, AnyFn>;
    const original = record[key];
    if (typeof original !== "function") return;
    record[key] = wrapTimed(subKey, phase, original);
    restores.push(() => {
      record[key] = original;
    });
  };

  const patchModuleFn = (fnName: string, subKey: string, phase: PhaseKey) => {
    const setter = benchSetters[fnName];
    const original = benchOriginals[fnName];
    if (!setter || !original) {
      throw new Error(`Missing module hook for ${fnName}`);
    }
    setter(wrapTimed(subKey, phase, original));
    restores.push(() => {
      setter(null);
    });
  };

  patch(
    engines.ClientCombatSimulation.prototype,
    "updateShipMovement",
    detailedPhases ? "updateShipMovement" : "nav.move",
    "nav",
  );
  patchModuleFn("updateShipNavigation", "nav.shipNav", "nav");
  patchModuleFn("findNavigationTarget", "nav.findTarget", "nav");
  patchModuleFn("prepareNavigationContext", "nav.prepCtx", "nav");
  patchModuleFn("moveCarrierRecovery", "nav.recovery", "nav");
  patch(
    engines.FighterMissionSystem.prototype,
    "ensureWings",
    detailedPhases ? "FighterSys.ensureWings" : "nav.wings",
    "nav",
  );
  patch(
    engines.FighterMissionSystem.prototype,
    "updateWings",
    detailedPhases ? "FighterSys.updateWings" : "nav.wings",
    "nav",
  );
  patch(
    engines.FighterMissionSystem.prototype,
    "updateCycle",
    detailedPhases ? "FighterSys.updateCycle" : "nav.cycle",
    "nav",
  );
  patch(engines.CollisionContactSolver.prototype, "resolveShipCollisions", "col.ships", "col");
  patch(
    engines.CollisionContactSolver.prototype,
    "resolveCruiserClearance",
    "col.clearance",
    "col",
  );
  patch(
    engines.ShieldHavenSystem.prototype,
    "attachGuests",
    detailedPhases ? "ShieldHaven" : "col.haven",
    "col",
  );
  patchModuleFn("acquireMountTarget", "fc.acquire", "fc");
  patchModuleFn("prepareFireControlContext", "fc.prepCtx", "fc");
  patch(engines.ShipWeaponSystem.prototype, "updateTurretAim", "fc.aim", "fc");
  patch(engines.ShipWeaponSystem.prototype, "fireWeapon", "fc.fire", "fc");
  patch(engines.BeamLaserSystem.prototype, "prepareBeam", "fc.beam", "fc");
  patch(engines.BeamLaserSystem.prototype, "updateBeam", "fc.beam", "fc");
  patch(engines.ProjectileEngine.prototype, "updateProjectiles", "proj.step", "proj");
  patch(
    engines.HarmonicShieldSystem.prototype,
    "update",
    detailedPhases ? "HarmonicShield" : "other.harmonic",
    "other",
  );
  patch(
    engines.ShieldHavenSystem.prototype,
    "refreshAmplification",
    detailedPhases ? "ShieldHaven" : "other.haven",
    "other",
  );
  patch(
    engines.ShieldHavenSystem.prototype,
    "cleanup",
    detailedPhases ? "ShieldHaven" : "other.haven",
    "other",
  );
  if (detailedPhases) {
    patch(engines.ClientCombatSimulation.prototype, "buildBroadphase", "buildBroadphase", "nav");
    patch(engines.ClientCombatSimulation.prototype, "solveNavigation", "solveNavigation", "nav");
    patch(engines.ClientCombatSimulation.prototype, "resolveCollisions", "col.resolve", "col");
    patch(
      engines.ClientCombatSimulation.prototype,
      "resolveFireControl",
      "resolveFireControl",
      "fc",
    );
    patch(engines.ClientCombatSimulation.prototype, "stepLifecycle", "stepLifecycle", "other");
    patch(
      engines.ClientCombatSimulation.prototype,
      "stepProjectilesAndHazards",
      "proj.hazards",
      "proj",
    );
    patch(engines.ShieldHavenSystem.prototype, "update", "ShieldHaven", "other");
  }

  let totalMs = 0;
  try {
    const start = performance.now();
    for (let tick = 0; tick < ticks; tick++) sim.update(STEP);
    totalMs = performance.now() - start;
  } finally {
    for (const restore of restores.reverse()) restore();
  }

  const phases: Record<PhaseKey, number> = { nav: 0, fc: 0, col: 0, proj: 0, other: 0 };
  for (const m of subPhases.values()) phases[m.phase] += m.selfMs;
  const accounted = phases.nav + phases.fc + phases.col + phases.proj + phases.other;
  phases.other += Math.max(0, totalMs - accounted);
  return { totalMs, phases, subPhases, aliveEnd: sim.ships.filter((s) => s.isAlive).length };
}

function profileScenario(spec: ScenarioSpec, engines: EngineModules) {
  const sim = createSimulation(spec, engines);
  const initialShips = sim.ships.length;
  const durations = new Array<number>(TICKS);
  const spikes: Array<{ tick: number; ms: number; proj: number }> = [];
  let maxProj = 0;

  for (let tick = 0; tick < TICKS; tick++) {
    const t0 = performance.now();
    sim.update(STEP);
    const ms = performance.now() - t0;
    durations[tick] = ms;
    const proj = sim.projectiles.length;
    if (proj > maxProj) maxProj = proj;
    if (tick >= MID_FIGHT_TICK) spikes.push({ tick, ms, proj });
  }

  const sorted = [...durations].sort((a, b) => a - b);
  const avg = durations.reduce((a, b) => a + b, 0) / TICKS;
  spikes.sort((a, b) => b.ms - a.ms || a.tick - b.tick);
  const inst = runInstrumentedPass(spec, engines);

  return {
    spec,
    initialShips,
    aliveEnd: sim.ships.filter((s) => s.isAlive).length,
    maxProj,
    avg,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: sorted[sorted.length - 1],
    spikes,
    inst,
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function extractSubPhasesMsPerTick(inst: ReturnType<typeof runInstrumentedPass>): SubPhaseMetrics {
  const sub = (k: string) => inst.subPhases.get(k)?.selfMs ?? 0;
  return {
    "nav.prepCtx": sub("nav.prepCtx") / TICKS,
    "nav.shipNav": sub("nav.shipNav") / TICKS,
    FighterSys: (sub("nav.wings") + sub("nav.cycle")) / TICKS,
    "fc.acquire": sub("fc.acquire") / TICKS,
    col: inst.phases.col / TICKS,
    proj: inst.phases.proj / TICKS,
  };
}

function profileScenarioMedian(spec: ScenarioSpec, engines: EngineModules, passesCount: number) {
  const passes = Array.from({ length: passesCount }, () => profileScenario(spec, engines));
  const first = passes[0];
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    if (p.inst.aliveEnd !== p.aliveEnd) {
      throw new Error(
        `Scenario ${spec.key} pass ${i + 1}: instrumented aliveEnd (${p.inst.aliveEnd}) != uninstrumented aliveEnd (${p.aliveEnd})`,
      );
    }
    if (p.aliveEnd !== first.aliveEnd || p.maxProj !== first.maxProj) {
      throw new Error(
        `Scenario ${spec.key} non-deterministic across passes: pass 1 (aliveEnd=${first.aliveEnd}, maxProj=${first.maxProj}) vs pass ${i + 1} (aliveEnd=${p.aliveEnd}, maxProj=${p.maxProj})`,
      );
    }
  }

  const avg = median(passes.map((p) => p.avg));
  const p50 = median(passes.map((p) => p.p50));
  const p95 = median(passes.map((p) => p.p95));
  const p99 = median(passes.map((p) => p.p99));
  const max = median(passes.map((p) => p.max));
  const passSubs = passes.map((p) => extractSubPhasesMsPerTick(p.inst));
  const subPhasesMsPerTick = Object.fromEntries(
    TRACKED_SUBPHASES.map((k) => [k, median(passSubs.map((s) => s[k]))]),
  ) as SubPhaseMetrics;

  const repPass = [...passes].sort((a, b) => a.avg - b.avg)[Math.floor(passes.length / 2)];

  return {
    spec,
    initialShips: first.initialShips,
    aliveEnd: first.aliveEnd,
    maxProj: first.maxProj,
    avg,
    p50,
    p95,
    p99,
    max,
    subPhasesMsPerTick,
    spikes: repPass.spikes,
    inst: repPass.inst,
  };
}

type MedianScenarioResult = ReturnType<typeof profileScenarioMedian>;

function round4(n: number): number {
  return Number(n.toFixed(4));
}

function saveBaseline(
  filePath: string,
  results: MedianScenarioResult[],
  passesCount: number,
): void {
  const scenarios: Partial<Record<ScenarioKey, ScenarioBaseline>> = {};
  for (const r of results) {
    scenarios[r.spec.key] = {
      key: r.spec.key,
      name: r.spec.name,
      initialShips: r.initialShips,
      aliveEnd: r.aliveEnd,
      maxProj: r.maxProj,
      avg: round4(r.avg),
      p50: round4(r.p50),
      p95: round4(r.p95),
      max: round4(r.max),
      subPhasesMsPerTick: Object.fromEntries(
        TRACKED_SUBPHASES.map((k) => [k, round4(r.subPhasesMsPerTick[k])]),
      ) as SubPhaseMetrics,
    };
  }
  const payload: BaselineFile = {
    version: 1,
    ticks: TICKS,
    passes: passesCount,
    generatedAt: new Date().toISOString(),
    node: process.version,
    cpu: cpus()[0].model,
    scenarios,
  };
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  console.log(
    `\nSaved baseline (${results.length} scenarios, median of ${passesCount}) to ${filePath}`,
  );
}

interface CheckRow {
  scenario: string;
  metric: string;
  baseline: string;
  current: string;
  limit: string;
  delta: string;
  status: "PASS" | "FAIL";
}

function checkBaseline(
  filePath: string,
  thresholdPct: number,
  results: MedianScenarioResult[],
): boolean {
  const raw = readFileSync(filePath, "utf8");
  const baselineFile = JSON.parse(raw) as BaselineFile;
  const threshold = thresholdPct / 100;
  const rows: CheckRow[] = [];
  let failed = false;

  const checkMetric = (
    scenario: ScenarioKey,
    metric: string,
    baseVal: number,
    curVal: number,
  ): void => {
    const limitVal = Math.max(baseVal * (1 + threshold), baseVal + MIN_REGRESSION_FLOOR_MS);
    const diff = curVal - baseVal;
    const pct = baseVal > 0 ? (diff / baseVal) * 100 : 0;
    const ok = curVal <= limitVal;
    if (!ok) failed = true;
    rows.push({
      scenario,
      metric,
      baseline: `${baseVal.toFixed(4)}ms`,
      current: `${curVal.toFixed(4)}ms`,
      limit: `${limitVal.toFixed(4)}ms`,
      delta: `${diff >= 0 ? "+" : ""}${diff.toFixed(4)}ms (${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%)`,
      status: ok ? "PASS" : "FAIL",
    });
  };

  for (const r of results) {
    const base = baselineFile.scenarios[r.spec.key];
    if (!base) {
      failed = true;
      rows.push({
        scenario: r.spec.key,
        metric: "baseline",
        baseline: "MISSING",
        current: "present",
        limit: "present",
        delta: "missing",
        status: "FAIL",
      });
      continue;
    }

    const aliveOk = r.aliveEnd === base.aliveEnd;
    if (!aliveOk) failed = true;
    rows.push({
      scenario: r.spec.key,
      metric: "aliveEnd",
      baseline: String(base.aliveEnd),
      current: String(r.aliveEnd),
      limit: String(base.aliveEnd),
      delta: String(r.aliveEnd - base.aliveEnd),
      status: aliveOk ? "PASS" : "FAIL",
    });

    const projOk = r.maxProj === base.maxProj;
    if (!projOk) failed = true;
    rows.push({
      scenario: r.spec.key,
      metric: "maxProj",
      baseline: String(base.maxProj),
      current: String(r.maxProj),
      limit: String(base.maxProj),
      delta: String(r.maxProj - base.maxProj),
      status: projOk ? "PASS" : "FAIL",
    });

    checkMetric(r.spec.key, "avg", base.avg, r.avg);
    checkMetric(r.spec.key, "p95", base.p95, r.p95);
    for (const subKey of TRACKED_SUBPHASES) {
      checkMetric(
        r.spec.key,
        subKey,
        base.subPhasesMsPerTick[subKey],
        r.subPhasesMsPerTick[subKey],
      );
    }
  }

  console.log(
    `\nAnti-Regression Gate Check (baseline=${filePath}, threshold=${thresholdPct}%, floor=+${MIN_REGRESSION_FLOOR_MS}ms):`,
  );
  const header =
    "Scen | Metric      | Baseline   | Current    | Limit      | Delta                 | Status";
  console.log(header);
  console.log("-".repeat(header.length));
  for (const row of rows) {
    console.log(
      [
        ` ${row.scenario}  `,
        row.metric.padEnd(11),
        row.baseline.padStart(10),
        row.current.padStart(10),
        row.limit.padStart(10),
        row.delta.padStart(21),
        row.status,
      ].join(" | "),
    );
  }
  console.log(`\nGate result: ${failed ? "FAIL" : "PASS"}`);
  return !failed;
}

function formatBreakdownCell(ms: number, totalMs: number, width: number): string {
  const perTick = (ms / TICKS).toFixed(2);
  const pct = ((ms / totalMs) * 100).toFixed(1).padStart(4);
  return `${perTick} (${pct}%)`.padStart(width);
}

interface WorkerPayload {
  scenarioKey: ScenarioKey;
  passes: number;
}

function runScenarioInWorker(spec: ScenarioSpec, passes: number): Promise<MedianScenarioResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { scenarioKey: spec.key, passes } satisfies WorkerPayload,
      execArgv: process.execArgv,
    });
    let settled = false;
    worker.on("message", (result: MedianScenarioResult) => {
      settled = true;
      resolve(result);
    });
    worker.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    worker.on("exit", (code) => {
      if (!settled) {
        settled = true;
        reject(new Error(`Worker for scenario ${spec.key} exited with code ${code}`));
      }
    });
  });
}

async function runWorker(): Promise<void> {
  const payload = workerData as WorkerPayload;
  const spec = SCENARIOS.find((s) => s.key === payload.scenarioKey);
  if (!spec) throw new Error(`Unknown scenario key in worker: ${payload.scenarioKey}`);

  installModuleHooks();
  const engines = await loadEngineModules();

  const warmup = createSimulation(SCENARIOS[0], engines);
  for (let i = 0; i < 30; i++) warmup.update(STEP);

  const result = profileScenarioMedian(spec, engines, payload.passes);
  parentPort?.postMessage(result);
}

interface SwarmOptions {
  size: number;
  ticks: number;
  passes: number;
  breakdown: boolean;
  json: boolean;
  intelEnabled: boolean;
}

async function runSwarmBenchmark(opts: SwarmOptions): Promise<void> {
  installModuleHooks();
  const engines = await loadEngineModules();

  const warmup = createSimulation(SCENARIOS[0], engines);
  for (let i = 0; i < 30; i++) warmup.update(STEP);

  const spec: SimulationSpec = {
    key: `SWARM_${opts.size}v${opts.size}`,
    map: "empty_void",
    spawnX: 850,
    fleet: [{ hullClass: "strike_craft", count: opts.size, groupId: 1 }],
  };

  const passResults = Array.from({ length: opts.passes }, () => {
    const sim = createSimulation(spec, engines, opts.intelEnabled);
    const initialShips = sim.ships.length;
    const durations = new Array<number>(opts.ticks);
    const spikes: Array<{ tick: number; ms: number; proj: number }> = [];
    let totalProj = 0;
    let maxProj = 0;
    const spikeFloor = opts.ticks > MID_FIGHT_TICK ? MID_FIGHT_TICK : 0;

    for (let tick = 0; tick < opts.ticks; tick++) {
      const t0 = performance.now();
      sim.update(STEP);
      const ms = performance.now() - t0;
      durations[tick] = ms;
      const proj = sim.projectiles.length;
      totalProj += proj;
      if (proj > maxProj) maxProj = proj;
      if (tick >= spikeFloor) spikes.push({ tick, ms, proj });
    }

    const sorted = [...durations].sort((a, b) => a - b);
    const avg = durations.reduce((a, b) => a + b, 0) / opts.ticks;
    spikes.sort((a, b) => b.ms - a.ms || a.tick - b.tick);

    return {
      initialShips,
      aliveEnd: sim.ships.filter((s) => s.isAlive).length,
      avgProj: totalProj / opts.ticks,
      maxProj,
      avg,
      p50: percentile(sorted, 0.5),
      p95: percentile(sorted, 0.95),
      p99: percentile(sorted, 0.99),
      max: sorted[sorted.length - 1],
      spikes,
    };
  });

  const first = passResults[0];
  for (let i = 1; i < passResults.length; i++) {
    const p = passResults[i];
    if (p.aliveEnd !== first.aliveEnd || p.maxProj !== first.maxProj) {
      throw new Error(
        `Swarm ${opts.size}v${opts.size} non-deterministic across passes: pass 1 (aliveEnd=${first.aliveEnd}, maxProj=${first.maxProj}) vs pass ${i + 1} (aliveEnd=${p.aliveEnd}, maxProj=${p.maxProj})`,
      );
    }
  }

  const inst = runInstrumentedPass(spec, engines, opts.ticks, true, opts.intelEnabled);
  if (inst.aliveEnd !== first.aliveEnd) {
    throw new Error(
      `Swarm ${opts.size}v${opts.size}: instrumented aliveEnd (${inst.aliveEnd}) != uninstrumented aliveEnd (${first.aliveEnd})`,
    );
  }

  const avg = median(passResults.map((p) => p.avg));
  const p50 = median(passResults.map((p) => p.p50));
  const p95 = median(passResults.map((p) => p.p95));
  const p99 = median(passResults.map((p) => p.p99));
  const max = median(passResults.map((p) => p.max));
  const repPass = [...passResults].sort((a, b) => a.avg - b.avg)[Math.floor(passResults.length / 2)];
  const totalInstMs = inst.totalMs || 1;
  const sortedSubs = [...inst.subPhases.entries()].sort((a, b) => b[1].selfMs - a[1].selfMs);

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          mode: "swarm",
          intelEnabled: opts.intelEnabled,
          size: opts.size,
          ticks: opts.ticks,
          passes: opts.passes,
          map: spec.map,
          spawnX: spec.spawnX,
          initialShips: first.initialShips,
          aliveEnd: first.aliveEnd,
          avgProj: round4(first.avgProj),
          maxProj: first.maxProj,
          uninstrumentedMsPerTick: {
            avg: round4(avg),
            p50: round4(p50),
            p95: round4(p95),
            p99: round4(p99),
            max: round4(max),
          },
          spikes: repPass.spikes.slice(0, 5),
          instrumented: {
            totalMs: round4(inst.totalMs),
            msPerTick: round4(inst.totalMs / opts.ticks),
            phasesPct: Object.fromEntries(
              (["nav", "fc", "col", "proj", "other"] as PhaseKey[]).map((k) => [
                k,
                round4((inst.phases[k] / totalInstMs) * 100),
              ]),
            ),
            subPhases: sortedSubs.map(([name, m]) => ({
              name,
              phase: m.phase,
              selfMs: round4(m.selfMs),
              msPerTick: round4(m.selfMs / opts.ticks),
              pct: round4((m.selfMs / totalInstMs) * 100),
              calls: m.calls,
            })),
          },
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(
    `Space Battler Swarm Profiler | ${opts.size}v${opts.size} strike_craft (${first.initialShips} ships) | intel=${opts.intelEnabled ? "on" : "off"} | ${opts.ticks} ticks @ 1/60s | median of ${opts.passes} pass(es) | Node ${process.version} | ${cpus()[0].model}`,
  );
  console.log("");
  const summaryHeader =
    "Swarm    | Map        | Ships(End) | AvgProj | MaxProj |    avg |    p50 |    p95 |    p99 |    max |  nav% |   fc% |  col% | proj% | oth% | Top-3 Spikes (tick:ms)";
  console.log(summaryHeader);
  console.log("-".repeat(summaryHeader.length));
  const pct = (k: PhaseKey) => ((inst.phases[k] / totalInstMs) * 100).toFixed(1).padStart(5);
  const top3 = repPass.spikes
    .slice(0, 3)
    .map((s) => `t${s.tick}:${s.ms.toFixed(2)}`)
    .join(" ");
  console.log(
    [
      `${opts.size}v${opts.size}`.padEnd(8),
      spec.map.padEnd(10),
      `${first.initialShips}(${first.aliveEnd})`.padStart(10),
      first.avgProj.toFixed(1).padStart(7),
      String(first.maxProj).padStart(7),
      avg.toFixed(2).padStart(6),
      p50.toFixed(2).padStart(6),
      p95.toFixed(2).padStart(6),
      p99.toFixed(2).padStart(6),
      max.toFixed(2).padStart(6),
      pct("nav"),
      pct("fc"),
      pct("col"),
      pct("proj"),
      ((inst.phases.other / totalInstMs) * 100).toFixed(1).padStart(4),
      top3,
    ].join(" | "),
  );

  if (opts.breakdown) {
    console.log(
      `\nInstrumented exclusive-self-time breakdown (total=${inst.totalMs.toFixed(1)}ms, ${(inst.totalMs / opts.ticks).toFixed(2)}ms/tick):`,
    );
    const bdHeader =
      "Subphase                 | Phase |  ms/tick |   total ms |  share |     calls";
    console.log(bdHeader);
    console.log("-".repeat(bdHeader.length));
    for (const [name, m] of sortedSubs) {
      const perTick = (m.selfMs / opts.ticks).toFixed(3).padStart(8);
      const total = m.selfMs.toFixed(2).padStart(10);
      const share = `${((m.selfMs / totalInstMs) * 100).toFixed(1)}%`.padStart(6);
      console.log(
        [
          name.padEnd(24),
          m.phase.padEnd(5),
          perTick,
          total,
          share,
          String(m.calls).padStart(9),
        ].join(" | "),
      );
    }
    const accountedSelf = sortedSubs.reduce((acc, [, m]) => acc + m.selfMs, 0);
    const uninstrumentedOther = Math.max(0, inst.totalMs - accountedSelf);
    if (uninstrumentedOther > 0.01) {
      console.log(
        [
          "uninstrumented_other".padEnd(24),
          "other".padEnd(5),
          (uninstrumentedOther / opts.ticks).toFixed(3).padStart(8),
          uninstrumentedOther.toFixed(2).padStart(10),
          `${((uninstrumentedOther / totalInstMs) * 100).toFixed(1)}%`.padStart(6),
          "-".padStart(9),
        ].join(" | "),
      );
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let verbose = false;
  let breakdown = false;
  let breakdownExplicit = false;
  let swarm = false;
  let swarmSize = 500;
  let swarmTicks = 300;
  let intelEnabled = false;
  let json = false;
  let filter: ScenarioKey | null = null;
  let saveBaselinePath: string | null = null;
  let checkBaselinePath: string | null = null;
  let thresholdPct = DEFAULT_THRESHOLD_PCT;
  let passesOverride: number | null = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--verbose") {
      verbose = true;
      breakdown = true;
      breakdownExplicit = true;
    } else if (args[i] === "--breakdown") {
      breakdown = true;
      breakdownExplicit = true;
    } else if (args[i] === "--no-breakdown") {
      breakdown = false;
      breakdownExplicit = true;
    } else if (args[i] === "--swarm") {
      swarm = true;
    } else if (args[i] === "--intel") {
      intelEnabled = true;
    } else if (args[i] === "--size") {
      const val = Number(args[++i]);
      if (!Number.isInteger(val) || val < 1) {
        throw new Error(`Invalid --size value (expected positive integer)`);
      }
      swarmSize = val;
    } else if (args[i] === "--ticks") {
      const val = Number(args[++i]);
      if (!Number.isInteger(val) || val < 1) {
        throw new Error(`Invalid --ticks value (expected positive integer)`);
      }
      swarmTicks = val;
    } else if (args[i] === "--json") {
      json = true;
    } else if (args[i] === "--scenario") {
      const val = args[++i]?.toUpperCase();
      if (val === "A" || val === "B" || val === "C" || val === "D") filter = val;
      else throw new Error(`Invalid --scenario value: ${val ?? "missing"} (expected A|B|C|D)`);
    } else if (args[i] === "--save-baseline") {
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        saveBaselinePath = next;
        i++;
      } else {
        saveBaselinePath = DEFAULT_BASELINE_PATH;
      }
    } else if (args[i] === "--check") {
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        checkBaselinePath = next;
        i++;
      } else {
        checkBaselinePath = DEFAULT_BASELINE_PATH;
      }
    } else if (args[i] === "--threshold") {
      const val = Number(args[++i]);
      if (!Number.isFinite(val) || val < 0) {
        throw new Error(`Invalid --threshold value (expected non-negative number)`);
      }
      thresholdPct = val;
    } else if (args[i] === "--passes") {
      const val = Number(args[++i]);
      if (!Number.isInteger(val) || val < 1) {
        throw new Error(`Invalid --passes value (expected positive integer)`);
      }
      passesOverride = val;
    } else if (args[i] === "--fast") {
      passesOverride = 1;
    } else throw new Error(`Unknown option: ${args[i]}`);
  }

  if (swarm) {
    await runSwarmBenchmark({
      size: swarmSize,
      ticks: swarmTicks,
      passes: passesOverride ?? 1,
      breakdown: breakdownExplicit ? breakdown : true,
      json,
      intelEnabled,
    });
    return;
  }

  const isBaselineMode = Boolean(saveBaselinePath || checkBaselinePath);
  const passes = passesOverride ?? (isBaselineMode ? 3 : 1);
  const selected = filter ? SCENARIOS.filter((s) => s.key === filter) : SCENARIOS;

  let results: MedianScenarioResult[];
  if (selected.length > 1 && !isBaselineMode) {
    results = await Promise.all(selected.map((spec) => runScenarioInWorker(spec, passes)));
  } else {
    installModuleHooks();
    const engines = await loadEngineModules();

    // JIT warmup before deterministic measurement.
    const warmup = createSimulation(SCENARIOS[0], engines);
    for (let i = 0; i < 30; i++) warmup.update(STEP);

    results = selected.map((spec) => profileScenarioMedian(spec, engines, passes));
  }

  console.log(
    `Space Battler Scenario Profiler | ${TICKS} ticks @ 1/60s | median of ${passes} passes | Node ${process.version} | ${cpus()[0].model}`,
  );
  console.log("");
  const header =
    "Scen | Name                | Map            | Ships(End) | MaxProj |   avg |   p50 |   p95 |   p99 |   max |  nav% |   fc% |  col% | proj% | oth% | Top-3 Spikes (tick:ms)";
  console.log(header);
  console.log("-".repeat(header.length));

  for (const r of results) {
    const t = r.inst.totalMs || 1;
    const pct = (k: PhaseKey) => ((r.inst.phases[k] / t) * 100).toFixed(1).padStart(5);
    const top3 = r.spikes
      .slice(0, 3)
      .map((s) => `t${s.tick}:${s.ms.toFixed(2)}`)
      .join(" ");
    console.log(
      [
        ` ${r.spec.key}  `,
        r.spec.name.padEnd(19),
        r.spec.map.padEnd(14),
        `${r.initialShips}(${r.aliveEnd})`.padStart(10),
        String(r.maxProj).padStart(7),
        r.avg.toFixed(2).padStart(5),
        r.p50.toFixed(2).padStart(5),
        r.p95.toFixed(2).padStart(5),
        r.p99.toFixed(2).padStart(5),
        r.max.toFixed(2).padStart(5),
        pct("nav"),
        pct("fc"),
        pct("col"),
        pct("proj"),
        ((r.inst.phases.other / t) * 100).toFixed(1).padStart(4),
        top3,
      ].join(" | "),
    );
  }

  if (breakdown) {
    console.log("\nCumulative sub-phase breakdown (ms/tick and % of total tick):");
    const cols: Array<{ title: string; width: number }> = [
      { title: "updateShipNavigation", width: 20 },
      { title: "FighterMissionSystem", width: 20 },
      { title: "acquireMountTarget", width: 18 },
      { title: "prepareNavContext", width: 17 },
      { title: "findNavTarget", width: 13 },
      { title: "tick_other", width: 12 },
      { title: "proj", width: 12 },
      { title: "col", width: 12 },
    ];
    const bdHeader = ["Scen", ...cols.map((c) => c.title.padStart(c.width))].join(" | ");
    console.log(bdHeader);
    console.log("-".repeat(bdHeader.length));
    for (const r of results) {
      const t = r.inst.totalMs || 1;
      const sub = (k: string) => r.inst.subPhases.get(k)?.selfMs ?? 0;
      const fms = sub("nav.wings") + sub("nav.cycle");
      const values = [
        sub("nav.shipNav"),
        fms,
        sub("fc.acquire"),
        sub("nav.prepCtx"),
        sub("nav.findTarget"),
        r.inst.phases.other,
        r.inst.phases.proj,
        r.inst.phases.col,
      ];
      console.log(
        [
          ` ${r.spec.key}  `,
          ...values.map((ms, idx) => formatBreakdownCell(ms, t, cols[idx].width)),
        ].join(" | "),
      );
    }
  }

  if (verbose) {
    for (const r of results) {
      console.log(
        `\n[${r.spec.key}: ${r.spec.name}] Top-10 mid-fight spikes (tick >= ${MID_FIGHT_TICK}):`,
      );
      console.log(
        `  ${r.spikes
          .slice(0, 10)
          .map((s) => `t${s.tick}:${s.ms.toFixed(2)}ms(p=${s.proj})`)
          .join("  ")}`,
      );
      console.log("  Sub-phase timings (total ms / % of instrumented):");
      const subs = [...r.inst.subPhases.entries()].sort((a, b) => b[1].selfMs - a[1].selfMs);
      for (const [k, v] of subs) {
        const share = ((v.selfMs / (r.inst.totalMs || 1)) * 100).toFixed(1);
        console.log(
          `    ${k.padEnd(15)} ${v.selfMs.toFixed(2).padStart(7)}ms (${share.padStart(5)}%)  calls=${v.calls}`,
        );
      }
    }
  }
  if (saveBaselinePath) {
    saveBaseline(saveBaselinePath, results, passes);
  }

  if (checkBaselinePath) {
    const passed = checkBaseline(checkBaselinePath, thresholdPct, results);
    if (!passed) process.exitCode = 1;
  }
}

void (isMainThread ? main() : runWorker());
