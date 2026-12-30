import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  calculateMaxAffordable,
  clampBudgetLimit,
  clampTargetCount,
  FleetBuilder,
  FleetBuilderPanel,
  RosterCountInput,
  ShipSilhouette,
  updateSlotsForStackCount,
} from "../src/components/FleetBuilder";
import { GroupPreview, useDelayedPreview } from "../src/components/FleetPreviews";
import {
  ARENA_RADIUS,
  configureArena,
  DEFAULT_ARENA_RADIUS,
} from "../src/engine/arenaBoundary";
import { createMapObstacles } from "../src/engine/battleMaps";
import { FleetBreakdown } from "../src/engine/fleetBreakdown";
import { fleetAdvantage } from "../src/engine/fleetAdvantage";
import { inMountArc, mountPosition, slewTurret } from "../src/engine/fireControl";
import {
  buildFleetFromSlots,
  computeDynamicArenaRadius,
  type FleetSlot,
  GROUP_ANCHORS,
} from "../src/engine/fleetBuilder";
import { capitalIntent } from "../src/engine/flightControl";
import { normalizeAngle } from "../src/engine/math2d";
import { shieldEnvelopeRadius } from "../src/engine/shieldGeometry";
import { ClientCombatSimulation } from "../src/engine/simulation";
import type { HullClass } from "../src/types/combat";

describe("fleet spawn formations", () => {
  it("keeps massive fleets inside containment with shield clearance", () => {
    const slots: FleetSlot[] = [];
    for (let groupId = 1; groupId <= 10; groupId++) {
      for (const [hullClass, count] of [
        ["strike_craft", 10],
        ["corvette", 3],
        ["missile_frigate", 1],
        ["cruiser", 1],
        ["battleship", 1],
        ["dreadnought", 1],
      ] as const) {
        for (let i = 0; i < count; i++) {
          slots.push({ id: `${groupId}-${hullClass}-${i}`, hullClass, groupId });
        }
      }
    }
    for (const [team, baseX, heading] of [
      [0, -1100, 0],
      [1, 1100, Math.PI],
    ]) {
      const ships = buildFleetFromSlots(slots, team, baseX, heading);
      expect(ships).toHaveLength(170);
      for (let i = 0; i < ships.length; i++) {
        const ship = ships[i];
        expect(Math.hypot(...ship.pos)).toBeLessThanOrEqual(
          ARENA_RADIUS - shieldEnvelopeRadius(ship) - 25 + 1e-9,
        );
        for (let j = 0; j < i; j++) {
          const other = ships[j];
          expect(
            Math.hypot(ship.pos[0] - other.pos[0], ship.pos[1] - other.pos[1]),
          ).toBeGreaterThan(shieldEnvelopeRadius(ship) + shieldEnvelopeRadius(other) + 20);
        }
      }
    }
  });

  it("keeps 100 deployed vessels clear, grouped, and mirrored", () => {
    const slots: FleetSlot[] = [];
    for (const groupId of [1, 2]) {
      for (const [hullClass, count] of [
        ["strike_craft", 32],
        ["corvette", 6],
        ["missile_frigate", 6],
        ["battleship", 3],
        ["cruiser", 3],
      ] as const) {
        for (let i = 0; i < count; i++) {
          slots.push({ id: `${groupId}-${hullClass}-${i}`, hullClass, groupId });
        }
      }
    }
    const blue = buildFleetFromSlots(slots, 0, 0, 0);
    const red = buildFleetFromSlots(slots, 1, 0, Math.PI);
    expect(blue).toHaveLength(100);
    for (const groupId of [1, 2]) {
      expect(blue.filter((ship) => ship.groupId === groupId)).toHaveLength(50);
    }
    for (const fleet of [blue, red]) {
      for (let i = 0; i < fleet.length; i++) {
        for (let j = 0; j < i; j++) {
          const a = fleet[i];
          const b = fleet[j];
          expect(Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1])).toBeGreaterThan(
            shieldEnvelopeRadius(a) + shieldEnvelopeRadius(b) + 20,
          );
        }
      }
    }
    blue.forEach((ship, i) => {
      expect(red[i].pos[0]).toBeCloseTo(-ship.pos[0]);
      expect(red[i].pos[1]).toBeCloseTo(ship.pos[1]);
    });
    const heavies = blue.filter((ship) => ship.groupId === 1 && ship.hullClass === "battleship");
    expect(heavies[0].pos[0]).toBeGreaterThan(heavies[1].pos[0]);
    expect(heavies[0].pos[0]).toBeGreaterThan(heavies[2].pos[0]);
  });

  it("spawns fleets clear of drifting_field map obstacles", () => {
    const obstacles = createMapObstacles("drifting_field");
    const slots: FleetSlot[] = [
      { id: "bb-1", hullClass: "battleship", groupId: 1 },
      { id: "cr-1", hullClass: "cruiser", groupId: 1 },
      { id: "cv-1", hullClass: "corvette", groupId: 2 },
      { id: "sc-1", hullClass: "strike_craft", groupId: 3 },
      { id: "dn-1", hullClass: "dreadnought", groupId: 5 },
    ];
    for (const [team, baseX, heading] of [
      [0, -1100, 0],
      [1, 1100, Math.PI],
    ]) {
      const ships = buildFleetFromSlots(slots, team, baseX, heading, false, obstacles);
      for (const ship of ships) {
        for (const obs of obstacles) {
          expect(Math.hypot(ship.pos[0] - obs.pos[0], ship.pos[1] - obs.pos[1])).toBeGreaterThan(
            shieldEnvelopeRadius(ship) + obs.radius + 30,
          );
        }
      }
    }
  });

  it("forms separate eight-craft chevrons with their leaders forward", () => {
    const slots: FleetSlot[] = Array.from({ length: 16 }, (_, i) => ({
      id: `fighter-${i}`,
      hullClass: "strike_craft",
      groupId: 1,
    }));
    const ships = buildFleetFromSlots(slots, 0, 0, 0);
    for (const start of [0, 8]) {
      const [leader, left, right] = ships.slice(start, start + 3);
      expect(leader.pos[0]).toBeGreaterThan(left.pos[0]);
      expect(left.pos[0]).toBe(right.pos[0]);
      expect(left.pos[1] - leader.pos[1]).toBe(56);
      expect(right.pos[1] - leader.pos[1]).toBe(-56);
    }
    expect(ships[8].pos[0] - ships[0].pos[0]).toBe(300);
  });

  it("centers Y centroid near zero for 200 strike_craft (25 flights) and odd-count fleets", () => {
    const meanY = (ships: ReturnType<typeof buildFleetFromSlots>) =>
      ships.reduce((sum, s) => sum + s.pos[1], 0) / ships.length;

    const slots200: FleetSlot[] = Array.from({ length: 200 }, (_, i) => ({
      id: `sc-200-${i}`,
      hullClass: "strike_craft",
      groupId: 1,
    }));
    const arenaRadius = computeDynamicArenaRadius(slots200, slots200);
    configureArena(arenaRadius);
    try {
      const baseX = Math.round(1100 * (arenaRadius / DEFAULT_ARENA_RADIUS));
      const blue200 = buildFleetFromSlots(slots200, 0, -baseX, 0);
      const red200 = buildFleetFromSlots(slots200, 1, baseX, Math.PI);
      expect(blue200).toHaveLength(200);
      expect(Math.abs(meanY(blue200))).toBeLessThan(1);
      expect(Math.abs(meanY(red200))).toBeLessThan(1);
      // Top and bottom outer rows must be symmetric (96 craft above center row, 96 below, 8 in center)
      expect(blue200.filter((s) => s.pos[1] > 250)).toHaveLength(96);
      expect(blue200.filter((s) => s.pos[1] < -250)).toHaveLength(96);
    } finally {
      configureArena(DEFAULT_ARENA_RADIUS);
    }

    for (const [hullClass, count] of [
      ["strike_craft", 24],
      ["strike_craft", 17],
      ["cruiser", 3],
      ["corvette", 5],
      ["corvette", 85],
      ["battleship", 3],
    ] as const) {
      const slots: FleetSlot[] = Array.from({ length: count }, (_, i) => ({
        id: `${hullClass}-${count}-${i}`,
        hullClass,
        groupId: 1,
      }));
      const ships = buildFleetFromSlots(slots, 0, -1100, 0);
      expect(Math.abs(meanY(ships))).toBeLessThan(20);
    }
  });

  it("spawns 85v85 corvettes strictly on their own half-plane without overlaps within dynamic arena", () => {
    const smallSlots: FleetSlot[] = Array.from({ length: 10 }, (_, i) => ({
      id: `small-${i}`,
      hullClass: "corvette",
      groupId: 1,
    }));
    expect(computeDynamicArenaRadius(smallSlots, smallSlots)).toBe(DEFAULT_ARENA_RADIUS);

    const corvetteSlots = (prefix: string): FleetSlot[] =>
      Array.from({ length: 85 }, (_, i) => ({
        id: `${prefix}-cv-${i}`,
        hullClass: "corvette",
        groupId: 1,
      }));
    const blueSlots = corvetteSlots("blue");
    const redSlots = corvetteSlots("red");
    const arenaRadius = computeDynamicArenaRadius(blueSlots, redSlots);
    expect(arenaRadius).toBeGreaterThan(DEFAULT_ARENA_RADIUS);

    const carrierSlots = (prefix: string): FleetSlot[] =>
      Array.from({ length: 10 }, (_, i) => ({
        id: `${prefix}-cvr-${i}`,
        hullClass: "carrier",
        groupId: 1,
        wingSize: 0,
      }));
    const carrierArena = computeDynamicArenaRadius(carrierSlots("blue"), carrierSlots("red"));
    expect(carrierArena).toBeGreaterThanOrEqual(DEFAULT_ARENA_RADIUS);
    expect(carrierArena).toBeLessThanOrEqual(Math.ceil((DEFAULT_ARENA_RADIUS * 1.35) / 50) * 50);

    const swarmSlots: FleetSlot[] = Array.from({ length: 500 }, (_, i) => ({
      id: `sc-${i}`,
      hullClass: "strike_craft",
      groupId: 1,
    }));
    expect(computeDynamicArenaRadius(swarmSlots, swarmSlots)).toBeGreaterThan(arenaRadius);

    configureArena(arenaRadius);
    try {
      const baseX = Math.round(1100 * (arenaRadius / DEFAULT_ARENA_RADIUS));
      const blue = buildFleetFromSlots(blueSlots, 0, -baseX, 0);
      const red = buildFleetFromSlots(redSlots, 1, baseX, Math.PI);
      expect(blue).toHaveLength(85);
      expect(red).toHaveLength(85);

      for (const ship of blue) {
        expect(ship.pos[0]).toBeLessThan(0);
        expect(Math.hypot(...ship.pos)).toBeLessThanOrEqual(
          arenaRadius - shieldEnvelopeRadius(ship) - 25 + 1e-9,
        );
      }
      for (const ship of red) {
        expect(ship.pos[0]).toBeGreaterThan(0);
        expect(Math.hypot(...ship.pos)).toBeLessThanOrEqual(
          arenaRadius - shieldEnvelopeRadius(ship) - 25 + 1e-9,
        );
      }

      const all = [...blue, ...red];
      for (let i = 0; i < all.length; i++) {
        for (let j = 0; j < i; j++) {
          const a = all[i];
          const b = all[j];
          expect(Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1])).toBeGreaterThan(
            shieldEnvelopeRadius(a) + shieldEnvelopeRadius(b) + 20,
          );
        }
      }
    } finally {
      configureArena(DEFAULT_ARENA_RADIUS);
    }
  });
});

describe("FleetBuilder presentation", () => {
  it("copies carrier loadouts only when the whole roster fits the budget", () => {
    const blueSlots: FleetSlot[] = [
      { id: "a", hullClass: "carrier", groupId: 1, wingSize: 16, escortCount: 2 },
      { id: "b", hullClass: "carrier", groupId: 2 },
      { id: "c", hullClass: "corvette", groupId: 1 },
    ];
    const update = vi.fn();
    const render = (budgetLimit: number) => {
      hooks.value = "";
      hooks.refs = [];
      hooks.refIndex = 0;
      return FleetBuilderPanel({
        blueSlots,
        redSlots: [],
        onUpdateBlueSlots: update,
        onUpdateRedSlots: vi.fn(),
        crewVeterancy: { blue: "pilot", red: "pilot" },
        onUpdateCrewVeterancy: vi.fn(),
        budgetLimit,
        enemyPresetId: "custom",
        onSelectEnemyPreset: vi.fn(),
        selectedMap: "empty_void",
        onSelectMap: vi.fn(),
        onStartBattle: vi.fn(),
        team: "blue",
        activeTeam: "blue",
        setActiveTeam: vi.fn(),
      });
    };
    const findCopy = (
      node: React.ReactNode,
    ):
      | React.ReactElement<{
          children?: React.ReactNode;
          disabled?: boolean;
          title?: string;
          onClick?: () => void;
        }>
      | undefined => {
      if (Array.isArray(node)) return node.map(findCopy).find(Boolean);
      if (
        !React.isValidElement<{
          children?: React.ReactNode;
          disabled?: boolean;
          title?: string;
          onClick?: () => void;
        }>(node)
      )
        return undefined;
      if (node.type === "button" && node.props.children === "Copy to All") return node;
      return findCopy(node.props.children);
    };
    const copy = findCopy(render(20000));
    expect(copy?.props.disabled).toBe(false);
    copy?.props.onClick?.();
    expect(update).toHaveBeenCalledWith([
      blueSlots[0],
      { ...blueSlots[1], wingSize: 16, escortCount: 2 },
      blueSlots[2],
    ]);
    const blocked = findCopy(render(9000));
    expect(blocked?.props.disabled).toBe(true);
    expect(blocked?.props.title).toContain("exceeds budget");
  });
  it("renders Phase 1 rework ships and preset controls while hiding legacy fleet builder UI", () => {
    hooks.value = "";
    hooks.refs = [];
    hooks.refIndex = 0;
    const markup = renderToStaticMarkup(
      React.createElement(FleetBuilder, {
        blueSlots: [
          { id: "carrier1", hullClass: "carrier", groupId: 1 },
          { id: "carrier2", hullClass: "carrier", groupId: 2 },
        ],
        redSlots: [{ id: "red", hullClass: "corvette", groupId: 1 }],
        onUpdateBlueSlots: vi.fn(),
        onUpdateRedSlots: vi.fn(),
        crewVeterancy: { blue: "pilot", red: "ace" },
        onUpdateCrewVeterancy: vi.fn(),
        budgetLimit: 20000,
        enemyPresetId: "rework:giant_vs_giant",
        onSelectEnemyPreset: vi.fn(),
        selectedMap: "empty_void",
        onSelectMap: vi.fn(),
        onStartBattle: vi.fn(),
      }),
    );
    const reworkNames = [
      "Commonwealth Broadside Giant",
      "Strike Carrier",
      "Line Cruiser",
      "Fleet Tender",
      "Missile Frigate",
      "Escort Corvette",
      "Torpedo Bomber",
      "Mosquito Interceptor / Drone",
    ];
    const positions = reworkNames.map((name) => markup.indexOf(name));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(markup).not.toContain("Alien Monolith Nose Sniper");
    expect(markup).toContain("Active Rework Ships");
    expect(markup).toContain("8 Active Blue Ships");
    expect(markup).toContain("All (8)");
    expect(markup).toContain("Capitals (1)");
    expect(markup).toContain("Support &amp; Line (3)");
    expect(markup).toContain("Rework Phase 1 Presets");
    expect(markup).toContain("Battle Arena");
    expect(markup).toContain("Engage Fleet Simulator");
    expect(markup).not.toContain("Opposing Fleet Presets");
    expect(markup).not.toContain("Tactical Scenarios");
    expect(markup).not.toContain("Blue Active Roster");
    expect(markup).not.toContain("Red Active Roster");
    expect(markup).not.toContain("Artillery Dreadnought");
    expect(markup).not.toContain("Oceanic Carrier");
  });
});

const hooks = vi.hoisted(() => ({
  value: "",
  refs: [] as { current: unknown }[],
  refIndex: 0,
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: string) => [
    hooks.value || initial,
    (value: string) => {
      hooks.value = value;
    },
  ],
  useRef: (initial: unknown) => {
    const index = hooks.refIndex++;
    hooks.refs[index] ??= { current: initial };
    return hooks.refs[index];
  },
  useEffect: () => {},
}));

describe("fleet previews", () => {
  it("renders a distinct SVG hull and details for every hull and faction", () => {
    for (const hullClass of [
      "strike_craft",
      "corvette",
      "cruiser",
      "battleship",
      "dreadnought",
      "missile_frigate",
      "carrier",
    ] as const) {
      const blue = renderToStaticMarkup(ShipSilhouette({ hullClass, team: 0 }));
      const red = renderToStaticMarkup(ShipSilhouette({ hullClass, team: 1 }));
      for (const markup of [blue, red]) {
        expect(markup).toContain('<svg viewBox="0 0 48 48"');
        expect(markup).toContain('transform="translate(24 24) rotate(-90) scale(16)"');
        expect(markup.match(/<path /g)).toHaveLength(2);
        expect(markup).not.toContain('d="undefined"');
      }
      expect(blue).not.toBe(red);
    }
  });

  it.each([200, 250])("waits %ims and cancels a preview on leave or a new hover", (delay) => {
    vi.useFakeTimers();
    try {
      hooks.value = "";
      hooks.refs = [];
      const usePreviewHarness = () => {
        hooks.refIndex = 0;
        return useDelayedPreview<string>(delay);
      };
      usePreviewHarness().show("first");
      vi.advanceTimersByTime(delay - 1);
      expect(usePreviewHarness().active).toBeNull();
      usePreviewHarness().show("second");
      vi.advanceTimersByTime(delay);
      expect(usePreviewHarness().active).toBe("second");
      usePreviewHarness().show("third");
      usePreviewHarness().hide();
      vi.advanceTimersByTime(delay);
      expect(usePreviewHarness().active).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("diagrams the real blue spawn anchors with exactly one highlighted group", () => {
    const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"];
    for (let group = 1; group <= 5; group++) {
      const [ship] = buildFleetFromSlots(
        [{ id: "anchor", hullClass: "battleship", groupId: group }],
        0,
        0,
        0,
      );
      expect(ship.pos).toEqual(GROUP_ANCHORS[group]);
      const markup = renderToStaticMarkup(GroupPreview({ group }));
      expect(markup).toContain(names[group - 1]);
      expect(markup.match(/fill="#475569"/g)).toHaveLength(4);
      expect(markup.match(/fill="#67e8f9"/g)).toHaveLength(1);
      const [x, y] = ship.pos;
      expect(markup).toContain(`cx="${80 + x * 0.12}" cy="${55 + y * 0.09}" r="5"`);
    }
  });

  it("preserves mirrored spawn anchors for both teams, including preset-only groups", () => {
    for (let group = 1; group <= 10; group++) {
      const slots: FleetSlot[] = [{ id: "anchor", hullClass: "battleship", groupId: group }];
      const [x, y] = GROUP_ANCHORS[group];
      expect(buildFleetFromSlots(slots, 0, 100, 0)[0].pos).toEqual([100 + x, y]);
      expect(buildFleetFromSlots(slots, 1, 100, Math.PI)[0].pos).toEqual([100 - x, y]);
    }
  });
});

describe("RosterCountInput", () => {
  function setup(initialCount = 3) {
    hooks.value = String(initialCount);
    hooks.refs = [];
    let count = initialCount;
    const onChangeCount = vi.fn((value: number) => {
      count = value;
    });
    const render = () => {
      hooks.refIndex = 0;
      return RosterCountInput({
        count,
        maxAffordable: 20,
        themeText: "",
        hullName: "Cruiser",
        groupId: 1,
        onChangeCount,
      });
    };
    return { render, onChangeCount };
  }

  it("restores the count captured on focus after live edits", () => {
    const { render, onChangeCount } = setup();
    render().props.onFocus({
      target: { select: vi.fn() },
    } as unknown as React.FocusEvent<HTMLInputElement>);
    render().props.onChange({ target: { value: "5" } } as React.ChangeEvent<HTMLInputElement>);
    expect(onChangeCount).toHaveBeenLastCalledWith(5);

    const blur = vi.fn(() => render().props.onBlur());
    render().props.onKeyDown({
      key: "Escape",
      stopPropagation: vi.fn(),
      currentTarget: { blur },
    } as unknown as React.KeyboardEvent<HTMLInputElement>);
    expect(onChangeCount).toHaveBeenLastCalledWith(3);
    expect(onChangeCount).toHaveBeenCalledTimes(2);
    expect(render().props.value).toBe("3");
    expect(blur).toHaveBeenCalledOnce();
  });

  it("rejects invalid characters while allowing digits, navigation and shortcuts", () => {
    const { render } = setup();
    for (const key of ["-", "+", ".", "e", "E", "a"]) {
      const preventDefault = vi.fn();
      render().props.onKeyDown({
        key,
        preventDefault,
      } as unknown as React.KeyboardEvent<HTMLInputElement>);
      expect(preventDefault, key).toHaveBeenCalledOnce();
    }
    for (const key of [
      "0",
      "5",
      "Backspace",
      "Delete",
      "Tab",
      "ArrowLeft",
      "ArrowRight",
      "Home",
      "End",
    ]) {
      const preventDefault = vi.fn();
      render().props.onKeyDown({
        key,
        preventDefault,
      } as unknown as React.KeyboardEvent<HTMLInputElement>);
      expect(preventDefault, key).not.toHaveBeenCalled();
    }
    const preventDefault = vi.fn();
    render().props.onKeyDown({
      key: "v",
      ctrlKey: true,
      preventDefault,
    } as unknown as React.KeyboardEvent<HTMLInputElement>);
    expect(preventDefault).not.toHaveBeenCalled();
  });
});

describe("FleetBuilder direct numeric stepper logic", () => {
  describe("calculateMaxAffordable", () => {
    it("computes max affordable hulls based on current count and remaining budget", () => {
      // count 2, remaining budget 2500, cruiser cost 1100 -> 2 + floor(2500/1100) = 2 + 2 = 4
      expect(calculateMaxAffordable(2, 2500, 1100)).toBe(4);
    });

    it("handles exact budget boundaries cleanly", () => {
      // count 3, remaining budget 2200, cruiser cost 1100 -> 3 + 2 = 5
      expect(calculateMaxAffordable(3, 2200, 1100)).toBe(5);
      // count 3, remaining budget 2199, cruiser cost 1100 -> 3 + 1 = 4
      expect(calculateMaxAffordable(3, 2199, 1100)).toBe(4);
    });

    it("returns current count when remaining budget is zero", () => {
      expect(calculateMaxAffordable(5, 0, 350)).toBe(5);
    });

    it("reduces affordable count when remaining budget is negative", () => {
      // count 5, remaining budget -700, corvette cost 350 -> 5 + floor(-700/350) = 5 - 2 = 3
      expect(calculateMaxAffordable(5, -700, 350)).toBe(3);
    });

    it("never returns negative values even under severe budget deficit", () => {
      // count 1, remaining budget -10000, corvette cost 350 -> clamped to 0
      expect(calculateMaxAffordable(1, -10000, 350)).toBe(0);
    });

    it("safely handles zero unit cost without crashing", () => {
      expect(calculateMaxAffordable(4, 1000, 0)).toBe(4);
    });
  });

  describe("clampTargetCount", () => {
    it("accepts valid numbers within budget", () => {
      expect(clampTargetCount(4, 8)).toBe(4);
      expect(clampTargetCount(0, 8)).toBe(0);
      expect(clampTargetCount(8, 8)).toBe(8);
    });

    it("clamps values that exceed maxAffordable limit", () => {
      expect(clampTargetCount(25, 6)).toBe(6);
      expect(clampTargetCount(999, 12)).toBe(12);
    });

    it("clamps negative numbers to 0", () => {
      expect(clampTargetCount(-1, 10)).toBe(0);
      expect(clampTargetCount(-99, 10)).toBe(0);
    });

    it("handles NaN safely by falling back to 0", () => {
      expect(clampTargetCount(Number.NaN, 10)).toBe(0);
    });

    it("floors floating point numbers to integers", () => {
      expect(clampTargetCount(3.7, 10)).toBe(3);
      expect(clampTargetCount(5.99, 10)).toBe(5);
    });
  });

  describe("updateSlotsForStackCount", () => {
    const createBaseSlots = (): FleetSlot[] => [
      { id: "bb_1", hullClass: "battleship", groupId: 1 },
      { id: "cr_1", hullClass: "cruiser", groupId: 1 },
      { id: "cv_1", hullClass: "corvette", groupId: 1 },
      { id: "cv_2", hullClass: "corvette", groupId: 1 },
      { id: "cv_3", hullClass: "corvette", groupId: 1 },
      { id: "cr_2", hullClass: "cruiser", groupId: 2 },
    ];

    it("returns unchanged slots when targetCount equals currentCount", () => {
      const base = createBaseSlots();
      const updated = updateSlotsForStackCount(base, 1, "corvette", 3);
      expect(updated).toEqual(base);
    });

    it("increases count by adding new slots with unique IDs and matching group/hull", () => {
      const base = createBaseSlots();
      // Increase Group 1 corvettes from 3 to 5 (+2)
      const updated = updateSlotsForStackCount(base, 1, "corvette", 5);

      expect(updated).toHaveLength(8);
      const group1Corvettes = updated.filter((s) => s.groupId === 1 && s.hullClass === "corvette");
      expect(group1Corvettes).toHaveLength(5);

      // Verify new slots have unique IDs
      const ids = new Set(updated.map((s) => s.id));
      expect(ids.size).toBe(8);

      // Verify original first 3 corvettes are preserved in place
      expect(group1Corvettes[0].id).toBe("cv_1");
      expect(group1Corvettes[1].id).toBe("cv_2");
      expect(group1Corvettes[2].id).toBe("cv_3");
    });

    it("decreases count by removing difference from the end of matching slots", () => {
      const base = createBaseSlots();
      // Decrease Group 1 corvettes from 3 to 1 (-2). Should remove cv_3 then cv_2.
      const updated = updateSlotsForStackCount(base, 1, "corvette", 1);

      expect(updated).toHaveLength(4);
      const remainingCorvettes = updated.filter(
        (s) => s.groupId === 1 && s.hullClass === "corvette",
      );
      expect(remainingCorvettes).toHaveLength(1);
      expect(remainingCorvettes[0].id).toBe("cv_1");

      // Verify other vessels were not disturbed
      expect(updated.find((s) => s.id === "bb_1")).toBeDefined();
      expect(updated.find((s) => s.id === "cr_1")).toBeDefined();
      expect(updated.find((s) => s.id === "cr_2")).toBeDefined();
    });

    it("removes the stack completely when targetCount reaches 0", () => {
      const base = createBaseSlots();
      // Set Group 1 corvettes to 0
      const updated = updateSlotsForStackCount(base, 1, "corvette", 0);

      expect(updated).toHaveLength(3);
      const remainingCorvettes = updated.filter(
        (s) => s.groupId === 1 && s.hullClass === "corvette",
      );
      expect(remainingCorvettes).toHaveLength(0);

      // Verify other groups/hulls remain intact
      expect(updated.map((s) => s.id)).toEqual(["bb_1", "cr_1", "cr_2"]);
    });

    it("preserves isolation between different groups sharing the same hull class", () => {
      const slots: FleetSlot[] = [
        { id: "g1_cr_1", hullClass: "cruiser", groupId: 1 },
        { id: "g2_cr_1", hullClass: "cruiser", groupId: 2 },
        { id: "g1_cr_2", hullClass: "cruiser", groupId: 1 },
      ];

      // Update Group 1 cruisers to 1 (should remove g1_cr_2, leave g1_cr_1 and g2_cr_1)
      const updated = updateSlotsForStackCount(slots, 1, "cruiser", 1);
      expect(updated.map((s) => s.id)).toEqual(["g1_cr_1", "g2_cr_1"]);
    });

    it("handles targetCount of 0 when multiple hulls and groups are interleaved", () => {
      const slots: FleetSlot[] = [
        { id: "s1", hullClass: "strike_craft", groupId: 3 },
        { id: "c1", hullClass: "corvette", groupId: 1 },
        { id: "s2", hullClass: "strike_craft", groupId: 3 },
      ];

      const updated = updateSlotsForStackCount(slots, 3, "strike_craft", 0);
      expect(updated).toEqual([{ id: "c1", hullClass: "corvette", groupId: 1 }]);
    });
  });
});

function spawnTestShip(hullClass: HullClass, team = 0) {
  const result = buildFleetFromSlots([{ id: "test", hullClass, groupId: 1 }], team, 0, 0)[0];
  result.pos = [0, 0];
  return result;
}

describe("fleet breakdown", () => {
  it("reports added and lost craft, actual damage, restoration, and remaining fleet capacity", () => {
    const sim = new ClientCombatSimulation();
    const [fighter] = buildFleetFromSlots(
      [{ id: "fighter", hullClass: "strike_craft", groupId: 1 }],
      0,
      0,
      0,
    );
    const [enemy] = buildFleetFromSlots(
      [{ id: "enemy", hullClass: "corvette", groupId: 1 }],
      1,
      0,
      0,
    );
    sim.addShip(fighter);
    sim.addShip(enemy);
    const breakdown = new FleetBreakdown(sim);
    const added = { ...fighter, id: "fabricated", isAlive: true };
    sim.addShip(added);
    fighter.isAlive = false;
    added.hullCurrent = added.hullMax / 2;
    const before = [enemy.shieldCurrent, enemy.armorCurrent, enemy.hullCurrent];
    enemy.hullCurrent -= 10;
    breakdown.onDamage(enemy, added.id, undefined, "beam_laser", before);
    breakdown.onShieldRegen(added, 12.4);
    sim.timeElapsed = 5;
    const text = breakdown.format(0);
    expect(text).toContain("Strike Craft | 1 → 1 (+1, -1)");
    expect(text).toContain("| 12 | 10 (2.0 DPS) |");
    const expectedPercent = (
      ((added.hullCurrent + added.armorCurrent + added.shieldCurrent) /
        (2 * (added.hullMax + added.armorMax + added.shieldMax))) *
      100
    ).toFixed(1);
    expect(text).toContain(`Fleet HP remaining: ${expectedPercent}%`);
    expect(breakdown.format(1)).not.toContain("Strike Craft");
    expect(text).toContain("| Total | 1 → 1 (+1, -1)");
    const battle = breakdown.format();
    expect(battle).toContain("## Battle Breakdown");
    expect(battle).toContain("| Total | 2 → 2 (+1, -1)");
    expect(battle).toContain("Corvette");
    expect(battle).toContain("Strike Craft");
  });
});

describe("fleet advantage", () => {
  it("compares class power and weighs shield, armor and hull damage", () => {
    const terran = spawnTestShip("battleship", 0);
    const alien = spawnTestShip("cruiser", 1);
    terran.shieldCurrent = 0;
    terran.armorCurrent = terran.armorMax / 2;
    terran.hullCurrent = terran.hullMax / 2;
    // 75 × (0.35 × 0.5 + 0.45 × 0.5) = 30, against 40.
    const [blue, red] = fleetAdvantage([terran, alien], null);
    expect(blue).toBeCloseTo((30 / 70) * 100);
    expect(red).toBeCloseTo((40 / 70) * 100);
  });

  it("counts newly added and docked craft, but excludes dead ships and debris", () => {
    const carrier = spawnTestShip("carrier", 0);
    const craft = spawnTestShip("strike_craft", 0);
    craft.isDocked = true;
    const enemy = spawnTestShip("battleship", 1);
    const dead = { ...enemy, isAlive: false };
    const debris = { ...enemy, isDebris: true };
    const neutral = { ...enemy, team: -1 };
    const [blue] = fleetAdvantage([carrier, craft, enemy, dead, debris, neutral], null);
    expect(blue).toBeCloseTo((74 / 149) * 100);
  });

  it("handles empty fleets, missing defenses, and completed matches", () => {
    expect(fleetAdvantage([], null)).toEqual([0, 0]);
    const terran = spawnTestShip("corvette", 0);
    terran.shieldMax = 0;
    terran.armorMax = 0;
    expect(fleetAdvantage([terran], null)).toEqual([100, 0]);
    expect(fleetAdvantage([terran], 1)).toEqual([0, 100]);
    expect(fleetAdvantage([], 0)).toEqual([100, 0]);
    expect(fleetAdvantage([terran, spawnTestShip("corvette", 1)], -1)[0]).toBeCloseTo(
      (0.45 / 1.45) * 100,
    );
  });
});

describe("activated expansion hulls", () => {
  it("assembles both hulls with distinct IDs and four mounts each", () => {
    const fleet = buildFleetFromSlots(
      ["dreadnought", "missile_frigate", "dreadnought", "missile_frigate"].map(
        (hullClass, index) => ({
          id: `${index}`,
          hullClass: hullClass as HullClass,
          groupId: index + 1,
        }),
      ),
      0,
      0,
      0,
    );
    expect(fleet).toHaveLength(4);
    expect(new Set(fleet.map((s) => s.id)).size).toBe(4);
    expect(fleet.every((s) => s.turrets.length === 4)).toBe(true);
  });

  it("concentrates three batteries on either broadside and permits aft slew across the stern", () => {
    const dreadnought = spawnTestShip("dreadnought");
    for (const side of [-1, 1]) {
      expect(
        dreadnought.turrets.filter((t) => inMountArc(dreadnought, t, [0, side * 800])),
      ).toHaveLength(3);
    }
    const aft = dreadnought.turrets[3];
    const muzzle = mountPosition(dreadnought, aft);
    expect(inMountArc(dreadnought, aft, [muzzle[0] + 800, 0])).toBe(false);
    expect(inMountArc(dreadnought, aft, [muzzle[0] - 800, 0])).toBe(true);
    aft.currentLocalAngle = Math.PI - 0.05;
    slewTurret(aft, -Math.PI + 0.05, 1);
    expect(aft.currentLocalAngle).toBeCloseTo(-Math.PI + 0.05);
    slewTurret(aft, 0, 100);
    expect(Math.abs(aft.currentLocalAngle)).toBeCloseTo((40 * Math.PI) / 180);
  });

  it("holds a dreadnought broadside inside artillery range", () => {
    const dreadnought = spawnTestShip("dreadnought");
    const target = spawnTestShip("battleship", 1);
    target.pos = [945, 0];
    const intent = capitalIntent(dreadnought, target, [dreadnought, target], {
      groupId: 1,
      priority: "capitals",
      stance: "optimal_range",
    });
    expect(Math.abs(normalizeAngle(intent.heading))).toBeCloseTo(Math.PI / 2);
    expect(Math.abs(intent.velocity[1])).toBeGreaterThan(0);
  });

  it.each(["optimal_range", "max_range", "brawl"] as const)(
    "keeps frigates moving at missile launch range under %s doctrine",
    (stance) => {
      const frigate = spawnTestShip("missile_frigate");
      for (const tube of frigate.turrets) tube.weapon.range = 2450;
      const target = spawnTestShip("battleship", 1);
      const order = { groupId: 1, priority: "capitals" as const, stance };
      target.pos = [1800, 0];
      expect(capitalIntent(frigate, target, [frigate, target], order).velocity[0]).toBeLessThan(0);
      target.pos = [2100, 0];
      const delivery = capitalIntent(frigate, target, [frigate, target], order);
      expect(delivery.velocity[0]).toBeCloseTo(0);
      expect(Math.abs(delivery.velocity[1])).toBeGreaterThan(0);
      target.pos = [2300, 0];
      expect(capitalIntent(frigate, target, [frigate, target], order).velocity[0]).toBeGreaterThan(
        0,
      );
    },
  );
});

describe("configurable fleet budget", () => {
  it("clamps budget limits to [1000, 100000] CR", () => {
    expect(clampBudgetLimit(0)).toBe(1000);
    expect(clampBudgetLimit(500)).toBe(1000);
    expect(clampBudgetLimit(30000)).toBe(30000);
    expect(clampBudgetLimit(60400.4)).toBe(60400);
    expect(clampBudgetLimit(250000)).toBe(100000);
    expect(clampBudgetLimit(Number.NaN)).toBe(30000);
  });

  it("renders budget presets up to 100k in panel and disables engage when over budget", () => {
    hooks.value = "";
    hooks.refs = [];
    hooks.refIndex = 0;
    const withinBudgetPanel = renderToStaticMarkup(
      React.createElement(FleetBuilderPanel, {
        blueSlots: [{ id: "b1", hullClass: "dreadnought", groupId: 1 }],
        redSlots: [{ id: "r1", hullClass: "corvette", groupId: 1 }],
        onUpdateBlueSlots: vi.fn(),
        onUpdateRedSlots: vi.fn(),
        crewVeterancy: { blue: "pilot", red: "pilot" },
        onUpdateCrewVeterancy: vi.fn(),
        budgetLimit: 60000,
        onUpdateBudgetLimit: vi.fn(),
        enemyPresetId: "custom",
        onSelectEnemyPreset: vi.fn(),
        selectedMap: "empty_void",
        onSelectMap: vi.fn(),
        onStartBattle: vi.fn(),
        team: "blue",
        activeTeam: "blue",
        setActiveTeam: vi.fn(),
      }),
    );
    expect(withinBudgetPanel).toContain("30k");
    expect(withinBudgetPanel).toContain("60k");
    expect(withinBudgetPanel).toContain("100k");

    hooks.value = "";
    hooks.refs = [];
    hooks.refIndex = 0;
    const withinBudget = renderToStaticMarkup(
      React.createElement(FleetBuilder, {
        blueSlots: [{ id: "b1", hullClass: "dreadnought", groupId: 1 }],
        redSlots: [{ id: "r1", hullClass: "corvette", groupId: 1 }],
        onUpdateBlueSlots: vi.fn(),
        onUpdateRedSlots: vi.fn(),
        crewVeterancy: { blue: "pilot", red: "pilot" },
        onUpdateCrewVeterancy: vi.fn(),
        budgetLimit: 60000,
        onUpdateBudgetLimit: vi.fn(),
        enemyPresetId: "custom",
        onSelectEnemyPreset: vi.fn(),
        selectedMap: "empty_void",
        onSelectMap: vi.fn(),
        onStartBattle: vi.fn(),
      }),
    );
    expect(withinBudget).toContain("Engage Fleet Simulator");

    hooks.value = "";
    hooks.refs = [];
    hooks.refIndex = 0;
    const overBudgetPanel = renderToStaticMarkup(
      React.createElement(FleetBuilderPanel, {
        blueSlots: Array.from({ length: 10 }, (_, i) => ({
          id: `b${i}`,
          hullClass: "dreadnought" as const,
          groupId: 1,
        })),
        redSlots: [{ id: "r1", hullClass: "corvette", groupId: 1 }],
        onUpdateBlueSlots: vi.fn(),
        onUpdateRedSlots: vi.fn(),
        crewVeterancy: { blue: "pilot", red: "pilot" },
        onUpdateCrewVeterancy: vi.fn(),
        budgetLimit: 30000,
        onUpdateBudgetLimit: vi.fn(),
        enemyPresetId: "custom",
        onSelectEnemyPreset: vi.fn(),
        selectedMap: "empty_void",
        onSelectMap: vi.fn(),
        onStartBattle: vi.fn(),
        team: "blue",
        activeTeam: "blue",
        setActiveTeam: vi.fn(),
      }),
    );
    expect(overBudgetPanel).toContain("(Over)");

    hooks.value = "";
    hooks.refs = [];
    hooks.refIndex = 0;
    const overBudget = renderToStaticMarkup(
      React.createElement(FleetBuilder, {
        blueSlots: Array.from({ length: 10 }, (_, i) => ({
          id: `b${i}`,
          hullClass: "dreadnought" as const,
          groupId: 1,
        })),
        redSlots: [{ id: "r1", hullClass: "corvette", groupId: 1 }],
        onUpdateBlueSlots: vi.fn(),
        onUpdateRedSlots: vi.fn(),
        crewVeterancy: { blue: "pilot", red: "pilot" },
        onUpdateCrewVeterancy: vi.fn(),
        budgetLimit: 30000,
        onUpdateBudgetLimit: vi.fn(),
        enemyPresetId: "custom",
        onSelectEnemyPreset: vi.fn(),
        selectedMap: "empty_void",
        onSelectMap: vi.fn(),
        onStartBattle: vi.fn(),
      }),
    );
    expect(overBudget).toContain("Fleet Over Budget");
    expect(overBudget).toContain('disabled=""');
  });

  it("renders compact hull cards with ~DPS and omits inline weapon rows in panel", () => {
    hooks.value = "";
    hooks.refs = [];
    hooks.refIndex = 0;
    const html = renderToStaticMarkup(
      React.createElement(FleetBuilderPanel, {
        blueSlots: [],
        redSlots: [],
        onUpdateBlueSlots: vi.fn(),
        onUpdateRedSlots: vi.fn(),
        crewVeterancy: { blue: "pilot", red: "pilot" },
        onUpdateCrewVeterancy: vi.fn(),
        budgetLimit: 30000,
        enemyPresetId: "custom",
        onSelectEnemyPreset: vi.fn(),
        selectedMap: "empty_void",
        onSelectMap: vi.fn(),
        onStartBattle: vi.fn(),
        team: "blue",
        activeTeam: "blue",
        setActiveTeam: vi.fn(),
      }),
    );
    expect(html).toContain("~DPS");
    expect(html).toContain("SHIELD");
    expect(html).toContain("363"); // Oceanic Carrier: 10/0.3 + 3*110
    expect(html).not.toContain("dmg /");
  });
});
