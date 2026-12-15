import { Activity, Copy, ScrollText, Target } from "lucide-react";
import type { CrewVeterancy } from "../../engine/crewVeterancy";
import { fleetAdvantage } from "../../engine/fleetAdvantage";
import type { ClientCombatSimulation } from "../../engine/simulation";
import type { SimulationWorkerClient } from "../../engine/simulationWorkerClient";
import type { ProjectileState, ShipState } from "../../types/combat";
import { CombatLogPanel } from "./CombatLogPanel";
import { ProjectileInspector } from "./ProjectileInspector";
import { TelemetryPanel } from "./TelemetryPanel";
import { VesselInspector } from "./VesselInspector";

interface BattleSidebarProps {
  sim: ClientCombatSimulation;
  workerClient?: SimulationWorkerClient;
  sidebarTab: "vessel" | "telemetry" | "log";
  onSelectSidebarTab: (tab: "vessel" | "telemetry" | "log") => void;
  selectedShip?: ShipState;
  selectedVeterancy: CrewVeterancy;
  havenGuests: ShipState[];
  havenParent?: ShipState;
  selectedProjectileId: string | null;
  selectedProjectile?: ProjectileState;
  projectileTarget?: ShipState;
  projectileOwner?: ShipState;
  onDeselectProjectile: () => void;
  copiedNotification: boolean;
  onCopyTelemetry: () => void;
  breakdownNotification: string;
  onCopyFleetBreakdown: (team?: number) => void;
}

export function BattleSidebar({
  sim,
  workerClient,
  sidebarTab,
  onSelectSidebarTab,
  selectedShip,
  selectedVeterancy,
  havenGuests,
  havenParent,
  selectedProjectileId,
  selectedProjectile,
  projectileTarget,
  projectileOwner,
  onDeselectProjectile,
  copiedNotification,
  onCopyTelemetry,
  breakdownNotification,
  onCopyFleetBreakdown,
}: BattleSidebarProps) {
  const [terranAdvantage, alienAdvantage] = fleetAdvantage(sim.ships, sim.winner);
  const terranPercent = Math.round(terranAdvantage);
  const alienPercent = terranAdvantage + alienAdvantage === 0 ? 0 : 100 - terranPercent;

  return (
    <aside className="w-88 border-l border-zinc-800/80 bg-zinc-900/40 p-4 flex flex-col gap-3 backdrop-blur-sm select-text">
      {/* Sidebar Tabs */}
      <div className="grid grid-cols-3 gap-1 bg-zinc-950 p-1 rounded-lg border border-zinc-800 text-xs shrink-0">
        <button
          type="button"
          onClick={() => onSelectSidebarTab("vessel")}
          className={`py-1.5 px-2 rounded flex items-center justify-center gap-1 font-medium transition-colors cursor-pointer ${
            sidebarTab === "vessel"
              ? "bg-zinc-800 text-cyan-400 font-semibold shadow-sm"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <Target className="w-3.5 h-3.5" />
          <span>Vessel</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectSidebarTab("telemetry")}
          className={`py-1.5 px-2 rounded flex items-center justify-center gap-1 font-medium transition-colors cursor-pointer ${
            sidebarTab === "telemetry"
              ? "bg-zinc-800 text-cyan-400 font-semibold shadow-sm"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span>Telemetry</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectSidebarTab("log")}
          className={`py-1.5 px-2 rounded flex items-center justify-center gap-1 font-medium transition-colors cursor-pointer ${
            sidebarTab === "log"
              ? "bg-zinc-800 text-cyan-400 font-semibold shadow-sm"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <ScrollText className="w-3.5 h-3.5" />
          <span>Log ({sim.combatLog.length})</span>
        </button>
      </div>

      {/* Fleet Status Summary Header */}
      <div className="grid grid-cols-2 gap-2 text-xs shrink-0">
        <div className="p-2.5 rounded-lg bg-cyan-950/20 border border-cyan-800/40 select-text">
          <div className="flex items-center justify-between text-[10px] text-cyan-400 font-semibold uppercase">
            <span className="flex items-center gap-1">
              Terran
              <button
                type="button"
                onClick={() => onCopyFleetBreakdown(0)}
                title="Copy Terran fleet"
                aria-label="Copy Terran fleet"
                className="p-1 rounded hover:bg-cyan-800/50 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </span>
            <span className="font-mono">{sim.getRollingDPS(0)} DPS</span>
          </div>
          <div className="text-base font-bold text-zinc-100 mt-0.5 select-all">
            {sim.ships.filter((s) => s.team === 0 && s.isAlive).length}{" "}
            <span className="text-xs font-normal text-zinc-500">
              / {sim.ships.filter((s) => s.team === 0).length} active
            </span>
          </div>
        </div>

        <div className="p-2.5 rounded-lg bg-red-950/20 border border-red-800/40 select-text">
          <div className="flex items-center justify-between text-[10px] text-red-400 font-semibold uppercase">
            <span className="flex items-center gap-1">
              Alien
              <button
                type="button"
                onClick={() => onCopyFleetBreakdown(1)}
                title="Copy Alien fleet"
                aria-label="Copy Alien fleet"
                className="p-1 rounded hover:bg-red-800/50 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </span>
            <span className="font-mono">{sim.getRollingDPS(1)} DPS</span>
          </div>
          <div className="text-base font-bold text-zinc-100 mt-0.5 select-all">
            {sim.ships.filter((s) => s.team === 1 && s.isAlive).length}{" "}
            <span className="text-xs font-normal text-zinc-500">
              / {sim.ships.filter((s) => s.team === 1).length} active
            </span>
          </div>
        </div>
      </div>

      <div
        className="shrink-0"
        title="Estimated fleet power based on surviving ships and their condition"
      >
        <div className="flex justify-between text-[10px] font-mono font-semibold mb-1">
          <span className="text-cyan-400">{terranPercent}%</span>
          <span className="text-zinc-500 uppercase tracking-wider">Fleet advantage</span>
          <span className="text-red-400">{alienPercent}%</span>
        </div>
        <div
          className="flex h-1.5 rounded-full bg-zinc-800 shadow-[0_0_10px_rgba(34,211,238,0.15)] overflow-hidden"
          role="progressbar"
          aria-label="Terran fleet advantage"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={terranPercent}
          aria-valuetext={`Terran ${terranPercent}%, Alien ${alienPercent}%`}
        >
          <div
            className="h-full bg-cyan-400 transition-all duration-300"
            style={{ width: `${terranAdvantage}%` }}
          />
          <div
            className="h-full bg-red-500 transition-all duration-300"
            style={{ width: `${alienAdvantage}%` }}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => onCopyFleetBreakdown()}
          className="flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
          title="Copy combined battle state"
        >
          <Copy className="w-3.5 h-3.5" /> Copy battle state
        </button>
        {breakdownNotification && (
          <span role="status" className="text-[11px] text-cyan-300">
            {breakdownNotification}
          </span>
        )}
      </div>

      {sidebarTab === "vessel" && selectedProjectileId && (
        <ProjectileInspector
          projectile={selectedProjectile}
          target={projectileTarget}
          owner={projectileOwner}
          onClose={onDeselectProjectile}
        />
      )}
      {sidebarTab === "vessel" && !selectedProjectileId && (
        <VesselInspector
          sim={sim}
          workerClient={workerClient}
          selectedShip={selectedShip}
          selectedVeterancy={selectedVeterancy}
          havenGuests={havenGuests}
          havenParent={havenParent}
          copiedNotification={copiedNotification}
          onCopyTelemetry={onCopyTelemetry}
        />
      )}
      {sidebarTab === "telemetry" && <TelemetryPanel sim={sim} />}
      {sidebarTab === "log" && <CombatLogPanel combatLog={sim.combatLog} />}
    </aside>
  );
}
