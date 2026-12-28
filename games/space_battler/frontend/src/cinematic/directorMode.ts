/**
 * Decoupled "Director Mode" contract for cinematic space_battler runs.
 * "Not a puppeteer, a good director": keeps real physics/AI intact and only
 * emits optional, temporary nudges (timeScale, salvo hold/release, cooldown
 * reset) on specific cue ticks. Returns neutral defaults when disabled.
 */

export type DirectorAction =
  | "hold_heavy_salvo"
  | "release_salvo"
  | "reset_cooldowns"
  | "time_scale"
  | "camera_cue";

export interface DirectorDirective {
  id: string;
  startTick: number;
  endTick: number;
  action: DirectorAction;
  targetTeam?: 0 | 1 | "both";
  factor?: number;
  note?: string;
}

export interface DirectorState {
  enabled: boolean;
  timeScale: number;
  holdHeavySalvoTeam0: boolean;
  holdHeavySalvoTeam1: boolean;
  resetCooldownTeam0: boolean;
  resetCooldownTeam1: boolean;
  activeIds: string[];
}

export const NEUTRAL_DIRECTOR_STATE: DirectorState = {
  enabled: false,
  timeScale: 1.0,
  holdHeavySalvoTeam0: false,
  holdHeavySalvoTeam1: false,
  resetCooldownTeam0: false,
  resetCooldownTeam1: false,
  activeIds: [],
};

/**
 * Starter Director Mode plan for the 34s push_up_techno demo (10s..44s @ 60 Hz).
 * Drop hits at 23s (tick 1380).
 */
export const GIANT_VS_GIANT_PUSH_UP_DIRECTOR: DirectorDirective[] = [
  {
    id: "buildup_hold_salvo",
    startTick: 1200,
    endTick: 1379,
    action: "hold_heavy_salvo",
    targetTeam: "both",
    note: "Hold main-caliber salvos briefly so both Giants unleash on the drop.",
  },
  {
    id: "buildup_slowmo",
    startTick: 1200,
    endTick: 1379,
    action: "time_scale",
    factor: 0.65,
    note: "Subtle pre-drop slow-mo tension.",
  },
  {
    id: "drop_sync_reset",
    startTick: 1380,
    endTick: 1382,
    action: "reset_cooldowns",
    targetTeam: "both",
    note: "One-shot cooldown reset right on the 23s drop for a synchronized salvo.",
  },
  {
    id: "drop_release",
    startTick: 1380,
    endTick: 1410,
    action: "release_salvo",
    targetTeam: "both",
    note: "Release held salvos immediately at impact.",
  },
  {
    id: "peak_drop_sync",
    startTick: 1680,
    endTick: 1682,
    action: "reset_cooldowns",
    targetTeam: "both",
    note: "Second synchronized salvo on entry into the full drop section (28s, energy 0.905).",
  },
  {
    id: "finale_breath",
    startTick: 2160,
    endTick: 2640,
    action: "time_scale",
    factor: 0.9,
    note: "Slight slow-down during the final pull-back.",
  },
];

/**
 * Pure deterministic evaluator. Safe to call every tick even when disabled.
 */
export function evaluateDirector(
  directives: readonly DirectorDirective[],
  tick: number,
  enabled: boolean,
): DirectorState {
  if (!enabled) return NEUTRAL_DIRECTOR_STATE;

  let timeScale = 1.0;
  let hold0 = false;
  let hold1 = false;
  let reset0 = false;
  let reset1 = false;
  const activeIds: string[] = [];

  for (const d of directives) {
    if (tick < d.startTick || tick > d.endTick) continue;
    activeIds.push(d.id);

    const hits0 = d.targetTeam === undefined || d.targetTeam === "both" || d.targetTeam === 0;
    const hits1 = d.targetTeam === undefined || d.targetTeam === "both" || d.targetTeam === 1;

    if (d.action === "time_scale" && typeof d.factor === "number") {
      timeScale = d.factor;
    } else if (d.action === "hold_heavy_salvo") {
      if (hits0) hold0 = true;
      if (hits1) hold1 = true;
    } else if (d.action === "release_salvo") {
      if (hits0) hold0 = false;
      if (hits1) hold1 = false;
    } else if (d.action === "reset_cooldowns") {
      if (hits0) reset0 = true;
      if (hits1) reset1 = true;
    }
  }

  return {
    enabled: true,
    timeScale,
    holdHeavySalvoTeam0: hold0,
    holdHeavySalvoTeam1: hold1,
    resetCooldownTeam0: reset0,
    resetCooldownTeam1: reset1,
    activeIds,
  };
}
