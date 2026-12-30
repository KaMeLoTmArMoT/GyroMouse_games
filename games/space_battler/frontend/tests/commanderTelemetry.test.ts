import { describe, expect, it } from "vitest";
import { CommanderBattleTelemetry } from "../bench/commanderTelemetry";
import { configureArena, DEFAULT_ARENA_RADIUS } from "../src/engine/arenaBoundary";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import type { ShipWeaponSystem } from "../src/engine/shipWeaponSystem";
import { ClientCombatSimulation } from "../src/engine/simulation";

const FIXED_STEP = 1 / 60;

function buildSmallBattle(): ClientCombatSimulation {
  const sim = new ClientCombatSimulation("empty_void", {
    commandLayerEnabled: true,
    commanderEnabled: true,
    commanderWave: 1,
  });
  const slots = [
    { id: "0", hullClass: "cruiser" as const, groupId: 1 },
    { id: "1", hullClass: "frigate" as const, groupId: 1 },
    { id: "2", hullClass: "corvette" as const, groupId: 2 },
  ];
  for (const ship of buildFleetFromSlots(slots, 0, -900, 0)) sim.addShip(ship);
  for (const ship of buildFleetFromSlots(slots, 1, 900, Math.PI)) sim.addShip(ship);
  return sim;
}

function stateSnapshot(sim: ClientCombatSimulation): string {
  return JSON.stringify({
    time: sim.timeElapsed,
    winner: sim.winner,
    stats: sim.stats,
    ships: sim.ships.map((ship) => ({
      id: ship.id,
      team: ship.team,
      pos: ship.pos,
      velocity: ship.velocity,
      heading: ship.heading,
      shield: ship.shieldCurrent,
      armor: ship.armorCurrent,
      hull: ship.hullCurrent,
      alive: ship.isAlive,
      target: ship.navigationTargetId ?? null,
    })),
    projectiles: sim.projectiles.map((projectile) => ({
      id: projectile.id,
      pos: projectile.pos,
      velocity: projectile.velocity,
      hp: projectile.hp,
      lifetime: projectile.lifetime,
      targetId: projectile.targetId,
    })),
  });
}

describe("CommanderBattleTelemetry", () => {
  it("attributes focus damage, overkill, contact, and group losses", () => {
    const sim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: true });
    const attacker = buildFleetFromSlots(
      [{ id: "a", hullClass: "cruiser", groupId: 1 }],
      0,
      -400,
      0,
    )[0];
    const target = buildFleetFromSlots(
      [{ id: "t", hullClass: "corvette", groupId: 1 }],
      1,
      400,
      Math.PI,
    )[0];
    sim.addShip(attacker);
    sim.addShip(target);
    const telemetry = new CommanderBattleTelemetry(sim);
    sim.observer = telemetry;
    const issued = sim.issueTeamCommand({
      team: 0,
      groupId: 1,
      source: "group",
      ttlS: 10,
      focusTargetId: target.id,
      reason: "focus",
    });
    expect(issued.accepted).toBe(true);
    telemetry.beginTick(sim);
    target.shieldCurrent = 0;
    target.armorCurrent = 0;
    target.hullCurrent = 10;
    const weapon = {
      ...attacker.turrets[0].weapon,
      hullMultiplier: 1,
      armorMultiplier: 1,
      shieldMultiplier: 1,
    };
    (sim as unknown as { weapons: ShipWeaponSystem }).weapons.applyDamage(
      target,
      100,
      weapon,
      0,
      attacker.id,
    );
    telemetry.endTick(sim, undefined, FIXED_STEP);

    const report = telemetry.report();
    const team0 = report.teams[0];
    const team1 = report.teams[1];
    expect(team0.firstContactS).toBe(0);
    expect(team0.damageDealt).toBe(10);
    expect(team0.focusDamage).toBe(10);
    expect(team0.focusDamageShare).toBe(100);
    expect(team0.hullDamageDealt).toBe(10);
    expect(team0.overkillHullDamage).toBe(90);
    expect(team0.overkillShare).toBe(90);
    expect(team0.focusOverkillHullDamage).toBe(90);
    expect(team0.groups[0].losses).toBe(0);
    expect(team1.damageTaken).toBe(10);
    expect(team1.groups[0].losses).toBe(1);
    expect(team1.groups[0].lossTimesS).toEqual([0]);
  });

  it("records directive durations and focus switches without changing battle state", () => {
    configureArena(DEFAULT_ARENA_RADIUS);
    const plain = buildSmallBattle();
    for (let tick = 0; tick < 240; tick++) {
      plain.update(FIXED_STEP);
    }

    configureArena(DEFAULT_ARENA_RADIUS);
    const observed = buildSmallBattle();
    const telemetry = new CommanderBattleTelemetry(observed);
    observed.observer = telemetry;
    for (let tick = 0; tick < 240; tick++) {
      telemetry.beginTick(observed);
      observed.update(FIXED_STEP);
      telemetry.endTick(observed, observed.commander, FIXED_STEP);
    }

    expect(stateSnapshot(observed)).toBe(stateSnapshot(plain));
    const report = telemetry.report();
    const team0 = report.teams[0];
    expect(team0.directiveChanges).toBeGreaterThan(0);
    expect(Object.keys(team0.directiveDurationsS).length).toBeGreaterThan(0);
    expect(team0.groups.length).toBeGreaterThanOrEqual(2);
    expect(team0.groups[0].initialShips).toBeGreaterThan(0);
    for (const group of team0.groups) {
      expect(group.focusSwitches).toBeGreaterThanOrEqual(0);
      expect(group.outOfCombatShare).toBeGreaterThanOrEqual(0);
      expect(group.outOfCombatShare).toBeLessThanOrEqual(100);
    }
  });

  it("reports identical telemetry across repeated deterministic runs", () => {
    configureArena(DEFAULT_ARENA_RADIUS);
    const run = () => {
      configureArena(DEFAULT_ARENA_RADIUS);
      const sim = buildSmallBattle();
      const telemetry = new CommanderBattleTelemetry(sim);
      sim.observer = telemetry;
      for (let tick = 0; tick < 180; tick++) {
        telemetry.beginTick(sim);
        sim.update(FIXED_STEP);
        telemetry.endTick(sim, sim.commander, FIXED_STEP);
      }
      return telemetry.report();
    };
    expect(run()).toEqual(run());
  });

  it("counts focus -> null clears in focusSwitches without counting initial focus acquisition", () => {
    const sim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: true });
    const shipA = buildFleetFromSlots([{ id: "a", hullClass: "cruiser", groupId: 1 }], 0, -400, 0)[0];
    const [target1, target2] = buildFleetFromSlots(
      [
        { id: "t1", hullClass: "corvette", groupId: 1 },
        { id: "t2", hullClass: "corvette", groupId: 1 },
      ],
      1,
      400,
      Math.PI,
    );
    sim.addShip(shipA);
    sim.addShip(target1);
    sim.addShip(target2);
    const telemetry = new CommanderBattleTelemetry(sim);

    // Tick 1: null -> target1 (initial acquisition, 0 switches)
    expect(
      sim.issueTeamCommand({
        team: 0,
        groupId: 1,
        source: "group",
        ttlS: 10,
        focusTargetId: target1.id,
        reason: "initial focus",
      }).accepted,
    ).toBe(true);
    telemetry.beginTick(sim);
    expect(telemetry.report().teams[0].focusSwitches).toBe(0);

    // Tick 2: target1 -> target1 (unchanged, 0 switches)
    telemetry.beginTick(sim);
    expect(telemetry.report().teams[0].focusSwitches).toBe(0);

    // Tick 3: target1 -> null (clear, +1 switch)
    expect(sim.revokeTeamCommand(0, 1, "group")).toBe(true);
    telemetry.beginTick(sim);
    expect(telemetry.report().teams[0].focusSwitches).toBe(1);

    // Tick 4: null -> target2 (re-acquisition after clear, still 1 switch)
    expect(
      sim.issueTeamCommand({
        team: 0,
        groupId: 1,
        source: "group",
        ttlS: 10,
        focusTargetId: target2.id,
        reason: "reacquire focus",
      }).accepted,
    ).toBe(true);
    telemetry.beginTick(sim);
    expect(telemetry.report().teams[0].focusSwitches).toBe(1);

    // Tick 5: target2 -> target1 (direct switch, +1 switch -> 2 total)
    expect(
      sim.issueTeamCommand({
        team: 0,
        groupId: 1,
        source: "group",
        ttlS: 10,
        focusTargetId: target1.id,
        reason: "switch focus",
      }).accepted,
    ).toBe(true);
    telemetry.beginTick(sim);
    expect(telemetry.report().teams[0].focusSwitches).toBe(2);
  });

  it("tracks outOfCombatS per ship so one active ship does not mask an idle groupmate", () => {
    const sim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: true });
    const [activeAttacker, idleGroupmate] = buildFleetFromSlots(
      [
        { id: "a1", hullClass: "cruiser", groupId: 1 },
        { id: "a2", hullClass: "cruiser", groupId: 1 },
      ],
      0,
      -400,
      0,
    );
    const target = buildFleetFromSlots([{ id: "t1", hullClass: "battleship", groupId: 1 }], 1, 400, Math.PI)[0];
    sim.addShip(activeAttacker);
    sim.addShip(idleGroupmate);
    sim.addShip(target);
    const telemetry = new CommanderBattleTelemetry(sim);
    sim.observer = telemetry;

    const weapon = {
      ...activeAttacker.turrets[0].weapon,
      hullMultiplier: 1,
      armorMultiplier: 1,
      shieldMultiplier: 1,
    };
    const weapons = (sim as unknown as { weapons: ShipWeaponSystem }).weapons;

    // Simulate 4 seconds in 0.5s steps: activeAttacker hits target every step, idleGroupmate never fights.
    for (let step = 0; step < 8; step++) {
      sim.timeElapsed = step * 0.5;
      weapons.applyDamage(target, 1, weapon, 0, activeAttacker.id);
      telemetry.endTick(sim, undefined, 0.5);
    }

    const team0 = telemetry.report().teams[0];
    expect(team0.aliveAfterContactS).toBeCloseTo(8, 2);
    expect(team0.outOfCombatS).toBeGreaterThan(0);
    expect(team0.outOfCombatShare).toBeGreaterThan(0);
    expect(team0.outOfCombatShare).toBeLessThan(50);
  });
});
