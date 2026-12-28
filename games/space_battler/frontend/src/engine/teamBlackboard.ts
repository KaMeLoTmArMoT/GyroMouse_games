import type { Vector2 } from "../types/combat";
import type { FleetDirective, GroupRole, GroupTaskState } from "./teamCommandLayer";

export interface GroupTask {
  directive?: FleetDirective;
  role?: GroupRole;
  taskState?: GroupTaskState;
  anchorId?: string | null;
  focusTargetId?: string | null;
  waypoint?: Vector2 | null;
  retreatPoint?: Vector2 | null;
}

interface BlackboardEntry {
  value: unknown;
  updatedAt: number;
  expiresAt: number | null;
}

const GROUP_TASK_PREFIX = "group_task:";

function assertTeam(team: number): void {
  if (!Number.isInteger(team) || team < 0) {
    throw new RangeError("Blackboard team must be a non-negative integer");
  }
}

function assertKey(key: string): void {
  if (typeof key !== "string" || key.length === 0) {
    throw new RangeError("Blackboard key must be a non-empty string");
  }
}

function assertTime(now: number): void {
  if (!Number.isFinite(now)) {
    throw new RangeError("Blackboard time must be finite");
  }
}

function assertTtl(ttlS: number | undefined): void {
  if (ttlS !== undefined && (!Number.isFinite(ttlS) || ttlS <= 0)) {
    throw new RangeError("Blackboard ttlS must be a finite positive number");
  }
}

function cloneVector(value: Vector2 | null | undefined): Vector2 | null {
  if (value === null || value === undefined) return null;
  return [value[0], value[1]];
}

function cloneGroupTask(task: GroupTask): GroupTask {
  const copy: GroupTask = { ...task };
  if (task.waypoint !== undefined) copy.waypoint = cloneVector(task.waypoint);
  if (task.retreatPoint !== undefined) copy.retreatPoint = cloneVector(task.retreatPoint);
  return copy;
}

/** Deterministic, team-scoped shared workspace for Group Commander scratch state. */
export class TeamBlackboard {
  private readonly teams = new Map<number, Map<string, BlackboardEntry>>();

  set<T>(team: number, key: string, value: T, now: number, ttlS?: number): void {
    assertTeam(team);
    assertKey(key);
    assertTime(now);
    assertTtl(ttlS);
    let entries = this.teams.get(team);
    if (!entries) {
      entries = new Map();
      this.teams.set(team, entries);
    }
    entries.set(key, {
      value,
      updatedAt: now,
      expiresAt: ttlS === undefined ? null : now + ttlS,
    });
  }

  get<T>(team: number, key: string, now: number): T | undefined {
    assertTeam(team);
    assertKey(key);
    assertTime(now);
    const entries = this.teams.get(team);
    const entry = entries?.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== null && now >= entry.expiresAt) {
      entries?.delete(key);
      if (entries?.size === 0) this.teams.delete(team);
      return undefined;
    }
    return entry.value as T;
  }

  has(team: number, key: string, now: number): boolean {
    return this.get<unknown>(team, key, now) !== undefined;
  }

  delete(team: number, key: string): boolean {
    const entries = this.teams.get(team);
    if (!entries?.delete(key)) return false;
    if (entries.size === 0) this.teams.delete(team);
    return true;
  }

  prune(now: number): number {
    assertTime(now);
    let removed = 0;
    const teams = [...this.teams.keys()].sort((a, b) => a - b);
    for (const team of teams) {
      const entries = this.teams.get(team);
      if (!entries) continue;
      const keys = [...entries.keys()].sort();
      for (const key of keys) {
        const entry = entries.get(key);
        if (!entry || entry.expiresAt === null || now < entry.expiresAt) continue;
        entries.delete(key);
        removed++;
      }
      if (entries.size === 0) this.teams.delete(team);
    }
    return removed;
  }

  clearTeam(team: number): void {
    this.teams.delete(team);
  }

  clear(): void {
    this.teams.clear();
  }

  setGroupTask(team: number, groupId: number, task: GroupTask, now: number, ttlS?: number): void {
    if (!Number.isInteger(groupId) || groupId < 0) {
      throw new RangeError("Blackboard groupId must be a non-negative integer");
    }
    this.set(team, `${GROUP_TASK_PREFIX}${groupId}`, cloneGroupTask(task), now, ttlS);
  }

  getGroupTask(team: number, groupId: number, now: number): GroupTask | undefined {
    if (!Number.isInteger(groupId) || groupId < 0) {
      throw new RangeError("Blackboard groupId must be a non-negative integer");
    }
    return this.get<GroupTask>(team, `${GROUP_TASK_PREFIX}${groupId}`, now);
  }
}
