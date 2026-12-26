# Space Battler — Cinematic Beat-Sync Pipeline

Deterministic pipeline for turning a reference music track into a lightweight JSON beat map (`beatTimesSec`, `beatTicks`, `drops`, `sections`, `energyPerSec`) that can drive camera choreography and visual effects in `space_battler` without committing copyrighted audio.

## Folder Layout

```text
games/space_battler/tools/cinematic/
  README.md                 # This guide
  fetch_audio.py            # Downloads audio via yt-dlp/uvx into scratch/cinematic_audio/
  analyze_beats.py          # Static librosa analyzer -> maps/<slug>.json
  maps/
    the_chant_rekkt.json    # Committed beat map (metadata + timings only)

scratch/cinematic_audio/    # Git-ignored raw WAV cache (delete after analysis when desired)
```

## Quick Start (Windows PowerShell)

```powershell
$env:PYTHONUTF8=1

# 1. Fetch audio into git-ignored scratch storage
uv run games/space_battler/tools/cinematic/fetch_audio.py `
  "https://music.youtube.com/watch?v=Cu2-t2jNpTY" `
  --slug the_chant_rekkt

# 2. Analyze beats, energy curve, drops, and sections (PEP 723 auto-deps via uv)
uv run games/space_battler/tools/cinematic/analyze_beats.py `
  scratch/cinematic_audio/the_chant_rekkt.wav `
  --slug the_chant_rekkt `
  --out games/space_battler/tools/cinematic/maps/the_chant_rekkt.json
```

When finished reviewing the audio locally, remove the raw file:

```powershell
Remove-Item scratch/cinematic_audio/the_chant_rekkt.wav
```

## Mapping to `space_battler` Presets

- **First target (`primary`)**: `giant_vs_giant` — clean 1v1 silhouette so every beat-synced camera cut, shield pulse, and main-caliber salvo reads clearly.
- **Next candidates (`alternates`)**:
  - `giant_vs_mixed_strike` — dramatic swarm build-up and torpedo waves on drops.
  - `fleet_line_battle` — wide tactical shots on breakdowns, tight muzzle/salvo cuts on drops.

## Two-Step Integration Plan (after Perf Waves 2–4)

1. **Level 1 (Render + Camera only, zero sim changes)**:
   - Drive subtle `camShake`, shield/engine glow pulse, and slow-mo/zoom cues from `beatTicks`, `drops`, and `sections`.
   - Load the user's local audio file in the browser via Web Audio API (no copyrighted audio stored in git).
2. **Level 2 (Director Timeline)**:
   - Bind deterministic scenario triggers (warp reinforcement waves, broadside focus cues, breakdown slow-mo) to `startTick`/`endTick` under a fixed `seed`.
