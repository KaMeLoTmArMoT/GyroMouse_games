import { describe, expect, it } from "vitest";
import { createMapObstacles, type MapObstacle } from "../src/engine/battleMaps";
import { acquireMountTarget, prepareFireControlContext } from "../src/engine/fireControl";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { prepareNavigationContext } from "../src/engine/navigationContext";
import { ProjectileEngine } from "../src/engine/projectileEngine";
import { ClientCombatSimulation } from "../src/engine/simulation";
import {
  CAPITAL_GHOST_TICKS,
  ESCORT_PING_TICKS,
  HEAVY_PING_TICKS,
  INTEL_GHOST,
  INTEL_SPOTTED,
  INTEL_UNSEEN,
  SENSOR_PROFILES,
  SMALL_GHOST_TICKS,
  SPOT_HOLD_TICKS,
  STRIKE_CRAFT_PING_TICKS,
  TeamIntel,
} from "../src/engine/teamIntel";
import type { HullClass, ProjectileState, ShipState, Vector2 } from "../src/types/combat";

const STEP = 1 / 60;

function makeShip(
  id: string,
  hullClass: HullClass,
  team: number,
  pos: Vector2,
  heading = 0,
  slot?: number,
): ShipState {
  const ship = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, pos[0], heading)[0];
  ship.pos = [pos[0], pos[1]];
  ship.velocity = [0, 0];
  ship.heading = heading;
  if (slot !== undefined) ship.shipSlot = slot;
  return ship;
}

describe("TeamIntel & shipSlot", () => {
  it("assigns unique shipSlots and keeps shipSlot stable on death", () => {
    const sim = new ClientCombatSimulation("empty_void", { intelEnabled: true });
    const blue = makeShip("b0", "corvette", 0, [0, 0], 0);
    const red = makeShip("r0", "corvette", 1, [200, 0], Math.PI);
    sim.addShip(blue);
    sim.addShip(red);

    expect(blue.shipSlot).toBe(0);
    expect(red.shipSlot).toBe(1);

    sim.update(STEP);
    expect(sim.teamIntel.isSpotted(0, red)).toBe(true);

    // Kill red ship directly via hull=0 + step or weapon system; slot stays 1 while intel clears.
    red.hullCurrent = 0;
    (
      sim as unknown as { weapons: { destroyShip: (s: ShipState, t?: number) => void } }
    ).weapons.destroyShip(red, 0);

    expect(red.isAlive).toBe(false);
    expect(red.shipSlot).toBe(1);
    expect(sim.teamIntel.isKnown(0, red)).toBe(false);
    expect(sim.teamIntel.isSpotted(0, red)).toBe(false);
  });

  it("distinguishes 360-degree radar from forward optics cone", () => {
    const intel = new TeamIntel();
    // Corvette observer at origin facing +X (heading = 0).
    // Corvette radarRadius = 2200, opticsRadius = 3100.
    // Target corvette (signature 1.0) at distance 2600: outside radar (2200), inside optics (3100).
    const observer = makeShip("obs", "corvette", 0, [0, 0], 0, 0);
    const behind = makeShip("behind", "corvette", 1, [-2600, 0], 0, 1);
    const ahead = makeShip("ahead", "corvette", 1, [2600, 0], Math.PI, 2);
    const closeBehind = makeShip("close_behind", "corvette", 1, [-1800, 0], 0, 3);

    const ships = [observer, behind, ahead, closeBehind];
    const nav = prepareNavigationContext(ships);
    intel.update(0, STEP, ships, nav, []);

    expect(intel.isSpotted(0, ahead)).toBe(true);
    expect(intel.isSpotted(0, closeBehind)).toBe(true);
    expect(intel.isSpotted(0, behind)).toBe(false);
  });

  it("detects high-signature capitals beyond 1.0x base sensor radius", () => {
    const intel = new TeamIntel();
    // Strike craft observer facing +X: radar=1600, optics=2400.
    // Battleship signature = 2.4 -> effective optics = 2400 * 2.4 = 5760.
    // Corvette signature = 1.0 -> effective optics = 2400.
    const observer = makeShip("obs", "strike_craft", 0, [0, 0], 0, 0);
    const farCapital = makeShip("cap", "battleship", 1, [4000, 0], Math.PI, 1);
    const farEscort = makeShip("esc", "corvette", 1, [4000, 100], Math.PI, 2);

    const ships = [observer, farCapital, farEscort];
    const nav = prepareNavigationContext(ships);
    intel.update(0, STEP, ships, nav, []);

    expect(SENSOR_PROFILES.battleship.signature).toBeGreaterThan(2);
    expect(intel.isSpotted(0, farCapital)).toBe(true);
    expect(intel.isKnown(0, farEscort)).toBe(false);
  });

  it("spots opposing strike_craft outside 750u plasma range when clear and occludes behind orbital_station", () => {
    const intel = new TeamIntel();
    // Distance = 1000u (> 750u plasma range, < 1040u radar / 1560u optics vs 0.65 sig).
    const blue = makeShip("b_sc", "strike_craft", 0, [-500, 0], 0, 0);
    const red = makeShip("r_sc", "strike_craft", 1, [500, 0], Math.PI, 1);
    const ships = [blue, red];
    const nav = prepareNavigationContext(ships);

    intel.update(0, STEP, ships, nav, []);
    expect(intel.isSpotted(0, red)).toBe(true);
    expect(intel.isSpotted(1, blue)).toBe(true);

    intel.clear();
    const station = createMapObstacles("orbital_station");
    intel.update(0, STEP, ships, nav, station);
    expect(intel.isKnown(0, red)).toBe(false);
    expect(intel.isKnown(1, blue)).toBe(false);
  });

  it("occludes detection when a mapObstacle blocks line of sight", () => {
    const intel = new TeamIntel();
    const observer = makeShip("obs", "corvette", 0, [-200, 0], 0, 0);
    const target = makeShip("tgt", "corvette", 1, [200, 0], Math.PI, 1);
    const obstacle: MapObstacle = {
      id: "rock",
      kind: "asteroid",
      pos: [0, 0],
      previousPos: [0, 0],
      velocity: [0, 0],
      radius: 80,
      orbitRadius: 0,
      orbitPhase: 0,
      orbitSpeed: 0,
      rotation: 0,
      rotationSpeed: 0,
    };

    const ships = [observer, target];
    const nav = prepareNavigationContext(ships);
    intel.update(0, STEP, ships, nav, [obstacle]);

    expect(intel.isKnown(0, target)).toBe(false);

    // Without obstacle, same geometry is spotted.
    intel.update(0, STEP, ships, nav, []);
    expect(intel.isSpotted(0, target)).toBe(true);
  });

  it("decays spotted -> ghost (with dead reckoning) -> unseen", () => {
    const intel = new TeamIntel();
    const observer = makeShip("obs", "corvette", 0, [0, 0], 0, 0);
    const target = makeShip("tgt", "corvette", 1, [300, 0], 0, 1);
    target.velocity = [60, 0];

    const ships = [observer, target];
    let nav = prepareNavigationContext(ships);
    intel.update(0, STEP, ships, nav, []);
    expect(intel.getStatus(0, 1)).toBe(INTEL_SPOTTED);

    // Move target far out of range so it won't be re-spotted on subsequent sweeps.
    target.pos = [5000, 0];
    nav = prepareNavigationContext(ships);

    // Still spotted up to SPOT_HOLD_TICKS.
    for (let t = 1; t <= SPOT_HOLD_TICKS; t++) {
      intel.update(t, STEP, ships, nav, []);
      expect(intel.getStatus(0, 1)).toBe(INTEL_SPOTTED);
    }

    // Decays to ghost at tick = SPOT_HOLD_TICKS + 1.
    const ghostStartTick = SPOT_HOLD_TICKS + 1;
    intel.update(ghostStartTick, STEP, ships, nav, []);
    expect(intel.getStatus(0, 1)).toBe(INTEL_GHOST);

    // Extrapolates ghost position on subsequent ticks.
    const out: Vector2 = [0, 0];
    expect(intel.getGhostPos(0, 1, out)).toBe(true);
    const xBefore = out[0];
    intel.update(ghostStartTick + 1, STEP, ships, nav, []);
    expect(intel.getGhostPos(0, 1, out)).toBe(true);
    expect(out[0]).toBeCloseTo(xBefore + 60 * STEP, 5);

    // Expires to unseen at ghostStartTick + SMALL_GHOST_TICKS.
    intel.update(ghostStartTick + SMALL_GHOST_TICKS, STEP, ships, nav, []);
    expect(intel.getStatus(0, 1)).toBe(INTEL_UNSEEN);
    expect(intel.getGhostPos(0, 1, out)).toBe(false);
    expect(CAPITAL_GHOST_TICKS).toBeGreaterThan(SMALL_GHOST_TICKS);
  });

  it("creates gunfire ghost pings with hull/weapon-scaled duration without downgrading spotted", () => {
    const intel = new TeamIntel();
    const fighter = makeShip("f0", "strike_craft", 1, [2000, 0], Math.PI, 0);
    const cruiser = makeShip("c0", "cruiser", 1, [2500, 0], Math.PI, 1);

    intel.onWeaponFired(10, fighter, fighter.turrets[0]?.weapon);
    expect(intel.getStatus(0, 0)).toBe(INTEL_GHOST);
    const out: Vector2 = [0, 0];
    expect(intel.getGhostPos(0, 0, out)).toBe(true);
    expect(out[0]).toBe(2000);
    expect(intel.teams[0].ghostExpireTick[0]).toBe(10 + STRIKE_CRAFT_PING_TICKS);

    intel.onWeaponFired(10, cruiser, cruiser.turrets[0]?.weapon);
    expect(intel.getStatus(0, 1)).toBe(INTEL_GHOST);
    expect(intel.teams[0].ghostExpireTick[1]).toBe(10 + HEAVY_PING_TICKS);
    expect(HEAVY_PING_TICKS).toBeGreaterThan(ESCORT_PING_TICKS);
    expect(ESCORT_PING_TICKS).toBeGreaterThan(STRIKE_CRAFT_PING_TICKS);

    // If already spotted, gunfire ping does not downgrade status to ghost.
    intel.teams[0].status[1] = INTEL_SPOTTED;
    intel.onWeaponFired(20, cruiser, cruiser.turrets[0]?.weapon);
    expect(intel.getStatus(0, 1)).toBe(INTEL_SPOTTED);
  });

  it("creates incoming-hit ghost pings for the victim's team on damage impact", () => {
    const sim = new ClientCombatSimulation("empty_void", { intelEnabled: true });
    const blue = makeShip("b0", "corvette", 0, [-3000, 0], 0);
    const red = makeShip("r0", "cruiser", 1, [3000, 0], Math.PI);
    sim.addShip(blue);
    sim.addShip(red);

    expect(sim.teamIntel.isKnown(0, red)).toBe(false);
    (
      sim as unknown as {
        weapons: {
          applyDamage: (
            ship: ShipState,
            rawDamage: number,
            weapon: ShipState["turrets"][number]["weapon"],
            attackerTeam?: number,
            attackerId?: string,
          ) => void;
        };
      }
    ).weapons.applyDamage(blue, 25, red.turrets[0].weapon, red.team, red.id);

    expect(sim.teamIntel.getStatus(0, red.shipSlot!)).toBe(INTEL_GHOST);
    const out: Vector2 = [0, 0];
    expect(sim.teamIntel.getGhostPos(0, red.shipSlot!, out)).toBe(true);
    expect(out[0]).toBe(3000);
  });

  it("acquireMountTarget skips unseen, prefers spotted, and blind-fires only fresh ghosts", () => {
    const intel = new TeamIntel();
    const shooter = makeShip("b0", "corvette", 0, [0, 0], 0, 0);
    // Aim projectile turret directly ahead (+X).
    const turret = shooter.turrets.find((t) => t.weapon.projectileSpeed > 0) ?? shooter.turrets[0];
    turret.currentLocalAngle = 0;

    const unseenEnemy = makeShip("r_unseen", "corvette", 1, [300, 0], Math.PI, 1);
    const ghostEnemy = makeShip("r_ghost", "corvette", 1, [350, 0], Math.PI, 2);
    const spottedEnemy = makeShip("r_spotted", "corvette", 1, [400, 0], Math.PI, 3);
    const ships = [shooter, unseenEnemy, ghostEnemy, spottedEnemy];
    prepareFireControlContext(ships, [], false, true);

    // All unseen -> null.
    expect(
      acquireMountTarget(shooter, turret, null, ships, [], [], undefined, intel, 100),
    ).toBeNull();

    // Fresh ghost at shifted ghost position -> blind-fires at ghost pos.
    intel.onWeaponFired(90, ghostEnemy, ghostEnemy.turrets[0]?.weapon);
    intel.teams[0].lastX[2] = 320;
    intel.teams[0].lastY[2] = 20;
    intel.teams[0].lastVx[2] = 0;
    intel.teams[0].lastVy[2] = 0;
    const ghostSol = acquireMountTarget(
      shooter,
      turret,
      null,
      ships,
      [],
      [],
      undefined,
      intel,
      100,
    );
    expect(ghostSol?.target.id).toBe(ghostEnemy.id);
    expect(ghostSol?.aim[0]).toBeCloseTo(320, 1);
    expect(ghostSol?.aim[1]).toBeCloseTo(20, 1);

    // Stale ghost (> 150 ticks old) -> skipped.
    expect(
      acquireMountTarget(shooter, turret, null, ships, [], [], undefined, intel, 260),
    ).toBeNull();

    // Spotted enemy beats fresh ghost.
    intel.onWeaponFired(250, ghostEnemy, ghostEnemy.turrets[0]?.weapon);
    intel.teams[0].status[3] = INTEL_SPOTTED;
    intel.teams[0].lastSeenTick[3] = 250;
    const spottedSol = acquireMountTarget(
      shooter,
      turret,
      null,
      ships,
      [],
      [],
      undefined,
      intel,
      255,
    );
    expect(spottedSol?.target.id).toBe(spottedEnemy.id);
  });

  it("computes cached coarse cluster bearing when 0 enemies are known and converges fleets", () => {
    const sim = new ClientCombatSimulation("empty_void", { intelEnabled: true });
    const blue = makeShip("b0", "cruiser", 0, [-5000, 0], 0);
    const redMain1 = makeShip("r1", "battleship", 1, [5000, 500], Math.PI);
    const redMain2 = makeShip("r2", "cruiser", 1, [5100, 600], Math.PI);
    const redOutlier = makeShip("r3", "corvette", 1, [0, -5500], Math.PI);
    sim.addShip(blue);
    sim.addShip(redMain1);
    sim.addShip(redMain2);
    sim.addShip(redOutlier);

    const out: Vector2 = [0, 0];
    expect(sim.teamIntel.getCoarseClusterPos(0, 0, sim.ships, out)).toBe(true);
    expect(out[0]).toBeGreaterThan(4500);
    expect(out[1]).toBeGreaterThan(400);

    const startX = blue.pos[0];
    for (let t = 0; t < 30; t++) sim.update(STEP);
    expect(sim.teamIntel.getKnownEnemyCount(0)).toBe(0);
    expect(blue.pos[0]).toBeGreaterThan(startX);
  });

  it("drops missile datalink when unseen and reacquires via onboard forward seeker", () => {
    const intel = new TeamIntel();
    const oldTarget = makeShip("r_old", "corvette", 1, [0, 800], Math.PI, 0);
    const newTarget = makeShip("r_new", "corvette", 1, [300, 0], Math.PI, 1);
    const ships = [oldTarget, newTarget];

    const engine = new ProjectileEngine({
      applyShipDamage: () => {},
      onMissileIntercept: () => {},
      onDetonate: () => {},
      onFlakAudio: () => {},
    });
    const missile: ProjectileState = {
      id: "m_test_1",
      ownerId: "b0",
      ownerTeam: 0,
      weaponType: "missile",
      pos: [0, 0],
      velocity: [400, 0],
      hp: 20,
      maxHp: 20,
      lifetime: 5,
      targetId: oldTarget.id,
      weapon: {
        id: "w_m",
        name: "Missile",
        weaponType: "missile",
        damage: 40,
        range: 1200,
        cooldown: 2,
        projectileSpeed: 400,
        shieldMultiplier: 1,
        armorMultiplier: 1,
        hullMultiplier: 1,
      },
    };
    engine.projectiles = [missile];
    const prevPos = new Map<string, Vector2>([
      [oldTarget.id, oldTarget.pos],
      [newTarget.id, newTarget.pos],
    ]);

    // Step across 4 ticks so staggered `(tick + hash) & 3 === 0` triggers once.
    for (let tick = 0; tick < 4; tick++) {
      engine.updateProjectiles(STEP, ships, prevPos, [], intel, tick);
    }
    expect(missile.targetId).toBe(newTarget.id);
  });

  it("retains the previous coarse cluster sector until a rival sector exceeds it by >25% weight", () => {
    const intel = new TeamIntel();
    const out: Vector2 = [0, 0];
    const eastHeavy = makeShip("r_east", "battleship", 1, [2000, 0], Math.PI, 0);
    const northHeavy = makeShip("r_north", "battleship", 1, [0, 2000], Math.PI, 1);
    const northEscort1 = makeShip("r_n1", "corvette", 1, [0, 2050], Math.PI, 2);
    const northEscort2 = makeShip("r_n2", "corvette", 1, [0, 2100], Math.PI, 3);

    // Tick 0: eastHeavy (weight 4) vs northHeavy (weight 4) -> picks one sector.
    // Let's seed eastHeavy alone first so east sector is chosen.
    expect(intel.getCoarseClusterPos(0, 0, [eastHeavy], out)).toBe(true);
    expect(out[0]).toBeGreaterThan(1500);

    // Tick 20 (next bucket): north has weight 4 + 1 = 5 (25% more than east's 4, not > 25%) -> keeps east!
    expect(intel.getCoarseClusterPos(0, 20, [eastHeavy, northHeavy, northEscort1], out)).toBe(true);
    expect(out[0]).toBeGreaterThan(1500);

    // Tick 40 (next bucket): north has weight 4 + 2 = 6 (> 4 * 1.25 = 5) -> switches to north!
    expect(
      intel.getCoarseClusterPos(0, 40, [eastHeavy, northHeavy, northEscort1, northEscort2], out),
    ).toBe(true);
    expect(out[1]).toBeGreaterThan(1500);
  });

  it("breaks sector-weight ties neutrally without favoring lower (-Y) sector indices", () => {
    const intel = new TeamIntel();
    const out: Vector2 = [0, 0];
    const southEnemy = makeShip("r_south", "battleship", 1, [1000, -400], Math.PI, 0);
    const northEnemy = makeShip("r_north", "battleship", 1, [1000, 400], Math.PI, 1);

    expect(intel.getCoarseClusterPos(0, 0, [southEnemy, northEnemy], out)).toBe(true);
    expect(out[0]).toBeCloseTo(1000);
    expect(out[1]).toBeCloseTo(0);
  });

  it("centers a wide 200-ship vertical wall near y ≈ 0 and keeps bottom-lane strike craft advancing forward", () => {
    const sim = new ClientCombatSimulation("empty_void", { intelEnabled: true });
    const blueBottomFighter = makeShip("b_bot", "strike_craft", 0, [-1200, 800], 0);
    const blueBottomScout = makeShip("b_scout", "scout", 0, [-1200, 950], 0);
    sim.addShip(blueBottomFighter);
    sim.addShip(blueBottomScout);

    // 25 flights x 8 ships = 200 enemy ships in a wide vertical wall at x = 1400:
    // 16 flights in the upper half (-Y) and 8 flights in the lower half (+Y), plus 1 center flight.
    let idx = 0;
    for (let f = 0; f < 16; f++) {
      const y = -1200 + f * 70;
      for (let s = 0; s < 8; s++) {
        sim.addShip(
          makeShip(`r_top_${idx++}`, "strike_craft", 1, [1400 + (s % 2) * 30, y], Math.PI),
        );
      }
    }
    for (let s = 0; s < 8; s++) {
      sim.addShip(makeShip(`r_mid_${idx++}`, "strike_craft", 1, [1400 + (s % 2) * 30, 0], Math.PI));
    }
    for (let f = 0; f < 8; f++) {
      const y = 150 + f * 150;
      for (let s = 0; s < 8; s++) {
        sim.addShip(
          makeShip(`r_bot_${idx++}`, "strike_craft", 1, [1400 + (s % 2) * 30, y], Math.PI),
        );
      }
    }

    const out: Vector2 = [0, 0];
    expect(sim.teamIntel.getCoarseClusterPos(0, 0, sim.ships, out)).toBe(true);
    expect(out[0]).toBeGreaterThan(1300);
    expect(Math.abs(out[1])).toBeLessThan(350);

    for (let t = 0; t < 20; t++) sim.update(STEP);
    expect(blueBottomFighter.pos[0]).toBeGreaterThan(-1200);
    expect(blueBottomFighter.velocity[0]).toBeGreaterThan(Math.abs(blueBottomFighter.velocity[1]));
    expect(blueBottomScout.pos[0]).toBeGreaterThan(-1200);
    expect(blueBottomScout.velocity[0]).toBeGreaterThan(
      Math.abs(blueBottomScout.velocity[1]) * 0.9,
    );
  });
});
