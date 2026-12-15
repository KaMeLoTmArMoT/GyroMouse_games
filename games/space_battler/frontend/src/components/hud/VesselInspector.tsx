import { Copy, Shield, Target } from "lucide-react";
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
import type { ShipState } from "../../types/combat";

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

const VETERANCY_BADGE_CLASS: Record<CrewVeterancy, string> = {
  recruit: "border-zinc-700 bg-zinc-900/50 text-zinc-400",
  pilot: "border-emerald-800 bg-emerald-950/50 text-cyan-300",
  veteran: "border-indigo-800 bg-indigo-950/50 text-indigo-300",
  ace: "border-amber-700 bg-amber-950/50 text-amber-300",
};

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

      {copiedNotification && (
        <div className="text-[10px] text-emerald-400 font-mono mb-2 bg-emerald-950/30 p-1 rounded border border-emerald-800 text-center">
          Telemetry copied to clipboard!
        </div>
      )}

      {selectedShip ? (
        <div className="space-y-3 text-xs select-text">
          <div>
            <div className="font-semibold text-zinc-200 select-all">{selectedShip.name}</div>
            <div className="text-[10px] text-zinc-500 font-mono flex items-center justify-between mt-0.5">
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
  return (
    <div className="pt-2 border-t border-zinc-800/80 select-text">
      <div className="text-[10px] uppercase font-semibold text-zinc-400 mb-1.5">
        Hardpoints & Live Cooldowns
      </div>
      <div className="space-y-1.5">
        {selectedShip.hullClass === "tender" && (
          <TenderConduitCard sim={sim} shipId={selectedShip.id} />
        )}
        {selectedShip.hullClass === "carrier" && (
          <CarrierHangarCard sim={sim} workerClient={workerClient} ship={selectedShip} />
        )}
        {selectedShip.turrets.map((t) => {
          const minDeg = Math.round(t.baseArc[0] * (180 / Math.PI));
          const maxDeg = Math.round(t.baseArc[1] * (180 / Math.PI));
          const curDeg = Math.round(t.currentLocalAngle * (180 / Math.PI));
          const isCoolingDown = t.cooldownTimer > 0;
          const cdProgress = isCoolingDown ? (t.cooldownTimer / t.weapon.cooldown) * 100 : 0;

          return (
            <div
              key={t.id}
              className="p-2 rounded bg-zinc-900/90 border border-zinc-800 text-[10px] font-mono select-text"
            >
              <div className="flex items-center justify-between text-zinc-200 font-medium">
                <span className="select-all">{t.weapon.name}</span>
                <span className={isCoolingDown ? "text-amber-400" : "text-emerald-400 font-bold"}>
                  {isCoolingDown ? `${t.cooldownTimer.toFixed(1)}s` : "READY"}
                </span>
              </div>
              <div className="h-1 bg-zinc-800 rounded-full overflow-hidden my-1">
                <div className="h-full bg-amber-500 transition-all" style={{ width: `${cdProgress}%` }} />
              </div>
              <div className="text-[9px] text-zinc-500 flex justify-between select-all">
                <span>
                  Arc: [{minDeg}° .. {maxDeg}°] (at {curDeg}°)
                </span>
                <span>Range: {t.weapon.range}u</span>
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
