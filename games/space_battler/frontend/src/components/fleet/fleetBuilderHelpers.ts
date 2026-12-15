import { type FleetSlot, fleetSlotCost } from "../../engine/fleetBuilder";
import { HULL_PROFILES } from "../../engine/shipProfiles";
import type { HullClass } from "../../types/combat";

export interface HullWeaponSpec {
  mountId: string;
  name: string;
  type: string;
  damage: number;
  range: number;
  cooldown: number;
}

export interface HullSpecData {
  name: string;
  cost: number;
  desc: string;
  role: string;
  shield: number;
  armor: number;
  hull: number;
  speed: number;
  turnRate: string;
  maxDps: number;
  weapons: HullWeaponSpec[];
}

export const MIN_FLEET_BUDGET = 1000;
export const MAX_FLEET_BUDGET = 100000;
export const DEFAULT_FLEET_BUDGET = 30000;
export const BUDGET_PRESETS = [30000, 60000, 100000] as const;

export function clampBudgetLimit(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_FLEET_BUDGET;
  return Math.max(MIN_FLEET_BUDGET, Math.min(MAX_FLEET_BUDGET, Math.round(value)));
}

export const GROUP_THEMES: Record<
  number,
  {
    name: string;
    border: string;
    bg: string;
    text: string;
    badgeBg: string;
    badgeText: string;
    activeBg: string;
    activeText: string;
    glow: string;
  }
> = {
  1: {
    name: "Alpha",
    border: "border-cyan-500/40",
    bg: "bg-cyan-500/10",
    text: "text-cyan-400",
    badgeBg: "bg-cyan-500/20",
    badgeText: "text-cyan-300",
    activeBg: "bg-cyan-500",
    activeText: "text-zinc-950",
    glow: "shadow-cyan-500/25",
  },
  2: {
    name: "Bravo",
    border: "border-emerald-500/40",
    bg: "bg-emerald-500/10",
    text: "text-emerald-400",
    badgeBg: "bg-emerald-500/20",
    badgeText: "text-emerald-300",
    activeBg: "bg-emerald-500",
    activeText: "text-zinc-950",
    glow: "shadow-emerald-500/25",
  },
  3: {
    name: "Charlie",
    border: "border-amber-500/40",
    bg: "bg-amber-500/10",
    text: "text-amber-400",
    badgeBg: "bg-amber-500/20",
    badgeText: "text-amber-300",
    activeBg: "bg-amber-500",
    activeText: "text-zinc-950",
    glow: "shadow-amber-500/25",
  },
  4: {
    name: "Delta",
    border: "border-purple-500/40",
    bg: "bg-purple-500/10",
    text: "text-purple-400",
    badgeBg: "bg-purple-500/20",
    badgeText: "text-purple-300",
    activeBg: "bg-purple-500",
    activeText: "text-zinc-950",
    glow: "shadow-purple-500/25",
  },
  5: {
    name: "Echo",
    border: "border-rose-500/40",
    bg: "bg-rose-500/10",
    text: "text-rose-400",
    badgeBg: "bg-rose-500/20",
    badgeText: "text-rose-300",
    activeBg: "bg-rose-500",
    activeText: "text-zinc-950",
    glow: "shadow-rose-500/25",
  },
};

export const HULL_SIZE_ORDER: Record<HullClass, number> = {
  dreadnought: 0,
  carrier: 1,
  battleship: 2,
  cruiser: 3,
  tender: 4,
  ew_frigate: 5,
  missile_frigate: 6,
  corvette: 7,
  scout: 8,
  strike_craft: 9,
};

export function computeHullMaxDps(hull: HullClass): number {
  const turrets = HULL_PROFILES[hull].turrets;
  if (turrets.length === 0) return 0;
  const total = turrets.reduce((sum, { weapon }) => {
    if (weapon.damage <= 0) return sum;
    return sum + weapon.damage / (weapon.cooldown > 0 ? weapon.cooldown : 1);
  }, 0);
  return Math.round(total);
}

export const HULL_SPECS = Object.fromEntries(
  Object.entries(HULL_PROFILES).map(([hull, profile]): [string, HullSpecData] => [
    hull,
    {
      name: profile.name,
      cost: profile.cost,
      desc: profile.desc,
      role: profile.role,
      shield: profile.shieldMax,
      armor: profile.armorMax,
      hull: profile.hullMax,
      speed: profile.speed,
      turnRate: profile.turnRateDisplay,
      maxDps: computeHullMaxDps(hull as HullClass),
      weapons: profile.turrets.map(({ id, type, weapon }) => ({ ...weapon, type, mountId: id })),
    },
  ]),
) as Record<HullClass, HullSpecData>;

export const HULL_CATALOG = (Object.keys(HULL_SPECS) as HullClass[]).sort(
  (a, b) => HULL_SIZE_ORDER[a] - HULL_SIZE_ORDER[b],
);

export function calculateMaxAffordable(
  count: number,
  remainingBudget: number,
  unitCost: number,
): number {
  if (unitCost <= 0) return count;
  return Math.max(0, count + Math.floor(remainingBudget / unitCost));
}

export function clampTargetCount(parsedValue: number, maxAffordable: number): number {
  const safe = Number.isNaN(parsedValue) ? 0 : Math.max(0, Math.floor(parsedValue));
  return Math.max(0, Math.min(safe, maxAffordable));
}

export function updateSlotsForStackCount(
  slots: FleetSlot[],
  groupId: number,
  hullClass: HullClass,
  targetCount: number,
): FleetSlot[] {
  const matchingIndices: number[] = [];
  for (let i = 0; i < slots.length; i++) {
    if (slots[i].groupId === groupId && slots[i].hullClass === hullClass) {
      matchingIndices.push(i);
    }
  }
  const currentCount = matchingIndices.length;
  const clampedTarget = Math.max(0, Math.floor(targetCount));

  if (clampedTarget === currentCount) {
    return slots;
  }

  if (clampedTarget > currentCount) {
    const diff = clampedTarget - currentCount;
    const addedSlots: FleetSlot[] = Array.from({ length: diff }, (_, i) => ({
      id: `${hullClass}_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 6)}`,
      hullClass,
      groupId,
    }));
    return [...slots, ...addedSlots];
  }

  const toRemove = currentCount - clampedTarget;
  const indicesToRemove = new Set(matchingIndices.slice(matchingIndices.length - toRemove));
  return slots.filter((_, idx) => !indicesToRemove.has(idx));
}

export function computeFleetCounts(slots: FleetSlot[], selectedGroup: number) {
  const groupCounts = slots.reduce<Record<number, number>>((acc, s) => {
    acc[s.groupId] = (acc[s.groupId] || 0) + 1;
    return acc;
  }, {});

  const hullCounts = slots.reduce<Record<HullClass, { total: number; group: number }>>(
    (acc, s) => {
      acc[s.hullClass].total += 1;
      if (s.groupId === selectedGroup) {
        acc[s.hullClass].group += 1;
      }
      return acc;
    },
    {
      carrier: { total: 0, group: 0 },
      battleship: { total: 0, group: 0 },
      dreadnought: { total: 0, group: 0 },
      cruiser: { total: 0, group: 0 },
      missile_frigate: { total: 0, group: 0 },
      ew_frigate: { total: 0, group: 0 },
      tender: { total: 0, group: 0 },
      corvette: { total: 0, group: 0 },
      scout: { total: 0, group: 0 },
      strike_craft: { total: 0, group: 0 },
    },
  );

  const stackMap = new Map<string, { groupId: number; hullClass: HullClass; count: number }>();
  for (const s of slots) {
    const key = `${s.groupId}_${s.hullClass}`;
    const existing = stackMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      stackMap.set(key, { groupId: s.groupId, hullClass: s.hullClass, count: 1 });
    }
  }

  const sortedStacks = [...stackMap.values()].sort((a, b) => {
    if (a.groupId !== b.groupId) {
      return a.groupId - b.groupId;
    }
    return HULL_SIZE_ORDER[a.hullClass] - HULL_SIZE_ORDER[b.hullClass];
  });

  const currentCost = slots.reduce((acc, slot) => acc + fleetSlotCost(slot), 0);

  return { groupCounts, hullCounts, sortedStacks, currentCost };
}

export function groupWeaponsBySignature(weapons: HullWeaponSpec[]) {
  return weapons.reduce<(HullWeaponSpec & { count: number })[]>((groups, weapon) => {
    const match = groups.find(
      (group) =>
        group.name === weapon.name &&
        group.type === weapon.type &&
        group.damage === weapon.damage &&
        group.range === weapon.range &&
        group.cooldown === weapon.cooldown,
    );
    if (match) match.count++;
    else groups.push({ ...weapon, count: 1 });
    return groups;
  }, []);
}
