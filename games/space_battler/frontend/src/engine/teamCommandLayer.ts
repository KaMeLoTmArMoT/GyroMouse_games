import type { EngagementStance, GroupOrder, TargetPriority, Vector2 } from "../types/combat";
import type { CommandTelemetry } from "./commandTelemetry";

export type CommandSource = "admiral" | "group" | "coordinator";

/**
 * Autonomous/manual tier precedence. Executor safety is higher than every tier and is
 * never represented by a command field.
 */
export const COMMAND_SOURCE_PRIORITY: Record<CommandSource, number> = {
  admiral: 300,
  group: 200,
  coordinator: 100,
};

export type FleetDirective =
  "assault" | "anti_screen" | "standoff" | "brawl" | "flank" | "reserve" | "withdraw";

export type GroupRole =
  "capital" | "strike" | "bomber" | "screen" | "support" | "recon" | "reserve";

export type GroupTaskState = "form" | "engage" | "withdraw" | "regroup";

export interface CommandOrderPatch {
  priority?: TargetPriority;
  stance?: EngagementStance;
}

export type CommandGoalKind =
  | "destroy_target"
  | "suppress"
  | "break_shields"
  | "hold_sector"
  | "retreat";

export interface CommandGoal {
  kind: CommandGoalKind;
  targetId?: string;
  targetCount?: number;
  sector?: Vector2;
}

export interface CommandBudget {
  maxShips?: number;
  maxFocusShots?: number;
  maxDurationS?: number;
}

export interface TeamCommandInput {
  team: number;
  groupId: number;
  source: CommandSource;
  ttlS: number;
  order?: CommandOrderPatch;
  focusTargetId?: string | null;
  waypoint?: Vector2 | null;
  retreatPoint?: Vector2 | null;
  role?: GroupRole;
  directive?: FleetDirective;
  taskState?: GroupTaskState;
  goal?: CommandGoal;
  budget?: CommandBudget;
  reason: string;
}

export interface TeamCommand {
  id: string;
  sequence: number;
  team: number;
  groupId: number;
  source: CommandSource;
  sourcePriority: number;
  issuedAt: number;
  expiresAt: number;
  order: CommandOrderPatch;
  focusTargetId: string | null;
  waypoint: Vector2 | null;
  retreatPoint: Vector2 | null;
  role?: GroupRole;
  directive?: FleetDirective;
  taskState?: GroupTaskState;
  goal?: CommandGoal;
  budget?: CommandBudget;
  reason: string;
}

export type CommandIssueRejection = "disabled" | "invalid" | "lower_priority";

export interface CommandIssueResult {
  accepted: boolean;
  command?: TeamCommand;
  rejectedReason?: CommandIssueRejection;
  preempted?: TeamCommand;
}

export interface CommandResolutionContext {
  orders: ReadonlyMap<number, GroupOrder>;
  timeElapsed: number;
  commandLayerEnabled?: boolean;
  commands?: TeamCommandLayer;
}

/** Effective executor order: legacy/command priority + stance plus optional command task hooks. */
export interface ResolvedGroupOrder extends GroupOrder {
  focusTargetId?: string | null;
  waypoint?: Vector2 | null;
  retreatPoint?: Vector2 | null;
  taskState?: GroupTaskState;
  directive?: FleetDirective;
}

const TARGET_PRIORITIES: readonly TargetPriority[] = [
  "capitals",
  "screen_and_defend",
  "strike_craft",
  "nearest",
];
const ENGAGEMENT_STANCES: readonly EngagementStance[] = ["max_range", "optimal_range", "brawl"];
const COMMAND_SOURCES: readonly CommandSource[] = ["admiral", "group", "coordinator"];
const FLEET_DIRECTIVES: readonly FleetDirective[] = [
  "assault",
  "anti_screen",
  "standoff",
  "brawl",
  "flank",
  "reserve",
  "withdraw",
];
const GROUP_ROLES: readonly GroupRole[] = [
  "capital",
  "strike",
  "bomber",
  "screen",
  "support",
  "recon",
  "reserve",
];
const GROUP_TASK_STATES: readonly GroupTaskState[] = ["form", "engage", "withdraw", "regroup"];
const COMMAND_GOAL_KINDS: readonly CommandGoalKind[] = [
  "destroy_target",
  "suppress",
  "break_shields",
  "hold_sector",
  "retreat",
];

function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

function isValidVector(value: unknown): value is Vector2 {
  if (!Array.isArray(value) || value.length !== 2) return false;
  return (
    typeof value[0] === "number" &&
    Number.isFinite(value[0]) &&
    typeof value[1] === "number" &&
    Number.isFinite(value[1])
  );
}

function copyVector(value: Vector2): Vector2 {
  return [value[0], value[1]];
}

interface ValidatedCommand {
  team: number;
  groupId: number;
  source: CommandSource;
  ttlS: number;
  order: CommandOrderPatch;
  focusTargetId: string | null;
  waypoint: Vector2 | null;
  retreatPoint: Vector2 | null;
  role?: GroupRole;
  directive?: FleetDirective;
  taskState?: GroupTaskState;
  goal?: CommandGoal;
  budget?: CommandBudget;
  reason: string;
}

function validateCommandInput(
  input: TeamCommandInput,
): { ok: true; value: ValidatedCommand } | { ok: false; reason: string } {
  if (typeof input !== "object" || input === null) {
    return { ok: false, reason: "command must be an object" };
  }
  if (!Number.isInteger(input.team) || input.team < 0) {
    return { ok: false, reason: "team must be a non-negative integer" };
  }
  if (!Number.isInteger(input.groupId) || input.groupId < 0) {
    return { ok: false, reason: "groupId must be a non-negative integer" };
  }
  if (!isOneOf(COMMAND_SOURCES, input.source)) {
    return { ok: false, reason: "unknown command source" };
  }
  if (typeof input.ttlS !== "number" || !Number.isFinite(input.ttlS) || input.ttlS <= 0) {
    return { ok: false, reason: "ttlS must be a finite positive number" };
  }
  if (typeof input.reason !== "string" || input.reason.trim().length === 0) {
    return { ok: false, reason: "reason must be a non-empty string" };
  }

  const order: CommandOrderPatch = {};
  if (input.order !== undefined) {
    if (typeof input.order !== "object" || input.order === null) {
      return { ok: false, reason: "order must be an object" };
    }
    if (input.order.priority !== undefined) {
      if (!isOneOf(TARGET_PRIORITIES, input.order.priority)) {
        return { ok: false, reason: "unknown order priority" };
      }
      order.priority = input.order.priority;
    }
    if (input.order.stance !== undefined) {
      if (!isOneOf(ENGAGEMENT_STANCES, input.order.stance)) {
        return { ok: false, reason: "unknown order stance" };
      }
      order.stance = input.order.stance;
    }
  }

  let focusTargetId: string | null = null;
  if (input.focusTargetId !== undefined && input.focusTargetId !== null) {
    if (typeof input.focusTargetId !== "string" || input.focusTargetId.length === 0) {
      return { ok: false, reason: "focusTargetId must be a non-empty string or null" };
    }
    focusTargetId = input.focusTargetId;
  }

  let waypoint: Vector2 | null = null;
  if (input.waypoint !== undefined && input.waypoint !== null) {
    if (!isValidVector(input.waypoint)) {
      return { ok: false, reason: "waypoint must be a finite 2D vector or null" };
    }
    waypoint = copyVector(input.waypoint);
  }

  let retreatPoint: Vector2 | null = null;
  if (input.retreatPoint !== undefined && input.retreatPoint !== null) {
    if (!isValidVector(input.retreatPoint)) {
      return { ok: false, reason: "retreatPoint must be a finite 2D vector or null" };
    }
    retreatPoint = copyVector(input.retreatPoint);
  }

  if (input.role !== undefined && !isOneOf(GROUP_ROLES, input.role)) {
    return { ok: false, reason: "unknown group role" };
  }
  if (input.directive !== undefined && !isOneOf(FLEET_DIRECTIVES, input.directive)) {
    return { ok: false, reason: "unknown fleet directive" };
  }
  if (input.taskState !== undefined && !isOneOf(GROUP_TASK_STATES, input.taskState)) {
    return { ok: false, reason: "unknown group task state" };
  }

  let goal: CommandGoal | undefined;
  if (input.goal !== undefined) {
    if (typeof input.goal !== "object" || input.goal === null || !isOneOf(COMMAND_GOAL_KINDS, input.goal.kind)) {
      return { ok: false, reason: "invalid goal" };
    }
    goal = { kind: input.goal.kind };
    if (input.goal.targetId !== undefined) {
      if (typeof input.goal.targetId !== "string" || input.goal.targetId.length === 0) {
        return { ok: false, reason: "goal.targetId must be a non-empty string" };
      }
      goal.targetId = input.goal.targetId;
    }
    if (input.goal.targetCount !== undefined) {
      if (!Number.isInteger(input.goal.targetCount) || input.goal.targetCount < 1) {
        return { ok: false, reason: "goal.targetCount must be a positive integer" };
      }
      goal.targetCount = input.goal.targetCount;
    }
    if (input.goal.sector !== undefined) {
      if (!isValidVector(input.goal.sector)) return { ok: false, reason: "goal.sector must be a finite 2D vector" };
      goal.sector = copyVector(input.goal.sector);
    }
  }

  let budget: CommandBudget | undefined;
  if (input.budget !== undefined) {
    if (typeof input.budget !== "object" || input.budget === null) {
      return { ok: false, reason: "budget must be an object" };
    }
    budget = {};
    if (input.budget.maxShips !== undefined) {
      if (!Number.isInteger(input.budget.maxShips) || input.budget.maxShips < 1) {
        return { ok: false, reason: "budget.maxShips must be a positive integer" };
      }
      budget.maxShips = input.budget.maxShips;
    }
    if (input.budget.maxFocusShots !== undefined) {
      if (!Number.isInteger(input.budget.maxFocusShots) || input.budget.maxFocusShots < 1) {
        return { ok: false, reason: "budget.maxFocusShots must be a positive integer" };
      }
      budget.maxFocusShots = input.budget.maxFocusShots;
    }
    if (input.budget.maxDurationS !== undefined) {
      if (typeof input.budget.maxDurationS !== "number" || !Number.isFinite(input.budget.maxDurationS) || input.budget.maxDurationS <= 0) {
        return { ok: false, reason: "budget.maxDurationS must be a finite positive number" };
      }
      budget.maxDurationS = input.budget.maxDurationS;
    }
  }

  return {
    ok: true,
    value: {
      team: input.team,
      groupId: input.groupId,
      source: input.source,
      ttlS: input.ttlS,
      order,
      focusTargetId,
      waypoint,
      retreatPoint,
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.directive !== undefined ? { directive: input.directive } : {}),
      ...(input.taskState !== undefined ? { taskState: input.taskState } : {}),
      ...(goal !== undefined ? { goal } : {}),
      ...(budget !== undefined ? { budget } : {}),
      reason: input.reason.trim(),
    },
  };
}

/** Team-scoped command store with source precedence, TTL, and deterministic decision telemetry. */
export class TeamCommandLayer {
  private readonly commands = new Map<number, Map<number, TeamCommand>>();
  private readonly telemetry?: CommandTelemetry;
  private nextSequence = 1;

  constructor(telemetry?: CommandTelemetry) {
    this.telemetry = telemetry;
  }

  issue(now: number, input: TeamCommandInput): CommandIssueResult {
    const eventTime = Number.isFinite(now) ? now : 0;
    if (!Number.isFinite(now)) {
      this.recordRejected(eventTime, input, "issue time must be finite");
      return { accepted: false, rejectedReason: "invalid" };
    }
    const validated = validateCommandInput(input);
    if (!validated.ok) {
      this.recordRejected(eventTime, input, validated.reason);
      return { accepted: false, rejectedReason: "invalid" };
    }
    const value = validated.value;
    const existing = this.getActive(value.team, value.groupId, now);
    const sourcePriority = COMMAND_SOURCE_PRIORITY[value.source];
    if (existing && existing.sourcePriority > sourcePriority) {
      const reason = `lower_priority:${value.source}(${sourcePriority})<${existing.source}(${existing.sourcePriority})`;
      this.telemetry?.record({
        time: now,
        team: value.team,
        groupId: value.groupId,
        kind: "rejected",
        source: value.source,
        reason,
      });
      return { accepted: false, rejectedReason: "lower_priority" };
    }

    const sequence = this.nextSequence++;
    const command: TeamCommand = {
      id: `cmd_${sequence}`,
      sequence,
      team: value.team,
      groupId: value.groupId,
      source: value.source,
      sourcePriority,
      issuedAt: now,
      expiresAt: now + value.ttlS,
      order: value.order,
      focusTargetId: value.focusTargetId,
      waypoint: value.waypoint,
      retreatPoint: value.retreatPoint,
      ...(value.role !== undefined ? { role: value.role } : {}),
      ...(value.directive !== undefined ? { directive: value.directive } : {}),
      ...(value.taskState !== undefined ? { taskState: value.taskState } : {}),
      ...(value.goal !== undefined ? { goal: value.goal } : {}),
      ...(value.budget !== undefined ? { budget: value.budget } : {}),
      reason: value.reason,
    };

    let groupMap = this.commands.get(value.team);
    if (!groupMap) {
      groupMap = new Map();
      this.commands.set(value.team, groupMap);
    }
    groupMap.set(value.groupId, command);

    if (existing) {
      this.telemetry?.record({
        time: now,
        team: value.team,
        groupId: value.groupId,
        kind: "preempted",
        commandId: command.id,
        source: value.source,
        previousSource: existing.source,
        reason: value.reason,
      });
      return { accepted: true, command, preempted: existing };
    }
    this.telemetry?.record({
      time: now,
      team: value.team,
      groupId: value.groupId,
      kind: "issued",
      commandId: command.id,
      source: value.source,
      reason: value.reason,
    });
    return { accepted: true, command };
  }

  getActive(team: number, groupId: number, now: number): TeamCommand | undefined {
    const groupMap = this.commands.get(team);
    if (!groupMap) return undefined;
    const active = groupMap.get(groupId);
    if (!active) return undefined;
    if (now < active.expiresAt) return active;
    groupMap.delete(groupId);
    if (groupMap.size === 0) this.commands.delete(team);
    this.telemetry?.record({
      time: now,
      team,
      groupId,
      kind: "expired",
      commandId: active.id,
      source: active.source,
      reason: `ttl_expired:${active.expiresAt}`,
    });
    return undefined;
  }

  prune(now: number): number {
    if (!Number.isFinite(now)) return 0;
    let expired = 0;
    const teams = [...this.commands.keys()].sort((a, b) => a - b);
    for (const team of teams) {
      const groupMap = this.commands.get(team);
      if (!groupMap) continue;
      const groupIds = [...groupMap.keys()].sort((a, b) => a - b);
      for (const groupId of groupIds) {
        if (!groupMap.has(groupId)) continue;
        if (this.getActive(team, groupId, now) === undefined) expired++;
      }
    }
    return expired;
  }

  revoke(team: number, groupId: number, now: number, source?: CommandSource): boolean {
    const active = this.getActive(team, groupId, now);
    if (!active) return false;
    if (source && active.source !== source) {
      this.telemetry?.record({
        time: now,
        team,
        groupId,
        kind: "rejected",
        source,
        reason: `revoke_source_mismatch:${active.source}`,
      });
      return false;
    }
    const groupMap = this.commands.get(team);
    groupMap?.delete(groupId);
    if (groupMap && groupMap.size === 0) this.commands.delete(team);
    this.telemetry?.record({
      time: now,
      team,
      groupId,
      kind: "revoked",
      commandId: active.id,
      source: active.source,
      reason: source ? `revoked_by_${source}` : "revoked",
    });
    return true;
  }

  listActive(now: number): TeamCommand[] {
    this.prune(now);
    const result: TeamCommand[] = [];
    const teams = [...this.commands.keys()].sort((a, b) => a - b);
    for (const team of teams) {
      const groupMap = this.commands.get(team);
      if (!groupMap) continue;
      const groupIds = [...groupMap.keys()].sort((a, b) => a - b);
      for (const groupId of groupIds) {
        const command = groupMap.get(groupId);
        if (command) result.push(command);
      }
    }
    return result;
  }

  private recordRejected(now: number, input: TeamCommandInput, reason: string): void {
    const team = typeof input?.team === "number" && Number.isFinite(input.team) ? input.team : -1;
    const groupId =
      typeof input?.groupId === "number" && Number.isFinite(input.groupId) ? input.groupId : -1;
    const source = isOneOf(COMMAND_SOURCES, input?.source) ? input.source : undefined;
    this.telemetry?.record({
      time: now,
      team,
      groupId,
      kind: "rejected",
      ...(source !== undefined ? { source } : {}),
      reason,
    });
  }
}

/**
 * Resolves the effective order for a group. With the command layer disabled this is
 * byte-identical to the legacy `orders.get(groupId) ?? defaults` lookup.
 */
export function resolveGroupOrder(
  context: CommandResolutionContext,
  team: number,
  groupId: number,
  defaultPriority: TargetPriority = "nearest",
  defaultStance: EngagementStance = "optimal_range",
): ResolvedGroupOrder {
  const legacy = context.orders.get(groupId) ?? {
    groupId,
    priority: defaultPriority,
    stance: defaultStance,
  };
  if (!context.commandLayerEnabled || !context.commands) return legacy;
  const active = context.commands.getActive(team, groupId, context.timeElapsed);
  if (!active) return legacy;
  const priority = active.order.priority;
  const stance = active.order.stance;
  const hooks: ResolvedGroupOrder = {
    groupId,
    priority: priority ?? legacy.priority,
    stance: stance ?? legacy.stance,
  };
  if (active.focusTargetId !== null) hooks.focusTargetId = active.focusTargetId;
  if (active.waypoint !== null) hooks.waypoint = active.waypoint;
  if (active.retreatPoint !== null) hooks.retreatPoint = active.retreatPoint;
  if (active.taskState !== undefined) hooks.taskState = active.taskState;
  if (active.directive !== undefined) hooks.directive = active.directive;
  return hooks;
}
