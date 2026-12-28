# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "librosa>=0.10.2",
#   "numpy>=1.26",
#   "soundfile>=0.12.1",
# ]
# ///
"""Static beat, RMS energy, drop, and section analyzer for space_battler cinematics."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import librosa
import numpy as np

DEFAULT_TICK_RATE = 60
DEFAULT_SR = 22050
HOP_LENGTH = 512


def compute_energy_curve(y: np.ndarray, sr: int, step_sec: float = 1.0) -> list[float]:
    """Compute normalized RMS energy sampled at fixed intervals."""
    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=HOP_LENGTH)[0]
    times = librosa.frames_to_time(np.arange(len(rms)), sr=sr, hop_length=HOP_LENGTH)
    duration = float(librosa.get_duration(y=y, sr=sr))
    bucket_count = max(1, int(np.ceil(duration / step_sec)))

    raw = np.zeros(bucket_count, dtype=np.float64)
    for i in range(bucket_count):
        start = i * step_sec
        end = start + step_sec
        mask = (times >= start) & (times < end)
        if np.any(mask):
            raw[i] = float(np.mean(rms[mask]))

    peak = float(np.max(raw))
    if peak <= 0.0:
        return [0.0] * bucket_count
    return [round(float(v / peak), 4) for v in raw]


def detect_drops(
    energy: list[float],
    tick_rate: int,
    jump_threshold: float = 0.22,
    high_floor: float = 0.62,
    cooldown_sec: int = 12,
) -> list[dict[str, Any]]:
    """Find timestamps where sustained energy jumps sharply into a loud section."""
    drops: list[dict[str, Any]] = []
    last_drop = -cooldown_sec

    for sec in range(4, len(energy) - 2):
        if sec - last_drop < cooldown_sec:
            continue
        before = float(np.mean(energy[sec - 4 : sec]))
        after = float(np.mean(energy[sec : sec + 3]))
        delta = after - before
        if delta < jump_threshold or after < high_floor:
            continue
        drops.append(
            {
                "timeSec": sec,
                "tick": sec * tick_rate,
                "deltaEnergy": round(delta, 3),
                "level": round(after, 3),
            }
        )
        last_drop = sec
    return drops


def classify_sections(energy: list[float], tick_rate: int, window_sec: int = 4) -> list[dict[str, Any]]:
    """Partition the track into coarse cinematic sections using energy quantiles."""
    if not energy:
        return []

    low_cut = float(np.quantile(energy, 0.30))
    high_cut = float(np.quantile(energy, 0.68))

    labels: list[tuple[int, int, str, float]] = []
    for start in range(0, len(energy), window_sec):
        end = min(len(energy), start + window_sec)
        avg = float(np.mean(energy[start:end]))
        if start == 0 and avg < high_cut:
            kind = "intro"
        elif end == len(energy) and avg < high_cut:
            kind = "outro"
        elif avg >= high_cut:
            kind = "drop"
        elif avg <= low_cut:
            kind = "breakdown"
        else:
            kind = "buildup"
        labels.append((start, end, kind, avg))

    # Merge adjacent windows with the same label.
    merged: list[dict[str, Any]] = []
    for start, end, kind, avg in labels:
        if merged and merged[-1]["kind"] == kind:
            prev = merged[-1]
            prev_dur = prev["endSec"] - prev["startSec"]
            cur_dur = end - start
            prev["endSec"] = end
            prev["endTick"] = end * tick_rate
            prev["avgEnergy"] = round(
                (prev["avgEnergy"] * prev_dur + avg * cur_dur) / (prev_dur + cur_dur), 3
            )
            continue
        merged.append(
            {
                "kind": kind,
                "startSec": start,
                "endSec": end,
                "startTick": start * tick_rate,
                "endTick": end * tick_rate,
                "avgEnergy": round(avg, 3),
            }
        )
    return merged


def analyze_track(audio_path: Path, slug: str, tick_rate: int = DEFAULT_TICK_RATE) -> dict[str, Any]:
    """Analyze a WAV file and return a JSON-serializable beat map."""
    if not audio_path.exists():
        raise SystemExit(f"Audio file not found: {audio_path}")

    y, sr = librosa.load(str(audio_path), sr=DEFAULT_SR, mono=True)
    duration = round(float(librosa.get_duration(y=y, sr=sr)), 3)

    tempo_arr, beat_frames = librosa.beat.beat_track(y=y, sr=sr, hop_length=HOP_LENGTH)
    bpm = round(float(np.atleast_1d(tempo_arr)[0]), 2)
    beat_times = [round(float(t), 3) for t in librosa.frames_to_time(beat_frames, sr=sr, hop_length=HOP_LENGTH)]
    beat_ticks = [round(t * tick_rate) for t in beat_times]

    energy = compute_energy_curve(y, sr, step_sec=1.0)
    drops = detect_drops(energy, tick_rate=tick_rate)
    sections = classify_sections(energy, tick_rate=tick_rate)

    return {
        "schemaVersion": 1,
        "slug": slug,
        "durationSec": duration,
        "tickRate": tick_rate,
        "bpm": bpm,
        "beatCount": len(beat_times),
        "recommendedPresets": {
            "primary": "giant_vs_giant",
            "alternates": ["giant_vs_mixed_strike", "fleet_line_battle"],
        },
        "drops": drops,
        "sections": sections,
        "energyPerSec": energy,
        "beatTimesSec": beat_times,
        "beatTicks": beat_ticks,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", type=Path, help="Input WAV audio file")
    parser.add_argument("--slug", required=True, help="Track identifier for metadata")
    parser.add_argument("--out", type=Path, required=True, help="Output JSON path")
    parser.add_argument("--tick-rate", type=int, default=DEFAULT_TICK_RATE, help="Sim tick rate (default: 60)")
    args = parser.parse_args(argv)

    data = analyze_track(args.audio, args.slug, tick_rate=args.tick_rate)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(
        f"Wrote {args.out}: bpm={data['bpm']}, duration={data['durationSec']}s, "
        f"beats={data['beatCount']}, drops={len(data['drops'])}, sections={len(data['sections'])}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
