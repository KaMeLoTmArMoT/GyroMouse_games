import type { EngagementStance, ShipState, TargetPriority, Vector2 } from "../types/combat";
import { ARENA_RADIUS, activeArenaRadius } from "./arenaBoundary";
import {
  CADENCE,
  FLANKING,
  FOCUS_SCORING,
  HYSTERESIS_AND_EPSILON,
  ROLE_AND_WITHDRAW,
  SPATIAL_DISTANCES,
} from "./commanderConfig";
import {
  type CommanderContact,
  type TeamAssessment,
  assessTeams,
  focusScore,
} from "./commanderAssessment";
import { FLEET_POWER, shipCondition } from "./fleetAdvantage";
import { clamp } from "./math2d";
import { shieldEnvelopeRadius } from "./shieldGeometry";
import { HULL_PROFILES } from "./shipProfiles";
import type { ClientCombatSimulation } from "./simulation";
import type {
  FleetDirective,
  GroupRole,
  GroupTaskState,
  TeamCommand,
} from "./teamCommandLayer";
import type { GroupTask } from "./teamBlackboard";

export interface CommanderDecision {
  sequence: number;
  time: number;
  team: 0 | 1;
  directive: FleetDirective;
  forceRatio: number;
  ownPower: number;
  enemyPower: number;
  reason: string;
}

export interface CommanderOptions {
  coordinatorIntervalS?: number;
  groupIntervalS?: number;
  minDirectiveHoldS?: number;
  wave?: 1 | 2;
  /** Teams controlled by this planner (default: both [0, 1]). */
  teams?: readonly (0 | 1)[];
}

export const COMMAND_POINT_EPSILON: number = HYSTERESIS_AND_EPSILON.COMMAND_POINT_EPSILON;
export const WAYPOINT_EPSILON: number = HYSTERESIS_AND_EPSILON.WAYPOINT_EPSILON;

function isStrikeOrScout(contact: CommanderContact): boolean {
  return contact.hullClass === "strike_craft" || contact.hullClass === "scout";
}

function roleForGroup(contacts: readonly CommanderContact[]): GroupRole {
  let capitals = 0;
  let screens = 0;
  let strike = 0;
  let support = 0;
  for (const c of contacts) {
    if (c.isCapital) capitals++;
    else if (c.hullClass === "tender") support++;
    else if (c.hullClass === "strike_craft") strike++;
    else if (c.isScreen) screens++;
  }
  if (capitals > 0) return "capital";
  if (strike > 0 && strike >= screens) return "strike";
  if (support > screens) return "support";
  if (screens > 0) return "screen";
  return "reserve";
}

function baseOrder(
  directive: FleetDirective,
  role: GroupRole,
): { priority: TargetPriority; stance: EngagementStance } {
  switch (directive) {
    case "anti_screen":
      return role === "capital"
        ? { priority: "capitals", stance: "optimal_range" }
        : { priority: "strike_craft", stance: "optimal_range" };
    case "standoff":
    case "reserve":
      return { priority: "capitals", stance: "max_range" };
    case "brawl":
      return { priority: "nearest", stance: "brawl" };
    case "withdraw":
      return { priority: "nearest", stance: "max_range" };
    case "flank":
      return { priority: "nearest", stance: "optimal_range" };
    case "assault":
      return role === "capital"
        ? { priority: "capitals", stance: "optimal_range" }
        : { priority: "nearest", stance: "optimal_range" };
  }
}

function clampWaypoint(
  pos: Vector2,
  maxRadius: number = SPATIAL_DISTANCES.DEFAULT_WAYPOINT_MAX_RADIUS,
): Vector2 {
  const magnitude = Math.hypot(pos[0], pos[1]);
  if (magnitude <= maxRadius) return [pos[0], pos[1]];
  return [(pos[0] / magnitude) * maxRadius, (pos[1] / magnitude) * maxRadius];
}

function shipMaxWeaponRange(ship: ShipState | undefined): number {
  if (!ship) return 0;
  let maxRange = 0;
  for (let i = 0; i < ship.turrets.length; i++) {
    const r = ship.turrets[i].weapon.range;
    if (r > maxRange) maxRange = r;
  }
  return maxRange;
}

function contactsMaxWeaponRange(
  contacts: readonly CommanderContact[],
  sim?: ClientCombatSimulation,
): number {
  let maxRange = 0;
  for (let i = 0; i < contacts.length; i++) {
    const contact = contacts[i];
    const ship = sim?.getShipById(contact.id);
    if (ship) {
      const r = shipMaxWeaponRange(ship);
      if (r > maxRange) maxRange = r;
    } else {
      const turrets = HULL_PROFILES[contact.hullClass].turrets;
      for (let ti = 0; ti < turrets.length; ti++) {
        const r = turrets[ti].weapon.range;
        if (r > maxRange) maxRange = r;
      }
    }
  }
  return maxRange;
}

function groupNearRadius(groupMaxRange: number, arenaRadius: number): number {
  return groupMaxRange > 0
    ? groupMaxRange * SPATIAL_DISTANCES.NEAR_RANGE_MULT
    : arenaRadius * SPATIAL_DISTANCES.NEAR_RANGE_ARENA_FALLBACK_RATIO;
}

function groupFocusReach(groupMaxRange: number, arenaRadius: number): number {
  return groupMaxRange > 0
    ? Math.max(
        groupMaxRange * SPATIAL_DISTANCES.FOCUS_REACH_RANGE_MULT,
        arenaRadius * SPATIAL_DISTANCES.FOCUS_REACH_ARENA_MIN_RATIO,
      )
    : arenaRadius * SPATIAL_DISTANCES.FOCUS_REACH_ARENA_FALLBACK_RATIO;
}

function capitalShieldEnvelope(contact: CommanderContact, ship: ShipState | undefined): number {
  if (ship) return shieldEnvelopeRadius(ship);
  return shieldEnvelopeRadius({
    hullClass: contact.hullClass,
    size: HULL_PROFILES[contact.hullClass].size,
    havenRadiusMultiplier: 1,
  });
}

function chooseFlankWaypoint(
  assessment: TeamAssessment,
  centroid: Vector2,
  arenaRadius: number,
): Vector2 | null {
  const influence = assessment.influence;
  if (!influence || assessment.enemyContacts.length === 0) return null;
  const safeArenaRadius = Math.max(1, arenaRadius);
  const maxRadius = safeArenaRadius * FLANKING.ARENA_RADIUS_FACTOR;
  const enemyCx = assessment.enemyCentroid[0];
  const enemyCy = assessment.enemyCentroid[1];
  const axisX = assessment.frontAxis[0];
  const axisY = assessment.frontAxis[1];
  const fwd = safeArenaRadius * FLANKING.FORWARD_OFFSET_ARENA_RATIO;
  const latMin = safeArenaRadius * FLANKING.LAT_MIN_ARENA_RATIO;
  const latMax = safeArenaRadius * FLANKING.LAT_MAX_ARENA_RATIO;
  let bestPoint: Vector2 | null = null;
  let bestScore = -Infinity;

  for (let si = 0; si < FLANKING.SIDES.length; si++) {
    const side = FLANKING.SIDES[si];
    for (let li = 0; li < FLANKING.LAT_FACTORS.length; li++) {
      const lat = clamp(assessment.frontDistance * FLANKING.LAT_FACTORS[li], latMin, latMax) * side;
      const p = clampWaypoint(
        [enemyCx + axisX * fwd - axisY * lat, enemyCy + axisY * fwd + axisX * lat],
        maxRadius,
      );
      const midX = (centroid[0] + p[0]) * 0.5;
      const midY = (centroid[1] + p[1]) * 0.5;
      const dist = Math.hypot(p[0] - centroid[0], p[1] - centroid[1]);
      const score =
        -influence.sample(influence.enemyThreat, p[0], p[1]) -
        FLANKING.SCORE_MID_THREAT_WEIGHT * influence.sample(influence.enemyThreat, midX, midY) +
        FLANKING.SCORE_FRIENDLY_POWER_WEIGHT * influence.sample(influence.friendlyPower, p[0], p[1]) -
        FLANKING.SCORE_DIST_ARENA_WEIGHT * (dist / safeArenaRadius);
      if (score > bestScore) {
        bestScore = score;
        bestPoint = p;
      }
    }
  }
  return bestPoint;
}

function avoidFriendlyCapitals(
  point: Vector2,
  ownContacts: readonly CommanderContact[],
  frontAxis: Vector2,
  sim?: ClientCombatSimulation,
  maxRadius: number = SPATIAL_DISTANCES.DEFAULT_WAYPOINT_MAX_RADIUS,
): Vector2 {
  const axisLen = Math.hypot(frontAxis[0], frontAxis[1]);
  const dirX = axisLen > HYSTERESIS_AND_EPSILON.AXIS_EPSILON ? -frontAxis[0] / axisLen : -1;
  const dirY = axisLen > HYSTERESIS_AND_EPSILON.AXIS_EPSILON ? -frontAxis[1] / axisLen : 0;
  let px = point[0];
  let py = point[1];

  for (let pass = 0; pass < SPATIAL_DISTANCES.AVOID_CAPITAL_PASSES; pass++) {
    let nudged = false;
    for (let i = 0; i < ownContacts.length; i++) {
      const contact = ownContacts[i];
      if (contact.hullClass !== "carrier" && !contact.isCapital) continue;
      const envelope = capitalShieldEnvelope(contact, sim?.getShipById(contact.id));
      const clearance = envelope * SPATIAL_DISTANCES.AVOID_CAPITAL_CLEARANCE_MULT;
      const nudgePad = envelope * SPATIAL_DISTANCES.AVOID_CAPITAL_NUDGE_RATIO;
      const dx = px - contact.pos[0];
      const dy = py - contact.pos[1];
      const dist2 = dx * dx + dy * dy;
      if (dist2 >= clearance * clearance) continue;

      const dot = dx * dirX + dy * dirY;
      const disc = dot * dot - (dist2 - clearance * clearance);
      const t = -dot + Math.sqrt(Math.max(0, disc)) + nudgePad;
      const candidate = clampWaypoint([px + dirX * t, py + dirY * t], maxRadius);
      const cdx = candidate[0] - contact.pos[0];
      const cdy = candidate[1] - contact.pos[1];
      if (cdx * cdx + cdy * cdy >= clearance * clearance) {
        px = candidate[0];
        py = candidate[1];
      } else {
        // Arena boundary is directly behind this contact: nudge tangentially instead.
        const tangX = -dirY;
        const tangY = dirX;
        const pad = clearance + nudgePad;
        const p1 = clampWaypoint(
          [contact.pos[0] + tangX * pad, contact.pos[1] + tangY * pad],
          maxRadius,
        );
        const p2 = clampWaypoint(
          [contact.pos[0] - tangX * pad, contact.pos[1] - tangY * pad],
          maxRadius,
        );
        const d1 = (p1[0] - px) * (p1[0] - px) + (p1[1] - py) * (p1[1] - py);
        const d2 = (p2[0] - px) * (p2[0] - px) + (p2[1] - py) * (p2[1] - py);
        px = d1 <= d2 ? p1[0] : p2[0];
        py = d1 <= d2 ? p1[1] : p2[1];
      }
      nudged = true;
    }
    if (!nudged) break;
  }
  return [px, py];
}

function samePoint(
  a: Vector2 | null | undefined,
  b: Vector2 | null | undefined,
  epsilon = COMMAND_POINT_EPSILON,
): boolean {
  const hasA = a !== null && a !== undefined;
  const hasB = b !== null && b !== undefined;
  if (!hasA && !hasB) return true;
  if (!hasA || !hasB) return false;
  return Math.hypot(a[0] - b[0], a[1] - b[1]) <= epsilon;
}

export function sameCommandSignature(a: TeamCommand | undefined, b: {
  source: TeamCommand["source"];
  priority?: TargetPriority;
  stance?: EngagementStance;
  focusTargetId?: string | null;
  waypoint?: Vector2 | null;
  retreatPoint?: Vector2 | null;
  directive?: FleetDirective;
  taskState?: GroupTaskState;
}): boolean {
  if (!a) return false;
  return (
    a.source === b.source &&
    a.order.priority === b.priority &&
    a.order.stance === b.stance &&
    a.focusTargetId === (b.focusTargetId ?? null) &&
    samePoint(a.waypoint, b.waypoint, WAYPOINT_EPSILON) &&
    samePoint(a.retreatPoint, b.retreatPoint, WAYPOINT_EPSILON) &&
    a.directive === b.directive &&
    a.taskState === b.taskState
  );
}

function finishTargetMultiplier(candidate: CommanderContact): number {
  if (candidate.condition < FOCUS_SCORING.FINISH_CRITICAL_CONDITION) {
    return FOCUS_SCORING.FINISH_CRITICAL_MULTIPLIER;
  }
  if (candidate.condition < FOCUS_SCORING.FINISH_STRIPPED_CONDITION) {
    return FOCUS_SCORING.FINISH_STRIPPED_MULTIPLIER;
  }
  return 1;
}

function scoredFocus(candidate: CommanderContact, origin: Vector2): number {
  return focusScore(candidate, origin) * finishTargetMultiplier(candidate);
}

function focusOverloadPenalty(
  candidate: CommanderContact,
  assignedFocus: ReadonlyMap<string, number>,
  sharedFocus: boolean,
): number {
  const overload = assignedFocus.get(candidate.id) ?? 0;
  const budget = candidate.isCapital
    ? FOCUS_SCORING.OVERLOAD_BUDGET_CAPITAL
    : FOCUS_SCORING.OVERLOAD_BUDGET_DEFAULT;
  return sharedFocus
    ? overload >= budget
      ? overload * FOCUS_SCORING.OVERLOAD_HARD_PENALTY
      : 0
    : overload >= budget
      ? overload * FOCUS_SCORING.OVERLOAD_HARD_PENALTY
      : overload * FOCUS_SCORING.OVERLOAD_SOFT_PENALTY;
}

/**
 * Low-frequency deterministic planner. Global Coordinator assesses matchups every few
 * seconds; Group Commanders issue group tasks/focus targets at staggered 0.5 s cadence.
 * All commands pass through the team command layer, so manual admiral orders still win.
 */
export class CommanderPlanner {
  readonly decisions: CommanderDecision[] = [];
  readonly wave: 1 | 2;
  private readonly enabledTeams: readonly (0 | 1)[];
  private readonly coordinatorTicks: number;
  private readonly groupTicks: number;
  private readonly minHoldS: number;
  private readonly directives: [FleetDirective | undefined, FleetDirective | undefined] = [
    undefined,
    undefined,
  ];
  private readonly directiveChangedAt = [-Infinity, -Infinity];
  private readonly nextCoordinatorTick: [number, number];
  private readonly lastDecisionPower = [0, 0];
  private readonly lastFocus = new Map<string, { id: string; time: number }>();
  private readonly activeFocusCmds: TeamCommand[] = [];
  private readonly hadManyGroups = [false, false];
  private readonly antiScreenActive: [boolean, boolean] = [false, false];
  private nextDecisionSequence = 1;

  get totalDecisions(): number {
    return this.nextDecisionSequence - 1;
  }

  constructor(options: CommanderOptions = {}) {
    this.enabledTeams = options.teams ? [...options.teams] : [0, 1];
    this.coordinatorTicks = Math.max(
      CADENCE.MIN_COORDINATOR_TICKS,
      Math.round(
        (options.coordinatorIntervalS ?? CADENCE.DEFAULT_COORDINATOR_INTERVAL_S) *
          CADENCE.TICK_RATE_HZ,
      ),
    );
    this.groupTicks = Math.max(
      CADENCE.MIN_GROUP_TICKS,
      Math.round(
        (options.groupIntervalS ?? CADENCE.DEFAULT_GROUP_INTERVAL_S) * CADENCE.TICK_RATE_HZ,
      ),
    );
    this.minHoldS = options.minDirectiveHoldS ?? CADENCE.DEFAULT_MIN_DIRECTIVE_HOLD_S;
    this.wave = options.wave ?? 1;
    // Same cadence for both teams; evaluation order is fixed (team 0 then 1) each due tick.
    this.nextCoordinatorTick = [0, 0];
  }

  update(sim: ClientCombatSimulation): void {
    if (!sim.commandLayerEnabled) return;
    this.clearDeadFocusTargets(sim);
    if (sim.winner !== null || this.enabledTeams.length === 0) return;
    const tick = sim.tickCount;
    const now = sim.timeElapsed;
    const coordinatorDue = [false, false];
    for (const team of this.enabledTeams) {
      const cadenceDue = tick >= this.nextCoordinatorTick[team];
      const powerDrop =
        !cadenceDue &&
        this.lastDecisionPower[team] > 0 &&
        this.directives[team] !== undefined &&
        now - this.directiveChangedAt[team] >= CADENCE.POWER_DROP_MIN_HOLD_S &&
        this.lastDecisionPower[team] - this.currentOwnPower(sim.ships, team) >=
          this.lastDecisionPower[team] * HYSTERESIS_AND_EPSILON.ENERGY_DROP_TRIGGER;
      if (cadenceDue || powerDrop) {
        coordinatorDue[team] = true;
        this.nextCoordinatorTick[team] = tick + this.coordinatorTicks;
      }
    }
    const groupPhase = tick % this.groupTicks;
    const groupDue = [
      groupPhase === 0 && this.enabledTeams.includes(0),
      groupPhase === 0 && this.enabledTeams.includes(1),
    ] as const;
    if (!coordinatorDue[0] && !coordinatorDue[1] && !groupDue[0] && !groupDue[1]) return;

    const arenaRadius = activeArenaRadius(now);
    const assessments = assessTeams(
      sim.ships,
      sim.intelEnabled,
      sim.intelEnabled ? sim.teamIntel : undefined,
      arenaRadius,
    );
    for (const team of this.enabledTeams) {
      const assessment = assessments[team];
      let directive = this.directives[team];
      if (coordinatorDue[team]) {
        directive = this.chooseDirective(team, assessment, now);
        const changed = directive !== this.directives[team];
        this.directives[team] = directive;
        this.lastDecisionPower[team] = assessment.ownPower;
        if (changed) {
          this.directiveChangedAt[team] = now;
          const decision: CommanderDecision = {
            sequence: this.nextDecisionSequence++,
            time: now,
            team,
            directive,
            forceRatio: assessment.forceRatio,
            ownPower: assessment.ownPower,
            enemyPower: assessment.enemyPower,
            reason: this.explainDirective(directive, assessment),
          };
          this.decisions.push(decision);
          if (this.decisions.length > CADENCE.DECISION_LIMIT) {
            this.decisions.splice(0, this.decisions.length - CADENCE.DECISION_LIMIT);
          }
        }
        sim.blackboard.set(
          team,
          `directive:${team}`,
          { directive, forceRatio: assessment.forceRatio, since: now },
          now,
          CADENCE.DIRECTIVE_BLACKBOARD_TTL_S,
        );
      }
      if (groupDue[team] || coordinatorDue[team]) {
        this.updateGroupCommanders(sim, assessment, directive ?? "assault", arenaRadius);
      }
    }
  }

  private clearDeadFocusTargets(sim: ClientCombatSimulation): void {
    const list = this.activeFocusCmds;
    let write = 0;
    for (let i = 0; i < list.length; i++) {
      const cmd = list[i];
      if (!cmd.focusTargetId || sim.timeElapsed >= cmd.expiresAt) continue;
      if (sim.getActiveTeamCommand(cmd.team, cmd.groupId) !== cmd) continue;
      const target = sim.getShipById(cmd.focusTargetId);
      if (!target || !target.isAlive || target.isDebris || target.isDocked) {
        cmd.focusTargetId = null;
        this.lastFocus.delete(`${cmd.team}:${cmd.groupId}`);
        continue;
      }
      list[write++] = cmd;
    }
    list.length = write;
  }

  private currentOwnPower(ships: readonly ShipState[], team: 0 | 1): number {
    let power = 0;
    for (const ship of ships) {
      if (ship.team === team && ship.isAlive && !ship.isDebris && !ship.isDocked) {
        power += FLEET_POWER[ship.hullClass] * shipCondition(ship);
      }
    }
    return power;
  }

  private chooseDirective(team: 0 | 1, a: TeamAssessment, now: number): FleetDirective {
    const screenThreat = a.enemyScreenPower / Math.max(1, a.ownCapitalPower);
    let target: FleetDirective;
    if (a.ownPower <= 0 || a.forceRatio < ROLE_AND_WITHDRAW.DIRECTIVE_WITHDRAW_FORCE_RATIO)
      target = "withdraw";
    else if (
      a.forceRatio < ROLE_AND_WITHDRAW.DIRECTIVE_STANDOFF_FORCE_RATIO &&
      (a.ownCondition < ROLE_AND_WITHDRAW.DIRECTIVE_STANDOFF_MIN_CONDITION ||
        a.ownCapitalPower > 0)
    )
      target = "standoff";
    else if (
      screenThreat > ROLE_AND_WITHDRAW.DIRECTIVE_ANTI_SCREEN_THREAT &&
      a.enemyScreenPower > a.ownScreenPower * ROLE_AND_WITHDRAW.DIRECTIVE_ANTI_SCREEN_RATIO
    )
      target = "anti_screen";
    else if (a.forceRatio > ROLE_AND_WITHDRAW.DIRECTIVE_ASSAULT_FORCE_RATIO) target = "assault";
    else if (
      a.enemyCapitalPower > a.ownCapitalPower * ROLE_AND_WITHDRAW.DIRECTIVE_FLANK_ENEMY_CAP_RATIO &&
      a.ownScreenPower > a.enemyScreenPower * ROLE_AND_WITHDRAW.DIRECTIVE_FLANK_OWN_SCREEN_RATIO
    )
      target = "flank";
    else target = "assault";

    const current = this.directives[team];
    if (
      current &&
      target !== "withdraw" &&
      now - this.directiveChangedAt[team] < this.minHoldS
    ) {
      return current;
    }
    return target;
  }

  private explainDirective(directive: FleetDirective, a: TeamAssessment): string {
    return (
      `${directive}:ratio=${a.forceRatio.toFixed(2)} ` +
      `cap=${a.ownCapitalPower.toFixed(0)}/${a.enemyCapitalPower.toFixed(0)} ` +
      `screen=${a.ownScreenPower.toFixed(0)}/${a.enemyScreenPower.toFixed(0)} ` +
      `hp=${a.ownCondition.toFixed(2)}`
    );
  }

  private updateGroupCommanders(
    sim: ClientCombatSimulation,
    assessment: TeamAssessment,
    directive: FleetDirective,
    arenaRadius: number,
  ): void {
    const team = assessment.team;
    const groups = new Map<number, CommanderContact[]>();
    for (const contact of assessment.ownContacts) {
      let list = groups.get(contact.groupId);
      if (!list) {
        list = [];
        groups.set(contact.groupId, list);
      }
      list.push(contact);
    }
    const now = sim.timeElapsed;
    let enemyScreenCount = 0;
    for (const enemy of assessment.enemyContacts) {
      if (isStrikeOrScout(enemy)) enemyScreenCount++;
    }
    const enemyScreenShare =
      assessment.enemyContacts.length > 0
        ? enemyScreenCount / assessment.enemyContacts.length
        : 0;
    let strikeAntiScreen = this.antiScreenActive[team];
    if (enemyScreenCount === 0 || enemyScreenShare < HYSTERESIS_AND_EPSILON.ANTI_SCREEN_EXIT_SHARE) {
      strikeAntiScreen = false;
    } else if (enemyScreenShare >= HYSTERESIS_AND_EPSILON.ANTI_SCREEN_ENTER_SHARE) {
      strikeAntiScreen = true;
    }
    this.antiScreenActive[team] = strikeAntiScreen;

    const assignedFocus = new Map<string, number>();
    const enemyMaxRange = contactsMaxWeaponRange(assessment.enemyContacts, sim);
    const formMinEnemyDist =
      enemyMaxRange > 0
        ? enemyMaxRange * ROLE_AND_WITHDRAW.FORM_MIN_ENEMY_RANGE_MULT
        : arenaRadius * ROLE_AND_WITHDRAW.FORM_MIN_ENEMY_ARENA_FALLBACK_RATIO;
    const retreatLineOffset = arenaRadius * ROLE_AND_WITHDRAW.RETREAT_LINE_ARENA_RATIO;
    // Small fleets (<=2 maneuver groups) share one fleet-wide focus ranking and may stack
    // up to the target's overload budget; larger fleets keep local per-group focus even
    // after losses so dispersed groups handle their own sectors.
    if (groups.size > FOCUS_SCORING.SHARED_FOCUS_MAX_GROUPS) this.hadManyGroups[team] = true;
    const sharedFocus =
      !this.hadManyGroups[team] && groups.size <= FOCUS_SCORING.SHARED_FOCUS_MAX_GROUPS;
    for (const groupId of [...groups.keys()].sort((a, b) => a - b)) {
      const active = sim.getActiveTeamCommand(team, groupId);
      // Manual admiral orders outrank autonomous group tasks.
      if (active?.source === "admiral") continue;

      const contacts = groups.get(groupId)!;
      const role = roleForGroup(contacts);
      const centroid = centroidOf(contacts);
      const power = contacts.reduce((sum, c) => sum + c.power, 0);
      const condition = contacts.reduce((sum, c) => sum + c.condition, 0) / contacts.length;
      const groupMaxRange = contactsMaxWeaponRange(contacts, sim);
      const nearRadius = groupNearRadius(groupMaxRange, arenaRadius);
      const nearRadiusSq = nearRadius * nearRadius;
      const focusReach = groupFocusReach(groupMaxRange, arenaRadius);
      const focusReachSq = focusReach * focusReach;
      let nearbyEnemyPower = 0;
      let hasEnemyInReach = false;
      for (const enemy of assessment.enemyContacts) {
        const dx = enemy.pos[0] - centroid[0];
        const dy = enemy.pos[1] - centroid[1];
        const d2 = dx * dx + dy * dy;
        if (d2 <= nearRadiusSq) {
          nearbyEnemyPower += enemy.power;
          hasEnemyInReach = true;
        } else if (d2 <= focusReachSq) {
          hasEnemyInReach = true;
        }
      }
      const localRatio = power / Math.max(1, nearbyEnemyPower);
      const severeLocalDisadvantage =
        localRatio < ROLE_AND_WITHDRAW.LOCAL_DISADVANTAGE_RATIO && nearbyEnemyPower > 0;
      const fleetRout =
        directive === "withdraw" && assessment.forceRatio < ROLE_AND_WITHDRAW.FLEET_ROUT_FORCE_RATIO;
      const groupDamaged = condition < ROLE_AND_WITHDRAW.GROUP_DAMAGED_CONDITION;
      let taskState: GroupTaskState;
      if (
        fleetRout ||
        (directive === "withdraw" && (groupDamaged || severeLocalDisadvantage)) ||
        (condition < ROLE_AND_WITHDRAW.GROUP_CRITICAL_CONDITION &&
          localRatio < ROLE_AND_WITHDRAW.GROUP_WITHDRAW_LOCAL_RATIO)
      )
        taskState = "withdraw";
      else if (
        condition < ROLE_AND_WITHDRAW.GROUP_REGROUP_CONDITION &&
        localRatio < ROLE_AND_WITHDRAW.GROUP_REGROUP_LOCAL_RATIO
      )
        taskState = "regroup";
      else if (
        nearbyEnemyPower === 0 &&
        !(
          role === "capital" &&
          condition >= ROLE_AND_WITHDRAW.CAPITAL_ENGAGE_MIN_CONDITION &&
          hasEnemyInReach
        )
      )
        taskState = "form";
      else taskState = "engage";

      const order = baseOrder(directive, role);
      if (taskState === "withdraw") {
        order.priority = "nearest";
        order.stance = "max_range";
      } else if (taskState === "regroup") {
        order.stance = "max_range";
      }
      if (role === "strike" && taskState !== "withdraw") {
        if (strikeAntiScreen) {
          order.priority = "strike_craft";
        } else if (directive === "assault") {
          order.priority = "capitals";
        }
      }

      const focusTargetId =
        taskState === "form" ||
        (taskState === "engage" && nearbyEnemyPower < power * FOCUS_SCORING.ENGAGE_POWER_FACTOR)
          ? this.selectFocus(
              team,
              groupId,
              assessment,
              centroid,
              directive,
              now,
              assignedFocus,
              sharedFocus,
              strikeAntiScreen && role === "strike",
              order.priority,
              focusReach,
            )
          : undefined;
      if (focusTargetId) assignedFocus.set(focusTargetId, (assignedFocus.get(focusTargetId) ?? 0) + 1);

      let waypoint: Vector2 | null = null;
      let retreatPoint: Vector2 | null = null;
      // B3: fleet/local withdrawal falls back behind the own line; flank geometry stays opt-in.
      if (taskState === "withdraw") {
        const rawRetreat = clampWaypoint([
          assessment.ownCentroid[0] - assessment.frontAxis[0] * retreatLineOffset,
          assessment.ownCentroid[1] - assessment.frontAxis[1] * retreatLineOffset,
        ]);
        retreatPoint = avoidFriendlyCapitals(
          rawRetreat,
          assessment.ownContacts,
          assessment.frontAxis,
          sim,
        );
        waypoint = retreatPoint;
      }
      if (
        waypoint === null &&
        assessment.ownContacts.length >= FLANKING.MIN_FLEET_SHIPS &&
        (role === "screen" || role === "strike" || directive === "flank") &&
        (taskState === "engage" || taskState === "form")
      ) {
        waypoint = chooseFlankWaypoint(assessment, centroid, arenaRadius);
      }
      if (waypoint === null && this.wave >= 2) {
        if (directive === "flank" && taskState === "engage") {
          const sign = role === "capital" || groupId % 2 === 0 ? 1 : -1;
          const offset =
            Math.min(assessment.frontDistance * FLANKING.WAVE2_FRONT_FACTOR, FLANKING.WAVE2_OFFSET_MAX) *
            sign;
          waypoint = clampWaypoint([
            assessment.enemyCentroid[0] - assessment.frontAxis[1] * offset,
            assessment.enemyCentroid[1] + assessment.frontAxis[0] * offset,
          ]);
        }
      }
      // B2: route only truly idle/out-of-fight groups toward front with role-spread lanes.
      const distToEnemyCentroid = Math.hypot(
        assessment.enemyCentroid[0] - centroid[0],
        assessment.enemyCentroid[1] - centroid[1],
      );
      if (
        waypoint === null &&
        taskState === "form" &&
        nearbyEnemyPower === 0 &&
        distToEnemyCentroid > formMinEnemyDist
      ) {
        const lane =
          role === "screen"
            ? ROLE_AND_WITHDRAW.FORM_LANE_SCREEN
            : role === "strike"
              ? ROLE_AND_WITHDRAW.FORM_LANE_STRIKE
              : role === "capital"
                ? ROLE_AND_WITHDRAW.FORM_LANE_CAPITAL
                : ROLE_AND_WITHDRAW.FORM_LANE_DEFAULT;
        const lateral =
          (groupId % 2 === 0 ? 1 : -1) *
          Math.min(lane, assessment.frontDistance * ROLE_AND_WITHDRAW.FORM_LANE_FRONT_FACTOR);
        const standoffRatio =
          role === "capital"
            ? ROLE_AND_WITHDRAW.FORM_STANDOFF_CAPITAL_RATIO
            : role === "screen"
              ? ROLE_AND_WITHDRAW.FORM_STANDOFF_SCREEN_RATIO
              : ROLE_AND_WITHDRAW.FORM_STANDOFF_DEFAULT_RATIO;
        const standoff =
          groupMaxRange > 0
            ? groupMaxRange * standoffRatio
            : arenaRadius * ROLE_AND_WITHDRAW.FORM_STANDOFF_ARENA_FALLBACK_RATIO;
        waypoint = clampWaypoint([
          assessment.enemyCentroid[0] - assessment.frontAxis[0] * standoff - assessment.frontAxis[1] * lateral,
          assessment.enemyCentroid[1] - assessment.frontAxis[1] * standoff + assessment.frontAxis[0] * lateral,
        ]);
      }

      const signature = {
        source: "group" as const,
        ...order,
        focusTargetId,
        waypoint,
        retreatPoint,
        directive,
        taskState,
      };
      if (
        active &&
        sameCommandSignature(active, signature) &&
        active.expiresAt > now + CADENCE.GROUP_TTL_S * CADENCE.GROUP_COMMAND_REFRESH_FACTOR
      ) {
        continue;
      }
      const task: GroupTask = {
        directive,
        role,
        taskState,
        focusTargetId: focusTargetId ?? null,
        waypoint: waypoint ? [...waypoint] : null,
        retreatPoint: retreatPoint ? [...retreatPoint] : null,
      };
      sim.blackboard.setGroupTask(
        team,
        groupId,
        task,
        now,
        CADENCE.GROUP_TTL_S * CADENCE.GROUP_BLACKBOARD_TTL_MULTIPLIER,
      );
      const issued = sim.issueTeamCommand({
        team,
        groupId,
        source: "group",
        ttlS: CADENCE.GROUP_TTL_S,
        order,
        focusTargetId,
        waypoint,
        retreatPoint,
        role,
        directive,
        taskState,
        reason:
          `${directive}/${taskState} g=${groupId} r=${role} ` +
          `local=${localRatio.toFixed(2)} hp=${condition.toFixed(2)} ` +
          `focus=${focusTargetId ?? "none"}`,
      });
      if (issued.accepted && issued.command?.focusTargetId) {
        this.activeFocusCmds.push(issued.command);
      }
    }
  }

  private selectFocus(
    team: 0 | 1,
    groupId: number,
    assessment: TeamAssessment,
    origin: Vector2,
    directive: FleetDirective,
    now: number,
    assignedFocus: ReadonlyMap<string, number>,
    sharedFocus: boolean,
    strikeAntiScreenMode = false,
    priority?: TargetPriority,
    focusReach = groupFocusReach(contactsMaxWeaponRange(assessment.ownContacts), ARENA_RADIUS),
  ): string | undefined {
    const key = `${team}:${groupId}`;
    const previous = this.lastFocus.get(key);
    const scoreOrigin = sharedFocus ? assessment.ownCentroid : origin;
    const preferNonStrike = !strikeAntiScreenMode && priority === "capitals";
    let bestId: string | undefined;
    let bestScore = -Infinity;
    let bestNonStrikeId: string | undefined;
    let bestNonStrikeScore = -Infinity;
    for (const candidate of assessment.focusCandidates) {
      const distance = Math.hypot(candidate.pos[0] - origin[0], candidate.pos[1] - origin[1]);
      if (distance > focusReach) continue;
      if (strikeAntiScreenMode && !isStrikeOrScout(candidate)) continue;
      if (directive === "anti_screen" && !candidate.isScreen) continue;
      if (directive === "flank" && !strikeAntiScreenMode && !candidate.isCapital) continue;
      const score =
        scoredFocus(candidate, scoreOrigin) -
        focusOverloadPenalty(candidate, assignedFocus, sharedFocus);
      if (score > bestScore || (score === bestScore && (!bestId || candidate.id < bestId))) {
        bestScore = score;
        bestId = candidate.id;
      }
      if (preferNonStrike && !isStrikeOrScout(candidate)) {
        if (
          score > bestNonStrikeScore ||
          (score === bestNonStrikeScore && (!bestNonStrikeId || candidate.id < bestNonStrikeId))
        ) {
          bestNonStrikeScore = score;
          bestNonStrikeId = candidate.id;
        }
      }
    }
    const useNonStrikeOnly = preferNonStrike && bestNonStrikeId !== undefined;
    if (useNonStrikeOnly) {
      bestId = bestNonStrikeId;
      bestScore = bestNonStrikeScore;
    }
    if (
      previous &&
      now - previous.time < HYSTERESIS_AND_EPSILON.FOCUS_LOCK_S &&
      previous.id === bestId
    ) {
      return previous.id;
    }
    const previousCandidate = previous
      ? assessment.focusCandidates.find((c) => c.id === previous.id)
      : undefined;
    const previousValid =
      previousCandidate !== undefined &&
      Math.hypot(previousCandidate.pos[0] - origin[0], previousCandidate.pos[1] - origin[1]) <=
        focusReach &&
      (!strikeAntiScreenMode || isStrikeOrScout(previousCandidate)) &&
      (!useNonStrikeOnly || !isStrikeOrScout(previousCandidate)) &&
      (directive !== "anti_screen" || previousCandidate.isScreen) &&
      (directive !== "flank" || strikeAntiScreenMode || previousCandidate.isCapital);
    if (previous && previousValid && now - previous.time < HYSTERESIS_AND_EPSILON.FOCUS_LOCK_S) {
      return previous.id;
    }
    if (
      previousValid &&
      scoredFocus(previousCandidate, scoreOrigin) + HYSTERESIS_AND_EPSILON.FOCUS_HYSTERESIS >=
        bestScore
    ) {
      this.lastFocus.set(key, { id: previousCandidate.id, time: now });
      return previousCandidate.id;
    }
    if (!bestId) {
      this.lastFocus.delete(key);
      return undefined;
    }
    this.lastFocus.set(key, { id: bestId, time: now });
    return bestId;
  }
}

function centroidOf(contacts: readonly CommanderContact[]): Vector2 {
  let x = 0;
  let y = 0;
  for (const c of contacts) {
    x += c.pos[0];
    y += c.pos[1];
  }
  return [x / contacts.length, y / contacts.length];
}
