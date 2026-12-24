# Space Battler Rework — Phase 1 State

Branch: `feat/space-battler-rework-p1` · HEAD: `17bb527`

## Completed (Phase 1 Vertical Slice + Polish)

- **Architecture invariants:** `Float64` deterministic worker, `FIXED_STEP = 1/60`, `Float32` snapshots, `OffscreenCanvas` sprite baking, strictly 2D collisions, flat `TurretPool = 32768`, `DEFAULT_ARENA_RADIUS = 7000`, `MIN_CAMERA_ZOOM = 0.025`, `MAX_CAMERA_ZOOM = 8.0`.
- **Damage & ballistics:** 8-sector armor (`directionalSurfaceRadius` dynamic shield → ellipse hull), 5 subsystems + dynamic `repairCap` + death-spiral caps, `railgun` `penBudget`, `AP` `unarmedPierces`, shared `HE`/torpedo AoE using **surface distance** (`3928fb4`), universal **surface-relative weapon range** for all ships (`f6bded3`).
- **Hulls & visuals:** stepped brutalist `human_obereg_giant` (`human_v2_heavy_slab`, `d20b53f`) & `alien_monolith_giant` (`alien_v1_monolith_base`, `be25868`), legacy stern plumes suppressed, grouped range overlays + bottom-right legend (`text-[15px]`), `#<ship.id>` Copy chip.
- **Weapons & AI:** `HUMAN_SUPPRESSION_FLAK` (6 turrets, `range: 1550`, `cd: 0.22`, `damage: 2`, `spread: 0.095`, `blastRadius: 48`, `missileDamage: 28`, `a6ab774`), `HUMAN_FLAK_PD` (`range: 1100`, `lifetime: 0.9`, `cd: 0.9`), bow-arc approach (`1.10×` standoff), Alien nose-locked reverse (`0.58`), `PARALLEL_WINGS_PER_WAVE = 3`, `WING_WAVE_DELAY = 0.5`.
- **Alien PD & mirrored presets (`c73fe1a`, `46040c7`):**
  - `c73fe1a`: added `ALIEN_PULSE_PD` (6 turrets, 3 port / 3 starboard, `range: 1520`, `tracking: 6.4`, `spread: 0.05`, `blastRadius: 34`, `damage: 3`, `cd: 0.26`, `lifetime: 1.0`, `projectileSpeed: 2000`; `alien_monolith_giant` total `48 → 54` turrets).
  - `46040c7`: added 4 mirrored Alien presets (`alien_vs_100_mosquitoes`, `alien_vs_200_mosquitoes`, `alien_vs_20_bombers`, `alien_vs_mixed_strike` with exact mirrored `150M + 28B` counts; defender Giant is always `team: 0`, attackers `team: 1`) and fixed the root cause of Alien PD dominance:
    - Root cause: `point_defense` weapons with `projectileSpeed <= 0` (`pointDefenseMode === "laser"`) in `shipWeaponSystem.ts` bypass `weapon.damage` and `weapon.cooldown` and fire a hardcoded `110 DPS` hitscan beam (`24 × 110 = 2,640 DPS`, ~18.5× Human PD).
    - Fix (no change to `shipWeaponSystem.ts`): `ALIEN_LASER_PD` switched to `projectileSpeed: 2200`, `damage: 1`, `cooldown: 0.7`; `ALIEN_PULSE_PD.flak.missileDamage`: `28 → 4`.
- **Tests (`fb4646d`, `0858417`, `17bb527`):** `fleetBuilder.test.ts` & `fleetBuilderMatchups.test.ts` updated to Phase 1 UI (49/49 passed); `0858417` fixed 4 legacy echelon-stagger tests (`renderingAndCamera.test.ts` (1), `simulation.test.ts` (3)) to match `PARALLEL_WINGS_PER_WAVE = 3` and `WING_WAVE_DELAY = 0.5s` (`30` frames); `17bb527` scoped mosquito standoff in `fighterMissionSystem.ts` to the `isMosquito` hull and updated the Triple Threat test.
  - `npm run test:fast`: **100% green (912 passed, 0 failed)**.
  - `simulation.test.ts` heavy suite: **131/131 passed**.

## Current 9-Preset Balance Snapshot

Reproduce via the single unified CLI: `npm run bench:rework` (stress bench: `npm run bench:rework -- --preset stress`).

`empty_void` · `configureArena(7000)` · `180 s` cap · commit `46040c7`

| Preset | Seed(s) | Result | Notes |
|---|---|---|---|
| `giant_vs_giant` | `42` | Human Giant wins `121.7s` | `39.9% HP` remaining (`AR 87.4% HU 19.3%`) |
| `giant_vs_100_mosquitoes` | `42` | Giant wins `83.8s` | `96.4% HP` remaining |
| `giant_vs_200_mosquitoes` | `42` | Giant wins `135.2s` | `84.3% HP` remaining |
| `giant_vs_20_bombers` | `42` | Giant wins `96.8s` | `91.8% HP` remaining |
| `giant_vs_mixed_strike` (`150M + 28B = 178`) | `1, 7, 19, 42, 99` | **3 Giant / 2 Strike / 0 Timeout** | `s1`: G `143.5s` (`30.3%`), `s7`: S `70.0s`, `s19`: S `47.5s`, `s42`: G `98.0s` (`80.5%`), `s99`: G `89.6s` (`79.1%`) |
| `alien_vs_100_mosquitoes` | `42` | Alien wins `112.8s` | `SH 100%` |
| `alien_vs_200_mosquitoes` | `42` | Timeout `180.0s` | `15/200` left, `SH 97.4%` |
| `alien_vs_20_bombers` | `42` | Alien wins `39.9s` | `SH 0%`, `AR 77.2%`, `HU 100%` |
| `alien_vs_mixed_strike` (`150M + 28B = 178`) | `1, 7, 19, 42, 99` | **2 Alien / 1 Strike / 2 Timeout** | `s1`: S `114.9s`, `s7`: A `179.9s` (`HU 41.8%`), `s19`: T (`HU 35.3%`, `22` left), `s42`: A `169.3s` (`HU 67.0%`), `s99`: T (`HU 63.5%`, `1` left) |

## Known Gaps / Tech Debt

- Hardcoded `110 DPS` laser PD branch in `shipWeaponSystem.ts` still exists (worked around via `projectileSpeed: 2200` on `ALIEN_LASER_PD`).
- 16 pre-existing React warnings in `oxlint` (`0` errors).

## Next Decision

Choose next vertical slice: **intermediate ship classes** (corvette / frigate / destroyer / cruiser) vs **Phase 2 Alien exotic weapons** (Graviton beam/singularity pulse without turn-rate debuff; Quark disruptor).
