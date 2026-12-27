import { ChevronDown } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { REWORK_PRESETS, type ReworkPresetId } from "../../engine/reworkPresets";

export const REWORK_UNIT_COSTS = {
  mosquito: 80,
  bomber: 180,
  corvette: 750,
  frigate: 2400,
  tender: 4200,
  cruiser: 6000,
  carrier: 9500,
  giant: 18000,
} as const;

interface SideComposition {
  giant?: number;
  carrier?: number;
  cruiser?: number;
  tender?: number;
  frigate?: number;
  corvette?: number;
  mosquito?: number;
  bomber?: number;
}

function calcSideCost(comp: SideComposition): number {
  return (
    (comp.giant ?? 0) * REWORK_UNIT_COSTS.giant +
    (comp.carrier ?? 0) * REWORK_UNIT_COSTS.carrier +
    (comp.cruiser ?? 0) * REWORK_UNIT_COSTS.cruiser +
    (comp.tender ?? 0) * REWORK_UNIT_COSTS.tender +
    (comp.frigate ?? 0) * REWORK_UNIT_COSTS.frigate +
    (comp.corvette ?? 0) * REWORK_UNIT_COSTS.corvette +
    (comp.mosquito ?? 0) * REWORK_UNIT_COSTS.mosquito +
    (comp.bomber ?? 0) * REWORK_UNIT_COSTS.bomber
  );
}

export function formatFleetCost(cost: number): string {
  if (cost >= 10000 && cost % 1000 === 0) return `${cost / 1000}k`;
  if (cost >= 1000) return `${(cost / 1000).toFixed(1)}k`;
  return String(cost);
}

export interface ReworkPresetMeta {
  id: ReworkPresetId;
  group: "Giant Duels" | "Cruiser Tests" | "Frigate Tests" | "Corvette Tests" | "Swarm & Fleet";
  blue: string;
  red: string;
  blueCost: number;
  redCost: number;
}

export const REWORK_PRESET_GROUPS: readonly ReworkPresetMeta["group"][] = [
  "Giant Duels",
  "Cruiser Tests",
  "Frigate Tests",
  "Corvette Tests",
  "Swarm & Fleet",
];

export const REWORK_PRESET_META: Record<ReworkPresetId, Omit<ReworkPresetMeta, "id">> = {
  giant_vs_giant: {
    group: "Giant Duels",
    blue: "1 Giant",
    red: "1 Alien Giant",
    blueCost: calcSideCost({ giant: 1 }),
    redCost: calcSideCost({ giant: 1 }),
  },
  giant_vs_100_mosquitoes: {
    group: "Giant Duels",
    blue: "1 Giant",
    red: "100 Mosq",
    blueCost: calcSideCost({ giant: 1 }),
    redCost: calcSideCost({ mosquito: 100 }),
  },
  giant_vs_200_mosquitoes: {
    group: "Giant Duels",
    blue: "1 Giant",
    red: "200 Mosq",
    blueCost: calcSideCost({ giant: 1 }),
    redCost: calcSideCost({ mosquito: 200 }),
  },
  giant_vs_20_bombers: {
    group: "Giant Duels",
    blue: "1 Giant",
    red: "26 Bomb",
    blueCost: calcSideCost({ giant: 1 }),
    redCost: calcSideCost({ bomber: 26 }),
  },
  giant_vs_mixed_strike: {
    group: "Giant Duels",
    blue: "1 Giant",
    red: "90 Mosq + 16 Bomb",
    blueCost: calcSideCost({ giant: 1 }),
    redCost: calcSideCost({ mosquito: 90, bomber: 16 }),
  },
  alien_vs_100_mosquitoes: {
    group: "Giant Duels",
    blue: "1 Alien Giant",
    red: "100 Mosq",
    blueCost: calcSideCost({ giant: 1 }),
    redCost: calcSideCost({ mosquito: 100 }),
  },
  alien_vs_200_mosquitoes: {
    group: "Giant Duels",
    blue: "1 Alien Giant",
    red: "200 Mosq",
    blueCost: calcSideCost({ giant: 1 }),
    redCost: calcSideCost({ mosquito: 200 }),
  },
  alien_vs_20_bombers: {
    group: "Giant Duels",
    blue: "1 Alien Giant",
    red: "31 Bomb",
    blueCost: calcSideCost({ giant: 1 }),
    redCost: calcSideCost({ bomber: 31 }),
  },
  alien_vs_mixed_strike: {
    group: "Giant Duels",
    blue: "1 Alien Giant",
    red: "90 Mosq + 22 Bomb",
    blueCost: calcSideCost({ giant: 1 }),
    redCost: calcSideCost({ mosquito: 90, bomber: 22 }),
  },
  cruiser_vs_cruiser: {
    group: "Cruiser Tests",
    blue: "2 Cruis",
    red: "2 Cruis",
    blueCost: calcSideCost({ cruiser: 2 }),
    redCost: calcSideCost({ cruiser: 2 }),
  },
  cruisers_vs_frigates: {
    group: "Cruiser Tests",
    blue: "2 Cruis",
    red: "5 Frig",
    blueCost: calcSideCost({ cruiser: 2 }),
    redCost: calcSideCost({ frigate: 5 }),
  },
  fleet_line_battle: {
    group: "Cruiser Tests",
    blue: "1G + 1Cr + 2F + 3C",
    red: "1G + 1Cr + 2F + 3C",
    blueCost: calcSideCost({ giant: 1, cruiser: 1, frigate: 2, corvette: 3 }),
    redCost: calcSideCost({ giant: 1, cruiser: 1, frigate: 2, corvette: 3 }),
  },
  frigate_vs_frigate: {
    group: "Frigate Tests",
    blue: "4 Frig",
    red: "4 Frig",
    blueCost: calcSideCost({ frigate: 4 }),
    redCost: calcSideCost({ frigate: 4 }),
  },
  frigates_vs_corvettes: {
    group: "Frigate Tests",
    blue: "2 Frig",
    red: "6 Corvettes",
    blueCost: calcSideCost({ frigate: 2 }),
    redCost: calcSideCost({ corvette: 6 }),
  },
  giant_frigate_vs_giant_frigate: {
    group: "Frigate Tests",
    blue: "1 Giant + 2 Frig",
    red: "1 Alien Giant + 2 Frig",
    blueCost: calcSideCost({ giant: 1, frigate: 2 }),
    redCost: calcSideCost({ giant: 1, frigate: 2 }),
  },
  corvette_vs_corvette: {
    group: "Corvette Tests",
    blue: "6 Corvettes",
    red: "6 Corvettes",
    blueCost: calcSideCost({ corvette: 6 }),
    redCost: calcSideCost({ corvette: 6 }),
  },
  corvettes_vs_80_mosquitoes: {
    group: "Corvette Tests",
    blue: "4 Corvettes",
    red: "80 Mosq",
    blueCost: calcSideCost({ corvette: 4 }),
    redCost: calcSideCost({ mosquito: 80 }),
  },
  corvettes_vs_16_bombers: {
    group: "Corvette Tests",
    blue: "4 Corvettes",
    red: "16 Bomb",
    blueCost: calcSideCost({ corvette: 4 }),
    redCost: calcSideCost({ bomber: 16 }),
  },
  giant_escort_vs_mixed_strike: {
    group: "Corvette Tests",
    blue: "1 Giant + 3 Corvettes",
    red: "130 Mosq + 36 Bomb",
    blueCost: calcSideCost({ giant: 1, corvette: 3 }),
    redCost: calcSideCost({ mosquito: 130, bomber: 36 }),
  },
  mosquito_vs_mosquito: {
    group: "Swarm & Fleet",
    blue: "50 Mosq",
    red: "50 Mosq",
    blueCost: calcSideCost({ mosquito: 50 }),
    redCost: calcSideCost({ mosquito: 50 }),
  },
  mosquito_warp_waves: {
    group: "Swarm & Fleet",
    blue: "300 Mosq (+4×100)",
    red: "300 Mosq (+4×100)",
    blueCost: calcSideCost({ mosquito: 300 }),
    redCost: calcSideCost({ mosquito: 300 }),
  },
  bomber_vs_bomber: {
    group: "Swarm & Fleet",
    blue: "20 Bomb",
    red: "20 Bomb",
    blueCost: calcSideCost({ bomber: 20 }),
    redCost: calcSideCost({ bomber: 20 }),
  },
  mixed_strike_vs_mixed_strike: {
    group: "Swarm & Fleet",
    blue: "50 Mosq + 14 Bomb",
    red: "50 Mosq + 14 Bomb",
    blueCost: calcSideCost({ mosquito: 50, bomber: 14 }),
    redCost: calcSideCost({ mosquito: 50, bomber: 14 }),
  },
  fleet_vs_fleet: {
    group: "Swarm & Fleet",
    blue: "Giant + 50 Mosq + 14 Bomb",
    red: "Alien + 50 Mosq + 14 Bomb",
    blueCost: calcSideCost({ giant: 1, mosquito: 50, bomber: 14 }),
    redCost: calcSideCost({ giant: 1, mosquito: 50, bomber: 14 }),
  },
  carrier_vs_carrier: {
    group: "Swarm & Fleet",
    blue: "1 Carrier + 12 Mosq + 4 Bomb",
    red: "1 Carrier + 12 Mosq + 4 Bomb",
    blueCost: calcSideCost({ carrier: 1, mosquito: 12, bomber: 4 }),
    redCost: calcSideCost({ carrier: 1, mosquito: 12, bomber: 4 }),
  },
  giant_tender_vs_mixed_strike: {
    group: "Giant Duels",
    blue: "1 Giant + 1 Tender",
    red: "90 Mosq + 20 Bomb",
    blueCost: calcSideCost({ giant: 1, tender: 1 }),
    redCost: calcSideCost({ mosquito: 90, bomber: 20 }),
  },
  capital_warp_waves: {
    group: "Swarm & Fleet",
    blue: "1 Giant + 1 Cruis + 1 Carrier (+3×2)",
    red: "1 Alien Giant + 1 Cruis + 1 Carrier (+3×2)",
    blueCost: calcSideCost({ giant: 1, cruiser: 1, carrier: 1 }),
    redCost: calcSideCost({ giant: 1, cruiser: 1, carrier: 1 }),
  },
};

export interface ReworkPresetDropdownProps {
  value: string;
  onChange: (presetValue: string) => void;
}

export function ReworkPresetDropdown({ value, onChange }: ReworkPresetDropdownProps) {
  const [open, setOpen] = useState(false);
  const selectedId: ReworkPresetId =
    REWORK_PRESETS.find((id) => `rework:${id}` === value) ?? REWORK_PRESETS[0];
  const selectedIndex = REWORK_PRESETS.indexOf(selectedId);
  const [activeIndex, setActiveIndex] = useState(selectedIndex);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex);

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const selectPreset = (id: ReworkPresetId) => {
    onChange(`rework:${id}`);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (!open) {
          setActiveIndex(selectedIndex);
          setOpen(true);
        } else {
          setActiveIndex((prev) => (prev + 1) % REWORK_PRESETS.length);
        }
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!open) {
          setActiveIndex(selectedIndex);
          setOpen(true);
        } else {
          setActiveIndex((prev) => (prev - 1 + REWORK_PRESETS.length) % REWORK_PRESETS.length);
        }
        break;
      case "Home":
        if (open) {
          event.preventDefault();
          setActiveIndex(0);
        }
        break;
      case "End":
        if (open) {
          event.preventDefault();
          setActiveIndex(REWORK_PRESETS.length - 1);
        }
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (!open) {
          setActiveIndex(selectedIndex);
          setOpen(true);
        } else {
          selectPreset(REWORK_PRESETS[activeIndex]);
        }
        break;
      case "Escape":
        if (open) {
          event.preventDefault();
          setOpen(false);
          triggerRef.current?.focus();
        }
        break;
    }
  };

  const selectedMeta = REWORK_PRESET_META[selectedId];

  return (
    <div ref={containerRef} className="relative min-w-0">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
        Rework Phase 1 Presets
      </div>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Rework Phase 1 Presets"
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`mt-1 w-full min-w-0 flex items-center gap-2 bg-zinc-950 border rounded-lg px-2.5 py-1.5 text-xs font-mono cursor-pointer transition-colors focus:outline-none ${
          open ? "border-cyan-500 ring-1 ring-cyan-500/30" : "border-zinc-800 hover:border-zinc-700"
        }`}
      >
        <span className="flex-1 min-w-0 grid grid-cols-[1fr_auto_1fr] items-center gap-2 tabular-nums">
          <span className="text-cyan-300 text-right truncate font-medium">{selectedMeta.blue}</span>
          <span className="text-zinc-500 text-[10px] uppercase tracking-wider">vs</span>
          <span className="text-rose-300 text-left truncate font-medium">{selectedMeta.red}</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform duration-150 ${
            open ? "rotate-180 text-cyan-400" : ""
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Rework Phase 1 Presets"
          tabIndex={-1}
          onKeyDown={handleKeyDown}
          className="absolute bottom-full left-0 mb-1.5 z-50 w-max min-w-full max-w-[min(94vw,540px)] max-h-[min(65vh,500px)] overflow-y-auto rounded-xl border border-zinc-700/80 bg-zinc-950/95 backdrop-blur-sm shadow-2xl shadow-black/80"
        >
          <div className="sticky top-0 z-10 px-3 py-1.5 grid grid-cols-[44px_1fr_auto_1fr_44px] items-center gap-x-2.5 border-l-2 border-transparent border-b border-b-zinc-800 bg-zinc-950 text-[10px] font-mono font-semibold uppercase tracking-wider tabular-nums">
            <span className="text-right text-zinc-500">COST</span>
            <span className="text-right text-cyan-400">BLUE (T0)</span>
            <span className="text-zinc-600">VS</span>
            <span className="text-left text-rose-400">RED (T1)</span>
            <span className="text-left text-zinc-500">COST</span>
          </div>
          {REWORK_PRESET_GROUPS.map((groupName) => {
            const items = REWORK_PRESETS.filter((id) => REWORK_PRESET_META[id].group === groupName);
            return (
              <div key={groupName} className="not-first:mt-0.5">
                <div className="px-3 py-1 text-[10px] font-mono font-semibold uppercase tracking-widest text-zinc-500 bg-zinc-900/85 border-y border-zinc-800/80">
                  {groupName}
                </div>
                <div className="divide-y divide-zinc-800/40">
                  {items.map((id) => {
                    const index = REWORK_PRESETS.indexOf(id);
                    const meta = REWORK_PRESET_META[id];
                    const isSelected = id === selectedId;
                    const isHighlighted = index === activeIndex;
                    return (
                      <button
                        key={id}
                        ref={(el) => {
                          optionRefs.current[index] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-preset-id={`rework:${id}`}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => selectPreset(id)}
                        className={`w-full px-3 py-1.5 grid grid-cols-[44px_1fr_auto_1fr_44px] items-center gap-x-2.5 text-xs font-mono tabular-nums cursor-pointer border-l-2 transition-colors ${
                          isSelected
                            ? "border-cyan-400 bg-cyan-500/12"
                            : isHighlighted
                              ? "border-zinc-500 bg-zinc-800/70"
                              : "border-transparent hover:bg-zinc-900/70"
                        }`}
                      >
                        <span
                          className={`text-right text-[11px] ${
                            isSelected ? "text-zinc-300" : "text-zinc-500"
                          }`}
                        >
                          {formatFleetCost(meta.blueCost)}
                        </span>
                        <span
                          className={`text-right whitespace-nowrap ${
                            isSelected ? "text-cyan-200 font-semibold" : "text-cyan-300"
                          }`}
                        >
                          {meta.blue}
                        </span>
                        <span className="text-zinc-600 text-[10px] uppercase tracking-wider">
                          vs
                        </span>
                        <span
                          className={`text-left whitespace-nowrap ${
                            isSelected ? "text-rose-200 font-semibold" : "text-rose-300"
                          }`}
                        >
                          {meta.red}
                        </span>
                        <span
                          className={`text-left text-[11px] ${
                            isSelected ? "text-zinc-300" : "text-zinc-500"
                          }`}
                        >
                          {formatFleetCost(meta.redCost)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <div className="sticky bottom-0 z-10 px-3 py-1.5 border-t border-zinc-800 bg-zinc-950 text-[10px] font-mono text-zinc-500 text-center whitespace-nowrap">
            Mosq = 80 · Bomb = 180 · Corv = 750 · Frig = 2.4k · Cruis = 6k · Giant = 18k &nbsp;|&nbsp; Color = team (T0 / T1)
          </div>
        </div>
      )}
    </div>
  );
}
