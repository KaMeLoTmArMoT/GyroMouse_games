import { describe, expect, it } from "vitest";
import { assessTeams } from "../src/engine/commanderAssessment";
import { CommanderPlanner } from "../src/engine/commanderPlanner";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { findNavigationTarget } from "../src/engine/shipNavigationSystem";
import { ClientCombatSimulation } from "../src/engine/simulation";
import { INTEL_GHOST, INTEL_SPOTTED, TeamIntel } from "../src/engine/teamIntel";
import { buildCommanderFixture } from "../bench/commanderFixtures";

const FIXED_STEP = 1 / 60;

function advance(sim: ClientCombatSimulation, seconds: number): void {
  const ticks = Math.round(seconds / FIXED_STEP);
  for (let i = 0; i < ticks; i++) sim.update(FIXED_STEP);
}

function buildSmallBattle(options?: {
  commandLayerEnabled?: boolean;
  commanderEnabled?: boolean;
  commanderWave?: 1 | 2;
}): ClientCombatSimulation {
  const sim = new ClientCombatSimulation("empty_void", options);
  const slots = [
    { id: "0", hullClass: "cruiser" as const, groupId: 1 },
    { id: "1", hullClass: "frigate" as const, groupId: 1 },
    { id: "2", hullClass: "corvette" as const, groupId: 2 },
  ];
  for (const ship of buildFleetFromSlots(slots, 0, -900, 0)) sim.addShip(ship);
  for (const ship of buildFleetFromSlots(slots, 1, 900, Math.PI)) sim.addShip(ship);
  return sim;
}

describe("commander assessment", () => {
  it("builds deterministic own/enemy assessments without fog of war", () => {
    const ships = buildCommanderFixture("capital_5v5", 42);
    const [team0, team1] = assessTeams(ships, false);
    expect(team0.ownContacts).toHaveLength(5);
    expect(team0.enemyContacts).toHaveLength(5);
    expect(team0.ownPower).toBeCloseTo(team1.ownPower, 3);
    expect(team0.forceRatio).toBeCloseTo(1, 3);
    expect(team0.frontAxis[0]).toBeGreaterThan(0);
    expect(team1.frontAxis[0]).toBeLessThan(0);
    expect(team0.focusCandidates[0]?.id).toBeTruthy();
  });

  it("uses only TeamIntel contacts and never hidden enemy state under fog", () => {
    const sim = new ClientCombatSimulation("empty_void", { intelEnabled: true });
    for (const ship of buildCommanderFixture("capital_5v5", 42)) sim.addShip(ship);
    const intel = sim.teamIntel;
    const [hidden] = assessTeams(sim.ships, true, intel);
    expect(hidden.enemyContacts).toHaveLength(0);
    expect(hidden.enemyPower).toBe(0);

    const enemy = sim.ships.find((ship) => ship.team === 1);
    expect(enemy).toBeDefined();
    if (!enemy) return;
    const enemySlot = enemy.shipSlot;
    expect(enemySlot).toBeDefined();
    if (enemySlot === undefined) return;
    enemy.pos = [4900, -1234];
    enemy.hullCurrent = 1;
    enemy.shieldCurrent = 0;
    const [stillHidden] = assessTeams(sim.ships, true, intel);
    expect(stillHidden).toEqual(hidden);

    intel.teams[0].status[enemySlot] = INTEL_GHOST;
    intel.teams[0].lastX[enemySlot] = 777;
    intel.teams[0].lastY[enemySlot] = -888;
    const [ghostView] = assessTeams(sim.ships, true, intel);
    expect(ghostView.enemyContacts).toHaveLength(1);
    expect(ghostView.enemyContacts[0].pos).toEqual([777, -888]);
    expect(ghostView.enemyContacts[0].condition).toBe(1);
    expect(ghostView.enemyContacts[0].spotted).toBe(false);

    intel.teams[0].status[enemySlot] = INTEL_SPOTTED;
    const [spottedView] = assessTeams(sim.ships, true, intel);
    expect(spottedView.enemyContacts[0].pos).toEqual(enemy.pos);
    expect(spottedView.enemyContacts[0].condition).toBe(1);
    expect(spottedView.enemyContacts[0].spotted).toBe(true);

    const [noIntelView] = assessTeams(sim.ships, false, new TeamIntel());
    expect(noIntelView.enemyContacts).toHaveLength(5);
  });
});

describe("CommanderPlanner", () => {
  it("issues coordinator and group commands when commander is enabled", () => {
    const sim = buildSmallBattle({ commanderEnabled: true, commanderWave: 2 });
    advance(sim, 1.2);
    const commands = sim.commands.listActive(sim.timeElapsed);
    expect(commands.length).toBeGreaterThan(0);
    // Group commands preempt coordinator commands for the same groups, but both are issued.
    expect(commands.some((command) => command.source === "group")).toBe(true);
    expect(sim.commander?.decisions.length ?? 0).toBeGreaterThan(0);
    const telemetry = sim.commandTelemetry.snapshot();
    expect(telemetry.some((event) => event.kind === "issued" && event.source === "coordinator")).toBe(true);
    expect(
      telemetry.some(
        (event) =>
          (event.kind === "issued" || event.kind === "preempted") && event.source === "group",
      ),
    ).toBe(true);
    expect(sim.blackboard.get(0, "directive:0", sim.timeElapsed)).toBeTruthy();
  });

  it("does not override manual admiral orders", () => {
    const sim = buildSmallBattle({ commanderEnabled: true, commanderWave: 2 });
    const manual = sim.issueTeamCommand({
      team: 0,
      groupId: 1,
      source: "admiral",
      ttlS: 30,
      order: { priority: "strike_craft", stance: "brawl" },
      reason: "manual",
    });
    expect(manual.accepted).toBe(true);
    advance(sim, 4);
    const active = sim.getActiveTeamCommand(0, 1);
    expect(active?.source).toBe("admiral");
    expect(active?.order.priority).toBe("strike_craft");
    expect(active?.order.stance).toBe("brawl");
  });

  it("is deterministic across repeated runs", () => {
    const run = () => {
      const sim = buildSmallBattle({ commanderEnabled: true, commanderWave: 2 });
      advance(sim, 4);
      return {
        decisions: sim.commander?.decisions ?? [],
        commands: sim.commands.listActive(sim.timeElapsed).map((command) => ({
          team: command.team,
          groupId: command.groupId,
          source: command.source,
          priority: command.order.priority,
          stance: command.order.stance,
          focusTargetId: command.focusTargetId,
          taskState: command.taskState,
          directive: command.directive,
        })),
      };
    };
    expect(run()).toEqual(run());
  });

  it("does not issue commands when commander is disabled", () => {
    const sim = buildSmallBattle({ commandLayerEnabled: false, commanderEnabled: false });
    advance(sim, 4);
    expect(sim.commander).toBeUndefined();
    expect(sim.commandTelemetry.snapshot()).toEqual([]);
    expect(sim.commands.listActive(sim.timeElapsed)).toEqual([]);
  });

  it("issues retreat geometry for an outnumbered fleet even in wave 1", () => {
    const sim = new ClientCombatSimulation("empty_void", {
      commanderEnabled: true,
      commanderWave: 1,
    });
    const own = buildFleetFromSlots(
      [{ id: "0", hullClass: "cruiser" as const, groupId: 1 }],
      0,
      -1500,
      0,
    );
    const enemySlots = Array.from({ length: 5 }, (_, index) => ({
      id: String(index + 1),
      hullClass: "cruiser" as const,
      groupId: 1,
    }));
    const enemies = buildFleetFromSlots(enemySlots, 1, 1500, Math.PI);
    for (const ship of own) sim.addShip(ship);
    for (const ship of enemies) sim.addShip(ship);
    advance(sim, 1.2);
    const command = sim.getActiveTeamCommand(0, 1);
    expect(command?.directive).toBe("withdraw");
    expect(command?.taskState).toBe("withdraw");
    expect(command?.retreatPoint).not.toBeNull();
    expect(command?.waypoint).toEqual(command?.retreatPoint);
    expect(command?.goal?.kind).toBe("retreat");
  });

  it("shares one focus target across a small two-group fleet", () => {
    const sim = new ClientCombatSimulation("empty_void", {
      commanderEnabled: true,
      commanderWave: 1,
    });
    const slots = [
      { id: "0", hullClass: "cruiser" as const, groupId: 1 },
      { id: "1", hullClass: "cruiser" as const, groupId: 1 },
      { id: "2", hullClass: "cruiser" as const, groupId: 2 },
      { id: "3", hullClass: "cruiser" as const, groupId: 2 },
    ];
    for (const ship of buildFleetFromSlots(slots, 0, -1500, 0)) sim.addShip(ship);
    for (const ship of buildFleetFromSlots(slots, 1, 1500, Math.PI)) sim.addShip(ship);
    advance(sim, 1.2);
    const focus1 = sim.getActiveTeamCommand(0, 1)?.focusTargetId;
    const focus2 = sim.getActiveTeamCommand(0, 2)?.focusTargetId;
    expect(focus1).toBeTruthy();
    expect(focus2).toBe(focus1);
  });

  it("uses a focus target when the resolved command provides one", () => {
    const sim = buildSmallBattle({ commandLayerEnabled: true });
    const own = sim.ships.find((ship) => ship.team === 0 && ship.groupId === 1)!;
    const enemy = sim.ships.find((ship) => ship.team === 1)!;
    const result = sim.issueTeamCommand({
      team: 0,
      groupId: 1,
      source: "group",
      ttlS: 5,
      focusTargetId: enemy.id,
      order: { priority: "capitals", stance: "optimal_range" },
      reason: "focus",
    });
    expect(result.accepted).toBe(true);
    const order = sim.resolveGroupOrder(0, 1);
    expect(order.focusTargetId).toBe(enemy.id);
    const target = findNavigationTarget(
      own,
      order,
      sim.ships.filter((ship) => ship.isAlive),
      undefined,
      undefined,
      undefined,
      undefined,
      order.focusTargetId,
    );
    expect(target?.id).toBe(enemy.id);
  });
});
