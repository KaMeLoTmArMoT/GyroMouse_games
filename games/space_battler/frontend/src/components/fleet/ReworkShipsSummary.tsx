import { Maximize2, Shield, X } from "lucide-react";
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
type PreviewFaction = 0 | 1;

interface ReworkShipEntry {
  id: string;
  category: Exclude<ReworkCategory, "all">;
  name: string;
  teamLabel: string;
  role: string;
  desc: string;
  accent: string;
  badge: string;
  lockedTeam?: PreviewFaction;
  ships: Record<PreviewFaction, ShipState>;
}

const PREVIEW_WIDTH = 240;
const PREVIEW_HEIGHT = 136;
const MODAL_PREVIEW_WIDTH = 560;
const MODAL_PREVIEW_HEIGHT = 340;
const STATIC_HEADING = -0.22;

const CATEGORY_FILTERS: readonly { id: ReworkCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "capitals", label: "Capitals" },
  { id: "support_line", label: "Support & Line" },
  { id: "escort", label: "Escort" },
  { id: "strike", label: "Strike" },
];

const FACTION_OPTIONS: readonly { team: PreviewFaction; label: string }[] = [
  { team: 0, label: "Blue · Human" },
  { team: 1, label: "Red · Alien" },
];

const buildDualFactionShips = (
  factory: (team: number, pos: [number, number], heading: number, id: string) => ShipState,
  id: string,
): Record<PreviewFaction, ShipState> => ({
  0: factory(0, [0, 0], STATIC_HEADING, `preview_${id}_blue`),
  1: factory(1, [0, 0], STATIC_HEADING, `preview_${id}_red`),
});

const HUMAN_OBEREG_GIANT_SHIP = createHumanBroadsideGiant(
  0,
  [0, 0],
  STATIC_HEADING,
  "preview_human_obereg_giant",
);
const ALIEN_MONOLITH_GIANT_SHIP = createAlienNoseSniperGiant(
  1,
  [0, 0],
  STATIC_HEADING,
  "preview_alien_monolith_giant",
);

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
    lockedTeam: 0,
    ships: { 0: HUMAN_OBEREG_GIANT_SHIP, 1: HUMAN_OBEREG_GIANT_SHIP },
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
    lockedTeam: 1,
    ships: { 0: ALIEN_MONOLITH_GIANT_SHIP, 1: ALIEN_MONOLITH_GIANT_SHIP },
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
    ships: buildDualFactionShips(createCarrier, "carrier"),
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
    ships: buildDualFactionShips(createCruiser, "cruiser"),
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
    ships: buildDualFactionShips(createTender, "tender"),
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
    ships: buildDualFactionShips(createFrigate, "frigate"),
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
    ships: buildDualFactionShips(createCorvette, "corvette"),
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
    ships: buildDualFactionShips(createTorpedoBomber, "torpedo_bomber"),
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
    ships: buildDualFactionShips(createMosquito, "mosquito"),
  },
];

function drawPreviewFrame(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  team: 0 | 1,
  heading: number,
  timeSec: number,
  width: number,
  height: number,
  shipSpanFraction: number,
) {
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  const halo = ctx.createRadialGradient(
    width / 2,
    height / 2,
    4,
    width / 2,
    height / 2,
    width * 0.5,
  );
  halo.addColorStop(0, team === 1 ? "rgba(220, 38, 38, 0.22)" : "rgba(8, 145, 178, 0.22)");
  halo.addColorStop(1, team === 1 ? "rgba(220, 38, 38, 0)" : "rgba(8, 145, 178, 0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, width, height);

  ctx.translate(width / 2, height / 2);
  const scale = (Math.min(width, height) * shipSpanFraction) / ship.size;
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
  width = PREVIEW_WIDTH,
  height = PREVIEW_HEIGHT,
  rotate = false,
  shipSpanFraction = 0.68,
}: {
  ship: ShipState;
  team: 0 | 1;
  hovered: boolean;
  width?: number;
  height?: number;
  rotate?: boolean;
  shipSpanFraction?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const pixelRatio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.imageSmoothingQuality = "high";

    if (!hovered && !rotate) {
      drawPreviewFrame(ctx, ship, team, STATIC_HEADING, 0, width, height, shipSpanFraction);
      return;
    }

    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - start) / 1000;
      const heading = rotate
        ? STATIC_HEADING + elapsed * 0.45
        : STATIC_HEADING + Math.sin(elapsed * 1.1) * 0.35;
      drawPreviewFrame(ctx, ship, team, heading, elapsed, width, height, shipSpanFraction);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ship, team, hovered, width, height, rotate, shipSpanFraction]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className="w-full h-full block"
      aria-hidden="true"
    />
  );
}

function ReworkShipStats({
  ship,
  compact = false,
}: {
  ship: ShipState;
  compact?: boolean;
}) {
  const cellClass = compact
    ? "bg-zinc-950/60 px-1 py-1 rounded border border-zinc-800/60 text-center min-w-0"
    : "bg-zinc-950/70 px-2 py-1.5 rounded-md border border-zinc-800/70 text-center min-w-0";
  const labelClass = compact ? "text-[9px] text-zinc-500 block" : "text-[10px] text-zinc-500 block";
  const valueClass = compact ? "text-[10px] font-semibold leading-tight" : "text-xs font-semibold";
  return (
    <div
      className={`grid grid-cols-4 font-mono ${
        compact
          ? "mt-auto gap-1 pt-1.5 border-t border-zinc-800/80"
          : "gap-2 pt-2.5 border-t border-zinc-800/80"
      }`}
    >
      <div className={cellClass}>
        <span className={labelClass}>SHIELD</span>
        <span className={`${valueClass} text-cyan-400`}>
          {ship.shieldMax.toLocaleString("en-US")}
        </span>
      </div>
      <div className={cellClass}>
        <span className={labelClass}>ARMOR</span>
        <span className={`${valueClass} text-amber-400`}>
          {ship.armorMax.toLocaleString("en-US")}
        </span>
      </div>
      <div className={cellClass}>
        <span className={labelClass}>HULL</span>
        <span className={`${valueClass} text-emerald-400`}>
          {ship.hullMax.toLocaleString("en-US")}
        </span>
      </div>
      <div className={cellClass}>
        <span className={labelClass}>SPEED</span>
        <span className={`${valueClass} text-zinc-200 whitespace-nowrap`}>
          {ship.maxSpeed} u/s
        </span>
      </div>
    </div>
  );
}

function getEntryPresentation(entry: ReworkShipEntry, effectiveTeam: PreviewFaction) {
  const ship = entry.ships[effectiveTeam];
  const mountCount = ship.turrets.length;
  const isDualFaction = entry.lockedTeam === undefined;
  const teamLabel = isDualFaction
    ? effectiveTeam === 1
      ? "Red · Alien"
      : "Blue · Human"
    : entry.teamLabel;
  const cardAccent =
    isDualFaction && effectiveTeam === 1 ? "border-red-900/50 bg-red-950/15" : entry.accent;
  const badgeColor = isDualFaction && effectiveTeam === 1 ? "text-red-400" : entry.badge;
  return { ship, mountCount, teamLabel, cardAccent, badgeColor };
}

function ReworkShipCard({
  entry,
  previewFaction,
  onZoom,
}: {
  entry: ReworkShipEntry;
  previewFaction: PreviewFaction;
  onZoom: (entry: ReworkShipEntry, team: PreviewFaction) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const effectiveTeam: PreviewFaction = entry.lockedTeam ?? previewFaction;
  const { ship, mountCount, teamLabel, cardAccent, badgeColor } = getEntryPresentation(
    entry,
    effectiveTeam,
  );

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`flex h-full flex-col gap-2 p-2.5 rounded-xl border ${cardAccent} transition-colors hover:border-zinc-600/80`}
    >
      <button
        type="button"
        onClick={() => onZoom(entry, effectiveTeam)}
        aria-label={`Enlarge ${entry.name} preview`}
        className={`group relative w-full aspect-[240/136] shrink-0 rounded-lg border overflow-hidden bg-zinc-950/90 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70 ${
          effectiveTeam === 1 ? "border-red-900/50" : "border-cyan-500/25"
        }`}
      >
        <ReworkShipPreviewCanvas ship={ship} team={effectiveTeam} hovered={hovered} />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1.5 right-1.5 p-1 rounded-md border border-zinc-700/70 bg-zinc-950/80 text-zinc-300 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity"
        >
          <Maximize2 className="w-3 h-3" />
        </span>
      </button>

      <div className="min-w-0 space-y-1">
        <div className="flex items-start justify-between gap-1.5">
          <div className="min-w-0">
            <div
              className="font-semibold text-[13px] text-zinc-100 leading-tight truncate"
              title={entry.name}
            >
              {entry.name}
            </div>
            <div className={`text-[10px] font-mono uppercase truncate ${badgeColor}`}>
              {entry.role} · {teamLabel}
            </div>
          </div>
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded border border-zinc-800 bg-zinc-950/70 text-zinc-400 shrink-0 whitespace-nowrap">
            {ship.size}u · {mountCount}
          </span>
        </div>
        <p className="text-[11px] text-zinc-400 leading-[1.35] line-clamp-2 min-h-[2rem]">
          {entry.desc}
        </p>
      </div>

      <ReworkShipStats ship={ship} compact />
    </div>
  );
}

function ReworkShipModal({
  entry,
  team,
  onClose,
}: {
  entry: ReworkShipEntry;
  team: PreviewFaction;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const { ship, mountCount, teamLabel, badgeColor } = getEntryPresentation(entry, team);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={onClose}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${entry.name} preview`}
        onClick={(event) => event.stopPropagation()}
        className={`w-full max-w-[600px] max-h-[90vh] overflow-y-auto rounded-2xl border bg-zinc-950 shadow-2xl p-4 space-y-3 ${
          team === 1 ? "border-red-900/60" : "border-cyan-500/35"
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-zinc-100 leading-tight">{entry.name}</h3>
            <div className={`text-xs font-mono uppercase ${badgeColor}`}>
              {entry.role} · {teamLabel}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] font-mono px-2 py-0.5 rounded border border-zinc-800 bg-zinc-900/80 text-zinc-300">
              {ship.size}u · {mountCount} {mountCount === 1 ? "mount" : "mounts"}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 text-zinc-400 hover:text-zinc-100 hover:border-zinc-600 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div
          className={`w-full max-w-[560px] mx-auto aspect-[560/340] rounded-xl border overflow-hidden bg-zinc-950 ${
            team === 1 ? "border-red-900/50" : "border-cyan-500/25"
          }`}
        >
          <ReworkShipPreviewCanvas
            ship={ship}
            team={team}
            hovered={false}
            rotate
            width={MODAL_PREVIEW_WIDTH}
            height={MODAL_PREVIEW_HEIGHT}
            shipSpanFraction={0.62}
          />
        </div>

        <p className="text-xs text-zinc-300 leading-relaxed">{entry.desc}</p>

        <ReworkShipStats ship={ship} />
      </div>
    </div>
  );
}

export function ReworkShipsSummary() {
  const [activeCategory, setActiveCategory] = useState<ReworkCategory>("all");
  const [previewFaction, setPreviewFaction] = useState<PreviewFaction>(0);
  const [zoomedShip, setZoomedShip] = useState<{
    entry: ReworkShipEntry;
    team: PreviewFaction;
  } | null>(null);

  const factionShips = REWORK_SHIPS.filter(
    (entry) => entry.lockedTeam === undefined || entry.lockedTeam === previewFaction,
  );
  const visibleShips =
    activeCategory === "all"
      ? factionShips
      : factionShips.filter((entry) => entry.category === activeCategory);
  const factionLabel = previewFaction === 1 ? "Red" : "Blue";

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col items-center overflow-y-auto px-3 py-2.5">
      <div className="w-full max-w-[1440px] space-y-2.5">
        <div className="flex flex-wrap items-end justify-between gap-2 border-b border-zinc-800 pb-2">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold tracking-wide flex items-center gap-2 text-zinc-100">
              <Shield className="w-4 h-4 text-cyan-400" /> Active Rework Ships
            </h2>
            <p className="text-[11px] text-zinc-400">
              {factionShips.length} active {factionLabel} hull archetypes with live geometry
              previews. Click any preview to enlarge.
            </p>
          </div>
          <span className="text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded-md border border-cyan-500/30 bg-cyan-950/30 text-cyan-300 shrink-0">
            {factionShips.length} Active {factionLabel} Ships
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter ships">
            {CATEGORY_FILTERS.map((filter) => {
              const count =
                filter.id === "all"
                  ? factionShips.length
                  : factionShips.filter((entry) => entry.category === filter.id).length;
              const isActive = activeCategory === filter.id;
              return (
                <button
                  key={filter.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setActiveCategory(filter.id)}
                  className={`px-2.5 py-0.5 rounded-full border text-[11px] font-mono transition-colors cursor-pointer ${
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

          <div
            className="inline-flex items-center p-0.5 rounded-full border border-zinc-800 bg-zinc-900/80"
            role="group"
            aria-label="Preview faction"
          >
            {FACTION_OPTIONS.map((option) => {
              const isActive = previewFaction === option.team;
              const activeClass =
                option.team === 1
                  ? "bg-red-950/70 text-red-200 border-red-500/50"
                  : "bg-cyan-950/70 text-cyan-200 border-cyan-500/50";
              return (
                <button
                  key={option.team}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setPreviewFaction(option.team)}
                  className={`px-2.5 py-0.5 rounded-full border text-[11px] font-mono transition-colors cursor-pointer ${
                    isActive
                      ? activeClass
                      : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {visibleShips.map((entry) => (
            <ReworkShipCard
              key={entry.id}
              entry={entry}
              previewFaction={previewFaction}
              onZoom={(shipEntry, team) => setZoomedShip({ entry: shipEntry, team })}
            />
          ))}
        </div>
      </div>

      {zoomedShip && (
        <ReworkShipModal
          entry={zoomedShip.entry}
          team={zoomedShip.team}
          onClose={() => setZoomedShip(null)}
        />
      )}
    </div>
  );
}
