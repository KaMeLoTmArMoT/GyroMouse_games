# Space Battler Rework — Phase 1 State

Branch: `feat/space-battler-rework-p1`

## Done

- `877612e` — Phase 1 rework foundation & presets (`rework:giant_vs_giant`, `rework:giant_vs_100_mosquitoes`, `rework:giant_vs_20_bombers`).
- `e609720` — Simulation and preset integration updates on the rework branch.
- `6b3a536` — Subsystem damage, crew repair, and ballistic fields **already fixed and wired**:
  - `applySubsystemDamage` wired into damage resolution.
  - `tickCrewRepair` wired into simulation ticking.
  - `WeaponDefinition` ballistic fields (`penetration`, `aoeRadius`, `fuseDelay`, `armingThreshold`, `ballisticKind`) wired through weapon defs and hit handling.
- UI testing cleanup:
  - Selector dropdowns (`fleetPanelSections.tsx`, `storage.ts`) show and default-select only the 3 Rework Phase 1 presets (`scenarios.ts` and `fleetPresets.ts` kept intact for existing tests).
  - `assembleSimulation(...)` in `App.tsx` forces `"empty_void"` for rework presets (no center asteroid).

## Balance Diagnostic (`seed=42`, `empty_void`, `7000u`, `180 s` cap)

| Preset | Duration | Winner | Notes |
|---|---|---|---|
| `giant_vs_giant` | `68.1 s` | T0 wins | `103k / 33.2k` damage |
| `giant_vs_100_mosquitoes` | `38.5 s` | T0 wins | `58` T1 shots / `1,624` dmg; `36` distinct targets across `62` targeting turrets at `t=15s` |
| `giant_vs_20_bombers` | `17.6 s` | T0 wins | `32` torps / `0` dmg |

## Locked Design Direction (Next)

- **Graviton beam / singularity pulse**: reframed as heavy **structural / `overpen` impact** against armor + `mainEngines`/`thrusters` (**NO** anti-rotation debuff).
- **Quark disruptor**: shields + `reactor` disruption (later, after base weapon calibration).
- **Immediate polish**:
  - Grouped range overlays
  - Giant hull cleanup
  - Capped scorch decals
  - `MAX_CAMERA_ZOOM = 8.0`
  - Grouped HUD + subsystems / 8-sector panel
  - Multi-target PD / secondary turrets
  - Torpedo bomber engagement range
- **Backlog (§10)**: explicitly deferred.
