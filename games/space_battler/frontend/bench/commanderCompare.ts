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

export interface RunSetComparison {
  pairs: number;
  unmatchedControl: number;
  unmatchedCandidate: number;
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

function accumulateAverages(target: Averages, run: ComparableRun): void {
  for (const team of [0, 1] as const) {
    target.alive[team] += run.alive[team];
    target.hp[team] += run.vitals[team].hp;
    target.armor[team] += run.vitals[team].armor;
    target.shield[team] += run.vitals[team].shield;
    target.powerShare[team] += run.powerShare[team];
    if (run.winnerTeam === team) target.wins[team]++;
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
    for (const team of [0, 1] as const) {
      const controlTeam = pair.control.telemetry.teams[team];
      const candidateTeam = pair.candidate.telemetry.teams[team];
      sum.outOfCombatShare[team] += candidateTeam.outOfCombatShare - controlTeam.outOfCombatShare;
      sum.formS[team] += candidateTeam.formS - controlTeam.formS;
      sum.focusDamageShare[team] += candidateTeam.focusDamageShare - controlTeam.focusDamageShare;
      sum.overkillShare[team] += candidateTeam.overkillShare - controlTeam.overkillShare;
      sum.focusSwitches[team] += candidateTeam.focusSwitches - controlTeam.focusSwitches;
      sum.directiveChanges[team] += candidateTeam.directiveChanges - controlTeam.directiveChanges;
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

  const fixtures: FixtureComparison[] = [];
  for (const [fixture, pairs] of byFixture) {
    const controlAvg = emptyAverages();
    const candidateAvg = emptyAverages();
    const stability: [TeamStability, TeamStability] = [emptyStability(), emptyStability()];
    for (const pair of pairs) {
      accumulateAverages(controlAvg, pair.control);
      accumulateAverages(candidateAvg, pair.candidate);
      for (const team of [0, 1] as const) {
        const ctrlAlive = pair.control.alive[team];
        const candAlive = pair.candidate.alive[team];
        if (candAlive > ctrlAlive) stability[team].aliveBetter++;
        else if (candAlive < ctrlAlive) stability[team].aliveWorse++;
        else stability[team].aliveEqual++;
        const ctrlStructure = structure(pair.control, team);
        const candStructure = structure(pair.candidate, team);
        if (candStructure > ctrlStructure + 1e-6) stability[team].structureBetter++;
        else if (candStructure < ctrlStructure - 1e-6) stability[team].structureWorse++;
        else stability[team].structureEqual++;
      }
    }
    divideAverages(controlAvg, pairs.length);
    divideAverages(candidateAvg, pairs.length);
    const telemetry = telemetryDelta(pairs);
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
    fixtures,
  };
}
