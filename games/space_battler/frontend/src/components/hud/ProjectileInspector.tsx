import { Target } from "lucide-react";
import { normalizeAngle } from "../../engine/math2d";
import type { ProjectileState, ShipState } from "../../types/combat";

interface ProjectileInspectorProps {
  projectile?: ProjectileState;
  target?: ShipState;
  owner?: ShipState;
  onClose: () => void;
}

export function ProjectileInspector({
  projectile,
  target,
  owner,
  onClose,
}: ProjectileInspectorProps) {
  return (
    <div className="flex-1 border border-zinc-800/80 rounded-lg p-3 bg-zinc-950/50 flex flex-col gap-3 overflow-y-auto text-xs">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
          <Target className="w-3.5 h-3.5 text-cyan-400" /> Projectile Telemetry
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
          aria-label="Deselect projectile"
        >
          Close
        </button>
      </div>
      {projectile ? (
        <ProjectileDetails projectile={projectile} target={target} owner={owner} />
      ) : (
        <div className="text-zinc-500">Projectile is no longer in flight.</div>
      )}
    </div>
  );
}

function ProjectileDetails({
  projectile,
  target,
  owner,
}: {
  projectile: ProjectileState;
  target?: ShipState;
  owner?: ShipState;
}) {
  const speed = Math.hypot(...projectile.velocity);
  const maxHp = projectile.maxHp;
  const integrity = Math.max(0, Math.min(1, projectile.hp / maxHp));
  const heading = Math.atan2(projectile.velocity[1], projectile.velocity[0]);
  const lifetime =
    projectile.weapon.flak?.lifetime ??
    (projectile.weapon.range / projectile.weapon.projectileSpeed) * 1.25;
  const distance = target
    ? Math.hypot(target.pos[0] - projectile.pos[0], target.pos[1] - projectile.pos[1])
    : null;
  const bearing = target
    ? normalizeAngle(
        Math.atan2(target.pos[1] - projectile.pos[1], target.pos[0] - projectile.pos[0]) - heading,
      )
    : null;
  const seeking =
    bearing !== null &&
    Math.abs(bearing) < Math.PI / 3 &&
    distance !== null &&
    distance > 10 &&
    speed > 1;

  return (
    <div className="space-y-3 font-mono text-zinc-300">
      <div>
        <div className="font-semibold text-zinc-100">{projectile.weapon.name}</div>
        <div className="text-zinc-500">
          {projectile.weaponType} · {projectile.ownerTeam === 0 ? "Terran" : "Alien"}
        </div>
        <div className="text-zinc-500">Launched by: {owner?.name ?? "Unknown"}</div>
      </div>
      <div className="flex justify-between">
        <span>Speed</span>
        <span>{speed.toFixed(1)} u/s</span>
      </div>
      <div className="flex justify-between">
        <span>Heading</span>
        <span>{(((heading * 180) / Math.PI + 360) % 360).toFixed(0)}°</span>
      </div>
      <div>
        <div className="flex justify-between mb-1">
          <span>Lifetime</span>
          <span>{Math.max(0, projectile.lifetime).toFixed(1)}s remaining</span>
        </div>
        <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-cyan-400"
            style={{
              width: `${Math.max(0, Math.min(100, (projectile.lifetime / lifetime) * 100))}%`,
            }}
          />
        </div>
      </div>
      <div>
        <div className="flex justify-between mb-1">
          <span>Hull / Casing Integrity</span>
          <span>
            {Number(Math.max(0, projectile.hp).toFixed(1))} / {maxHp}
          </span>
        </div>
        <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
          <div
            className={`h-full ${
              integrity > 0.6
                ? "bg-green-400"
                : integrity >= 0.3
                  ? "bg-yellow-400"
                  : "bg-red-500"
            }`}
            style={{ width: `${integrity * 100}%` }}
            role="progressbar"
            aria-label="Hull / Casing Integrity"
            aria-valuemin={0}
            aria-valuemax={maxHp}
            aria-valuenow={Math.max(0, Math.min(maxHp, projectile.hp))}
          />
        </div>
      </div>
      <div className="pt-2 border-t border-zinc-800 space-y-1">
        <div>Target: {target?.name ?? (projectile.targetId ? "Lost" : "None")}</div>
        {distance !== null && <div>Distance: {distance.toFixed(0)}u</div>}
        {bearing !== null && (
          <div>Target bearing: {((bearing * 180) / Math.PI).toFixed(1)}° relative</div>
        )}
        <div>Guidance: {seeking ? "Tracking target" : "No active turn"}</div>
        <div className="text-zinc-500">Direct pursuit · ±60° seeker · max turn 22.9°/s</div>
      </div>
    </div>
  );
}
