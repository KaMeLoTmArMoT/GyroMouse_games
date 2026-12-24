import { Check, Copy, Shield, Target } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CARRIER_FABRICATION_INTERVAL, carrierFabricationProgress } from "../../engine/carrierHangar";
import type { CrewVeterancy } from "../../engine/crewVeterancy";
import {
  HARMONIC_ACTIVE_SECONDS,
  HARMONIC_CYCLE_SECONDS,
  HARMONIC_RANGE,
} from "../../engine/harmonicShieldSystem";
import { isCapitalShip } from "../../engine/shieldGeometry";
import { EW_JAM_RADIUS_SQ } from "../../engine/navigationContext";
import { SHIELD_HAVEN_SLOTS } from "../../engine/shieldHaven";
import type { ClientCombatSimulation } from "../../engine/simulation";
import type { SimulationWorkerClient } from "../../engine/simulationWorkerClient";
import type { ShipState, SubsystemKey } from "../../types/combat";

interface VesselInspectorProps {
  sim: ClientCombatSimulation;
  workerClient?: SimulationWorkerClient;
  selectedShip?: ShipState;
  selectedVeterancy: CrewVeterancy;
  havenGuests: ShipState[];
  havenParent?: ShipState;
  copiedNotification: boolean;
  onCopyTelemetry: () => void;
}

const ARMOR_SECTOR_LABELS = [
  "Nose",
  "P-Fore",
  "P-Mid",
  "P-Aft",
  "Stern",
  "S-Aft",
  "S-Mid",
  "S-Fore",
] as const;

const SUBSYSTEM_META: readonly { key: SubsystemKey; label: string }[] = [
  { key: "reactor", label: "Reactor" },
  { key: "crew", label: "Crew" },
  { key: "mainEngines", label: "Main Engines" },
  { key: "thrusters", label: "Thrusters" },
  { key: "shieldDeflectors", label: "Shield Deflectors" },
];

interface WeaponGroupSummary {
  key: string;
  name: string;
  count: number;
  readyCount: number;
  totalCooldownRemaining: number;
  totalCooldownRatio: number;
  range: number;
}

function groupTurretsByWeapon(turrets: ShipState["turrets"]): WeaponGroupSummary[] {
  const groups = new Map<string, WeaponGroupSummary>();
  for (let i = 0; i < turrets.length; i++) {
    const t = turrets[i];
    const key = `${t.weapon.weaponType}:${t.weapon.name}:${t.weapon.range}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        name: t.weapon.name,
        count: 0,
        readyCount: 0,
        totalCooldownRemaining: 0,
        totalCooldownRatio: 0,
        range: t.weapon.range,
      };
      groups.set(key, group);
    }
    group.count += 1;
    if (t.cooldownTimer > 0) {
      group.totalCooldownRemaining += t.cooldownTimer;
      group.totalCooldownRatio +=
        t.weapon.cooldown > 0 ? Math.min(1, t.cooldownTimer / t.weapon.cooldown) : 0;
    } else {
      group.readyCount += 1;
    }
  }
  return Array.from(groups.values());
}

const VETERANCY_BADGE_CLASS: Record<CrewVeterancy, string> = {
  recruit: "border-zinc-700 bg-zinc-900/50 text-zinc-400",
  pilot: "border-emerald-800 bg-emerald-950/50 text-cyan-300",
  veteran: "border-indigo-800 bg-indigo-950/50 text-indigo-300",
  ace: "border-amber-700 bg-amber-950/50 text-amber-300",
};

const RANGE_LEGEND_ITEMS = [
  { label: "PD", color: "#f59e0b" },
  { label: "Rail", color: "#38bdf8" },
  { label: "Beam", color: "#e879f9" },
  { label: "Plasma", color: "#34d399" },
  { label: "Torp", color: "#fb7185" },
  { label: "Shield", color: "#67e8f9" },
] as const;

function isShipEwJammed(ship: ShipState, ships: readonly ShipState[]): boolean {
  if (!ship.isAlive || ship.isDebris || ship.isDocked) return false;
  if (ship.team !== 0 && ship.team !== 1) return false;
  const enemyTeam = ship.team === 0 ? 1 : 0;
  for (let i = 0; i < ships.length; i++) {
    const other = ships[i];
    if (
      !other.isAlive ||
      other.isDebris ||
      other.isDocked ||
      other.team !== enemyTeam ||
      other.hullClass !== "ew_frigate"
    ) {
      continue;
    }
    const dx = ship.pos[0] - other.pos[0];
    const dy = ship.pos[1] - other.pos[1];
    if (dx * dx + dy * dy <= EW_JAM_RADIUS_SQ) return true;
  }
  return false;
}

export function VesselInspector({
  sim,
  workerClient,
  selectedShip,
  selectedVeterancy,
  havenGuests,
  havenParent,
  copiedNotification,
  onCopyTelemetry,
}: VesselInspectorProps) {
  const ewJammed = selectedShip ? isShipEwJammed(selectedShip, sim.ships) : false;
  const [copiedShipId, setCopiedShipId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const idCopied = selectedShip !== undefined && copiedShipId === selectedShip.id;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyShipId = () => {
    if (!selectedShip) return;
    void navigator.clipboard?.writeText(selectedShip.id);
    setCopiedShipId(selectedShip.id);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedShipId(null);
      copyTimerRef.current = null;
    }, 1200);
  };

  return (
    <div className="flex-1 border border-zinc-800/80 rounded-lg p-3 bg-zinc-950/50 flex flex-col overflow-y-auto select-text">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5 select-text">
          <Target className="w-3.5 h-3.5 text-cyan-400" /> Inspected Vessel
        </span>
        <div className="flex items-center gap-1.5">
          {selectedShip && (
            <button
              type="button"
              onClick={onCopyTelemetry}
              title="Copy Vessel Telemetry as JSON"
              className="p-1 rounded bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
            >
              <Copy className="w-3 h-3" />
            </button>
          )}
          {selectedShip && (
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                selectedShip.team === 0
                  ? "bg-cyan-950 text-cyan-400 border border-cyan-800"
                  : "bg-red-950 text-red-400 border border-red-800"
              }`}
            >
              {selectedShip.team === 0 ? "TERRAN" : "ALIEN"}
            </span>
          )}
        </div>
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded border border-zinc-800/70 bg-zinc-900/50 px-2 py-1 text-[9px] font-mono text-zinc-400">
        {RANGE_LEGEND_ITEMS.map((item) => (
          <span key={item.label} className="inline-flex items-center gap-1">
            <span
              className="h-1.5 w-1.5 rounded-full shrink-0"
              style={{ backgroundColor: item.color }}
            />
            {item.label}
          </span>
        ))}
      </div>

      {copiedNotification && (
        <div className="text-[10px] text-emerald-400 font-mono mb-2 bg-emerald-950/30 p-1 rounded border border-emerald-800 text-center">
          Telemetry copied to clipboard!
        </div>
      )}

      {selectedShip ? (
        <div className="space-y-3 text-xs select-text">
          <div>
            <div className="font-semibold text-zinc-200 select-all">{selectedShip.name}</div>
            <div className="mt-1 inline-flex max-w-full items-center gap-1.5 rounded border border-zinc-800 bg-zinc-900/90 px-1.5 py-0.5 text-[10px] font-mono">
              <span className="truncate text-zinc-400 select-all" title={selectedShip.id}>
                #{selectedShip.id}
              </span>
              <button
                type="button"
                onClick={handleCopyShipId}
                title="Copy Ship ID"
                className={`inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide transition-colors cursor-pointer ${
                  idCopied
                    ? "bg-emerald-950/70 text-emerald-400"
                    : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                }`}
              >
                {idCopied ? (
                  <>
                    <Check className="w-2.5 h-2.5" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-2.5 h-2.5" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <div className="text-[10px] text-zinc-500 font-mono flex items-center justify-between mt-1">
              <span>
                Class:{" "}
                <span className="uppercase text-zinc-300 select-all">{selectedShip.hullClass}</span>
              </span>
              <span className="select-all">
                Heading: {(selectedShip.heading * (180 / Math.PI)).toFixed(0)}°
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              <span
                className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-mono font-semibold ${VETERANCY_BADGE_CLASS[selectedVeterancy]}`}
              >
                {selectedVeterancy.toUpperCase()}
              </span>
              {ewJammed && (
                <span className="inline-flex items-center rounded-full border border-amber-700/80 bg-amber-950/60 px-2 py-0.5 text-[10px] font-mono font-semibold text-amber-300">
                  EW JAMMED
                </span>
              )}
            </div>
            {ewJammed && (
              <div className="mt-1.5 rounded border border-amber-800/60 bg-amber-950/30 px-2 py-1 text-[10px] font-mono text-amber-300/90">
                {selectedShip.hullClass === "strike_craft"
                  ? "-45% Radar · -20% Turn/Track · ±0.08 rad"
                  : "-45% Radar · -30% Missile Turn · No Datalink"}
              </div>
            )}
          </div>

          <DefenseBars ship={selectedShip} />
          {selectedShip.armorSectorCount === 8 &&
            selectedShip.armorSectors &&
            selectedShip.armorSectorsMax && <ArmorSectorsSection ship={selectedShip} />}
          {selectedShip.subsystems && <SubsystemsSection ship={selectedShip} />}
          <HavenSection
            selectedShip={selectedShip}
            havenGuests={havenGuests}
            havenParent={havenParent}
          />
          <HardpointsSection sim={sim} workerClient={workerClient} selectedShip={selectedShip} />
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center text-center p-4">
          <span className="text-xs text-zinc-500">
            Click any vessel on the battlefield to inspect hardpoints and sectors
          </span>
        </div>
      )}
    </div>
  );
}

function DefenseBars({ ship }: { ship: ShipState }) {
  const bars = [
    { label: "Shields", cur: ship.shieldCurrent, max: ship.shieldMax, color: "bg-cyan-400" },
    { label: "Armor", cur: ship.armorCurrent, max: ship.armorMax, color: "bg-amber-400" },
    { label: "Hull", cur: ship.hullCurrent, max: ship.hullMax, color: "bg-emerald-400" },
  ];
  return (
    <div className="space-y-1.5 text-[10px] font-mono select-text">
      {bars.map((b) => (
        <div key={b.label}>
          <div className="flex justify-between text-zinc-400 mb-0.5">
            <span>{b.label}</span>
            <span className="select-all">
              {Math.round(b.cur)} / {b.max}
            </span>
          </div>
          <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
            <div
              className={`h-full ${b.color} transition-all`}
              style={{ width: `${Math.max(0, (b.cur / b.max) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function ArmorSectorsSection({ ship }: { ship: ShipState }) {
  const sectors = ship.armorSectors;
  const maxSectors = ship.armorSectorsMax;
  if (!sectors || !maxSectors) return null;

  return (
    <div className="pt-2 border-t border-zinc-800/80 select-text">
      <div className="text-[10px] uppercase font-semibold text-zinc-400 mb-1.5">
        Armor Sectors (8)
      </div>
      <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
        {ARMOR_SECTOR_LABELS.map((label, i) => {
          const maxVal = maxSectors[i] ?? 0;
          const curVal = sectors[i] ?? 0;
          const pct = maxVal > 0 ? Math.max(0, Math.min(100, (curVal / maxVal) * 100)) : 0;
          const rounded = Math.round(pct);
          const breached = curVal <= 0 || rounded === 0;
          const tone = breached
            ? {
                card: "border-red-800/80 bg-red-950/50",
                text: "text-red-400 font-bold",
                bar: "bg-red-500",
              }
            : pct < 35
              ? {
                  card: "border-orange-900/70 bg-orange-950/30",
                  text: "text-orange-400",
                  bar: "bg-orange-500",
                }
              : pct < 70
                ? {
                    card: "border-zinc-800 bg-zinc-900/80",
                    text: "text-amber-400",
                    bar: "bg-amber-400",
                  }
                : {
                    card: "border-zinc-800 bg-zinc-900/80",
                    text: "text-emerald-400",
                    bar: "bg-emerald-400",
                  };

          return (
            <div key={label} className={`px-1.5 py-1 rounded border ${tone.card}`}>
              <div className="flex items-center justify-between gap-1 leading-tight">
                <span className="text-zinc-300 truncate">
                  <span className="text-zinc-500 mr-0.5">S{i}</span>
                  {label}
                </span>
                <span className={tone.text}>{rounded}%</span>
              </div>
              <div className="h-1 bg-zinc-800 rounded-full overflow-hidden mt-1">
                <div className={`h-full ${tone.bar} transition-all`} style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SubsystemsSection({ ship }: { ship: ShipState }) {
  const subsystems = ship.subsystems;
  if (!subsystems) return null;

  return (
    <div className="pt-2 border-t border-zinc-800/80 select-text">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[10px] uppercase font-semibold text-zinc-400">Subsystems</span>
        {ship.reactorDetonated && (
          <span className="text-[9px] font-mono font-semibold text-red-400 uppercase">
            Reactor Detonated
          </span>
        )}
      </div>
      <div className="space-y-1.5 text-[10px] font-mono">
        {SUBSYSTEM_META.map(({ key, label }) => {
          const sub = subsystems[key];
          if (!sub) return null;
          const pct = Math.max(0, Math.min(100, sub.health * 100));
          const capPct = Math.max(0, Math.min(100, sub.repairCap * 100));
          const hasCapLoss = capPct < 99.5;
          const barColor = pct <= 30 ? "bg-red-500" : pct <= 60 ? "bg-amber-400" : "bg-emerald-400";
          const textColor =
            pct <= 30 ? "text-red-400" : pct <= 60 ? "text-amber-400" : "text-zinc-300";

          return (
            <div key={key}>
              <div className="flex justify-between items-center mb-0.5 leading-tight">
                <span className="text-zinc-400">{label}</span>
                <span className={textColor}>
                  {Math.round(pct)}%
                  {hasCapLoss && (
                    <span className="text-zinc-500 ml-1">(cap {Math.round(capPct)}%)</span>
                  )}
                </span>
              </div>
              <div className="relative h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                {hasCapLoss && (
                  <div
                    className="absolute inset-y-0 right-0 bg-zinc-950/75"
                    style={{ width: `${100 - capPct}%` }}
                  />
                )}
                <div
                  className={`h-full ${barColor} transition-all`}
                  style={{ width: `${pct}%` }}
                />
                {hasCapLoss && (
                  <div
                    className="absolute inset-y-0 w-px bg-zinc-200/80"
                    style={{ left: `${capPct}%` }}
                    title={`Repair cap: ${Math.round(capPct)}%`}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function HavenSection({
  selectedShip,
  havenGuests,
  havenParent,
}: {
  selectedShip: ShipState;
  havenGuests: ShipState[];
  havenParent?: ShipState;
}) {
  if (isCapitalShip(selectedShip)) {
    return (
      <div className="rounded-lg border border-cyan-900/70 bg-cyan-950/20 p-2.5 text-[10px] font-mono space-y-1.5">
        <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-cyan-400">
          <Shield className="w-3.5 h-3.5" /> Shield Haven Umbrella
        </div>
        <div className="text-zinc-300">
          1.68x Envelope{" "}
          {selectedShip.isAlive && selectedShip.shieldCurrent > 0 ? "Active" : "Inactive"}
        </div>
        <div className="text-zinc-300">
          Docked Guests: {havenGuests.length} / {Object.keys(SHIELD_HAVEN_SLOTS).length}
        </div>
        {havenGuests.map((guest) => (
          <div key={guest.id} className="flex justify-between gap-2 text-zinc-400">
            <span>
              {guest.name} ({guest.hullClass})
            </span>
            <span className="text-cyan-300 text-right">
              {Math.round((guest.shieldCurrent / Math.max(1, guest.shieldMax)) * 100)}% ·{" "}
              {guest.shieldCurrent >= guest.shieldMax
                ? "Full"
                : guest.shieldDelayTimer > 0
                  ? `Delay ${guest.shieldDelayTimer.toFixed(1)}s`
                  : guest.shieldRegen > 0
                    ? "Recharging"
                    : "Not recharging"}
            </span>
          </div>
        ))}
      </div>
    );
  }

  if (selectedShip.havenState && selectedShip.havenState !== "none") {
    return (
      <div className="rounded-lg border border-cyan-900/70 bg-cyan-950/20 p-2.5 text-[10px] font-mono space-y-1.5">
        <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-cyan-400">
          <Shield className="w-3.5 h-3.5" /> Haven Status
        </div>
        <div className="text-zinc-300">
          {selectedShip.havenState === "tethered"
            ? `Tethered (Slot: ${selectedShip.havenSlotId ?? "Unknown"})`
            : selectedShip.havenState.charAt(0).toUpperCase() + selectedShip.havenState.slice(1)}
        </div>
        {selectedShip.havenParentId && (
          <div className="text-zinc-400">
            Parent: {havenParent ? `${havenParent.name} (${havenParent.id})` : selectedShip.havenParentId}
          </div>
        )}
        <div className="text-cyan-300">
          Shield Recovery:{" "}
          {Math.round((selectedShip.shieldCurrent / Math.max(1, selectedShip.shieldMax)) * 100)}% /
          75%
        </div>
      </div>
    );
  }

  return null;
}

function HardpointsSection({
  sim,
  workerClient,
  selectedShip,
}: {
  sim: ClientCombatSimulation;
  workerClient?: SimulationWorkerClient;
  selectedShip: ShipState;
}) {
  const weaponGroups = groupTurretsByWeapon(selectedShip.turrets);

  return (
    <div className="pt-2 border-t border-zinc-800/80 select-text">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[10px] uppercase font-semibold text-zinc-400">
          Hardpoints & Live Cooldowns
        </span>
        {selectedShip.turrets.length > 0 && (
          <span className="text-[9px] font-mono text-zinc-500">
            {selectedShip.turrets.length} mounts
          </span>
        )}
      </div>
      <div className="space-y-1.5">
        {selectedShip.hullClass === "tender" && (
          <TenderConduitCard sim={sim} shipId={selectedShip.id} />
        )}
        {selectedShip.hullClass === "carrier" && (
          <CarrierHangarCard sim={sim} workerClient={workerClient} ship={selectedShip} />
        )}
        {weaponGroups.map((group) => {
          const allReady = group.readyCount === group.count;
          const avgCdRemaining = group.totalCooldownRemaining / group.count;
          const avgCdProgress = (group.totalCooldownRatio / group.count) * 100;

          return (
            <div
              key={group.key}
              className="p-2 rounded bg-zinc-900/90 border border-zinc-800 text-[10px] font-mono select-text"
            >
              <div className="flex items-center justify-between gap-2 text-zinc-200 font-medium">
                <span className="select-all truncate">
                  {group.name} <span className="text-zinc-500">×{group.count}</span>
                </span>
                <span className={allReady ? "text-emerald-400 font-bold" : "text-amber-400"}>
                  {group.readyCount}/{group.count} RDY
                </span>
              </div>
              <div className="h-1 bg-zinc-800 rounded-full overflow-hidden my-1">
                <div
                  className={`h-full transition-all ${allReady ? "bg-emerald-500/70" : "bg-amber-500"}`}
                  style={{ width: `${allReady ? 100 : avgCdProgress}%` }}
                />
              </div>
              <div className="text-[9px] text-zinc-500 flex justify-between select-all">
                <span>{allReady ? "All ready" : `Avg CD: ${avgCdRemaining.toFixed(1)}s`}</span>
                <span>Range: {group.range}u</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TenderConduitCard({ sim, shipId }: { sim: ClientCombatSimulation; shipId: string }) {
  const state = sim.harmonicShields.getTenderState(shipId, sim.timeElapsed);
  const recipient = sim.ships.find((ship) => ship.id === state?.recipientId);
  const cooling = !state?.active && (state?.cooldownRemaining ?? 0) > 0;
  const progress = state?.active
    ? (state.timeRemaining / HARMONIC_ACTIVE_SECONDS) * 100
    : cooling
      ? Math.min(
          100,
          ((state?.cooldownRemaining ?? 0) / (HARMONIC_CYCLE_SECONDS - HARMONIC_ACTIVE_SECONDS)) * 100,
        )
      : 0;
  return (
    <div className="p-2 rounded bg-zinc-900/90 border border-zinc-800 text-[10px] font-mono select-text">
      <div className="text-zinc-200 font-medium">Harmonic Shield Conduit</div>
      <div
        className={
          state?.active ? "text-cyan-400" : cooling ? "text-amber-400" : "text-emerald-400"
        }
      >
        {state?.active
          ? `TRANSFERRING (${state.timeRemaining.toFixed(1)}s remaining)`
          : cooling
            ? `RECHARGING (${state?.cooldownRemaining.toFixed(1)}s)`
            : "STANDBY / READY"}
      </div>
      {state?.active && (
        <div className="text-cyan-300">
          Recipient: {recipient ? `${recipient.name} (${recipient.id})` : state.recipientId}
        </div>
      )}
      <div className="h-1 bg-zinc-800 rounded-full overflow-hidden my-1">
        <div
          className={`h-full transition-all ${state?.active ? "bg-cyan-400" : "bg-amber-500"}`}
          style={{ width: `${progress}%` }}
        />
      </div>
      <div className="text-[9px] text-zinc-500 flex justify-between select-all">
        <span>Arc: 360° Omnidirectional</span>
        <span>Range: {HARMONIC_RANGE}u</span>
      </div>
    </div>
  );
}

function CarrierHangarCard({
  sim,
  workerClient,
  ship,
}: {
  sim: ClientCombatSimulation;
  workerClient?: SimulationWorkerClient;
  ship: ShipState;
}) {
  const fabrication =
    workerClient?.latestSnapshot?.presentation?.carrierFabrication[ship.id] ??
    carrierFabricationProgress(ship, sim.timeElapsed);
  const craft = sim.ships.filter(
    (s) =>
      s.isAlive &&
      !s.isDebris &&
      s.team === ship.team &&
      s.flagshipId === ship.id &&
      s.hullClass === "strike_craft",
  );
  const active = craft.filter((s) => !s.isDocked).length;
  const ready = craft.filter((s) => s.isDocked && s.hangarTurnaroundUntil === undefined).length;
  const full = fabrication.currentWings >= fabrication.maxWings;

  return (
    <div className="p-2 rounded bg-zinc-900/90 border border-zinc-800 text-[10px] font-mono select-text">
      <div className="text-zinc-200 font-medium">Strike Wing Fabrication (+2 Viper)</div>
      <div className={full ? "text-emerald-400" : "text-amber-400"}>
        {full
          ? `HANGAR AT MAX CAPACITY (${fabrication.currentWings}/${fabrication.maxWings})`
          : `FABRICATING (${fabrication.timerRemaining.toFixed(1)}s)`}
      </div>
      <div className="h-1 bg-zinc-800 rounded-full overflow-hidden my-1">
        <div
          className={`h-full transition-all ${full ? "bg-emerald-400" : "bg-cyan-400"}`}
          style={{
            width: `${full ? 100 : Math.max(0, Math.min(100, (1 - fabrication.timerRemaining / CARRIER_FABRICATION_INTERVAL) * 100))}%`,
          }}
        />
      </div>
      <div className="text-zinc-500">
        {active} active / {ready} ready in hangar
      </div>
    </div>
  );
}
