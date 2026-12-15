import { cpus } from "node:os";
import { performance } from "node:perf_hooks";
import type { BattleMapId } from "../src/engine/battleMaps";
import { BeamLaserSystem } from "../src/engine/beamLaserSystem";
import { CollisionContactSolver } from "../src/engine/collisionContactSolver";
import { FighterMissionSystem } from "../src/engine/fighterMissionSystem";
import { buildFleetFromSlots, type FleetSlot } from "../src/engine/fleetBuilder";
import { HarmonicShieldSystem } from "../src/engine/harmonicShieldSystem";
import { ProjectileEngine } from "../src/engine/projectileEngine";
import { ShieldHavenSystem } from "../src/engine/shieldHaven";
import { ShipWeaponSystem } from "../src/engine/shipWeaponSystem";
import { ClientCombatSimulation } from "../src/engine/simulation";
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

function createSimulation(spec: ScenarioSpec): ClientCombatSimulation {
  const sim = new ClientCombatSimulation(spec.map);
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
    const ships = buildFleetFromSlots(
      slots,
      team,
      team === 0 ? -spec.spawnX : spec.spawnX,
      team === 0 ? 0 : Math.PI,
    );
    for (const ship of ships) sim.addShip(ship);
  }
  return sim;
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))];
}

function runInstrumentedPass(spec: ScenarioSpec) {
  const sim = createSimulation(spec);
  const subPhases = new Map<string, { phase: PhaseKey; selfMs: number; calls: number }>();
  const stack: Array<{ childMs: number }> = [];
  const restores: Array<() => void> = [];

  const patch = (proto: object, key: string, subKey: string, phase: PhaseKey) => {
    const record = proto as Record<string, (...args: unknown[]) => unknown>;
    const original = record[key];
    if (typeof original !== "function") return;
    const metric = subPhases.get(subKey) ?? { phase, selfMs: 0, calls: 0 };
    subPhases.set(subKey, metric);
    record[key] = function (...args: unknown[]) {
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
    restores.push(() => {
      record[key] = original;
    });
  };

  patch(ClientCombatSimulation.prototype, "updateShipMovement", "nav.move", "nav");
  patch(FighterMissionSystem.prototype, "ensureWings", "nav.wings", "nav");
  patch(FighterMissionSystem.prototype, "updateWings", "nav.wings", "nav");
  patch(FighterMissionSystem.prototype, "updateCycle", "nav.cycle", "nav");
  patch(CollisionContactSolver.prototype, "resolveShipCollisions", "col.ships", "col");
  patch(CollisionContactSolver.prototype, "resolveCruiserClearance", "col.clearance", "col");
  patch(ShieldHavenSystem.prototype, "attachGuests", "col.haven", "col");
  patch(ShipWeaponSystem.prototype, "updateTurretAim", "fc.aim", "fc");
  patch(ShipWeaponSystem.prototype, "fireWeapon", "fc.fire", "fc");
  patch(BeamLaserSystem.prototype, "prepareBeam", "fc.beam", "fc");
  patch(BeamLaserSystem.prototype, "updateBeam", "fc.beam", "fc");
  patch(ProjectileEngine.prototype, "updateProjectiles", "proj.step", "proj");
  patch(HarmonicShieldSystem.prototype, "update", "other.harmonic", "other");
  patch(ShieldHavenSystem.prototype, "refreshAmplification", "other.haven", "other");
  patch(ShieldHavenSystem.prototype, "cleanup", "other.haven", "other");

  let totalMs = 0;
  try {
    const start = performance.now();
    for (let tick = 0; tick < TICKS; tick++) sim.update(STEP);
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

function profileScenario(spec: ScenarioSpec) {
  const sim = createSimulation(spec);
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
  const inst = runInstrumentedPass(spec);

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

function main(): void {
  const args = process.argv.slice(2);
  let verbose = false;
  let filter: ScenarioKey | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--verbose") verbose = true;
    else if (args[i] === "--scenario") {
      const val = args[++i]?.toUpperCase();
      if (val === "A" || val === "B" || val === "C" || val === "D") filter = val;
      else throw new Error(`Invalid --scenario value: ${val ?? "missing"} (expected A|B|C|D)`);
    } else throw new Error(`Unknown option: ${args[i]}`);
  }

  // JIT warmup before deterministic measurement.
  const warmup = createSimulation(SCENARIOS[0]);
  for (let i = 0; i < 30; i++) warmup.update(STEP);

  const selected = filter ? SCENARIOS.filter((s) => s.key === filter) : SCENARIOS;
  const results = selected.map(profileScenario);

  console.log(
    `Space Battler Scenario Profiler | ${TICKS} ticks @ 1/60s | Node ${process.version} | ${cpus()[0].model}`,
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
}

main();
