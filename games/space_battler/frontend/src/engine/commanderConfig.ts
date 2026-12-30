/**
 * Centralized thresholds, cadences, and spatial tuning constants for `CommanderPlanner`.
 * Every value is identical to the original inline literals in `commanderPlanner.ts`.
 * Constants tagged `TODO(derive)` should eventually be computed from weapon/sensor range or ship geometry.
 */

export const CADENCE = {
  /** Simulation tick rate (Hz) used to convert interval seconds to ticks. */
  TICK_RATE_HZ: 60,
  /** Default seconds between global coordinator directive evaluations. */
  DEFAULT_COORDINATOR_INTERVAL_S: 3,
  /** Floor on ticks between consecutive coordinator evaluations. */
  MIN_COORDINATOR_TICKS: 30,
  /** Default seconds between staggered group commander updates. */
  DEFAULT_GROUP_INTERVAL_S: 0.5,
  /** Floor on ticks between consecutive group commander updates. */
  MIN_GROUP_TICKS: 10,
  /** Default minimum seconds before a non-withdraw directive can switch. */
  DEFAULT_MIN_DIRECTIVE_HOLD_S: 6,
  /** Minimum seconds after a directive change before a power drop can trigger early re-eval. */
  POWER_DROP_MIN_HOLD_S: 1,
  /** Group command expiry duration in seconds. */
  GROUP_TTL_S: 2,
  /** Blackboard TTL in seconds for the fleet-level directive entry. */
  DIRECTIVE_BLACKBOARD_TTL_S: 8,
  /** Blackboard group-task TTL multiplier applied to `GROUP_TTL_S`. */
  GROUP_BLACKBOARD_TTL_MULTIPLIER: 1.5,
  /** Refresh an identical active command when remaining TTL drops to `GROUP_TTL_S * factor`. */
  GROUP_COMMAND_REFRESH_FACTOR: 0.5,
  /** Maximum number of commander decision records retained in history. */
  DECISION_LIMIT: 64,
} as const;

export const SPATIAL_DISTANCES = {
  /** Multiplier on a group's max weapon range for nearby-enemy power checks. */
  NEAR_RANGE_MULT: 1.35,
  /** Fallback nearby-enemy radius as a fraction of `arenaRadius` when a group has no weapons. */
  NEAR_RANGE_ARENA_FALLBACK_RATIO: 0.34,
  /** Multiplier on a group's max weapon range for focus-target reach. */
  FOCUS_REACH_RANGE_MULT: 2.35,
  /** Minimum focus reach as a fraction of `arenaRadius` so short-range groups stay responsive. */
  FOCUS_REACH_ARENA_MIN_RATIO: 0.55,
  /** Fallback focus reach as a fraction of `arenaRadius` when a group has no weapons. */
  FOCUS_REACH_ARENA_FALLBACK_RATIO: 0.6,
  /** Default max radius used to clamp waypoints inside the arena. TODO(derive): always pass `activeArenaRadius`. */
  DEFAULT_WAYPOINT_MAX_RADIUS: 5800,
  /** Multiplier on a friendly capital/carrier's `shieldEnvelopeRadius` for retreat clearance. */
  AVOID_CAPITAL_CLEARANCE_MULT: 3.45,
  /** Extra step past the clearance boundary as a fraction of `shieldEnvelopeRadius`. */
  AVOID_CAPITAL_NUDGE_RATIO: 0.1,
  /** Maximum relaxation passes for pushing a retreat point clear of friendly capitals. */
  AVOID_CAPITAL_PASSES: 4,
} as const;

export const HYSTERESIS_AND_EPSILON = {
  /** Distance tolerance (world units) for treating two command points as equal. TODO(derive): ship radius / nav precision. */
  COMMAND_POINT_EPSILON: 25,
  /** Distance tolerance (world units) for treating two waypoints or retreat points as equal. TODO(derive): ship turn radius / arrival radius. */
  WAYPOINT_EPSILON: 140,
  /** Minimum front-axis vector length before falling back to unit `(-1, 0)`. */
  AXIS_EPSILON: 1e-6,
  /** Focus-score margin required to switch away from a valid locked target after lock expires. */
  FOCUS_HYSTERESIS: 1.5,
  /** Minimum seconds a group keeps its locked focus target before considering a switch. */
  FOCUS_LOCK_S: 3.0,
  /** Fractional own-power loss since last decision that triggers an immediate coordinator re-eval. */
  ENERGY_DROP_TRIGGER: 0.25,
  /** Enemy strike/scout share at or above which strike groups enter anti-screen mode. */
  ANTI_SCREEN_ENTER_SHARE: 0.45,
  /** Enemy strike/scout share below which strike groups exit anti-screen mode. */
  ANTI_SCREEN_EXIT_SHARE: 0.35,
} as const;

export const ROLE_AND_WITHDRAW = {
  /** Force ratio below which the fleet coordinator issues `withdraw`. */
  DIRECTIVE_WITHDRAW_FORCE_RATIO: 0.65,
  /** Force ratio below which a damaged or capital-bearing fleet chooses `standoff`. */
  DIRECTIVE_STANDOFF_FORCE_RATIO: 0.95,
  /** Own fleet condition below which a sub-parity fleet chooses `standoff`. */
  DIRECTIVE_STANDOFF_MIN_CONDITION: 0.8,
  /** Enemy screen power / own capital power ratio threshold for `anti_screen`. */
  DIRECTIVE_ANTI_SCREEN_THREAT: 0.55,
  /** Enemy-to-own screen power multiplier required for `anti_screen`. */
  DIRECTIVE_ANTI_SCREEN_RATIO: 1.15,
  /** Force ratio above which the fleet coordinator issues `assault`. */
  DIRECTIVE_ASSAULT_FORCE_RATIO: 1.2,
  /** Enemy-to-own capital power multiplier required to trigger `flank`. */
  DIRECTIVE_FLANK_ENEMY_CAP_RATIO: 1.2,
  /** Minimum own-to-enemy screen power ratio required to support `flank`. */
  DIRECTIVE_FLANK_OWN_SCREEN_RATIO: 0.8,
  /** Local power ratio below which a group is considered severely disadvantaged. */
  LOCAL_DISADVANTAGE_RATIO: 0.5,
  /** Force ratio under fleet `withdraw` that forces every group to withdraw. */
  FLEET_ROUT_FORCE_RATIO: 0.35,
  /** Group condition threshold considered damaged during fleet `withdraw`. */
  GROUP_DAMAGED_CONDITION: 0.45,
  /** Group condition threshold for autonomous local `withdraw` when outnumbered. */
  GROUP_CRITICAL_CONDITION: 0.4,
  /** Local power ratio paired with `GROUP_CRITICAL_CONDITION` for local `withdraw`. */
  GROUP_WITHDRAW_LOCAL_RATIO: 0.9,
  /** Group condition threshold for entering `regroup` task state. */
  GROUP_REGROUP_CONDITION: 0.55,
  /** Local power ratio threshold paired with `GROUP_REGROUP_CONDITION` for `regroup`. */
  GROUP_REGROUP_LOCAL_RATIO: 0.65,
  /** Minimum condition for a capital group to engage an enemy in `FOCUS_REACH` instead of `form`. */
  CAPITAL_ENGAGE_MIN_CONDITION: 0.6,
  /** Retreat line offset behind own centroid as a fraction of `arenaRadius`. */
  RETREAT_LINE_ARENA_RATIO: 0.2,
  /** Enemy max weapon range multiplier for idle `form` lane-spread trigger. */
  FORM_MIN_ENEMY_RANGE_MULT: 1.55,
  /** Fallback `form` lane-spread trigger as a fraction of `arenaRadius` when no enemy weapons exist. */
  FORM_MIN_ENEMY_ARENA_FALLBACK_RATIO: 0.4,
  /** Lateral lane offset for forming screen groups. TODO(derive): formation width / hull size. */
  FORM_LANE_SCREEN: 1400,
  /** Lateral lane offset for forming strike groups. TODO(derive): formation width / hull size. */
  FORM_LANE_STRIKE: 1000,
  /** Lateral lane offset for forming capital groups. TODO(derive): formation width / hull size. */
  FORM_LANE_CAPITAL: 350,
  /** Lateral lane offset for forming other/reserve/support groups. TODO(derive): formation width / hull size. */
  FORM_LANE_DEFAULT: 700,
  /** Cap on lateral form-lane offset as a fraction of `frontDistance`. */
  FORM_LANE_FRONT_FACTOR: 0.25,
  /** Standoff fraction of a capital group's max weapon range when forming. */
  FORM_STANDOFF_CAPITAL_RATIO: 0.67,
  /** Standoff fraction of a screen group's max weapon range when forming. */
  FORM_STANDOFF_SCREEN_RATIO: 0.5,
  /** Standoff fraction of other groups' max weapon range when forming. */
  FORM_STANDOFF_DEFAULT_RATIO: 0.65,
  /** Fallback forming standoff as a fraction of `arenaRadius` when a group has no weapons. */
  FORM_STANDOFF_ARENA_FALLBACK_RATIO: 0.13,
} as const;

export const FLANKING = {
  /** Minimum own ship count required before influence-map flanking waypoints are used. */
  MIN_FLEET_SHIPS: 20,
  /** Lateral side multipliers evaluated for flank candidates (left/right). */
  SIDES: [-1, 1] as readonly number[],
  /** Lateral offset fractions of `frontDistance` evaluated for flank candidates. */
  LAT_FACTORS: [0.28, 0.42] as readonly number[],
  /** Max flank waypoint radius as a fraction of `arenaRadius`. */
  ARENA_RADIUS_FACTOR: 0.82,
  /** Forward offset relative to enemy centroid along `frontAxis` as a fraction of `arenaRadius` (negative = behind). */
  FORWARD_OFFSET_ARENA_RATIO: -0.043,
  /** Minimum lateral flank offset as a fraction of `arenaRadius`. */
  LAT_MIN_ARENA_RATIO: 0.13,
  /** Maximum lateral flank offset as a fraction of `arenaRadius`. */
  LAT_MAX_ARENA_RATIO: 0.314,
  /** Penalty weight applied to enemy threat sampled at the path midpoint. */
  SCORE_MID_THREAT_WEIGHT: 0.5,
  /** Bonus weight applied to friendly power sampled at the flank destination. */
  SCORE_FRIENDLY_POWER_WEIGHT: 0.35,
  /** Travel distance penalty normalized by `arenaRadius` when scoring flank candidates. */
  SCORE_DIST_ARENA_WEIGHT: 1.4,
  /** Wave 2 fallback flank lateral offset as a fraction of `frontDistance`. */
  WAVE2_FRONT_FACTOR: 0.3,
  /** Wave 2 fallback flank maximum lateral offset in world units. TODO(derive): weapon range or arena radius. */
  WAVE2_OFFSET_MAX: 1500,
} as const;

export const FOCUS_SCORING = {
  /** Max maneuver groups that share a single fleet-wide focus ranking. */
  SHARED_FOCUS_MAX_GROUPS: 2,
  /** Number of groups allowed to focus one capital before overload penalty applies. */
  OVERLOAD_BUDGET_CAPITAL: 3,
  /** Number of groups allowed to focus one non-capital before overload penalty applies. */
  OVERLOAD_BUDGET_DEFAULT: 2,
  /** Per-group penalty multiplier once a target hits or exceeds its overload budget. */
  OVERLOAD_HARD_PENALTY: 2.5,
  /** Per-group penalty multiplier below budget when groups do not use shared focus. */
  OVERLOAD_SOFT_PENALTY: 0.6,
  /** Engaged groups pick a focus target only while `nearbyEnemyPower < power * factor`. */
  ENGAGE_POWER_FACTOR: 1.5,
  /** Condition threshold below which a target is treated as stripped (shields down / armor chipped). */
  FINISH_STRIPPED_CONDITION: 0.75,
  /** Finish-priority multiplier for stripped targets so focus finishes damaged ships. */
  FINISH_STRIPPED_MULTIPLIER: 1.35,
  /** Condition threshold below which a target is treated as critical/exposed. */
  FINISH_CRITICAL_CONDITION: 0.45,
  /** Finish-priority multiplier for critical/exposed targets. */
  FINISH_CRITICAL_MULTIPLIER: 1.85,
} as const;
