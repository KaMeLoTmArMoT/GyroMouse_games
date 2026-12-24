import { BATTLE_MAPS, type BattleMapId } from "../../engine/battleMaps";
import type { CrewVeterancy } from "../../engine/crewVeterancy";
import type { FleetSlot } from "../../engine/fleetBuilder";
import { FLEET_PRESETS } from "../../engine/fleetPresets";
import { REWORK_PRESETS } from "../../engine/reworkPresets";
import { type FleetComposition, SCENARIOS } from "../../engine/scenarios";
import { HULL_PROFILES } from "../../engine/shipProfiles";
import type { IntelView } from "../../types/combat";

export const SPEED_LEVELS = [0, 0.25, 0.5, 1, 2, 5];

export const STORAGE_KEYS = {
  activeTab: "gyromouse_sb_active_tab",
  builderActiveSide: "gyromouse_sb_builder_active_side",
  userSlots: "gyromouse_sb_user_slots",
  redSlots: "gyromouse_sb_red_slots",
  enemyPreset: "gyromouse_sb_enemy_preset",
  selectedMap: "gyromouse_sb_selected_map",
  crewVeterancy: "gyromouse_sb_crew_veterancy",
  performanceHud: "gyromouse_sb_performance_hud",
  fogOfWar: "gyromouse_sb_fog_of_war",
  intelView: "gyromouse_sb_intel_view",
} as const;

export const DEFAULT_USER_SLOTS: FleetSlot[] = [
  { id: "bb_1", hullClass: "battleship", groupId: 1 },
  { id: "cv_1", hullClass: "corvette", groupId: 2 },
  { id: "cv_2", hullClass: "corvette", groupId: 2 },
  { id: "sc_1", hullClass: "strike_craft", groupId: 3 },
  { id: "sc_2", hullClass: "strike_craft", groupId: 3 },
  { id: "sc_3", hullClass: "strike_craft", groupId: 3 },
  { id: "sc_4", hullClass: "strike_craft", groupId: 3 },
];

export function isFleetSlots(value: unknown): value is FleetSlot[] {
  return (
    Array.isArray(value) &&
    value.every(
      (slot) =>
        slot !== null &&
        typeof slot === "object" &&
        typeof slot.id === "string" &&
        typeof slot.hullClass === "string" &&
        Object.hasOwn(HULL_PROFILES, slot.hullClass) &&
        Number.isInteger(slot.groupId) &&
        (slot.wingSize === undefined || [0, 8, 16].includes(slot.wingSize)) &&
        (slot.escortCount === undefined || [0, 1, 2].includes(slot.escortCount)) &&
        (slot.carrierAnchorId === undefined || typeof slot.carrierAnchorId === "string"),
    )
  );
}

export function isCrewVeterancy(value: unknown): value is CrewVeterancy {
  return value === "recruit" || value === "pilot" || value === "veteran" || value === "ace";
}

export function slotsFromComposition(composition: FleetComposition[]): FleetSlot[] {
  return composition.flatMap((entry, index) =>
    Array.from({ length: entry.count }, (_, i) => ({
      id: `${index}-${i}`,
      hullClass: entry.hullClass,
      groupId: entry.groupId,
    })),
  );
}

export function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

export function loadInitialActiveTab(): "builder" | "battle" {
  const saved = readStorage(STORAGE_KEYS.activeTab);
  return saved === "builder" || saved === "battle" ? saved : "battle";
}

export function loadInitialBuilderSide(): "blue" | "red" {
  return readStorage(STORAGE_KEYS.builderActiveSide) === "red" ? "red" : "blue";
}

export function loadInitialPerformanceHud(): boolean {
  return readStorage(STORAGE_KEYS.performanceHud) === "true";
}

export function loadInitialFogOfWar(): boolean {
  return readStorage(STORAGE_KEYS.fogOfWar) === "true";
}

export function loadInitialIntelView(): IntelView {
  const saved = readStorage(STORAGE_KEYS.intelView);
  return saved === "blue" || saved === "red" || saved === "god" ? saved : "god";
}

export function loadInitialBlueSlots(): FleetSlot[] {
  try {
    const raw = readStorage(STORAGE_KEYS.userSlots);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isFleetSlots(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_USER_SLOTS;
}

export function loadInitialSelectedMap(): BattleMapId {
  const saved = readStorage(STORAGE_KEYS.selectedMap);
  const map = BATTLE_MAPS.find((entry) => entry.id === saved);
  return map ? map.id : "empty_void";
}

export function loadInitialCrewVeterancy(): Record<"blue" | "red", CrewVeterancy> {
  try {
    const raw = readStorage(STORAGE_KEYS.crewVeterancy);
    const saved: unknown = raw ? JSON.parse(raw) : null;
    if (saved && typeof saved === "object") {
      const tiers = saved as Partial<Record<"blue" | "red", unknown>>;
      return {
        blue: isCrewVeterancy(tiers.blue) ? tiers.blue : "pilot",
        red: isCrewVeterancy(tiers.red) ? tiers.red : "pilot",
      };
    }
  } catch {
    // ignore storage errors
  }
  return { blue: "pilot", red: "pilot" };
}

export function loadInitialEnemyPreset(): string {
  const saved = readStorage(STORAGE_KEYS.enemyPreset);
  if (
    saved &&
    (saved === "custom" ||
      FLEET_PRESETS.some((p) => p.id === saved) ||
      SCENARIOS.some((s) => `scenario:${s.id}` === saved) ||
      REWORK_PRESETS.some((id) => `rework:${id}` === saved))
  ) {
    return saved;
  }
  return "combined";
}

export function loadInitialRedSlots(enemyPresetId: string): FleetSlot[] {
  try {
    const raw = readStorage(STORAGE_KEYS.redSlots);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isFleetSlots(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  const scenario = SCENARIOS.find((s) => `scenario:${s.id}` === enemyPresetId);
  const preset = FLEET_PRESETS.find((p) => p.id === enemyPresetId) ?? FLEET_PRESETS[0];
  return slotsFromComposition(scenario?.red ?? preset.composition);
}
