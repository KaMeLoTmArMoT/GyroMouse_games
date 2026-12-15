# Space Battler Profiling and Optimization

Run commands from `games/space_battler/frontend`. Compare timings under identical hardware and load.

## CLI Swarm & Archetype Benchmarks

```powershell
npm run bench:scenarios
npx tsx bench/swarm.ts
npx tsx bench/archetypes.ts --output bench/archetypes.results.json
```

- `npm run bench:scenarios` runs scenario benchmarks in parallel (`worker_threads`) in interactive mode, or sequentially as a regression gate with `--check` (supports `--breakdown`, `--save-baseline`, `--check`).
- `bench/swarm.ts` runs directly through `tsx` (no Vitest interception) and tests three 200-ship
  scenarios (Corvettes / Strike craft per team: `0/100`, `50/50`, `100/0`) with enlarged hulls,
  warming up 30 ticks and measuring 300 updates at `1/60` s. Reports `corvettesPerTeam`, `ticks`,
  `mean`, `p50`, `p95`, `max` (ms), final alive count, and peak projectile count.
- `bench/archetypes.ts` benchmarks stock-timestep swarm, capital, and missile workloads and
  verifies hash equality across three passes. See [archetypes_report.md](../frontend/bench/archetypes_report.md).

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

## Scaling Ceiling & Next-Session Notes

- **`strike_craft` scaling ceiling:** ~180v180–200v200 within the 60 Hz (`16.67 ms`) budget; `400v400` averages ~48.6 ms due to dense furball `FighterMissionSystem` + `nav` queries. `SimulationWorkerProtocol` caps snapshots at `2048` ships / `4096` projectiles.
- **Next session:** Resolve `aliveEnd` parity drift (`98->99` in A, `64->57` in C) from `3586f2a` spatial-radius cutoffs in `bench:scenarios -- --check`, then refresh `scenarios.baseline.json`.
