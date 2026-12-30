import { ChevronDown } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { REWORK_PRESETS, type ReworkPresetId } from "../../engine/reworkPresets";

export interface ReworkPresetMeta {
  id: ReworkPresetId;
  group:
    | "Giant Duels"
    | "Commander Drills"
    | "Cruiser Tests"
    | "Frigate Tests"
    | "Corvette Tests"
    | "Swarm & Fleet";
  blue: string;
  red: string;
}

export const REWORK_PRESET_GROUPS: readonly ReworkPresetMeta["group"][] = [
  "Giant Duels",
  "Commander Drills",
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
  },
  giant_vs_100_mosquitoes: {
    group: "Giant Duels",
    blue: "1 Giant",
    red: "100 Mosq",
  },
  giant_vs_200_mosquitoes: {
    group: "Giant Duels",
    blue: "1 Giant",
    red: "200 Mosq",
  },
  giant_vs_20_bombers: {
    group: "Giant Duels",
    blue: "1 Giant",
    red: "18 Bomb",
  },
  giant_vs_mixed_strike: {
    group: "Giant Duels",
    blue: "1 Giant",
    red: "90 Mosq + 16 Bomb",
  },
  alien_vs_100_mosquitoes: {
    group: "Giant Duels",
    blue: "1 Alien Giant",
    red: "100 Mosq",
  },
  alien_vs_200_mosquitoes: {
    group: "Giant Duels",
    blue: "1 Alien Giant",
    red: "200 Mosq",
  },
  alien_vs_20_bombers: {
    group: "Giant Duels",
    blue: "1 Alien Giant",
    red: "31 Bomb",
  },
  alien_vs_mixed_strike: {
    group: "Giant Duels",
    blue: "1 Alien Giant",
    red: "90 Mosq + 22 Bomb",
  },
  cruiser_vs_cruiser: {
    group: "Cruiser Tests",
    blue: "2 Cruis",
    red: "2 Cruis",
  },
  cruisers_vs_frigates: {
    group: "Cruiser Tests",
    blue: "2 Cruis",
    red: "5 Frig",
  },
  fleet_line_battle: {
    group: "Cruiser Tests",
    blue: "1G + 1Cr + 2F + 3C",
    red: "1G + 1Cr + 2F + 3C",
  },
  frigate_vs_frigate: {
    group: "Frigate Tests",
    blue: "4 Frig",
    red: "4 Frig",
  },
  frigates_vs_corvettes: {
    group: "Frigate Tests",
    blue: "2 Frig",
    red: "6 Corvettes",
  },
  giant_frigate_vs_giant_frigate: {
    group: "Frigate Tests",
    blue: "1 Giant + 2 Frig",
    red: "1 Alien Giant + 2 Frig",
  },
  corvette_vs_corvette: {
    group: "Corvette Tests",
    blue: "6 Corvettes",
    red: "6 Corvettes",
  },
  corvettes_vs_80_mosquitoes: {
    group: "Corvette Tests",
    blue: "6 Corvettes",
    red: "80 Mosq",
  },
  corvettes_vs_16_bombers: {
    group: "Corvette Tests",
    blue: "4 Corvettes",
    red: "16 Bomb",
  },
  giant_escort_vs_mixed_strike: {
    group: "Corvette Tests",
    blue: "1 Giant + 3 Corvettes",
    red: "130 Mosq + 36 Bomb",
  },
  mosquito_vs_mosquito: {
    group: "Swarm & Fleet",
    blue: "50 Mosq",
    red: "50 Mosq",
  },
  mosquito_warp_waves: {
    group: "Swarm & Fleet",
    blue: "300 Mosq (+4×100)",
    red: "300 Mosq (+4×100)",
  },
  bomber_vs_bomber: {
    group: "Swarm & Fleet",
    blue: "20 Bomb",
    red: "20 Bomb",
  },
  mixed_strike_vs_mixed_strike: {
    group: "Swarm & Fleet",
    blue: "50 Mosq + 14 Bomb",
    red: "50 Mosq + 14 Bomb",
  },
  fleet_vs_fleet: {
    group: "Swarm & Fleet",
    blue: "Giant + 50 Mosq + 14 Bomb",
    red: "Alien + 50 Mosq + 14 Bomb",
  },
  carrier_vs_carrier: {
    group: "Swarm & Fleet",
    blue: "1 Carrier + 12 Mosq + 4 Bomb",
    red: "1 Carrier + 12 Mosq + 4 Bomb",
  },
  giant_tender_vs_mixed_strike: {
    group: "Giant Duels",
    blue: "1 Giant + 1 Tender",
    red: "90 Mosq + 20 Bomb",
  },
  capital_warp_waves: {
    group: "Swarm & Fleet",
    blue: "1 Giant + 1 Cruis + 1 Carrier + 12 Mosq + 4 Bomb (+3×2)",
    red: "1 Alien Giant + 1 Cruis + 1 Carrier + 12 Mosq + 4 Bomb (+3×2)",
  },
  dreadnought_armada_vs_carrier_swarm: {
    group: "Swarm & Fleet",
    blue: "3G + 1 Tender + 1 Carrier + 4 Cr + 6F + 8C + 142 Mosq + 40 Bomb",
    red: "1G + 3 Carriers + 2 Cr + 4F + 6C + 192 Mosq + 52 Bomb",
  },
  alien_siege_vs_human_relief_waves: {
    group: "Swarm & Fleet",
    blue: "2G + 1 Tender + 2 Carriers + 3 Cr + 6F + 8C + 124 Mosq + 34 Bomb (+3×30)",
    red: "3G + 2 Carriers + 4 Cr + 6F + 4C + 172 Mosq + 48 Bomb",
  },
  twin_carrier_taskforce_vs_mosquito_tempest: {
    group: "Swarm & Fleet",
    blue: "2G + 2 Carriers + 3 Cr + 6F + 10C + 104 Mosq + 31 Bomb",
    red: "1G + 2 Carriers + 2 Cr + 2F + 255 Mosq + 56 Bomb (+2×40)",
  },
  drill_cruiser_frigate_2_3: {
    group: "Commander Drills",
    blue: "2 Cr + 3 F",
    red: "2 Cr + 3 F",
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
          className="absolute bottom-full left-0 mb-1.5 z-50 w-max min-w-full max-w-[min(96vw,1360px)] max-h-[min(65vh,500px)] overflow-y-auto overflow-x-auto rounded-xl border border-zinc-700/80 bg-zinc-950/95 backdrop-blur-sm shadow-2xl shadow-black/80"
        >
          <div className="sticky top-0 z-10 px-3 py-1.5 grid grid-cols-[296px_1fr_auto_1fr] items-center gap-x-3 border-l-2 border-transparent border-b border-b-zinc-800 bg-zinc-950 text-[10px] font-mono font-semibold uppercase tracking-wider tabular-nums">
            <span className="text-left text-zinc-500">SCENARIO</span>
            <span className="text-right text-cyan-400">BLUE (T0)</span>
            <span className="text-zinc-600">VS</span>
            <span className="text-left text-rose-400">RED (T1)</span>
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
                        className={`w-full px-3 py-1.5 grid grid-cols-[296px_1fr_auto_1fr] items-center gap-x-3 text-xs font-mono tabular-nums cursor-pointer border-l-2 transition-colors ${
                          isSelected
                            ? "border-cyan-400 bg-cyan-500/12"
                            : isHighlighted
                              ? "border-zinc-500 bg-zinc-800/70"
                              : "border-transparent hover:bg-zinc-900/70"
                        }`}
                      >
                        <span
                          className={`text-left text-[11px] whitespace-nowrap ${
                            isSelected ? "text-slate-300" : "text-slate-500"
                          }`}
                        >
                          {id}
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
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <div className="sticky bottom-0 z-10 px-3 py-1.5 border-t border-zinc-800 bg-zinc-950 text-[10px] font-mono text-zinc-500 text-center whitespace-nowrap">
            Color = team (T0 / T1)
          </div>
        </div>
      )}
    </div>
  );
}
