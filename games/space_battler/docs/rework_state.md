# Space Battler Rework — Phase 1 State

Branch: `feat/space-battler-rework-p1` · HEAD: `da0b0aa`

## Completed (Phase 1 Vertical Slice + Polish)

- **Architecture invariants:** `Float64` deterministic worker, `FIXED_STEP = 1/60`, `Float32` snapshots, `OffscreenCanvas` sprite baking, strictly 2D collisions, flat `TurretPool = 32768`, `DEFAULT_ARENA_RADIUS = 7000`, `MIN_CAMERA_ZOOM = 0.025`, `MAX_CAMERA_ZOOM = 8.0`.
- **Damage & ballistics:** 8-sector armor (`directionalSurfaceRadius` dynamic shield → ellipse hull), 5 subsystems + dynamic `repairCap` + death-spiral caps, `railgun` `penBudget`, `AP` `unarmedPierces`, shared `HE`/torpedo AoE using **surface distance** (`3928fb4`), universal **surface-relative weapon range** for all ships (`f6bded3`).
- **Hulls & visuals:** stepped brutalist `human_obereg_giant` (`human_v2_heavy_slab`, `d20b53f`) & `alien_monolith_giant` (`alien_v1_monolith_base`, `be25868`), legacy stern plumes suppressed, grouped range overlays + bottom-right legend (`text-[15px]`), `#<ship.id>` Copy chip.
- **Weapons & AI:** `HUMAN_SUPPRESSION_FLAK` (6 turrets, `range: 1550`, `cd: 0.22`, `damage: 2`, `spread: 0.095`, `blastRadius: 48`, `missileDamage: 28`, `a6ab774`), `HUMAN_FLAK_PD` (`range: 1100`, `lifetime: 0.9`, `cd: 0.9`), bow-arc approach (`1.10×` standoff), Alien nose-locked reverse (`0.58`), `PARALLEL_WINGS_PER_WAVE = 3`, `WING_WAVE_DELAY = 0.5`.
- **Tests:** `fleetBuilder.test.ts` & `fleetBuilderMatchups.test.ts` updated to Phase 1 UI (`fb4646d`, 49/49 passed).

## Current 5-Preset Balance Snapshot

`empty_void` · `configureArena(7000)` · `180 s` cap · commit `da0b0aa`

| Preset | Seed(s) | Result | Notes |
|---|---|---|---|
| `giant_vs_giant` | `42` | Giant wins `121.7s` | `39.9% HP` remaining |
| `giant_vs_100_mosquitoes` | `42` | Giant wins `83.8s` | `96.4% HP` remaining |
| `giant_vs_200_mosquitoes` | `42` | Giant wins `135.2s` | `84.3% HP` remaining |
| `giant_vs_20_bombers` | `42` | Giant wins `96.8s` | `91.8% HP` remaining |
| `giant_vs_mixed_strike` (`150M + 28B = 178`) | `1, 7, 19, 42, 99` | **3 Giant / 2 Strike / 0 Draw** | `s1`: G `143.5s` (`30.3%`), `s7`: S `70.0s`, `s19`: S `47.5s`, `s42`: G `98.0s` (`80.5%`), `s99`: G `89.6s` (`79.1%`) |

## Known Gaps / Tech Debt

- 4 legacy echelon-stagger tests failing in `npm run test:fast` (`renderingAndCamera.test.ts` (1), `simulation.test.ts` (3)) — still assert old `WING_WAVE_DELAY = 1.7s` (`102` frames) and single-wing launch.
- Alien Giant lacks a doctrinal equivalent to `HUMAN_SUPPRESSION_FLAK` (needed for mirrored `human swarm vs alien giant` presets).
- 16 pre-existing React warnings in `oxlint` (`0` errors).

## Next Recommended Steps

1. Add Alien long-range pulse/intercept PD array (symmetry for reversed matchups).
2. Fix or scope the 4 legacy echelon-stagger tests.
3. Decide next vertical slice: **intermediate ship classes** (corvette / frigate / cruiser / destroyer) OR **Phase 2 Alien exotic weapons** (reframed Graviton beam/singularity pulse vs armor + `mainEngines`/`thrusters` with no turn-rate debuff; Quark disruptor vs shields + `reactor`).
