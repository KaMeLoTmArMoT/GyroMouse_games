# Space Battler Profiling and Optimization

Run commands from `games/space_battler/frontend`. Compare timings under identical hardware and load.

- **Step-Over-Step Benchmarking Rule:** Always benchmark each optimization wave/sub-step against its immediate predecessor (`Wave N-1 -> Wave N`) on identical presets, seeds, and hardware. Include a cumulative `Baseline -> Wave N` summary only at the end.

## Benchmark & Balance Scripts

Run npm scripts from the repo root (or direct `tsx` paths from `games/space_battler/frontend`).

| Command | Purpose |
|---|---|
| `npm run bench:rework` | Unified Phase 1 rework balance table (all 24 presets, including `mosquito_warp_waves`) and stress benches (`--preset <id\|all\|stress\|proj-stress\|mega-stress\|capital-wall>`, `--seeds <csv>`, `--max-time <sec>`, `--format table\|json`, `--profile`) |
| `npm run bench:scenarios` | Scenario benchmarks in parallel (`worker_threads`), or sequential regression gate with `--check` (`--breakdown`, `--save-baseline`, `--check`) |
| `npm run bench:swarm` | Parameterized `strike_craft` swarm profiling (`--size`, `--ticks`, `--passes`) with phase/subphase timings |
| `npm run bench:diag` | Focused engine diagnostic micro-benchmark (`bench/diag.ts`) |
| `npx tsx games/space_battler/frontend/bench/run.ts` | Standalone benchmark runner (`bench/run.ts`) |
| `npx tsx games/space_battler/frontend/bench/drift.ts` | Determinism / drift check (`bench/drift.ts`) |

```powershell
# All 24 rework presets (mixed_strike runs seeds 1,7,19,42,99; others seed 42)
npm run bench:rework

# Single preset, custom seeds, JSON output
npm run bench:rework -- --preset alien_vs_mixed_strike --seeds 1,42 --max-time 180 --format json

# 300-tick stress & high-projectile multi-class stress benchmarks (with optional phase/transport profiling)
npm run bench:rework -- --preset stress --profile
npm run bench:rework -- --preset proj-stress --profile

# Scenario & swarm benchmarks
npm run bench:scenarios
npm run bench:swarm -- --size 500 --ticks 600 --passes 3
npx tsx games/space_battler/frontend/bench/swarm.ts
```

- `bench/swarm.ts` runs directly through `tsx` (no Vitest interception) and tests three 200-ship
  scenarios (Corvettes / Strike craft per team: `0/100`, `50/50`, `100/0`) with enlarged hulls,
  warming up 30 ticks and measuring 300 updates at `1/60` s. Reports `corvettesPerTeam`, `ticks`,
  `mean`, `p50`, `p95`, `max` (ms), final alive count, and peak projectile count.

## Vitest Profiling Suite

```powershell
# Normal fast CI check (sets SKIP_HEAVY_TESTS=1; skips profiling)
npm run test:fast

# Opt-in diagnostic profiling (plain + instrumented, 300 ticks per composition)
$env:SWARM_PROFILE='1'
npx vitest run tests/swarmProfiling.test.ts --reporter=verbose
Remove-Item Env:SWARM_PROFILE
```

Reports timing percentiles, alive/projectile counts, and per-subsystem call counts plus
inclusive/self ms (`sim.update` total vs. navigation, separation, obstacle correction, collision,
projectile, and weapon phases). State equality verifies instrumentation preserves outcomes; timings
are diagnostic, not pass/fail thresholds.

## Runtime Performance HUD

In the Battle tab, toggle **Perf** in the speed controls (persisted in `localStorage`; turning off
clears samples). Refreshes every 250 ms, retaining up to 160 frame intervals (sampled while focused
and visible) and 160 fixed simulation-step durations:

- **FPS / Frame:** Reciprocal of latest frame interval and interval in ms.
- **Frametime sparkline:** Capped at 50 ms (`<=16.7 ms` green, `<=33 ms` amber, `>33 ms` red).
- **1% / 0.1% low:** FPS from the average of the slowest 1% / 0.1% of stored intervals (at 160
  samples, 0.1% low is the single slowest frame).
- **Sim step avg:** Mean wall-clock latency of fixed simulation ticks in microseconds (μs; divide
  by 1000 for ms).

## Architecture Optimizations & Determinism Invariants

- **Hot-path optimizations:** 7-phase `GameLoop` orchestrates updates; `NavigationContext` pools pre-indexed ship data, team anchors, and haven occupancy; `FighterMissionSystem` deduplicates wing updates; Temporal Slicing (`K=4..5`) and staggered AI cadences spread per-tick work; fire control tracks incoming missile payloads and ordnance avoidance prunes candidates early; `SeparationSpatialGrid` reuses typed-array cells; candidate scoring avoids per-candidate allocations; `ShipSpriteCache` caches static hulls; viewport culling skips offscreen entities/effects.
- **FORBIDDEN:** Nested O(N) full-population scans in 60 Hz loops (e.g., scanning `aliveShips`
  per ship/mount; scalar AABB rejection alone does not remove quadratic traversal).
- **REQUIRED:** Reuse phase-local blackboards (`NavigationContext`), team worklists, or spatial
  grids (`SeparationSpatialGrid`) with conservative clearance/braking bounds, scalar AABB
  narrow-phase pruning, and phase-boundary invalidation.
- **Determinism:** Preserve tie-breaking (`ship.id < peer.id`) and floating-point accumulation
  order (`SeparationSpatialGrid` emits ascending original source indices). Verify final combat-state
  hashes, behavior tests, and browser RTF separately when changing indexing or iteration.

## Future Roadmap

- **GPU rendering trigger:** Upgrade from Canvas 2D only when render frametime exceeds `4–5 ms/frame` at `2,000+` active projectiles/particles (verified via the Runtime Performance HUD).
- **Three.js `InstancedMesh`:** Preferred 2.5D path — zero new workspace dependencies (Three.js is already present) and adds depth/parallax headroom.
- **PixiJS v8:** Alternative if 2D WebGL/WebGPU sprite-batching parity is preferred over 2.5D depth.
- **`ShipState` SoA / TypedArrays:** Deferred; retain current object layout unless tick profiling (`SWARM_PROFILE=1`) reveals a GC or memory-layout bottleneck.
- **Cloudflare Pages (`COOP`/`COEP`):** Serve `_headers` with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` to unlock `SharedArrayBuffer` for lock-free snapshot ring buffers at `>500+` ships.
- **Optional `bun` tooling:** Use `bun` for faster installs and direct `.ts` bench/CLI execution (`bench/swarm.ts`, `bench/archetypes.ts`).
- **Vitest runtime:** Keep Vitest test/profiling suites on Node 24 on Windows.

## 500v500 60 Hz Milestone & Scaling Ceiling

- **`500v500` (`1,000` `strike_craft`) milestone:** Reduced from `70.60 ms/tick` to **`16.38 ms/tick` avg** (`p50 15.48 ms`, `p95 21.97 ms`, **4.31× speedup**, under the `16.67 ms` 60 Hz budget).
- **Key subphase wins:**
  - `FighterSys.updateCycle`: `24.03 → 2.78 ms`
  - `nav.shipNav`: `19.51 → 2.43 ms`
  - `nav.findTarget`: `7.70 → 2.18 ms`
  - `fc.acquire`: `5.54 → 1.93 ms`
  - `FighterSys.updateWings`: `6.15 → 1.88 ms`
  - `nav.prepCtx`: `3.63 → 0.63 ms`
- **Rendering:** Canvas2D LOD, hull-cache, and shield-clip fixes (`2402c33`) keep frame rendering lean alongside high-count swarms.
- **Worker caps & soft cap:** `SimulationWorkerProtocol` v3 (`SHIP_STRIDE = 24`) caps snapshots at `MAX_WORKER_SHIPS = 2048`, `MAX_WORKER_MOUNTS = 32768`, and `MAX_WORKER_PROJECTILES = 6144` (`983,104` bytes/buffer). `ShipWeaponSystem.fireWeapon()` enforces `PROJECTILE_SOFT_CAP = MAX_WORKER_PROJECTILES - 64` (`6080`), recycling the oldest non-missile projectile so `packSimulationSnapshot()` never throws `RangeError`.
- **`6144` projectile cap gate & rollback criteria:**
  - **Targets:** `proj.step <= 1.5 ms avg / <= 2.5 ms p95`, total tick `<= 10 ms avg / <= 14 ms p95`, transport pack (`metadataPack + snapshotPack`) `<= 1.0 ms/tick`, browser render `<= 8 ms/frame`.
  - **Rollback to `4096` if:** `proj-stress` p95 `> 14.0 ms`, transport pack `> 2.0 ms/tick`, or browser frame time `> 16.67 ms` above `3,000` active projectiles.
- **Wave 1 & Wave 2 optimization results (Ryzen 7 7700, Node 24, `1/60` s):**
  - `bench:swarm --size 300 --ticks 300` (600 ships, `aliveEnd=539`, `avgProj=157.7`, `maxProj=468`):
    - Baseline → Wave 1 (`fc.acquire` spatial grid + `nav.findTarget` O(1) wing/capital fast paths): `avg 14.320 → 6.741 ms`, `p95 23.589 → 10.738 ms`, `p99 28.032 → 16.658 ms` (`fc.acquire 3.832 → 0.703 ms`, `nav.findTarget 3.181 → 0.283 ms`).
    - Wave 1 → Wave 2 (single-pass `ProjectileEngine` spatial-grid bitset + scalar ellipse hit): `avg 6.741 → 6.087 ms`, `p95 10.738 → 8.860 ms`, `p99 16.658 → 11.467 ms`, `max 28.616 → 27.325 ms` (`proj.step 0.344 → 0.156 ms`, **2.2×** faster).
  - `bench:rework --preset stress` (254 ships, 498 turrets, `maxProjectiles=415`):
    - Baseline → Wave 1 → Wave 2: `avg 8.345 → 5.279 → 5.007 ms`, `p95 13.030 → 8.463 → 7.440 ms`, `max 65.795 → 43.639 → 39.932 ms`.
  - `bench:rework --preset proj-stress --profile` (488 ships, 1,792 turrets, 60 warmup + 300 ticks, `avgProj=701.6`, `maxProj=894`, `maxMissiles=296`, `maxNonMissiles=762`):
    - Wave 2: `avg 30.121 ms`, `p95 40.510 ms`, `p99 46.615 ms`, `proj.step 1.775 ms avg / 2.877 ms p95`, `snapshotPack 0.329 ms`, `metadataPack 4.786 ms`.
    - Wave 3 (worker `MessageChannel` yield + coalesced `publish()` + fixed-schema `SimulationPresentationMetadataPacker` + flat turret/missile arrays + 4 Hz `FleetBreakdown`): `metadataPack 4.786 → 0.228 ms/tick` (**21.0×** faster), `snapshotPack 0.329 → 0.349 ms/tick` (combined transport `5.115 → 0.577 ms/tick`, under the `1.0 ms/tick` gate); on `stress` (254 ships, 498 turrets): `snapshotPack 0.089 ms`, `metadataPack 0.083 ms` (`0.172 ms/tick` combined). Note from Wave 3 `proj-stress --profile` top phases: **`fc` (45.2%) + `nav` (34.5%)** dominate 488-ship / 1,792-turret battles (~80% of tick time), so future sim work should target fire control & navigation before projectiles (`proj.step`).
    - Wave 4 (render-side projectile optimization in `projectileRenderer.ts`, `glowSprites.ts`, `effectsRenderer.ts`): cached `projectileSeed` in a `WeakMap<ProjectileState, number>` (eliminating per-frame FNV-1a string hashing), batched the projectile loop under a single `ctx.save()/restore()` using direct `ctx.setTransform(...)` multiplication against the captured world-to-screen `DOMMatrix` + `Math.hypot` direction normalization (zero per-projectile `save/translate/rotate/restore` and zero `atan2/cos/sin`), and pre-baked composite projectile sprites (`projectileCompositeSprite`) collapsing each plasma bolt (3→1), railgun tracer (5→1; 15→3 per main-caliber triple micro-salvo), PD/flak tracer (3→1), and missile hull (7→1) into a single `drawImage` call while keeping full vector fallbacks for headless tests. Micro-bench (`bench/renderProjectileBench.ts`, 3,000 projectiles): `0.339 → 0.223 ms/frame` (**-34.2%**), `ctx.save/restore 3000 → 1`, `fill/stroke 16081 → 443`.
    - Wave 5a (`a56dca9` — tick-cached missile threat, empty-LOS fast-skip, batched ship grid scans): reduced `fc` and `nav` overhead on `proj-stress` while preserving bit-exact outcomes (`avgProj=701.6`, `maxProj=894`).
    - Wave 5b (`7d7ba8d` — fire-control hoisting, pre-indexed spinal/beam turrets, cached nav scales): `proj-stress` `avg 23.872 ms`, `p95 31.277 ms` (`fc 8.624 ms`, `nav 9.262 ms`, `broadphase 2.143 ms`, `proj.step 1.702 ms`, `col 1.492 ms`; note: Wave 5b run experienced mild host CPU contention); `bench:swarm --size 300 --ticks 300`: `avg 6.1129 ms`, `p95 8.9723 ms` (`aliveEnd=539`, `avgProj=157.7`, `maxProj=468`).
    - Wave 5c (step-over-step `Wave 5b → Wave 5c` — `WeakMap` per-ship spinal/beam & PD turret profile cache in `NavigationContext.reset()`, `distSq` + closing-dot early-reject in strike-vs-capital shield clamp, `maxObstacleSpeedBound()` in `SeparationSpatialGrid`/`obstacleCourseCorrection`, and `tetheredPass` pre-scan early-exit + pooled `Float64Array` repulsor budgets + scalar vector math in `CollisionContactSolver`):
      - `proj-stress --profile`: Total `avg 23.872 → 22.387 ms` (**-6.2%**), `p95 31.277 → 29.344 ms` (**-6.2%**, `p99 35.263 ms`, `max 44.073 ms`); `fc 8.624 → 8.445 ms` (**-2.1%**), `nav 9.262 → 8.256 ms` (**-10.9%**), `broadphase 2.143 → 2.035 ms` (**-5.0%**), `proj.step 1.702 → 1.650 ms` (**-3.1%**), `col 1.492 → 1.350 ms` (**-9.5%**); transport `snapshotPack 0.331 ms`, `metadataPack 0.216 ms` (`0.547 ms/tick` combined); bit-exact determinism (`avgProj=701.6`, `maxProj=894`, `maxMissiles=296`, `maxNonMissiles=762`).
      - `bench:swarm --size 300 --ticks 300`: `avg 6.1129 → 6.1336 ms` (`+0.3%`, within noise; instrumented `5.5903 ms/tick`), `p95 8.9723 → 8.9279 ms` (`-0.5%`, `p99 14.2892 ms`, `max 28.0147 ms`); bit-exact determinism (`aliveEnd=539`, `avgProj=157.7`, `maxProj=468`).
    - Wave 6a (HEAD `ae75f65`, `649af6e` sits above it — H1–H5 + N1 range/quadrant fire-control pruning & nav precomputes):
      - `proj-stress` (120t): `avg=24.287 ms`; `opCounters`: `gridCellsScanned 9,909,654 → 4,896,551` (**-50.6%**), `candidatesTested 48,255,093 → 14,925,054` (**-69.1%**), `losChecks 5,796,299 → 0` (**-100%**), `missileThreatCalls=754,523`, `projectileHitTests=2,672,291`.
      - `mega-stress` (120t): `avg 59.007 → 53.064 ms` (**-10.1%**), `p95=66.003 ms`, `fc 19.442 → 13.982 ms` (**-28.1%**), `nav=26.319 ms`, `broadphase=3.972 ms`, `proj.step=3.732 ms`, `col=3.696 ms`; `opCounters`: `gridCellsScanned=9,504,315`, `candidatesTested=33,284,193`, `losChecks=0`, `missileThreatCalls=1,565,432`, `projectileHitTests=6,363,031`.
    - Wave 6b (step-over-step `Wave 6a → Wave 6b` — N2 dual-layer `SeparationSpatialGrid` + N3 `FighterMissionSystem` LUT & enemy `strike_craft` exclusion from the 16-slot `obstaclePool` + N4 team projectile grid):
      - `proj-stress` (120t): `avg 24.287 → 19.347 ms` (**-20.3%**), `p95=25.123 ms`, `fc=7.057 ms`, `nav=7.582 ms`, `broadphase=1.509 ms`, `proj.step=0.945 ms`, `col=1.605 ms`; `opCounters`: `gridCellsScanned 4,896,551 → 3,888,973` (**-20.6%**), `candidatesTested 14,925,054 → 14,894,176` (**-0.2%**), `losChecks=0`, `missileThreatCalls 754,523 → 747,830` (**-0.9%**), `projectileHitTests 2,672,291 → 309,777` (**-88.4%**).
      - `mega-stress` (120t): `avg 53.064 → 46.038 ms` (**-13.2%**), `p95 66.003 → 56.767 ms` (**-14.0%**), `fc 13.982 → 13.844 ms` (**-1.0%**), `nav 26.319 → 21.957 ms` (**-16.6%**), `broadphase 3.972 → 3.859 ms` (**-2.8%**), `proj.step 3.732 → 1.518 ms` (**-59.3%**), `col 3.696 → 3.498 ms` (**-5.4%**); `opCounters`: `gridCellsScanned 9,504,315 → 7,847,878` (**-17.4%**), `candidatesTested 33,284,193 → 33,280,013` (**-0.01%**), `losChecks=0`, `missileThreatCalls 1,565,432 → 1,564,125` (**-0.08%**), `projectileHitTests 6,363,031 → 603,499` (**-90.5%**).
      - `bench:swarm` (300v300, 300t): `avg=5.256 ms/tick` (vs `8.085 ms/tick` if enemy `strike_craft` stay in `obstaclePool`, **+53.8%** slower). New deterministic baseline: `aliveEnd=539`, `avgProj=158.43`, `maxProj=475` (due to N3 excluding enemy `strike_craft` from the 16-slot `obstaclePool`; N2/N4/LUT verified bit-exact with HEAD).
    - **Wave 7a** (step-over-step `Wave 6b → Wave 7a` — `fireControl.ts` `K=8` / PD `K=4` staggered re-acquisition + 60 Hz `validateRetainedTarget`; `shipNavigationSystem.ts` + `fighterMissionSystem.ts` `K=3` strike-craft steering/cycle stagger + `GIANT_TURN_HOLD_S = 2.0` hysteresis; `flightBehaviors.ts` `1.5 s` Giant `escapeSide` hold):

      | Scenario / Metric | Wave 6b | Wave 7a | Delta |
      |---|---:|---:|---:|
      | `proj-stress` (120t) `avg` | `19.347 ms` | `14.908 ms` | `-4.439 ms` (**-22.9%**) |
      | `proj-stress` (120t) `p95` | `25.123 ms` | `21.235 ms` | `-3.888 ms` (**-15.5%**) |
      | `proj-stress` `fc` / `nav` / `broadphase` / `proj.step` / `col` | `7.057` / `7.582` / `1.509` / `0.945` / `1.605 ms` | `2.344` / `7.718` / `1.561` / `0.981` / `1.632 ms` | `fc` **-66.8%**, `nav` +1.8%, `bp` +3.4%, `proj` +3.8%, `col` +1.7% |
      | `proj-stress` `gridCellsScanned` | `3,888,973` | `893,784` | **-77.0%** |
      | `proj-stress` `candidatesTested` | `14,894,176` | `3,091,475` | **-79.2%** |
      | `proj-stress` `losChecks` / `missileThreatCalls` / `projectileHitTests` | `0` / `747,830` / `309,777` | `0` / `184,503` / `271,839` | `0` / **-75.3%** / **-12.2%** |
      | `mega-stress` (120t) `avg` | `46.038 ms` | `36.822 ms` | `-9.216 ms` (**-20.0%**) |
      | `mega-stress` (120t) `p95` | `56.767 ms` | `48.392 ms` | `-8.375 ms` (**-14.8%**) |
      | `mega-stress` `fc` / `nav` / `broadphase` / `proj.step` / `col` | `13.844` / `21.957` / `3.859` / `1.518` / `3.498 ms` | `4.474` / `21.860` / `3.959` / `1.557` / `3.539 ms` | `fc` **-67.7%**, `nav` -0.4%, `bp` +2.6%, `proj` +2.6%, `col` +1.2% |
      | `mega-stress` `gridCellsScanned` | `7,847,878` | `1,751,081` | **-77.7%** |
      | `mega-stress` `candidatesTested` | `33,280,013` | `6,757,142` | **-79.7%** |
      | `mega-stress` `losChecks` / `missileThreatCalls` / `projectileHitTests` | `0` / `1,564,125` / `603,499` | `0` / `393,831` / `546,469` | `0` / **-74.8%** / **-9.4%** |
      | `bench:swarm` (300v300, 300t) `avg` | `5.256 ms/tick` | `5.06 ms/tick` | `-0.196 ms` (**-3.7%**) |
      | `bench:swarm` `aliveEnd` / `avgProj` / `maxProj` | `539` / `158.43` / `475` | `528` / `155.3` / `467` | staggered cadence baseline |

      - **Wave 7a Assessment:** `proj-stress` (`488` ships, `1,792` turrets) is now under the 60 Hz budget (`14.908 ms/tick` avg, `p95=21.235 ms`), and `fc` dropped by **~67%** on both stress presets (`gridCellsScanned -77%`, `candidatesTested -79%`, `missileThreatCalls -75%`). **`mega-stress` (`976` ships, `3,584` turrets) is NOT yet `<= 16.67 ms/tick`** (`36.822 ms/tick`, `RTF ~0.45×`). Remaining bottleneck for **Wave 7b**: **`nav` dominates at `21.860 ms` (`59.4%` of tick)**, followed by `fc` (`4.474 ms`, `12.2%`), `broadphase` (`3.959 ms`, `10.8%`), `col` (`3.539 ms`, `9.6%`), `proj.step` (`1.557 ms`, `4.2%`), and `lifecycle` (`1.359 ms`, `3.7%`). Wave 7b should target `nav`, `broadphase`, and `col` (e.g., flat `TypedArray` SoA / WASM hot loops).
    - **Wave 7b** (step-over-step `Wave 7a → Wave 7b` — eliminate `nav` O(N) scans & `beamEscape` allocations):
      - **Changes:** `flightBehaviors.ts` (use `teamEnemyCapitals`/`capitalsByTeam` + scalar math in `imminentSkirmishThreat`/`skirmishFleetSide`/`HitAndRunSkirmishBlock`, zero-alloc scratch `computeBeamEscape` in `OrdnanceAvoidanceBlock`), `flightCapitalManeuvers.ts` (`teamEnemyCapitals` in `defensiveStandoff`/`carrierStandoffVelocity` when undamaged, drop duplicate `defensiveStandoff` call in `capitalIntent`), `fighterMissionSystem.ts` (remove `STRIKE_CYCLE_STAGGER` / `navTick` cache skip), `shipNavigationSystem.ts` (skip redundant `separation()` for non-wingman `missile_frigate`, query `separationGrid.queryNonStrike()` with `GRID_FLAG_CAPITAL` when `aliveCapitals.length > 16`).

      | Scenario / Metric | Wave 7a | Wave 7b | Delta |
      |---|---:|---:|---:|
      | `proj-stress` (120t) `avg` | `14.908 ms` | `18.442 ms` | `+3.534 ms` (+23.7%)* |
      | `proj-stress` (120t) `p95` | `21.235 ms` | `29.454 ms` | `+8.219 ms` (+38.7%)* |
      | `proj-stress` `fc` / `nav` / `broadphase` / `proj.step` / `col` | `2.344` / `7.718` / `1.561` / `0.981` / `1.632 ms` | `3.160` / `8.645` / `2.047` / `1.445` / `2.198 ms` | `nav` share `51.8% → 46.9%` (`nav/bp` `4.94× → 4.22×`, **-14.6%**) |
      | `proj-stress` `gridCellsScanned` | `893,784` | `892,735` | `-1,049` (-0.1%) |
      | `proj-stress` `candidatesTested` | `3,091,475` | `3,087,612` | `-3,863` (-0.1%) |
      | `proj-stress` `losChecks` / `missileThreatCalls` / `projectileHitTests` | `0` / `184,503` / `271,839` | `0` / `184,978` / `274,362` | `0` / +0.3% / +0.9% |
      | `mega-stress` (120t) `avg` | `36.822 ms` | `41.189 ms` | `+4.367 ms` (+11.9%)* |
      | `mega-stress` (120t) `p95` | `48.392 ms` | `61.906 ms` | `+13.514 ms` (+27.9%)* |
      | `mega-stress` `fc` / `nav` / `broadphase` / `proj.step` / `col` | `4.474` / `21.860` / `3.959` / `1.557` / `3.539 ms` | `5.765` / `21.863` / `5.034` / `2.056` / `4.565 ms` | `nav` share `59.4% → 53.1%` (`nav/bp` `5.52× → 4.34×`, **-21.4%**) |
      | `mega-stress` `gridCellsScanned` | `1,751,081` | `1,752,374` | `+1,293` (+0.1%) |
      | `mega-stress` `candidatesTested` | `6,757,142` | `6,737,525` | `-19,617` (-0.3%) |
      | `mega-stress` `losChecks` / `missileThreatCalls` / `projectileHitTests` | `0` / `393,831` / `546,469` | `0` / `392,481` / `556,953` | `0` / -0.3% / +1.9% |
      | `bench:swarm` (300v300, 300t) `avg` | `5.06 ms/tick` | `6.51 ms/tick` (`4.41` inst.) | `+1.45 ms` (+28.7%)* |
      | `bench:swarm` `aliveEnd` / `avgProj` / `maxProj` | `528` / `155.3` / `467` | `524` / `155.3` / `467` | `STRIKE_CYCLE_STAGGER` removed |

      - **\*Host timing note:** Single-pass wall-clock times showed ~27–35% uniform slowdown on untouched phases (`broadphase`, `fc`, `col`, `proj.step`) and `bench:swarm` uninstrumented (`6.51 ms`) vs instrumented (`4.41 ms`). Normalized against untouched `broadphase`, `nav` dropped **-14.6%** on `proj-stress` and **-21.4%** on `mega-stress`.
      - **Wave 7b `mega-stress` breakdown & Wave 7c recommendation:** `nav` `21.863 ms` (**53.1%**), `fc` `5.765 ms` (**14.0%**), `broadphase` `5.034 ms` (**12.2%**), `col` `4.565 ms` (**11.1%**), `proj.step` `2.056 ms` (**5.0%**), `lifecycle` `1.816 ms` (**4.4%**), `telemetry` `0.087 ms` (**0.2%**). **Recommendation: Wave 7c (WASM SoA / `updateCycle` 16-sector optimization) IS needed** — even discounting host variance (~`30–32 ms/tick`), `mega-stress` remains ~2× above the `16.67 ms` 60 Hz budget, and `nav` (`FighterSys.updateCycle` `0.717 ms/tick` + `updateWings` `0.667 ms/tick` in `bench:swarm`) plus `broadphase`/`col` still dominate.
    - **Wave 7c (pure-JS)** (step-over-step `Wave 7b → Wave 7c` — 3-layer collision grid & flat `FighterSys` pools; WASM SoA was skipped after ROI evaluation showed <5% gain without SIMD):
      - **Changes:** `collisionContactSolver.ts` (3-layer grid `nonStrike` / `strike0` / `strike1` + `gridMeta` + `tetheredCount`/`tethersDirty` tracking), `fighterMissionSystem.ts` (flat typed-array `obs*` / `peer*` pools replacing object pools + `ensureWings` fast path over `hulls.get("strike_craft")`), `flightBehaviors.ts` (remove redundant nested corvette branch in `calculateSeparation`).

      | Scenario / Metric | Wave 7b | Wave 7c | Delta |
      |---|---:|---:|---:|
      | `proj-stress` (120t) `avg` | `18.442 ms` | `12.339 ms` | `-6.103 ms` (**-33.1%**)* |
      | `proj-stress` (120t) `p95` | `29.454 ms` | `18.935 ms` | `-10.519 ms` (**-35.7%**)* |
      | `proj-stress` `fc` / `nav` / `broadphase` / `proj.step` / `col` | `3.160` / `8.645` / `2.047` / `1.445` / `2.198 ms` | `2.272` / `6.269` / `1.503` / `1.028` / `0.626 ms` | `col` **-71.5%** (share `11.9% → 5.1%`, `col/bp` `1.074× → 0.417×`, **-61.2%**); `nav/bp` `4.223× → 4.171×` (-1.2%) |
      | `proj-stress` `gridCellsScanned` | `892,735` | `892,735` | `0` (exact) |
      | `proj-stress` `candidatesTested` | `3,087,612` | `3,087,612` | `0` (exact) |
      | `proj-stress` `losChecks` / `missileThreatCalls` / `projectileHitTests` | `0` / `184,978` / `274,362` | `0` / `184,978` / `274,362` | `0` / `0` / `0` (exact) |
      | `mega-stress` (120t) `avg` | `41.189 ms` | `29.600 ms` | `-11.589 ms` (**-28.1%**)* |
      | `mega-stress` (120t) `p95` | `61.906 ms` | `44.004 ms` | `-17.902 ms` (**-28.9%**)* |
      | `mega-stress` `fc` / `nav` / `broadphase` / `proj.step` / `col` | `5.765` / `21.863` / `5.034` / `2.056` / `4.565 ms` | `4.351` / `17.036` / `3.903` / `1.568` / `1.306 ms` | `col` **-71.4%** (share `11.1% → 4.4%`, `col/bp` `0.907× → 0.335×`, **-63.1%**); `nav/bp` `4.343× → 4.365×` (+0.5%) |
      | `mega-stress` `gridCellsScanned` | `1,752,374` | `1,752,374` | `0` (exact) |
      | `mega-stress` `candidatesTested` | `6,737,525` | `6,737,525` | `0` (exact) |
      | `mega-stress` `losChecks` / `missileThreatCalls` / `projectileHitTests` | `0` / `392,481` / `556,953` | `0` / `392,481` / `556,953` | `0` / `0` / `0` (exact) |
      | `bench:swarm` (300v300, 300t) `avg` | `6.51 ms/tick` (`4.41` inst.) | `6.24 ms/tick` (`5.14` inst.) | `-0.27 ms` (-4.1%) |
      | `bench:swarm` `aliveEnd` / `avgProj` / `maxProj` | `524` / `155.3` / `467` | `524` / `155.3` / `467` | 100% bit-identical |

      - **\*Host timing note:** Untouched phases (`broadphase`, `fc`, `proj.step`) ran ~22–29% faster than the Wave 7b run due to lower host CPU load. Normalized against `broadphase`, the real pure-JS Wave 7c win is `col` dropping **-61.2%** (`proj-stress`) and **-63.1%** (`mega-stress`) while preserving exact `opCounters` and `bench:swarm` outcomes.
      - **Cumulative `Wave 6b → Wave 7c` summary:** `proj-stress` (120t) `19.347 → 12.339 ms` (**-36.2%**), `mega-stress` (120t) `46.038 → 29.600 ms` (**-35.7%**), `bench:swarm` (300v300, 300t) `5.256 → 6.24 ms/tick` (`+18.7%`, staggered cadence + host variance).

### Cumulative Summary (Baseline → Wave 7c)

Exact recorded numbers from the sections above (`—` = not measured in that wave; `*` = host CPU contention variance noted above).

| Milestone | Key Focus | `bench:swarm` 300v300 (`avg`) | `proj-stress` (`avg`) | `mega-stress` (`avg`) | Other Recorded Win |
|---|---|---:|---:|---:|---|
| Baseline | Pre-Wave 1 baseline | `14.320 ms` | — | — | `stress` `8.345 ms` |
| **Wave 1** | `fc.acquire` spatial grid + `nav.findTarget` fast paths | `6.741 ms` | — | — | `stress` `5.279 ms` |
| **Wave 2** | Single-pass `ProjectileEngine` grid bitset + scalar ellipse hit | `6.087 ms` | `30.121 ms` (300t) | — | `stress` `5.007 ms`; `proj.step` `0.344 → 0.156 ms` (swarm) |
| **Wave 3** | Worker `MessageChannel` yield + coalesced `publish()` + fixed-schema metadata packer | — | — | — | `proj-stress` transport `5.115 → 0.577 ms/tick` |
| **Wave 4** | Render projectile batching + pre-baked composite sprites | — | — | — | `renderProjectileBench` `0.339 → 0.223 ms/frame` (**-34.2%**) |
| **Wave 5a–5c** | Missile threat cache, hoisted FC, nav/collision caches & pooled buffers | `6.134 ms` | `22.387 ms` (300t) | `59.007 ms` (300t) | `proj-stress` transport `0.547 ms/tick` |
| **Wave 6a** | H1–H5 + N1 range/quadrant FC pruning & nav precomputes | — | `24.287 ms` (120t) | `53.064 ms` (120t) | `proj-stress` `losChecks` `5,796,299 → 0` |
| **Wave 6b** | N2 dual-layer separation grid + N3 LUT/obstaclePool + N4 team proj grid | `5.256 ms` | `19.347 ms` (120t) | `46.038 ms` (120t) | `projectileHitTests` `-88.4%` (`proj-stress`) / `-90.5%` (`mega-stress`) |
| **Wave 7a** | `K=8`/PD `K=4` FC stagger, `K=3` strike stagger, Giant turn hysteresis | `5.06 ms` | `14.908 ms` (120t) | `36.822 ms` (120t) | `fc` `-66.8%` (`proj-stress`) / `-67.7%` (`mega-stress`) |
| **Wave 7b** | Remove `nav` O(N) scans & `beamEscape` allocs; drop `STRIKE_CYCLE_STAGGER` | `6.51 ms`* | `18.442 ms` (120t)* | `41.189 ms` (120t)* | `nav/bp` `-14.6%` (`proj-stress`) / `-21.4%` (`mega-stress`) |
| **Wave 7c** | Pure-JS 3-layer collision grid & flat `FighterSys` typed-array pools | `6.24 ms`* | `12.339 ms` (120t)* | `29.600 ms` (120t)* | `col` `-71.5%` (`proj-stress`) / `-71.4%` (`mega-stress`) |

  - **Cumulative `Baseline → Wave 5c` summary (Ryzen 7 7700, Node 24, `1/60` s):**
    - `bench:swarm --size 300 --ticks 300` (Wave 0 → Wave 5c): `avg 14.320 → 6.134 ms` (**-57.2%**, **2.33×** speedup), `p95 23.589 → 8.928 ms` (**-62.2%**), `p99 28.032 → 14.289 ms` (**-49.0%**).
    - `proj-stress --profile` (Wave 2 → Wave 5c): Total `avg 30.121 → 22.387 ms` (**-25.7%**), `p95 40.510 → 29.344 ms` (**-27.6%**), `p99 46.615 → 35.263 ms` (**-24.4%**); transport `5.115 → 0.547 ms/tick` (**9.35×** faster).
    - Render micro-bench (`renderProjectileBench.ts`, Wave 4): `0.339 → 0.223 ms/frame` (**-34.2%**).
  - **Mega-scale stress baselines (Wave 5c, 60 warmup + 300 ticks, `--profile`):**
    - `mega-stress` (976 ships, 3,584 turrets, `avgProj=1223.1`, `maxProj=1499`, `maxMissiles=458`, `maxNonMissiles=1176`): `avg 59.007 ms`, `p95 71.673 ms`, `p99 81.624 ms`, `max 90.039 ms`; transport `0.899 ms/tick` (`snapshotPack 0.551 ms`, `metadataPack 0.348 ms`); top phases: `nav 25.174 ms` (42.7%), `fc 19.442 ms` (32.9%), `broadphase 6.249 ms` (10.6%).
    - `capital-wall` (192 ships, 4,348 turrets, `avgProj=908.4`, `maxProj=1155`, `maxMissiles=161`, `maxNonMissiles=1098`): `avg 17.573 ms`, `p95 20.311 ms`, `p99 25.283 ms`, `max 33.471 ms`; transport `0.499 ms/tick` (`snapshotPack 0.312 ms`, `metadataPack 0.187 ms`); top phases: `fc 7.969 ms` (45.3%), `nav 6.539 ms` (37.2%), `proj.step 1.066 ms` (6.1%).

## TeamIntel Fog-of-War & Presentation Throttles

- **Flat typed-array `TeamIntel` (`shipSlot`):** Zero-alloc per-team sensor stores (`INTEL_UNSEEN=0`, `INTEL_GHOST=1`, `INTEL_SPOTTED=2`) indexed by `shipSlot` (`0..2047`).
- **6 Hz staggered sweep + `aliveCapitals` pass:** Every `10` ticks (`(tick + slot) % 10 === 0` at `60 Hz`, `SWEEP_INTERVAL_TICKS = 10`), each observer queries `SeparationSpatialGrid` at `1.0×` `sensorMaxRadius` (omnidirectional radar + forward `±45°` optics cone, occluded by `MapObstacle` LOS) and runs a dedicated `aliveCapitals` pass for high-signature capitals beyond `1.0×` base radius. Rework-scale `SENSOR_PROFILES` range from `1600/2400 u` (`strike_craft`), `2200/3100 u` (`corvette`), `2800/4200 u` (`battleship`), and `2800/4000 u` (`dreadnought`) up to `3200/4500 u` (`carrier`) so ships spot enemies outside weapon range while preserving radar-vs-optics and `MapObstacle` occlusion.
- **Ghost dead-reckoning & gunfire pings:** `spotted` contacts hold for `24` ticks (`0.4 s`, `SPOT_HOLD_TICKS = 24`) before decaying to `ghost` (`240` ticks small hulls / `720` ticks capitals) with velocity dead-reckoning; weapon fire and incoming hits trigger `ghost` pings (`90`/`150`/`240` ticks by hull/weapon class).
- **`God / Blue / Red` worker snapshot v3 & WebAudio throttle:** `SimulationWorkerProtocol` v3 (`SHIP_STRIDE = 24`) packs per-team intel flags, `ghostX`/`ghostY`/`ghostHeading`, and damage-model sector/subsystem ratios for `God`, `Blue`, and `Red` HUD views; `SpaceAudioEngine` queues per-frame cues and plays only the top `8` voices (`MAX_VOICES_PER_FRAME = 8`) ranked by `basePriority / (1 + dist / 1600)`.
- **Measured `bench:swarm` (`500v500` `strike_craft`, 300 ticks, Ryzen 7 7700):**
  - `intel=off`: `avg 20.86 ms` (`p50 18.37 ms`, `p95 30.28 ms`), `557` alive at end, instrumented `18.93 ms/tick` (`buildBroadphase 0.002 ms/tick`).
  - `intel=on`: `avg 22.98 ms` (`p50 20.11 ms`, `p95 34.86 ms`), `545` alive at end, instrumented `19.72 ms/tick` (`buildBroadphase 0.389 ms/tick`; `+2.12 ms/tick` uninstrumented / `+0.79 ms/tick` instrumented overhead).

## Approved Wave 7 Roadmap

Target: bring `mega-stress` (`976` ships, `3,584` turrets) from the post-Wave-6 exact floor (`~36–42 ms/tick`) down toward **`<= 16.67 ms/tick` (`RTF >= 1.0×`)**, verified with step-over-step timings and deterministic `SimOpCounters`.

1. **Staggered AI Cadence (user-approved):**
   - **Turret re-acquisition:** `K = 5–10` evenly staggered groups (deterministic `(tick + shipSlot) % K`), while slewing, firing, and live/range/arc invalidation stay at 60 Hz (immediate re-acquire on death, out-of-range, or out-of-arc).
   - **Strike-craft steering (`mosquito`, `torpedo_bomber`):** `K = 2–3` staggered ticks for avoidance/separation recalculation; hold steering vector between ticks while kinematics and collisions stay at 60 Hz.
2. **Giant Turn/Steering Hysteresis (user-noted visual bug):**
   - Giants currently flip left/right steering direction `3–4×/s` in some situations. Add turn-direction hysteresis / a minimum hold cooldown so capitals maneuver with proper weight.
3. **WASM + SoA Hot Loops (user-approved):**
   - Move `SeparationSpatialGrid`, `ProjectileEngine`, and remaining `CollisionContactSolver` hot loops onto flat `TypedArray` SoA layouts / inline WASM (`wasmHotLoops.ts`).

## Future Gameplay & Scaling Roadmap

- **Dynamic Arena Scaling + Battle-Royale Shrinking Radiation Ring:** Keep default `ARENA_RADIUS` for `<= 100` ships; scale arena radius and spawn spread for larger fleets (`> 100` ships) and progressively shrink the safe zone with outer radiation over time to force mid/late-game convergence without stalling battle duration.
- **Larger Tactical Wings (`6–7` craft) & Dynamic Formations:** Modest wing size increase (up to ~`6–7` craft) with lightweight dynamic formations (wedge/triangle, column, echelon) chosen situationally at minimal CPU cost.
- **Tactical Points of Interest (POIs):** Future map objectives such as stationary AA/PD turrets (anti-missile) and shield-repair zones for medium/heavy ships.
- **Large-Ship Scale & Range Pass (e.g. 8v8 Dreadnoughts):** Consider enlarging capital hulls relative to small craft, increasing capital weapon ranges, and slightly reducing capital maneuverability so heavy fleet engagements feel spacious and tactical (requires explicit balance approval).
- **Lateral Strafe Reduction Pass:** Reduce lateral strafe speed by 2x+ across most/all ships (especially large capitals like battleships that currently drift sideways too fast; requires explicit balance approval).
- **Carrier Anti-Swarm PD Pass:** Evaluate carrier turret focus/lethality vs `strike_craft` (currently a mosquito can often fire, turn, and escape even under full carrier focus fire; requires explicit balance approval).
- **Minelayer:** Dedicated area-denial support hull deploying proximity/timed minefields along choke points and flank corridors.
- **Hull Repair Ship (or POI-Based Hull Repair):** Dedicated slow hull-repair support vessel (or capture-able repair-bay POIs) for sustaining damaged medium/capital hulls between engagements.
