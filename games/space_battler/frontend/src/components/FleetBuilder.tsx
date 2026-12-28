// Tactical Fleet Builder Modal & Panel Component with full-height scroll, text selection, and clear roster

import { Copy, Shield, Trash2 } from "lucide-react";
import { useState } from "react";
import type { BattleMapId } from "../engine/battleMaps";
import type { CrewVeterancy } from "../engine/crewVeterancy";
import { type FleetSlot, fleetSlotCost } from "../engine/fleetBuilder";
import type { HullClass } from "../types/combat";
import { DoctrineDialog } from "./DoctrineDialog";
import { GroupPreview, useDelayedPreview } from "./FleetPreviews";
import {
  BUDGET_PRESETS,
  calculateMaxAffordable,
  clampBudgetLimit,
  clampTargetCount,
  computeFleetCounts,
  GROUP_THEMES,
  HULL_CATALOG,
  HULL_SPECS,
  MAX_FLEET_BUDGET,
  MIN_FLEET_BUDGET,
  updateSlotsForStackCount,
} from "./fleet/fleetBuilderHelpers";
import {
  renderCarrierConfig,
  renderFleetBuilderFooter,
  renderHullCatalogCard,
  renderRosterStackRow,
} from "./fleet/fleetPanelSections";
import { RosterCountInput, type RosterCountInputProps } from "./fleet/RosterCountInput";
import { ShipSilhouette } from "./fleet/ShipSilhouette";
import { ShipInspectorModal } from "./ShipInspectorModal";

export type { CrewVeterancy } from "../engine/crewVeterancy";
export {
  calculateMaxAffordable,
  clampBudgetLimit,
  clampTargetCount,
  GROUP_THEMES,
  HULL_SPECS,
  RosterCountInput,
  type RosterCountInputProps,
  ShipSilhouette,
  updateSlotsForStackCount,
};

interface FleetBuilderProps {
  activeTeam?: "blue" | "red";
  setActiveTeam?: (team: "blue" | "red") => void;
  blueSlots: FleetSlot[];
  redSlots: FleetSlot[];
  onUpdateBlueSlots: (newSlots: FleetSlot[]) => void;
  onUpdateRedSlots: (newSlots: FleetSlot[]) => void;
  crewVeterancy: Record<"blue" | "red", CrewVeterancy>;
  onUpdateCrewVeterancy: (team: "blue" | "red", tier: CrewVeterancy) => void;
  budgetLimit: number;
  onUpdateBudgetLimit?: (limit: number) => void;
  enemyPresetId: string;
  onSelectEnemyPreset: (presetId: string) => void;
  selectedMap: BattleMapId;
  onSelectMap: (map: BattleMapId) => void;
  onStartBattle: () => void;
}

export function FleetBuilder(props: FleetBuilderProps) {
  const [fallbackTeam, setFallbackTeam] = useState<"blue" | "red">("blue");
  const activeTeam = props.activeTeam ?? fallbackTeam;
  const setActiveTeam = props.setActiveTeam ?? setFallbackTeam;
  const blueCost = props.blueSlots.reduce((total, slot) => total + fleetSlotCost(slot), 0);
  const redCost = props.redSlots.reduce((total, slot) => total + fleetSlotCost(slot), 0);
  const isOverBudget = blueCost > props.budgetLimit || redCost > props.budgetLimit;
  return (
    <div className="flex-1 min-w-0 max-w-full box-border flex flex-col gap-2 p-3 overflow-hidden bg-zinc-950 text-zinc-100 select-text">
      <div className="flex-1 min-w-0 min-h-0 flex gap-2 overflow-hidden">
        <FleetBuilderPanel
          {...props}
          team={activeTeam}
          activeTeam={activeTeam}
          setActiveTeam={setActiveTeam}
        />
        <FleetBuilderPanel
          {...props}
          team={activeTeam === "blue" ? "red" : "blue"}
          activeTeam={activeTeam}
          setActiveTeam={setActiveTeam}
        />
      </div>
      {renderFleetBuilderFooter({
        activeTeam,
        blueSlotsCount: props.blueSlots.length,
        redSlotsCount: props.redSlots.length,
        budgetLimit: props.budgetLimit,
        isOverBudget,
        enemyPresetId: props.enemyPresetId,
        selectedMap: props.selectedMap,
        onSelectEnemyPreset: props.onSelectEnemyPreset,
        onSelectMap: props.onSelectMap,
        onStartBattle: props.onStartBattle,
      })}
    </div>
  );
}

export function FleetBuilderPanel({
  blueSlots,
  redSlots,
  onUpdateBlueSlots,
  onUpdateRedSlots,
  crewVeterancy,
  onUpdateCrewVeterancy,
  budgetLimit,
  onUpdateBudgetLimit,
  team,
  activeTeam,
  setActiveTeam,
}: FleetBuilderProps & {
  team: "blue" | "red";
  activeTeam: "blue" | "red";
  setActiveTeam: (team: "blue" | "red") => void;
}) {
  const isActive = team === activeTeam;
  const redTeam = team === "red";
  const previewTeam = redTeam ? 1 : 0;
  const [selectedGroup, setSelectedGroup] = useState<number>(1);
  const [doctrineHull, setDoctrineHull] = useState<HullClass | null>(null);
  const [inspectorHull, setInspectorHull] = useState<HullClass | null>(null);
  const shipPreview = useDelayedPreview<HullClass>(250);
  const groupPreview = useDelayedPreview<number>(200);
  const slots = team === "blue" ? blueSlots : redSlots;
  const onUpdateSlots = team === "blue" ? onUpdateBlueSlots : onUpdateRedSlots;
  const [selectedCarrierId, setSelectedCarrierId] = useState<string | null>(null);
  const carriers = slots.filter((slot) => slot.hullClass === "carrier");
  const selectedCarrier = carriers.find((slot) => slot.id === selectedCarrierId) ?? carriers[0];
  const { groupCounts, hullCounts, sortedStacks, currentCost } = computeFleetCounts(
    slots,
    selectedGroup,
  );
  const remainingBudget = budgetLimit - currentCost;

  const inspectShip = (hull: HullClass) => {
    shipPreview.hide();
    setInspectorHull(hull);
  };

  const inspectCard = (event: React.MouseEvent, hull: HullClass) => {
    if ((event.target as HTMLElement).closest("button, input, select, a")) return;
    inspectShip(hull);
  };

  const addShip = (hullClass: HullClass, targetGroup = selectedGroup) => {
    if (currentCost + HULL_SPECS[hullClass].cost > budgetLimit) return;
    onUpdateSlots([
      ...slots,
      {
        id: `${hullClass}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        hullClass,
        groupId: targetGroup,
      },
    ]);
  };

  const setStackCount = (groupId: number, hullClass: HullClass, targetCount: number) => {
    const unitCost = HULL_SPECS[hullClass].cost;
    const currentCount = slots.filter(
      (s) => s.groupId === groupId && s.hullClass === hullClass,
    ).length;
    const maxAffordable = calculateMaxAffordable(currentCount, remainingBudget, unitCost);
    const clampedTarget = clampTargetCount(targetCount, maxAffordable);
    onUpdateSlots(updateSlotsForStackCount(slots, groupId, hullClass, clampedTarget));
  };

  const decrementStack = (groupId: number, hullClass: HullClass) => {
    for (let i = slots.length - 1; i >= 0; i--) {
      if (slots[i].groupId === groupId && slots[i].hullClass === hullClass) {
        onUpdateSlots([...slots.slice(0, i), ...slots.slice(i + 1)]);
        return;
      }
    }
  };

  const removeStack = (groupId: number, hullClass: HullClass) => {
    onUpdateSlots(slots.filter((s) => !(s.groupId === groupId && s.hullClass === hullClass)));
  };

  const updateCarrier = (slot: FleetSlot, changes: Partial<FleetSlot>) => {
    const updated = { ...slot, ...changes };
    if (currentCost - fleetSlotCost(slot) + fleetSlotCost(updated) > budgetLimit) return;
    onUpdateSlots(slots.map((entry) => (entry.id === slot.id ? updated : entry)));
  };

  return (
    <div
      className={
        isActive
          ? "flex-1 min-w-0 flex flex-col md:flex-row gap-2 overflow-hidden"
          : "hidden min-[1536px]:flex w-80 max-w-full min-w-0 shrink overflow-hidden"
      }
    >
      {/* Left: Ship Catalog & Group Selection */}
      <div className={isActive ? "flex-1 min-w-0 flex flex-col gap-2 overflow-y-auto pr-1" : "hidden"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold tracking-wide flex items-center gap-2 select-text">
            <Shield className={`w-5 h-5 ${redTeam ? "text-red-400" : "text-cyan-400"}`} /> Fleet
            Assembly Hangar
          </h2>
          {onUpdateBudgetLimit && (
            <div className="flex flex-wrap items-center gap-1" aria-label="Fleet budget limit">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mr-1">
                Budget
              </span>
              {BUDGET_PRESETS.map((preset) => {
                const selected = budgetLimit === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onUpdateBudgetLimit(preset)}
                    aria-pressed={selected}
                    className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                      selected
                        ? redTeam
                          ? "bg-red-950/60 border-red-500 text-red-300"
                          : "bg-cyan-950/60 border-cyan-500 text-cyan-300"
                        : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700"
                    }`}
                  >
                    {preset / 1000}k
                  </button>
                );
              })}
              <input
                key={budgetLimit}
                type="number"
                min={MIN_FLEET_BUDGET}
                max={MAX_FLEET_BUDGET}
                step={1000}
                defaultValue={budgetLimit}
                onBlur={(event) => {
                  const parsed = Number(event.target.value);
                  const clamped = clampBudgetLimit(
                    Number.isNaN(parsed) || event.target.value.trim() === "" ? budgetLimit : parsed,
                  );
                  event.currentTarget.value = String(clamped);
                  if (clamped !== budgetLimit) onUpdateBudgetLimit(clamped);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.currentTarget.blur();
                  } else if (event.key === "Escape") {
                    event.currentTarget.value = String(budgetLimit);
                    event.currentTarget.blur();
                  }
                }}
                aria-label="Custom fleet budget in CR"
                title="Fleet budget limit (1,000 – 100,000 CR)"
                className={`w-20 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] font-mono text-zinc-200 text-right focus:outline-none ${redTeam ? "focus:border-red-500" : "focus:border-cyan-500"}`}
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" aria-label="Fleet to edit">
          <button
            type="button"
            onClick={() => setActiveTeam("blue")}
            aria-pressed={activeTeam === "blue"}
            className={`px-3 py-2.5 rounded-lg border text-xs font-semibold text-left transition-colors cursor-pointer ${
              activeTeam === "blue"
                ? "bg-cyan-950/50 border-cyan-500 text-cyan-300"
                : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-cyan-800"
            }`}
          >
            🔵 Terran Task Force (Blue)
          </button>
          <button
            type="button"
            onClick={() => setActiveTeam("red")}
            aria-pressed={activeTeam === "red"}
            className={`px-3 py-2.5 rounded-lg border text-xs font-semibold text-left transition-colors cursor-pointer ${
              activeTeam === "red"
                ? "bg-zinc-900/90 border-red-900/40 text-rose-300"
                : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-red-800"
            }`}
          >
            🔴 Opposing Force (Red)
          </button>
        </div>

        {/* Group Selector with Counts */}
        <div className="relative p-2.5 rounded-lg bg-zinc-900 border border-zinc-800 space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex justify-between select-text">
            <span>Operational Group Assignment</span>
            <span className={`font-mono ${redTeam ? "text-red-400" : "text-cyan-400"}`}>
              Target: Group {selectedGroup} ({groupCounts[selectedGroup] || 0} vessels)
            </span>
            {groupPreview.active !== null && (
              <GroupPreview group={groupPreview.active} team={previewTeam} />
            )}
          </div>
          <div className="flex flex-nowrap gap-1 overflow-x-auto pb-1">
            {[1, 2, 3, 4, 5].map((g) => {
              const count = groupCounts[g] || 0;
              const isSelected = selectedGroup === g;
              const theme = GROUP_THEMES[g] || GROUP_THEMES[1];
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => setSelectedGroup(g)}
                  onMouseEnter={() => groupPreview.show(g)}
                  onMouseLeave={groupPreview.hide}
                  onFocus={() => groupPreview.show(g)}
                  onBlur={groupPreview.hide}
                  className={`px-2 py-1 rounded-lg text-[11px] font-mono whitespace-nowrap transition-all cursor-pointer flex items-center gap-1 border ${
                    isSelected
                      ? `${theme.activeBg} ${theme.activeText} font-bold ${theme.glow} shadow-md border-transparent`
                      : count > 0
                        ? `${theme.bg} ${theme.border} ${theme.text} hover:bg-zinc-800`
                        : "bg-zinc-900 border-zinc-800 text-zinc-500 hover:text-zinc-300 hover:border-zinc-700"
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isSelected ? "bg-zinc-950" : count > 0 ? theme.activeBg : "bg-zinc-700"
                      }`}
                    />
                    GRP {g}
                  </span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[11px] font-bold ${
                      isSelected
                        ? "bg-zinc-950/30 text-zinc-950"
                        : count > 0
                          ? `${theme.badgeBg} ${theme.badgeText}`
                          : "bg-zinc-800 text-zinc-600"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Ship Catalog */}
        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 auto-rows-fr gap-2">
          {HULL_CATALOG.map((hull) =>
            renderHullCatalogCard({
              hull,
              redTeam,
              previewTeam,
              selectedGroup,
              remainingBudget,
              counts: hullCounts[hull],
              isInspecting: shipPreview.active === hull,
              onInspectCard: inspectCard,
              onInspectShip: inspectShip,
              onShowPreview: shipPreview.show,
              onHidePreview: shipPreview.hide,
              onOpenDoctrine: setDoctrineHull,
              onAddShip: (h) => addShip(h),
            }),
          )}
        </div>
      </div>

      {/* Right: Full-Height Roster & Enemy Preset Selector */}
      <div className="w-full md:w-96 min-[1536px]:w-80 max-w-full min-w-0 shrink flex flex-col gap-2 min-h-0 md:h-full">
        {/* Budget Bar */}
        <div className="p-4 rounded-xl bg-zinc-900 border border-zinc-800 select-text">
          <div className="space-y-1">
            <div className="flex justify-between items-center text-xs font-mono">
              <span className="text-zinc-400">
                {redTeam ? "Red" : "Blue"} Budget
                {currentCost > budgetLimit && (
                  <span className="ml-1.5 text-[10px] uppercase text-red-400 font-bold">(Over)</span>
                )}
              </span>
              <span
                className={`font-bold ${currentCost > budgetLimit || redTeam ? "text-red-400" : "text-cyan-400"}`}
              >
                {currentCost.toLocaleString("en-US")} / {budgetLimit.toLocaleString("en-US")} CR
              </span>
            </div>
            <div className="h-2 bg-zinc-800 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all ${currentCost > budgetLimit ? "bg-red-500" : redTeam ? "bg-red-700" : "bg-cyan-400"}`}
                style={{ width: `${Math.min(100, (currentCost / budgetLimit) * 100)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Selected Fleet Roster */}
        <div
          className={`flex-1 border rounded-xl bg-zinc-900/40 p-4 flex flex-col min-h-0 select-text ${redTeam ? "border-red-900/40" : "border-zinc-800"}`}
        >
          <div
            className={`pb-3 border-b shrink-0 space-y-2 ${redTeam ? "border-red-900/40" : "border-zinc-800"}`}
          >
            <div className="flex items-center justify-between gap-1">
              <span
                className={`text-xs font-semibold uppercase tracking-wider select-all block ${redTeam ? "text-red-400" : "text-zinc-400"}`}
              >
                {team === "blue" ? "Blue" : "Red"} Active Roster
              </span>
              {slots.length > 0 && (
                <div className="flex min-w-0 gap-1 overflow-x-auto shrink">
                  {[1, 2, 3, 4, 5]
                    .filter((g) => groupCounts[g] && groupCounts[g] > 0)
                    .map((g) => {
                      const theme = GROUP_THEMES[g];
                      return (
                        <span
                          key={g}
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${theme.bg} ${theme.border} ${theme.text} font-bold`}
                        >
                          G{g}: {groupCounts[g]}
                        </span>
                      );
                    })}
                </div>
              )}
            </div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              {redTeam ? "Red" : "Blue"} Crew Veterancy
              <select
                value={crewVeterancy[team]}
                onChange={(event) =>
                  onUpdateCrewVeterancy(team, event.target.value as CrewVeterancy)
                }
                className={`mt-1 w-full rounded-lg border bg-zinc-950 p-1.5 text-xs font-mono text-zinc-200 focus:outline-none ${redTeam ? "border-red-900/40 focus:border-red-500" : "border-zinc-800 focus:border-cyan-500"}`}
              >
                <option value="recruit">Recruit</option>
                <option value="pilot">Pilot</option>
                <option value="veteran">Veteran</option>
                <option value="ace">Ace</option>
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onUpdateSlots([])}
                disabled={slots.length === 0}
                title="Remove all vessels from the active roster"
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 border bg-red-950/30 border-red-800/50 text-red-400 hover:bg-red-900/40 hover:border-red-700 transition-colors cursor-pointer disabled:bg-zinc-900 disabled:border-zinc-800 disabled:text-zinc-600 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3 h-3" /> Clear All
              </button>
              <button
                type="button"
                onClick={() => onUpdateRedSlots(blueSlots.map((slot) => ({ ...slot })))}
                disabled={blueSlots.length === 0}
                title="Copy the Blue fleet to Red"
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 border bg-zinc-900 border-zinc-700 text-zinc-300 transition-colors cursor-pointer disabled:border-zinc-800 disabled:text-zinc-600 disabled:cursor-not-allowed ${redTeam ? "hover:border-red-700 hover:text-red-300" : "hover:border-cyan-700 hover:text-cyan-300"}`}
              >
                <Copy className="w-3 h-3" /> Mirror Fleet
              </button>
            </div>
          </div>

          <div key={team} className="flex-1 overflow-y-auto space-y-2 py-3 pr-1">
            {slots.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center p-6 text-xs text-zinc-600 select-text">
                Fleet is currently empty. Enlist vessels from the hangar.
              </div>
            ) : (
              sortedStacks.map((stack, idx) =>
                renderRosterStackRow({
                  stack,
                  isFirstOfGroup: idx === 0 || sortedStacks[idx - 1].groupId !== stack.groupId,
                  groupVesselCount: groupCounts[stack.groupId],
                  totalStackCost: slots
                    .filter(
                      (slot) =>
                        slot.groupId === stack.groupId && slot.hullClass === stack.hullClass,
                    )
                    .reduce((total, slot) => total + fleetSlotCost(slot), 0),
                  remainingBudget,
                  redTeam,
                  previewTeam,
                  onInspectCard: inspectCard,
                  onInspectShip: inspectShip,
                  onSetStackCount: setStackCount,
                  onAddShip: addShip,
                  onDecrementStack: decrementStack,
                  onRemoveStack: removeStack,
                }),
              )
            )}
          </div>
          {selectedCarrier &&
            renderCarrierConfig({
              slot: selectedCarrier,
              carriers,
              slots,
              team,
              currentCost,
              budgetLimit,
              onSelectCarrierId: setSelectedCarrierId,
              onUpdateSlots,
              onUpdateCarrier: updateCarrier,
            })}
        </div>
      </div>
      {doctrineHull && (
        <DoctrineDialog
          hull={doctrineHull}
          redTeam={redTeam}
          onClose={() => setDoctrineHull(null)}
        />
      )}
      {inspectorHull && (
        <ShipInspectorModal
          hull={inspectorHull}
          team={previewTeam}
          onClose={() => setInspectorHull(null)}
        />
      )}
    </div>
  );
}
