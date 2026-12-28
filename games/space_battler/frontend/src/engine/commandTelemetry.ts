import type { CommandSource } from "./teamCommandLayer";

export type CommandTelemetryKind = "issued" | "preempted" | "rejected" | "expired" | "revoked";

export interface CommandTelemetryEvent {
  sequence: number;
  time: number;
  team: number;
  groupId: number;
  kind: CommandTelemetryKind;
  commandId?: string;
  source?: CommandSource;
  previousSource?: CommandSource;
  reason: string;
}

export const COMMAND_TELEMETRY_LIMIT = 512;

/** Bounded, deterministic command decision log keyed by simulation time. */
export class CommandTelemetry {
  readonly limit: number;
  private readonly events: CommandTelemetryEvent[] = [];
  private nextSequence = 1;

  constructor(limit = COMMAND_TELEMETRY_LIMIT) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError("Command telemetry limit must be a positive integer");
    }
    this.limit = limit;
  }

  record(event: Omit<CommandTelemetryEvent, "sequence">): CommandTelemetryEvent {
    const entry: CommandTelemetryEvent = { sequence: this.nextSequence++, ...event };
    this.events.push(entry);
    if (this.events.length > this.limit) {
      this.events.splice(0, this.events.length - this.limit);
    }
    return entry;
  }

  snapshot(): CommandTelemetryEvent[] {
    return this.events.map((event) => ({ ...event }));
  }

  clear(): void {
    this.events.length = 0;
    this.nextSequence = 1;
  }
}
