# Space Battler — In-Core Commander AI

Branch: `feat/space-battler-commander-ai`

Deterministic, in-core tactical/strategic commander for mixed and asymmetric fleets. No runtime LLM/RL, no hidden-state reads, no calibrated combat hyperparameter changes.

## 1. Goal & Architecture

```text
Global Coordinator  (heartbeat + event triggers, staggered per team)
  -> fleet directive: assault | anti_screen | standoff | brawl | flank | reserve | withdraw
  -> team assessment from TeamIntel / known contacts only
        |
        v
Group Commander  (per group/wing/squad, event-driven)
  -> group role & task state: form | engage | withdraw | regroup
  -> local focus target, waypoint/retreat point, order overlay
        |
        v
Executor  (60 Hz, existing nav/fire control)
  -> resolves effective GroupOrder + focus/waypoint hooks
  -> keeps full collision, boundary, and retreat safety authority
```

- **Precedence:** executor safety (`1000+`) > `admiral` (`300`) > `group` (`200`) > `coordinator` (`100`).
- **Team-scoped key:** commands are keyed by `(team, groupId)` so both teams can reuse group IDs `1..8` without colliding with legacy `sim.orders`.
- **TTL & determinism:** every command has `ttlS > 0` (`expiresAt = issuedAt + ttlS`), monotonic `cmd_<seq>` IDs, copied vectors, and no `Math.random()` / `Date.now()`.
- **Fog-honest:** when fog of war is active, AI reads only `TeamIntel` / known contacts and stored beliefs.
- **Default-off invariant:** `commandLayerEnabled` defaults to `false` on `ClientCombatSimulation`; when off, order lookups, pruning, and checksums match the legacy engine byte-for-byte.
- **No price-based balancing:** Ignore arbitrary ship prices/point costs when designing, evaluating, or balancing scenarios and Commander AI — focus strictly on quantitative combat characteristics, real unit counts, and fleet composition/synergies.

## 2. Current Modules

| Module | Role |
|---|---|
| `src/engine/commanderAssessment.ts` | Team/group strength, screen share, geometry, and fog-safe `TeamIntel` assessment. |
| `src/engine/commanderPlanner.ts` | `CommanderPlanner`: Coordinator directive + Group focus/task assignment, TTL, hysteresis. |
| `src/engine/teamCommandLayer.ts` | `(team, groupId)` command store, source precedence, preemption, validation, deterministic prune. |
| `src/engine/commandTelemetry.ts` | Bounded deterministic event ring (`issued`, `preempted`, `rejected`, `expired`, `revoked`). |
| `src/engine/fireControl.ts` | Applies `COMMAND_FOCUS_FIRE_BONUS = 1.5` for active focus targets within arc/range checks. |
| `src/engine/shipNavigationSystem.ts` | Local hard nav focus override so ships converge on the assigned group focus target. |
| `bench/commanderBench.ts` | CLI benchmark runner (`--commander`, `--commander-side`, `--ab`, `--fast`, `--telemetry`, `--compare`). |
| `bench/commanderCompare.ts` | Pairs control vs candidate by `(fixture, seed, side-swap)` and reports deltas/stability. |
| `bench/commanderFixtures.ts` | Symmetric mirrored fixtures (`5v5`, `7v7`, `10v10`, `12v12`, `mixed_line`) + cross/asym controls. |
| `bench/commanderTelemetry.ts` | Observer tracking first contact, out-of-combat share, focus damage/switches, overkill, directives. |

> `teamBlackboard.ts` is still wired in `simulation.ts`; defer deletion until the influence map replaces or removes it.

## 3. Verified Checkpoint (`16390d8`)

- **Recent commits:**
  - `16390d8` — warp portal exit clip-mask, wider `drill_cruiser_frigate_2_3` spawn, stronger `FOCUS` overlay, cruiser shield-recovery hysteresis.
  - `cedc86c` + `98c8eda` — 9-ship / 8-per-faction menu with live previews & filters, zoom modal, weapon/geometry-derived ranges in `commanderConfig.ts`.
  - `6c556d2` — group role shown in command overlay HUD badge.
  - `ee6d8fd` — warp preview clamp, crowding, retreat overlay, and waypoint epsilon/jitter fixes.
- **Checks:** `159/159` targeted Vitest tests green, `npx tsc --noEmit` 0 errors, `oxlint` 0 errors.
- **`mirror_fleet` (65v65):** **`7/8` (87.5%)** (`+3` wins, `+3.13` alive, `+1340` shields) with `GROUP_TTL=2`, `groupTicks=0.5`, `FOCUS_LOCK_S=3.0`, `WAYPOINT_EPSILON=140`.
- **One-sided `--fast` (2 seeds × side-swap = 16 pairs):** **+5 wins vs control** (`8 → 13 / 16`):
  - `5v5`: `+2` | `7v7`: `+1` | `10v10`: `0` | `12v12`: `+2`
- **Benchmark reporting rule:** always report **Δ wins, Δ survivors/shields, verdict**. Separate same-vs-same mirrored side-swap runs from cross-composition controls; treat match duration as diagnostic only.
- **Symmetric ID hygiene:** mirror fixtures assign balanced alternating IDs (swapped on side-swap) so engine tie-breaks do not bias team 0/1.

## 4. Key Lessons (What Didn't Work)

- 60 Hz cadence bug (`lastDecisionPower` vs `currentShipCount`) masked thrashing; fixed via `currentOwnPower()`.
- Damaged-power TTK budget (`candidate.power * 1.5`) shrank as targets took damage, blowing past `FOCUS_HYSTERESIS` and causing target thrashing (`10/16 → 5/16`).
- Removing hard local nav focus override before adding proper steering dispersed ship convergence.
- Wave 2 `flank` waypoints only fired when `target === null` (dead in combat); `withdraw` turned bows away from threats.
- Dead `goal`/`budget` schema removed; `teamBlackboard.ts` still wired in `simulation.ts` (defer deletion until influence map replaces/removes it).
- Torpedo sine weave is already double-capped and ineffective against AoE flak (only counters rotary PD) — do not increase.
- `GROUP_ENGAGE_EXIT_RADIUS = 3000` regressed `capital_7v7_same` (`5/8 → 1/8`) and was reverted; prefer weapon/geometry-derived formulas (`commanderConfig.ts`).

## 5. Commands

From `g:\programming\GyroMouse_games\games\space_battler\frontend` (or root for `test:fast` / `lint:space-battler`):

```powershell
# Fast one-sided A/B screen (2 seeds x side-swap, team0 commanded vs control)
npx tsx bench/commanderBench.ts --commander --commander-side team0 --ab --fast

# With tactical telemetry (out-of-combat, focus damage/switches, overkill)
npx tsx bench/commanderBench.ts --commander --commander-side team0 --ab --fast --telemetry

# Root verification checks
npx tsc --noEmit
npm run test:fast
npm run lint:space-battler
```

> Do not run `npm run build` or `npm run dev` unless explicitly requested.

## 6. Next Steps

1. Fix remaining `formS` dead-zone without regressing `capital_7v7_same`.
2. Verify torpedo targeting and `FOCUS` finishing behavior on breached/low-HP targets.
3. Optional: smooth frigate withdrawal steering jitter (`straight/right/straight/right`).

### Future (Personas & Difficulty)

- **Difficulty tiers** (`Recruit` / `Veteran` / `Ace`) scale cadence/latency, intel lag, task budget, and execution error — never silent stat edits or in-match rubber-banding/DDA.
- **Personas** (`Aggressor` / `Turtle` / `Trickster` / `Swarm` / `Elite`) vary utility weights, retreat thresholds, formation, and tempo on the same 3-layer stack.
