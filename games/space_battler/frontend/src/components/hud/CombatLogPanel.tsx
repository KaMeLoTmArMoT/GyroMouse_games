import { ScrollText } from "lucide-react";
import type { ClientCombatSimulation } from "../../engine/simulation";

export function CombatLogPanel({ combatLog }: { combatLog: ClientCombatSimulation["combatLog"] }) {
  return (
    <div className="flex-1 border border-zinc-800/80 rounded-lg p-3 bg-zinc-950/50 flex flex-col overflow-y-auto text-xs font-mono select-text">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center justify-between mb-2 pb-1 border-b border-zinc-800">
        <span className="flex items-center gap-1.5">
          <ScrollText className="w-3.5 h-3.5 text-cyan-400" /> Tactical Event Log
        </span>
        <span className="text-[10px] text-zinc-500 font-normal">{combatLog.length} events</span>
      </div>

      <div className="space-y-1.5 flex-1 overflow-y-auto pr-1">
        {combatLog.length === 0 ? (
          <div className="text-center text-zinc-600 text-xs py-8">
            No combat events recorded yet. Battle in progress...
          </div>
        ) : (
          combatLog.map((event) => {
            const isTerran = event.team === 0;
            return (
              <div
                key={event.id}
                className={`p-2 rounded border text-[11px] leading-relaxed ${
                  event.type === "critical"
                    ? "bg-amber-950/30 border-amber-800/50 text-amber-300 font-semibold"
                    : isTerran
                      ? "bg-cyan-950/20 border-cyan-800/30 text-cyan-200"
                      : "bg-red-950/20 border-red-800/30 text-red-200"
                }`}
              >
                {event.text}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
