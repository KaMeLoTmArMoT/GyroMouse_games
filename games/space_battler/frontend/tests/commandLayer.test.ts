import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  auditSymmetricFleet,
  buildCommanderFixture,
  COMMANDER_FIXTURES,
  swapFixtureTeams,
} from "../bench/commanderFixtures";
import { CommandTelemetry } from "../src/engine/commandTelemetry";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { ClientCombatSimulation } from "../src/engine/simulation";
import { TeamBlackboard } from "../src/engine/teamBlackboard";
import {
  COMMAND_SOURCE_PRIORITY,
  resolveGroupOrder,
  type TeamCommandInput,
  TeamCommandLayer,
} from "../src/engine/teamCommandLayer";

const FIXED_STEP = 1 / 60;

function baseCommand(overrides: Partial<TeamCommandInput> = {}): TeamCommandInput {
  return {
    team: 0,
    groupId: 1,
    source: "coordinator",
    ttlS: 5,
    reason: "test",
    ...overrides,
  };
}

function advance(sim: ClientCombatSimulation, seconds: number): void {
  const ticks = Math.round(seconds / FIXED_STEP);
  for (let i = 0; i < ticks; i++) sim.update(FIXED_STEP);
}

function combatHash(sim: ClientCombatSimulation): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        ships: sim.ships,
        projectiles: sim.projectiles,
        beams: sim.activeBeams,
        obstacles: sim.mapObstacles,
        stats: sim.stats,
        time: sim.timeElapsed,
        winner: sim.winner,
        winnerDeclaredTime: sim.winnerDeclaredTime,
        orders: [...sim.orders],
      }),
    )
    .digest("hex");
}

function buildSmallBattle(commandLayerEnabled?: boolean): ClientCombatSimulation {
  const sim = new ClientCombatSimulation("empty_void", { commandLayerEnabled });
  const slots = [
    { id: "0", hullClass: "cruiser" as const, groupId: 1 },
    { id: "1", hullClass: "frigate" as const, groupId: 1 },
    { id: "2", hullClass: "corvette" as const, groupId: 2 },
  ];
  for (const ship of buildFleetFromSlots(slots, 0, -900, 0)) sim.addShip(ship);
  for (const ship of buildFleetFromSlots(slots, 1, 900, Math.PI)) sim.addShip(ship);
  return sim;
}

describe("TeamCommandLayer", () => {
  it("accepts and resolves a team-scoped order over legacy orders", () => {
    const layer = new TeamCommandLayer();
    const result = layer.issue(
      1.5,
      baseCommand({ order: { priority: "strike_craft", stance: "brawl" } }),
    );
    expect(result.accepted).toBe(true);
    expect(result.command?.id).toBe("cmd_1");
    expect(result.command?.issuedAt).toBe(1.5);
    expect(result.command?.expiresAt).toBe(6.5);

    const orders = new Map([
      [1, { groupId: 1, priority: "nearest" as const, stance: "optimal_range" as const }],
    ]);
    const context = { orders, timeElapsed: 2, commandLayerEnabled: true, commands: layer };

    expect(resolveGroupOrder(context, 0, 1)).toEqual({
      groupId: 1,
      priority: "strike_craft",
      stance: "brawl",
    });
    // Same group id on the other team falls back to legacy orders.
    expect(resolveGroupOrder(context, 1, 1)).toEqual(orders.get(1));
    // Unknown group uses defaults.
    expect(resolveGroupOrder(context, 0, 2)).toEqual({
      groupId: 2,
      priority: "nearest",
      stance: "optimal_range",
    });
    // Disabled layer ignores commands.
    expect(resolveGroupOrder({ ...context, commandLayerEnabled: false }, 0, 1)).toEqual(
      orders.get(1),
    );
  });

  it("expires commands at TTL and falls back to legacy orders", () => {
    const telemetry = new CommandTelemetry();
    const layer = new TeamCommandLayer(telemetry);
    layer.issue(2, baseCommand({ ttlS: 3, order: { priority: "capitals" } }));
    expect(layer.getActive(0, 1, 4.5)?.id).toBe("cmd_1");
    expect(layer.getActive(0, 1, 5)).toBeUndefined();
    expect(layer.getActive(0, 1, 5)).toBeUndefined();
    expect(telemetry.snapshot().map((event) => event.kind)).toEqual(["issued", "expired"]);
  });

  it("preempts by source priority and rejects lower-priority commands", () => {
    const telemetry = new CommandTelemetry();
    const layer = new TeamCommandLayer(telemetry);
    const coordinator = layer.issue(0, baseCommand({ source: "coordinator" }));
    expect(coordinator.accepted).toBe(true);

    const group = layer.issue(1, baseCommand({ source: "group" }));
    expect(group.accepted).toBe(true);
    expect(group.preempted?.source).toBe("coordinator");

    const rejected = layer.issue(2, baseCommand({ source: "coordinator" }));
    expect(rejected.accepted).toBe(false);
    expect(rejected.rejectedReason).toBe("lower_priority");
    expect(layer.getActive(0, 1, 2)?.source).toBe("group");

    const admiral = layer.issue(3, baseCommand({ source: "admiral" }));
    expect(admiral.accepted).toBe(true);
    expect(admiral.preempted?.source).toBe("group");
    expect(COMMAND_SOURCE_PRIORITY.admiral).toBeGreaterThan(COMMAND_SOURCE_PRIORITY.group);
    expect(COMMAND_SOURCE_PRIORITY.group).toBeGreaterThan(COMMAND_SOURCE_PRIORITY.coordinator);

    // Same source replaces its own command without rejection.
    const replacement = layer.issue(4, baseCommand({ source: "admiral", reason: "retarget" }));
    expect(replacement.accepted).toBe(true);
    expect(replacement.command?.id).toBe("cmd_4");
    expect(replacement.preempted?.id).toBe("cmd_3");

    expect(telemetry.snapshot().map((event) => event.kind)).toEqual([
      "issued",
      "preempted",
      "rejected",
      "preempted",
      "preempted",
    ]);
  });

  it("does not let a rejected lower-priority command replace an active one", () => {
    const layer = new TeamCommandLayer();
    layer.issue(0, baseCommand({ source: "admiral", order: { stance: "brawl" } }));
    const result = layer.issue(1, baseCommand({ source: "group", order: { stance: "max_range" } }));
    expect(result.accepted).toBe(false);
    expect(layer.getActive(0, 1, 1)?.order.stance).toBe("brawl");
  });

  it("revokes commands only when source matches", () => {
    const telemetry = new CommandTelemetry();
    const layer = new TeamCommandLayer(telemetry);
    layer.issue(0, baseCommand({ source: "group" }));
    expect(layer.revoke(0, 1, 1, "coordinator")).toBe(false);
    expect(layer.getActive(0, 1, 1)?.source).toBe("group");
    expect(layer.revoke(0, 1, 2, "group")).toBe(true);
    expect(layer.getActive(0, 1, 2)).toBeUndefined();
    expect(layer.revoke(0, 1, 2)).toBe(false);
    expect(telemetry.snapshot().map((event) => event.kind)).toEqual([
      "issued",
      "rejected",
      "revoked",
    ]);
  });

  it("rejects invalid commands and records telemetry", () => {
    const telemetry = new CommandTelemetry();
    const layer = new TeamCommandLayer(telemetry);
    const invalidInputs: unknown[] = [
      baseCommand({ team: -1 }),
      baseCommand({ groupId: 1.5 }),
      baseCommand({ source: "unknown" as never }),
      baseCommand({ ttlS: 0 }),
      baseCommand({ ttlS: Number.NaN }),
      baseCommand({ reason: "  " }),
      baseCommand({ order: { priority: "bogus" as never } }),
      baseCommand({ order: { stance: "bogus" as never } }),
      baseCommand({ waypoint: [Number.POSITIVE_INFINITY, 0] }),
      baseCommand({ retreatPoint: [0] as never }),
      baseCommand({ focusTargetId: "" }),
      baseCommand({ role: "bogus" as never }),
      baseCommand({ directive: "bogus" as never }),
      baseCommand({ taskState: "bogus" as never }),
    ];
    for (const input of invalidInputs) {
      const result = layer.issue(0, input as TeamCommandInput);
      expect(result.accepted).toBe(false);
      expect(result.rejectedReason).toBe("invalid");
    }
    const events = telemetry.snapshot();
    expect(events).toHaveLength(invalidInputs.length);
    expect(events.every((event) => event.kind === "rejected" && event.reason.length > 0)).toBe(
      true,
    );
  });

  it("copies vectors on issue and returns deterministic IDs across runs", () => {
    const waypoint: [number, number] = [10, 20];
    const run = () => {
      const layer = new TeamCommandLayer();
      const result = layer.issue(0, baseCommand({ waypoint, retreatPoint: [1, 2] }));
      waypoint[0] = 999;
      return result.command;
    };
    const first = run();
    const second = run();
    expect(first?.id).toBe(second?.id);
    expect(first?.waypoint).toEqual([10, 20]);
  });

  it("prunes expired commands in sorted order", () => {
    const telemetry = new CommandTelemetry();
    const layer = new TeamCommandLayer(telemetry);
    layer.issue(0, baseCommand({ team: 1, groupId: 2, ttlS: 1 }));
    layer.issue(0, baseCommand({ team: 0, groupId: 3, ttlS: 1 }));
    layer.issue(0, baseCommand({ team: 0, groupId: 1, ttlS: 10 }));
    expect(layer.prune(2)).toBe(2);
    expect(layer.listActive(2).map((command) => `${command.team}:${command.groupId}`)).toEqual([
      "0:1",
    ]);
    const expired = telemetry.snapshot().filter((event) => event.kind === "expired");
    expect(expired.map((event) => `${event.team}:${event.groupId}`)).toEqual(["0:3", "1:2"]);
    expect(expired.map((event) => event.reason)).toEqual(["ttl_expired:1", "ttl_expired:1"]);
  });
});

describe("CommandTelemetry", () => {
  it("bounds the ring and returns defensive copies", () => {
    const telemetry = new CommandTelemetry(2);
    telemetry.record({ time: 0, team: 0, groupId: 1, kind: "issued", reason: "a" });
    telemetry.record({ time: 1, team: 0, groupId: 1, kind: "revoked", reason: "b" });
    telemetry.record({ time: 2, team: 0, groupId: 1, kind: "issued", reason: "c" });
    const snapshot = telemetry.snapshot();
    expect(snapshot.map((event) => event.sequence)).toEqual([2, 3]);
    snapshot[0].reason = "mutated";
    expect(telemetry.snapshot()[0].reason).toBe("b");
    telemetry.clear();
    expect(telemetry.snapshot()).toEqual([]);
    expect(
      telemetry.record({ time: 0, team: 0, groupId: 1, kind: "issued", reason: "reset" }).sequence,
    ).toBe(1);
  });
});

describe("TeamBlackboard", () => {
  it("isolates teams, honors TTL, and copies group task vectors", () => {
    const board = new TeamBlackboard();
    board.set(0, "threat", { ids: ["a"] }, 1, 5);
    board.set(1, "threat", { ids: ["b"] }, 1);
    expect(board.get<{ ids: string[] }>(0, "threat", 2)?.ids).toEqual(["a"]);
    expect(board.get<{ ids: string[] }>(1, "threat", 2)?.ids).toEqual(["b"]);
    expect(board.has(0, "threat", 6)).toBe(false);
    expect(board.get(0, "threat", 6)).toBeUndefined();
    expect(board.has(1, "threat", 6)).toBe(true);

    const waypoint: [number, number] = [100, 200];
    board.setGroupTask(0, 3, { directive: "flank", waypoint, taskState: "form" }, 10, 4);
    waypoint[0] = -1;
    const task = board.getGroupTask(0, 3, 11);
    expect(task).toEqual({ directive: "flank", waypoint: [100, 200], taskState: "form" });
    expect(board.getGroupTask(0, 3, 14)).toBeUndefined();
    expect(board.getGroupTask(1, 3, 11)).toBeUndefined();
  });

  it("prunes expired entries and validates inputs", () => {
    const board = new TeamBlackboard();
    board.set(1, "b", 1, 0, 2);
    board.set(0, "a", 1, 0, 1);
    board.set(0, "keep", 1, 0);
    expect(board.prune(2)).toBe(2);
    expect(board.get(0, "a", 2)).toBeUndefined();
    expect(board.get(0, "keep", 2)).toBe(1);
    expect(() => board.set(-1, "a", 1, 0)).toThrow(RangeError);
    expect(() => board.set(0, "", 1, 0)).toThrow(RangeError);
    expect(() => board.set(0, "a", 1, Number.NaN)).toThrow(RangeError);
    expect(() => board.set(0, "a", 1, 0, 0)).toThrow(RangeError);
    board.clearTeam(0);
    expect(board.has(0, "keep", 2)).toBe(false);
    board.clear();
    expect(board.has(1, "b", 2)).toBe(false);
  });
});

describe("simulation command layer integration", () => {
  it("rejects commands when the feature flag is off", () => {
    const sim = new ClientCombatSimulation();
    expect(sim.commandLayerEnabled).toBe(false);
    const result = sim.issueTeamCommand(baseCommand({ order: { priority: "capitals" } }));
    expect(result.accepted).toBe(false);
    expect(result.rejectedReason).toBe("disabled");
    expect(sim.getActiveTeamCommand(0, 1)).toBeUndefined();
    expect(sim.revokeTeamCommand(0, 1)).toBe(false);
    expect(sim.commandTelemetry.snapshot().map((event) => event.kind)).toEqual(["rejected"]);
  });

  it("keeps disabled simulation behavior identical to control even with layer writes", () => {
    const control = buildSmallBattle();
    const disabled = buildSmallBattle(false);
    // Rejected API calls plus a direct layer write must not affect disabled execution.
    disabled.issueTeamCommand(baseCommand({ order: { priority: "strike_craft" } }));
    disabled.commands.issue(
      0,
      baseCommand({ order: { priority: "strike_craft", stance: "brawl" } }),
    );
    disabled.blackboard.setGroupTask(0, 1, { directive: "flank" }, 0, 10);

    advance(control, 2);
    advance(disabled, 2);
    expect(combatHash(disabled)).toBe(combatHash(control));
    expect(disabled.timeElapsed).toBe(control.timeElapsed);
  });

  it("applies resolved priority/stance only when the feature flag is on", () => {
    const control = buildSmallBattle();
    const enabled = buildSmallBattle(true);
    const result = enabled.issueTeamCommand(
      baseCommand({
        order: { priority: "strike_craft", stance: "brawl" },
        ttlS: 2,
        reason: "fleet directive",
      }),
    );
    expect(result.accepted).toBe(true);
    enabled.setGroupOrder({ groupId: 1, priority: "nearest", stance: "optimal_range" });

    expect(enabled.resolveGroupOrder(0, 1)).toEqual({
      groupId: 1,
      priority: "strike_craft",
      stance: "brawl",
    });
    expect(enabled.resolveGroupOrder(1, 1)).toEqual({
      groupId: 1,
      priority: "nearest",
      stance: "optimal_range",
    });

    advance(enabled, 1);
    advance(control, 1);
    expect(enabled.getActiveTeamCommand(0, 1)?.id).toBe("cmd_1");
    expect(combatHash(enabled)).not.toBe(combatHash(control));

    // TTL expiry restores legacy fallback.
    advance(enabled, 1.5);
    expect(enabled.getActiveTeamCommand(0, 1)).toBeUndefined();
    expect(enabled.resolveGroupOrder(0, 1)).toEqual({
      groupId: 1,
      priority: "nearest",
      stance: "optimal_range",
    });
  });

  it("is deterministic across repeated enabled runs", () => {
    const run = () => {
      const sim = buildSmallBattle(true);
      sim.issueTeamCommand(
        baseCommand({
          team: 1,
          order: { priority: "capitals", stance: "max_range" },
          ttlS: 4,
        }),
      );
      advance(sim, 1.5);
      return {
        hash: combatHash(sim),
        telemetry: sim.commandTelemetry.snapshot(),
      };
    };
    const first = run();
    const second = run();
    expect(second.hash).toBe(first.hash);
    expect(second.telemetry).toEqual(first.telemetry);
    expect(first.telemetry.map((event) => event.sequence)).toEqual(
      first.telemetry.map((_, index) => index + 1),
    );
  });

  it("prunes expired commands during simulation lifecycle when enabled", () => {
    const sim = buildSmallBattle(true);
    sim.issueTeamCommand(baseCommand({ ttlS: 0.5 }));
    advance(sim, 0.75);
    const expiries = sim.commandTelemetry.snapshot().filter((event) => event.kind === "expired");
    expect(expiries.length).toBe(1);
    expect(expiries[0].commandId).toBe("cmd_1");
  });
});

describe("commander benchmark fixtures", () => {
  it("provides unique IDs and symmetric composition for mirrored fixtures", () => {
    for (const fixture of COMMANDER_FIXTURES) {
      const ships = buildCommanderFixture(fixture.id, 42);
      expect(ships.length).toBeGreaterThan(0);
      expect(new Set(ships.map((ship) => ship.id)).size).toBe(ships.length);
      if (fixture.symmetric) {
        const audit = auditSymmetricFleet(ships);
        expect(audit.ok, `${fixture.id}: ${audit.detail}`).toBe(true);
        // 180-degree mirror about arena center pairs every ship with an opposite-team mirror.
        for (const ship of ships) {
          const mirror = ships.find(
            (candidate) =>
              candidate.team !== ship.team &&
              candidate.pos[0] === -ship.pos[0] &&
              candidate.pos[1] === -ship.pos[1],
          );
          expect(mirror, `missing mirror for ${ship.id}`).toBeDefined();
        }
      } else {
        const teams = new Set(ships.map((ship) => ship.team));
        expect(teams).toEqual(new Set([0, 1]));
      }
    }
  });

  it("side-swap toggles team labels and swaps mirror IDs without moving ships", () => {
    const ships = buildCommanderFixture("capital_5v5", 7);
    const before = ships.map((ship) => ({ id: ship.id, pos: [...ship.pos] as [number, number], team: ship.team }));
    swapFixtureTeams(ships);
    expect(ships).toHaveLength(before.length);
    for (const original of before) {
      const atPos = ships.find((ship) => ship.pos[0] === original.pos[0] && ship.pos[1] === original.pos[1]);
      expect(atPos).toBeDefined();
      expect(atPos!.team).toBe(original.team === 0 ? 1 : 0);
    }
    // Mirrored pair IDs are swapped so tie-break order follows the side swap.
    const idsBefore = new Set(before.map((s) => s.id));
    const idsAfter = new Set(ships.map((s) => s.id));
    expect(idsAfter).toEqual(idsBefore);
  });
});

describe("command layer determinism guard", () => {
  it("does not use random or wall-clock APIs in new production modules", () => {
    const files = [
      "../src/engine/commandTelemetry.ts",
      "../src/engine/teamCommandLayer.ts",
      "../src/engine/teamBlackboard.ts",
    ];
    for (const file of files) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(source, file).not.toMatch(/Math\.random|Date\.now|performance\.now|new Date/);
    }
  });
});
