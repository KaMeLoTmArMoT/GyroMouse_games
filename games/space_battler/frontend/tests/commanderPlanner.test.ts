import { describe, expect, it, vi } from "vitest";
import { assessTeams } from "../src/engine/commanderAssessment";
import {
  CommanderPlanner,
  WAYPOINT_EPSILON,
  sameCommandSignature,
} from "../src/engine/commanderPlanner";
import {
  acquireMountTarget,
  type AcquireShipPrecomputed,
  prepareFireControlContext,
} from "../src/engine/fireControl";
import { shipCondition } from "../src/engine/fleetAdvantage";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { navigationContext } from "../src/engine/navigationContext";
import { findNavigationTarget } from "../src/engine/shipNavigationSystem";
import { ClientCombatSimulation } from "../src/engine/simulation";
import type { TeamCommand } from "../src/engine/teamCommandLayer";
import { INTEL_GHOST, INTEL_SPOTTED, TeamIntel } from "../src/engine/teamIntel";
import type { ProjectileState } from "../src/types/combat";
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
    expect(spottedView.enemyContacts[0].condition).toBeCloseTo(shipCondition(enemy), 6);
    expect(spottedView.enemyContacts[0].condition).toBeLessThan(1);
    expect(spottedView.enemyContacts[0].spotted).toBe(true);

    const [noIntelView] = assessTeams(sim.ships, false, new TeamIntel());
    expect(noIntelView.enemyContacts).toHaveLength(5);
  });

  it("keeps influence map fog-honest, deterministic, and buffer-reusing", () => {
    const sim = new ClientCombatSimulation("empty_void", { intelEnabled: true });
    for (const ship of buildCommanderFixture("capital_5v5", 42)) sim.addShip(ship);
    const intel = sim.teamIntel;
    const [hidden] = assessTeams(sim.ships, true, intel, 7000);
    expect(hidden.influence).toBeDefined();
    const friendlyBuf = hidden.influence!.friendlyPower;
    const threatBuf = hidden.influence!.enemyThreat;
    expect(threatBuf.every((v) => v === 0)).toBe(true);
    const hiddenSnapshot = Array.from(friendlyBuf);

    // Move an unspotted enemy: threat must remain 0 and friendly values identical.
    const enemy = sim.ships.find((ship) => ship.team === 1)!;
    enemy.pos = [3200, -1400];
    const [stillHidden] = assessTeams(sim.ships, true, intel, 7000);
    expect(stillHidden.influence!.friendlyPower).toBe(friendlyBuf);
    expect(stillHidden.influence!.enemyThreat).toBe(threatBuf);
    expect(Array.from(stillHidden.influence!.friendlyPower)).toEqual(hiddenSnapshot);
    expect(stillHidden.influence!.enemyThreat.every((v) => v === 0)).toBe(true);

    // Spot the enemy: threat becomes > 0 and repeated calls produce identical values.
    intel.teams[0].status[enemy.shipSlot!] = INTEL_SPOTTED;
    const [spottedA] = assessTeams(sim.ships, true, intel, 7000);
    const threatA = Array.from(spottedA.influence!.enemyThreat);
    expect(threatA.some((v) => v > 0)).toBe(true);
    const [spottedB] = assessTeams(sim.ships, true, intel, 7000);
    expect(Array.from(spottedB.influence!.enemyThreat)).toEqual(threatA);
    expect(spottedB.influence!.enemyThreat).toBe(threatBuf);
  });
});

describe("CommanderPlanner", () => {
  it("flows coordinator directives into group commands without self-preemption", () => {
    const sim = buildSmallBattle({ commanderEnabled: true, commanderWave: 2 });
    advance(sim, 1.2);
    const commands = sim.commands.listActive(sim.timeElapsed);
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.every((command) => command.source === "group")).toBe(true);
    expect(commands.every((command) => command.directive !== undefined)).toBe(true);
    expect(sim.commander?.decisions.length ?? 0).toBeGreaterThan(0);
    const telemetry = sim.commandTelemetry.snapshot();
    expect(telemetry.some((event) => event.source === "coordinator")).toBe(false);
    expect(
      telemetry.some(
        (event) =>
          (event.kind === "issued" || event.kind === "preempted") && event.source === "group",
      ),
    ).toBe(true);
    expect(sim.blackboard.get(0, "directive:0", sim.timeElapsed)).toBeTruthy();
  });

  it("evaluates the coordinator at cadence and interrupts only on real power drop", () => {
    const sim = buildSmallBattle({ commandLayerEnabled: true, commanderEnabled: false });
    const planner = new CommanderPlanner({
      coordinatorIntervalS: 3,
      groupIntervalS: 0.5,
      teams: [0],
    });
    sim.commander = planner;
    const spy = vi.spyOn(sim.blackboard, "set");
    const directiveWrites = () =>
      spy.mock.calls.filter((call) => call[1] === "directive:0").length;

    advance(sim, 2.5);
    expect(directiveWrites()).toBe(1);

    // Next cadence tick at 3 s triggers a second evaluation.
    advance(sim, 0.6);
    expect(directiveWrites()).toBe(2);

    // Real weighted power drop (>=25%) after hold period triggers an early re-evaluation.
    for (const ship of sim.ships) {
      if (ship.team === 0) {
        ship.hullCurrent = ship.hullMax * 0.5;
        ship.shieldCurrent = 0;
      }
    }
    advance(sim, 0.1);
    expect(directiveWrites()).toBe(3);

    // No further re-evaluation on subsequent ticks once baseline power is updated.
    advance(sim, 1);
    expect(directiveWrites()).toBe(3);
  });

  it("deduplicates small coordinate drift in sameCommandSignature", () => {
    const base: TeamCommand = {
      id: "cmd_1",
      sequence: 1,
      team: 0,
      groupId: 1,
      source: "group",
      sourcePriority: 200,
      issuedAt: 0,
      expiresAt: 2,
      order: { priority: "nearest", stance: "optimal_range" },
      focusTargetId: "ship_1",
      waypoint: [100, 200],
      retreatPoint: [50, 60],
      directive: "assault",
      taskState: "engage",
      reason: "test",
    };
    expect(
      sameCommandSignature(base, {
        source: "group",
        priority: "nearest",
        stance: "optimal_range",
        focusTargetId: "ship_1",
        waypoint: [100 + WAYPOINT_EPSILON * 0.6, 200 + WAYPOINT_EPSILON * 0.6],
        retreatPoint: [50 - WAYPOINT_EPSILON * 0.5, 60],
        directive: "assault",
        taskState: "engage",
      }),
    ).toBe(true);
    expect(
      sameCommandSignature(base, {
        source: "group",
        priority: "nearest",
        stance: "optimal_range",
        focusTargetId: "ship_1",
        waypoint: [100 + WAYPOINT_EPSILON + 5, 200],
        retreatPoint: [50, 60],
        directive: "assault",
        taskState: "engage",
      }),
    ).toBe(false);
    expect(
      sameCommandSignature(base, {
        source: "group",
        priority: "nearest",
        stance: "optimal_range",
        focusTargetId: "ship_1",
        waypoint: null,
        retreatPoint: [50, 60],
        directive: "assault",
        taskState: "engage",
      }),
    ).toBe(false);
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
  });

  it("breaks equal-score focus ties deterministically by ascending candidate ID", () => {
    const own = buildFleetFromSlots(
      [{ id: "0", hullClass: "cruiser" as const, groupId: 1 }],
      0,
      -500,
      0,
    );
    const makePair = (reverse: boolean) => {
      const enemies = buildFleetFromSlots(
        [
          { id: "a", hullClass: "cruiser" as const, groupId: 1 },
          { id: "b", hullClass: "cruiser" as const, groupId: 1 },
        ],
        1,
        500,
        Math.PI,
      );
      enemies[0].pos = [500, 0];
      enemies[1].pos = [500, 0];
      return reverse ? [own[0], enemies[1], enemies[0]] : [own[0], enemies[0], enemies[1]];
    };
    const [a1] = assessTeams(makePair(false), false);
    const [a2] = assessTeams(makePair(true), false);
    const pick = (a: typeof a1) => {
      const planner = new CommanderPlanner({ wave: 1, teams: [0] });
      const selectFocus = (
        planner as unknown as {
          selectFocus: (
            team: 0 | 1,
            groupId: number,
            assessment: typeof a,
            origin: [number, number],
            directive: "assault",
            now: number,
            assignedFocus: ReadonlyMap<string, number>,
            sharedFocus: boolean,
          ) => string | undefined;
        }
      ).selectFocus.bind(planner);
      return selectFocus(0, 1, a, [-500, 0], "assault", 0, new Map(), true);
    };
    expect(pick(a1)).toBe(pick(a2));
    expect(pick(a1)).toBeTruthy();
  });

  it("preserves PD missile priority, guided missile cap, and SoA/fallback parity with focusTargetId", () => {
    // 1. PD prioritizes threatening missile over focusTargetId.
    const pdSim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: true });
    const defender = buildFleetFromSlots(
      [{ id: "d", hullClass: "corvette" as const, groupId: 1 }],
      0,
      0,
      0,
    )[0];
    const enemy = buildFleetFromSlots(
      [{ id: "e", hullClass: "cruiser" as const, groupId: 1 }],
      1,
      250,
      Math.PI,
    )[0];
    const pdTurret = defender.turrets.find((t) => t.weapon.weaponType === "point_defense");
    expect(pdTurret).toBeDefined();
    pdSim.addShip(defender);
    pdSim.addShip(enemy);
    const missile: ProjectileState = {
      id: "m_threat",
      ownerId: enemy.id,
      ownerTeam: 1,
      weaponType: "missile",
      pos: [120, 0],
      velocity: [-300, 0],
      damage: 50,
      armorPenetration: 1,
      lifetime: 5,
      hp: 10,
      maxHp: 10,
      targetId: defender.id,
    };
    pdSim.projectiles.push(missile);
    prepareFireControlContext(pdSim.ships, pdSim.projectiles, true, true);
    const pre: AcquireShipPrecomputed = {
      cosH: Math.cos(defender.heading),
      sinH: Math.sin(defender.heading),
      ewJammed: false,
      navCtx: navigationContext(pdSim.ships),
      focusTargetId: enemy.id,
    };
    const pdSolution = acquireMountTarget(
      defender,
      pdTurret!,
      enemy,
      pdSim.ships,
      pdSim.projectiles,
      [],
      undefined,
      undefined,
      0,
      undefined,
      pre,
    );
    expect(pdSolution?.kind).toBe("missile");
    expect(pdSolution?.target.id).toBe(missile.id);

    // 2. Guided missile still respects canAllocateGuidedMissile cap for focusTargetId.
    const mSim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: true });
    const shooter = buildFleetFromSlots(
      [{ id: "s", hullClass: "missile_frigate" as const, groupId: 1 }],
      0,
      0,
      0,
    )[0];
    const fighter = buildFleetFromSlots(
      [{ id: "f", hullClass: "strike_craft" as const, groupId: 1 }],
      1,
      600,
      Math.PI,
    )[0];
    const missileTurret = shooter.turrets.find((t) => t.weapon.weaponType === "missile");
    expect(missileTurret).toBeDefined();
    mSim.addShip(shooter);
    mSim.addShip(fighter);
    const saturatedLocks = [
      { targetId: fighter.id, weapon: missileTurret!.weapon },
      { targetId: fighter.id, weapon: missileTurret!.weapon },
    ];
    prepareFireControlContext(mSim.ships, mSim.projectiles, true, true);
    const mPre: AcquireShipPrecomputed = {
      cosH: Math.cos(shooter.heading),
      sinH: Math.sin(shooter.heading),
      ewJammed: false,
      navCtx: navigationContext(mSim.ships),
      focusTargetId: fighter.id,
    };
    expect(
      acquireMountTarget(
        shooter,
        missileTurret!,
        fighter,
        mSim.ships,
        mSim.projectiles,
        saturatedLocks,
        undefined,
        undefined,
        0,
        undefined,
        mPre,
      ),
    ).toBeNull();

    // 3. SoA fast path and fallback path produce identical target and score with focusTargetId.
    const pSim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: true });
    const attacker = buildFleetFromSlots(
      [{ id: "att", hullClass: "cruiser" as const, groupId: 1 }],
      0,
      0,
      0,
    )[0];
    const target1 = buildFleetFromSlots(
      [{ id: "t1", hullClass: "cruiser" as const, groupId: 1 }],
      1,
      600,
      Math.PI,
    )[0];
    const target2 = buildFleetFromSlots(
      [{ id: "t2", hullClass: "cruiser" as const, groupId: 1 }],
      1,
      600,
      Math.PI,
    )[0];
    target2.pos = [600, 10];
    const nonPdTurret = attacker.turrets.find((t) => t.weapon.weaponType !== "point_defense");
    expect(nonPdTurret).toBeDefined();
    nonPdTurret!.baseArc = [-Math.PI, Math.PI];
    pSim.addShip(attacker);
    pSim.addShip(target1);
    pSim.addShip(target2);
    const pPre: AcquireShipPrecomputed = {
      cosH: Math.cos(attacker.heading),
      sinH: Math.sin(attacker.heading),
      ewJammed: false,
      navCtx: navigationContext(pSim.ships),
      focusTargetId: target2.id,
    };
    prepareFireControlContext(pSim.ships, pSim.projectiles, true, true);
    const soaSol = acquireMountTarget(
      attacker,
      nonPdTurret!,
      target1,
      pSim.ships,
      pSim.projectiles,
      [],
      undefined,
      undefined,
      0,
      undefined,
      pPre,
    );
    // Invalidate SoA binding with a shallow copy so acquireMountTarget takes the fallback loop.
    const fallbackShips = [...pSim.ships];
    const fallbackPre: AcquireShipPrecomputed = { ...pPre, navCtx: undefined };
    const fallbackSol = acquireMountTarget(
      attacker,
      nonPdTurret!,
      target1,
      fallbackShips,
      pSim.projectiles,
      [],
      undefined,
      undefined,
      0,
      undefined,
      fallbackPre,
    );
    expect(soaSol?.target.id).toBe(fallbackSol?.target.id);
    expect(soaSol?.score).toBeCloseTo(fallbackSol?.score ?? NaN, 6);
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

  it("puts strike-wing groups into anti-screen targeting when enemy screen share >= 0.45", () => {
    const sim = new ClientCombatSimulation("empty_void", {
      commandLayerEnabled: true,
      commanderEnabled: false,
    });
    sim.commander = new CommanderPlanner({ teams: [0], minDirectiveHoldS: 0 });
    const own = buildFleetFromSlots(
      [
        { id: "o_c1", hullClass: "cruiser" as const, groupId: 1 },
        { id: "o_c2", hullClass: "cruiser" as const, groupId: 1 },
        { id: "o_c3", hullClass: "cruiser" as const, groupId: 1 },
        { id: "o_c4", hullClass: "cruiser" as const, groupId: 1 },
        { id: "o_s1", hullClass: "strike_craft" as const, groupId: 2 },
        { id: "o_s2", hullClass: "strike_craft" as const, groupId: 2 },
      ],
      0,
      -1400,
      0,
    );
    const enemies = buildFleetFromSlots(
      [
        { id: "e_c1", hullClass: "cruiser" as const, groupId: 1 },
        { id: "e_c2", hullClass: "cruiser" as const, groupId: 1 },
        { id: "e_c3", hullClass: "cruiser" as const, groupId: 1 },
        { id: "e_s1", hullClass: "strike_craft" as const, groupId: 2 },
        { id: "e_s2", hullClass: "strike_craft" as const, groupId: 2 },
        { id: "e_s3", hullClass: "scout" as const, groupId: 2 },
      ],
      1,
      1400,
      Math.PI,
    );
    for (const ship of own) sim.addShip(ship);
    for (const ship of enemies) sim.addShip(ship);

    // 3/6 = 0.50 enemy screen share (>= 0.45) triggers strike-wing anti-screen mode.
    sim.commander.update(sim);
    const strikeCmd = sim.getActiveTeamCommand(0, 2);
    expect(strikeCmd?.directive).toBe("assault");
    expect(strikeCmd?.role).toBe("strike");
    expect(strikeCmd?.order.priority).toBe("strike_craft");
    const focusShip = enemies.find((s) => s.id === strikeCmd?.focusTargetId);
    expect(focusShip && (focusShip.hullClass === "strike_craft" || focusShip.hullClass === "scout")).toBe(true);
  });

  it("holds anti-screen between 0.35 and 0.45 and switches to assault below 0.35", () => {
    const sim = new ClientCombatSimulation("empty_void", {
      commandLayerEnabled: true,
      commanderEnabled: false,
    });
    const planner = new CommanderPlanner({ teams: [0], minDirectiveHoldS: 0 });
    sim.commander = planner;
    const own = buildFleetFromSlots(
      [
        { id: "o_c1", hullClass: "cruiser" as const, groupId: 1 },
        { id: "o_c2", hullClass: "cruiser" as const, groupId: 1 },
        { id: "o_c3", hullClass: "cruiser" as const, groupId: 1 },
        { id: "o_c4", hullClass: "cruiser" as const, groupId: 1 },
        { id: "o_s1", hullClass: "strike_craft" as const, groupId: 2 },
        { id: "o_s2", hullClass: "strike_craft" as const, groupId: 2 },
      ],
      0,
      -1400,
      0,
    );
    const enemies = buildFleetFromSlots(
      [
        { id: "e_c1", hullClass: "cruiser" as const, groupId: 1 },
        { id: "e_c2", hullClass: "cruiser" as const, groupId: 1 },
        { id: "e_c3", hullClass: "cruiser" as const, groupId: 1 },
        { id: "e_s1", hullClass: "strike_craft" as const, groupId: 2 },
        { id: "e_s2", hullClass: "strike_craft" as const, groupId: 2 },
        { id: "e_s3", hullClass: "scout" as const, groupId: 2 },
      ],
      1,
      1400,
      Math.PI,
    );
    for (const ship of own) sim.addShip(ship);
    for (const ship of enemies) sim.addShip(ship);

    // Enter anti-screen at 3/6 = 0.50.
    planner.update(sim);
    expect(sim.getActiveTeamCommand(0, 2)?.order.priority).toBe("strike_craft");

    // Thin screen to 2/5 = 0.40 (between 0.35 and 0.45): hysteresis holds anti-screen.
    enemies.find((s) => s.hullClass === "scout")!.isAlive = false;
    sim.timeElapsed += 1.5;
    sim.tickCount += 90;
    planner.update(sim);
    expect(sim.getActiveTeamCommand(0, 2)?.order.priority).toBe("strike_craft");

    // Thin screen to 1/4 = 0.25 (< 0.35): switches back to assault (capitals).
    enemies.find((s) => s.hullClass === "strike_craft")!.isAlive = false;
    sim.timeElapsed += 1.5;
    sim.tickCount += 90;
    planner.update(sim);
    const assaultCmd = sim.getActiveTeamCommand(0, 2);
    expect(assaultCmd?.directive).toBe("assault");
    expect(assaultCmd?.order.priority).toBe("capitals");
  });

  it("gates influence-map flank waypoints to fleets with >= 20 ships", () => {
    const buildScenario = (ownCount: number) => {
      const sim = new ClientCombatSimulation("empty_void", {
        commandLayerEnabled: true,
        commanderEnabled: false,
      });
      const planner = new CommanderPlanner({ teams: [0], minDirectiveHoldS: 0 });
      sim.commander = planner;

      const ownSlots = Array.from({ length: ownCount }, (_, i) => ({
        id: `o_c${i + 1}`,
        hullClass: "corvette" as const,
        groupId: 1,
      }));
      const own = buildFleetFromSlots(ownSlots, 0, -900, 0);
      // Heavy enemy dreadnoughts parked on the south (+Y) flank, empty north (-Y) flank.
      const enemies = buildFleetFromSlots(
        [
          { id: "e_d1", hullClass: "dreadnought" as const, groupId: 1 },
          { id: "e_d2", hullClass: "dreadnought" as const, groupId: 1 },
          { id: "e_f1", hullClass: "cruiser" as const, groupId: 2 },
        ],
        1,
        1100,
        Math.PI,
      );
      enemies[0].pos = [1200, 1100];
      enemies[1].pos = [1400, 1300];
      enemies[2].pos = [1100, 0];
      for (const ship of own) sim.addShip(ship);
      for (const ship of enemies) sim.addShip(ship);
      planner.update(sim);
      return sim.getActiveTeamCommand(0, 1);
    };

    // Small fleet (< 20 ships) must NOT emit the north (-Y) flank waypoint;
    // in `form` it receives the direct B2 approach waypoint instead.
    const smallCmd = buildScenario(19);
    expect(smallCmd?.retreatPoint).toBeNull();
    expect(smallCmd?.taskState).toBe("form");
    expect(smallCmd?.waypoint).not.toBeNull();
    expect(smallCmd!.waypoint![1]).toBeGreaterThanOrEqual(0);

    // Large fleet (>= 20 ships) selects the low-threat north (-Y) flank lane deterministically.
    const largeCmd = buildScenario(20);
    expect(largeCmd?.retreatPoint).toBeNull();
    expect(largeCmd?.waypoint).not.toBeNull();
    expect(largeCmd!.waypoint![1]).toBeLessThan(0);

    const largeCmdRepeat = buildScenario(20);
    expect(largeCmdRepeat?.waypoint).toEqual(largeCmd?.waypoint);
  });

  it("prefers non-strike targets over a close mosquito when priority is capitals", () => {
    const own = buildFleetFromSlots(
      [{ id: "d1", hullClass: "dreadnought" as const, groupId: 1 }],
      0,
      -500,
      0,
    );
    const enemies = buildFleetFromSlots(
      [
        { id: "m1", hullClass: "strike_craft" as const, groupId: 1 },
        { id: "c1", hullClass: "cruiser" as const, groupId: 2 },
      ],
      1,
      500,
      Math.PI,
    );
    // Mosquito is right next to the dreadnought and nearly dead (maximizing raw focusScore);
    // cruiser is much farther away but still within FOCUS_REACH (4200).
    enemies[0].pos = [-450, 0];
    enemies[0].hullCurrent = 1;
    enemies[0].shieldCurrent = 0;
    enemies[1].pos = [2800, 0];

    const [assessment] = assessTeams([own[0], enemies[0], enemies[1]], false);
    const planner = new CommanderPlanner({ wave: 1, teams: [0] });
    const selectFocus = (
      planner as unknown as {
        selectFocus: (
          team: 0 | 1,
          groupId: number,
          assessment: typeof assessment,
          origin: [number, number],
          directive: "assault",
          now: number,
          assignedFocus: ReadonlyMap<string, number>,
          sharedFocus: boolean,
          strikeAntiScreenMode?: boolean,
          priority?: "capitals" | "nearest" | "strike_craft",
        ) => string | undefined;
      }
    ).selectFocus.bind(planner);

    const chosen = selectFocus(
      0,
      1,
      assessment,
      [-500, 0],
      "assault",
      0,
      new Map(),
      false,
      false,
      "capitals",
    );
    expect(chosen).toBe(enemies[1].id);
  });

  it("clears dead focusTargetId on the very next planner tick without waiting for coordinator cadence", () => {
    const sim = buildSmallBattle({ commandLayerEnabled: true, commanderEnabled: false });
    const planner = new CommanderPlanner({
      coordinatorIntervalS: 3,
      groupIntervalS: 0.5,
      teams: [0],
    });
    sim.commander = planner;

    planner.update(sim);
    const initial = sim.getActiveTeamCommand(0, 1);
    expect(initial?.focusTargetId).toBeTruthy();
    const target = sim.getShipById(initial!.focusTargetId!);
    expect(target).toBeDefined();

    // Destroy target between coordinator/group ticks (tick 1, not divisible by 30 or 180).
    target!.isAlive = false;
    sim.tickCount += 1;
    sim.timeElapsed += FIXED_STEP;
    planner.update(sim);

    expect(sim.getActiveTeamCommand(0, 1)?.focusTargetId).toBeNull();
  });

  it("keeps healthy capital groups in engage instead of stuck in form or premature withdraw", () => {
    // 1. Healthy battleship with enemies at 3000 (outside GROUP_NEAR_RADIUS=2400, inside FOCUS_REACH=4200)
    //    must engage rather than stay stuck in form.
    const formSim = new ClientCombatSimulation("empty_void", {
      commandLayerEnabled: true,
      commanderEnabled: false,
    });
    const formPlanner = new CommanderPlanner({ teams: [0], minDirectiveHoldS: 0 });
    formSim.commander = formPlanner;
    const bb = buildFleetFromSlots(
      [{ id: "bb1", hullClass: "battleship" as const, groupId: 1 }],
      0,
      -1500,
      0,
    );
    const enemyCruiser = buildFleetFromSlots(
      [{ id: "ec1", hullClass: "cruiser" as const, groupId: 1 }],
      1,
      1500,
      Math.PI,
    );
    for (const ship of [...bb, ...enemyCruiser]) formSim.addShip(ship);
    formPlanner.update(formSim);
    expect(formSim.getActiveTeamCommand(0, 1)?.taskState).toBe("engage");

    // 2. Mildly outnumbered fleet (forceRatio ~0.50 -> directive "withdraw") must NOT
    //    put a healthy capital group (condition = 1.0) into withdraw.
    const wdSim = new ClientCombatSimulation("empty_void", {
      commandLayerEnabled: true,
      commanderEnabled: false,
    });
    const wdPlanner = new CommanderPlanner({ teams: [0], minDirectiveHoldS: 0 });
    wdSim.commander = wdPlanner;
    const ownBb = buildFleetFromSlots(
      [{ id: "bb2", hullClass: "battleship" as const, groupId: 1 }],
      0,
      -1500,
      0,
    );
    const enemyPair = buildFleetFromSlots(
      [
        { id: "eb1", hullClass: "battleship" as const, groupId: 1 },
        { id: "eb2", hullClass: "battleship" as const, groupId: 1 },
      ],
      1,
      1500,
      Math.PI,
    );
    for (const ship of [...ownBb, ...enemyPair]) wdSim.addShip(ship);
    wdPlanner.update(wdSim);
    const cmd = wdSim.getActiveTeamCommand(0, 1);
    expect(cmd?.directive).toBe("withdraw");
    expect(cmd?.taskState).toBe("engage");
  });

  it("nudges RETREAT destination outside friendly carriers", () => {
    const sim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: true });
    const [damagedCorvette, friendlyCarrier] = buildFleetFromSlots(
      [
        { id: "blue-dmg", hullClass: "corvette" as const, groupId: 1 },
        { id: "blue-carrier", hullClass: "carrier" as const, groupId: 2 },
      ],
      0,
      0,
      0,
    );
    damagedCorvette.pos = [0, 0];
    damagedCorvette.hullCurrent = damagedCorvette.hullMax * 0.2;
    damagedCorvette.shieldCurrent = 0;
    friendlyCarrier.pos = [-1400, 0];
    friendlyCarrier.hullCurrent = friendlyCarrier.hullMax * 0.1;
    friendlyCarrier.shieldCurrent = 0;

    const enemies = buildFleetFromSlots(
      [
        { id: "red-1", hullClass: "dreadnought" as const, groupId: 1 },
        { id: "red-2", hullClass: "dreadnought" as const, groupId: 1 },
      ],
      1,
      1500,
      Math.PI,
    );
    for (const ship of [damagedCorvette, friendlyCarrier, ...enemies]) sim.addShip(ship);

    const planner = new CommanderPlanner({ teams: [0] });
    planner.update(sim);

    const cmd = sim.getActiveTeamCommand(0, 1);
    expect(cmd?.taskState).toBe("withdraw");
    expect(cmd?.retreatPoint).not.toBeNull();
    expect(cmd?.expiresAt).toBeCloseTo(sim.timeElapsed + 2, 5);
    const [rx, ry] = cmd!.retreatPoint!;
    expect(Math.hypot(rx - friendlyCarrier.pos[0], ry - friendlyCarrier.pos[1])).toBeGreaterThanOrEqual(480);
  });

  it("uses 0.5s default group cadence and keeps alive focus target locked for 3.0s", () => {
    const sim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: true });
    const [ally] = buildFleetFromSlots(
      [{ id: "blue-1", hullClass: "dreadnought" as const, groupId: 1 }],
      0,
      0,
      0,
    );
    ally.pos = [0, 0];
    const [enemyA] = buildFleetFromSlots(
      [{ id: "red-a", hullClass: "missile_frigate" as const, groupId: 1 }],
      1,
      1000,
      Math.PI,
    );
    enemyA.pos = [1000, 0];
    sim.addShip(ally);
    sim.addShip(enemyA);

    const planner = new CommanderPlanner({ teams: [0] });
    planner.update(sim);
    const first = sim.getActiveTeamCommand(0, 1);
    expect(first?.focusTargetId).toBe(enemyA.id);
    expect(first?.expiresAt).toBeCloseTo(sim.timeElapsed + 2, 5);

    // At t = 1.5s (due tick, still within 3.0s lock window), a much higher-value target appears.
    const [enemyB] = buildFleetFromSlots(
      [{ id: "red-b", hullClass: "battleship" as const, groupId: 1 }],
      1,
      500,
      Math.PI,
    );
    enemyB.pos = [500, 0];
    enemyB.hullCurrent = enemyB.hullMax * 0.2;
    enemyB.shieldCurrent = 0;
    sim.addShip(enemyB);
    sim.tickCount = 90;
    sim.timeElapsed = 1.5;
    planner.update(sim);
    expect(sim.getActiveTeamCommand(0, 1)?.focusTargetId).toBe(enemyA.id);

    // Past 3.0s, planner is free to switch to the higher-score target.
    sim.tickCount = 210;
    sim.timeElapsed = 3.5;
    planner.update(sim);
    expect(sim.getActiveTeamCommand(0, 1)?.focusTargetId).toBe(enemyB.id);
  });

  it("prioritizes stripped/exposed cruisers and critical frigates over fresh equivalents", () => {
    const own = buildFleetFromSlots(
      [{ id: "att", hullClass: "cruiser" as const, groupId: 1 }],
      0,
      -500,
      0,
    );
    const [freshCruiser, strippedCruiser, freshFrigate, criticalFrigate] = buildFleetFromSlots(
      [
        { id: "c_fresh", hullClass: "cruiser" as const, groupId: 1 },
        { id: "c_stripped", hullClass: "cruiser" as const, groupId: 1 },
        { id: "f_fresh", hullClass: "missile_frigate" as const, groupId: 2 },
        { id: "f_crit", hullClass: "missile_frigate" as const, groupId: 2 },
      ],
      1,
      500,
      Math.PI,
    );
    freshCruiser.pos = [500, 0];
    strippedCruiser.pos = [500, 0];
    strippedCruiser.shieldCurrent = 0;
    strippedCruiser.armorCurrent = strippedCruiser.armorMax * 0.5;
    freshFrigate.pos = [500, 0];
    criticalFrigate.pos = [500, 0];
    criticalFrigate.shieldCurrent = 0;
    criticalFrigate.armorCurrent = 0;
    criticalFrigate.hullCurrent = criticalFrigate.hullMax * 0.5;

    const planner = new CommanderPlanner({ wave: 1, teams: [0] });
    const selectFocus = (
      planner as unknown as {
        selectFocus: (
          team: 0 | 1,
          groupId: number,
          assessment: ReturnType<typeof assessTeams>[0],
          origin: [number, number],
          directive: "assault",
          now: number,
          assignedFocus: ReadonlyMap<string, number>,
          sharedFocus: boolean,
        ) => string | undefined;
      }
    ).selectFocus.bind(planner);

    const [cruiserAssessment] = assessTeams([own[0], freshCruiser, strippedCruiser], false);
    expect(selectFocus(0, 1, cruiserAssessment, [-500, 0], "assault", 0, new Map(), true)).toBe(
      strippedCruiser.id,
    );

    const [frigateAssessment] = assessTeams([own[0], freshFrigate, criticalFrigate], false);
    expect(selectFocus(0, 2, frigateAssessment, [-500, 0], "assault", 0, new Map(), true)).toBe(
      criticalFrigate.id,
    );
  });

  it("assigns an approach waypoint in the former symmetric form dead zone (1.35*R < d <= 1.55*R)", () => {
    const sim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: true });
    const [ally] = buildFleetFromSlots(
      [{ id: "blue-corvette", hullClass: "corvette" as const, groupId: 1 }],
      0,
      0,
      0,
    );
    const [enemy] = buildFleetFromSlots(
      [{ id: "red-corvette", hullClass: "corvette" as const, groupId: 1 }],
      1,
      0,
      Math.PI,
    );
    const maxRange = Math.max(...ally.turrets.map((t) => t.weapon.range));
    const enemyMaxRange = Math.max(...enemy.turrets.map((t) => t.weapon.range));
    const dist = maxRange * 1.45;
    expect(dist).toBeGreaterThan(maxRange * 1.35);
    expect(dist).toBeLessThanOrEqual(enemyMaxRange * 1.55);

    ally.pos = [0, 0];
    enemy.pos = [dist, 0];
    sim.addShip(ally);
    sim.addShip(enemy);

    const planner = new CommanderPlanner({ teams: [0] });
    planner.update(sim);
    const cmd = sim.getActiveTeamCommand(0, 1);
    expect(cmd?.taskState).toBe("form");
    expect(cmd?.waypoint).not.toBeNull();
  });

  it("assigns an approach waypoint for a short-range group facing a long-range enemy (1.35*Rg < d <= 1.55*Re)", () => {
    const sim = new ClientCombatSimulation("empty_void", { commandLayerEnabled: true });
    const [ally] = buildFleetFromSlots(
      [{ id: "blue-corvette", hullClass: "corvette" as const, groupId: 1 }],
      0,
      0,
      0,
    );
    const [enemy] = buildFleetFromSlots(
      [{ id: "red-missile-frigate", hullClass: "missile_frigate" as const, groupId: 1 }],
      1,
      0,
      Math.PI,
    );
    const groupMaxRange = Math.max(...ally.turrets.map((t) => t.weapon.range));
    const enemyMaxRange = Math.max(...enemy.turrets.map((t) => t.weapon.range));
    const dist = Math.min(enemyMaxRange * 1.45, Math.max(groupMaxRange * 1.45, enemyMaxRange));
    expect(dist).toBeGreaterThan(groupMaxRange * 1.35);
    expect(dist).toBeLessThanOrEqual(enemyMaxRange * 1.55);

    ally.pos = [0, 0];
    enemy.pos = [dist, 0];
    sim.addShip(ally);
    sim.addShip(enemy);

    const planner = new CommanderPlanner({ teams: [0] });
    planner.update(sim);
    const cmd = sim.getActiveTeamCommand(0, 1);
    expect(cmd?.taskState).toBe("form");
    expect(cmd?.waypoint).not.toBeNull();
  });
});
