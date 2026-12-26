import { ChevronDown, ChevronUp, Plus, Shield, Swords, Trash2 } from "lucide-react";
import type React from "react";
import { BATTLE_MAPS, type BattleMapId } from "../../engine/battleMaps";
import { type FleetSlot, fleetSlotCost } from "../../engine/fleetBuilder";
import { REWORK_PRESETS, type ReworkPresetId } from "../../engine/reworkPresets";
import { HULL_PROFILES } from "../../engine/shipProfiles";
import type { HullClass } from "../../types/combat";
import { ShipPreview } from "../FleetPreviews";
import { calculateMaxAffordable, GROUP_THEMES, HULL_SPECS } from "./fleetBuilderHelpers";
import { RosterCountInput } from "./RosterCountInput";
import { ShipSilhouette } from "./ShipSilhouette";

export interface HullCatalogCardOptions {
  hull: HullClass;
  redTeam: boolean;
  previewTeam: 0 | 1;
  selectedGroup: number;
  remainingBudget: number;
  counts: { total: number; group: number };
  isInspecting: boolean;
  onInspectCard: (event: React.MouseEvent, hull: HullClass) => void;
  onInspectShip: (hull: HullClass) => void;
  onShowPreview: (hull: HullClass) => void;
  onHidePreview: () => void;
  onOpenDoctrine: (hull: HullClass) => void;
  onAddShip: (hull: HullClass) => void;
}

export function renderHullCatalogCard({
  hull,
  redTeam,
  previewTeam,
  selectedGroup,
  remainingBudget,
  counts,
  isInspecting,
  onInspectCard,
  onInspectShip,
  onShowPreview,
  onHidePreview,
  onOpenDoctrine,
  onAddShip,
}: HullCatalogCardOptions) {
  const spec = HULL_SPECS[hull];
  const canAfford = remainingBudget >= spec.cost;
  const activeTheme = GROUP_THEMES[selectedGroup] || GROUP_THEMES[1];

  return (
    <div
      key={hull}
      onClick={(event) => onInspectCard(event, hull)}
      className={`p-2.5 rounded-xl border transition-all flex flex-col justify-between gap-2 select-text relative ${
        isInspecting
          ? redTeam
            ? "border-red-900/40 bg-zinc-900/90 shadow-md shadow-red-950/40"
            : "border-cyan-500/50 bg-zinc-900/90 shadow-md shadow-cyan-500/10"
          : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-700"
      }`}
    >
      {isInspecting && <ShipPreview hull={hull} team={previewTeam} />}
      <div className="flex items-stretch gap-2.5 flex-1">
        <button
          type="button"
          onClick={() => onInspectShip(hull)}
          onKeyDown={(event) => event.stopPropagation()}
          onMouseEnter={() => onShowPreview(hull)}
          onMouseLeave={onHidePreview}
          onFocus={() => onShowPreview(hull)}
          onBlur={onHidePreview}
          aria-label={`Inspect ${spec.name}`}
          title={`${spec.desc} Size: ${HULL_PROFILES[hull].size}u`}
          className={`w-24 sm:w-28 self-stretch rounded-lg bg-zinc-950 border border-zinc-800 flex items-center justify-center shrink-0 cursor-pointer ${redTeam ? "text-red-400" : "text-cyan-400"}`}
        >
          <ShipSilhouette
            hullClass={hull}
            team={previewTeam}
            className="w-16 h-16 sm:w-20 sm:h-20"
          />
        </button>

        <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div
                className="font-semibold text-sm text-zinc-100 select-all truncate"
                title={spec.name}
              >
                {spec.name}
              </div>
              <span
                className={`block truncate text-[11px] uppercase font-mono ${redTeam ? "text-red-300" : "text-cyan-300"}`}
                title={spec.role}
              >
                {spec.role}
              </span>
            </div>
            <div className="flex flex-col items-end gap-0.5 shrink-0">
              <div className="flex items-center gap-1.5">
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded border font-bold transition-colors ${
                    counts.group > 0
                      ? `${activeTheme.bg} ${activeTheme.border} ${activeTheme.text}`
                      : "bg-zinc-950/60 border-zinc-800 text-zinc-500"
                  }`}
                  title={`Assigned to Group ${selectedGroup}`}
                >
                  GRP {selectedGroup}: {counts.group}
                </span>
                <span
                  className="text-[10px] font-mono text-zinc-400"
                  title="Total across all groups"
                >
                  ({counts.total} total)
                </span>
              </div>
              <span className="text-right text-xs font-mono font-bold text-zinc-200 select-all whitespace-nowrap">
                {spec.cost.toLocaleString("en-US")} CR
              </span>
            </div>
          </div>

          <div className="grid grid-cols-5 gap-1 pt-1.5 border-t border-zinc-800/80 text-[10px] font-mono">
            <div className="bg-zinc-950/60 px-1 py-0.5 rounded border border-zinc-800/60 flex flex-col items-center justify-center">
              <span className="text-zinc-400 block">SHIELD</span>
              <span className={`font-semibold ${redTeam ? "text-red-400" : "text-cyan-400"}`}>
                {spec.shield}
              </span>
            </div>
            <div className="bg-zinc-950/60 px-1 py-0.5 rounded border border-zinc-800/60 flex flex-col items-center justify-center">
              <span className="text-zinc-400 block">ARMOR</span>
              <span className="text-amber-400 font-semibold">{spec.armor}</span>
            </div>
            <div className="bg-zinc-950/60 px-1 py-0.5 rounded border border-zinc-800/60 flex flex-col items-center justify-center">
              <span className="text-zinc-400 block">HULL</span>
              <span className="text-emerald-400 font-semibold">{spec.hull}</span>
            </div>
            <div className="bg-zinc-950/60 px-1 py-0.5 rounded border border-zinc-800/60 flex flex-col items-center justify-center">
              <span className="text-zinc-400 block">SPEED</span>
              <span className="text-zinc-300 font-semibold">{spec.speed} u/s</span>
            </div>
            <div
              className="bg-zinc-950/60 px-1 py-0.5 rounded border border-zinc-800/60 flex flex-col items-center justify-center"
              title="Approximate sustained weapon DPS"
            >
              <span className="text-zinc-400 block">~DPS</span>
              <span className="text-violet-300 font-semibold">
                {spec.maxDps > 0 ? spec.maxDps : "—"}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={!canAfford}
          onClick={() => onAddShip(hull)}
          className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
            canAfford
              ? redTeam
                ? "bg-red-950/50 border border-red-900/40 hover:bg-red-900/60 text-red-300 cursor-pointer font-semibold"
                : "bg-cyan-500/10 border border-cyan-500/30 hover:bg-cyan-500 text-cyan-300 hover:text-zinc-950 cursor-pointer font-semibold"
              : "bg-zinc-900 border border-zinc-800 text-zinc-600 cursor-not-allowed"
          }`}
        >
          <Plus className="w-3.5 h-3.5" /> Enlist in Group {selectedGroup}
        </button>
        <button
          type="button"
          onClick={() => onOpenDoctrine(hull)}
          aria-label={`View doctrine and stances for ${spec.name}`}
          className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
            redTeam
              ? "border-red-900/40 text-red-400 hover:bg-red-950 hover:text-rose-300"
              : "border-cyan-800/70 text-cyan-400 hover:bg-cyan-950 hover:text-cyan-200"
          }`}
        >
          Doctrine &amp; Stances
        </button>
      </div>
    </div>
  );
}

export interface RosterStackRowOptions {
  stack: { groupId: number; hullClass: HullClass; count: number };
  isFirstOfGroup: boolean;
  groupVesselCount: number;
  totalStackCost: number;
  remainingBudget: number;
  redTeam: boolean;
  previewTeam: 0 | 1;
  onInspectCard: (event: React.MouseEvent, hull: HullClass) => void;
  onInspectShip: (hull: HullClass) => void;
  onSetStackCount: (groupId: number, hullClass: HullClass, count: number) => void;
  onAddShip: (hullClass: HullClass, groupId: number) => void;
  onDecrementStack: (groupId: number, hullClass: HullClass) => void;
  onRemoveStack: (groupId: number, hullClass: HullClass) => void;
}

export function renderRosterStackRow({
  stack,
  isFirstOfGroup,
  groupVesselCount,
  totalStackCost,
  remainingBudget,
  redTeam,
  previewTeam,
  onInspectCard,
  onInspectShip,
  onSetStackCount,
  onAddShip,
  onDecrementStack,
  onRemoveStack,
}: RosterStackRowOptions) {
  const theme = GROUP_THEMES[stack.groupId] || GROUP_THEMES[1];
  const unitCost = HULL_SPECS[stack.hullClass].cost;
  const canAddOne = remainingBudget >= unitCost;
  const maxAffordable = calculateMaxAffordable(stack.count, remainingBudget, unitCost);

  return (
    <div key={`${stack.groupId}_${stack.hullClass}`} className="space-y-1">
      {isFirstOfGroup && (
        <div className="flex items-center justify-between pt-1 pb-0.5 px-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider">
          <span className={theme.text}>
            Group {stack.groupId} ({theme.name})
          </span>
          <span className="text-zinc-500">
            {groupVesselCount} {groupVesselCount === 1 ? "vessel" : "vessels"}
          </span>
        </div>
      )}
      <div
        onClick={(event) => onInspectCard(event, stack.hullClass)}
        className={`p-2.5 rounded-lg bg-zinc-900 border ${theme.border} text-xs flex items-center justify-between select-text hover:bg-zinc-800/60 transition-colors gap-2`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => onInspectShip(stack.hullClass)}
            onKeyDown={(event) => event.stopPropagation()}
            aria-label={`Inspect ${HULL_SPECS[stack.hullClass].name}`}
            className={`w-8 h-8 rounded-lg bg-zinc-950 border border-zinc-800 flex items-center justify-center shrink-0 cursor-pointer ${redTeam ? "text-red-400" : "text-cyan-400"}`}
          >
            <ShipSilhouette hullClass={stack.hullClass} team={previewTeam} className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-bold tracking-wide border ${theme.bg} ${theme.border} ${theme.text} select-all shrink-0`}
              >
                G{stack.groupId}
              </span>
              <span className="font-semibold text-zinc-100 select-all text-xs truncate">
                {HULL_SPECS[stack.hullClass].name}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 bg-zinc-950 border border-zinc-800 rounded-md px-1.5 py-0.5">
            <RosterCountInput
              count={stack.count}
              maxAffordable={maxAffordable}
              themeText={theme.text}
              redTeam={redTeam}
              hullName={HULL_SPECS[stack.hullClass].name}
              groupId={stack.groupId}
              onChangeCount={(newCount) =>
                onSetStackCount(stack.groupId, stack.hullClass, newCount)
              }
            />
            <div className="flex flex-col -my-0.5">
              <button
                type="button"
                disabled={!canAddOne}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onAddShip(stack.hullClass, stack.groupId)}
                title={
                  canAddOne
                    ? `Add 1 ${HULL_SPECS[stack.hullClass].name} to Group ${stack.groupId}`
                    : "Insufficient budget"
                }
                className={`p-0.5 rounded transition-colors ${
                  canAddOne
                    ? redTeam
                      ? "text-zinc-400 hover:text-red-400 hover:bg-zinc-800 cursor-pointer"
                      : "text-zinc-400 hover:text-cyan-400 hover:bg-zinc-800 cursor-pointer"
                    : "text-zinc-700 cursor-not-allowed"
                }`}
              >
                <ChevronUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onDecrementStack(stack.groupId, stack.hullClass)}
                title={`Remove 1 ${HULL_SPECS[stack.hullClass].name} from Group ${stack.groupId}`}
                className="p-0.5 rounded text-zinc-400 hover:text-amber-400 hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <ChevronDown className="w-3 h-3" />
              </button>
            </div>
          </div>

          <span className="font-mono text-xs font-semibold text-zinc-200 select-all min-w-[58px] text-right">
            {totalStackCost} CR
          </span>

          <button
            type="button"
            onClick={() => onRemoveStack(stack.groupId, stack.hullClass)}
            title="Remove entire group stack"
            className="text-zinc-500 hover:text-red-400 p-1.5 rounded-md hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

export interface CarrierConfigOptions {
  slot: FleetSlot;
  carriers: FleetSlot[];
  slots: FleetSlot[];
  team: "blue" | "red";
  currentCost: number;
  budgetLimit: number;
  onSelectCarrierId: (id: string) => void;
  onUpdateSlots: (slots: FleetSlot[]) => void;
  onUpdateCarrier: (slot: FleetSlot, changes: Partial<FleetSlot>) => void;
}

export function renderCarrierConfig({
  slot,
  carriers,
  slots,
  team,
  currentCost,
  budgetLimit,
  onSelectCarrierId,
  onUpdateSlots,
  onUpdateCarrier,
}: CarrierConfigOptions) {
  const copiedSlots = slots.map((entry) =>
    entry.hullClass === "carrier"
      ? { ...entry, wingSize: slot.wingSize ?? 0, escortCount: slot.escortCount ?? 0 }
      : entry,
  );
  const copyCost = copiedSlots.reduce((total, entry) => total + fleetSlotCost(entry), 0);

  return (
    <div className="overflow-y-auto border-t border-zinc-800 pt-3 space-y-3">
      <div
        key={slot.id}
        className="rounded-lg border border-zinc-700 bg-zinc-950 p-3 space-y-2 text-xs"
      >
        <div className="flex items-center justify-between gap-2 font-semibold text-zinc-200">
          <span>
            Carrier · Group {slot.groupId} · {fleetSlotCost(slot)} CR
          </span>
          {carriers.length > 1 && (
            <button
              type="button"
              disabled={copyCost > budgetLimit}
              title={
                copyCost > budgetLimit
                  ? `Copying exceeds budget (${copyCost} / ${budgetLimit} CR)`
                  : "Copy wing and escorts to all carriers"
              }
              onClick={() => onUpdateSlots(copiedSlots)}
              className="rounded border border-cyan-800 px-2 py-1 text-cyan-300 hover:bg-cyan-950 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Copy to All
            </button>
          )}
        </div>
        {carriers.length > 1 && (
          <label className="block text-zinc-400">
            Select carrier
            <select
              aria-label={`${team} carrier`}
              value={slot.id}
              onChange={(event) => onSelectCarrierId(event.target.value)}
              className="mt-1 w-full min-w-0 max-w-full rounded border border-zinc-700 bg-zinc-900 p-1 text-zinc-200"
            >
              {carriers.map((carrier, index) => (
                <option key={carrier.id} value={carrier.id}>
                  #{index + 1} · Group {carrier.groupId}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block text-zinc-400">
          Strike wing
          <select
            className="mt-1 w-full min-w-0 max-w-full rounded border border-zinc-700 bg-zinc-900 p-2 text-zinc-200"
            value={slot.wingSize ?? 0}
            onChange={(event) =>
              onUpdateCarrier(slot, {
                wingSize: Number(event.target.value) as 0 | 8 | 16,
              })
            }
          >
            {[0, 8, 16].map((size) => (
              <option
                key={size}
                value={size}
                disabled={
                  currentCost -
                    fleetSlotCost(slot) +
                    fleetSlotCost({ ...slot, wingSize: size as 0 | 8 | 16 }) >
                  budgetLimit
                }
              >
                {size === 0
                  ? "Empty Hangar (0 craft)"
                  : size === 8
                    ? "Half Wing (+8 craft)"
                    : "Full Wing (+16 craft)"}{" "}
                · +{size * 120} CR · {3000 + size * 120} CR base
              </option>
            ))}
          </select>
        </label>
        <label className="block text-zinc-400">
          Corvette escorts
          <select
            className="mt-1 w-full min-w-0 max-w-full rounded border border-zinc-700 bg-zinc-900 p-2 text-zinc-200"
            value={slot.escortCount ?? 0}
            onChange={(event) =>
              onUpdateCarrier(slot, {
                escortCount: Number(event.target.value) as 0 | 1 | 2,
              })
            }
          >
            {[0, 1, 2].map((count) => (
              <option
                key={count}
                value={count}
                disabled={
                  currentCost -
                    fleetSlotCost(slot) +
                    fleetSlotCost({ ...slot, escortCount: count as 0 | 1 | 2 }) >
                  budgetLimit
                }
              >
                {count === 0 ? "No Escort" : `${count}x Escort Corvette`} · +{count * 350} CR
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

const REWORK_SHIP_SUMMARIES = [
  {
    name: "Commonwealth Broadside Giant",
    team: "Blue · Obereg Hull",
    accent: "text-cyan-300 border-cyan-500/30 bg-cyan-950/20",
    badge: "text-cyan-400",
    role: "Broadside Capital",
    desc: "32 heavy railguns (16 port / 16 stbd) + 32 perimeter flak PD turrets. 8-sector directional armor.",
    shield: "24,000",
    armor: "48,000",
    hull: "64,000",
    speed: "42 u/s",
    turrets: "64",
    size: "400u",
  },
  {
    name: "Alien Monolith Nose Sniper",
    team: "Red · Monolith Hull",
    accent: "text-red-300 border-red-900/50 bg-red-950/20",
    badge: "text-red-400",
    role: "Spinal Sniper Capital",
    desc: "8 bow spinal lance lasers + 16 secondary plasma batteries + 24 laser PD. Reinforced nose armor (37.5%).",
    shield: "26,000",
    armor: "48,000",
    hull: "58,000",
    speed: "24 u/s",
    turrets: "48",
    size: "400u",
  },
  {
    name: "Mosquito Interceptor / Drone",
    team: "Swarm Craft",
    accent: "text-amber-300 border-zinc-800 bg-zinc-900/60",
    badge: "text-amber-400",
    role: "Swarm Striker",
    desc: "High-speed needle fighter armed with a light pulse blaster. Piloted (lateral G limit) or drone variants.",
    shield: "30",
    armor: "20",
    hull: "35",
    speed: "420 u/s",
    turrets: "1",
    size: "5u",
  },
  {
    name: "Torpedo Bomber",
    team: "Strike Craft",
    accent: "text-orange-300 border-zinc-800 bg-zinc-900/60",
    badge: "text-orange-400",
    role: "Anti-Capital Strike",
    desc: "Twin-pod strike craft firing heavy siege torpedoes (850 dmg, 2600u range, 260 HP warhead).",
    shield: "55",
    armor: "45",
    hull: "75",
    speed: "290 u/s",
    turrets: "1",
    size: "11u",
  },
] as const;

export function renderReworkShipsSummary() {
  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col items-center justify-center overflow-y-auto px-2 py-4">
      <div className="w-full max-w-4xl space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-3">
          <div className="space-y-0.5">
            <h2 className="text-lg font-semibold tracking-wide flex items-center gap-2 text-zinc-100">
              <Shield className="w-5 h-5 text-cyan-400" /> Phase 1 Rework Ships
            </h2>
            <p className="text-xs text-zinc-400">
              Legacy hull classes are hidden during Phase 1 testing. Pick a preset matchup below to
              launch.
            </p>
          </div>
          <span className="text-[11px] font-mono uppercase tracking-wider px-2 py-1 rounded-md border border-cyan-500/30 bg-cyan-950/30 text-cyan-300 shrink-0">
            4 Active Archetypes
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {REWORK_SHIP_SUMMARIES.map((ship) => (
            <div
              key={ship.name}
              className={`p-3.5 rounded-xl border ${ship.accent} flex flex-col gap-2.5`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-zinc-100">{ship.name}</div>
                  <div className={`text-[11px] font-mono uppercase ${ship.badge}`}>
                    {ship.role} · {ship.team}
                  </div>
                </div>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-zinc-800 bg-zinc-950/70 text-zinc-400 shrink-0">
                  {ship.size} · {ship.turrets} {ship.turrets === "1" ? "mount" : "mounts"}
                </span>
              </div>

              <p className="text-xs text-zinc-400 leading-relaxed">{ship.desc}</p>

              <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-zinc-800/80 text-[10px] font-mono">
                <div className="bg-zinc-950/60 px-2 py-1 rounded border border-zinc-800/60 text-center">
                  <span className="text-zinc-500 block">SHIELD</span>
                  <span className="text-cyan-400 font-semibold">{ship.shield}</span>
                </div>
                <div className="bg-zinc-950/60 px-2 py-1 rounded border border-zinc-800/60 text-center">
                  <span className="text-zinc-500 block">ARMOR</span>
                  <span className="text-amber-400 font-semibold">{ship.armor}</span>
                </div>
                <div className="bg-zinc-950/60 px-2 py-1 rounded border border-zinc-800/60 text-center">
                  <span className="text-zinc-500 block">HULL</span>
                  <span className="text-emerald-400 font-semibold">{ship.hull}</span>
                </div>
                <div className="bg-zinc-950/60 px-2 py-1 rounded border border-zinc-800/60 text-center">
                  <span className="text-zinc-500 block">SPEED</span>
                  <span className="text-zinc-200 font-semibold">{ship.speed}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function renderFleetBuilderFooter({
  activeTeam,
  blueSlotsCount,
  redSlotsCount,
  budgetLimit = 30000,
  isOverBudget = false,
  enemyPresetId,
  selectedMap,
  onSelectEnemyPreset,
  onSelectMap,
  onStartBattle,
}: {
  activeTeam: "blue" | "red";
  blueSlotsCount: number;
  redSlotsCount: number;
  budgetLimit?: number;
  isOverBudget?: boolean;
  enemyPresetId: string;
  selectedMap: BattleMapId;
  onSelectEnemyPreset: (presetId: string) => void;
  onSelectMap: (map: BattleMapId) => void;
  onStartBattle: () => void;
}) {
  const REWORK_PRESET_LABELS: Record<ReworkPresetId, string> = {
    giant_vs_giant: "Giant vs Giant (7000u)",
    giant_vs_100_mosquitoes: "Giant vs 100 Mosquitoes (7000u)",
    giant_vs_200_mosquitoes: "Giant vs 200 Mosquitoes (7000u)",
    giant_vs_20_bombers: "Giant vs 20 Torpedo Bombers (7000u)",
    giant_vs_mixed_strike: "Giant vs Mixed Strike (26 Bombers + 150 Mosquitoes)",
    alien_vs_100_mosquitoes: "Alien Giant vs 100 Mosquitoes (7000u)",
    alien_vs_200_mosquitoes: "Alien Giant vs 200 Mosquitoes (7000u)",
    alien_vs_20_bombers: "Alien Giant vs 20 Torpedo Bombers (7000u)",
    alien_vs_mixed_strike: "Alien Giant vs Mixed Strike (28 Bombers + 150 Mosquitoes)",
    corvette_vs_corvette: "6 Human Corvettes vs 6 Alien Corvettes",
    corvettes_vs_80_mosquitoes: "4 Human Corvettes vs 80 Alien Mosquitoes",
    corvettes_vs_16_bombers: "4 Human Corvettes vs 16 Alien Torpedo Bombers",
    giant_escort_vs_mixed_strike: "Giant + 3 Corvettes vs Mixed Strike (18B + 110M)",
    mosquito_vs_mosquito: "50 Mosquitoes vs 50 Mosquitoes (7000u)",
    mosquito_warp_waves: "300v300 Mosquito Warp Waves (+4x100/side, 1400 total)",
    bomber_vs_bomber: "20 Torpedo Bombers vs 20 Torpedo Bombers (7000u)",
    mixed_strike_vs_mixed_strike: "Mixed Strike vs Mixed Strike (50M + 14B)",
    fleet_vs_fleet: "Fleet vs Fleet (Human Giant + 50M + 14B vs Alien Giant + 50M + 14B)",
  };
  const selectedRework = REWORK_PRESETS.find((id) => `rework:${id}` === enemyPresetId);
  const canStart =
    Boolean(selectedRework) || (blueSlotsCount > 0 && redSlotsCount > 0 && !isOverBudget);

  return (
    <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800 shrink-0 select-text">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 items-end">
        <label className="block min-w-0 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          Rework Phase 1 Presets
          <select
            value={selectedRework ? enemyPresetId : `rework:${REWORK_PRESETS[0]}`}
            onChange={(e) => onSelectEnemyPreset(e.target.value)}
            className="mt-1 w-full min-w-0 max-w-full bg-zinc-950 border border-zinc-800 rounded-lg p-1.5 text-xs text-zinc-200 font-mono focus:border-cyan-500 focus:outline-none"
          >
            {REWORK_PRESETS.map((id) => (
              <option key={id} value={`rework:${id}`}>
                {REWORK_PRESET_LABELS[id]}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-0 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          Battle Arena
          <select
            value={selectedMap}
            onChange={(event) => onSelectMap(event.target.value as BattleMapId)}
            className="mt-1 w-full min-w-0 max-w-full bg-zinc-950 border border-zinc-800 rounded-lg p-1.5 text-xs text-zinc-200 font-mono focus:border-cyan-500 focus:outline-none"
          >
            {BATTLE_MAPS.map((map) => (
              <option key={map.id} value={map.id}>
                {map.label} — {map.description}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!canStart}
          onClick={onStartBattle}
          title={
            isOverBudget
              ? `Reduce fleet cost to ${budgetLimit.toLocaleString("en-US")} CR or less to engage`
              : undefined
          }
          className={`w-full py-3 rounded-xl font-semibold text-xs tracking-wide uppercase flex items-center justify-center gap-2 transition-all ${
            canStart
              ? activeTeam === "red"
                ? "bg-red-700 hover:bg-red-600 text-white shadow-lg shadow-red-950/40 cursor-pointer"
                : "bg-cyan-500 hover:bg-cyan-400 text-zinc-950 shadow-lg shadow-cyan-500/20 cursor-pointer"
              : "bg-zinc-800 text-zinc-600 cursor-not-allowed"
          }`}
        >
          <Swords className="w-4 h-4" />{" "}
          {isOverBudget ? "Fleet Over Budget" : "Engage Fleet Simulator"}
        </button>
      </div>
      <p className="text-[11px] text-zinc-500 italic mt-1 select-text">
        {selectedRework
          ? "Loads the selected Rework Phase 1 matchup on an empty void arena (no center asteroid)."
          : "Edit either fleet in the hangar to build your own matchup."}
      </p>
    </div>
  );
}
