import { describe, expect, it, vi } from "vitest";
import { SimulationPresentationMetadataPacker } from "../engine/simulationPresentationMetadata";
import type { CommandOverlayEntry } from "../engine/simulationPresentationMetadata";
import { ClientCombatSimulation } from "../engine/simulation";
import type { ShipState } from "../types/combat";
import { drawCommandOverlays } from "./tacticalOverlays";

function mockCtx() {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const ctx = {
    save: vi.fn(() => calls.push({ op: "save", args: [] })),
    restore: vi.fn(() => calls.push({ op: "restore", args: [] })),
    scale: vi.fn(),
    translate: vi.fn(),
    beginPath: vi.fn(() => calls.push({ op: "beginPath", args: [] })),
    moveTo: vi.fn((x: number, y: number) => calls.push({ op: "moveTo", args: [x, y] })),
    lineTo: vi.fn((x: number, y: number) => calls.push({ op: "lineTo", args: [x, y] })),
    arc: vi.fn((x: number, y: number, r: number) => calls.push({ op: "arc", args: [x, y, r] })),
    closePath: vi.fn(),
    stroke: vi.fn(() => calls.push({ op: "stroke", args: [] })),
    fill: vi.fn(() => calls.push({ op: "fill", args: [] })),
    fillText: vi.fn((text: string) => calls.push({ op: "fillText", args: [text] })),
    setLineDash: vi.fn((dash: number[]) => calls.push({ op: "setLineDash", args: [dash] })),
    strokeStyle: "",
    fillStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    font: "",
    textAlign: "left",
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

function makeShip(overrides: Partial<ShipState>): ShipState {
  return {
    id: "s1",
    team: 0,
    groupId: 1,
    isAlive: true,
    isDocked: false,
    isDebris: false,
    pos: [0, 0],
    size: 20,
    ...overrides,
  } as ShipState;
}

describe("drawCommandOverlays", () => {
  it("does not throw or draw when commands or ships are empty", () => {
    const { ctx, calls } = mockCtx();
    drawCommandOverlays(ctx, [], [makeShip({})], 1, 1);
    drawCommandOverlays(
      ctx,
      [{ team: 0, groupId: 1, focusTargetId: "missing", waypoint: null, retreatPoint: null }],
      [],
      1,
      1,
    );
    expect(calls).toHaveLength(0);
  });

  it("skips missing targets without throwing and ignores docked/dead ships in centroid", () => {
    const { ctx, calls } = mockCtx();
    const ships = [
      makeShip({ id: "a1", team: 0, groupId: 1, pos: [100, 200] }),
      makeShip({ id: "a2", team: 0, groupId: 1, pos: [9999, 9999], isDocked: true }),
      makeShip({ id: "a3", team: 0, groupId: 1, pos: [9999, 9999], isAlive: false }),
      makeShip({ id: "e1", team: 1, groupId: 1, pos: [500, 200], size: 30 }),
    ];
    const commands: CommandOverlayEntry[] = [
      {
        team: 0,
        groupId: 1,
        focusTargetId: "does_not_exist",
        waypoint: null,
        retreatPoint: null,
      },
      {
        team: 0,
        groupId: 1,
        focusTargetId: "e1",
        waypoint: [300, 400],
        retreatPoint: [300, 400],
        directive: "anti_screen",
      },
    ];
    expect(() => drawCommandOverlays(ctx, commands, ships, 0.7, 0.5)).not.toThrow();
    const moveTos = calls.filter((c) => c.op === "moveTo");
    // Starts from alive non-docked centroid (100, 200), not polluted by docked/dead ships
    expect(moveTos[0].args).toEqual([100, 200]);
    // Duplicate waypoint matching retreatPoint should only draw one route line + one focus arrow
    const arcs = calls.filter((c) => c.op === "arc");
    expect(arcs).toHaveLength(2); // retreat ring + inner dot
    expect(calls.some((c) => c.op === "fillText" && c.args[0] === "ANTI-SCREEN")).toBe(true);
  });

  it("hides enemy commands when fogOfWarEnabled is on", () => {
    const { ctx, calls } = mockCtx();
    const ships = [
      makeShip({ id: "e1", team: 1, groupId: 1, pos: [200, 200] }),
      makeShip({ id: "b1", team: 0, groupId: 1, pos: [0, 0] }),
    ];
    drawCommandOverlays(
      ctx,
      [{ team: 1, groupId: 1, focusTargetId: "b1", waypoint: [50, 50], retreatPoint: null }],
      ships,
      1,
      1,
      "blue",
      true,
    );
    expect(calls.filter((c) => c.op === "stroke")).toHaveLength(0);
  });
});

describe("SimulationPresentationMetadataPacker activeCommands", () => {
  it("omits activeCommands when commandLayerEnabled is false and packs them when enabled", () => {
    const disabledSim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: false });
    const disabledMeta = new SimulationPresentationMetadataPacker().pack(disabledSim);
    expect(disabledMeta.activeCommands).toBeUndefined();

    const enabledSim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: true });
    enabledSim.issueTeamCommand({
      team: 0,
      groupId: 2,
      source: "group",
      ttlS: 10,
      focusTargetId: "enemy-1",
      waypoint: [120, -40],
      retreatPoint: null,
      directive: "anti_screen",
      order: { priority: "strike_craft" },
      reason: "test",
    });
    const enabledMeta = new SimulationPresentationMetadataPacker().pack(enabledSim);
    expect(enabledMeta.activeCommands).toEqual([
      {
        team: 0,
        groupId: 2,
        focusTargetId: "enemy-1",
        waypoint: [120, -40],
        retreatPoint: null,
        directive: "anti_screen",
        priority: "strike_craft",
        taskState: undefined,
      },
    ]);
  });
});
