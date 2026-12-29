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
});
