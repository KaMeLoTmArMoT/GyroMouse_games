import { Activity, Shield, Swords, Target, Zap } from "lucide-react";
import type { ClientCombatSimulation } from "../../engine/simulation";

export function TelemetryPanel({ sim }: { sim: ClientCombatSimulation }) {
  const blueDps = sim.getRollingDPS(0);
  const redDps = sim.getRollingDPS(1);
  const totalDps = blueDps + redDps;
  const blueShare = totalDps > 0 ? (blueDps / totalDps) * 100 : 50;

  return (
    <div className="flex-1 border border-zinc-800/80 rounded-lg p-3 bg-zinc-950/50 flex flex-col gap-3 overflow-y-auto text-xs font-mono select-text">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center justify-between">
        <span className="flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5 text-cyan-400" /> Combat Telemetry
        </span>
        <span className="text-[10px] text-zinc-500 font-normal">
          {sim.timeElapsed.toFixed(1)}s elapsed
        </span>
      </div>

      {/* Rolling DPS Comparison Bar */}
      <div className="p-2.5 rounded-lg bg-zinc-900/80 border border-zinc-800 space-y-1.5">
        <div className="flex justify-between text-[11px] font-semibold">
          <span className="text-cyan-400">Terran: {blueDps} DPS</span>
          <span className="text-red-400">Alien: {redDps} DPS</span>
        </div>
        <div className="h-2 rounded-full overflow-hidden bg-zinc-800 flex">
          <div className="bg-cyan-500 transition-all duration-300" style={{ width: `${blueShare}%` }} />
          <div
            className="bg-red-500 transition-all duration-300"
            style={{ width: `${100 - blueShare}%` }}
          />
        </div>
      </div>

      {/* Metric Comparisons */}
      <div className="space-y-2">
        <MetricCard
          icon={<Zap className="w-3 h-3 text-amber-400" />}
          label="Total Damage Inflicted"
          blueText={`${sim.stats[0].damageDealt} dmg`}
          redText={`${sim.stats[1].damageDealt} dmg`}
        />
        <MetricCard
          icon={<Target className="w-3 h-3 text-emerald-400" />}
          label="Torpedoes Intercepted (PD)"
          blueText={`${sim.stats[0].missilesIntercepted} destroyed`}
          redText={`${sim.stats[1].missilesIntercepted} destroyed`}
        />
        <MetricCard
          icon={<Shield className="w-3 h-3 text-cyan-400" />}
          label="Shield Damage Absorbed"
          blueText={`${sim.stats[0].shieldDamageAbsorbed} absorbed`}
          redText={`${sim.stats[1].shieldDamageAbsorbed} absorbed`}
        />
        <MetricCard
          icon={<Swords className="w-3 h-3 text-purple-400" />}
          label="Hulls Lost in Action"
          blueText={`${sim.stats[0].shipsLost} casualties`}
          redText={`${sim.stats[1].shipsLost} casualties`}
        />
      </div>
    </div>
  );
}

function MetricCard({
  icon,
  label,
  blueText,
  redText,
}: {
  icon: React.ReactNode;
  label: string;
  blueText: string;
  redText: string;
}) {
  return (
    <div className="p-2.5 rounded-lg bg-zinc-900/60 border border-zinc-800/80">
      <div className="text-[10px] text-zinc-400 uppercase font-sans mb-1 flex items-center justify-between">
        <span className="flex items-center gap-1">
          {icon} {label}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 text-[11px]">
        <div className="text-cyan-400 font-bold">{blueText}</div>
        <div className="text-red-400 font-bold text-right">{redText}</div>
      </div>
    </div>
  );
}
