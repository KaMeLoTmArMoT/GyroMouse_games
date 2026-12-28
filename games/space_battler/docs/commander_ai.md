# Space Battler — In-Core Commander AI Architecture

Branch: `feat/space-battler-commander-ai` (forked from `feat/space-battler-rework-p1`, PR base `feat/space-battler-rework-p1`).

This document is the English design and implementation reference for the deterministic in-core tactical/strategic commander. It covers the approved hybrid architecture, Stage A infrastructure, evaluation rules, and the roadmap for Stages B–D.

## 1. Objective and Constraints

The commander must improve coordinated play for mixed and asymmetric fleets using in-engine, deterministic logic only:

- **No runtime LLM or reinforcement learning.** AI logic is ordinary deterministic code that can be replayed and unit-tested.
- **No hidden-state reads.** With fog of war enabled, AI logic consumes only `TeamIntel`/known contacts and its own stored beliefs; it never inspects unseen enemy state directly.
- **No calibrated combat/simulation hyperparameter changes.** Damage, fire rates, cooldowns, speeds, turn rates, hull/armor/shield values, ship/shield sizes, `ARENA_RADIUS`, and the fixed timestep stay frozen unless separately approved. AI changes only command/decision logic.
- **Precedence:** executor safety > manual admiral orders > group/tactical tasks > fleet directives. Safety reactions (collision/obstacle avoidance, shield/flak retreat, arena boundary) are executor-owned and cannot be overridden by a command.
- **Determinism:** no `Math.random()`, `Date.now()`, or wall-clock reads in AI logic; stable sorting and IDs; commands/blackboards/telemetry use simulation time.
- **Amortized cost:** planner and group decisions run at low frequency or on events, not as nested full-population scans inside the 60 Hz loop.
- **Default-off safety:** Stage A infrastructure is behind a feature flag. With the flag disabled, simulation behavior, including legacy `GroupOrder` lookups, remains byte-identical to the existing engine.

## 2. Three-Layer Architecture

```text
Global Coordinator  (2–8 s heartbeat + salient event triggers, staggered per team)
  -> posture/directive: assault | anti_screen | standoff | brawl | flank | reserve | withdraw
  -> team assessment: hull/role/range power, screen share, capital health, geometry, intel
  -> issues fleet directives / optional shallow portfolio of 2–4 candidate plans
        |
        v
Group Commander  (~0.2–1 s staggered per group/wing/squad, event-driven)
  -> group role/task: capital | strike | bomber | screen | support | recon | reserve
  -> task state: form | engage | withdraw | regroup
  -> local focus target, waypoint/retreat point, anchor/escort, formation slots
  -> consumes/updates shared team blackboards
        |
        v
Executor  (60 Hz, existing navigation/fire control)
  -> resolves effective GroupOrder (priority/stance) + future focus/waypoint hooks
  -> keeps all safety and steering authority
```

The hybrid model uses **parameterized tactical primitives** selected and parameterized by the planner, not scenario-keyed scripts:

- Focus fire / concentration of force, flank/axis, fighting withdrawal/rotation, kite/standoff, screen/escort, wing interception vs anti-capital strike.
- Composition and matchup evaluation uses hull/role/range power, screen share, and expected trades; the weaker side kites/screens while the stronger side presses and focuses.
- A 5v5 capital duel is only a test polygon. Evaluation includes symmetric and asymmetric/mixed archetypes.

## 3. Command Model (Stage A)

### 3.1 Team-scoped key

Legacy `sim.orders` is keyed only by numeric `groupId`; both teams reuse group IDs 1..8, so a team-specific command cannot address one side. The command layer keys active commands by `(team, groupId)` internally, leaving `sim.orders` and its worker/UI semantics untouched.

### 3.2 Sources and precedence

`COMMAND_SOURCE_PRIORITY` defines autonomous/manual tiers:

| Source | Numeric priority | Meaning |
|---|---:|---|
| free safety layer (executor) | 1000+ | Collision/obstacle avoidance, shield/flak retreat, arena boundary; never a command field |
| `admiral` | 300 | Manual player override |
| `group` | 200 | Group Commander tactical task |
| `coordinator` | 100 | Global Coordinator fleet directive |

A lower-priority command is rejected while a higher-priority unexpired command is active for the same `(team, groupId)`. A new command from the same source replaces the old one. Higher-priority commands preempt the active command immediately and record a `preempted` telemetry event. When a command expires, resolution falls back to the legacy `GroupOrder` (if any) or executor defaults.

### 3.3 TTL, preemption, and validity

- Every command has `ttlS > 0`; `issuedAt` is the current simulation time and `expiresAt = issuedAt + ttlS`.
- Active means `now < expiresAt`. Expiry is evaluated lazily by resolution and proactively by a deterministic sorted prune at the start of each simulation lifecycle tick while the command layer is enabled.
- Command fields: optional `order: { priority?, stance? }` overlay, `focusTargetId`, `waypoint`, `retreatPoint`, `role`, `directive`, `taskState`, and a required `reason` string.
- Inputs are validated; vectors are copied so callers cannot mutate stored commands. Invalid input is rejected and recorded in telemetry.
- Command IDs are deterministic (`cmd_<sequence>` from a layer-local monotonic counter). There is no random or wall-clock identifier.

### 3.4 What Stage A applies to executors

Stage A wires only the safe `GroupOrder` overlay into existing executor lookups:

- `ClientCombatSimulation.solveNavigation` resolves each ship's order via the command layer (team-scoped) with default `nearest` / `optimal_range`.
- `updateShipNavigation` resolves capital/non-fighter intent orders the same way.
- `FighterMissionSystem` resolves wing orders with wing default `capitals` / `optimal_range`.
- Cache keys in `findNavigationTarget` and `capitalIntent` already compare `orderPriority` and `orderStance`, so an order change refreshes cached targets safely.

The remaining command fields (`focusTargetId`, `waypoint`, `retreatPoint`, `role`, `directive`, `taskState`) are stored, validated, and exposed for Stage B executor/group hooks. They are not yet consumed by fire control/navigation; consuming them requires explicit safety-aware hooks (focus target selection must still pass existing arc/range/safety checks).

### 3.5 Feature flag and default-off invariants

- `new ClientCombatSimulation(map, { intelEnabled, commandLayerEnabled })`; `commandLayerEnabled` defaults to `false`.
- `SimulationWorkerConfig` forwards optional `commandLayerEnabled` to the host/simulation; existing callers omit it and remain off.
- With the flag off:
  - Executor order resolution is exactly the legacy `orders.get(groupId) ?? default` path.
  - Commands are rejected with `rejectedReason: "disabled"` and never stored.
  - Lifecycle pruning and blackboard pruning are skipped.
  - Legacy `setGroupOrder` / `orders` behavior is unchanged for all teams/groups.
- With the flag on, `issueTeamCommand`, `revokeTeamCommand`, `getActiveTeamCommand`, `commands`, `blackboard`, and `commandTelemetry` are available on the simulation.

## 4. Team Blackboard (Stage A)

`TeamBlackboard` is a deterministic, team-scoped shared scratch space for Stage B/C Group Commander state (no per-tick full-population scans):

- Generic `set(team, key, value, now, ttlS?)` / `get(team, key, now)` / `has` / `delete` / `prune(now)` / `clearTeam` / `clear`.
- Typed `setGroupTask(team, groupId, task, now, ttlS?)` / `getGroupTask(team, groupId, now)` with task fields for directive, role, task state, anchor, focus target, and waypoint.
- Team isolation: same key on team 0 and team 1 is independent.
- Staleness: entries carry `updatedAt` and optional `expiresAt`; expired entries are removed lazily or via deterministic sorted prune.
- Stored vectors are copied on write; consumers treat entries as immutable snapshots and replace them via `set`.
- The blackboard stores only data explicitly written by engine/AI code. Intel honesty is the caller's responsibility: when fog of war is on, entries must be derived from `TeamIntel`/known contacts, never hidden enemy state.

## 5. Decision Telemetry (Stage A)

`CommandTelemetry` is a bounded, deterministic ring of command decisions:

- Event kinds: `issued`, `preempted`, `rejected`, `expired`, `revoked`.
- Base fields: monotonic `sequence`, simulation `time`, `team`, `groupId`, `reason`; optional `commandId`, `source`, `previousSource`.
- No wall-clock timestamps; sequence counter is deterministic for identical command/issue order.
- `snapshot()` returns a defensive copy; `clear()` resets events/sequence.
- Stage B will add coordinator/group decision details (assessment scores, plan candidates, focus target assignments) to the same telemetry stream and/or post-match metrics.

## 6. Stage A Verification and Harness

### 6.1 Benchmark fixtures

The harness lives in `games/space_battler/frontend/bench/commanderFixtures.ts` and `commanderBench.ts`:

| Fixture | Kind | Composition |
|---|---|---|
| `capital_5v5` | symmetric | 5 capitals per side (2 dreadnoughts + 3 cruisers), mirrored 180° |
| `mixed_line` | symmetric | Mirrored line battle group (dreadnought, cruiser, 2 frigates, 3 corvettes) per side |
| `asym_capital_vs_swarm` | asymmetric/mixed | Human capital group (dreadnought, 2 cruisers, 2 frigates, 3 corvettes) vs screen/strike swarm (6 corvettes, 4 frigates, 12 mosquitoes, 6 bombers) |

Symmetric fixtures are built from team 0's roster and mirrored by 180° rotation about the arena center (preserving port/starboard chirality). Ship IDs are rewritten into balanced mirrored-pair blocks with per-hull alternating team primacy, preserving trailing numeric slot suffixes parsed by formation/carrier code. Asymmetric fixtures use deterministic same-hull pairing where possible, alternating primacy, and deterministic leftover assignment.

The harness runs each fixture across seeds and both **side-swap** orientations (team labels toggled 0↔1 so the same rosters/spatial positions test label-dependent engine branches). Default settings are 300 s/time cap and seeds `42,7,1`; shorter symmetric battles can stall until ~150–175 s, so 120 s caps are too short for decisive evidence. For symmetric fixtures, baseline control across seeds/swaps should be near-neutral for both team labels and physical sides. Each run records winner, time, alive counts, `fleetAdvantage` share, state checksum, and simulation update timing. A determinism self-check reruns a sample and compares checksums. `--command-layer` enables the Stage A flag with no AI planner yet, so it must produce identical outcomes/control checksums to the default-off baseline.

### 6.2 Tests

`tests/commandLayer.test.ts` covers:

- Team isolation and legacy fallback resolution.
- TTL expiry, preemption/rejection by source priority, same-source replacement, revocation, invalid input rejection.
- Lifecycle pruning and telemetry ordering.
- Blackboard team isolation, TTL/staleness, pruning, and vector-copy safety.
- Feature-off equivalence: control simulation vs simulation with a disabled command layer (including direct layer/blackboard writes) produce identical deterministic state.
- Determinism of repeated enabled runs and absence of `Math.random`/`Date.now`/`performance.now`/`new Date` in new command/telemetry/blackboard modules.
- Fixture invariants for mirrored composition, unique IDs, and side-swap behavior.

### 6.3 Stage A control evidence

Baseline control (`npm run bench:commander`, default 300 s cap, seeds `42,7,1`, both side-swap orientations, 18 combat runs plus 3 determinism reruns):

| Fixture | Runs | Team wins (T0/T1) | Side wins (L/R) | Caps | Avg time | Avg T0 share | Avg / max update |
|---|---:|---:|---:|---:|---:|---:|---:|
| `capital_5v5` | 6 | 3 / 3 | 2 / 4 | 0 | 168.4 s | 50.0% | 0.26 / 19.38 ms |
| `mixed_line` | 6 | 3 / 3 | 4 / 2 | 0 | 162.9 s | 50.0% | 0.24 / 4.95 ms |
| `asym_capital_vs_swarm` | 6 | 3 / 3 | 6 / 0 | 0 | 88.3 s | 50.0% | 0.47 / 7.22 ms |

- Symmetric fixtures are exactly team/side neutral (identical mirror outcomes per seed pair; 3/3 team wins on each fixture, average `fleetAdvantage` share 50.0%).
- The asymmetric capital-vs-swarm fixture is physically asymmetric (capital group wins 6/6 on the left in 67.5–114.2 s), but side-swap flips the winning team label so T0/T1 is 3/3 — label-dependent engine branches are balanced.
- Determinism self-check passed for all three fixtures; max single-tick update cost (19.38 ms) occurred on the cold first tick of the first run.
- `npm run bench:commander -- --command-layer` (flag on, no commands issued) produces identical checksums, winners, and times to default-off baseline across all fixtures.
- Targeted verification: `npx tsc --noEmit` clean, `npm run test:fast` 1018 passed / 4 skipped (including 19 new command-layer tests), `npm run lint:space-battler` clean (warnings only).

## 7. Staged Roadmap

- **Stage A — Infrastructure and harness (done, default off):** team-scoped command layer with TTL/preemption, blackboard scaffold, decision telemetry, executor order-resolution hooks, symmetric/asymmetric benchmark harness, targeted tests. No AI behavior enabled by default.
- **Stage B — Minimal vertical slice (done, default off):** `CommanderPlanner` (Global Coordinator 3 s heartbeat + event trigger on major ship-count drop, 6 s min directive hold; Group Commander 0.5 s cadence). Directives: `assault`, `anti_screen`, `standoff`, `brawl`, `flank`, `reserve`, `withdraw`. Group task states: `form/engage/withdraw/regroup` with focus target, role, stance/priority, and optional waypoint/retreat hooks. Focus target is consumed by `findNavigationTarget` and fighter mission target selection (intel-safe, pursuit-theater/safety checked). Manual admiral commands still preempt group/coordinator. Wave 1 (default) applies focus-fire + priority/stance; wave 2 additionally issues flank/withdraw waypoint geometry (opt-in, regressed in current benchmark).
- **Stage C — Mixed fleet roles/tasks:** wing/escort/anti-screen packages, formations/slots, dynamic reassignment after losses, optional low-resolution influence map if benchmarks justify it; expand role/hull archetype matrix.
- **Stage D — Deeper planning and tuning:** shallow portfolio/rollout ranking, intel/belief model, personas/difficulty tiers (cadence/attention/error knobs, never stat edits), offline tuning on held-out seeds, manual admiral order UI/worker packets with explicit TTL/priority.

### 6.4 Stage B evidence (step over Stage A baseline)

Harness: `npm run bench:commander -- --commander --commander-wave 1 --seeds 42,7,1 --max-time 300` (both sides commanded, 6 runs/fixture, side-swap, determinism rerun). Baseline is the Stage A control in §6.3.

| Fixture | Baseline (A) | Commander B wave 1 | Delta |
|---|---|---|---|
| `capital_5v5` | 3/3 T0/T1, 2/4 L/R, 168.4 s, 50.0% share | 3/3 T0/T1, 6/0 L/R, 172.6 s, 50.0% share | Symmetric by team label; left-side outcome became decisive (+4.2 s). |
| `mixed_line` | 3/3 T0/T1, 4/2 L/R, 162.9 s, 50.0% share | 3/3 T0/T1, 2/4 L/R, 183.3 s, 50.0% share | Symmetric by team label; slower (+20.4 s), side bias flipped. |
| `asym_capital_vs_swarm` | 3/3 T0/T1, 6/0 L/R, 88.3 s, 50.0% share | 3/3 T0/T1, 6/0 L/R, 61.0 s, 50.0% share | **31% faster decisive win** (same winner class, same symmetry controls). |

Notes:
- Wave 2 (flank/withdraw waypoint geometry) regressed asymmetric time to ~178 s and amplified mixed-line label noise before stagger fix; kept as opt-in only.
- Symmetric fixtures remain team-label balanced (T0/T1 3/3) after removing fixed coordinator stagger.
- Commander is deterministic (all reruns OK) and adds no measurable sim cost in this harness (~0.22–0.46 ms avg update).
- Result is mixed: clear win for asymmetric capital-vs-swarm, no clear symmetric win yet. Stage C should improve focus selection/over-commit rules and role packages before claiming general superiority.

## 8. Known Limits / Follow-ups

- Stage B must decide how `focusTargetId` enters fire control/navigation without bypassing arcs, range, `TeamIntel` knowledge, or safety retreats. `TARGET_OVERRIDE` remains unsupported in the worker host until that hook is designed.
- Remnant continuation (`continueBattleWithRemnants` / `assembleSimulation` transfers) and worker UI command routing do not yet copy/route new team commands; Stage B/C must define transfer/epoch behavior when commands become user-visible.
- Carrier-heavy symmetric evidence needs an audit of `carrierHangar.ts` team-0 branches before using carrier win rates as commander skill evidence; Stage A symmetric fixtures intentionally avoid carriers.
- Harness performance measurements are for relative regression tracking; stress profiles (`bench:rework`, `bench:swarm`) remain the authoritative engine performance gates.
