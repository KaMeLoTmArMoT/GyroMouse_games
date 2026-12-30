import {
  ArrowLeft,
  BarChart3,
  Compass,
  Eye,
  EyeOff,
  Film,
  Flag,
  RotateCcw,
  SkipForward,
  Swords,
  Volume2,
  VolumeX,
  Wrench,
  Zap,
} from "lucide-react";
import type { IntelView } from "../../types/combat";
import { SPEED_LEVELS } from "./storage";

interface BattleHeaderProps {
  activeTab: "builder" | "battle";
  onSelectTab: (tab: "builder" | "battle") => void;
  timeElapsed: number;
  winner: number | null;
  showVictoryModal: boolean;
  onShowVictoryModal: () => void;
  showPerformance: boolean;
  onTogglePerformance: () => void;
  fogOfWar: boolean;
  onToggleFogOfWar: () => void;
  commandLayerEnabled: boolean;
  onToggleCommandLayer: () => void;
  intelView: IntelView;
  onSelectIntelView: (view: IntelView) => void;
  muted: boolean;
  onToggleMute: () => void;
  onResetBattle: () => void;
  onStepForward: () => void;
  speed: number;
  onSelectSpeed: (speed: number) => void;
}

export function BattleHeader({
  activeTab,
  onSelectTab,
  timeElapsed,
  winner,
  showVictoryModal,
  onShowVictoryModal,
  showPerformance,
  onTogglePerformance,
  fogOfWar,
  onToggleFogOfWar,
  commandLayerEnabled,
  onToggleCommandLayer,
  intelView,
  onSelectIntelView,
  muted,
  onToggleMute,
  onResetBattle,
  onStepForward,
  speed,
  onSelectSpeed,
}: BattleHeaderProps) {
  return (
    <header className="h-14 border-b border-zinc-800/80 px-6 flex items-center justify-between bg-zinc-900/40 backdrop-blur-md shrink-0">
      <div className="flex items-center gap-6">
        <a
          href="../../../index.html"
          title="Return to GyroMouse Hub"
          className="px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-400 hover:text-zinc-200 text-xs font-medium flex items-center gap-1.5 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Hub
        </a>
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-cyan-500/10 border border-cyan-500/20 text-cyan-400">
            <Swords className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-semibold text-sm tracking-wide text-zinc-100 flex items-center gap-2">
              SPACE BATTLER{" "}
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-950 text-cyan-400 border border-cyan-800">
                2.5D SIM
              </span>
            </h1>
            <p className="text-xs text-zinc-400">Tactical Fleet Auto-Battler</p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded-lg p-1">
          <button
            type="button"
            onClick={() => onSelectTab("builder")}
            className={`px-3 py-1 text-xs rounded font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === "builder"
                ? "bg-cyan-500 text-zinc-950 font-semibold"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Wrench className="w-3.5 h-3.5" /> Fleet Builder
          </button>
          <button
            type="button"
            onClick={() => onSelectTab("battle")}
            className={`px-3 py-1 text-xs rounded font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === "battle"
                ? "bg-cyan-500 text-zinc-950 font-semibold"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Compass className="w-3.5 h-3.5" /> Tactical Grid
          </button>
          <a
            href="./cinematic.html"
            title="Open Cinematic Beat-Sync Preview"
            className="px-3 py-1 text-xs rounded font-medium flex items-center gap-1.5 transition-colors cursor-pointer text-zinc-400 hover:text-zinc-200"
          >
            <Film className="w-3.5 h-3.5" /> Cinematic
          </a>
        </div>
      </div>

      {/* Speed Controls */}
      {activeTab === "battle" ? (
        <div className="flex items-center gap-2">
          <span
            title="Battle elapsed time / 300s limit"
            className={`text-xs font-mono tabular-nums ${
              timeElapsed >= 240
                ? "text-red-500 font-bold animate-pulse"
                : timeElapsed >= 180
                  ? "text-amber-400"
                  : "text-zinc-300"
            }`}
          >
            {timeElapsed.toFixed(1)}s / 300s
          </span>
          <button
            type="button"
            onClick={onTogglePerformance}
            aria-pressed={showPerformance}
            className={`px-2 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer ${
              showPerformance
                ? "border-cyan-700 text-cyan-400 bg-cyan-950/40"
                : "border-zinc-800 text-zinc-400 bg-zinc-900 hover:text-zinc-200"
            }`}
          >
            <Zap className="w-3.5 h-3.5" /> Perf
          </button>
          <button
            type="button"
            onClick={onToggleFogOfWar}
            aria-pressed={fogOfWar}
            title="Toggle Fog of War"
            className={`px-2 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer ${
              fogOfWar
                ? "border-cyan-700 text-cyan-400 bg-cyan-950/40"
                : "border-zinc-800 text-zinc-400 bg-zinc-900 hover:text-zinc-200"
            }`}
          >
            {fogOfWar ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />} Fog
          </button>
          <button
            type="button"
            onClick={onToggleCommandLayer}
            aria-pressed={commandLayerEnabled}
            title="Toggle Commander AI"
            className={`px-2 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer ${
              commandLayerEnabled
                ? "border-cyan-700 text-cyan-400 bg-cyan-950/40"
                : "border-zinc-800 text-zinc-400 bg-zinc-900 hover:text-zinc-200"
            }`}
          >
            <Flag className="w-3.5 h-3.5" /> CMD
          </button>
          <div
            className="flex items-center bg-zinc-900 border border-zinc-800 rounded-lg p-0.5"
            role="group"
            aria-label="Intel View"
          >
            {(
              [
                { id: "god", label: "God", active: "bg-zinc-200 text-zinc-950" },
                { id: "blue", label: "Blue", active: "bg-cyan-500 text-zinc-950" },
                { id: "red", label: "Red", active: "bg-rose-500 text-zinc-950" },
              ] as const
            ).map((opt) => {
              const effectiveView = fogOfWar ? intelView : "god";
              const disabled = !fogOfWar && opt.id !== "god";
              const isActive = effectiveView === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectIntelView(opt.id)}
                  aria-pressed={isActive}
                  className={`px-2 py-1 text-[11px] rounded font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                    isActive
                      ? `${opt.active} font-semibold cursor-pointer`
                      : `text-zinc-400 ${disabled ? "" : "hover:text-zinc-200 cursor-pointer"}`
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          {winner !== null && !showVictoryModal && (
            <button
              type="button"
              onClick={onShowVictoryModal}
              className="px-3 py-1.5 rounded-lg bg-cyan-950/60 border border-cyan-700/60 text-cyan-300 hover:bg-cyan-900/70 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <BarChart3 className="w-4 h-4" /> Show Battle Summary
            </button>
          )}
          <button
            type="button"
            onClick={onToggleMute}
            title={muted ? "Unmute sound" : "Mute sound"}
            aria-label={muted ? "Unmute sound" : "Mute sound"}
            aria-pressed={!muted}
            className={`p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 transition-colors cursor-pointer ${
              muted ? "text-zinc-400 hover:text-zinc-200" : "text-cyan-400"
            }`}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onResetBattle}
            title="Reset Battle"
            className="p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onStepForward}
            title="Step 1 Frame"
            className="p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
          >
            <SkipForward className="w-4 h-4" />
          </button>

          <div
            className="flex items-center gap-1 bg-zinc-900 border border-zinc-800 rounded-lg p-1"
            title="Hotkeys: Space (Play/Pause), < / > (Speed down/up), 1-5 (Groups)"
          >
            {SPEED_LEVELS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onSelectSpeed(s)}
                title={s === 0 ? "Pause (Space)" : `Speed ${s}x (< / >)`}
                className={`px-2.5 py-1 text-xs rounded font-mono transition-colors cursor-pointer ${
                  speed === s
                    ? "bg-cyan-500 text-zinc-950 font-medium"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800"
                }`}
              >
                {s === 0 ? "PAUSE" : `${s}x`}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="text-xs font-mono text-zinc-500">Fleet Assembly Mode</div>
      )}
    </header>
  );
}
