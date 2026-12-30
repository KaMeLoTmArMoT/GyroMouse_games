import { Shield } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { renderShipPreview } from "../../canvas/shipRenderer";
import {
  createAlienNoseSniperGiant,
  createCarrier,
  createCorvette,
  createCruiser,
  createFrigate,
  createHumanBroadsideGiant,
  createMosquito,
  createTender,
  createTorpedoBomber,
} from "../../engine/reworkProfiles";
import type { ShipState } from "../../types/combat";

type ReworkCategory = "all" | "capitals" | "support_line" | "escort" | "strike";

interface ReworkShipEntry {
  id: string;
  category: Exclude<ReworkCategory, "all">;
  name: string;
  teamLabel: string;
  role: string;
  desc: string;
  accent: string;
  badge: string;
  previewTeam: 0 | 1;
  ship: ShipState;
}

const PREVIEW_WIDTH = 116;
const PREVIEW_HEIGHT = 72;
const STATIC_HEADING = -0.22;

const CATEGORY_FILTERS: readonly { id: ReworkCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "capitals", label: "Capitals" },
  { id: "support_line", label: "Support & Line" },
  { id: "escort", label: "Escort" },
  { id: "strike", label: "Strike" },
];

// Ordered heaviest -> lightest (Capitals -> Support & Line -> Escort -> Strike).
const REWORK_SHIPS: readonly ReworkShipEntry[] = [
  {
    id: "human_obereg_giant",
    category: "capitals",
    name: "Commonwealth Broadside Giant",
    teamLabel: "Blue · Obereg Hull",
    role: "Broadside Capital",
    desc: "32 heavy railguns (16 port / 16 stbd) + 32 perimeter flak PD turrets. 8-sector directional armor.",
    accent: "border-cyan-500/30 bg-cyan-950/20",
    badge: "text-cyan-400",
    previewTeam: 0,
    ship: createHumanBroadsideGiant(0, [0, 0], STATIC_HEADING, "preview_human_obereg_giant"),
  },
  {
    id: "alien_monolith_giant",
    category: "capitals",
    name: "Alien Monolith Nose Sniper",
    teamLabel: "Red · Monolith Hull",
    role: "Spinal Sniper Capital",
    desc: "8 bow spinal lance lasers + 16 secondary plasma batteries + 24 laser PD. Reinforced nose armor (37.5%).",
    accent: "border-red-900/50 bg-red-950/20",
    badge: "text-red-400",
    previewTeam: 1,
    ship: createAlienNoseSniperGiant(1, [0, 0], STATIC_HEADING, "preview_alien_monolith_giant"),
  },
  {
    id: "carrier",
    category: "support_line",
    name: "Strike Carrier",
    teamLabel: "Dual-Faction · Blue/Red",
    role: "Fleet Carrier",
    desc: "Dedicated flight-deck carrier deploying interceptor and bomber wings, screened by perimeter PD mounts.",
    accent: "border-sky-500/25 bg-zinc-900/60",
    badge: "text-sky-400",
    previewTeam: 0,
    ship: createCarrier(0, [0, 0], STATIC_HEADING, "preview_carrier"),
  },
  {
    id: "cruiser",
    category: "support_line",
    name: "Line Cruiser",
    teamLabel: "Dual-Faction · Blue/Red",
    role: "Line Combatant",
    desc: "Heavy frontline warship pairing twin main batteries with broadside siege torpedoes and PD coverage.",
    accent: "border-cyan-500/20 bg-zinc-900/60",
    badge: "text-cyan-300",
    previewTeam: 0,
    ship: createCruiser(0, [0, 0], STATIC_HEADING, "preview_cruiser"),
  },
  {
    id: "tender",
    category: "support_line",
    name: "Fleet Tender",
    teamLabel: "Dual-Faction · Blue/Red",
    role: "Support & Repair",
    desc: "Rear-line logistics and replenishment hull carrying defensive PD turrets and repair/resupply capacity.",
    accent: "border-emerald-500/25 bg-zinc-900/60",
    badge: "text-emerald-400",
    previewTeam: 0,
    ship: createTender(0, [0, 0], STATIC_HEADING, "preview_tender"),
  },
  {
    id: "frigate",
    category: "escort",
    name: "Missile Frigate",
    teamLabel: "Dual-Faction · Blue/Red",
    role: "Heavy Escort",
    desc: "Balanced escort with a dorsal main railgun, dual siege torpedo launchers, and twin flak PD turrets.",
    accent: "border-zinc-700/80 bg-zinc-900/60",
    badge: "text-cyan-400",
    previewTeam: 0,
    ship: createFrigate(0, [0, 0], STATIC_HEADING, "preview_frigate"),
  },
  {
    id: "corvette",
    category: "escort",
    name: "Escort Corvette",
    teamLabel: "Dual-Faction · Blue/Red",
    role: "Fast Screen",
    desc: "Agile screening gunboat armed with a fast-tracking dorsal cannon and twin flank point-defense turrets.",
    accent: "border-zinc-700/80 bg-zinc-900/60",
    badge: "text-teal-400",
    previewTeam: 0,
    ship: createCorvette(0, [0, 0], STATIC_HEADING, "preview_corvette"),
  },
  {
    id: "torpedo_bomber",
    category: "strike",
    name: "Torpedo Bomber",
    teamLabel: "Strike Craft",
    role: "Anti-Capital Strike",
    desc: "Twin-pod strike craft firing heavy siege torpedoes (850 dmg, 2600u range, 260 HP warhead).",
    accent: "border-zinc-800 bg-zinc-900/60",
    badge: "text-orange-400",
    previewTeam: 0,
    ship: createTorpedoBomber(0, [0, 0], STATIC_HEADING, "preview_torpedo_bomber"),
  },
  {
    id: "mosquito",
    category: "strike",
    name: "Mosquito Interceptor / Drone",
    teamLabel: "Swarm Craft",
    role: "Swarm Striker",
    desc: "High-speed needle fighter armed with a light pulse blaster. Piloted (lateral G limit) or drone variants.",
    accent: "border-zinc-800 bg-zinc-900/60",
    badge: "text-amber-400",
    previewTeam: 0,
    ship: createMosquito(0, [0, 0], STATIC_HEADING, "preview_mosquito"),
  },
];

function drawPreviewFrame(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  team: 0 | 1,
  heading: number,
  timeSec: number,
) {
  ctx.clearRect(0, 0, PREVIEW_WIDTH, PREVIEW_HEIGHT);
  ctx.save();
  const halo = ctx.createRadialGradient(
    PREVIEW_WIDTH / 2,
    PREVIEW_HEIGHT / 2,
    4,
    PREVIEW_WIDTH / 2,
    PREVIEW_HEIGHT / 2,
    PREVIEW_WIDTH * 0.52,
  );
  halo.addColorStop(0, team === 1 ? "rgba(220, 38, 38, 0.2)" : "rgba(8, 145, 178, 0.2)");
  halo.addColorStop(1, team === 1 ? "rgba(220, 38, 38, 0)" : "rgba(8, 145, 178, 0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, PREVIEW_WIDTH, PREVIEW_HEIGHT);

  ctx.translate(PREVIEW_WIDTH / 2, PREVIEW_HEIGHT / 2);
  const scale = 44 / ship.size;
  ctx.scale(scale, scale);

  const previewShip: ShipState = {
    ...ship,
    heading,
    velocity: [ship.maxSpeed * 0.4, 0],
  };
  renderShipPreview(ctx, previewShip, timeSec);
  ctx.restore();
}

function ReworkShipPreviewCanvas({
  ship,
  team,
  hovered,
}: {
  ship: ShipState;
  team: 0 | 1;
  hovered: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const pixelRatio = window.devicePixelRatio || 1;
    canvas.width = Math.round(PREVIEW_WIDTH * pixelRatio);
    canvas.height = Math.round(PREVIEW_HEIGHT * pixelRatio);
    ctx.setTransform(canvas.width / PREVIEW_WIDTH, 0, 0, canvas.height / PREVIEW_HEIGHT, 0, 0);
    ctx.imageSmoothingQuality = "high";

    if (!hovered) {
      drawPreviewFrame(ctx, ship, team, STATIC_HEADING, 0);
      return;
    }

    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - start) / 1000;
      drawPreviewFrame(ctx, ship, team, STATIC_HEADING + Math.sin(elapsed * 1.1) * 0.35, elapsed);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ship, team, hovered]);

  return (
    <div
      className={`w-[116px] h-[72px] shrink-0 rounded-lg border overflow-hidden bg-zinc-950/90 ${
        team === 1 ? "border-red-900/50" : "border-cyan-500/25"
      }`}
    >
      <canvas
        ref={canvasRef}
        width={PREVIEW_WIDTH}
        height={PREVIEW_HEIGHT}
        className="w-full h-full block"
        aria-hidden="true"
      />
    </div>
  );
}

function ReworkShipCard({ entry }: { entry: ReworkShipEntry }) {
  const [hovered, setHovered] = useState(false);
  const { ship } = entry;
  const mountCount = ship.turrets.length;

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`p-3 rounded-xl border ${entry.accent} flex flex-col gap-2.5 transition-colors hover:border-zinc-600/80`}
    >
      <div className="flex items-start gap-3">
        <ReworkShipPreviewCanvas ship={ship} team={entry.previewTeam} hovered={hovered} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold text-sm text-zinc-100 leading-tight">{entry.name}</div>
              <div className={`text-[11px] font-mono uppercase ${entry.badge}`}>
                {entry.role} · {entry.teamLabel}
              </div>
            </div>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-zinc-800 bg-zinc-950/70 text-zinc-400 shrink-0">
              {ship.size}u · {mountCount} {mountCount === 1 ? "mount" : "mounts"}
            </span>
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">{entry.desc}</p>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-zinc-800/80 text-[10px] font-mono">
        <div className="bg-zinc-950/60 px-2 py-1 rounded border border-zinc-800/60 text-center">
          <span className="text-zinc-500 block">SHIELD</span>
          <span className="text-cyan-400 font-semibold">
            {ship.shieldMax.toLocaleString("en-US")}
          </span>
        </div>
        <div className="bg-zinc-950/60 px-2 py-1 rounded border border-zinc-800/60 text-center">
          <span className="text-zinc-500 block">ARMOR</span>
          <span className="text-amber-400 font-semibold">
            {ship.armorMax.toLocaleString("en-US")}
          </span>
        </div>
        <div className="bg-zinc-950/60 px-2 py-1 rounded border border-zinc-800/60 text-center">
          <span className="text-zinc-500 block">HULL</span>
          <span className="text-emerald-400 font-semibold">
            {ship.hullMax.toLocaleString("en-US")}
          </span>
        </div>
        <div className="bg-zinc-950/60 px-2 py-1 rounded border border-zinc-800/60 text-center">
          <span className="text-zinc-500 block">SPEED</span>
          <span className="text-zinc-200 font-semibold">{ship.maxSpeed} u/s</span>
        </div>
      </div>
    </div>
  );
}

export function ReworkShipsSummary() {
  const [activeCategory, setActiveCategory] = useState<ReworkCategory>("all");

  const visibleShips =
    activeCategory === "all"
      ? REWORK_SHIPS
      : REWORK_SHIPS.filter((entry) => entry.category === activeCategory);

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col items-center overflow-y-auto px-2 py-4">
      <div className="w-full max-w-5xl space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-zinc-800 pb-3">
          <div className="space-y-0.5">
            <h2 className="text-lg font-semibold tracking-wide flex items-center gap-2 text-zinc-100">
              <Shield className="w-5 h-5 text-cyan-400" /> Active Rework Ships
            </h2>
            <p className="text-xs text-zinc-400">
              All 9 active hull archetypes with live geometry previews. Pick a preset matchup below
              to launch.
            </p>
          </div>
          <span className="text-[11px] font-mono uppercase tracking-wider px-2 py-1 rounded-md border border-cyan-500/30 bg-cyan-950/30 text-cyan-300 shrink-0">
            {REWORK_SHIPS.length} Active Archetypes
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter ships">
          {CATEGORY_FILTERS.map((filter) => {
            const count =
              filter.id === "all"
                ? REWORK_SHIPS.length
                : REWORK_SHIPS.filter((entry) => entry.category === filter.id).length;
            const isActive = activeCategory === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveCategory(filter.id)}
                className={`px-2.5 py-1 rounded-full border text-[11px] font-mono transition-colors cursor-pointer ${
                  isActive
                    ? "border-cyan-500/60 bg-cyan-950/40 text-cyan-200"
                    : "border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                {filter.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {visibleShips.map((entry) => (
            <ReworkShipCard key={entry.id} entry={entry} />
          ))}
        </div>
      </div>
    </div>
  );
}
