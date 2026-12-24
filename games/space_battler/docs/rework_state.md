# Space Battler Rework — Phase 1 State

Branch: `feat/space-battler-rework-p1`

## Commits on `feat/space-battler-rework-p1`

- `877612e` — Phase 1 rework vertical slice (8-zone armor, 5 subsystems, `MAX_WORKER_MOUNTS = 32768`, `SPATIAL_CELL_SIZE = 512`, `DEFAULT_ARENA_RADIUS = 7000`, `MIN_CAMERA_ZOOM = 0.025`, `SIMULATION_SNAPSHOT_VERSION = 3`, `SHIP_STRIDE = 24`, ballistics rework, G-limit kinematics, presets, bench).
- `e609720` — Rework presets wired into UI + initial hull silhouettes.
- `6b3a536` — `applySubsystemDamage`, `tickCrewRepair`, `WeaponDefinition` ballistic fields + `setBallisticMeta`, broadside Giant AI fix (`-90.2°..-91.7°`), initial balance pass.
- `416cad4` — Grouped range overlays (1 per weapon type), clean Giant hulls (removed legacy stacking), capped scorch decals (`18u`), `MAX_CAMERA_ZOOM = 8.0`, aft-swept mosquito wings, `VesselInspector` grouped hardpoints + 5 subsystems + 8-sector armor, `empty_void` arena.
- `9a0dcda` — Multi-target turret spread (`36` distinct mosquito targets at `t=15s`), `BOMBER_STANDOFF = 1650u`.
- `f058e91` — Exact giant ellipse hitboxes (`328×168` / `352×124`, `sweptEllipseHit` + `directionalSurfaceRadius`), structural subsystem bleed-through on deep hull breaches, mosquito arc `±60°`, copyable `#ID` chip, unified weapon-type range legend.
- `b0a69fa` — 4-pass redesigned Canvas 2D hulls (`humanGiantHull.ts`, `alienGiantHull.ts`).
- `85c6e6d` — Fleet Builder cleaned to 4 active Phase 1 archetypes; verified `OffscreenCanvas` sprite baking (`3864×3864` base, `1932×1932` / `966×966` mipmaps, 1× `drawImage`/frame + live turrets) and gated `drawAnimatedHullDetails` for `hullModel` ships.

## Balance Diagnostic (`seed=42`, `empty_void`, `7000u`, `180 s` cap)

| Preset | Duration | Winner | Notes |
|---|---|---|---|
| `giant_vs_giant` | `68.1 s` | T0 wins | `103k / 33.2k` damage |
| `giant_vs_100_mosquitoes` | `38.5 s` | T0 wins | `58` T1 shots / `1,624` dmg; `36` distinct targets across `62` targeting turrets at `t=15s` |
| `giant_vs_20_bombers` | `17.6 s` | T0 wins | `32` torps / `0` dmg |

## Verification Snapshot

- `tsc --noEmit`: exit `0`.
- `lint:space-battler`: `0 errors` (`16` pre-existing warnings).
- `vitest`: engine/rework tests green (`7` pre-existing legacy UI dropdown assertions in `fleetBuilder.test.ts` / `fleetBuilderMatchups.test.ts` from hiding old dropdowns).

## Art Concept Selection

- Nano Banana gallery ready: **2/5 Human** + **4/5 Alien** concepts generated (`4` hit transient HTTP 503).

## Locked Design Direction & Next Steps

- **Graviton beam / singularity pulse**: heavy structural/`overpen` impact against armor + `mainEngines`/`thrusters` (no anti-rotation debuff).
- **Quark disruptor**: shields + `reactor` disruption (after base weapon calibration).
- **Next**:
  1. Pick final Human/Alien concept direction (or retry 4 HTTP 503 concepts).
  2. Tune torpedo bomber survivability / salvo break-through.
  3. Clean up the 7 legacy UI dropdown test assertions.
  4. Prototype Graviton / Quark weapons.
- **§10 Backlog**: explicitly deferred.
