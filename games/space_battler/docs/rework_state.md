# Space Battler Rework — Phase 1 State

Branch: `feat/space-battler-rework-p1` (PR target: `main`) · HEAD: `c675179` · active fork: `feat/space-battler-commander-ai` (PR target: `feat/space-battler-rework-p1`)

## Recent Completed Milestones

- **`9ca814a` — Asteroids, orbital station, and combat VFX:** 9 irregular non-circular asteroid variants + concave polygon collision (`asteroidModels.ts`, `battleMaps.ts`), concept-faithful `drawOrbitalStation`, fixed Human Giant detached cyan engine circles + dynamic giant plumes, pre-baked radiation tile (`tacticalOverlays.ts`), zero-`shadowBlur` `havenRenderer.ts`, Fresnel/dual-ripple shield impacts + `Map` lookup (`effectsRenderer.ts`).
- **`0a2eee4` — Turrets, projectile scale, 24× zoom, and strike balance:** `MAX_CAMERA_ZOOM` `8.0 → 24.0`, sleek brutalist/obsidian-crimson turrets on all non-small ships (skipped oversized blobs on `mosquito`/`torpedo_bomber`), ~10× smaller mosquito plasma with screen-space min floor & full projectile scale hierarchy (`projectileRenderer.ts`, `glowSprites.ts`), non-Giant balance tuning (`BOMBER_TORPEDO`, `mixed_strike` `90+12`; Human Giant `6/10`, Alien Giant `6/10`, `0` timeouts).
- **Corvette / Gunship class + sleek small-craft engine trails (pending commit):**
  - Added `corvette` hull class (`corvetteHull.ts`, `docs/assets/concepts/corvettes_sheet.jpg`, `reworkProfiles.ts`): Human Escort Gunship (`32u`, `900/1200/1800`, `Escort Autocannon` + 2× `Escort Flak PD`) and Alien Strike Corvette (`30u`, `1100/1050/1650`, `Strike Pulse Cannon` + 2× `Wing Pulse PD`), both `cost: 750`.
  - Added 4 presets (`reworkPresets.ts`): `corvette_vs_corvette`, `corvettes_vs_80_mosquitoes`, `corvettes_vs_16_bombers`, `giant_escort_vs_mixed_strike`.
  - Replaced discrete circular `engineParticles` dots behind Mosquitoes/Bombers with sleek tapered engine trails (`effects.ts`, `effectsRenderer.ts`).
  - Open balance follow-ups: `corvettes_vs_80_mosquitoes` slow mop-up (~227s); `giant_escort_vs_mixed_strike` strong 5/0 escort wall vs `130M+28B`.
- **Mosquito flak-fear deadlock fix (current):**
  - Unblocked healthy committed attackers in `fighterMissionSystem.ts`: `isUnderSeriousDanger`, `updateWings` (`healthy` filter, pre-launch & end-of-loop phase writes), and `updateCycle` no longer force healthy (`shieldOfflineTimer <= 0 && hpRatio >= 0.5`) `"attack"` craft into `"egress"` solely for `flakCount >= 2`; damaged/offline-shield craft and `intercept` still egress immediately.
  - Guarded `corvetteFlakEgress` so healthy attackers fire this pass (`lastMissionShotTime >= wing.phaseStarted`) or hit the `4.0s` pass timeout before peeling off (`engagementElapsed >= 1.5s` or target behind nose).
  - Lowered 16-sector steering flak penalty from `8` → `0.4` only for healthy committed `"attack"` craft (full `8` retained for `staging`/`rejoin`/`egress`/`recover` and damaged craft).
  - Updated `healthyWingAttack.test.ts` and `fighterAndEscortTactics.test.ts` to match; `swarmFlakFear` in `flightThreats.ts` naturally relaxes once attackers stay in `"attack"`.
  - Bench (`reworkSliceBench --seeds 1,7,19,42,99 --jobs 4`, before → after): `corvettes_vs_80_mosquitoes` `5G/0S (204–239s)` → **`5S/0G (65–76s, 49–65/80 left, Doubt% 67%)`**; `giant_escort_vs_mixed_strike` `5G/0S (85–225s)` → **`4S/1G (30–53s, 1G 82.5s)`**; `corvettes_vs_16_bombers` `1G/4S (18–105s)` → **`5S/0G (11–14s)`**; zero regression on `corvette_vs_corvette`, `giant_vs_mixed_strike`, `mosquito_vs_mosquito`.

## Completed (Phase 1 Vertical Slice + Polish)

- **Architecture invariants:** `Float64` deterministic worker, `FIXED_STEP = 1/60`, `Float32` snapshots, `OffscreenCanvas` sprite baking, strictly 2D collisions, flat `TurretPool = 32768`, `DEFAULT_ARENA_RADIUS = 7000`, `MIN_CAMERA_ZOOM = 0.025`, `MAX_CAMERA_ZOOM = 24.0`.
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
- **Sector wing grouping & preset expansion (`973012b`, `fdffcd7`, `7d928a5`):**
  - `973012b`: sorted free wings (`!flagshipId`) by polar angle around the enemy centroid (distance/ID tie-break) in `fighterMissionSystem.ts`, and capped mosquito wing `safeRally` distance to `max(standoff, shieldEnvelopeRadius(target) + 520)` in `flightCapitalManeuvers.ts`.
  - `fdffcd7`: added `mosquito_vs_mosquito` and `bomber_vs_bomber` presets, and scoped `bomberWing` standoff in `fighterMissionSystem.ts` to `isCapitalShip(target)`.
  - `7d928a5`: added `mixed_strike_vs_mixed_strike` and `fleet_vs_fleet` presets plus parallel `--jobs` execution in `reworkSliceBench.ts`.

## Current 13-Preset Balance Snapshot

Reproduce via the single unified CLI: `npm run bench:rework` (stress bench: `npm run bench:rework -- --preset stress`).

`empty_void` · `configureArena(7000)` · `180 s` cap · commit `7d928a5` · `34.61s` wall-clock (`--jobs` parallel)

| Preset | Seed | Winner | Time | Def SH/AR/HU% | Atk Left |
|---|---|---|---|---|---|
| `giant_vs_giant` | `42` | Human | `121.7s` | `0.0/87.4/19.3%` | `0/1` |
| `giant_vs_100_mosquitoes` | `42` | Giant | `47.6s` | `70.3/100.0/100.0%` | `0/100` |
| `giant_vs_200_mosquitoes` | `42` | Giant | `76.0s` | `22.1/100.0/100.0%` | `0/200` |
| `giant_vs_20_bombers` | `42` | Giant | `96.8s` | `53.7/100.0/100.0%` | `0/20` |
| `giant_vs_mixed_strike` | `1` | Strike | `57.6s` | `0.0/0.0/0.0%` | `27/178` |
| `giant_vs_mixed_strike` | `7` | Strike | `36.1s` | `0.0/0.0/0.0%` | `70/178` |
| `giant_vs_mixed_strike` | `19` | Timeout | `180.0s` | `0.9/43.1/4.9%` | `5/178` |
| `giant_vs_mixed_strike` | `42` | Timeout | `180.0s` | `0.0/80.1/90.8%` | `6/178` |
| `giant_vs_mixed_strike` | `99` | Timeout | `180.0s` | `15.0/69.5/87.5%` | `6/178` |
| `alien_vs_100_mosquitoes` | `42` | Alien | `138.6s` | `100.0/100.0/100.0%` | `0/100` |
| `alien_vs_200_mosquitoes` | `42` | Alien | `177.6s` | `99.5/100.0/100.0%` | `0/200` |
| `alien_vs_20_bombers` | `42` | Alien | `39.9s` | `0.0/77.2/100.0%` | `0/20` |
| `alien_vs_mixed_strike` | `1` | Timeout | `180.0s` | `12.2/46.0/43.3%` | `2/178` |
| `alien_vs_mixed_strike` | `7` | Strike | `90.2s` | `0.0/0.0/0.0%` | `65/178` |
| `alien_vs_mixed_strike` | `19` | Timeout | `180.0s` | `11.2/53.5/62.2%` | `3/178` |
| `alien_vs_mixed_strike` | `42` | Strike | `60.8s` | `0.0/0.0/0.0%` | `97/178` |
| `alien_vs_mixed_strike` | `99` | Timeout | `180.0s` | `3.9/62.4/70.8%` | `14/178` |
| `mosquito_vs_mosquito` | `42` | Red | `15.8s` | `0.0/0.0/0.0%` | `15/50` |
| `bomber_vs_bomber` | `42` | Red | `152.2s` | `0.0/0.0/0.0%` | `8/20` |
| `mixed_strike_vs_mixed_strike` | `1` | Red | `31.6s` | `0.0/0.0/0.0%` | `21/64` |
| `mixed_strike_vs_mixed_strike` | `7` | Blue | `28.7s` | `0.0/0.0/0.0%` | `0/64` |
| `mixed_strike_vs_mixed_strike` | `19` | Red | `31.8s` | `0.0/0.0/0.0%` | `15/64` |
| `mixed_strike_vs_mixed_strike` | `42` | Blue | `27.7s` | `0.0/0.0/0.0%` | `0/64` |
| `mixed_strike_vs_mixed_strike` | `99` | Blue | `49.7s` | `0.0/0.0/0.0%` | `0/64` |
| `fleet_vs_fleet` | `42` | Human | `82.4s` | `0.0/86.4/80.3%` | `0/65` |

| Group | Runs | Wins | Losses | Timeouts |
|---|---|---|---|---|
| Human Giant Defending | `8` | `3` | `2` | `3` |
| Alien Giant Defending | `8` | `3` | `2` | `3` |
| Giant vs Giant | `1` | `1` | `0` | `0` |
| Fleet vs Fleet | `1` | `1` | `0` | `0` |
| Mirrored Strike | `7` | `3` | `4` | `0` |

**Imbalances surfaced:**
- **Mixed-strike shifted to Strike/Timeout:** after tighter mosquito `safeRally` (`973012b`), `giant_vs_mixed_strike` moved from `3G / 2S / 0T` → **`0G / 2S / 3T`** and `alien_vs_mixed_strike` from `2A / 1S / 2T` → **`0A / 2S / 3T`**.
- **`fleet_vs_fleet` strongly Human-favored:** Human wins seed `42` in `82.4s` with **`AR 86.4% / HU 80.3%`** left (`0/65` Alien fleet remaining).

## Known Gaps / Tech Debt

- Hardcoded `110 DPS` laser PD branch in `shipWeaponSystem.ts` still exists (worked around via `projectileSpeed: 2200` on `ALIEN_LASER_PD`).
- ~~Discrete circular `engineParticles` dots behind Mosquitoes (`frontend/src/canvas/effects.ts:1049–1070`).~~ **Resolved** (replaced with sleek tapered trails in `effects.ts` / `effectsRenderer.ts`).
- 16 pre-existing React warnings in `oxlint` (`0` errors).

## Next Decision

Execute bottom-up ship class progression per [ship_class_roadmap.md](./ship_class_roadmap.md) (starting with **Corvette / Gunship**) vs **Phase 2 Alien exotic weapons** (Graviton beam/singularity pulse without turn-rate debuff; Quark disruptor).


## Baseline before pacing pass (cap 300s)

`npm run bench:rework` (default seeds). Metrics: LdChg=lead changes (HP-share, 0.03 deadband), Doubt%=samples with |share-0.5|<0.15, Swing=max 20s share swing, Comeback=winner's max deficit below 0.5, Late%=time of last lead flip / match time.

~~~text
Preset                       | Seed | Winner  | Time   | Def SH/AR/HU%    | Atk Left | LdChg | Doubt% | Swing | Comeback | Late%
---------------------------- | ---- | ------- | ------ | ---------------- | -------- | ----- | ------ | ----- | -------- | -----
giant_vs_giant               |   42 | Human   | 121.7s | 0.0/87.4/19.3%   | 0/1      |     1 |    100 |  0.15 |     0.05 |    88
giant_vs_100_mosquitoes      |   42 | Giant   |  47.6s | 70.3/100.0/100.0% | 0/100    |     0 |      0 |  0.03 |     0.00 |     0
giant_vs_200_mosquitoes      |   42 | Giant   |  76.0s | 22.1/100.0/100.0% | 0/200    |     0 |      0 |  0.04 |     0.00 |     0
giant_vs_20_bombers          |   42 | Giant   |  96.8s | 53.7/100.0/100.0% | 0/20     |     0 |      0 |  0.03 |     0.00 |     0
giant_vs_mixed_strike        |    1 | Strike  |  57.6s | 0.0/0.0/0.0%     | 27/178   |     0 |      0 |  0.07 |     0.41 |     0
giant_vs_mixed_strike        |    7 | Strike  |  36.1s | 0.0/0.0/0.0%     | 70/178   |     0 |      6 |  0.33 |     0.36 |     0
giant_vs_mixed_strike        |   19 | Giant   | 223.9s | 14.4/43.1/4.9%   | 0/178    |     0 |      0 |  0.11 |     0.00 |     0
giant_vs_mixed_strike        |   42 | Giant   | 226.1s | 9.9/80.1/90.8%   | 0/178    |     0 |      0 |  0.06 |     0.00 |     0
giant_vs_mixed_strike        |   99 | Timeout | 300.0s | 91.2/69.5/87.5%  | 1/178    |     0 |      0 |  0.07 |     0.00 |     0
alien_vs_100_mosquitoes      |   42 | Alien   | 138.6s | 100.0/100.0/100.0% | 0/100    |     0 |      0 |  0.02 |     0.00 |     0
alien_vs_200_mosquitoes      |   42 | Alien   | 177.6s | 99.5/100.0/100.0% | 0/200    |     0 |      0 |  0.03 |     0.00 |     0
alien_vs_20_bombers          |   42 | Alien   |  39.9s | 0.0/77.2/100.0%  | 0/20     |     0 |      0 |  0.03 |     0.00 |     0
alien_vs_mixed_strike        |    1 | Alien   | 189.2s | 20.7/46.0/43.3%  | 0/178    |     0 |      0 |  0.04 |     0.00 |     0
alien_vs_mixed_strike        |    7 | Strike  |  90.2s | 0.0/0.0/0.0%     | 65/178   |     0 |     12 |  0.22 |     0.37 |     0
alien_vs_mixed_strike        |   19 | Alien   | 192.9s | 21.2/53.5/62.2%  | 0/178    |     0 |      0 |  0.04 |     0.00 |     0
alien_vs_mixed_strike        |   42 | Strike  |  60.8s | 0.0/0.0/0.0%     | 97/178   |     0 |      1 |  0.23 |     0.37 |     0
alien_vs_mixed_strike        |   99 | Alien   | 212.6s | 7.0/62.4/70.8%   | 0/178    |     0 |      0 |  0.04 |     0.00 |     0
mosquito_vs_mosquito         |   42 | Red     |  15.8s | 0.0/0.0/0.0%     | 15/50    |     0 |     55 |  0.00 |     0.00 |     0
bomber_vs_bomber             |   42 | Red     | 152.2s | 0.0/0.0/0.0%     | 8/20     |     0 |     29 |  0.17 |     0.01 |     0
mixed_strike_vs_mixed_strike |    1 | Red     |  31.6s | 0.0/0.0/0.0%     | 21/64    |     0 |     52 |  0.48 |     0.01 |     0
mixed_strike_vs_mixed_strike |    7 | Blue    |  28.7s | 0.0/0.0/0.0%     | 0/64     |     0 |     65 |  0.50 |     0.01 |     0
mixed_strike_vs_mixed_strike |   19 | Red     |  31.8s | 0.0/0.0/0.0%     | 15/64    |     0 |     75 |  0.40 |     0.01 |     0
mixed_strike_vs_mixed_strike |   42 | Blue    |  27.7s | 0.0/0.0/0.0%     | 0/64     |     0 |     40 |  0.48 |     0.01 |     0
mixed_strike_vs_mixed_strike |   99 | Blue    |  49.7s | 0.0/0.0/0.0%     | 0/64     |     2 |     91 |  0.52 |     0.10 |    84
fleet_vs_fleet               |   42 | Human   |  82.4s | 0.0/86.4/80.3%   | 0/65     |     0 |     95 |  0.22 |     0.01 |     0

Tension (avg over seeds)
Preset                       | Runs | LdChg | Doubt% | Swing | Comeback | Late%
giant_vs_giant               |    1 |   1.0 |    100 |  0.15 |     0.05 |    88
giant_vs_100_mosquitoes      |    1 |   0.0 |      0 |  0.03 |     0.00 |     0
giant_vs_200_mosquitoes      |    1 |   0.0 |      0 |  0.04 |     0.00 |     0
giant_vs_20_bombers          |    1 |   0.0 |      0 |  0.03 |     0.00 |     0
giant_vs_mixed_strike        |    5 |   0.0 |      1 |  0.13 |     0.15 |     0
alien_vs_100_mosquitoes      |    1 |   0.0 |      0 |  0.02 |     0.00 |     0
alien_vs_200_mosquitoes      |    1 |   0.0 |      0 |  0.03 |     0.00 |     0
alien_vs_20_bombers          |    1 |   0.0 |      0 |  0.03 |     0.00 |     0
alien_vs_mixed_strike        |    5 |   0.0 |      3 |  0.11 |     0.15 |     0
mosquito_vs_mosquito         |    1 |   0.0 |     55 |  0.00 |     0.00 |     0
bomber_vs_bomber             |    1 |   0.0 |     29 |  0.17 |     0.01 |     0
mixed_strike_vs_mixed_strike |    5 |   0.4 |     65 |  0.48 |     0.03 |    17
fleet_vs_fleet               |    1 |   0.0 |     95 |  0.22 |     0.01 |     0

Group                 | Runs | Wins | Losses | Timeouts
---------------------- | ---- | ---- | ------ | --------
Human Giant Defending  |    8 |    5 |      2 |        1
Alien Giant Defending  |    8 |    6 |      2 |        0
Giant vs Giant         |    1 |    1 |      0 |        0
Fleet vs Fleet         |    1 |    1 |      0 |        0
Mirrored Strike        |    7 |    3 |      4 |        0
~~~


## Pacing pass A: stats (`0b4709a`)

Stat changes in `reworkProfiles.ts`:
- Mosquito: hull `35→90`, shield `30→70` (regen `5→8`), armor `20→40`
- Bomber: shield `100→160`, hull `140→200`; `BOMBER_TORPEDO.projectileHp` `180→140` (`cd: 4.2` unchanged)
- Giants: Human hull `64000→80000` (`shieldRechargeDelay` `4.0→6.0`); Alien hull `58000→72000` (`shieldRechargeDelay` `3.5→5.5`)
- `MOSQUITO_PLASMA`: `projectileSpeed` `1050→450`, `damage` `28→30` (`cd: 0.28`, `range: 750` unchanged)
- PD: `HUMAN_FLAK_PD.cooldown` `0.9→1.1`; `HUMAN_SUPPRESSION_FLAK` `cd` `0.22→0.23`, `missileDamage` `28→26`; `ALIEN_PULSE_PD` `cd` `0.26→0.3`, `missileDamage` `4→16`

Before (`300s` cap) vs after (`0b4709a`, `300s` cap, avg over default seeds):

| Preset | Runs | Time (before → after) | Def SH/AR/HU% (after) | Outcome (before → after) | LdChg | Doubt% | Swing | Late% |
|---|---:|---|---|---|---|---|---|---|
| `giant_vs_giant` | 1 | `121.7s → 128.7s` | `0.0/87.4/31.7%` | `H → H` | `1.0 → 1.0` | `100 → 96` | `0.15 → 0.15` | `88 → 83` |
| `giant_vs_100_mosquitoes` | 1 | `47.6s → 67.3s` | `70.1/100.0/100.0%` | `G → G` | `0.0 → 0.0` | `0 → 0` | `0.03 → 0.06` | `0 → 0` |
| `giant_vs_200_mosquitoes` | 1 | `76.0s → 82.7s` | `9.4/100.0/100.0%` | `G → G` | `0.0 → 0.0` | `0 → 0` | `0.04 → 0.08` | `0 → 0` |
| `giant_vs_20_bombers` | 1 | `96.8s → 58.5s` | `32.3/100.0/100.0%` | `G → G` | `0.0 → 0.0` | `0 → 0` | `0.03 → 0.04` | `0 → 0` |
| `giant_vs_mixed_strike` | 5 | `36–300s → 91–140s` | `10.8–30.4 / 58.7–81.0 / 58.9–95.2%` | `2G/2S/1T → 5G/0S/0T` | `0.0 → 0.0` | `1 → 0` | `0.13 → 0.09` | `0 → 0` |
| `alien_vs_100_mosquitoes` | 1 | `138.6s → 194.1s` | `100.0/100.0/100.0%` | `A → A` | `0.0 → 0.0` | `0 → 0` | `0.02 → 0.03` | `0 → 0` |
| `alien_vs_200_mosquitoes` | 1 | `177.6s → 238.4s` | `85.8/100.0/100.0%` | `A → A` | `0.0 → 0.0` | `0 → 0` | `0.03 → 0.03` | `0 → 0` |
| `alien_vs_20_bombers` | 1 | `39.9s → 46.0s` | `0.4/89.9/100.0%` | `A → A` | `0.0 → 0.0` | `0 → 0` | `0.03 → 0.03` | `0 → 0` |
| `alien_vs_mixed_strike` | 5 | `61–213s → 66–263s` | `17.7–25.4 / 53.2–53.8 / 40.1–89.5%` (wins) | `3A/2S/0T → 2A/3S/0T` | `0.0 → 0.2` | `3 → 7` | `0.11 → 0.15` | `0 → 19` |
| `mosquito_vs_mosquito` | 1 | `15.8s → 107.7s` | `0.0/0.0/0.0%` | `R → R` | `0.0 → 0.0` | `55 → 50` | `0.00 → 0.26` | `0 → 0` |
| `bomber_vs_bomber` | 1 | `152.2s → 89.9s` | `0.0/0.0/0.0%` | `R → R` | `0.0 → 0.0` | `29 → 56` | `0.17 → 0.31` | `0 → 0` |
| `mixed_strike_vs_mixed_strike` | 5 | `28–50s → 89–134s` | `0.0/0.0/0.0%` (1 win `100/34.8/100%`) | `3B/2R → 3B/2R` | `0.4 → 0.0` | `65 → 51` | `0.48 → 0.23` | `17 → 0` |
| `fleet_vs_fleet` | 1 | `82.4s → 109.3s` | `1.5/87.5/64.9%` | `H → H` | `0.0 → 0.0` | `95 → 76` | `0.22 → 0.41` | `0 → 0` |

**Remaining imbalances:**
- `HUMAN_SUPPRESSION_FLAK` has a sharp cliff on `giant_vs_mixed_strike`: `cd: 0.25 / missileDamage: 24` yielded `0G/5S` (seeds 1 & 99 ended with 9/178 & 12/178 left), while `cd: 0.23 / missileDamage: 26` yields `5G/0S` (all 91–140s with 11–30% SH and 59–81% AR remaining).
- `alien_vs_100_mosquitoes` still ends at `100%` shields and `alien_vs_200_mosquitoes` at `85.8%` shields because Alien's `shieldRegen: 260` outpaces thinned mosquitoes once `ALIEN_PULSE_PD` wears them down.
- `giant_vs_100_mosquitoes` (`70.1%` SH left) and `giant_vs_20_bombers` (`58.5s`, `32.3%` SH left) remain Giant-favored.


## Stage A+B combined (14 presets, cap 300s)

Commits: `af1aea2` (distinct mosquito/bomber tactical icons), `23784a7` (tension metrics + 300s cap), `17d29ec` (shield collapse window + reactor-gated regen), `0b4709a` (pacing stats for swarms/bombers/giants/PD), `f5405a2` (continuous attack for healthy wings), `66f5ed5` (deterministic warp-in reinforcement waves).

Verification: `npm run test:fast` **936 passed / 4 skipped (940)** in `7.59s`; `npx tsc --noEmit` exit `0`; `npm run lint:space-battler` `0` errors (`16` pre-existing warnings).

`npm run bench:rework` · default seeds · `300s` cap · commit `66f5ed5` · `82s` wall-clock (`--jobs` parallel)

~~~text
Preset                       | Seed | Winner  | Time   | Def SH/AR/HU%     | Atk Left | LdChg | Doubt% | Swing | Comeback | Late%
---------------------------- | ---- | ------- | ------ | ----------------- | -------- | ----- | ------ | ----- | -------- | -----
giant_vs_giant               |   42 | Human   | 128.7s | 0.0/87.4/31.7%    | 0/1      |     1 |     96 |  0.15 |     0.04 |    83
giant_vs_100_mosquitoes      |   42 | Giant   |  64.8s | 13.1/95.3/100.0%  | 0/100    |     0 |      0 |  0.06 |     0.00 |     0
giant_vs_200_mosquitoes      |   42 | Giant   |  74.1s | 9.5/57.3/72.2%    | 0/200    |     0 |      0 |  0.10 |     0.00 |     0
giant_vs_20_bombers          |   42 | Giant   | 126.7s | 69.8/82.5/100.0%  | 0/20     |     0 |      0 |  0.03 |     0.00 |     0
giant_vs_mixed_strike        |    1 | Strike  |  18.5s | 0.0/0.0/0.0%      | 107/178  |     1 |      8 |  0.00 |     0.28 |    98
giant_vs_mixed_strike        |    7 | Strike  |  21.0s | 0.0/0.0/0.0%      | 98/178   |     1 |     17 |  0.78 |     0.29 |    93
giant_vs_mixed_strike        |   19 | Strike  |  13.1s | 0.0/0.0/0.0%      | 114/178  |     0 |      8 |  0.00 |     0.28 |     0
giant_vs_mixed_strike        |   42 | Strike  |  17.7s | 0.0/0.0/0.0%      | 112/178  |     1 |      6 |  0.00 |     0.28 |    99
giant_vs_mixed_strike        |   99 | Strike  |  17.0s | 0.0/0.0/0.0%      | 105/178  |     0 |     15 |  0.00 |     0.29 |     0
alien_vs_100_mosquitoes      |   42 | Alien   | 227.8s | 78.6/100.0/100.0% | 0/100    |     0 |      0 |  0.03 |     0.00 |     0
alien_vs_200_mosquitoes      |   42 | Alien   | 272.9s | 17.9/98.0/100.0%  | 0/200    |     0 |      0 |  0.03 |     0.00 |     0
alien_vs_20_bombers          |   42 | Alien   |  78.3s | 18.1/93.4/100.0%  | 0/20     |     0 |      0 |  0.03 |     0.00 |     0
alien_vs_mixed_strike        |    1 | Strike  | 104.3s | 0.0/0.0/0.0%      | 103/178  |     1 |      8 |  0.28 |     0.28 |    97
alien_vs_mixed_strike        |    7 | Strike  |  79.0s | 0.0/0.0/0.0%      | 113/178  |     1 |     17 |  0.24 |     0.28 |    94
alien_vs_mixed_strike        |   19 | Strike  | 115.4s | 0.0/0.0/0.0%      | 105/178  |     0 |      2 |  0.20 |     0.28 |     0
alien_vs_mixed_strike        |   42 | Strike  | 148.5s | 0.0/0.0/0.0%      | 82/178   |     1 |      7 |  0.26 |     0.28 |    99
alien_vs_mixed_strike        |   99 | Strike  |  85.2s | 0.0/0.0/0.0%      | 110/178  |     1 |     11 |  0.30 |     0.28 |    97
mosquito_vs_mosquito         |   42 | Red     | 131.8s | 0.0/0.0/0.0%      | 13/50    |     1 |     62 |  0.22 |     0.03 |    34
mosquito_warp_waves          |   42 | Red     | 240.1s | 0.0/0.0/0.0%      | 67/700   |     1 |     67 |  0.42 |     0.05 |    60
bomber_vs_bomber             |   42 | Blue    |  96.6s | 0.0/0.0/0.0%      | 0/20     |     0 |     29 |  0.21 |     0.00 |     0
mixed_strike_vs_mixed_strike |    1 | Blue    | 110.4s | 0.0/0.0/0.0%      | 0/64     |     0 |     34 |  0.14 |     0.00 |     0
mixed_strike_vs_mixed_strike |    7 | Blue    |  75.6s | 100.0/0.0/49.8%   | 0/64     |     0 |     35 |  0.23 |     0.00 |     0
mixed_strike_vs_mixed_strike |   19 | Blue    |  91.9s | 0.0/0.0/0.0%      | 0/64     |     1 |     69 |  0.34 |     0.04 |    25
mixed_strike_vs_mixed_strike |   42 | Red     | 136.1s | 0.0/0.0/0.0%      | 15/64    |     0 |     66 |  0.31 |     0.01 |     0
mixed_strike_vs_mixed_strike |   99 | Red     | 138.6s | 0.0/0.0/0.0%      | 21/64    |     0 |     49 |  0.18 |     0.00 |     0
fleet_vs_fleet               |   42 | Human   | 107.2s | 0.0/86.9/50.9%    | 0/65     |     0 |     91 |  0.16 |     0.00 |     0

Tension (avg over seeds)
Preset                       | Runs | LdChg | Doubt% | Swing | Comeback | Late%
giant_vs_giant               |    1 |   1.0 |     96 |  0.15 |     0.04 |    83
giant_vs_100_mosquitoes      |    1 |   0.0 |      0 |  0.06 |     0.00 |     0
giant_vs_200_mosquitoes      |    1 |   0.0 |      0 |  0.10 |     0.00 |     0
giant_vs_20_bombers          |    1 |   0.0 |      0 |  0.03 |     0.00 |     0
giant_vs_mixed_strike        |    5 |   0.6 |     11 |  0.16 |     0.29 |    58
alien_vs_100_mosquitoes      |    1 |   0.0 |      0 |  0.03 |     0.00 |     0
alien_vs_200_mosquitoes      |    1 |   0.0 |      0 |  0.03 |     0.00 |     0
alien_vs_20_bombers          |    1 |   0.0 |      0 |  0.03 |     0.00 |     0
alien_vs_mixed_strike        |    5 |   0.8 |      9 |  0.26 |     0.28 |    77
mosquito_vs_mosquito         |    1 |   1.0 |     62 |  0.22 |     0.03 |    34
mosquito_warp_waves          |    1 |   1.0 |     67 |  0.42 |     0.05 |    60
bomber_vs_bomber             |    1 |   0.0 |     29 |  0.21 |     0.00 |     0
mixed_strike_vs_mixed_strike |    5 |   0.2 |     51 |  0.24 |     0.01 |     5
fleet_vs_fleet               |    1 |   0.0 |     91 |  0.16 |     0.00 |     0

Group                 | Runs | Wins | Losses | Timeouts
---------------------- | ---- | ---- | ------ | --------
Human Giant Defending  |    8 |    3 |      5 |        0
Alien Giant Defending  |    8 |    3 |      5 |        0
Giant vs Giant         |    1 |    1 |      0 |        0
Fleet vs Fleet         |    1 |    1 |      0 |        0
Mirrored Strike        |    8 |    4 |      4 |        0
~~~

`mosquito_warp_waves` (`--format json`, seed `42`): `reinforcementsSpawned: 800`, `maxProjectiles: 2351`, `hitProjectileCap: false`.

**Remaining imbalances:**
- Both mixed-strike presets swung hard to Strike (**`0` timeouts across all 26 runs**): `giant_vs_mixed_strike` flipped `5G/0S → 0G/5S` in **`13.1–21.0s`** (`98–114/178` left), and `alien_vs_mixed_strike` flipped `2A/3S → 0A/5S` in `79.0–148.5s` (`82–113/178` left). Healthy wings staying in continuous attack (`f5405a2`) plus the shield collapse window (`17d29ec`) overwhelm both Giants quickly.
- Solo-swarm presets still favor Giants: `giant_vs_20_bombers` ends at `69.8/82.5/100.0%` (`126.7s`); `alien_vs_100_mosquitoes` (`227.8s`, `78.6%` SH) and `alien_vs_200_mosquitoes` (`272.9s`, `17.9%` SH) remain long Alien wins near the `300s` cap.
- `fleet_vs_fleet` still favors Human (`107.2s`, `0.0/86.9/50.9%` left, `0/65` Alien fleet), though `Doubt%` stays high (`91%`).

## Mosquito Option A + `fleet_vs_fleet` 3-band wings

Changes: `MOSQUITO_PLASMA` set to `projectileSpeed: 1300`, `damage: 20`, `armorMultiplier: 0.55`, `penetration: 14`; `spawnMirroredGrid` accepts optional `groups` param (default `1`, `3` for `fleet_vs_fleet` mosquitoes/bombers; `bomber_vs_bomber` unchanged at `centerOffsetX = 1400`).

`npm run bench:rework` (`300s` cap, `0` timeouts across 26 runs):

- **Good:**
  - Mosquito anti-Giant shredding curbed: `giant_vs_200_mosquitoes` defender HU `72.2% → 100.0%` (AR `57.3% → 86.5%`); `alien_vs_100_mosquitoes` SH `78.6% → 90.8%`; `alien_vs_200_mosquitoes` SH `17.9% → 27.5%` / AR `98.0% → 100.0%`.
  - Faster craft-vs-craft pacing with higher hit rate: `mosquito_vs_mosquito` `131.8s → 56.8s` (`Doubt% 58%`); `mixed_strike_vs_mixed_strike` `75.6–138.6s → 43.5–108.3s` (`Doubt% 51% → 55%`, `Swing 0.24 → 0.31`).
  - `fleet_vs_fleet` closer with 3-band wings: Human HU `50.9% → 37.4%` (`113.2s`, `Doubt% 91% → 96%`).
  - `giant_vs_giant` stays tense (`134.6s`, HU `26.4%`, `Doubt% 99%`); `bomber_vs_bomber` unchanged (`96.6s`).
- **Not Good (still imbalanced):**
  - Both mixed-strike presets remain `0/5` for Giants (`giant_vs_mixed_strike` `16.9–42.5s`, `63–122/178` left; `alien_vs_mixed_strike` `55.2–176.4s`, `62–143/178` left).
  - Solo-mosquito vs Alien remains long/one-sided (`alien_vs_100_mosquitoes` `231.5s`, `90.8%` SH; `alien_vs_200_mosquitoes` `280.9s`, `27.5%` SH).
  - `giant_vs_20_bombers` still favors Giant (`126.7s`, `69.8/82.5/100.0%`).
  - `mixed_strike_vs_mixed_strike` went `1B/4R` on the 5 default seeds (Red won 4/5).

## Bomber Torpedo & Corvette PD/Maneuverability Tuning

Targeted pass in `reworkProfiles.ts` (no Giant or Mosquito stat changes; costs unchanged):
- `BOMBER_TORPEDO`: `damage: 1200 → 900`, `cooldown: 3.2 → 3.9`, `projectileHp: 205 → 145`
- Human Corvette (`T0`): `maxSpeed: 215 → 228`, `turnRate: 1.45 → 1.7`, `maxLateralG: 520 → 620`; `HUMAN_CORVETTE_PD`: `cd: 0.26 → 0.22`, `range: 1150 → 1250`, `missileDamage: 32 → 44`
- Alien Corvette (`T1`): `maxSpeed: 245 → 258`, `turnRate: 1.75 → 2.0`, `maxLateralG: 600 → 700`; `ALIEN_CORVETTE_PD`: `cd: 0.28 → 0.24`, `range: 1200 → 1300`, `missileDamage: 28 → 38`

`reworkSliceBench --seeds 1,7,19,42,99 --jobs 4` (before → after):

| Preset | Before (`T0/T1`) | After (`T0/T1`) | Time (after) | Atk Left / Doubt% |
|---|---|---|---|---|
| `corvettes_vs_16_bombers` | `0/5` (`10.9–13.6s`, `15–16/16`) | **`2/3`** | `18.8–133.4s` | `0–13/16`, Doubt `33%` |
| `corvettes_vs_80_mosquitoes` | `0/5` (`65.2–76.3s`, `49–65/80`) | `0/5` | `71.3–86.8s` | `31–53/80`, Doubt `75%` |
| `corvette_vs_corvette` | `4/1` (`69.4–96.5s`, Doubt `75%`) | `5/0` | `68.5–76.8s` | `0/6`, Doubt `72%` |
| `giant_escort_vs_mixed_strike` | `1/4` (`29.9–82.5s`) | `5/0` | `103.6–220.4s` | `0/158`, HU `75–100%` |
| `giant_vs_20_bombers` | `2/3` | `5/0` | `44.2–189.0s` | `0/20`, HU `91.6–100%` |
| `alien_vs_20_bombers` | `3/2` | `5/0` | `42.9–156.0s` | `0/20`, HU `100%` |
| `giant_vs_mixed_strike` | `4/1` | `5/0` | `60.8–91.7s` | `0/102`, HU `93–100%` |
| `alien_vs_mixed_strike` | `3/2` | `5/0` | `204.7–278.3s` | `0/102`, HU `100%` |

Rollup: Human Giant Defending `6W/4L → 10W/0L`, Alien Giant Defending `6W/4L → 10W/0L`. Note: Bomber cost (`180`) still looks low vs Corvette (`750`) given 16B still beat 4C `3/5` times.

## Preset Fleet Counts & `corvette_vs_corvette` Rebalance

Kept `BOMBER_TORPEDO` (`900 / 3.9 / 145`), Giant, and Mosquito stats untouched; kept all preset IDs intact and updated display labels & cost sums in `ReworkPresetDropdown.tsx`.
- `ALIEN_CORVETTE_PULSE` (`reworkProfiles.ts`): `damage: 46 → 50`, `cooldown: 0.5 → 0.48` (speeds remain `228/258`, slower than Bomber `315` and Mosquito `420`).
- Preset bomber counts (`reworkPresets.ts`): `giant_vs_20_bombers` `20 → 26B`, `alien_vs_20_bombers` `20 → 31B`, `giant_vs_mixed_strike` `90M+12B → 90M+16B`, `alien_vs_mixed_strike` `90M+12B → 90M+22B`, `giant_escort_vs_mixed_strike` `130M+28B → 130M+36B`.

`reworkSliceBench --seeds 1,7,19,42,99 --jobs 4` (before → after, `T0/T1`):

| Preset | Counts | Before (`T0/T1`) | After (`T0/T1`) | Time (after) | Notes |
|---|---|---|---|---|---|
| `corvette_vs_corvette` | `6 vs 6` | `5/0` | **`3/2`** | `70.9–115.8s` | Doubt `72% → 82%`, `0–2/6` left |
| `corvettes_vs_16_bombers` | `4 vs 16B` | `2/3` | `2/3` | `18.8–133.4s` | unchanged, Doubt `33%` |
| `corvettes_vs_80_mosquitoes` | `4 vs 80M` | `0/5` | `0/5` | `71.3–86.8s` | unchanged, Doubt `75%`, `31–53/80` left |
| `giant_vs_20_bombers` | `20B → 26B` | `5/0` | **`3/2`** | `24.8–194.3s` | `T0` wins `25.8–91.6%` HU |
| `alien_vs_20_bombers` | `20B → 31B` | `5/0` | **`3/2`** | `47.9–152.1s` | `T0` wins `6.8–38.2%` HU |
| `giant_vs_mixed_strike` | `90M+12B → 90M+16B` | `5/0` | **`3/2`** | `41.9–113.4s` | `T0` wins `6.8–40.6%` HU |
| `alien_vs_mixed_strike` | `90M+12B → 90M+22B` | `5/0` | **`3/2`** | `114.7–262.1s` | `T0` wins `37.7–51.8%` HU |
| `giant_escort_vs_mixed_strike` | `130M+28B → 130M+36B` | `5/0` | **`3/2`** | `40.2–129.3s` | `T0` wins `63.1–98.8%` HU |

Rollup: Human Giant Defending `10W/0L → 6W/4L`, Alien Giant Defending `10W/0L → 6W/4L`, `0` timeouts.

## Stale Pre-Rework Constants Audit

**Critical constants fixed (this pass):**
- `fireControl.ts` (`scoreMissileThreat`): `hitRadius` `defended.size + 80` → `defended.size + Math.max(80, defended.size * 0.25)`; `urgentTorpedo` radius `300u` (`90000`) → `defended.size + 300`.
- `projectileEngine.ts`: `MISSILE_SEEKER_RANGE` `450` → `1200`.
- `teamIntel.ts`: `UNGUIDED_PROJECTILE_REVEAL_RADIUS_SQ` `900 * 900` → `1800 * 1800`; `setGhostPing` offset scaled via `Math.max(EW_GHOST_OFFSET, ship.size * 0.6)`.

**Remaining legacy constants (future classes):**
- `HARMONIC_RANGE = 500` (`harmonicShieldSystem.ts:5`)
- `EW_JAM_RADIUS = 600` (`navigationContext.ts:255`) + umbrella `850` (`shipNavigationSystem.ts:549`)
- `EW_RALLY_RADIUS = 260` & `EW_ANTICAMP_THREAT_RADIUS_SQ = 1100^2` (`fighterMissionSystem.ts:50-51`)
- `orbitVelocity(..., radius = 300)` (`flightSupportEscort.ts:31`)
- `flightCapitalManeuvers.ts:170` (`500`) & `:921` (`600`)
- `shipNavigationSystem.ts:891` (`500` baseline)

## Frigate / Destroyer Class & 3rd-Tier Heavy Siege Torpedoes

Added `frigate` hull model (`hullClass: "missile_frigate"`, `cost: 2400`) in `frigateHull.ts`, `reworkHullRenderer.ts`, `shipRenderer.ts`, `render_ship_preview.mjs`, `reworkProfiles.ts`, `reworkPresets.ts`, and `ReworkPresetDropdown.tsx` (concept: `docs/assets/concepts/frigates_sheet.jpg`, invariants: `tests/reworkInvariants.test.ts`):
- **Human Siege Frigate (`T0`, `78u`):** `2800/4200/5800` (`SH regen 85`, `AR rating 68`, `maxSpeed 128`, `turnRate 0.85`, `maxLateralG 240`), dorsal `Frigate Twin Railgun` (`175 / 1.95s`, `range 1950`), 2× `Siege Torpedo`, 2× `Frigate Flak PD`.
- **Alien Void Destroyer (`T1`, `74u`):** `3400/3700/5450` (`SH regen 105`, `AR rating 64`, `maxSpeed 142`, `turnRate 0.98`, `maxLateralG 275`), spinal `Frigate Spinal Lance` (`222 / 2.25s`, `range 2200`, tuned from `210 / 2.35s` & `3300/5300`), 2× `Void Torpedo`, 2× `Frigate Pulse PD`.
- **3rd-tier Heavy Siege / Void Torpedoes:** `HUMAN_SIEGE_TORPEDO` (`dmg 1600`, `cd 7.5s`, `speed 260`, `accel 140`, `maxSpeed 760`, `turnRate 0.42`, `hitRadius 8`, `hp 340`, `aoe 80`) and `ALIEN_VOID_TORPEDO` (`dmg 1450`, `cd 7.0s`, `speed 280`, `accel 150`, `maxSpeed 800`, `turnRate 0.46`, `hitRadius 7.5`, `hp 310`, `aoe 75`).
- **3 new presets (`reworkPresets.ts`):** `frigate_vs_frigate` (`4 vs 4`, `9.6k vs 9.6k`), `frigates_vs_corvettes` (`2 vs 6`, `4.8k vs 4.5k`, adjusted from `2 vs 8`), `giant_frigate_vs_giant_frigate` (`1G+2F vs 1G+2F`, `22.8k vs 22.8k`).

`reworkSliceBench --preset frigate_vs_frigate,frigates_vs_corvettes,giant_frigate_vs_giant_frigate --seeds 1,7,19,42,99 --jobs 4`:

| Preset | Counts (Cost) | `T0/T1` | Time | Avg Doubt% / Swing / Late% | Notes |
|---|---|---|---|---|---|
| `frigate_vs_frigate` | `4 vs 4` (`9.6k / 9.6k`) | **`3/2`** | `80.2–197.6s` | `49% / 0.29 / 19%` | Balanced duel (seed 19: `3` LdChg, `88%` Doubt) |
| `frigates_vs_corvettes` | `2 vs 6` (`4.8k / 4.5k`) | `0/5` | `66.4–71.6s` | `68% / 0.33 / 50%` | Corvettes hard-counter slow frigates (`5/6` left) |
| `giant_frigate_vs_giant_frigate` | `1G+2F vs 1G+2F` (`22.8k / 22.8k`) | `5/0` | `188.8s` | `90% / 0.19 / 0%` | Tight nailbiter (deterministic spawn, Giant down, escort finishes) |

## Exhaust Nozzle Axis Fix, Frigate Drift/Standoff & PD Class Scaling

- **Engine exhaust streaks (`effects.ts`, `effectsRenderer.ts`):** added optional `axisX`/`axisY` aft unit vector on `ParticleEffect` so nozzle-emitted streaks align strictly to the ship's nozzle heading (flipped to anchor head at nozzle and trail aft) rather than drifting with velocity direction.
- **Frigate drift & standoff (`shipDoctrines.ts`, `shipNavigationSystem.ts`, `flightCapitalManeuvers.ts`, `reworkPresets.ts`):** raised `missile_frigate` standoff `1200u → 2100u`, tightened `lateralSpeedRatio` `0.3 → 0.25`, `breakoffAngle` `150° → 110°`, `breakoffSpeedRatio` `1.0 → 0.72`; applied `clampLateralVelocity` for `missile_frigate` outside obstacle/debris/boundary avoidance and in `capitalIntent` (fixing sideways drift).
- **Escort PD class scaling (`reworkProfiles.ts`, `tests/reworkInvariants.test.ts`, `docs/ship_class_roadmap.md`):** scaled PD range & anti-missile DPS strictly by ship class (`corvette` `1050u` `cd 0.28`, `missileDmg 20/18` < `frigate` `1250u` `cd 0.26`, `missileDmg 28/24` < `giant`), enforced by new invariant test in `reworkInvariants.test.ts`.

`npm run bench:rework -- --preset frigates_vs_corvettes,frigate_vs_frigate,giant_frigate_vs_giant_frigate,corvettes_vs_16_bombers,corvettes_vs_80_mosquitoes --seeds 1,7,19,42,99 --jobs 4`:

| Preset | `T0/T1` | Time | Avg LdChg / Doubt% / Swing / Late% | Notes |
|---|---|---|---|---|
| `frigates_vs_corvettes` | **`5/0`** | `28.4–42.6s` | `0.0 / 38% / 0.30 / 0%` | Flipped `0/5 → 5/0`; `0/6` left, `T0` HU `100%` |
| `frigate_vs_frigate` | **`1/4`** | `37.0–58.9s` | `2.2 / 77% / 0.36 / 34%` | Flipped `3/2 → 1/4`; high action (`6` & `5` LdChg on seeds 1 & 42) |
| `giant_frigate_vs_giant_frigate` | **`5/0`** | `144.6s` | `1.0 / 99% / 0.20 / 90%` | Faster nailbiter (`188.8s → 144.6s`), `0.0/87.5/4.0%` left |
| `corvettes_vs_16_bombers` | **`0/5`** | `10.9–18.9s` | `1.0 / 55% / 0.00 / 69%` | Flipped `2/3 → 0/5` after corvette PD nerf (`13–14/16` left) |
| `corvettes_vs_80_mosquitoes` | **`0/5`** | `60.1–80.5s` | `0.0 / 72% / 0.34 / 0%` | `45–66/80` left (was `31–53/80`) |

## Cruiser Class, Hulls, Presets & Balance Tuning

Added `cruiser` hull model (`hullClass: "cruiser"`, `cost: 6000`) in `cruiserHull.ts`, `reworkHullRenderer.ts`, `shipRenderer.ts`, `render_ship_preview.mjs`, `reworkProfiles.ts`, `reworkPresets.ts`, and `ReworkPresetDropdown.tsx` (concept: `docs/assets/concepts/cruisers_sheet.jpg`, invariants: `tests/reworkInvariants.test.ts`, mounts: `tests/reworkHullMounts.test.ts`):
- **Human Line Cruiser (`T0`, `160u`, `8` turrets):** `8800/14500/18000` (`SH regen 170`, `AR rating 105`, `maxSpeed 82`, `turnRate 0.55`, `maxLateralG 140`), 2× `Cruiser Heavy Twin Railgun` (`310 / 1.95s`, `range 2700`, `pen 180`), 2× `Siege Torpedo`, 4× `Cruiser Flak PD` (`missileDmg 30 / 0.27s = 111.1 DPS`, `range 1380`; mounted 2 forward blisters at `[+0.36, ±0.32]`).
- **Alien Siege Cruiser (`T1`, `152u`, `7` turrets):** `12500/15500/19500` (`SH regen 210`, `AR rating 100`, `maxSpeed 90`, `turnRate 0.62`, `maxLateralG 160`), 1× `Cruiser Spinal Lance` (`620 / 1.85s`, `range 2800`, `pen 180`), 2× `Cruiser Heavy Plasma Battery` (`185 / 1.9s`, `range 2600`, `pen 130`), 2× `Void Torpedo`, 2× `Cruiser Pulse PD` (`missileDmg 30 / 0.27s = 111.1 DPS`, `range 1380`).
- **3 new presets (`reworkPresets.ts`):** `cruiser_vs_cruiser` (`2 vs 2`, `12k vs 12k`), `cruisers_vs_frigates` (`2H vs 5A`, `12k vs 12k`), `fleet_line_battle` (`1G+1Cr+2F+3C` mirrored).
- **Tuning (3 passes, Giant stats untouched; all PD/speed hierarchy invariants green):** `cruisers_vs_frigates` flipped `0/5 (45.4s, 5/5 frigates left)` → **`5/5 (87.7s, 5.0/0.0/43.5% left)`**; `cruiser_vs_cruiser` flipped `0/5 (98.1s)` → **`5/5 (120.2s, 23.6/98.0/100.0% left, 1 LdChg)`**.

`npm run bench:rework -- --preset cruiser_vs_cruiser,cruisers_vs_frigates,fleet_line_battle --seeds 1,7,19,42,99 --jobs 4`:

| Preset | Counts (Cost) | `T0/T1` | Time | Def SH/AR/HU% | Avg LdChg / Doubt% / Swing / Late% |
|---|---|---|---|---|---|
| `cruiser_vs_cruiser` | `2 vs 2` (`12k / 12k`) | **`5/0`** | `120.2s` | `23.6/98.0/100.0%` | `1.0 / 65% / 0.19 / 37%` |
| `cruisers_vs_frigates` | `2H vs 5A` (`12k / 12k`) | **`5/0`** | `87.7s` | `5.0/0.0/43.5%` | `0.0 / 75% / 0.31 / 0%` |
| `fleet_line_battle` | `1G+1Cr+2F+3C` mirrored | **`5/0`** | `118.0s` | `0.0/87.5/44.3%` | `0.0 / 89% / 0.22 / 0%` |

## Cruiser Standoff, Missile Spatial Grid & X4/Warhammer Firing FX

- **Cruiser standoff & spinal-gimbal reverse (`shipDoctrines.ts`, `flightCapitalManeuvers.ts`, `tests/flightControl.test.ts`):**
  - Updated `cruiser` doctrine from `1050/1150/750` (`primaryMount: "missile"`) to **`2100/2450/1500`** (`primaryMount: "spinal"`).
  - Broadened `reverseAlongHull` in `flightCapitalManeuvers.ts` so any capital with `doctrine.primaryMount === "spinal"` and an `isSpinalGimbal` turret reverses bow-on when `distance < radius` (preventing Alien Cruiser 180° retreat spins).
  - Lifted the hardcoded `1500` `max_range` cap in `standoffDistance()` to `Math.max(1500, doctrine.optimalDistanceLimit ?? 1500)`.
  - Updated 3 cruiser doctrine/drift tests in `tests/flightControl.test.ts`.
- **Torpedo cadence (+20% fire frequency, same DPS) & Alien cruiser PD (`reworkProfiles.ts`):**
  - `HUMAN_SIEGE_TORPEDO`: `damage 1600 → 1333`, `cooldown 7.5 → 6.25`.
  - `ALIEN_VOID_TORPEDO`: `damage 1450 → 1208`, `cooldown 7.0 → 5.83`.
  - `BOMBER_TORPEDO`: `damage 900 → 750`, `cooldown 3.9 → 3.25`.
  - `ALIEN_CRUISER_PD.flak.blastRadius`: `36 → 44`.
- **Missile spatial grid & worker projectile cap (`projectileEngine.ts`, `simulationWorkerProtocol.ts`):**
  - Added `512u` zero-churn bitset spatial grid for missile/torpedo queries with deterministic LSB-first tie-breaking.
  - Raised `MAX_WORKER_PROJECTILES`: `4096 → 6144` (+64 KiB/snapshot).
- **Zero-sim-cost Warhammer/X4 firing FX (`turretRenderer.ts`, `projectileRenderer.ts`, `shipRenderer.ts`):**
  - `lastFiredTime`-driven recoil/muzzle flashes and deterministic twin/triple tracer clusters (no ripple stagger).

`npm run bench:rework -- --preset cruiser_vs_cruiser,cruisers_vs_frigates,fleet_line_battle,frigate_vs_frigate,frigates_vs_corvettes,giant_vs_20_bombers --seeds 1,7,19,42,99 --jobs 4`:

| Preset | `T0/T1` | Time | Def SH/AR/HU% | Avg LdChg / Doubt% / Swing / Late% |
|---|---|---|---|---|
| `cruiser_vs_cruiser` | **`5/0`** | `112.9s` | `59.4/94.4/100.0%` | `1.0 / 69% / 0.24 / 40%` |
| `cruisers_vs_frigates` | **`5/0`** | `67.4s` | `0.8/0.0/60.9%` | `0.0 / 83% / 0.33 / 0%` |
| `fleet_line_battle` | **`5/0`** | `98.2s` | `0.0/87.5/80.7%` | `0.0 / 86% / 0.21 / 0%` |
| `frigate_vs_frigate` | **`1/4`** | `37.9–61.3s` | `0.0/0.0/0.0%` (T0 win s7) | `3.4 / 80% / 0.42 / 73%` |
| `frigates_vs_corvettes` | **`5/0`** | `23.3–35.3s` | `0.0/70.9–88.5/100.0%` | `0.0 / 42% / 0.37 / 0%` |
| `giant_vs_20_bombers` | **`5/0`** | `55.3–202.9s` | `1.3–80.0 / 14.2–48.7 / 5.7–65.1%` | `0.0 / 0% / 0.07 / 0%` |

- Note: `cruiser_vs_cruiser` remains heavily Human-favored (`5/0`, `59.4/94.4/100.0%` left); stats kept clean for review.
- **Remaining stale `shipDoctrines.ts` distance limits (Support/Carrier pass):**
  - `carrier`: inherits `BATTLESHIP_FLIGHT` (`optimalDistanceLimit: 1025`, `brawlDistance: 800`), `standoffThreshold: { distance: 1050 }`, doc `"~1025u"`.
  - `corvette`: `"550u forward screen; up to 600u from target"`.
  - `strike_craft`: `"520u rally, extended to avoid point defense"`.
  - (Also `ew_frigate`: `360/600u`, `tender`: `425/500/800u`, `scout`: `780u`.)
