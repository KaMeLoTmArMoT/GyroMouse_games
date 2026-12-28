import { afterEach, describe, expect, it, vi } from "vitest";
import { VisualEffectsManager } from "../src/canvas/effects";
import { renderMapObstacles } from "../src/canvas/obstacleRenderer";
import {
  ARENA_RADIUS,
  activeArenaRadius,
  applyArenaRadiation,
  arenaVelocity,
  radiationIntensity,
} from "../src/engine/arenaBoundary";
import {
  BATTLE_MAPS,
  createMapObstacles,
  resolveMapContacts,
  updateMapObstacles,
} from "../src/engine/battleMaps";
import { BeamLaserSystem } from "../src/engine/beamLaserSystem";
import { CombatTelemetry } from "../src/engine/combatTelemetry";
import * as fireControl from "../src/engine/fireControl";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { carrierStandoffVelocity } from "../src/engine/flightControl";
import { normalizeAngle, vecDistance } from "../src/engine/math2d";
import { obstacleCourseCorrection } from "../src/engine/obstacleNavigation";
import { ProjectileEngine } from "../src/engine/projectileEngine";
import { updateShipNavigation } from "../src/engine/shipNavigationSystem";
import { ClientCombatSimulation } from "../src/engine/simulation";
import type {
  HullClass,
  ProjectileState,
  ShipState,
  Vector2,
  WeaponType,
} from "../src/types/combat";

function vessel(hullClass: HullClass = "strike_craft", team = 0, id = "returner"): ShipState {
  const ship = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, 0, 0)[0];
  ship.pos = [ARENA_RADIUS + 25, 0];
  ship.heading = Math.PI;
  ship.velocity = [0, 0];
  ship.shieldCurrent = 0;
  return ship;
}

function cluster(hullClass: HullClass, count: number): ShipState[] {
  return Array.from({ length: count }, (_, index) => {
    const enemy = vessel(hullClass, 1, `enemy-${index}`);
    enemy.pos = [
      ARENA_RADIUS - (hullClass === "corvette" ? 500 : 300),
      (index - (count - 1) / 2) * 8,
    ];
    enemy.heading = hullClass === "missile_frigate" ? Math.PI * 0.75 : 0;
    return enemy;
  });
}

function direct(ship: ShipState): Vector2 {
  return [-ship.maxSpeed, 0];
}

describe("threat-aware arena return", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["strike_craft", 6],
    ["missile_frigate", 5],
    ["corvette", 2],
  ] as const)("skirts a blocking %s formation (%i enemies)", (hullClass, count) => {
    const ship = vessel();
    const enemies = cluster(hullClass, count);
    const route = arenaVelocity(ship, direct(ship), enemies);
    expect(route[0]).toBeLessThan(0);
    expect(Math.abs(route[1])).toBeGreaterThan(ship.maxSpeed * 0.4);
    expect(Math.hypot(...route)).toBeCloseTo(ship.maxSpeed);
    expect(arenaVelocity(ship, direct(ship))).toEqual([
      expect.closeTo(-ship.maxSpeed),
      expect.closeTo(0),
    ]);
  });

  it.each(["isDocked", "isDebris", "isAlive", "team"] as const)(
    "ignores a formation made inactive or friendly via %s",
    (flag) => {
      const ship = vessel();
      const enemies = cluster("strike_craft", 6);
      for (const enemy of enemies) {
        if (flag === "team") enemy.team = ship.team;
        else enemy[flag] = flag !== "isAlive";
      }
      const route = arenaVelocity(ship, direct(ship), enemies);
      expect(route[0]).toBeCloseTo(-ship.maxSpeed);
      expect(route[1]).toBeCloseTo(0);
    },
  );

  it("ignores distant enemies and does not give equal fighters a lethal ramming penalty", () => {
    const ship = vessel();
    const enemy = vessel("strike_craft", 1);
    enemy.pos = [...ship.pos];
    enemy.turrets = [];
    expect(arenaVelocity(ship, direct(ship), [enemy])[1]).toBeCloseTo(0);
    enemy.pos = [-ARENA_RADIUS, 0];
    enemy.turrets = cluster("strike_craft", 1)[0].turrets;
    expect(arenaVelocity(ship, direct(ship), [enemy])[1]).toBeCloseTo(0);
  });

  it("skips turret arc checks for enemies outside every swept return leg", () => {
    const ship = vessel();
    const enemies = cluster("strike_craft", 170);
    for (const enemy of enemies) enemy.pos[0] = -ARENA_RADIUS;
    const arcChecks = vi.spyOn(fireControl, "inMountArc");
    expect(arenaVelocity(ship, direct(ship), enemies)[1]).toBeCloseTo(0);
    expect(arcChecks).not.toHaveBeenCalled();
  });

  it("includes incoming enemy drift during the initial turn and later legs", () => {
    const ship = vessel();
    ship.heading = 0;
    const enemy = vessel("strike_craft", 1);
    enemy.pos = [ARENA_RADIUS - 1000, 0];
    enemy.heading = 0;
    const arcChecks = vi.spyOn(fireControl, "inMountArc");
    arenaVelocity(ship, direct(ship), [enemy]);
    expect(arcChecks).not.toHaveBeenCalled();
    enemy.velocity = [enemy.maxSpeed, 0];
    arenaVelocity(ship, direct(ship), [enemy]);
    expect(arcChecks).toHaveBeenCalled();
  });

  it("includes mount offsets when the enemy hull is far from its reachable guns", () => {
    const ship = vessel();
    const enemies = cluster("strike_craft", 6);
    const route = arenaVelocity(ship, direct(ship), enemies);
    for (const enemy of enemies) {
      enemy.pos[0] -= ARENA_RADIUS * 2;
      for (const turret of enemy.turrets) turret.offset[0] += ARENA_RADIUS * 2;
    }
    expect(arenaVelocity(ship, direct(ship), enemies)).toEqual(route);
  });

  it("includes flak blast reach in the leg bounds", () => {
    const ship = vessel();
    const enemies = cluster("corvette", 2);
    const route = arenaVelocity(ship, direct(ship), enemies);
    for (const enemy of enemies)
      for (const turret of enemy.turrets) {
        if (!turret.weapon.flak) continue;
        turret.weapon.flak.blastRadius += turret.weapon.range;
        turret.weapon.range = 0;
      }
    expect(arenaVelocity(ship, direct(ship), enemies)).toEqual(route);
  });

  it("preserves capital contact threats even without weapons", () => {
    const ship = vessel();
    const enemy = vessel("cruiser", 1);
    enemy.pos = [ARENA_RADIUS - 120, 0];
    enemy.turrets = [];
    const route = arenaVelocity(ship, direct(ship), [enemy]);
    expect(Math.abs(route[1])).toBeGreaterThan(ship.maxSpeed * 0.4);
  });

  it("accepts partial radiation hull loss to evade a lethal fighter kill-zone", () => {
    const ship = vessel();
    const route = arenaVelocity(ship, direct(ship), cluster("strike_craft", 6));
    expect(Math.abs(route[1])).toBeGreaterThan(ship.maxSpeed * 0.4);
    const startHull = ship.hullCurrent;
    const heading = Math.atan2(route[1], route[0]);
    applyArenaRadiation(ship, Math.abs(normalizeAngle(heading - Math.PI)) / ship.turnRate);
    for (let tick = 0; tick < 60 && Math.hypot(...ship.pos) > ARENA_RADIUS; tick++) {
      applyArenaRadiation(ship, 1 / 60);
      ship.pos = [ship.pos[0] + route[0] / 60, ship.pos[1] + route[1] / 60];
    }
    expect(ship.hullCurrent).toBeGreaterThan(startHull * 0.5);
    expect(ship.hullCurrent).toBeLessThan(startHull);
    expect(Math.hypot(...ship.pos)).toBeLessThanOrEqual(ARENA_RADIUS);
  });

  it.each([
    [25, 5],
    [ARENA_RADIUS * 0.5, 70],
  ])(
    "breaks straight inward when radiation makes skirting fatal (depth %s, hull %s)",
    (depth, hull) => {
      const ship = vessel();
      ship.pos = [ARENA_RADIUS + depth, 0];
      ship.hullCurrent = hull;
      const enemies = cluster("strike_craft", 6);
      const route = arenaVelocity(ship, direct(ship), enemies);
      expect(route[0]).toBeCloseTo(-ship.maxSpeed);
      expect(route[1]).toBeCloseTo(0);
      expect(Math.hypot(...route)).toBeCloseTo(ship.maxSpeed);
    },
  );

  it("makes rare per-ship desperate rolls only against lethal odds, stable for five seconds", () => {
    const enemies = cluster("strike_craft", 6);
    for (const enemy of enemies) {
      enemy.turrets[0].baseArc = [-0.12, 0.12];
      enemy.turrets[0].weapon.damage = 5000;
    }
    let breakthroughs = 0;
    let changedWindows = 0;
    for (let index = 0; index < 100; index++) {
      const ship = vessel();
      ship.id = `cornered-${index}`;
      ship.lastThreatTime = 0;
      const initial = arenaVelocity(ship, direct(ship), enemies);
      if (Math.abs(initial[1]) < 1e-6) breakthroughs++;
      ship.lastThreatTime = 4.99;
      expect(arenaVelocity(ship, direct(ship), enemies)).toEqual(initial);
      ship.lastThreatTime = 5;
      if (arenaVelocity(ship, direct(ship), enemies)[1] !== initial[1]) changedWindows++;
    }
    expect(breakthroughs).toBeGreaterThan(0);
    expect(breakthroughs).toBeLessThan(15);
    expect(changedWindows).toBeGreaterThan(0);
  });
});

function radiationShip(hullClass: HullClass = "cruiser", team = 0) {
  const result = buildFleetFromSlots([{ id: "fixture", hullClass, groupId: 1 }], team, 0, 0)[0];
  result.pos = [ARENA_RADIUS * 1.15, 0];
  result.velocity = [0, 0];
  return result;
}

describe("progressive arena radiation", () => {
  it("has no damage at the edge and doubles intensity at 15% excess radius", () => {
    const ship = radiationShip();
    ship.pos = [ARENA_RADIUS, 0];
    const before = [ship.shieldCurrent, ship.armorCurrent, ship.hullCurrent];
    applyArenaRadiation(ship, 1);
    expect([ship.shieldCurrent, ship.armorCurrent, ship.hullCurrent]).toEqual(before);
    expect(radiationIntensity([ARENA_RADIUS * 1.15, 0])).toBeCloseTo(2);
    expect(radiationIntensity([0, -ARENA_RADIUS * 1.3])).toBeCloseTo(5);
    ship.pos = [ARENA_RADIUS * 1.15, 0];
    applyArenaRadiation(ship, 1);
    expect(ship.shieldCurrent).toBeCloseTo(ship.shieldMax * 0.8);
    expect(ship.hullCurrent).toBe(ship.hullMax);
  });

  it("exposes hull only after mid-step shield collapse and bypasses armor", () => {
    const ship = radiationShip();
    ship.shieldCurrent = ship.shieldMax * 0.1;
    applyArenaRadiation(ship, 1);
    expect(ship.shieldCurrent).toBe(0);
    expect(ship.armorCurrent).toBe(ship.armorMax);
    expect(ship.hullCurrent).toBeCloseTo(ship.hullMax - 30);
    const stepped = radiationShip();
    stepped.shieldCurrent = stepped.shieldMax * 0.1;
    for (let tick = 0; tick < 60; tick++) applyArenaRadiation(stepped, 1 / 60);
    expect(stepped.hullCurrent).toBeCloseTo(ship.hullCurrent);
  });

  it.each(["isDocked", "isDebris"] as const)("does not irradiate %s entities", (flag) => {
    const ship = radiationShip();
    ship[flag] = true;
    ship.shieldCurrent = 0;
    applyArenaRadiation(ship, 1);
    expect(ship.hullCurrent).toBe(ship.hullMax);
  });

  it("suppresses regeneration in the fixed-step simulation, then resumes it after re-entry", () => {
    const ship = radiationShip();
    ship.maxSpeed = ship.turnRate = 0;
    ship.shieldCurrent = ship.shieldMax * 0.5;
    ship.shieldRegen = ship.shieldMax;
    ship.turrets = [];
    const sim = new ClientCombatSimulation();
    sim.addShip(ship);
    sim.update(1);
    expect(ship.shieldCurrent).toBeCloseTo(ship.shieldMax * 0.3);
    expect(ship.shieldDelayTimer).toBe(ship.shieldRechargeDelay);
    ship.pos = [0, 0];
    const shield = ship.shieldCurrent;
    sim.update(0.5);
    expect(ship.shieldCurrent).toBe(shield);
    sim.update(2);
    expect(ship.shieldCurrent).toBeGreaterThan(shield);
  });

  it("destroys an exposed capital through the usual lifecycle without crediting enemy DPS", () => {
    const ship = radiationShip();
    ship.maxSpeed = ship.turnRate = 0;
    ship.shieldCurrent = 0;
    ship.hullCurrent = 0.5;
    ship.turrets = [];
    const sim = new ClientCombatSimulation();
    const telemetry = new CombatTelemetry([ship]);
    sim.observer = telemetry;
    sim.addShip(ship);
    sim.update(1 / 60);
    expect(ship.isAlive).toBe(false);
    expect(ship.hullCurrent).toBe(0);
    expect(sim.stats[0].shipsLost).toBe(1);
    expect(sim.stats[1].damageDealt).toBe(0);
    expect(sim.ships.filter((peer) => peer.isDebris)).toHaveLength(2);
    expect(telemetry.report().damage.some((record) => record.weapon === "radiation")).toBe(true);
    expect(sim.combatLog[0].text).toContain("environmental hazards");
  });
});

describe("natural boundary breakthrough steering", () => {
  it("preserves outward inertia with ordinary acceleration limits even deep outside", () => {
    const ship = radiationShip();
    ship.pos = [ARENA_RADIUS * 1.4, 0];
    ship.velocity = [ship.maxSpeed, 0];
    const start: Vector2 = [...ship.pos];
    const velocity: Vector2 = [...ship.velocity];
    const sim = new ClientCombatSimulation();
    updateShipNavigation(ship, null, [ship], 1 / 60, sim, () => ({ heading: 0, speed: 0 }));
    expect(ship.velocity[0]).toBeGreaterThan(0);
    expect(vecDistance(ship.velocity, velocity)).toBeLessThanOrEqual((110 * Math.SQRT2) / 60);
    expect(vecDistance(ship.pos, start)).toBeLessThanOrEqual(ship.maxSpeed / 60 + 1e-8);
    expect(Math.abs(ship.heading)).toBeCloseTo(ship.turnRate / 60);
  });

  it("accepts an angled radiation route rather than flying into an oncoming capital broadside", () => {
    const ship = radiationShip("strike_craft");
    ship.pos = [ARENA_RADIUS + 25, 0];
    ship.heading = Math.PI;
    ship.shieldCurrent = 0;
    const enemy = radiationShip("battleship", 1);
    enemy.pos = [ARENA_RADIUS - 220, 0];
    enemy.velocity = [40, 0];
    enemy.heading = Math.PI / 2;
    const beam = enemy.turrets[1];
    beam.baseArc = [-Math.PI / 2 - 0.12, -Math.PI / 2 + 0.12];
    beam.weapon.damage = 5000;
    enemy.turrets = [beam];
    const desired: Vector2 = [-ship.maxSpeed, 0];
    const route = arenaVelocity(ship, desired, [ship, enemy]);
    expect(route[0]).toBeLessThan(0);
    expect(Math.abs(route[1])).toBeGreaterThan(ship.maxSpeed * 0.4);
    expect(Math.hypot(...route)).toBeCloseTo(ship.maxSpeed);
    enemy.isDebris = true;
    const direct = arenaVelocity(ship, desired, [ship, enemy]);
    expect(direct[0]).toBeCloseTo(-ship.maxSpeed);
    expect(direct[1]).toBeCloseTo(0);
  });
});

describe("battle arenas", () => {
  it("creates independent obstacle sets and keeps the default arena empty", () => {
    expect(new ClientCombatSimulation().mapObstacles).toEqual([]);
    for (const map of BATTLE_MAPS.slice(1)) {
      const first = new ClientCombatSimulation(map.id);
      const second = new ClientCombatSimulation(map.id);
      expect(first.mapObstacles.length).toBeGreaterThan(0);
      expect(first.mapObstacles).toEqual(second.mapObstacles);
      expect(first.mapObstacles[0]).not.toBe(second.mapObstacles[0]);
    }
  });

  it("moves orbiting obstacles on simulation steps", () => {
    const sim = new ClientCombatSimulation("drifting_field");
    const before = [...sim.mapObstacles[0].pos];
    sim.update(1 / 60);
    expect(sim.mapObstacles[0].pos).not.toEqual(before);
    expect(Math.hypot(...sim.mapObstacles[0].velocity)).toBeGreaterThan(0);
  });

  it("steers around obstacles and prevents ships from penetrating them", () => {
    const ship = buildFleetFromSlots(
      [{ id: "ship", hullClass: "corvette", groupId: 1 }],
      0,
      -600,
      0,
    )[0];
    ship.pos = [-600, 0];
    ship.velocity = [100, 0];
    const obstacles = createMapObstacles("orbital_station");
    expect(
      Math.abs(obstacleCourseCorrection(ship, [ship], 100, 0, null, obstacles)),
    ).toBeGreaterThan(0);
    ship.pos = [-220, 0];
    resolveMapContacts([ship], obstacles, new Map([[ship.id, [-600, 0]]]), 1 / 60);
    expect(Math.hypot(...ship.pos)).toBeGreaterThanOrEqual(obstacles[0].radius + ship.size);
    expect(ship.velocity[0]).toBeLessThan(0);
  });

  it("culls off-screen obstacles before issuing canvas drawing calls", () => {
    const ctx = { save: vi.fn() } as unknown as CanvasRenderingContext2D;
    const obstacles = createMapObstacles("megaboulder");
    renderMapObstacles(ctx, obstacles, { minX: 1000, minY: 1000, maxX: 1200, maxY: 1200 });
    expect(ctx.save).not.toHaveBeenCalled();
  });

  it("draws visible asteroids and stations in their world positions", () => {
    const gradient = { addColorStop: vi.fn() };
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      createLinearGradient: vi.fn(() => gradient),
      createRadialGradient: vi.fn(() => gradient),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      closePath: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      ellipse: vi.fn(),
      rect: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      clearRect: vi.fn(),
      setLineDash: vi.fn(),
      arc: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    const asteroid = createMapObstacles("megaboulder")[0];
    const station = createMapObstacles("orbital_station")[0];
    renderMapObstacles(ctx, [asteroid, station], {
      minX: -500,
      minY: -500,
      maxX: 500,
      maxY: 500,
    });
    expect(ctx.save).toHaveBeenCalled();
    expect(ctx.restore).toHaveBeenCalledTimes(
      (ctx.save as ReturnType<typeof vi.fn>).mock.calls.length,
    );
    expect(ctx.translate).toHaveBeenCalledWith(...asteroid.pos);
    expect(ctx.translate).toHaveBeenCalledWith(...station.pos);
    expect(ctx.clip).toHaveBeenCalled();
    expect(ctx.fillRect).toHaveBeenCalled();
    expect(ctx.strokeRect).toHaveBeenCalled();
    expect(ctx.arc).toHaveBeenCalled();
  });
});

describe("fleet warp ingress", () => {
  it("creates gates at living ships' spawn positions and replaces the previous ingress", () => {
    const ships = buildFleetFromSlots(
      [
        { id: "a", hullClass: "battleship", groupId: 1 },
        { id: "b", hullClass: "corvette", groupId: 1 },
      ],
      0,
      -1100,
      0,
    );
    const effects = new VisualEffectsManager();
    ships[1].isAlive = false;
    effects.triggerFleetWarpIn(ships);
    expect(effects.warpGates).toHaveLength(1);
    expect(effects.warpGates[0]).toMatchObject({
      shipId: ships[0].id,
      pos: ships[0].pos,
      heading: ships[0].heading,
      radius: ships[0].size * 1.5,
      team: 0,
    });
    const spawnX = ships[0].pos[0];
    ships[0].pos[0] += 10;
    expect(effects.warpGates[0].pos[0]).toBe(spawnX);
    effects.triggerFleetWarpIn(ships);
    expect(effects.warpGates).toHaveLength(1);
    expect(effects.warpGates[0].pos[0]).toBe(spawnX + 10);
  });

  it("emits a single capped forward burst at collapse and removes expired gates", () => {
    const effects = new VisualEffectsManager();
    effects.addWarpGate([20, 30], Math.PI, 20, 1);
    effects.updateWarpGates(0.49);
    expect(effects.sparkParticles).toHaveLength(0);
    effects.updateWarpGates(0.02);
    expect(effects.sparkParticles).toHaveLength(5);
    expect(effects.sparkParticles.every((particle) => particle.velocity[0] < 0)).toBe(true);
    effects.updateWarpGates(0.3);
    expect(effects.warpGates).toHaveLength(0);
    expect(effects.sparkParticles).toHaveLength(5);

    effects.sparkParticles = Array.from({ length: 399 }, () => effects.sparkParticles[0]);
    effects.addWarpGate([0, 0], 0, 10, 0);
    effects.updateWarpGates(0.8);
    expect(effects.sparkParticles).toHaveLength(400);
  });
});

function obstacleCorvette(team: number, pos: Vector2) {
  const result = buildFleetFromSlots(
    [{ id: "fixture", hullClass: "corvette", groupId: 1 }],
    team,
    0,
    0,
  )[0];
  result.pos = pos;
  result.velocity = [0, 0];
  return result;
}

function obstacleProjectile(type: WeaponType): ProjectileState {
  const weapon = {
    ...obstacleCorvette(0, [-600, 0]).turrets[0].weapon,
    weaponType: type,
    flak: undefined,
  };
  return {
    id: "shot",
    ownerId: "owner",
    ownerTeam: 0,
    weaponType: type,
    weapon,
    damage: 100,
    pos: [-600, 0],
    velocity: [1200, 0],
    lifetime: 5,
    hp: 100,
    maxHp: 100,
    targetId: null,
  };
}

describe("map obstacle physics", () => {
  it("defines the five assigned arenas and exact static geometry", () => {
    expect(BATTLE_MAPS.map((map) => map.id)).toEqual([
      "empty_void",
      "megaboulder",
      "twin_pillars",
      "drifting_field",
      "orbital_station",
    ]);
    expect(createMapObstacles("megaboulder")[0]).toMatchObject({ pos: [0, 0], radius: 280 });
    const pillars = createMapObstacles("twin_pillars");
    expect(pillars.map((p) => p.pos[0])).toEqual([-450, 450]);
    for (const pillar of pillars) {
      expect(pillar.pos[1]).toBeCloseTo(0);
      expect(pillar.radius).toBe(175);
      expect(pillar.kind).toBe("asteroid");
    }
    expect(createMapObstacles("orbital_station")[0]).toMatchObject({
      radius: 220,
      rotationSpeed: 0.05,
    });
  });

  it("keeps stable orbital radii, bounded speeds, and the same vector storage", () => {
    const obstacles = createMapObstacles("drifting_field");
    expect(obstacles.length).toBeGreaterThanOrEqual(6);
    expect(obstacles.length).toBeLessThanOrEqual(8);
    const vectors = obstacles.map((o) => [o.pos, o.velocity, o.previousPos]);
    updateMapObstacles(obstacles, 1234);
    for (const [i, obstacle] of obstacles.entries()) {
      expect(obstacle.radius).toBeGreaterThanOrEqual(80);
      expect(obstacle.radius).toBeLessThanOrEqual(140);
      expect(Math.hypot(...obstacle.pos)).toBeCloseTo(obstacle.orbitRadius);
      expect(Math.hypot(...obstacle.velocity)).toBeGreaterThanOrEqual(15 - 1e-9);
      expect(Math.hypot(...obstacle.velocity)).toBeLessThanOrEqual(30 + 1e-9);
      expect(obstacle.pos).toBe(vectors[i][0]);
      expect(obstacle.velocity).toBe(vectors[i][1]);
      expect(obstacle.previousPos).toBe(vectors[i][2]);
    }
  });

  it("rotates the station and resets obstacles for a remnant battle", () => {
    const sim = new ClientCombatSimulation("orbital_station");
    sim.update(1);
    expect(sim.mapObstacles[0].rotation).toBeCloseTo(0.05);
    sim.continueBattleWithRemnants();
    expect(sim.mapObstacles[0].rotation).toBe(0);
  });

  it.each(["railgun", "beam_laser", "plasma", "missile"] as const)(
    "absorbs a swept %s before the ship behind it",
    (type) => {
      const damage = vi.fn();
      const engine = new ProjectileEngine({
        applyShipDamage: damage,
        onMissileIntercept: vi.fn(),
        onDetonate: vi.fn(),
        onFlakAudio: vi.fn(),
      });
      const shot = obstacleProjectile(type);
      const target = obstacleCorvette(1, [500, 0]);
      engine.projectiles = [shot];
      engine.updateProjectiles(1, [target], new Map(), createMapObstacles("megaboulder"));
      expect(damage).not.toHaveBeenCalled();
      expect(engine.projectiles).toHaveLength(0);
      expect(shot.pos[0]).toBeCloseTo(-280);
      expect(shot.hp).toBe(0);
    },
  );

  it("damages a ship in front of the obstacle rather than absorbing its shot", () => {
    const damage = vi.fn();
    const engine = new ProjectileEngine({
      applyShipDamage: damage,
      onMissileIntercept: vi.fn(),
      onDetonate: vi.fn(),
      onFlakAudio: vi.fn(),
    });
    engine.projectiles = [obstacleProjectile("railgun")];
    const target = obstacleCorvette(1, [-450, 0]);
    engine.updateProjectiles(1, [target], new Map(), createMapObstacles("megaboulder"));
    expect(damage).toHaveBeenCalledOnce();
    expect(damage.mock.calls[0][0]).toBe(target);
  });

  it("detects a drifting obstacle crossing an otherwise clear projectile segment", () => {
    const engine = new ProjectileEngine({
      applyShipDamage: vi.fn(),
      onMissileIntercept: vi.fn(),
      onDetonate: vi.fn(),
      onFlakAudio: vi.fn(),
    });
    const obstacle = createMapObstacles("megaboulder")[0];
    obstacle.radius = 20;
    obstacle.previousPos = [0, 100];
    obstacle.pos = [0, -100];
    engine.projectiles = [obstacleProjectile("plasma")];
    engine.updateProjectiles(1, [], new Map(), [obstacle]);
    expect(engine.projectiles).toHaveLength(0);
  });

  it("prevents hull tunneling, damps impact and preserves tangential velocity", () => {
    const craft = obstacleCorvette(0, [600, 0]);
    craft.velocity = [1200, 50];
    const pos = craft.pos;
    const velocity = craft.velocity;
    resolveMapContacts(
      [craft],
      createMapObstacles("orbital_station"),
      new Map([[craft.id, [-600, 0]]]),
      1,
    );
    expect(craft.pos[0]).toBeLessThan(-220);
    expect(craft.velocity[0]).toBeCloseTo(-240);
    expect(craft.velocity[1]).toBeCloseTo(49);
    expect(craft.pos).toBe(pos);
    expect(craft.velocity).toBe(velocity);
  });

  it("clips beam visuals and resumes damage when a blocker moves clear", () => {
    const obstacles = createMapObstacles("megaboulder");
    const damage = vi.fn();
    const fire = vi.fn();
    const beams = new BeamLaserSystem({
      getTime: () => 0,
      getProjectiles: () => [],
      getMapObstacles: () => obstacles,
      updateTurretAim: () => true,
      applyShipDamage: damage,
      damageMissile: vi.fn(),
      onBeamFire: fire,
    });
    const owner = obstacleCorvette(0, [-600, 0]);
    const target = obstacleCorvette(1, [600, 0]);
    const turret = owner.turrets[0];
    beams.startBeam(owner, turret, target, "ship");
    const channel = beams.channels.get(turret);
    if (!channel) throw new Error("Missing beam channel");
    expect(fire.mock.calls[0][1][0]).toBeLessThan(0);
    expect(beams.collectActiveBeams()[0].to[0]).toBeLessThan(0);
    for (let i = 0; i < 6; i++) beams.updateBeam(channel, true);
    expect(damage).not.toHaveBeenCalled();
    obstacles[0].pos[1] = 1000;
    for (let i = 0; i < 6; i++) beams.updateBeam(channel, true);
    expect(damage).toHaveBeenCalledOnce();
  });
});

describe("battle royale shrinking-ring containment", () => {
  it("returns a missile_frigate outside a shrinking safeRadius inward rather than skirting at 90 degrees", () => {
    const safeRadius = activeArenaRadius(150);
    expect(safeRadius).toBeLessThan(ARENA_RADIUS);
    const frigate = vessel("missile_frigate", 0, "kiter");
    frigate.pos = [safeRadius + 60, 0];
    frigate.heading = 0;
    const enemies = [vessel("cruiser", 1, "blocker-0"), vessel("cruiser", 1, "blocker-1")];
    enemies[0].pos = [safeRadius - 180, -40];
    enemies[1].pos = [safeRadius - 180, 40];
    const route = arenaVelocity(frigate, [frigate.maxSpeed, 0], [frigate, ...enemies], safeRadius);
    // Max skirting offset is +/-60 deg, so inward radial progress is at least cos(60 deg) = 0.5 * maxSpeed.
    expect(-route[0]).toBeGreaterThanOrEqual(frigate.maxSpeed * 0.5 - 1e-6);
    expect(Math.hypot(...route)).toBeCloseTo(frigate.maxSpeed);

    // Stepping navigation at t=150s brings the frigate cleanly inside safeRadius.
    const sim = new ClientCombatSimulation();
    sim.timeElapsed = 150;
    sim.addShip(frigate);
    for (const enemy of enemies) sim.addShip(enemy);
    for (let tick = 0; tick < 240; tick++) {
      updateShipNavigation(frigate, enemies[0], sim.ships, 1 / 60, sim);
    }
    expect(Math.hypot(...frigate.pos)).toBeLessThan(activeArenaRadius(150));
  });

  it("steers a carrier near a shrinking safeRadius cleanly inward without sideways jitter", () => {
    const sim = new ClientCombatSimulation();
    sim.timeElapsed = 160;
    const safeRadius = activeArenaRadius(sim.timeElapsed);
    const carrier = vessel("carrier", 0, "cv-1");
    carrier.pos = [safeRadius * 0.96, 0];
    carrier.heading = 0;
    carrier.velocity = [0, 0];
    const enemy = vessel("battleship", 1, "bb-1");
    enemy.pos = [-safeRadius * 0.5, 0];
    sim.addShip(carrier);
    sim.addShip(enemy);

    const standoff = carrierStandoffVelocity(carrier, [carrier, enemy], safeRadius);
    expect(standoff[0]).toBeLessThan(0);

    const yVelocities: number[] = [];
    for (let tick = 0; tick < 120; tick++) {
      updateShipNavigation(carrier, enemy, sim.ships, 1 / 60, sim);
      yVelocities.push(carrier.velocity[1]);
    }
    // Carrier should turn and pull inward rather than chattering back and forth in Y.
    expect(carrier.pos[0]).toBeLessThan(safeRadius * 0.96);
    const nonZeroY = yVelocities.filter((vy) => Math.abs(vy) > 1e-3);
    const signFlips = nonZeroY.filter(
      (vy, i) => i > 0 && Math.sign(vy) !== Math.sign(nonZeroY[i - 1]),
    ).length;
    expect(signFlips).toBeLessThanOrEqual(1);
  });
});
