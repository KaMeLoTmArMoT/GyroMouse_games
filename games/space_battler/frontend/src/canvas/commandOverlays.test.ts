import { describe, expect, it, vi } from "vitest";
import { SimulationPresentationMetadataPacker } from "../engine/simulationPresentationMetadata";
import type { CommandOverlayEntry } from "../engine/simulationPresentationMetadata";
import { ClientCombatSimulation } from "../engine/simulation";
import type { ShipState } from "../types/combat";
import {
  commandWaypointLabel,
  drawCommandOverlays,
  hitTestCommandCircle,
} from "./tacticalOverlays";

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
    expect(calls.some((c) => c.op === "fillText" && c.args[0] === "RETREAT")).toBe(true);
    expect(calls.some((c) => c.op === "fillText" && c.args[0] === "ANTI-SCREEN")).toBe(true);
  });

  it("labels waypoint circles as FLANK for flank directive and MOVE otherwise", () => {
    const flankCmd: CommandOverlayEntry = {
      team: 0,
      groupId: 1,
      focusTargetId: null,
      waypoint: [100, 100],
      retreatPoint: null,
      directive: "flank",
    };
    const moveCmd: CommandOverlayEntry = {
      team: 0,
      groupId: 2,
      focusTargetId: null,
      waypoint: [200, 200],
      retreatPoint: null,
      directive: "assault",
    };
    expect(commandWaypointLabel(flankCmd)).toBe("FLANK");
    expect(commandWaypointLabel(moveCmd)).toBe("MOVE");

    const { ctx, calls } = mockCtx();
    const ships = [
      makeShip({ id: "a1", team: 0, groupId: 1, pos: [0, 0] }),
      makeShip({ id: "a2", team: 0, groupId: 2, pos: [0, 50] }),
    ];
    drawCommandOverlays(ctx, [flankCmd, moveCmd], ships, 1, 1);
    expect(calls.some((c) => c.op === "fillText" && c.args[0] === "FLANK")).toBe(true);
    expect(calls.some((c) => c.op === "fillText" && c.args[0] === "MOVE")).toBe(true);
  });

  it("draws highlight rings and per-ship lines for a selected command group", () => {
    const { ctx, calls } = mockCtx();
    const ships = [
      makeShip({ id: "b1", team: 0, groupId: 1, pos: [10, 20] }),
      makeShip({ id: "b2", team: 0, groupId: 1, pos: [40, 80] }),
      makeShip({ id: "b3", team: 0, groupId: 1, pos: [999, 999], isDocked: true }),
      makeShip({ id: "e1", team: 1, groupId: 1, pos: [400, 50], size: 20 }),
    ];
    const commands: CommandOverlayEntry[] = [
      {
        team: 0,
        groupId: 1,
        focusTargetId: "e1",
        waypoint: [250, 200],
        retreatPoint: null,
        directive: "flank",
      },
    ];
    expect(() =>
      drawCommandOverlays(ctx, commands, ships, 1, 1, "god", false, { team: 0, groupId: 1 }),
    ).not.toThrow();

    const moveTos = calls.filter((c) => c.op === "moveTo").map((c) => c.args);
    // Both alive non-docked members emit lines to waypoint and focus target (never docked b3)
    expect(moveTos.filter((p) => p[0] === 10 && p[1] === 20).length).toBeGreaterThanOrEqual(2);
    expect(moveTos.filter((p) => p[0] === 40 && p[1] === 80).length).toBeGreaterThanOrEqual(2);
    expect(moveTos.some((p) => p[0] === 999 && p[1] === 999)).toBe(false);
    // Highlight rings + outer selection ring + waypoint circle
    const arcs = calls.filter((c) => c.op === "arc");
    expect(arcs.length).toBeGreaterThanOrEqual(4);
  });

  it("handles missing target on selected group and respects fog of war", () => {
    const { ctx, calls } = mockCtx();
    const ships = [
      makeShip({ id: "e1", team: 1, groupId: 2, pos: [100, 100] }),
      makeShip({ id: "e2", team: 1, groupId: 2, pos: [140, 100] }),
    ];
    const commands: CommandOverlayEntry[] = [
      {
        team: 1,
        groupId: 2,
        focusTargetId: "missing",
        waypoint: [300, 300],
        retreatPoint: null,
      },
    ];
    expect(() =>
      drawCommandOverlays(ctx, commands, ships, 1, 1, "red", true, { team: 1, groupId: 2 }),
    ).not.toThrow();
    expect(calls.some((c) => c.op === "stroke")).toBe(true);

    const hidden = mockCtx();
    drawCommandOverlays(hidden.ctx, commands, ships, 1, 1, "blue", true, { team: 1, groupId: 2 });
    expect(hidden.calls.filter((c) => c.op === "stroke")).toHaveLength(0);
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

  it("clamps overlay labels inside canvas bounds with margin", () => {
    const fillTextCalls: Array<{ text: string; x: number; y: number }> = [];
    const ctx = {
      canvas: { width: 800, height: 600 },
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      translate: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arc: vi.fn(),
      closePath: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      fillText: vi.fn((text: string, x: number, y: number) =>
        fillTextCalls.push({ text, x, y }),
      ),
      setLineDash: vi.fn(),
      strokeStyle: "",
      fillStyle: "",
      globalAlpha: 1,
      lineWidth: 1,
      font: "",
      textAlign: "left",
    } as unknown as CanvasRenderingContext2D;

    const ships = [makeShip({ id: "a1", team: 0, groupId: 1, pos: [400, 300] })];
    const commands: CommandOverlayEntry[] = [
      {
        team: 0,
        groupId: 1,
        focusTargetId: null,
        waypoint: [900, 700],
        retreatPoint: [-100, -50],
        directive: "flank",
      },
    ];
    drawCommandOverlays(ctx, commands, ships, 1, 1);

    const retreat = fillTextCalls.find((c) => c.text === "RETREAT");
    const flank = fillTextCalls.find((c) => c.text === "FLANK");
    expect(retreat).toEqual({ text: "RETREAT", x: 32, y: 16 });
    expect(flank).toEqual({ text: "FLANK", x: 768, y: 584 });
  });

  it("draws a FOCUS ring and compact label when only focusTargetId is active", () => {
    const { ctx, calls } = mockCtx();
    const ships = [
      makeShip({ id: "a1", team: 0, groupId: 1, pos: [0, 0] }),
      makeShip({ id: "e1", team: 1, groupId: 1, pos: [400, 0], size: 25 }),
    ];
    const commands: CommandOverlayEntry[] = [
      {
        team: 0,
        groupId: 1,
        focusTargetId: "e1",
        waypoint: null,
        retreatPoint: null,
      },
    ];
    drawCommandOverlays(ctx, commands, ships, 1, 1);
    expect(calls.some((c) => c.op === "arc")).toBe(true);
    expect(calls.some((c) => c.op === "fillText" && c.args[0] === "FOCUS")).toBe(true);
  });
});

describe("hitTestCommandCircle", () => {
  const commands: CommandOverlayEntry[] = [
    {
      team: 0,
      groupId: 1,
      focusTargetId: null,
      waypoint: [100, 100],
      retreatPoint: null,
      directive: "flank",
    },
    {
      team: 1,
      groupId: 3,
      focusTargetId: null,
      waypoint: [200, 200],
      retreatPoint: [260, 200],
    },
  ];

  it("picks the nearest visible command circle within screen-space hit radius", () => {
    expect(hitTestCommandCircle(110, 100, commands, 1)).toEqual({ team: 0, groupId: 1 });
    expect(hitTestCommandCircle(258, 202, commands, 1)).toEqual({ team: 1, groupId: 3 });
    expect(hitTestCommandCircle(150, 150, commands, 1)).toBeNull();
  });

  it("scales hit radius by zoom and pitch verticalScale", () => {
    // At zoom 0.5, 28 world units = 14 screen pixels (inside 16px hit radius)
    expect(hitTestCommandCircle(128, 100, commands, 0.5)).toEqual({ team: 0, groupId: 1 });
    // At zoom 1, 28 world units = 28 screen pixels (outside 16px hit radius)
    expect(hitTestCommandCircle(128, 100, commands, 1)).toBeNull();
    // With verticalScale 0.5, 24 world Y units = 12 screen pixels (inside 16px hit radius)
    expect(hitTestCommandCircle(100, 124, commands, 1, "god", false, 16, 0.5)).toEqual({
      team: 0,
      groupId: 1,
    });
  });

  it("ignores enemy command circles when fogOfWarEnabled is on", () => {
    expect(hitTestCommandCircle(260, 200, commands, 1, "blue", true)).toBeNull();
    expect(hitTestCommandCircle(260, 200, commands, 1, "red", true)).toEqual({
      team: 1,
      groupId: 3,
    });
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
      role: "screen",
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
        role: "screen",
        directive: "anti_screen",
        priority: "strike_craft",
        taskState: undefined,
      },
    ]);
  });
});
