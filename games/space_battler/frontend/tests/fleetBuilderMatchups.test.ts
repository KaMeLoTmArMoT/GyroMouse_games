import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { TacticalCanvas } from "../src/canvas/TacticalCanvas";
import { FleetBuilder } from "../src/components/FleetBuilder";
import {
  ReworkPresetDropdown,
  type ReworkPresetDropdownProps,
} from "../src/components/fleet/ReworkPresetDropdown";
import { ReworkShipsSummary } from "../src/components/fleet/ReworkShipsSummary";
import type { ClientCombatSimulation } from "../src/engine/simulation";

const hooks = vi.hoisted(() => ({
  scope: "app",
  index: 0,
  values: {} as Record<string, unknown[]>,
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: unknown) => {
    hooks.values[hooks.scope] ??= [];
    const values = hooks.values[hooks.scope];
    const index = hooks.index++;
    if (!(index in values)) values[index] = typeof initial === "function" ? initial() : initial;
    return [
      values[index],
      (next: unknown) => {
        values[index] = typeof next === "function" ? next(values[index]) : next;
      },
    ];
  },
  useRef: (initial: unknown) => {
    hooks.values[hooks.scope] ??= [];
    const values = hooks.values[hooks.scope];
    const index = hooks.index++;
    if (!(index in values)) values[index] = { current: initial };
    return values[index];
  },
  useEffect: () => {},
  useLayoutEffect: () => {},
}));

type ElementProps = Parameters<typeof FleetBuilder>[0] & {
  children: ReactNode;
  onClick: () => void;
  onChange: (event: { target: { value: string } }) => void;
  value: string;
  disabled: boolean;
  sim: ClientCombatSimulation;
};
type Element = ReactElement<ElementProps>;

function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<ElementProps>(node)) return [];
  return [node, ...elements(node.props.children)];
}

function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!isValidElement<ElementProps>(node)) return "";
  return text(node.props.children);
}

function renderApp() {
  hooks.scope = "app";
  hooks.index = 0;
  return App();
}

function renderBuilder() {
  const app = renderApp();
  const builder = elements(app).find((element) => element.type === FleetBuilder);
  if (!builder) throw new Error("Fleet Builder is not open");
  hooks.scope = "builder";
  hooks.index = 0;
  return FleetBuilder(builder.props as Parameters<typeof FleetBuilder>[0]);
}

function button(tree: ReactNode, label: string): Element {
  const result = elements(tree).find(
    (element) => element.type === "button" && text(element).includes(label),
  );
  if (!result) throw new Error(`Button not found: ${label}`);
  return result;
}

function selector(tree: ReactNode, label: string): Element {
  const container = elements(tree).find(
    (element) => element.type === "label" && text(element).includes(label),
  );
  const select = container && elements(container).find((element) => element.type === "select");
  if (!select) throw new Error(`Selector not found: ${label}`);
  return select;
}

function presetPicker(tree: ReactNode): ReactElement<ReworkPresetDropdownProps> {
  const picker = elements(tree).find((element) => element.type === ReworkPresetDropdown);
  if (!picker) throw new Error("Rework preset dropdown not found");
  return picker as unknown as ReactElement<ReworkPresetDropdownProps>;
}

function renderPresetPicker(props: ReworkPresetDropdownProps) {
  hooks.scope = "presetDropdown";
  hooks.index = 0;
  return ReworkPresetDropdown(props);
}

function selectReworkPreset(id: string) {
  presetPicker(renderBuilder()).props.onChange(id);
}

describe("fleet builder matchups", () => {
  beforeEach(() => {
    hooks.values = {};
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === "gyromouse_sb_active_tab" ? "builder" : null),
      setItem: vi.fn(),
    });
  });

  it("shows Phase 1 rework presets and hides legacy preset dropdowns", () => {
    const tree = renderBuilder();
    const summaryEl = elements(tree).find((element) => element.type === ReworkShipsSummary);
    expect(summaryEl).toBeDefined();
    hooks.scope = "reworkSummary";
    hooks.index = 0;
    const summaryTree = ReworkShipsSummary();
    const summaryText = elements(summaryTree)
      .map((element) => {
        if (typeof element.type === "function" && element.type.name === "ReworkShipCard") {
          hooks.scope = `reworkCard:${String(element.key)}`;
          hooks.index = 0;
          return text((element.type as (props: unknown) => ReactNode)(element.props));
        }
        return "";
      })
      .join(" ");
    const combinedSummary = `${text(summaryTree)} ${summaryText}`;
    expect(combinedSummary).toContain("Active Rework Ships");
    expect(combinedSummary).toContain("8 Active Blue Ships");
    expect(combinedSummary).toContain("Commonwealth Broadside Giant");
    expect(combinedSummary).not.toContain("Alien Monolith Nose Sniper");
    expect(combinedSummary).toContain("Strike Carrier");
    expect(combinedSummary).toContain("Line Cruiser");
    expect(combinedSummary).toContain("Fleet Tender");
    expect(combinedSummary).toContain("Missile Frigate");
    expect(combinedSummary).toContain("Escort Corvette");
    expect(combinedSummary).toContain("Torpedo Bomber");
    expect(combinedSummary).toContain("Mosquito Interceptor / Drone");
    const content = text(tree);
    expect(content).not.toContain("Opposing Fleet Presets");
    expect(content).not.toContain("Tactical Scenarios");

    const picker = presetPicker(tree);
    expect(picker.props.value).toBe("rework:giant_vs_giant");
    const closedPicker = renderPresetPicker(picker.props);
    const trigger = elements(closedPicker).find(
      (element) =>
        element.type === "button" &&
        (element.props as { "aria-haspopup"?: string })["aria-haspopup"] === "listbox",
    );
    expect(trigger).toBeDefined();
    trigger!.props.onClick();

    const openPicker = renderPresetPicker(picker.props);
    const options = elements(openPicker).filter(
      (element) => (element.props as { role?: string }).role === "option",
    );
    const optionValues = options.map(
      (element) => (element.props as { "data-preset-id"?: string })["data-preset-id"],
    );
    expect(optionValues).toEqual([
      "rework:giant_vs_giant",
      "rework:giant_vs_100_mosquitoes",
      "rework:giant_vs_200_mosquitoes",
      "rework:giant_vs_20_bombers",
      "rework:giant_vs_mixed_strike",
      "rework:alien_vs_100_mosquitoes",
      "rework:alien_vs_200_mosquitoes",
      "rework:alien_vs_20_bombers",
      "rework:alien_vs_mixed_strike",
      "rework:giant_tender_vs_mixed_strike",
      "rework:drill_cruiser_frigate_2_3",
      "rework:cruiser_vs_cruiser",
      "rework:cruisers_vs_frigates",
      "rework:fleet_line_battle",
      "rework:frigate_vs_frigate",
      "rework:frigates_vs_corvettes",
      "rework:giant_frigate_vs_giant_frigate",
      "rework:corvette_vs_corvette",
      "rework:corvettes_vs_80_mosquitoes",
      "rework:corvettes_vs_16_bombers",
      "rework:giant_escort_vs_mixed_strike",
      "rework:mosquito_vs_mosquito",
      "rework:mosquito_warp_waves",
      "rework:bomber_vs_bomber",
      "rework:mixed_strike_vs_mixed_strike",
      "rework:fleet_vs_fleet",
      "rework:carrier_vs_carrier",
      "rework:capital_warp_waves",
      "rework:dreadnought_armada_vs_carrier_swarm",
      "rework:alien_siege_vs_human_relief_waves",
      "rework:twin_carrier_taskforce_vs_mosquito_tempest",
    ]);
    const selectedOption = options.find(
      (element) => (element.props as { "aria-selected"?: boolean })["aria-selected"] === true,
    );
    expect(selectedOption).toBeDefined();
    expect(
      (selectedOption?.props as { "data-preset-id"?: string } | undefined)?.["data-preset-id"],
    ).toBe("rework:giant_vs_giant");
    const openText = text(openPicker);
    expect(openText).not.toContain("7000u");
    expect(openText).toContain("SCENARIO");
    expect(openText).toContain("BLUE (T0)");
    expect(openText).toContain("RED (T1)");
    expect(openText).not.toContain("COST");
    expect(openText).toContain("giant_tender_vs_mixed_strike");
    expect(openText).toContain("cruiser_vs_cruiser");
    expect(openText).toContain("fleet_line_battle");
    expect(openText).toContain("90 Mosq + 16 Bomb");
    expect(openText).toContain("90 Mosq + 22 Bomb");
    expect(openText).toContain("130 Mosq + 36 Bomb");
    expect(openText).not.toContain("Mosq = 80");
    expect(openText).toContain("Color = team (T0 / T1)");
    expect(openText).toContain("Giant Duels");
    expect(openText).toContain("Cruiser Tests");
    expect(openText).toContain("Frigate Tests");
    expect(openText).toContain("Corvette Tests");
    expect(openText).toContain("Swarm & Fleet");
  });

  it("launches giant vs giant matchup on an empty void arena", () => {
    selectReworkPreset("rework:giant_vs_giant");
    const tree = renderBuilder();
    const engage = button(tree, "Engage Fleet Simulator");
    expect(engage.props.disabled).toBe(false);
    engage.props.onClick();

    const canvas = elements(renderApp()).find((element) => element.type === TacticalCanvas);
    expect(canvas).toBeDefined();
    const sim = canvas!.props.sim;
    expect(sim.mapObstacles).toHaveLength(0);
    expect(sim.ships.filter((ship) => ship.team === 0)).toHaveLength(1);
    expect(sim.ships.filter((ship) => ship.team === 1)).toHaveLength(1);
  });

  it("switches across rework swarm and strike presets and launches expected counts", () => {
    const cases: Array<{ id: string; blueCount: number; redCount: number }> = [
      { id: "rework:giant_vs_100_mosquitoes", blueCount: 1, redCount: 100 },
      { id: "rework:giant_vs_200_mosquitoes", blueCount: 1, redCount: 200 },
      { id: "rework:giant_vs_20_bombers", blueCount: 1, redCount: 18 },
      { id: "rework:giant_vs_mixed_strike", blueCount: 1, redCount: 106 },
      { id: "rework:alien_vs_100_mosquitoes", blueCount: 1, redCount: 100 },
      { id: "rework:alien_vs_200_mosquitoes", blueCount: 1, redCount: 200 },
      { id: "rework:alien_vs_20_bombers", blueCount: 1, redCount: 31 },
      { id: "rework:alien_vs_mixed_strike", blueCount: 1, redCount: 112 },
      { id: "rework:cruiser_vs_cruiser", blueCount: 2, redCount: 2 },
      { id: "rework:cruisers_vs_frigates", blueCount: 2, redCount: 5 },
      { id: "rework:fleet_line_battle", blueCount: 7, redCount: 7 },
      { id: "rework:mosquito_vs_mosquito", blueCount: 50, redCount: 50 },
      { id: "rework:mosquito_warp_waves", blueCount: 300, redCount: 300 },
      { id: "rework:bomber_vs_bomber", blueCount: 20, redCount: 20 },
      { id: "rework:mixed_strike_vs_mixed_strike", blueCount: 64, redCount: 64 },
      { id: "rework:fleet_vs_fleet", blueCount: 65, redCount: 65 },
    ];

    for (const testCase of cases) {
      hooks.values = {};
      selectReworkPreset(testCase.id);
      const tree = renderBuilder();
      expect(presetPicker(tree).props.value).toBe(testCase.id);
      button(tree, "Engage Fleet Simulator").props.onClick();
      const canvas = elements(renderApp()).find((element) => element.type === TacticalCanvas);
      expect(canvas).toBeDefined();
      const sim = canvas!.props.sim;
      expect(sim.ships.filter((ship) => ship.team === 0)).toHaveLength(testCase.blueCount);
      expect(sim.ships.filter((ship) => ship.team === 1)).toHaveLength(testCase.redCount);
    }
  });

  it("allows changing the battle arena selection", () => {
    const tree = renderBuilder();
    const arenaSelect = selector(tree, "Battle Arena");
    expect(arenaSelect.props.value).toBe("empty_void");
    arenaSelect.props.onChange({ target: { value: "megaboulder" } });
    expect(selector(renderBuilder(), "Battle Arena").props.value).toBe("megaboulder");
  });
});
