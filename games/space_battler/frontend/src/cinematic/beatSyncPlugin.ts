/**
 * Optional, decoupled cinematic beat-sync evaluator for space_battler.
 * Zero simulation dependencies — reads only static cue/beat data and
 * returns camera & visual FX offsets when explicitly enabled.
 */

export interface CinematicCameraCue {
  mode: "pair_fit" | "focus_ship";
  target?: "team0_flagship" | "team1_flagship";
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export interface CinematicFxCue {
  timeScale: number;
  shakeGain: number;
  glowPulse: number;
  beatPulse?: boolean;
  hitImpulse?: number;
}

export interface CinematicCue {
  id: string;
  startSec: number;
  endSec: number;
  camera: CinematicCameraCue;
  fx: CinematicFxCue;
}

export interface CinematicTimeline {
  id: string;
  preset: string;
  seed: number;
  bpm: number;
  dropSec: number;
  windowStartSec: number;
  windowEndSec: number;
  cues: CinematicCue[];
}

export interface BeatSyncFrame {
  active: boolean;
  cueId: string;
  camera: CinematicCameraCue;
  timeScale: number;
  shakeX: number;
  shakeY: number;
  glowPulse: number;
  beatFlash: number;
  dropFlash: number;
}

export const GIANT_VS_GIANT_PUSH_UP_DEMO: CinematicTimeline = {
  id: "giant_vs_giant_push_up_demo",
  preset: "giant_vs_giant",
  seed: 42,
  bpm: 161.5,
  dropSec: 23,
  windowStartSec: 10,
  windowEndSec: 44,
  cues: [
    {
      id: "approach_wide",
      startSec: 10,
      endSec: 20,
      camera: { mode: "pair_fit", zoom: 0.24, offsetX: 0, offsetY: 0 },
      fx: { timeScale: 1.0, shakeGain: 0.0, glowPulse: 0.18 },
    },
    {
      id: "buildup_anticipation",
      startSec: 20,
      endSec: 23,
      camera: {
        mode: "focus_ship",
        target: "team0_flagship",
        zoom: 0.44,
        offsetX: 120,
        offsetY: 0,
      },
      fx: { timeScale: 0.65, shakeGain: 0.12, glowPulse: 0.45 },
    },
    {
      id: "drop_impact",
      startSec: 23,
      endSec: 28,
      camera: { mode: "pair_fit", zoom: 0.34, offsetX: 0, offsetY: 0 },
      fx: {
        timeScale: 1.0,
        shakeGain: 0.85,
        glowPulse: 0.9,
        beatPulse: true,
        hitImpulse: 1.0,
      },
    },
    {
      id: "drop_alien_counter",
      startSec: 28,
      endSec: 36,
      camera: {
        mode: "focus_ship",
        target: "team1_flagship",
        zoom: 0.42,
        offsetX: -120,
        offsetY: 0,
      },
      fx: { timeScale: 1.0, shakeGain: 0.65, glowPulse: 0.78, beatPulse: true },
    },
    {
      id: "drop_finale_pullback",
      startSec: 36,
      endSec: 44,
      camera: { mode: "pair_fit", zoom: 0.27, offsetX: 0, offsetY: 0 },
      fx: { timeScale: 0.9, shakeGain: 0.45, glowPulse: 0.65, beatPulse: true },
    },
  ],
};

function findActiveCue(timeline: CinematicTimeline, trackSec: number): CinematicCue {
  for (const cue of timeline.cues) {
    if (trackSec >= cue.startSec && trackSec < cue.endSec) return cue;
  }
  return timeline.cues[timeline.cues.length - 1];
}

/**
 * Evaluate beat-synced camera and subtle visual FX for a given track timestamp.
 * Uses smooth damped sinusoidal shake (never harsh per-frame random jitter).
 */
export function evaluateBeatSync(
  timeline: CinematicTimeline,
  trackSec: number,
  enabled: boolean,
): BeatSyncFrame {
  const cue = findActiveCue(timeline, trackSec);
  if (!enabled) {
    return {
      active: false,
      cueId: cue.id,
      camera: cue.camera,
      timeScale: 1.0,
      shakeX: 0,
      shakeY: 0,
      glowPulse: 0,
      beatFlash: 0,
      dropFlash: 0,
    };
  }

  const beatSec = 60 / timeline.bpm;
  const beatPhase = (((trackSec % beatSec) + beatSec) % beatSec) / beatSec;
  const beatFlash = Math.max(0, 1 - beatPhase * 2.4) ** 2;

  const dropDist = Math.abs(trackSec - timeline.dropSec);
  const dropFlash = dropDist < 0.35 ? (1 - dropDist / 0.35) * 0.14 : 0;

  const shakeAmp = 6.5 * cue.fx.shakeGain * beatFlash;
  const shakeX = Math.sin(trackSec * 31) * shakeAmp;
  const shakeY = Math.cos(trackSec * 27) * shakeAmp * 0.7;
  const glowPulse = Math.min(1, cue.fx.glowPulse + (cue.fx.beatPulse ? beatFlash * 0.35 : 0));

  return {
    active: true,
    cueId: cue.id,
    camera: cue.camera,
    timeScale: cue.fx.timeScale,
    shakeX,
    shakeY,
    glowPulse,
    beatFlash,
    dropFlash,
  };
}
