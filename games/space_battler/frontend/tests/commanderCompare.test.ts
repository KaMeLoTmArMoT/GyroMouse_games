import { describe, expect, it } from "vitest";
import { type ComparableRun, compareRunSets } from "../bench/commanderCompare";

function makeRun(
  fixture: string,
  seed: number,
  swapped: boolean,
  alive: [number, number],
  structure: [number, number],
  winnerTeam: number | null,
): ComparableRun {
  return {
    fixture,
    seed,
    swapped,
    vitals: [
      { ships: 5, alive: alive[0], hp: structure[0], armor: 20, shield: 5 },
      { ships: 5, alive: alive[1], hp: structure[1], armor: 20, shield: 5 },
    ],
    alive,
    powerShare: [alive[0] * 10, alive[1] * 10],
    winnerTeam,
    timeS: 100,
  };
}

describe("commander benchmark comparison", () => {
  it("pairs by fixture, seed, and side swap and reports deltas and stability", () => {
    const control: ComparableRun[] = [
      makeRun("f1", 42, false, [2, 2], [100, 100], 0),
      makeRun("f1", 42, true, [3, 2], [120, 110], 0),
    ];
    const candidate: ComparableRun[] = [
      makeRun("f1", 42, false, [3, 2], [140, 100], 0),
      makeRun("f1", 42, true, [2, 2], [100, 110], 1),
    ];
    const result = compareRunSets(control, candidate);
    expect(result.pairs).toBe(2);
    expect(result.unmatchedControl).toBe(0);
    expect(result.unmatchedCandidate).toBe(0);
    const fixture = result.fixtures[0];
    expect(fixture.pairs).toBe(2);
    expect(fixture.control.alive).toEqual([2.5, 2]);
    expect(fixture.candidate.alive).toEqual([2.5, 2]);
    expect(fixture.delta.alive).toEqual([0, 0]);
    expect(fixture.delta.hp[0]).toBeCloseTo(10);
    expect(fixture.stability[0].aliveBetter).toBe(1);
    expect(fixture.stability[0].aliveWorse).toBe(1);
    expect(fixture.stability[0].aliveEqual).toBe(0);
    expect(fixture.stability[0].structureBetter).toBe(1);
    expect(fixture.stability[0].structureWorse).toBe(1);
    expect(fixture.control.wins[0]).toBe(2);
    expect(fixture.candidate.wins[0]).toBe(1);
    expect(fixture.candidate.wins[1]).toBe(1);
    expect(fixture.delta.wins).toEqual([-1, 1]);
  });

  it("counts unmatched rows and tolerates different fixture order", () => {
    const control = [
      makeRun("f1", 1, false, [1, 1], [10, 10], 0),
      makeRun("f2", 1, false, [1, 1], [10, 10], 0),
    ];
    const candidate = [
      makeRun("f2", 1, false, [2, 2], [30, 30], 0),
      makeRun("f1", 1, false, [2, 2], [30, 30], 0),
      makeRun("f3", 1, false, [1, 1], [10, 10], 0),
    ];
    const result = compareRunSets(control, candidate);
    expect(result.pairs).toBe(2);
    expect(result.unmatchedControl).toBe(0);
    expect(result.unmatchedCandidate).toBe(1);
    expect(result.fixtures.map((entry) => entry.fixture)).toEqual(["f2", "f1"]);
    expect(result.fixtures[0].delta.alive).toEqual([1, 1]);
  });

  it("rejects duplicate run keys and empty matches", () => {
    const duplicate = [
      makeRun("f1", 1, false, [1, 1], [10, 10], 0),
      makeRun("f1", 1, false, [1, 1], [10, 10], 0),
    ];
    expect(() => compareRunSets(duplicate, duplicate)).toThrow(/Duplicate/);
    expect(() =>
      compareRunSets(
        [makeRun("f1", 1, false, [1, 1], [10, 10], 0)],
        [makeRun("f2", 1, false, [1, 1], [10, 10], 0)],
      ),
    ).toThrow(/No paired runs matched/);
  });

  it("aggregates by commander role (CMD vs BASE) when candidate runs are one-sided", () => {
    const control: ComparableRun[] = [
      { ...makeRun("f1", 42, false, [2, 2], [100, 100], 1), commanderSide: "off" },
      { ...makeRun("f1", 42, true, [2, 2], [100, 100], 0), commanderSide: "off" },
    ];
    // Base run has commander on team0 (wins +1 alive, +50 hp); swapped run has commander on team1 (wins +1 alive, +50 hp).
    const candidate: ComparableRun[] = [
      { ...makeRun("f1", 42, false, [3, 1], [150, 80], 0), commanderSide: "team0" },
      { ...makeRun("f1", 42, true, [1, 3], [80, 150], 1), commanderSide: "team1" },
    ];
    const result = compareRunSets(control, candidate);
    expect(result.aggregationMode).toBe("role");
    expect(result.slotLabels).toEqual(["CMD", "BASE"]);
    const fixture = result.fixtures[0];
    expect(fixture.delta.alive).toEqual([1, -1]);
    expect(fixture.delta.hp).toEqual([50, -20]);
    expect(fixture.control.wins).toEqual([0, 2]);
    expect(fixture.candidate.wins).toEqual([2, 0]);
    expect(fixture.delta.wins).toEqual([2, -2]);
    expect(fixture.stability[0].aliveBetter).toBe(2);
    expect(fixture.stability[0].aliveWorse).toBe(0);
    expect(fixture.stability[1].aliveWorse).toBe(2);
  });

  it("keeps team aggregation mode for symmetric commander runs", () => {
    const control: ComparableRun[] = [
      { ...makeRun("f1", 7, false, [2, 2], [100, 100], 0), commanderSide: "off" },
    ];
    const candidate: ComparableRun[] = [
      { ...makeRun("f1", 7, false, [3, 2], [120, 100], 0), commanderSide: "both" },
    ];
    const result = compareRunSets(control, candidate);
    expect(result.aggregationMode).toBe("team");
    expect(result.slotLabels).toEqual(["T0", "T1"]);
  });
});
