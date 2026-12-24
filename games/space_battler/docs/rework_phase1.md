# Space Battler Rework — Phase 1 Vertical Slice

Concise reference for the Phase 1 giant-ship rework on branch `feat/space-battler-rework-p1-slice`.

## Core Constants & Layout

| Constant | Value | File |
|---|---|---|
| `SPATIAL_CELL_SIZE` | `512` | `frontend/src/engine/spatialGridConstants.ts` |
| `DEFAULT_ARENA_RADIUS` | `7000` | `frontend/src/engine/arenaBoundary.ts` |
| `MIN_CAMERA_ZOOM` | `0.025` | `frontend/src/canvas/tacticalCamera.ts` |
| `SIMULATION_SNAPSHOT_VERSION` | `3` | `frontend/src/engine/simulationWorkerProtocol.ts` |
| `MAX_WORKER_MOUNTS` | `32768` | `frontend/src/engine/simulationWorkerProtocol.ts` |
| `SHIP_STRIDE` | `24` | `frontend/src/engine/simulationWorkerProtocol.ts` |
| `BROADSIDE_FLIP_COOLDOWN` | `52` s (45–60 s range) | `frontend/src/engine/flightCapitalManeuvers.ts` |

## New Modules

- **`damageModel.ts`**: 8-sector directional armor, subsystem health (`SUBSYSTEM_KEYS`: thruster/mainEngine ratios consumed by navigation), and penetration/ricochet resolution.
- **`reworkProfiles.ts`**: Vertical-slice hull factories (`createHumanBroadsideGiant`, `createAlienNoseSniperGiant`, `createMosquito`, `createTorpedoBomber`) with G-limited turning (`maxLateralG`), nose/stern armor weighting, and large turret complements.
- **`reworkPresets.ts`**: Deterministic Mulberry32-seeded scenario builders:
  - `giant_vs_giant` (2 giants)
  - `giant_vs_100_mosquitoes` (1 giant + 100 mosquitoes in 3 rings)
  - `giant_vs_20_bombers` (1 giant + 20 torpedo bombers in arc)
  - `assembleReworkStressScenario` (4 giants + 250 mosquitoes = 254 ships, 474 active turrets)
- **`turretPool.ts`**: Contiguous typed turret pool (`turretStartIndex` / `turretCount`) backing worker snapshot packing.
- **`spatialGridConstants.ts`**: Shared broadphase cell size (`SPATIAL_CELL_SIZE = 512`) for separation and projectile grids.

## Benchmark (`bench/reworkSliceBench.ts`)

Measured on `assembleReworkStressScenario(42)` for 300 ticks (5 s @ 60 Hz):

- Ships: `254` | Active turrets: `474` | Snapshot `byteLength`: `917568`
- `avg`: `5.347 ms/tick` | `p95`: `9.672 ms/tick` | `max`: `63.339 ms/tick`

## Notes

- `navigationContext.ts` / `separationSpatialGrid.ts` and `projectileSpatialGrid.ts` share `SPATIAL_CELL_SIZE = 512`.
- Worker snapshot protocol bumped to v3 with `SHIP_STRIDE = 24` and `MAX_WORKER_MOUNTS = 32768`.
- `shipNavigationSystem.ts` applies `computeEffectiveTurnRate` (`maxLateralG / Math.max(speed, 1)`) scaled by subsystem thruster/main-engine health ratios.
- Legacy test expectations updated for `DEFAULT_ARENA_RADIUS = 7000`, `SPATIAL_CELL_SIZE = 512`, and `turretStartIndex` allocation order.
