# Space Battler Profiling and Optimization

Run commands from `games/space_battler/frontend`. Compare timings under identical hardware and load.

## Benchmark & Balance Scripts

Run npm scripts from the repo root (or direct `tsx` paths from `games/space_battler/frontend`).

| Command | Purpose |
|---|---|
| `npm run bench:rework` | Unified Phase 1 rework balance table (all 9 presets) and stress bench (`--preset <id\|all\|stress>`, `--seeds <csv>`, `--max-time <sec>`, `--format table\|json`) |
| `npm run bench:scenarios` | Scenario benchmarks in parallel (`worker_threads`), or sequential regression gate with `--check` (`--breakdown`, `--save-baseline`, `--check`) |
| `npm run bench:swarm` | Parameterized `strike_craft` swarm profiling (`--size`, `--ticks`, `--passes`) with phase/subphase timings |
| `npm run bench:diag` | Focused engine diagnostic micro-benchmark (`bench/diag.ts`) |
| `npx tsx games/space_battler/frontend/bench/run.ts` | Standalone benchmark runner (`bench/run.ts`) |
| `npx tsx games/space_battler/frontend/bench/drift.ts` | Determinism / drift check (`bench/drift.ts`) |

```powershell
# All 9 rework presets (mixed_strike runs seeds 1,7,19,42,99; others seed 42)
npm run bench:rework

# Single preset, custom seeds, JSON output
npm run bench:rework -- --preset alien_vs_mixed_strike --seeds 1,42 --max-time 180 --format json

# 300-tick stress & snapshot byte-size benchmark
npm run bench:rework -- --preset stress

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
- **Worker caps:** `SimulationWorkerProtocol` caps snapshots at `2048` ships / `4096` projectiles (`100,000 CR` max fleet budget = at most `833` `strike_craft` per team / `1,666` total).

## TeamIntel Fog-of-War & Presentation Throttles

- **Flat typed-array `TeamIntel` (`shipSlot`):** Zero-alloc per-team sensor stores (`INTEL_UNSEEN=0`, `INTEL_GHOST=1`, `INTEL_SPOTTED=2`) indexed by `shipSlot` (`0..2047`).
- **6 Hz staggered sweep + `aliveCapitals` pass:** Every `10` ticks (`(tick + slot) % 10 === 0` at `60 Hz`, `SWEEP_INTERVAL_TICKS = 10`), each observer queries `SeparationSpatialGrid` at `1.0×` `sensorMaxRadius` (omnidirectional radar + forward `±45°` optics cone, occluded by `MapObstacle` LOS) and runs a dedicated `aliveCapitals` pass for high-signature capitals beyond `1.0×` base radius. Rework-scale `SENSOR_PROFILES` range from `1600/2400 u` (`strike_craft`), `2200/3100 u` (`corvette`), `2800/4200 u` (`battleship`), and `2800/4000 u` (`dreadnought`) up to `3200/4500 u` (`carrier`) so ships spot enemies outside weapon range while preserving radar-vs-optics and `MapObstacle` occlusion.
- **Ghost dead-reckoning & gunfire pings:** `spotted` contacts hold for `24` ticks (`0.4 s`, `SPOT_HOLD_TICKS = 24`) before decaying to `ghost` (`240` ticks small hulls / `720` ticks capitals) with velocity dead-reckoning; weapon fire and incoming hits trigger `ghost` pings (`90`/`150`/`240` ticks by hull/weapon class).
- **`God / Blue / Red` worker snapshot v2 & WebAudio throttle:** `SimulationWorkerProtocol` v2 (`SHIP_STRIDE = 20`) packs per-team intel flags and `ghostX`/`ghostY`/`ghostHeading` for `God`, `Blue`, and `Red` HUD views; `SpaceAudioEngine` queues per-frame cues and plays only the top `8` voices (`MAX_VOICES_PER_FRAME = 8`) ranked by `basePriority / (1 + dist / 1600)`.
- **Measured `bench:swarm` (`500v500` `strike_craft`, 300 ticks, Ryzen 7 7700):**
  - `intel=off`: `avg 20.86 ms` (`p50 18.37 ms`, `p95 30.28 ms`), `557` alive at end, instrumented `18.93 ms/tick` (`buildBroadphase 0.002 ms/tick`).
  - `intel=on`: `avg 22.98 ms` (`p50 20.11 ms`, `p95 34.86 ms`), `545` alive at end, instrumented `19.72 ms/tick` (`buildBroadphase 0.389 ms/tick`; `+2.12 ms/tick` uninstrumented / `+0.79 ms/tick` instrumented overhead).

## Future Gameplay & Scaling Roadmap

- **Dynamic Arena Scaling + Battle-Royale Shrinking Radiation Ring:** Keep default `ARENA_RADIUS` for `<= 100` ships; scale arena radius and spawn spread for larger fleets (`> 100` ships) and progressively shrink the safe zone with outer radiation over time to force mid/late-game convergence without stalling battle duration.
- **Larger Tactical Wings (`6–7` craft) & Dynamic Formations:** Modest wing size increase (up to ~`6–7` craft) with lightweight dynamic formations (wedge/triangle, column, echelon) chosen situationally at minimal CPU cost.
- **Tactical Points of Interest (POIs):** Future map objectives such as stationary AA/PD turrets (anti-missile) and shield-repair zones for medium/heavy ships.
- **Large-Ship Scale & Range Pass (e.g. 8v8 Dreadnoughts):** Consider enlarging capital hulls relative to small craft, increasing capital weapon ranges, and slightly reducing capital maneuverability so heavy fleet engagements feel spacious and tactical (requires explicit balance approval).
- **Lateral Strafe Reduction Pass:** Reduce lateral strafe speed by 2x+ across most/all ships (especially large capitals like battleships that currently drift sideways too fast; requires explicit balance approval).
- **Carrier Anti-Swarm PD Pass:** Evaluate carrier turret focus/lethality vs `strike_craft` (currently a mosquito can often fire, turn, and escape even under full carrier focus fire; requires explicit balance approval).
- **Minelayer:** Dedicated area-denial support hull deploying proximity/timed minefields along choke points and flank corridors.
- **Hull Repair Ship (or POI-Based Hull Repair):** Dedicated slow hull-repair support vessel (or capture-able repair-bay POIs) for sustaining damaged medium/capital hulls between engagements.
