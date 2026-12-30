import { describe, expect, it } from "vitest";
import {
  auditSymmetricFleet,
  buildCommanderFixture,
  swapFixtureTeams,
} from "../bench/commanderFixtures";
import { CommanderPlanner } from "../src/engine/commanderPlanner";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { ClientCombatSimulation } from "../src/engine/simulation";

const FIXED_STEP = 1 / 60;

describe("commanderBench harness helpers", () => {
  it("swapFixtureTeams remaps flagshipId across mirror pairs and preserves turret suffixes", () => {
    const ships = buildCommanderFixture("capital_5v5", 42);
    const team0 = ships.filter((s) => s.team === 0);
    const team1 = ships.filter((s) => s.team === 1);
    const flagship0 = team0[0];
    const escort0 = team0[1];
    const flagship1 = team1.find(
      (s) =>
        s.pos[0].toFixed(3) === (-flagship0.pos[0]).toFixed(3) &&
        s.pos[1].toFixed(3) === (-flagship0.pos[1]).toFixed(3),
    )!;
    const escort1 = team1.find(
      (s) =>
        s.pos[0].toFixed(3) === (-escort0.pos[0]).toFixed(3) &&
        s.pos[1].toFixed(3) === (-escort0.pos[1]).toFixed(3),
    )!;
    escort0.flagshipId = flagship0.id;
    escort1.flagshipId = flagship1.id;

    const oldFlagship0Id = flagship0.id;
    const oldFlagship1Id = flagship1.id;
    const oldSuffix0 = flagship0.turrets[0].id.slice(oldFlagship0Id.length);

    swapFixtureTeams(ships);

    expect(flagship0.id).toBe(oldFlagship1Id);
    expect(flagship1.id).toBe(oldFlagship0Id);
    // Each escort must still point to its own physical flagship's new ID (on its own team).
    expect(escort0.flagshipId).toBe(flagship0.id);
    expect(escort1.flagshipId).toBe(flagship1.id);
    expect(escort0.team).toBe(flagship0.team);
    expect(escort1.team).toBe(flagship1.team);
    // Turret suffixes (e.g. _port / _stbd) are preserved with the remapped ship ID prefix.
    expect(flagship0.turrets[0].id).toBe(`${flagship0.id}${oldSuffix0}`);
  });

  it("swapFixtureTeams does not swap turret loadouts between mismatched asymmetric hulls", () => {
    const ships = buildCommanderFixture("cross_human_vs_alien", 42);
    const turretCountsByPos = new Map(
      ships.map((s) => [`${s.pos[0]}:${s.pos[1]}`, s.turrets.length]),
    );
    swapFixtureTeams(ships);
    for (const ship of ships) {
      expect(ship.turrets.length).toBe(turretCountsByPos.get(`${ship.pos[0]}:${ship.pos[1]}`));
      for (const turret of ship.turrets) {
        expect(turret.id.startsWith(ship.id)).toBe(true);
      }
    }
  });

  it("isolates disabled team when CommanderPlanner runs with teams: [0] or [1]", () => {
    for (const enabledTeam of [0, 1] as const) {
      const disabledTeam: 0 | 1 = enabledTeam === 0 ? 1 : 0;
      const sim = new ClientCombatSimulation("empty_void", {
        commandLayerEnabled: true,
        commanderEnabled: false,
      });
      const slots = [
        { id: "0", hullClass: "cruiser" as const, groupId: 1 },
        { id: "1", hullClass: "frigate" as const, groupId: 2 },
      ];
      for (const ship of buildFleetFromSlots(slots, 0, -900, 0)) sim.addShip(ship);
      for (const ship of buildFleetFromSlots(slots, 1, 900, Math.PI)) sim.addShip(ship);

      const planner = new CommanderPlanner({ wave: 1, teams: [enabledTeam] });
      sim.commander = planner;

      for (let tick = 0; tick < 60; tick++) {
        sim.update(FIXED_STEP);
      }

      // Enabled team received decisions, commands, and blackboard entries.
      expect(planner.totalDecisions).toBeGreaterThan(0);
      expect(planner.decisions.every((d) => d.team === enabledTeam)).toBe(true);
      expect(sim.blackboard.get(enabledTeam, `directive:${enabledTeam}`, sim.timeElapsed)).toBeDefined();

      // Disabled team received zero commands, zero blackboard entries, and zero decisions.
      expect(sim.getActiveTeamCommand(disabledTeam, 1)).toBeUndefined();
      expect(sim.getActiveTeamCommand(disabledTeam, 2)).toBeUndefined();
      expect(sim.blackboard.get(disabledTeam, `directive:${disabledTeam}`, sim.timeElapsed)).toBeUndefined();
      expect(sim.blackboard.getGroupTask(disabledTeam, 1, sim.timeElapsed)).toBeUndefined();
      expect(sim.blackboard.getGroupTask(disabledTeam, 2, sim.timeElapsed)).toBeUndefined();
      expect(
        sim.commandTelemetry.snapshot().some((event) => event.team === disabledTeam),
      ).toBe(false);
    }
  });

  it("mirror_fleet builds a symmetric, deterministic 65v65 roster with unique IDs and valid flagship links", () => {
    const first = buildCommanderFixture("mirror_fleet", 42);
    const second = buildCommanderFixture("mirror_fleet", 42);

    const audit = auditSymmetricFleet(first);
    expect(audit.ok, audit.detail).toBe(true);
    expect(first.length).toBe(130);
    expect(first.map((s) => s.id)).toEqual(second.map((s) => s.id));

    const byId = new Map(first.map((s) => [s.id, s]));
    for (const ship of first) {
      if (ship.flagshipId) {
        const flagship = byId.get(ship.flagshipId);
        expect(flagship).toBeDefined();
        expect(flagship!.team).toBe(ship.team);
      }
      for (const turret of ship.turrets) {
        expect(turret.id.startsWith(ship.id)).toBe(true);
      }
    }
  });
});
