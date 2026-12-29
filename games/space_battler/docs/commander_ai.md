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

The harness lives in `games/space_battler/frontend/bench/commanderFixtures.ts` and `commanderBench.ts`.

| Fixture | Kind | Purpose |
|---|---|---|
| `capital_5v5` | symmetric, same-vs-same | 5 human capitals per side (2 dreadnoughts + 3 cruisers), mirrored |
| `capital_5v5_alien` | symmetric, same-vs-same | 5 alien capitals per side, mirrored |
| `capital_7v7_same` | symmetric, same-vs-same | 7 ships/side (dreadnought + 2 cruisers + 2 frigates + 2 corvettes), tests larger-squad coordination |
| `mixed_10v10_same` | symmetric, same-vs-same | 10 ships/side mixed line, larger coordination stress test |
| `mixed_12v12_same` | symmetric, same-vs-same | 12 ships/side mixed line + 2 bombers, larger coordination stress test |
| `mixed_line` | symmetric, same-vs-same | mirrored line group (dreadnought, cruiser, 2 frigates, 3 corvettes) |
| `cross_human_vs_alien` | cross-composition control | human 5-capitals vs alien 5-capitals; not a fairness/AI-win test, only a composition reference |
| `asym_capital_vs_swarm` | asymmetric/mixed | capital group vs screen/strike swarm |

Rules:
- Symmetric fixtures are same-vs-same and mirrored by 180 degrees with balanced IDs and side-swap.
- Cross/opposite composition is reported separately and never treated as "AI won because side is stronger".
- Evaluation metrics are **survivors, remaining HP/armor/shield, force share, losses**, and stability across side-swap/seeds. Time is diagnostic only, not a success criterion.

### 6.2 Tests

`tests/commandLayer.test.ts` covers command isolation/TTL/preemption/revocation/validation/default-off equivalence/determinism. `tests/commanderPlanner.test.ts` covers planner command issuance, manual-admiral precedence, determinism, and focus-target resolution.

### 6.3 Stage A control evidence (baseline, default off)

Control runs (300 s cap, seeds 42,7,1, side-swap, determinism reruns): symmetric fixtures stayed team-neutral (T0/T1 3/3) and command-layer-off produced identical checksums to control. The old 120 s cap was too short for some symmetric fixtures.

### 6.4 Stage B evidence (step over baseline, honest metrics)

Commander wave 1 (focus + priority/stance, default candidate) compared with Stage A baseline under same seeds/side-swap.

| Fixture | Baseline survivors (per run winner side) | Wave 1 survivors | Remaining-force result | Verdict |
|---|---:|---:|---|---|
| capital_5v5 (same-vs-same) | 2-3 of 5 survived | 4-5 of 5 survived | cleaner wins (100% remaining-force share on decisive runs) but strong left-side map bias remains | Mixed: better force preservation, side-bias must be investigated |
| mixed_line (same-vs-same) | 1-3 of 7 survived | 1-4 of 7 survived | unstable, side bias flipped | No clear win |
| asym_capital_vs_swarm | 6-7 of 8 survived | 7-8 of 8 survived | decisive and stable across side-swap labels | Clear improvement by survivors/remaining force |

Wave 2 (forced waypoint/retreat geometry) regressed (slower, less stable) and stays opt-in.

## 7. Review Notes (user critique incorporated)

- Time is not a primary success metric. Primary metrics: survivors, remaining HP/armor/shield, losses, decisive stability.
- "Same-vs-same" and "cross/opposite composition" must be separated; cross-composition wins are not AI-quality proof.
- For larger symmetric fights (5-7 per side), commander must balance participation: detect groups out of combat, route/support/flank them, and avoid shortest-path pile-ups.
- Commands should carry goal, time limit (TTL), and budget; they can be interrupted/replaced by higher-priority orders.

## 8. Revised Roadmap

- **A1 (done):** benchmark reports survivors + remaining HP/armor/shield (time diagnostic only); added same-vs-same and cross-composition control fixtures; command schema extended with goal/budget fields; focus-budget and idle-group front routing primitives added.
- **B1 (done, mixed result):** wave 1 commander + A1 primitives benchmarked vs baseline (300 s, seeds 42/7/1, side-swap). `capital_5v5` same-vs-same: survivors 1.7/1.7 vs 1.3/1.3 baseline, HP 25432 vs 23767, armor 18464 vs 13208 (small improvement), same 2/4 side bias as baseline. `capital_7v7_same`: survivors 1.8/1.8 vs 2.0/2.0, HP/armor/shield lower than baseline (regression). `asym_capital_vs_swarm`: survivors 3.7/3.7 vs 3.3/3.3, HP 65730 vs 65096, shield 17026 vs 13990 (improvement).
- **B2 (partial):** focus hard-override limited to local decision range (soft focus). Re-benchmarked (300 s, 42/7/1, side-swap): `capital_5v5` alive 1.5/1.5 vs 1.3/1.3, HP ~24500 vs 23767 (small gain). `capital_7v7_same` alive 2.0/1.7 vs 2.0/2.0, HP 31677/19185 vs 32982/32982 (mixed, no clean gain). `asym_capital_vs_swarm` alive 3.7/3.7 vs 3.3/3.3 (gain). Tried score-bonus focus (no hard override) — regressed symmetric force preservation; reverted. Added larger `mixed_10v10_same`/`mixed_12v12_same` fixtures and role-spread lane routing for truly idle groups (neutral on 5v5/7v7/asy). Remaining gap: score-based focus bonus needs retuning with larger matrix; runtime goal completion and worker/UI command routing still pending.
- **B3 (done):** fleet/local `withdraw` now issues retreat geometry in wave 1 (previously only wave 2). Regroup retreat movement was tested and dropped (regressed 10v10). 12-run 10v10 (6 seeds, side-swap) vs predecessor: survivors 4.75->4.75, HP 49813->54633, armor 28521->33178, shield 13493->15512. 3-seed matrix: 5v5 survivors 3.0->3.3 / HP 49073->55527 / armor 26931->35262; 7v7 survivors 3.7->4.7 / HP 50862->54244 / armor 31107->37697 / shield 13962->16767; asym survivors 7.4->8.0 / HP 119156->123324 / shield 24064->38576 (time rises, diagnostic only).
- **B4 (done):** small-fleet shared focus concentration. Fleets that begin with at most two maneuver groups share one fleet-wide focus ranking and may stack up to the target overload budget; larger fleets keep local per-group focus even after losses. 6 seeds x side-swap (12 runs/fixture), 300 s cap, wave 1: `capital_5v5` both-both alive 3.25->3.42, HP 52678->56393, armor 31319->36590, shield 12421->14669; one-sided commander (`--commander-side team0`) T0 wins 4/8->8/4, T0 alive 0.75->1.5, HP 9293->25646, armor 2869->11552, shield 2101->3526. `capital_7v7_same`, `mixed_10v10_same`, `mixed_12v12_same` both-both and one-sided outputs are identical to predecessor (gating prevents late-battle activation). Added planner regression test for two-group shared focus.
- **Post-B3 iterations (evaluated, dropped):** all compared on 6 seeds (42,7,1,99,13,77) x side-swap (12 runs/fixture), 300 s cap, wave 1.
  - Directive hysteresis (sticky standoff/anti-screen/flank exit thresholds): regressed both-sides force preservation on 7v7/10v10/12v12 (`capital_7v7_same` alive 4.00->3.17, HP 45537->40254; `mixed_10v10_same` 4.75->3.92, HP 54633->43345); dropped.
  - Screen focus packages (screen groups prefer enemy screens, or skip focus): one-sided commander (`--commander-side team0` vs baseline) regressed 7v7/12v12 leverage (T0 wins 10->7 and 9->5; skip-focus variant 10->7 and 9->7); dropped.
  - Shared fleet-wide focus ranking with free stacking within focus budget: improved one-sided leverage (5v5 T0 wins 4->8, 7v7 10->10, 10v10 7->8, 12v12 9->10) and 5v5 both-sides force (alive 3.25->3.42, HP 52678->56393), but reduced both-sides force preservation on larger same-vs-same fights (7v7 alive 4.00->3.42; 10v10 4.75->4.00; 12v12 4.75->4.42). A capital/strike-only shared-ranking hybrid recovered part of 12v12 but still regressed 7v7/10v10/12v12 and one-sided wins; dropped pending better retuning.
  - Standoff tuning (D1: capitals keep `optimal_range` in standoff/reserve; tighter standoff trigger): larger fights regressed sharply (`capital_7v7_same` alive 4.00->3.08, HP 45537->40161, armor 29576->17583; `mixed_10v10_same` 4.75->4.08, HP 54633->46887; `mixed_12v12_same` 4.75->3.67, HP 63130->47154); 5v5 only mixed (alive 3.25->3.33, HP 52678->51020, armor 31319->35733); dropped.
  - Evaluation note: one-sided symmetric runs isolate commander leverage against the old baseline, while both-sides runs measure mutual force preservation; when both sides command, snowballing can mask skill changes, so both views are recorded.
- **C (later):** richer role packages, formations/slots, portfolio planning, UI/manual command packets.

## 9. Known Limits / Follow-ups

- Side/map bias investigation: baseline 10-seed same-vs-same 5v5 was 6/4 left/right (small-sample), with T0/T1 balanced by side-swap. Root cause was fixture ID tie-break order attached to physical ships; fixed by balanced alternating ID assignment and ID swap on side-swap. Larger-seed baseline should be rerun before claiming symmetric superiority.
- Focus target is currently a navigation/fighter-mission hook; fire-control focus and overkill budget are not fully enforced.
- `CommanderPlanner.update` currently re-evaluates the coordinator every tick: `lastDecisionPower` stores fleet power (`assessment.ownPower`) but `shipDrop` subtracts the alive ship count, so the acceleration condition is effectively always true. A naive 3 s + loss-event cadence fix was benchmarked full-matrix and regressed larger-fleet force preservation (10v10 both-both survivors 4.75 -> 3.66 per run, 12v12 4.75 -> 3.75), so it was reverted; this needs a behavior-preserving optimization (e.g. cached assessment consumed with identical timing) and a separate benchmark.
- Command goal/budget fields exist in schema but are not yet fully enforced by runtime completion/failure checks.
- `TARGET_OVERRIDE` worker command is still unsupported; remnant continuation/worker UI routing for team commands is not implemented.
- No calibrated combat/simulation hyperparameters were changed.

## 10. Research Notes and Recommended Next Steps

Literature scan performed via OpenAlex/arXiv metadata and abstracts (external web search was unavailable). Findings informed the next iteration plan; no code or simulation hyperparameters were changed by this scan.

### 10.1 What the literature says

- **RTS AI is primarily hierarchical, scripted/utility-driven, with bounded search**, not pure MCTS/RL. Domain knowledge and composable specialist components consistently outperform monolithic search in RTS ([Ontañón et al., 2013](https://doi.org/10.1109/TCIAIG.2013.2286295)).
- **MCTS in RTS requires scripts/domain priors**: the action space grows combinatorially with unit count, so unguided search struggles ([Informed MCTS for RTS, 2016](https://doi.org/10.1109/CIG.2016.7860394); [Guiding MCTS by Scripts in RTS, 2019](https://doi.org/10.1609/aiide.v15i1.5231)).
- **RTS lookahead uses abstract combat/forward models** rather than a full per-turret simulation ([Combat Models for RTS Games, 2017](https://doi.org/10.1109/TCIAIG.2017.2669895)).
- **Influence maps are an established technique for kiting/attack-and-flee and spatial control** ([Kiting in RTS Games Using Influence Maps, 2012](https://doi.org/10.1609/aiide.v8i3.12544)); combining influence maps with potential fields has been demonstrated for StarCraft 2 navigation.
- **Squad/commander-level planning** has strong precedents in HTN squad planning ([SquadSmart, 2007](https://doi.org/10.1609/aiide.v3i1.18775)), GOAP in space tactics ([Tactical Planning in Space Game using GOAP, 2018](https://doi.org/10.12962/j25796216.v2.i1.32)), GOAP+utility+behavior-tree hybrids ([GOBT, 2023](https://doi.org/10.33851/jmis.2023.10.4.321)), and utility scoring ([Infinite Axis Utility System, 2024](https://doi.org/10.1201/9781003775362-8)).
- **SOTA in StarCraft II is reinforcement learning** (AlphaStar, [2019](https://doi.org/10.1038/s41586-019-1724-z)), which requires large offline training compute and yields non-deterministic policies; it does not fit the deterministic in-core, default-off constraints. Recent hierarchical RL work still combines influence maps and cluster scripts rather than pure end-to-end search (arXiv 2606.30092).
- **Wargaming AI emphasizes simulation-based evaluation of courses of action against a thinking opponent** ([AI and Wargaming, 2020](https://doi.org/10.48550/arxiv.2009.08922); [Applying DRL to Wargaming, 2024](https://doi.org/10.1109/SoutheastCon52093.2024.10500249)), supporting plan-portfolio + rollout evaluation at commander cadence.

### 10.2 What this means for Space Battler

The last iteration series produced one kept feature (B4 small-fleet shared focus) and five dropped candidates, which indicates local parameter tuning of the current heuristics is near saturation. The main remaining gaps are:

1. **Observability/tooling:** the harness reports only final survivors and HP/armor/shield. It does not expose idle-group time, focus damage share, overkill, target-switch counts, group death timings, or directive durations, so the weaker 10v10 one-sided leverage cannot be diagnosed from outcomes alone.
2. **Spatial awareness:** the planner currently uses centroids, `frontAxis`, distance, and aggregate power/condition. It has no local spatial map of threat, firepower, or vulnerable sectors to detect pile-ups, undefended lanes, or advantageous local fights.
3. **Prediction:** directives, focus targets, and task states are chosen by hand-written rules with no evaluation of short-horizon outcomes.
4. **Contract completeness:** fire-control focus/overkill and runtime command goal/budget completion remain partially enforced, as listed in Section 9.

### 10.3 On a simplified "chess engine" for the commander

A full chess-style alpha-beta/MCTS over individual ships is not practical: the branching factor across ship/group orders is enormous, moves are simultaneous, the environment is partially observable under fog, and cloning/running the full 60 Hz simulation for rollouts is too expensive. The research above confirms that RTS search needs strong script/plan priors and abstract models.

A **simplified, deterministic search variant** is still valuable as a later stage:

- At coordinator cadence (every 3 s), generate a portfolio of 3–5 candidate plans (current directive plus `assault`/`standoff`/`flank`/`anti_screen`, optionally with alternative focus assignments).
- Roll each candidate forward 5–10 s through a cheap **group-level abstract combat model** (positions, ranges, aggregate HP/armor/shield, DPS/kill-time estimates), not a full simulation.
- Score candidates by remaining force/objective/risk, apply hysteresis, and commit the best plan with deterministic tie-breaking.
- Optionally extend to 2-ply minimax (our plan vs the opponent's best portfolio response) only after the abstract evaluator is validated against full-simulation outcomes.

Prerequisites: deterministic budgeted operation, own/target state derived only from `TeamIntel`/known contacts, and validation that the abstract rollout score correlates with full-sim benchmark results before relying on it.

### 10.4 Recommended order of work

1. **Tools and tactical telemetry first (highest ROI) — core implemented, see Section 10.5.**
   - Single-command A/B harness comparing baseline vs candidate on paired seeds/fixtures, with paired deltas and stability summaries; fast 2-seed screening mode before the full 6-seed x side-swap matrix.
   - Telemetry: per-group idle/out-of-combat time, time to first contact, losses by group, focus target switches, focus damage share, overkill share, directive durations.
   - Component ablation flags in `CommanderOptions` and invariant tests (fog isolation, deterministic ordering, TTL/preemption, no 60 Hz full-population scans). Fog isolation and existing TTL/preemption/determinism tests are green; ablation flags and the behavior-preserving 60 Hz scan fix remain follow-ups.
   - Success criterion: one run produces a decisive diagnosis of where 10v10/12v12 participation or focus breaks down. Satisfied for seed 42 (see Section 10.5).
2. **Command contract hardening (small).**
   - Implement runtime goal completion (dead target, budget/time exhausted) and enforce `budget` fields.
   - Diagnose whether focus actually changes fire control or only navigation range, and measure overkill before changing focus hooks.
3. **Influence map v1 (core tactical fundamentals).**
   - Low-frequency grid over the arena (e.g. 12x12 or 16x16, updated 2–4 Hz from known contacts only), holding friendly/enemy firepower, threat, and vulnerability.
   - Use it for retreat/standoff/flank waypoint selection and idle-group routing to reduce pile-ups and improve participation in 10v10/12v12.
   - Success criterion: both-both force preservation not worse than `ba0d9ab`, one-sided leverage improves (especially 10v10), planner overhead stays within budget.
4. **Lite lookahead / plan portfolio (Stage D).**
   - Implement the abstract-rollout plan portfolio from Section 10.3 after telemetry and spatial maps exist; add 2-ply minimax only if the evaluator correlates with full sim.
   - Success criterion: rollout score correlates with full-sim outcomes, overhead remains small, and paired 6-seed x side-swap deltas are stable.

Avoid a wholesale rewrite to a behavior-tree/HTN framework now: the existing coordinator -> group -> executor hierarchy already matches the literature, and the expected gains are from spatial awareness, observability, and bounded prediction rather than a new architecture.

### 10.5 Step 1 implementation: tools and tactical telemetry

Core Step 1 tooling is implemented in the benchmark harness without changing commander or combat behavior by default:

- `frontend/bench/commanderTelemetry.ts`: deterministic `CommanderBattleTelemetry` observer. It samples active commands once per fixed step (begin/end tick), records damage/overkill events through `CombatObserver`, and never mutates simulation state. The optional `CombatObserver.onOverkill` hook in `combatTelemetry.ts` is called from the two hull-damage paths in `shipWeaponSystem.ts`; observers that omit it see no behavioral change. Re-running the `capital_5v5` seed 42 control reproduced the predecessor checksum (`26007ee6795a0d74`) exactly.
- `frontend/bench/commanderCompare.ts`: pairs control and candidate runs by `(fixture, seed, side-swap)` and reports per-fixture paired deltas, win counts, and stability counts (`aliveBetter/Worse/Equal`, `structureBetter/Worse/Equal`) for survivors, HP/armor/shield, and power share, plus telemetry deltas.
- `frontend/bench/commanderBench.ts`: new flags `--telemetry`, `--ab` (runs commander-off control alongside the candidate in one command), `--compare <bench.json>` (pairs against a previous result file), and `--fast` (defaults to seeds `42,7` and disables determinism reruns when no explicit `--seeds` is given). Default behavior remains commander-off unless `--commander` is passed.

Metric definitions:

- `firstContactS` per team and per group: simulation time of the first hostile damage event involving that team/group.
- `losses`, `lossTimesS`: per-group destroyed ships and their destruction times; `damageDealt`/`damageTaken` include applied shield + armor + hull damage.
- `focusDamage` / `focusDamageShare`: applied damage dealt to the target that matches the attacker group's active `focusTargetId` at the start of the tick, divided by all applied damage.
- `focusSwitches`: count of non-null group focus-target changes between samples.
- `overkillShare`: excess hull damage on killing blows (over and above remaining hull) divided by `applied hull damage + excess hull damage`. This isolates wasted damage from the killing shot; it is not part of `sim.stats`.
- `outOfCombatS` / `outOfCombatShare`: accumulated fixed-step time after the team's first contact during which an alive group has neither dealt nor received damage for more than 2.5 s, divided by its alive-after-contact time. `formS` is accumulated time with active task state `form` over the same denominator.
- `directiveChanges` and `directiveDurationsS`: coordinator directive duration in simulation seconds, computed from `CommanderPlanner.decisions` (filtered to the commanded side in one-sided runs).

Tests added: `tests/commanderTelemetry.test.ts` (focus/overkill attribution, group losses/contact, directive durations, determinism, state-unchanged check), `tests/commanderCompare.test.ts` (paired deltas/stability/unmatched-input errors), and a fog-isolation test in `tests/commanderPlanner.test.ts` proving `assessTeams` ignores unseen enemy state and reads only `TeamIntel` positions/neutral ghost condition.

Initial validation runs (seed 42, 300 s, side-swap, wave 1, one-sided `--commander-side team0 --ab --telemetry`, team0 vs commander-off team1 baseline):

- `mixed_10v10_same`: team0 wins 2/2. Team0 `outOfCombatShare` is 37.5%/22.6% (delta +7.15 points vs control), driven by group 4 (4 corvettes): 76.6%/68.6% out of combat, only 852-1,879 damage dealt (vs group 6 cruisers 115k-141k), and all 4 corvettes lost at 35-88 s. Focus damage share is 44.7-54.6%, focus switches 9-25, overkill 3.3-5.1%, form time 268-344 s. Diagnosis: the corvette screen group's participation/damage is the bottleneck; overkill is minor.
- `mixed_12v12_same`: team0 wins 2/2. Group 4 corvettes are 71.8%/35.3% out of combat and group 3 torpedo bombers 57.4%/53.1% out of combat; both groups die early with ~1.0k-1.7k damage each. Focus damage share is 53.0-55.8%, overkill 4.4-6.3%, focus switches 6-7, form time 242-304 s. Diagnosis: screen/strike participation is again the main gap, while overkill is not the primary loss driver.

Detected follow-up (not kept): the planner's `shipDrop` condition compares stored fleet power with alive ship count, so the coordinator runs a full assessment every tick. A correct 3 s cadence + loss-event trigger was benchmarked full-matrix (6 seeds x side-swap, 4 fixtures, both-both and one-sided) and lowered 12v12 update overhead (~0.57 -> 0.51 ms both-both), but regressed force preservation (both-both total survivors per run: 10v10 4.75 -> 3.66, 12v12 4.75 -> 3.75) and one-sided leverage on 7v7/12v12. It was reverted. Keep the telemetry diagnosis, fix the scan later with behavior-preserving caching/timing, and benchmark it as a separate step.

Remaining Step 1 tools: expose per-component ablation flags in `CommanderOptions`/harness once a component's diagnosis is actionable; telemetry and paired A/B screening are ready now. Suggested immediate use: run `--fast` screens on 10v10/12v12 to confirm the screen-group participation hypothesis before implementing the influence-map/idle routing work in Step 3.
