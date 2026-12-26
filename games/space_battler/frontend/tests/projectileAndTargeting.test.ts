import { afterEach, describe, expect, it, vi } from "vitest";
import { VisualEffectsManager } from "../src/canvas/effects";
import { renderProjectileThreats } from "../src/canvas/projectileRenderer";
import { projectileAtPoint } from "../src/canvas/projectileSelection";
import { acquireMountTarget, inMountArc, mountPosition, slewTurret } from "../src/engine/fireControl";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { FLEET_PRESETS } from "../src/engine/fleetPresets";
import { capitalIntent } from "../src/engine/flightControl";
import { normalizeAngle } from "../src/engine/math2d";
import { prepareNavigationContext } from "../src/engine/navigationContext";
import { ProjectileEngine } from "../src/engine/projectileEngine";
import { SCENARIOS } from "../src/engine/scenarios";
import { findNavigationTarget } from "../src/engine/shipNavigationSystem";
import { HULL_PROFILES, projectileMaxHp } from "../src/engine/shipProfiles";
import { PROJECTILE_SOFT_CAP } from "../src/engine/shipWeaponSystem";
import { ClientCombatSimulation } from "../src/engine/simulation";
import {
  createSimulationSnapshotBuffer,
  packSimulationSnapshot,
} from "../src/engine/simulationWorkerProtocol";
import type { GroupOrder, HullClass, ProjectileState, ShipState, Vector2 } from "../src/types/combat";


const feedbackProjectile = {
  id: "torpedo",
  weaponType: "missile",
  ownerTeam: 0,
  pos: [100, 50],
  velocity: [100, 0],
  hp: 120,
  maxHp: 120,
} as ProjectileState;

afterEach(() => vi.restoreAllMocks());

describe("projectile feedback", () => {
  it("captures expired munitions with their respective decay durations and coasts them", () => {
    const effects = new VisualEffectsManager();
    const munitions = (["plasma", "railgun", "point_defense", "missile"] as const).map(
      (weaponType) =>
        ({ ...feedbackProjectile, id: weaponType, weaponType, lifetime: 0, weapon: {} }) as ProjectileState,
    );
    effects.captureExpiredProjectiles(munitions, []);
    expect(effects.expiredProjectiles.map((effect) => effect.maxDuration)).toEqual([
      0.4, 0.35, 0.25, 1.1,
    ]);
    effects.update(0.1);
    expect(effects.expiredProjectiles.map((effect) => effect.projectile.pos)).toEqual([
      [110, 50],
      [110, 50],
      [110, 50],
      [110, 50],
    ]);
    expect(munitions[0].pos).toEqual([100, 50]);
    effects.update(0.16);
    expect(effects.expiredProjectiles.map((effect) => effect.projectile.id)).toEqual([
      "plasma",
      "railgun",
      "missile",
    ]);
  });

  it("does not capture flak, active, destroyed, or unexpired projectiles", () => {
    const effects = new VisualEffectsManager();
    const base = { ...feedbackProjectile, weaponType: "point_defense", lifetime: 0, weapon: {} };
    const active = { ...base, id: "active" } as ProjectileState;
    effects.captureExpiredProjectiles(
      [
        active,
        { ...base, id: "flak", weapon: { flak: {} } } as ProjectileState,
        { ...base, id: "destroyed", hp: 0 } as ProjectileState,
        { ...base, id: "unexpired", lifetime: 1 } as ProjectileState,
      ],
      [active],
    );
    expect(effects.expiredProjectiles).toHaveLength(0);
  });

  it("emits damage smoke and sparks only for damaged missiles", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const healthy = new VisualEffectsManager();
    healthy.update(0.1, [], [feedbackProjectile]);
    expect(healthy.smokeParticles.some((particle) => particle.color === "#353035")).toBe(false);
    expect(healthy.sparkParticles).toHaveLength(0);

    const damaged = new VisualEffectsManager();
    damaged.update(0.1, [], [{ ...feedbackProjectile, hp: 60 }]);
    expect(damaged.smokeParticles.some((particle) => particle.color === "#353035")).toBe(true);
    expect(damaged.sparkParticles).toHaveLength(1);
    expect(damaged.sparkParticles[0].pos).toEqual([95, 50]);
  });

  it("draws warnings only from living enemy mounts actively targeting the projectile", () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      setLineDash: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    const mount = { currentTargetKind: "missile", currentTargetId: "torpedo", offset: [3, 4] };
    const enemy = {
      isAlive: true,
      team: 1,
      pos: [10, 20],
      heading: 0,
      turrets: [mount],
    } as unknown as ShipState;
    const friendly = { ...enemy, team: 0 };
    const dead = { ...enemy, isAlive: false };
    const otherTarget = {
      ...enemy,
      turrets: [{ ...mount, currentTargetKind: "ship" }],
    } as ShipState;

    renderProjectileThreats(ctx, feedbackProjectile, [friendly, dead, otherTarget], 1);
    expect(ctx.stroke).not.toHaveBeenCalled();
    renderProjectileThreats(ctx, feedbackProjectile, [friendly, dead, otherTarget, enemy], 1);
    expect(ctx.moveTo).toHaveBeenCalledWith(13, 24);
    expect(ctx.lineTo).toHaveBeenCalledWith(100, 50);
    expect(ctx.stroke).toHaveBeenCalledTimes(2);
  });
});

function selectionProjectile(
  id: string,
  x: number,
  overrides: Partial<ProjectileState> = {},
): ProjectileState {
  return {
    id,
    pos: [x, 0],
    weaponType: "missile",
    hp: 25,
    maxHp: 25,
    lifetime: 1,
    ...overrides,
  } as ProjectileState;
}

describe("projectile selection", () => {
  it("uses the nearest live guided projectile within 25 screen pixels at any zoom", () => {
    const shots = [
      selectionProjectile("far", 20),
      selectionProjectile("near", 12),
      selectionProjectile("dead", 1, { hp: 0 }),
      selectionProjectile("bolt", 2, { weaponType: "plasma" }),
    ];
    expect(projectileAtPoint(shots, 0, 0, 1, 1, false)).toBe("near");
    expect(projectileAtPoint(shots, 0, 0, 2, 2, false)).toBe("near");
    expect(projectileAtPoint(shots, 0, 0, 3, 3, false)).toBeNull();
  });

  it("preserves ship selection except for a direct projectile click", () => {
    expect(projectileAtPoint([selectionProjectile("shot", 9)], 0, 0, 1, 1, true)).toBeNull();
    expect(projectileAtPoint([selectionProjectile("shot", 8)], 0, 0, 1, 1, true)).toBe("shot");
    expect(
      projectileAtPoint([selectionProjectile("expired", 0, { lifetime: 0 })], 0, 0, 1, 1, false),
    ).toBeNull();
  });
});

describe("missile saturation", () => {
  function fixture(hullClass: HullClass, team = 1, id = "target") {
    const ship = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, 0, 0)[0];
    ship.id = `${team}_${id}`;
    ship.pos = team === 0 ? [0, 0] : [300, 0];
    ship.velocity = [0, 0];
    ship.maxSpeed = ship.turnRate = 0;
    return ship;
  }

  it.each([
    ["strike_craft", 2, false],
    ["strike_craft", 1, true],
    ["corvette", 6, false],
    ["corvette", 2, true],
    ["cruiser", 14, false],
  ] as const)("retargets saturated %s with %i missiles (heavy: %s)", (hull, count, heavy) => {
    const owner = fixture("missile_frigate", 0);
    const turret = owner.turrets[0];
    turret.weapon.projectileHp = heavy ? 120 : 25;
    const target = fixture(hull);
    const alternate = fixture(hull, 1, "alternate");
    alternate.pos = [350, 0];
    const missiles: ProjectileState[] = Array.from({ length: count }, (_, i) => ({
      id: `missile_${i}`,
      weaponType: "missile",
      weapon: turret.weapon,
      ownerId: owner.id,
      ownerTeam: 0,
      targetId: target.id,
      pos: [100, 0],
      velocity: [100, 0],
      lifetime: 5,
      hp: heavy ? 120 : 25,
      maxHp: heavy ? 120 : 25,
      damage: 10,
    }));
    turret.currentTargetId = target.id;
    turret.currentTargetKind = "ship";
    expect(
      acquireMountTarget(owner, turret, target, [target, alternate], missiles)?.target.id,
    ).toBe(alternate.id);
    expect(acquireMountTarget(owner, turret, target, [target], missiles)).toBeNull();
    missiles[0].hp = 0;
    expect(acquireMountTarget(owner, turret, target, [target], missiles)?.target.id).toBe(
      target.id,
    );
    missiles[0].hp = 25;
    missiles[0].lifetime = 0;
    expect(acquireMountTarget(owner, turret, target, [target], missiles)?.target.id).toBe(
      target.id,
    );
  });

  it.each(["battleship", "dreadnought"] as const)("has no count cap on healthy %s", (hull) => {
    const owner = fixture("missile_frigate", 0);
    const target = fixture(hull);
    const turret = owner.turrets[0];
    target.hullCurrent = turret.weapon.damage * 101;
    const locks = Array.from({ length: 100 }, () => ({
      targetId: target.id,
      weapon: turret.weapon,
    }));
    expect(acquireMountTarget(owner, turret, target, [target], [], locks)?.target.id).toBe(
      target.id,
    );
  });

  it("reserves lethal damage plus one insurance torpedo, then retargets", () => {
    const owner = fixture("cruiser", 0);
    const turret = owner.turrets.find((mount) => mount.weapon.weaponType === "missile");
    if (!turret) throw new Error("Cruiser requires a torpedo mount");
    turret.offset = [0, 0];
    turret.baseArc = [-Math.PI, Math.PI];
    const target = fixture("cruiser");
    target.shieldCurrent = target.armorCurrent = 0;
    target.hullCurrent = turret.weapon.damage * 0.5;
    const alternate = fixture("cruiser", 1, "alternate");
    alternate.pos = [400, 0];
    const locks: Array<{ targetId: string; weapon: typeof turret.weapon }> = [];
    for (let i = 0; i < 4; i++) {
      const solution = acquireMountTarget(owner, turret, target, [target, alternate], [], locks);
      expect(solution?.target.id).toBe(i < 2 ? target.id : alternate.id);
      if (!solution) throw new Error("Expected an eligible missile target");
      locks.push({ targetId: solution.target.id, weapon: turret.weapon });
    }
  });

  it("counts live payloads and reopens allocation after interception or fuel expiry", () => {
    const owner = fixture("missile_frigate", 0);
    const turret = owner.turrets[0];
    const target = fixture("battleship");
    target.shieldCurrent = target.armorCurrent = 0;
    target.hullCurrent = 20;
    const missiles: ProjectileState[] = Array.from({ length: 2 }, (_, i) => ({
      id: `incoming_${i}`,
      weaponType: "missile",
      weapon: turret.weapon,
      ownerId: owner.id,
      ownerTeam: 0,
      targetId: target.id,
      pos: [100, 0],
      velocity: [100, 0],
      lifetime: 5,
      hp: 120,
      maxHp: 120,
      damage: 30,
    }));
    expect(acquireMountTarget(owner, turret, target, [target], missiles)).toBeNull();
    missiles[0].hp = 0;
    expect(acquireMountTarget(owner, turret, target, [target], missiles)?.target.id).toBe(
      target.id,
    );
    missiles[0].hp = 120;
    missiles[0].lifetime = 0;
    expect(acquireMountTarget(owner, turret, target, [target], missiles)?.target.id).toBe(
      target.id,
    );
  });

  it("shares same-tick reservations across frigates and tubes", () => {
    const owners = [fixture("missile_frigate", 0, "one"), fixture("missile_frigate", 0, "two")];
    for (const owner of owners) {
      for (const turret of owner.turrets) {
        turret.offset = [0, 0];
        turret.currentLocalAngle = 0;
        turret.cooldownTimer = 0;
      }
    }
    const target = fixture("strike_craft");
    const alternate = fixture("corvette", 1, "alternate");
    alternate.pos = [350, 0];
    target.turrets = alternate.turrets = [];
    target.hullCurrent = 1;
    const sim = new ClientCombatSimulation();
    for (const ship of [...owners, target, alternate]) sim.addShip(ship);
    sim.update(1 / 60);
    expect(sim.projectiles.filter((p) => p.targetId === target.id)).toHaveLength(2);
    expect(sim.projectiles.filter((p) => p.targetId === alternate.id)).toHaveLength(6);
  });
});

function battleship(team = 0) {
  return buildFleetFromSlots(
    [{ id: "0", hullClass: "battleship", groupId: team + 1 }],
    team,
    0,
    0,
  )[0];
}

describe("predictive turret slewing", () => {
  it("pre-slews an off-arc broadside mount toward the active enemy without firing", () => {
    const ship = battleship();
    const enemy = battleship(1);
    enemy.pos = [500, -20];
    for (const combatant of [ship, enemy]) {
      combatant.maxSpeed = 0;
      combatant.turnRate = 0;
    }
    const turret = ship.turrets[1];
    ship.turrets = [turret];
    enemy.turrets = [];
    const initial = turret.currentLocalAngle;
    expect(inMountArc(ship, turret, enemy.pos)).toBe(false);
    const sim = new ClientCombatSimulation();
    sim.addShip(ship);
    sim.addShip(enemy);
    sim.update(1 / 60);
    expect(turret.currentLocalAngle).toBeGreaterThan(initial);
    expect(turret.currentLocalAngle - initial).toBeLessThanOrEqual(
      turret.trackingSpeed / 60 + 1e-9,
    );
    for (let i = 0; i < 300; i++) sim.update(1 / 60);
    expect(turret.currentLocalAngle).toBeCloseTo(turret.baseArc[1]);
    expect(turret.currentTargetId).toBeNull();
    expect(sim.projectiles).toHaveLength(0);
  });

  it("keeps the nearest rear sector boundary across the angle wrap", () => {
    const turret = battleship().turrets[1];
    slewTurret(turret, -Math.PI + 0.01, 10);
    expect(turret.currentLocalAngle).toBe(turret.baseArc[0]);
    slewTurret(turret, Math.PI - 0.01, 1 / 60);
    expect(turret.currentLocalAngle).toBe(turret.baseArc[0]);
  });

  it("takes the shortest permitted path without crossing sector limits", () => {
    const turret = battleship().turrets[0];
    turret.baseArc = [-2.5, 2.5];
    turret.currentLocalAngle = -2.4;
    slewTurret(turret, 2.4, 1 / 60);
    expect(turret.currentLocalAngle).toBeGreaterThan(-2.4);
    expect(turret.currentLocalAngle).toBeLessThanOrEqual(turret.baseArc[1]);
    turret.baseArc = [-Math.PI, Math.PI];
    turret.currentLocalAngle = Math.PI - 0.01;
    slewTurret(turret, -Math.PI + 0.01, 1);
    expect(turret.currentLocalAngle).toBeCloseTo(-Math.PI + 0.01);
  });
});

function guidanceShip(hullClass: HullClass, team: number, pos: Vector2) {
  const result = buildFleetFromSlots([{ id: "fixture", hullClass, groupId: 1 }], team, 0, 0)[0];
  result.pos = pos;
  result.maxSpeed = result.turnRate = 0;
  result.turrets = [];
  return result;
}

describe("guided ordnance", () => {
  it.each([false, true])("reacquires the closest forward hostile (heavy=%s)", (heavy) => {
    const weapon = heavy
      ? HULL_PROFILES.cruiser.turrets[1].weapon
      : HULL_PROFILES.missile_frigate.turrets[0].weapon;
    const projectile: ProjectileState = {
      id: "guided",
      weaponType: "missile",
      weapon: { ...weapon },
      damage: weapon.damage,
      ownerId: "owner",
      ownerTeam: 0,
      pos: [0, 0],
      velocity: [360, 0],
      lifetime: 5,
      targetId: "destroyed",
      hp: projectileMaxHp(weapon),
      maxHp: projectileMaxHp(weapon),
    };
    const sim = new ClientCombatSimulation();
    const closest = guidanceShip("battleship", 1, [600, 200]);
    const outside = guidanceShip("cruiser", 1, [200, 200]);
    const behind = guidanceShip("corvette", 1, [-200, 0]);
    const friendly = guidanceShip("cruiser", 0, [100, 0]);
    for (const candidate of [closest, outside, behind, friendly]) sim.addShip(candidate);
    sim.projectiles.push(projectile);
    sim.update(1 / 60);
    expect(projectile.targetId).toBe(closest.id);
    expect(Math.atan2(projectile.velocity[1], projectile.velocity[0])).toBeCloseTo(
      (heavy ? 0.8 : 2.5) / 60,
    );
    expect(Math.hypot(...projectile.velocity)).toBeCloseTo(360);
  });

  it("launches two central missiles and two flanking missiles", () => {
    const owner = buildFleetFromSlots(
      [{ id: "fixture", hullClass: "missile_frigate", groupId: 1 }],
      0,
      0,
      0,
    )[0];
    owner.pos = [0, 0];
    owner.maxSpeed = owner.turnRate = 0;
    for (const mount of owner.turrets) mount.cooldownTimer = 0;
    const target = guidanceShip("battleship", 1, [1000, 0]);
    const sim = new ClientCombatSimulation();
    sim.addShip(owner);
    sim.addShip(target);
    const launchAngles: number[] = [];
    sim.onProjectileFire = () => {
      const p = sim.projectiles[sim.projectiles.length - 1];
      const bearing = Math.atan2(target.pos[1] - p.pos[1], target.pos[0] - p.pos[0]);
      launchAngles.push(normalizeAngle(Math.atan2(p.velocity[1], p.velocity[0]) - bearing));
    };
    sim.update(1 / 60);
    expect(sim.projectiles).toHaveLength(4);
    for (const [index, degrees] of [5, -5, 30, -30].entries())
      expect(launchAngles[index]).toBeCloseTo((degrees * Math.PI) / 180);
    const angles = sim.projectiles.map((p) => Math.atan2(p.velocity[1], p.velocity[0]));
    expect(angles[0]).toBeGreaterThan(0);
    expect(angles[1]).toBeLessThan(0);
    expect(angles[2]).toBeGreaterThan(0.35);
    expect(angles[3]).toBeLessThan(-0.35);
    expect(sim.projectiles.every((p) => p.maxHp === 18)).toBe(true);
    const flanking = sim.projectiles.slice(2);
    for (let tick = 0; tick < 15; tick++) sim.update(1 / 60);
    expect(flanking[0].pos[1]).toBeGreaterThan(owner.turrets[2].offset[1]);
    expect(flanking[1].pos[1]).toBeLessThan(owner.turrets[3].offset[1]);
    expect(Math.abs(Math.atan2(flanking[0].velocity[1], flanking[0].velocity[0]))).toBeLessThan(
      0.1,
    );
    expect(Math.abs(Math.atan2(flanking[1].velocity[1], flanking[1].velocity[0]))).toBeLessThan(
      0.1,
    );
  });
});

describe("expanded fleet doctrine", () => {
  it.each([false, true])("jinks at full speed across incoming missiles (heavy=%s)", (heavy) => {
    const owner = guidanceShip("missile_frigate", 0, [0, 0]);
    owner.maxSpeed = HULL_PROFILES.missile_frigate.speed;
    const target = guidanceShip("battleship", 1, [1600, 0]);
    const weapon = heavy
      ? HULL_PROFILES.cruiser.turrets[1].weapon
      : HULL_PROFILES.missile_frigate.turrets[0].weapon;
    const missile: ProjectileState = {
      id: "incoming",
      weaponType: "missile",
      weapon,
      damage: weapon.damage,
      ownerId: target.id,
      ownerTeam: 1,
      pos: [400, 400],
      velocity: [-200, -200],
      lifetime: 3,
      targetId: owner.id,
      hp: projectileMaxHp(weapon),
      maxHp: projectileMaxHp(weapon),
    };
    const intent = capitalIntent(
      owner,
      target,
      [owner, target],
      {
        groupId: 1,
        priority: "nearest",
        stance: "optimal_range",
      },
      0,
      [missile],
    );
    expect(intent.rangePhase).toBe("engage");
    expect(intent.evadingOrdnance).toBe(true);
    expect(Math.hypot(...intent.velocity)).toBeCloseTo(owner.maxSpeed);
    expect(
      intent.velocity[0] * missile.velocity[0] + intent.velocity[1] * missile.velocity[1],
    ).toBeCloseTo(0);
  });

  it.each(["friendly", "receding", "distant", "miss", "dead", "expired", "short fuel"])(
    "keeps its normal course for a %s missile",
    (condition) => {
      const owner = guidanceShip("missile_frigate", 0, [0, 0]);
      owner.maxSpeed = HULL_PROFILES.missile_frigate.speed;
      const target = guidanceShip("battleship", 1, [1600, 0]);
      const weapon = HULL_PROFILES.missile_frigate.turrets[0].weapon;
      const missile: ProjectileState = {
        id: "incoming",
        weaponType: "missile",
        weapon,
        damage: weapon.damage,
        ownerId: target.id,
        ownerTeam: condition === "friendly" ? 0 : 1,
        pos: [condition === "distant" ? 601 : 600, condition === "miss" ? 200 : 0],
        velocity: [condition === "receding" ? 300 : -300, 0],
        lifetime: condition === "expired" ? 0 : condition === "short fuel" ? 1 : 3,
        targetId: owner.id,
        hp: condition === "dead" ? 0 : 18,
        maxHp: 18,
      };
      const order = { groupId: 1, priority: "nearest", stance: "optimal_range" } as const;
      const normal = capitalIntent(owner, target, [owner, target], order);
      const intent = capitalIntent(owner, target, [owner, target], order, 0, [missile]);
      expect(intent.evadingOrdnance).not.toBe(true);
      expect(intent.velocity).toEqual(normal.velocity);
    },
  );

  it.each(["dreadnought", "battleship", "cruiser"] as const)(
    "approaches bow-first with %s",
    (hull) => {
      const owner = guidanceShip(hull, 0, [0, 0]);
      const target = guidanceShip("battleship", 1, [1600, 0]);
      const intent = capitalIntent(owner, target, [owner, target], {
        groupId: 1,
        priority: "nearest",
        stance: "optimal_range",
      });
      expect(intent.heading).toBeCloseTo(0);
    },
  );

  it("covers all 36 ordered matchups and prices curated fleets correctly", () => {
    expect(SCENARIOS.filter((scenario) => scenario.tags.includes("golden"))).toHaveLength(36);
    for (const id of ["ironclad_line", "missile_wall"]) {
      const preset = FLEET_PRESETS.find((entry) => entry.id === id)!;
      expect(preset.budget).toBe(
        preset.composition.reduce(
          (sum, entry) => sum + HULL_PROFILES[entry.hullClass].cost * entry.count,
          0,
        ),
      );
    }
  });
});

const STEP = 1 / 60;

function pdShip(hullClass: HullClass, team = 0, pos: Vector2 = [0, 0]): ShipState {
  const result = buildFleetFromSlots([{ id: "fixture", hullClass, groupId: 1 }], team, 0, 0)[0];
  result.pos = pos;
  result.maxSpeed = result.turnRate = result.shieldRegen = 0;
  return result;
}

function pdMissile(id = "torpedo", pos: Vector2 = [200, 0], heavy = true): ProjectileState {
  const weapon = { ...HULL_PROFILES.cruiser.turrets[1].weapon, projectileHp: heavy ? 120 : 25 };
  return {
    id,
    weaponType: "missile",
    weapon,
    damage: weapon.damage,
    ownerId: "enemy",
    ownerTeam: 1,
    pos,
    velocity: [-100, 0],
    lifetime: 8,
    targetId: null,
    hp: projectileMaxHp(weapon),
    maxHp: projectileMaxHp(weapon),
  };
}

function shell(defender: ShipState, id: string, pos: Vector2): ProjectileState {
  const weapon = structuredClone(defender.turrets[0].weapon);
  return {
    id,
    weaponType: weapon.weaponType,
    weapon,
    damage: weapon.damage,
    ownerId: defender.id,
    ownerTeam: defender.team,
    pos: [...pos],
    velocity: [0, 0],
    lifetime: STEP,
    targetId: null,
    hp: 25,
    maxHp: 25,
  };
}

function defense(mode: "flak" | "rotary" | "laser"): ShipState {
  const result = pdShip("corvette");
  result.turrets = [result.turrets[0]];
  const mount = result.turrets[0];
  mount.offset = [0, 0];
  if (mode !== "flak") mount.weapon.flak = undefined;
  if (mode === "rotary") mount.weapon.damage = 15;
  if (mode === "laser") {
    mount.weapon.projectileSpeed = 0;
    mount.weapon.damage = 110;
  }
  return result;
}

function simulation(...ships: ShipState[]): ClientCombatSimulation {
  const sim = new ClientCombatSimulation();
  for (const s of ships) sim.addShip(s);
  return sim;
}

function advance(sim: ClientCombatSimulation, frames: number): void {
  for (let i = 0; i < frames; i++) sim.update(STEP);
}

describe("shared heavy torpedo durability", () => {
  it("gives flak a small deterministic angular spread without changing shell speed", () => {
    const defender = defense("flak");
    const target = pdShip("battleship", 1, [300, 0]);
    target.turrets = [];
    const sim = simulation(defender, target);
    sim.update(STEP);
    const shot = sim.projectiles.find((projectile) => projectile.ownerId === defender.id);
    expect(shot).toBeDefined();
    const [x, y] = shot?.velocity ?? [0, 0];
    expect(Math.atan2(y, x)).toBeCloseTo(Math.sin(12.9898) * 0.035);
    expect(Math.hypot(x, y)).toBeCloseTo(defender.turrets[0].weapon.projectileSpeed);
  });

  it("spawns a heavy torpedo with 120 current and maximum HP", () => {
    const owner = pdShip("cruiser");
    owner.turrets = [owner.turrets[1]];
    const target = pdShip("battleship", 1, [1000, 0]);
    target.turrets = [];
    const sim = simulation(owner, target);
    sim.update(STEP);
    expect(sim.projectiles).toHaveLength(1);
    expect(sim.projectiles[0]).toMatchObject({ hp: 120, maxHp: 120 });
  });

  it("requires seven direct 18-damage flak blasts for every torpedo ID, counting one interception", () => {
    const defender = defense("flak");
    const sim = simulation();
    const torpedoes = Array.from({ length: 20 }, (_, i) => pdMissile(`proj_${i + 1}`, [0, 0]));
    torpedoes.forEach((torpedo) => {
      torpedo.velocity = [0, 0];
    });
    sim.projectiles = [...torpedoes];
    for (let blast = 1; blast <= 6; blast++) {
      sim.projectiles.push(shell(defender, `blast_${blast}`, [0, 0]));
      sim.update(STEP);
      expect(torpedoes.every((torpedo) => torpedo.hp === 120 - 18 * blast)).toBe(true);
      expect(sim.stats[0].missilesIntercepted).toBe(0);
    }
    sim.projectiles.push(shell(defender, "lethal", [0, 0]), shell(defender, "extra", [0, 0]));
    sim.update(STEP);
    expect(torpedoes.every((torpedo) => torpedo.hp === 0 && torpedo.lifetime === 0)).toBe(true);
    expect(sim.projectiles).toEqual([]);
    expect(sim.stats[0].missilesIntercepted).toBe(torpedoes.length);
    expect(sim.combatLog).toHaveLength(torpedoes.length);
  });

  it("sweeps rotary bullets into torpedoes for 15 damage per hit and consumes the bullets", () => {
    const defender = defense("rotary");
    const torpedo = pdMissile();
    const sim = simulation();
    sim.projectiles = [torpedo];
    for (let hit = 1; hit <= 8; hit++) {
      const bullet = shell(defender, `bullet_${hit}`, [torpedo.pos[0] - 20, 0]);
      bullet.velocity = [2400, 0];
      sim.projectiles.push(bullet);
      sim.update(STEP);
      expect(torpedo.hp).toBe(Math.max(0, 120 - hit * 15));
      expect(bullet.hp).toBe(0);
      expect(sim.projectiles.includes(bullet)).toBe(false);
      expect(sim.stats[0].missilesIntercepted).toBe(hit === 8 ? 1 : 0);
    }
    expect(sim.projectiles).toEqual([]);
  });

  it("shares damage across flak, rotary hits and continuous laser contact", () => {
    const flak = defense("flak");
    const rotary = defense("rotary");
    const laser = defense("laser");
    const torpedo = pdMissile("mixed", [300, 0]);
    const sim = simulation();
    sim.projectiles = [torpedo, shell(flak, "flak", torpedo.pos)];
    sim.update(STEP);
    expect(torpedo.hp).toBe(102);
    sim.projectiles.push(shell(rotary, "rotary", torpedo.pos));
    sim.update(STEP);
    expect(torpedo.hp).toBe(87);
    sim.addShip(laser);
    advance(sim, 30);
    expect(torpedo.hp).toBeCloseTo(32);
    expect(torpedo.maxHp).toBe(120);
    expect(sim.stats[0].missilesIntercepted).toBe(0);
    advance(sim, 18);
    expect(torpedo.hp).toBe(0);
    expect(sim.projectiles).toEqual([]);
    expect(sim.stats[0].missilesIntercepted).toBe(1);
  });

  it("delivers exactly 110 laser DPS and retains damage across lost contact and target switches", () => {
    const laser = defense("laser");
    const torpedo = pdMissile("first", [300, 0]);
    const other = pdMissile("second", [600, 0]);
    const sim = simulation(laser);
    sim.projectiles = [torpedo, other];
    advance(sim, 30);
    expect(torpedo.hp).toBeCloseTo(65);
    expect(other.hp).toBe(120);
    torpedo.pos = [600, 0];
    other.pos = [300, 0];
    advance(sim, 12);
    expect(torpedo.hp).toBeCloseTo(65);
    expect(other.hp).toBeCloseTo(98);
    torpedo.pos = [250, 0];
    other.pos = [600, 0];
    advance(sim, 30);
    expect(torpedo.hp).toBeCloseTo(10);
    expect(other.hp).toBeCloseTo(98);
    advance(sim, 6);
    expect(torpedo.hp).toBe(0);
    expect(sim.projectiles).toEqual([other]);
    expect(sim.stats[0].missilesIntercepted).toBe(1);
  });

  it("does not apply laser contact damage while the mount is unaligned", () => {
    const laser = defense("laser");
    laser.turrets[0].trackingSpeed = 0;
    laser.turrets[0].currentLocalAngle = Math.PI;
    const torpedo = pdMissile("unaligned", [300, 0]);
    const sim = simulation(laser);
    sim.projectiles = [torpedo];
    advance(sim, 30);
    expect(torpedo.hp).toBe(120);
    expect(sim.stats[0].missilesIntercepted).toBe(0);
  });

  it("counts simultaneous lethal laser contacts only once", () => {
    const first = defense("laser");
    const second = defense("laser");
    second.id = "second_defender";
    second.pos = [0, 80];
    second.turrets[0].currentLocalAngle = -Math.atan2(80, 300);
    const torpedo = pdMissile("shared", [300, 0]);
    torpedo.hp = 1;
    const sim = simulation(first, second);
    sim.projectiles = [torpedo];
    sim.update(STEP);
    expect(torpedo.hp).toBe(0);
    expect(sim.projectiles).toEqual([]);
    expect(sim.stats[0].missilesIntercepted).toBe(1);
    expect(sim.combatLog).toHaveLength(1);
  });
});

describe("defensive target priority matrix", () => {
  it("makes flak switch from torpedoes to nearby fighters, then light missiles, then torpedoes", () => {
    const flak = defense("flak");
    const fighter = pdShip("strike_craft", 1, [340, 0]);
    const heavy = pdMissile("heavy", [150, 0]);
    const light = pdMissile("light", [250, 0], false);
    const mount = flak.turrets[0];
    mount.currentTargetId = heavy.id;
    mount.currentTargetKind = "missile";
    const acquire = () => acquireMountTarget(flak, mount, fighter, [flak, fighter], [heavy, light]);
    expect(acquire()?.target).toBe(fighter);
    fighter.pos = [350, 0];
    expect(acquire()?.target).toBe(light);
    light.hp = 0;
    expect(acquire()?.target).toBe(heavy);
    heavy.velocity = [100, 0];
    expect(acquire()?.target).toBe(fighter);
  });

  it("makes rotary prioritize a capital-bound torpedo strictly inside defended.size + 300u, then ingress, then light missiles", () => {
    const rotary = defense("rotary");
    const capital = pdShip("battleship");
    rotary.flagshipId = capital.id;
    const fighter = pdShip("strike_craft", 1, [150, 50]);
    fighter.velocity = [-100, 0];
    const urgentBoundary = capital.size + 300;
    const heavy = pdMissile("heavy", [urgentBoundary - 1, 0]);
    const light = pdMissile("light", [100, 0], false);
    const mount = rotary.turrets[0];
    mount.currentTargetId = fighter.id;
    mount.currentTargetKind = "ship";
    const acquire = () =>
      acquireMountTarget(rotary, mount, fighter, [rotary, capital, fighter], [heavy, light]);
    expect(acquire()?.target).toBe(heavy);
    heavy.pos = [urgentBoundary, 0];
    expect(acquire()?.target).toBe(fighter);
    fighter.velocity = [100, 0];
    expect(acquire()?.target).toBe(light);
  });

  it("measures urgent torpedo range from the defended capital rather than the rotary muzzle", () => {
    const rotary = defense("rotary");
    rotary.pos = [150, 0];
    const capital = pdShip("cruiser");
    const fighter = pdShip("strike_craft", 1, [200, 50]);
    fighter.velocity = [-100, 0];
    const heavy = pdMissile("heavy", [400, 0]);
    const acquire = () =>
      acquireMountTarget(rotary, rotary.turrets[0], fighter, [rotary, capital, fighter], [heavy]);
    expect(acquire()?.target).toBe(fighter);
    heavy.pos = [290, 0];
    expect(acquire()?.target).toBe(heavy);
  });

  it("uses closest inbound threat for laser PD and immediately switches to a nearer threat", () => {
    const laser = defense("laser");
    const fighter = pdShip("strike_craft", 1, [100, 50]);
    fighter.hullCurrent = 1;
    fighter.armorCurrent = fighter.shieldCurrent = 0;
    const heavy = pdMissile("heavy", [300, 0]);
    const light = pdMissile("light", [200, 0], false);
    const outgoing = pdMissile("outgoing", [50, 0]);
    outgoing.velocity = [100, 0];
    const mount = laser.turrets[0];
    mount.currentTargetId = heavy.id;
    mount.currentTargetKind = "missile";
    const acquire = () =>
      acquireMountTarget(laser, mount, fighter, [laser, fighter], [heavy, light, outgoing]);
    expect(acquire()?.target).toBe(light);
    light.lifetime = 0;
    expect(acquire()?.target).toBe(heavy);
    heavy.pos = [mountPosition(laser, mount)[0] + mount.weapon.range + 1, 0];
    expect(acquire()?.target).toBe(fighter);
  });
});

const priorityOrder: GroupOrder = { groupId: 1, priority: "capitals", stance: "optimal_range" };

function priorityFixture(id: string, hullClass: HullClass, team: number, pos: Vector2) {
  const ship = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, 0, 0)[0];
  ship.id = id;
  ship.pos = pos;
  ship.velocity = [0, 0];
  ship.maxSpeed = ship.turnRate = ship.shieldRegen = 0;
  return ship;
}

describe("capital navigation target priority", () => {
  it("preserves input priorityOrder on equal scores without reordering candidates", () => {
    const ship = priorityFixture("owner", "carrier", 0, [0, 0]);
    const first = priorityFixture("z-first", "carrier", 1, [500, 0]);
    const second = priorityFixture("a-second", "carrier", 1, [-500, 0]);
    const ships = [ship, first, second];
    expect(findNavigationTarget(ship, priorityOrder, ships)).toBe(first);
    expect(ships).toEqual([ship, first, second]);
    expect(findNavigationTarget(ship, priorityOrder, [ship, second, first])).toBe(second);
  });

  it.each([false, true])(
    "preserves equal-score priorityOrder across interleaved enemy teams (cached: %s)",
    (cached) => {
      const ship = priorityFixture("owner", "carrier", 0, [0, 0]);
      const ally = priorityFixture("ally", "carrier", 0, [100, 0]);
      const first = priorityFixture("z-first", "carrier", 2, [500, 0]);
      const second = priorityFixture("a-second", "carrier", 1, [-500, 0]);
      for (const enemies of [
        [first, second],
        [second, first],
      ]) {
        const ships = [ship, enemies[0], ally, enemies[1]];
        if (cached) prepareNavigationContext(ships);
        expect(findNavigationTarget(ship, priorityOrder, ships)).toBe(enemies[0]);
        expect(ships).toEqual([ship, enemies[0], ally, enemies[1]]);
      }
    },
  );

  it("checks current enemy eligibility after preparing the navigation context", () => {
    const ship = priorityFixture("owner", "carrier", 0, [0, 0]);
    const docked = priorityFixture("docked", "carrier", 1, [100, 0]);
    const dead = priorityFixture("dead", "carrier", 1, [200, 0]);
    const debris = priorityFixture("debris", "carrier", 1, [300, 0]);
    const fallback = priorityFixture("fallback", "corvette", 1, [400, 0]);
    docked.isDocked = true;
    const ships = [ship, docked, dead, debris, fallback];
    prepareNavigationContext(ships);
    dead.isAlive = false;
    debris.isDebris = true;
    expect(findNavigationTarget(ship, priorityOrder, ships)).toBe(fallback);
    docked.isDocked = false;
    expect(findNavigationTarget(ship, priorityOrder, ships)).toBe(docked);
  });

  it("uses lexical ID ties for local corvette hunting instead of fleet order", () => {
    const ship = priorityFixture("owner", "corvette", 0, [0, 0]);
    const first = priorityFixture("z-gunboat", "corvette", 1, [300, 0]);
    const second = priorityFixture("a-gunboat", "corvette", 1, [-300, 0]);
    expect(findNavigationTarget(ship, priorityOrder, [ship, first, second])).toBe(second);
  });

  it("falls back to a noncapital when no eligible capital exists", () => {
    const ship = priorityFixture("owner", "carrier", 0, [0, 0]);
    const docked = priorityFixture("docked", "carrier", 1, [100, 0]);
    docked.isDocked = true;
    const gunboat = priorityFixture("gunboat", "corvette", 1, [300, 0]);
    expect(findNavigationTarget(ship, priorityOrder, [ship, docked, gunboat])).toBe(gunboat);
  });

  it.each(["dreadnought", "battleship", "cruiser"] as const)(
    "%s abandons a focused 2000u carrier for nearby hostile dreadnoughts",
    (hullClass) => {
      const ship = priorityFixture("owner", hullClass, 0, [0, 0]);
      const carrier = priorityFixture("carrier", "carrier", 1, [2000, 0]);
      const threats = [
        priorityFixture("near", "dreadnought", 1, [650, 0]),
        priorityFixture("other", "dreadnought", 1, [750, 100]),
      ];
      const peers = Array.from({ length: 2 }, (_, index) => {
        const peer = priorityFixture(`peer_${index}`, hullClass, 0, [-200, index * 200]);
        peer.navigationTargetId = carrier.id;
        return peer;
      });
      ship.maneuverTargetId = carrier.id;
      const mainGun = ship.turrets.find(
        (mount) => mount.isSpinalGimbal || mount.weapon.weaponType === "missile",
      );
      if (mainGun) {
        mainGun.currentTargetId = carrier.id;
        mainGun.lastFiredTime = 1;
      }
      expect(
        findNavigationTarget(ship, priorityOrder, [ship, carrier, ...threats, ...peers], carrier.id)?.id,
      ).toBe("near");
    },
  );

  it("does not bypass a saturated hostile front line to chase a damaged rear anchor", () => {
    const ship = priorityFixture("owner", "dreadnought", 0, [0, 0]);
    const carrier = priorityFixture("carrier", "carrier", 1, [2000, 0]);
    carrier.shieldCurrent = carrier.armorCurrent = 0;
    carrier.hullCurrent = 1;
    const threat = priorityFixture("threat", "dreadnought", 1, [700, 0]);
    const peers = Array.from({ length: 6 }, (_, index) => {
      const peer = priorityFixture(`peer_${index}`, "dreadnought", 0, [-200, 0]);
      peer.navigationTargetId = threat.id;
      return peer;
    });
    expect(findNavigationTarget(ship, priorityOrder, [ship, carrier, threat, ...peers], carrier.id)).toBe(
      threat,
    );
  });

  it("holds its target through small distance changes but switches for a decisive local threat", () => {
    const ship = priorityFixture("owner", "dreadnought", 0, [0, 0]);
    const previous = priorityFixture("previous", "dreadnought", 1, [900, 0]);
    const challenger = priorityFixture("challenger", "dreadnought", 1, [600, 0]);
    for (let tick = 0; tick < 240; tick++) {
      challenger.pos = [600 + (tick % 2) * 30, 0];
      expect(findNavigationTarget(ship, priorityOrder, [ship, previous, challenger], previous.id)).toBe(
        previous,
      );
    }
    previous.pos = [2000, 0];
    expect(findNavigationTarget(ship, priorityOrder, [ship, previous, challenger], previous.id)).toBe(
      challenger,
    );
  });
});

describe("opportunistic mount side targets", () => {
  it.each(["out of range", "outside mount arc"] as const)(
    "fires broadside at a wounded escort when the primary is %s without changing navigation",
    (reason) => {
      const ship = priorityFixture("owner", "dreadnought", 0, [0, 0]);
      const primary = priorityFixture(
        "primary",
        "carrier",
        1,
        reason === "out of range" ? [0, -2000] : [700, 0],
      );
      const wounded = priorityFixture("wounded", "corvette", 1, [-4, -500]);
      wounded.shieldCurrent = wounded.armorCurrent = 0;
      wounded.hullCurrent = 80;
      const healthy = priorityFixture("healthy", "corvette", 1, [-4, -350]);
      const turret = ship.turrets[1];
      ship.turrets = [turret];
      primary.turrets = wounded.turrets = healthy.turrets = [];
      ship.navigationTargetId = primary.id;
      const ships = [ship, primary, wounded, healthy];
      expect(acquireMountTarget(ship, turret, primary, ships, [])?.target.id).toBe(wounded.id);
      expect(turret.sideTargetId).toBe(wounded.id);
      expect(ship.navigationTargetId).toBe(primary.id);
      const sim = new ClientCombatSimulation();
      for (const combatant of ships) sim.addShip(combatant);
      sim.update(1 / 60);
      expect(turret.currentTargetId).toBe(wounded.id);
      expect(turret.lastFiredTime).toBeDefined();
      expect(sim.projectiles.some((projectile) => projectile.ownerId === ship.id)).toBe(true);
      expect(ship.navigationTargetId).toBe(primary.id);
      expect(ship.heading).toBe(0);
      expect(ship.pos).toEqual([0, 0]);
      wounded.isAlive = healthy.isAlive = false;
      expect(acquireMountTarget(ship, turret, primary, ships, [])).toBeNull();
      expect(turret.sideTargetId).toBeUndefined();
    },
  );

  it("never adopts a torpedo side target as the navigation course on the next tick", () => {
    const ship = priorityFixture("owner", "cruiser", 0, [0, 0]);
    const primary = priorityFixture("primary", "carrier", 1, [0, 1000]);
    const side = priorityFixture("side", "carrier", 1, [1000, 0]);
    const turret = ship.turrets[1];
    turret.currentTargetId = side.id;
    turret.lastFiredTime = 1;
    expect(acquireMountTarget(ship, turret, primary, [ship, primary, side], [])?.target.id).toBe(
      side.id,
    );
    expect(turret.sideTargetId).toBe(side.id);
    expect(findNavigationTarget(ship, priorityOrder, [ship, primary, side], primary.id)).toBe(primary);
  });
});

describe("missile spatial grid", () => {
  it("preserves ascending index tie-breaking for rotary PD and catches flak splashes across cell boundaries", () => {
    const intercepted: string[] = [];
    const engine = new ProjectileEngine({
      applyShipDamage: () => {},
      onMissileIntercept: (projectile) => intercepted.push(projectile.id),
      onDetonate: () => {},
      onFlakAudio: () => {},
    });
    const makeMissile = (id: string, pos: Vector2): ProjectileState => ({
      id,
      weaponType: "missile",
      weapon: {
        id: "m",
        name: "Missile",
        weaponType: "missile",
        damage: 10,
        range: 1000,
        cooldown: 1,
        projectileSpeed: 0,
        projectileHp: 120,
        hitRadius: 5,
        shieldMultiplier: 1,
        armorMultiplier: 1,
        hullMultiplier: 1,
        arc: Math.PI,
      },
      ownerId: "e1",
      ownerTeam: 1,
      targetId: null,
      pos,
      velocity: [0, 0],
      lifetime: 5,
      hp: 15,
      maxHp: 120,
      damage: 10,
    });
    const first = makeMissile("m_first", [510, 0]);
    const second = makeMissile("m_second", [510, 0]);
    const acrossCell = makeMissile("m_across", [518, 100]);
    const rotaryPd: ProjectileState = {
      id: "pd",
      weaponType: "point_defense",
      weapon: {
        id: "pd_w",
        name: "Rotary PD",
        weaponType: "point_defense",
        damage: 5,
        range: 300,
        cooldown: 0.1,
        projectileSpeed: 600,
        shieldMultiplier: 1,
        armorMultiplier: 1,
        hullMultiplier: 1,
        arc: Math.PI,
      },
      ownerId: "b1",
      ownerTeam: 0,
      targetId: null,
      pos: [510, 0],
      velocity: [0, 0],
      lifetime: 1,
      hp: 1,
      maxHp: 1,
      damage: 5,
    };
    const flakBurst: ProjectileState = {
      id: "flak",
      weaponType: "point_defense",
      weapon: {
        id: "flak_w",
        name: "Flak",
        weaponType: "point_defense",
        damage: 5,
        range: 300,
        cooldown: 0.5,
        projectileSpeed: 0,
        shieldMultiplier: 1,
        armorMultiplier: 1,
        hullMultiplier: 1,
        arc: Math.PI,
        flak: { triggerRadius: 15, blastRadius: 30, missileDamage: 20 },
      },
      ownerId: "b2",
      ownerTeam: 0,
      targetId: null,
      pos: [508, 100],
      velocity: [0, 0],
      lifetime: 0.01,
      hp: 1,
      maxHp: 1,
      damage: 5,
    };
    engine.projectiles = [first, second, acrossCell, rotaryPd, flakBurst];
    engine.updateProjectiles(1 / 60, [], new Map());
    expect(intercepted).toEqual(["m_first", "m_across"]);
    expect(second.hp).toBe(15);
  });
});

describe("projectile soft cap", () => {
  it("recycles oldest non-missile projectile at PROJECTILE_SOFT_CAP and never overflows snapshot pack", () => {
    const sim = new ClientCombatSimulation("empty_void");
    const attacker = buildFleetFromSlots([{ id: "atk", hullClass: "corvette", groupId: 1 }], 0, 0, 0)[0];
    attacker.id = "atk";
    attacker.pos = [0, 0];
    attacker.heading = 0;
    const target = buildFleetFromSlots([{ id: "tgt", hullClass: "cruiser", groupId: 1 }], 1, 0, 0)[0];
    target.id = "tgt";
    target.pos = [400, 0];
    target.turrets = [];
    sim.addShip(attacker);
    sim.addShip(target);

    const turret = attacker.turrets.find((t) => t.weapon.projectileSpeed > 0);
    if (!turret) throw new Error("Expected a projectile turret on corvette");
    turret.offset = [0, 0];
    turret.baseArc = [-Math.PI, Math.PI];
    turret.currentLocalAngle = 0;
    turret.cooldownTimer = 0;

    // Seed PROJECTILE_SOFT_CAP projectiles: oldest is a missile, second-oldest is a plasma bolt.
    const missileSeed: ProjectileState = {
      id: "seed_missile_0",
      weaponType: "missile",
      weapon: { ...turret.weapon, weaponType: "missile" },
      damage: 10,
      ownerId: attacker.id,
      ownerTeam: 0,
      pos: [100, 100],
      velocity: [10, 0],
      lifetime: 5,
      targetId: target.id,
      hp: 25,
      maxHp: 25,
    };
    sim.projectiles.push(missileSeed);
    for (let i = 1; i < PROJECTILE_SOFT_CAP; i++) {
      sim.projectiles.push({
        id: `seed_bolt_${i}`,
        weaponType: "plasma",
        weapon: turret.weapon,
        damage: 5,
        ownerId: attacker.id,
        ownerTeam: 0,
        pos: [100, 200],
        velocity: [10, 0],
        lifetime: 5,
        targetId: target.id,
        hp: 1,
        maxHp: 1,
      });
    }
    expect(sim.projectiles).toHaveLength(PROJECTILE_SOFT_CAP);

    // Firing one more should recycle seed_bolt_1 (oldest non-missile), preserving seed_missile_0.
    sim.update(1 / 60);
    expect(sim.projectiles.length).toBeLessThanOrEqual(PROJECTILE_SOFT_CAP);
    expect(sim.projectiles.some((p) => p.id === "seed_missile_0")).toBe(true);
    expect(sim.projectiles.some((p) => p.id === "seed_bolt_1")).toBe(false);

    // Snapshot packing must never throw RangeError.
    const buffer = createSimulationSnapshotBuffer();
    expect(() => packSimulationSnapshot(sim, buffer)).not.toThrow();
  });
});
