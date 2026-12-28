# Web Worker Simulation Architecture

Updated 2026-11-08. Phases 1–3 implemented the protocol, host, and presentation layers:
`simulationWorkerProtocol.ts`, `simulation.worker.ts`, `simulationWorkerHost.ts`,
`simulationWorkerClient.ts`, `snapshotInterpolation.ts`, `simulationPresenter.ts`, and
`workerPresentationEvents.ts`. `App.tsx` wires the Worker client into tactical presentation
(parallel integration still requires browser verification).

## 1. Architecture & Feasibility

Run the authoritative `ClientCombatSimulation` (`frontend/src/engine/simulation.ts`) in a
dedicated module Worker (`new Worker(new URL("./simulation.worker.ts", import.meta.url), { type: "module" })`).
Keep Canvas 2D, visual effects, Web Audio, clipboard export, and React on the main thread.

- **Responsive vs. real-time:** Offloading removes long main-thread stalls, making overloaded
  battles (e.g., 200v200 at ~110–190 ms/tick) responsive slow-motion rather than real-time 60 Hz.
  Main-thread rendering must independently fit within 16.67 ms (60 FPS) or 8.33 ms (120 FPS).
- **Fixed timestep:** Always integrate at `1/60` s. Decouple wall-clock pacing and snapshot
  publication from `dt`; never change integration `dt` to `0.1` or alter combat balance.
- **Synchronous engine API:** Keep `ClientCombatSimulation` constructor, `addShip`,
  `setGroupOrder`, `update(dt)`, and callbacks synchronous for headless tests/CLI tools. The
  Worker host wraps the engine rather than making engine APIs async. Engine transitive imports
  must remain DOM/audio-free.

```text
Main Thread (App / Input / Menus)          Dedicated Simulation Worker
  BattleController  -- commands -------->  Worker host (tick-boundary command queue)
  Presentation store <-- snapshots ------  ClientCombatSimulation + FleetBreakdown
  Event inbox        <-- event batches --  Worker-local callback adapters
       |
       +-- rAF: acquire snapshots, interpolate, drain eligible events, draw
       +-- 10 Hz: publish coherent telemetry to React
       +-- main-thread Web Audio & clipboard
```

## 2. Worker Boundary & Scheduling

| Concern | Worker / Main Boundary |
| --- | --- |
| `sim.ships`, projectiles, obstacles, beams | Authoritative in Worker; read-only snapshots on main |
| `setGroupOrder`, `orders`, crew settings | Explicit commands; no main-thread mutation of combat objects |
| `getFighterWingVisuals()` | Export results DTO, not mission-system class |
| `shieldHaven.getLease()`, `carrierFabricationProgress()` | Compute in Worker; publish lease/progress DTOs |
| `FleetBreakdown` observer & clipboard export | Observer stays in Worker; request formatted breakdown by request ID |
| Combat callbacks & `impactDecals` | Worker callback adapters emit serializable, entity-ID-keyed events |

- **Task scheduler:** The Worker owns the authoritative tick counter and playback clock; main
  `rAF` never sends `advance(dt)`. Each timer/task runs one fixed `1/60` s tick, publishes due
  output, and yields to the event loop so pause/order messages are processed between ticks. Never
  feed elapsed wall time into `update(dt)`'s 240-tick catch-up loop inside the Worker.
- **Clock pacing:**
  - *Under capacity:* Schedule against absolute wall-clock deadlines at requested speed.
  - *Over capacity:* Run ticks sequentially, bound scheduler debt (e.g., 1 pending tick), and
    rebase deadlines instead of building a wall-time backlog. Publish requested vs. achieved speed.
  - *Pause / blur / hidden:* Main sends suspension state; preserve explicit user pause separately
    from auto-suspension, apply at tick boundaries, and reset deadlines on resume without catching
    up hidden time. Only stalemate stops engine advancement (preserve decisive-victory remnants).
  - *Manual step:* Serialize the 2-tick step and acknowledge on completion.
  - *Non-preemptive pause:* An in-progress tick delays acknowledgement until tick end; UI may show
    a pending-pause state immediately.

## 3. Snapshot Transport & Memory

### Transferable Pool (Production Baseline)
- **Pool:** 3 transferable `ArrayBuffer` slots (previous + current pinned on main for
  interpolation; 1 Worker-owned for packing). Each slot holds up to **2048 ships, 4096 projectiles,
  16384 mounts, and 1024 events** (transport limit, not combat balance).
- **Zero-copy transfer:** Transfer buffers in `postMessage` transfer list; sender views detach on
  send. Recycle the oldest buffer only after `rAF` and telemetry decoding finish. React must not
  retain views into recycled buffers.
- **Backpressure:** If no buffer is free, continue simulation and skip/coalesce *snapshot
  publication* (never skip ticks or essential events). Process metadata/events even when
  superseding a visual snapshot. Audit stale-epoch messages before reading.
- **Growth:** Grow capacity via an acknowledged new-buffer/metadata revision; retain the last
  complete snapshot until ready and never truncate combat state.

### Render-Only Schema
Keep `Float64` authoritative state in the Worker; pack a separate presentation schema (`Float32` for
display poses after visual validation, `Float64` where precision is needed). Never feed quantized
values back into combat.

- **Header:** schema version, epoch, snapshot seq, tick, sim time, counts, metadata revision, last
  applied `commandSeq`, event watermark, per-tick perf summary.
- **Entities:** Ships (handle/generation, pose, velocity, shield/armor/hull, flags, haven amp,
  parent/slot, target/phase, mount span), Mounts (aim, cooldown, firing time, target),
  Projectiles (handle/generation, pose, velocity, lifetime, HP, target, owner/team/type,
  shot-time weapon-profile handle), Supplemental DTOs (moving obstacles, beams, wing state,
  leases, carrier fabrication, team summaries/rolling DPS).
- **Metadata (sent once / on revision):** string IDs/names, hull/team/group, sizes, maxima,
  hardpoints, arcs, and immutable per-instance loadouts (preserving refitted shot-time variants).

### SharedArrayBuffer (Optional Future Optimization)
Enable only if measured transport overhead justifies it and `isSecureContext && crossOriginIsolated`
holds in both page and Worker (e.g., via Cloudflare Pages `_headers` serving
`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`,
incompatible with plain HTTP LAN dev) for lock-free ring-buffer scaling at `>500+` ships. Coordinate
via an `Int32Array` header with atomic slot states `FREE -> WRITING -> READY -> READING -> FREE`
using `Atomics.compareExchange`; skip publication if all slots are pinned and never call
`Atomics.wait` on the main thread.

## 4. Interpolation & Presentation Timing

Maintain a delayed presentation clock bracketed by retained snapshots `(t0, t1)`:

```text
alpha = clamp((presentationTime - t0) / (t1 - t0), 0, 1)
position = previous.position + alpha * (current.position - previous.position)
heading = previous.heading + alpha * shortestAngle(current.heading - previous.heading)
```

- **Continuous vs. discrete:** Interpolate position, heading, turret aim, and suitable beams. Apply
  health, leases, docking, spawn, death, and victory at their presentation timestamp. Never
  interpolate across epochs, handle generations, warp teleports, or dock/undock discontinuities.
- **Pacing & underrun:** Estimate achieved sim-to-wall rate from completed snapshots and use
  arrival-cadence delay so overloaded ticks (e.g., 130 ms spacing) play smoothly in slow-motion
  instead of exhausting the bracket and freezing. On jitter/underrun, hold the newest completed
  state (no missile extrapolation).
- **Visual effects & UI:** `VisualEffectsManager.update()` advances combat-linked lifetimes/trails
  by presentation-time delta (keeping cosmetic clocks like ingress gates separate). Camera, culling,
  and hit-testing use the displayed pose; inspector telemetry shows latest authoritative state with
  its tick labeled. Reset clears snapshots, effects, and clocks.

## 5. Deterministic Commands, Events & Boundaries

### Commands (UI -> Worker)
Messages carry `protocolVersion`, `epoch`, monotonic `commandSeq`, kind, and payload (init,
`GroupOrder` updates, doctrine/settings, speed, pause, suspension, 2-tick step, reset, remnant
continuation, telemetry/breakdown export). Selection, camera, audio mute, and menu nav stay local.

- **Tick-boundary execution:** Apply mutating commands in sequence order between complete ticks
  (even while paused) and ack with `commandSeq`, `appliedBeforeTick`, and `epoch`. Reject stale
  epochs/protocol versions; show pending orders until acknowledged.
- **Preserved semantics:** `GroupOrder` (`orders: Map<number, GroupOrder>`) stays keyed by numeric
  group ID across both teams; crew veterancy remains assembly-time only.
- **Replay & recovery:** Record `(commandSeq, appliedBeforeTick)` for deterministic replay (wall
  timestamps are non-deterministic). Use epoch barriers on reset/continuation to discard stale
  output. Handle React StrictMode mount/cleanup cleanly; on Worker error, reconstruct from init +
  recorded commands.

### Events (Worker -> UI)
Copy scalar/vector payloads at emission (no `ShipState` references), tagged with `epoch`, monotonic
`eventSeq`, `tick`, `simTime`, and `type`:
- Beam/fire/flak endpoints, widths, weapon type, channel ID.
- Impact/damage (handle, origin/angle/pos, shield envelope, layer flags, observer damage amount).
- Destruction (pose, size, hull/team, velocity—needed if ship is absent from latest snapshot).
- Projectile retirement (final pose, identity, type, expiry/intercept/impact—cannot rely on array
  diffing when snapshots are skipped).
- Combat audio, ingress, victory (avoid double-playing between callback events and `audioEvents`).

Buffer events per tick into a sequenced batch. Main `rAF` drains eligible events at presentation
time so destruction effects never fire before delayed ships die. Snapshots are latest-wins;
essential events (losses, victory, order acks) use independent sequence watermarks and
backpressure-pause rather than dropping transitions. Cosmetic numbers/sparks/sounds may be
throttled.

### Determinism Boundaries
- **Identity-sensitive caches:** Beam channels key on mounts; navigation/fire-control contexts key
  on arrays; steering, carrier fabrication, launch corridors, and contact IDs use `WeakMap`s. Keep
  ship objects in one Worker for their entire lifecycle; a render snapshot is not a savegame.
- **Phase order & ties:** Preserve the 7-phase deterministic `GameLoop` order (mission/support, movement, contacts, firing, shots, projectile resolution, harmonic support/radiation, cleanup, winner/observer) and stable ID sorting.
- **Combat-log IDs:** `addCombatLog` uses `Math.random()`, so parity checks must normalize log IDs
  and compare combat state + log contents/times separately.

## 6. Compute Roadmap (200v200 to 400v400)

Worker offload preserves UI responsiveness, not 60 Hz real-time compute. Proposed next-gen
optimizations (each must be profiled and parity-tested):
1. **60 Hz hot loops:** Move `collisionContactSolver` (`SeparationSpatialGrid`) and `projectileEngine` (P×N) into flat
   SoA `TypedArray`s / WebAssembly SIMD kernels while preserving collision order and bounds.
2. **Cadence-driven scans (6–8 ticks):** Cache `NavigationContext` neighbor lists and `fireControl`
   target candidates across ~120–180 ms reaction windows with event invalidation.
3. **Situational worklists:** Maintain `boundaryShips[]`, `activeMissiles[]`, `activeWrecks[]`, and
   `woundedHavenSeekers[]` with O(1) active counts to skip empty work.
4. **Coarse secondary Worker (600–800 ships):** Offload read-only batch AI/fire-control scoring
   matrices only if transfer/sync overhead measures lower than single-Worker cost.

## 7. References

- Implementation: `frontend/src/engine/{simulation,navigationContext,fireControl,collisionContactSolver,carrierHangar,fighterMissionSystem,shieldHaven}.ts`, `frontend/src/types/combat.ts`, `frontend/src/App.tsx`, `frontend/src/canvas/{TacticalCanvas.tsx,effects.ts,havenRenderer.ts}`.
- Docs: [profiling_and_optimization.md](profiling_and_optimization.md), [rendering_pipeline.md](rendering_pipeline.md).
- MDN: [Transferable objects](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects), [SharedArrayBuffer](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer).
