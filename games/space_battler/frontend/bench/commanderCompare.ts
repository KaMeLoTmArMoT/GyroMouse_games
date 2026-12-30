// Paired comparison for commander benchmark runs.
// Pairs runs by (fixture, seed, side-swap) and reports candidate-minus-control deltas
// plus per-pair stability counts. Inputs are plain JSON-compatible run rows.
import type { CommanderBattleTelemetryReport } from "./commanderTelemetry";

export interface TeamVitalsLike {
  ships: number;
  alive: number;
  hp: number;
  armor: number;
  shield: number;
}

export interface ComparableRun {
  fixture: string;
  seed: number;
  swapped: boolean;
  commanderSide?: "both" | "team0" | "team1" | "off";
  vitals: readonly [TeamVitalsLike, TeamVitalsLike];
  alive: readonly [number, number];
  powerShare: readonly [number, number];
  winnerTeam: number | null;
  timeS: number;
  telemetry?: CommanderBattleTelemetryReport;
}

export interface TeamStability {
  aliveBetter: number;
  aliveWorse: number;
  aliveEqual: number;
  structureBetter: number;
  structureWorse: number;
  structureEqual: number;
}

export interface Averages {
  alive: [number, number];
  hp: [number, number];
  armor: [number, number];
  shield: [number, number];
  powerShare: [number, number];
  wins: [number, number];
  avgTimeS: number;
}

export interface TelemetryDeltaSummary {
  outOfCombatShare: [number, number];
  formS: [number, number];
  focusDamageShare: [number, number];
  overkillShare: [number, number];
  focusSwitches: [number, number];
  directiveChanges: [number, number];
}

export interface FixtureComparison {
  fixture: string;
  pairs: number;
  control: Averages;
  candidate: Averages;
  delta: Averages & { avgTimeS: number };
  stability: [TeamStability, TeamStability];
  telemetryDelta?: TelemetryDeltaSummary;
}

export type ComparisonAggregationMode = "team" | "role";

export interface RunSetComparison {
  pairs: number;
  unmatchedControl: number;
  unmatchedCandidate: number;
  aggregationMode: ComparisonAggregationMode;
  slotLabels: [string, string];
  fixtures: FixtureComparison[];
}

function pairKey(run: Pick<ComparableRun, "fixture" | "seed" | "swapped">): string {
  return `${run.fixture}|${run.seed}|${run.swapped ? "swap" : "base"}`;
}

function indexRuns(rows: readonly ComparableRun[], label: string): Map<string, ComparableRun> {
  const map = new Map<string, ComparableRun>();
  for (const row of rows) {
    const key = pairKey(row);
    if (map.has(key)) throw new Error(`Duplicate ${label} run key: ${key}`);
    map.set(key, row);
  }
  return map;
}

function structure(run: ComparableRun, team: 0 | 1): number {
  const vitals = run.vitals[team];
  return vitals.hp + vitals.armor + vitals.shield;
}

function emptyAverages(): Averages {
  return {
    alive: [0, 0],
    hp: [0, 0],
    armor: [0, 0],
    shield: [0, 0],
    powerShare: [0, 0],
    wins: [0, 0],
    avgTimeS: 0,
  };
}

function isOneSidedCommanderSide(
  side: ComparableRun["commanderSide"],
): side is "team0" | "team1" {
  return side === "team0" || side === "team1";
}

function slotTeamMap(
  candidate: ComparableRun,
  mode: ComparisonAggregationMode,
): readonly [0 | 1, 0 | 1] {
  if (mode === "role" && candidate.commanderSide === "team1") return [1, 0];
  return [0, 1];
}

function accumulateAverages(
  target: Averages,
  run: ComparableRun,
  slotToTeam: readonly [0 | 1, 0 | 1],
): void {
  for (const slot of [0, 1] as const) {
    const team = slotToTeam[slot];
    target.alive[slot] += run.alive[team];
    target.hp[slot] += run.vitals[team].hp;
    target.armor[slot] += run.vitals[team].armor;
    target.shield[slot] += run.vitals[team].shield;
    target.powerShare[slot] += run.powerShare[team];
    if (run.winnerTeam === team) target.wins[slot]++;
  }
  target.avgTimeS += run.timeS;
}

function divideAverages(target: Averages, count: number): void {
  const divisor = Math.max(1, count);
  for (const team of [0, 1] as const) {
    target.alive[team] /= divisor;
    target.hp[team] /= divisor;
    target.armor[team] /= divisor;
    target.shield[team] /= divisor;
    target.powerShare[team] /= divisor;
  }
  target.avgTimeS /= divisor;
}

function deltaAverages(control: Averages, candidate: Averages): Averages {
  const delta = emptyAverages();
  for (const team of [0, 1] as const) {
    delta.alive[team] = candidate.alive[team] - control.alive[team];
    delta.hp[team] = candidate.hp[team] - control.hp[team];
    delta.armor[team] = candidate.armor[team] - control.armor[team];
    delta.shield[team] = candidate.shield[team] - control.shield[team];
    delta.powerShare[team] = candidate.powerShare[team] - control.powerShare[team];
    delta.wins[team] = candidate.wins[team] - control.wins[team];
  }
  delta.avgTimeS = candidate.avgTimeS - control.avgTimeS;
  return delta;
}

function emptyStability(): TeamStability {
  return {
    aliveBetter: 0,
    aliveWorse: 0,
    aliveEqual: 0,
    structureBetter: 0,
    structureWorse: 0,
    structureEqual: 0,
  };
}

function telemetryDelta(
  pairs: ReadonlyArray<{ control: ComparableRun; candidate: ComparableRun }>,
  mode: ComparisonAggregationMode,
): TelemetryDeltaSummary | undefined {
  let count = 0;
  const sum = {
    outOfCombatShare: [0, 0],
    formS: [0, 0],
    focusDamageShare: [0, 0],
    overkillShare: [0, 0],
    focusSwitches: [0, 0],
    directiveChanges: [0, 0],
  };
  for (const pair of pairs) {
    if (!pair.control.telemetry || !pair.candidate.telemetry) continue;
    count++;
    const slotToTeam = slotTeamMap(pair.candidate, mode);
    for (const slot of [0, 1] as const) {
      const team = slotToTeam[slot];
      const controlTeam = pair.control.telemetry.teams[team];
      const candidateTeam = pair.candidate.telemetry.teams[team];
      sum.outOfCombatShare[slot] += candidateTeam.outOfCombatShare - controlTeam.outOfCombatShare;
      sum.formS[slot] += candidateTeam.formS - controlTeam.formS;
      sum.focusDamageShare[slot] += candidateTeam.focusDamageShare - controlTeam.focusDamageShare;
      sum.overkillShare[slot] += candidateTeam.overkillShare - controlTeam.overkillShare;
      sum.focusSwitches[slot] += candidateTeam.focusSwitches - controlTeam.focusSwitches;
      sum.directiveChanges[slot] += candidateTeam.directiveChanges - controlTeam.directiveChanges;
    }
  }
  if (count === 0) return undefined;
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    outOfCombatShare: [
      round(sum.outOfCombatShare[0] / count),
      round(sum.outOfCombatShare[1] / count),
    ],
    formS: [round(sum.formS[0] / count), round(sum.formS[1] / count)],
    focusDamageShare: [
      round(sum.focusDamageShare[0] / count),
      round(sum.focusDamageShare[1] / count),
    ],
    overkillShare: [round(sum.overkillShare[0] / count), round(sum.overkillShare[1] / count)],
    focusSwitches: [round(sum.focusSwitches[0] / count), round(sum.focusSwitches[1] / count)],
    directiveChanges: [
      round(sum.directiveChanges[0] / count),
      round(sum.directiveChanges[1] / count),
    ],
  };
}

export function compareRunSets(
  controlRows: readonly ComparableRun[],
  candidateRows: readonly ComparableRun[],
): RunSetComparison {
  const controlByKey = indexRuns(controlRows, "control");
  const candidateByKey = indexRuns(candidateRows, "candidate");
  const matched: Array<{ control: ComparableRun; candidate: ComparableRun }> = [];
  const byFixture = new Map<string, Array<{ control: ComparableRun; candidate: ComparableRun }>>();
  let unmatchedCandidate = 0;
  for (const candidate of candidateRows) {
    const control = controlByKey.get(pairKey(candidate));
    if (!control) {
      unmatchedCandidate++;
      continue;
    }
    const pair = { control, candidate };
    matched.push(pair);
    const list = byFixture.get(candidate.fixture) ?? [];
    list.push(pair);
    byFixture.set(candidate.fixture, list);
  }
  let unmatchedControl = 0;
  for (const control of controlRows) {
    if (!candidateByKey.has(pairKey(control))) unmatchedControl++;
  }
  if (matched.length === 0) throw new Error("No paired runs matched between control and candidate");

  const aggregationMode: ComparisonAggregationMode = matched.every((pair) =>
    isOneSidedCommanderSide(pair.candidate.commanderSide),
  )
    ? "role"
    : "team";
  const slotLabels: [string, string] = aggregationMode === "role" ? ["CMD", "BASE"] : ["T0", "T1"];

  const fixtures: FixtureComparison[] = [];
  for (const [fixture, pairs] of byFixture) {
    const controlAvg = emptyAverages();
    const candidateAvg = emptyAverages();
    const stability: [TeamStability, TeamStability] = [emptyStability(), emptyStability()];
    for (const pair of pairs) {
      const slotToTeam = slotTeamMap(pair.candidate, aggregationMode);
      accumulateAverages(controlAvg, pair.control, slotToTeam);
      accumulateAverages(candidateAvg, pair.candidate, slotToTeam);
      for (const slot of [0, 1] as const) {
        const team = slotToTeam[slot];
        const ctrlAlive = pair.control.alive[team];
        const candAlive = pair.candidate.alive[team];
        if (candAlive > ctrlAlive) stability[slot].aliveBetter++;
        else if (candAlive < ctrlAlive) stability[slot].aliveWorse++;
        else stability[slot].aliveEqual++;
        const ctrlStructure = structure(pair.control, team);
        const candStructure = structure(pair.candidate, team);
        if (candStructure > ctrlStructure + 1e-6) stability[slot].structureBetter++;
        else if (candStructure < ctrlStructure - 1e-6) stability[slot].structureWorse++;
        else stability[slot].structureEqual++;
      }
    }
    divideAverages(controlAvg, pairs.length);
    divideAverages(candidateAvg, pairs.length);
    const telemetry = telemetryDelta(pairs, aggregationMode);
    fixtures.push({
      fixture,
      pairs: pairs.length,
      control: controlAvg,
      candidate: candidateAvg,
      delta: deltaAverages(controlAvg, candidateAvg),
      stability,
      ...(telemetry ? { telemetryDelta: telemetry } : {}),
    });
  }

  return {
    pairs: matched.length,
    unmatchedControl,
    unmatchedCandidate,
    aggregationMode,
    slotLabels,
    fixtures,
  };
}
