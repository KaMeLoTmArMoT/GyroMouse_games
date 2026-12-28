import { Copy, RotateCcw, Swords, Trophy, Wrench } from "lucide-react";
import type { ClientCombatSimulation } from "../../engine/simulation";

interface VictoryModalProps {
  sim: ClientCombatSimulation;
  canContinueWithRemnants: boolean;
  breakdownNotification: string;
  onCopyBreakdown: (team?: number) => void;
  onContinueBattle: () => void;
  onResetBattle: () => void;
  onRefitFleet: () => void;
  onInspectGrid: () => void;
}

export function VictoryModal({
  sim,
  canContinueWithRemnants,
  breakdownNotification,
  onCopyBreakdown,
  onContinueBattle,
  onResetBattle,
  onRefitFleet,
  onInspectGrid,
}: VictoryModalProps) {
  if (sim.winner === null) return null;

  return (
    <div className="absolute inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 z-30">
      <div
        className={`max-w-md w-full rounded-2xl border p-6 shadow-2xl bg-zinc-950/95 flex flex-col items-center text-center ${
          sim.winner === -1
            ? "border-amber-500/50 shadow-purple-950/50"
            : sim.winner === 0
              ? "border-cyan-500/50 shadow-cyan-950/50"
              : "border-red-500/50 shadow-red-950/50"
        }`}
      >
        <div
          className={`p-4 rounded-2xl mb-4 border ${
            sim.winner === -1
              ? "bg-purple-500/10 border-amber-500/30 text-amber-400"
              : sim.winner === 0
                ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-400"
                : "bg-red-500/10 border-red-500/30 text-red-400"
          }`}
        >
          {sim.winner === 0 ? <Trophy className="w-10 h-10" /> : <Swords className="w-10 h-10" />}
        </div>

        <h2
          className={`text-xl font-bold tracking-wide uppercase ${
            sim.winner === -1
              ? "text-amber-400"
              : sim.winner === 0
                ? "text-cyan-400"
                : "text-red-400"
          }`}
        >
          {sim.winner === -1
            ? "Tactical Stalemate (300s Limit)"
            : sim.winner === 0
              ? "Terran Tactical Victory"
              : "Alien Swarm Victory"}
        </h2>
        <p className="text-xs text-zinc-400 mt-1 font-mono">
          Engagement resolved in {(sim.winnerDeclaredTime ?? sim.timeElapsed).toFixed(1)}s
        </p>

        {/* Summary Comparison Cards */}
        <div className="grid grid-cols-2 gap-3 w-full my-5 text-left text-xs">
          <div className="p-3 rounded-xl bg-cyan-950/20 border border-cyan-800/30">
            <div className="flex items-center justify-between gap-1 text-[10px] uppercase font-bold text-cyan-400 mb-1">
              <span>Terran Fleet</span>
              <button
                type="button"
                onClick={() => onCopyBreakdown(0)}
                title="Copy Fleet Breakdown"
                aria-label="Copy Terran fleet breakdown"
                className="p-1 rounded hover:bg-cyan-800/50 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="text-zinc-200">
              Survivors:{" "}
              <span className="font-bold text-white">
                {sim.ships.filter((s) => s.team === 0 && s.isAlive).length}
              </span>{" "}
              / {sim.ships.filter((s) => s.team === 0).length}
            </div>
            <div className="text-zinc-400 text-[11px] mt-0.5">
              Damage Dealt:{" "}
              <span className="font-mono text-zinc-200">{sim.stats[0].damageDealt}</span>
            </div>
            <div className="text-zinc-400 text-[11px]">
              Intercepts:{" "}
              <span className="font-mono text-zinc-200">{sim.stats[0].missilesIntercepted}</span>
            </div>
            <div className="text-zinc-400 text-[11px]">
              Shield Absorbed:{" "}
              <span className="font-mono text-zinc-200">{sim.stats[0].shieldDamageAbsorbed}</span>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-red-950/20 border border-red-800/30">
            <div className="flex items-center justify-between gap-1 text-[10px] uppercase font-bold text-red-400 mb-1">
              <span>Alien Swarm</span>
              <button
                type="button"
                onClick={() => onCopyBreakdown(1)}
                title="Copy Fleet Breakdown"
                aria-label="Copy Alien fleet breakdown"
                className="p-1 rounded hover:bg-red-800/50 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="text-zinc-200">
              Survivors:{" "}
              <span className="font-bold text-white">
                {sim.ships.filter((s) => s.team === 1 && s.isAlive).length}
              </span>{" "}
              / {sim.ships.filter((s) => s.team === 1).length}
            </div>
            <div className="text-zinc-400 text-[11px] mt-0.5">
              Damage Dealt:{" "}
              <span className="font-mono text-zinc-200">{sim.stats[1].damageDealt}</span>
            </div>
            <div className="text-zinc-400 text-[11px]">
              Intercepts:{" "}
              <span className="font-mono text-zinc-200">{sim.stats[1].missilesIntercepted}</span>
            </div>
            <div className="text-zinc-400 text-[11px]">
              Shield Absorbed:{" "}
              <span className="font-mono text-zinc-200">{sim.stats[1].shieldDamageAbsorbed}</span>
            </div>
          </div>
        </div>

        {breakdownNotification && (
          <p role="status" className="text-xs text-cyan-300 mb-3">
            {breakdownNotification}
          </p>
        )}

        {/* Action Buttons */}
        <button
          type="button"
          onClick={onContinueBattle}
          disabled={!canContinueWithRemnants}
          title="Continue with Remnants"
          className="w-full mb-3 py-3 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Swords className="w-4 h-4" /> Продовжити бій
        </button>
        <p className="text-[11px] text-zinc-400 mb-4">
          Continue with Remnants · Hull and armor damage preserved; shields recharged.
        </p>
        <div className="flex items-center gap-2 w-full">
          <button
            type="button"
            onClick={onResetBattle}
            className="flex-1 py-2 px-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Rematch
          </button>
          <button
            type="button"
            onClick={onRefitFleet}
            className="flex-1 py-2 px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Wrench className="w-3.5 h-3.5" /> Refit Fleet
          </button>
          <button
            type="button"
            onClick={onInspectGrid}
            className="py-2 px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-400 text-xs transition-colors cursor-pointer"
            title="Inspect Battle Grid"
          >
            Inspect
          </button>
        </div>
      </div>
    </div>
  );
}
