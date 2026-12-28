import { describe, expect, it } from "vitest";
import { FighterMissionSystem } from "../src/engine/fighterMissionSystem";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { supportVelocity } from "../src/engine/flightControl";
import {
  EW_JAM_RADIUS,
  isJammedByEnemyEw,
  prepareNavigationContext,
} from "../src/engine/navigationContext";
import { ProjectileEngine } from "../src/engine/projectileEngine";
import { updateShipNavigation } from "../src/engine/shipNavigationSystem";
import { HULL_PROFILES } from "../src/engine/shipProfiles";
import { INTEL_GHOST, SENSOR_PROFILES, TeamIntel } from "../src/engine/teamIntel";
import type {
  GroupOrder,
  HullClass,
  ProjectileState,
  ShipState,
  Vector2,
} from "../src/types/combat";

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

describe("EW Frigate (ew_frigate)", () => {
  it("reduces enemy radar range by 45% (0.55x) inside 600u EW aura and does not stack", () => {
    const intel = new TeamIntel();
    // Blue corvette observer at origin facing +X (heading = 0).
    // Corvette radarRadius = 2200 -> jammed radarRadius = 2200 * 0.55 = 1210u.
    // Target red corvette (sig = 1.0) placed behind observer (outside forward optics cone) at 1500u.
    const observer = makeShip("obs", "corvette", 0, [0, 0], 0, 0);
    const target = makeShip("tgt", "corvette", 1, [-1500, 0], 0, 1);

    // Without EW frigate: 1500u <= 2200u -> spotted.
    const unjammedShips = [observer, target];
    intel.update(0, STEP, unjammedShips, prepareNavigationContext(unjammedShips), []);
    expect(intel.isSpotted(0, target)).toBe(true);

    // With 1 enemy EW frigate within 600u of observer: 1500u > 1210u -> NOT spotted.
    intel.clear();
    const ew1 = makeShip("ew1", "ew_frigate", 1, [0, 400], Math.PI, 2);
    const jammedShips1 = [observer, target, ew1];
    intel.update(0, STEP, jammedShips1, prepareNavigationContext(jammedShips1), []);
    expect(intel.isSpotted(0, target)).toBe(false);

    // Non-stacking check: with 2 overlapping enemy EW frigates, target at 1000u (< 1210u, > 665.5u)
    // is still spotted because 0.55x is applied once, not 0.55^2.
    intel.clear();
    const closeTarget = makeShip("close_tgt", "corvette", 1, [-1000, 0], 0, 3);
    const ew2 = makeShip("ew2", "ew_frigate", 1, [0, -400], Math.PI, 4);
    const jammedShips2 = [observer, closeTarget, ew1, ew2];
    intel.update(0, STEP, jammedShips2, prepareNavigationContext(jammedShips2), []);
    expect(intel.isSpotted(0, closeTarget)).toBe(true);
    expect(SENSOR_PROFILES.ew_frigate.radarRadius).toBe(2400);
    expect(SENSOR_PROFILES.ew_frigate.opticsRadius).toBe(1400);
  });

  it("applies deterministic +-120u ghost offset for gunfire inside allied EW aura", () => {
    const intel = new TeamIntel();
    const ew = makeShip("ew", "ew_frigate", 0, [0, 0], 0, 0);
    const shooter = makeShip("shooter", "corvette", 0, [200, 100], 0, 1);
    const ships = [ew, shooter];
    const nav = prepareNavigationContext(ships);
    intel.setNavContext(nav);

    intel.onWeaponFired(10, shooter, shooter.turrets[0].weapon);
    expect(intel.getStatus(1, 1)).toBe(INTEL_GHOST);
    const ghostPos: Vector2 = [0, 0];
    expect(intel.getGhostPos(1, 1, ghostPos)).toBe(true);

    const dx = ghostPos[0] - shooter.pos[0];
    const dy = ghostPos[1] - shooter.pos[1];
    expect(Math.abs(dx)).toBeGreaterThan(0);
    expect(Math.abs(dx)).toBeLessThanOrEqual(120);
    expect(Math.abs(dy)).toBeGreaterThan(0);
    expect(Math.abs(dy)).toBeLessThanOrEqual(120);

    // Deterministic repeat on same tick & slot.
    const intel2 = new TeamIntel();
    intel2.setNavContext(nav);
    intel2.onWeaponFired(10, shooter, shooter.turrets[0].weapon);
    const ghostPos2: Vector2 = [0, 0];
    intel2.getGhostPos(1, 1, ghostPos2);
    expect(ghostPos2).toEqual(ghostPos);
  });

  it("reduces enemy missile turnRate by 30% (0.70x) and suppresses mid-course datalink retargeting", () => {
    const makeMissile = (id: string, pos: Vector2, targetId: string | null): ProjectileState => ({
      id,
      weaponType: "missile",
      weapon: HULL_PROFILES.missile_frigate.turrets[0].weapon,
      damage: 36,
      ownerId: "blue_mf",
      ownerTeam: 0,
      pos: [...pos],
      velocity: [360, 0], // heading 0 (+X)
      lifetime: 4,
      targetId,
      hp: 18,
      maxHp: 18,
    });

    const target = makeShip("red_tgt", "cruiser", 1, [0, 400], Math.PI, 0);
    const ew = makeShip("red_ew", "ew_frigate", 1, [100, 0], Math.PI, 1);

    // 1. Turn rate check: missile at [0, 0] heading +X toward target at [0, 400] (+Y).
    const engineUnjammed = new ProjectileEngine(() => {});
    const mUnjammed = makeMissile("m1", [0, 0], target.id);
    engineUnjammed.projectiles.push(mUnjammed);
    const unjammedShips = [target];
    prepareNavigationContext(unjammedShips);
    engineUnjammed.updateProjectiles(STEP, unjammedShips, new Map());
    const angleUnjammed = Math.atan2(mUnjammed.velocity[1], mUnjammed.velocity[0]);

    const engineJammed = new ProjectileEngine(() => {});
    const mJammed = makeMissile("m2", [0, 0], target.id);
    engineJammed.projectiles.push(mJammed);
    const jammedShips = [target, ew];
    prepareNavigationContext(jammedShips);
    engineJammed.updateProjectiles(STEP, jammedShips, new Map());
    const angleJammed = Math.atan2(mJammed.velocity[1], mJammed.velocity[0]);

    expect(angleUnjammed).toBeCloseTo(2.5 * STEP, 5);
    expect(angleJammed).toBeCloseTo(2.5 * 0.7 * STEP, 5);

    // 2. Datalink retargeting suppression: missile whose original target died does not reacquire while jammed.
    const reacquireTarget = makeShip("red_tgt2", "cruiser", 1, [350, 80], Math.PI, 2);
    const mLostUnjammed = makeMissile("m3", [0, 0], "dead_target");
    engineUnjammed.projectiles.length = 0;
    engineUnjammed.projectiles.push(mLostUnjammed);
    const unjammedReacquireShips = [reacquireTarget];
    prepareNavigationContext(unjammedReacquireShips);
    engineUnjammed.updateProjectiles(STEP, unjammedReacquireShips, new Map());
    expect(mLostUnjammed.targetId).toBe(reacquireTarget.id);

    const mLostJammed = makeMissile("m4", [0, 0], "dead_target");
    engineJammed.projectiles.length = 0;
    engineJammed.projectiles.push(mLostJammed);
    const jammedReacquireShips = [reacquireTarget, ew];
    prepareNavigationContext(jammedReacquireShips);
    engineJammed.updateProjectiles(STEP, jammedReacquireShips, new Map());
    expect(mLostJammed.targetId).toBe("dead_target");
  });

  it("reduces enemy strike_craft turnRate by 20% (0.80x) inside EW aura (non-stacking)", () => {
    const fighterPos: Vector2 = [0, 0];
    const target = makeShip("red_tgt", "cruiser", 1, [0, 500], Math.PI, 0);

    const fighterCycle = () => ({ heading: Math.PI / 2, speed: 280 });
    const makeNavContextSim = () => ({
      orders: new Map(),
      projectiles: [],
      shieldHaven: {
        protectedParent: () => null,
        moveGuest: () => false,
      } as never,
      ships: [],
      timeElapsed: 0,
    });

    // Unjammed fighter heading 0 (+X), turning toward target at [0, 500] (+Y).
    const f1 = makeShip("f1", "strike_craft", 0, fighterPos, 0, 1);
    const unjammedShips = [f1, target];
    prepareNavigationContext(unjammedShips);
    updateShipNavigation(f1, target, unjammedShips, STEP, makeNavContextSim(), fighterCycle);
    const unjammedTurn = f1.heading;

    // Jammed by 1 EW frigate within 600u.
    const f2 = makeShip("f2", "strike_craft", 0, fighterPos, 0, 2);
    const ew1 = makeShip("ew1", "ew_frigate", 1, [200, 0], Math.PI, 3);
    const jammed1Ships = [f2, target, ew1];
    const nav1 = prepareNavigationContext(jammed1Ships);
    expect(isJammedByEnemyEw(f2.pos[0], f2.pos[1], f2.team, nav1)).toBe(true);
    updateShipNavigation(f2, target, jammed1Ships, STEP, makeNavContextSim(), fighterCycle);
    const jammed1Turn = f2.heading;

    // Jammed by 2 overlapping EW frigates -> still 0.80x (non-stacking).
    const f3 = makeShip("f3", "strike_craft", 0, fighterPos, 0, 4);
    const ew2 = makeShip("ew2", "ew_frigate", 1, [-200, 0], Math.PI, 5);
    const jammed2Ships = [f3, target, ew1, ew2];
    prepareNavigationContext(jammed2Ships);
    updateShipNavigation(f3, target, jammed2Ships, STEP, makeNavContextSim(), fighterCycle);
    const jammed2Turn = f3.heading;

    expect(unjammedTurn).toBeCloseTo(HULL_PROFILES.strike_craft.turnRate * STEP, 5);
    expect(jammed1Turn).toBeCloseTo(HULL_PROFILES.strike_craft.turnRate * 0.8 * STEP, 5);
    expect(jammed2Turn).toBeCloseTo(jammed1Turn, 5);
    expect(EW_JAM_RADIUS).toBe(600);
  });

  it("steers unanchored ew_frigate toward the largest friendly combat cluster", () => {
    const ew = makeShip("blue_ew", "ew_frigate", 0, [-600, 0], 0, 0);
    const largeCluster = Array.from({ length: 10 }, (_, i) =>
      makeShip(`f_big_${i}`, "strike_craft", 0, [300 + (i % 3) * 30, 300 + Math.floor(i / 3) * 30], 0, i + 1),
    );
    const smallCluster = Array.from({ length: 3 }, (_, i) =>
      makeShip(`f_small_${i}`, "strike_craft", 0, [300 + i * 30, -600], 0, i + 20),
    );
    const enemy = makeShip("red_corv", "corvette", 1, [1000, 300], Math.PI, 30);
    const ships = [ew, ...largeCluster, ...smallCluster, enemy];

    prepareNavigationContext(ships);
    const vel = supportVelocity(ew, ships, undefined);

    // Moves forward (+X) and toward the larger cluster (+Y), not retreating (-X).
    expect(vel[0]).toBeGreaterThan(0);
    expect(vel[1]).toBeGreaterThan(0);
  });

  it("biases strike_craft staging/egress toward ew_frigate against light enemies and ignores it near enemy capitals or missile frigates", () => {
    const runMission = (extraEnemy?: ShipState) => {
      const ew = makeShip("blue_ew", "ew_frigate", 0, [-500, 0], 0, 0);
      const fighter = makeShip("blue_f1", "strike_craft", 0, [0, 0], 0, 1);
      const lightEnemy = makeShip("red_corv", "corvette", 1, [800, 0], Math.PI, 2);
      const ships = extraEnemy ? [ew, fighter, lightEnemy, extraEnemy] : [ew, fighter, lightEnemy];
      const nav = prepareNavigationContext(ships);
      const system = new FighterMissionSystem(
        {
          timeElapsed: 0,
          orders: new Map<number, GroupOrder>(),
          projectiles: [],
        },
        () => {},
      );
      system.ensureWings(ships);
      system.updateWings(ships, nav);
      const wing = (system as unknown as { wings: Array<{ rally: Vector2 }> }).wings[0];

      fighter.fighterPhase = "egress";
      const egressDecision = system.updateCycle(fighter, lightEnemy, STEP, ships, nav);
      return { ew, rally: wing.rally, egressDecision };
    };

    // Light enemies only: staging rally stays within 300u of ew_frigate, and egress turns back toward ew_frigate.
    const lightOnly = runMission();
    expect(Math.hypot(lightOnly.rally[0] - lightOnly.ew.pos[0], lightOnly.rally[1] - lightOnly.ew.pos[1])).toBeLessThanOrEqual(300);
    expect(Math.cos(lightOnly.egressDecision.heading)).toBeLessThan(0);

    // Enemy capital within 1100u: anti-camp safeguard ignores EW rally bias.
    const withCapital = runMission(makeShip("red_cruiser", "cruiser", 1, [900, 0], Math.PI, 3));
    expect(Math.hypot(withCapital.rally[0] - withCapital.ew.pos[0], withCapital.rally[1] - withCapital.ew.pos[1])).toBeGreaterThan(500);

    // Enemy missile_frigate within 1100u of ew_frigate: anti-camp safeguard ignores EW rally bias.
    const withMissileFrigate = runMission(
      makeShip("red_mf", "missile_frigate", 1, [-500, 900], Math.PI, 4),
    );
    expect(
      Math.hypot(
        withMissileFrigate.rally[0] - withMissileFrigate.ew.pos[0],
        withMissileFrigate.rally[1] - withMissileFrigate.ew.pos[1],
      ),
    ).toBeGreaterThan(500);
  });

  it("advances ew_frigate to support strike craft when a carrier is unthreatened and disperses two ew_frigates", () => {
    const carrier = makeShip("blue_cv", "carrier", 0, [-1200, 0], 0, 0);
    const ew1 = makeShip("blue_ew_1", "ew_frigate", 0, [-1000, 0], 0, 1);
    ew1.id = "blue_ew_1";
    const ew2 = makeShip("blue_ew_2", "ew_frigate", 0, [-1000, 50], 0, 2);
    ew2.id = "blue_ew_2";
    const fighters = Array.from({ length: 6 }, (_, i) =>
      makeShip(`blue_f_${i}`, "strike_craft", 0, [200 + i * 20, 0], 0, 10 + i),
    );
    const distantEnemy = makeShip("red_f", "strike_craft", 1, [900, 0], Math.PI, 30);
    const ships = [carrier, ew1, ew2, ...fighters, distantEnemy];

    prepareNavigationContext(ships);
    const vel1 = supportVelocity(ew1, ships, undefined);
    const vel2 = supportVelocity(ew2, ships, undefined);
    // Both advance toward the frontline cluster (+X) despite carrier presence, and spread laterally (Y).
    expect(vel1[0]).toBeGreaterThan(0);
    expect(vel2[0]).toBeGreaterThan(0);
    expect(Math.abs(vel1[1] - vel2[1])).toBeGreaterThan(50);

    // When a carrier is directly threatened at close range, ew_frigate falls back to carrier escort.
    const closeThreat = makeShip("red_close", "corvette", 1, [-750, 0], Math.PI, 31);
    const threatenedShips = [carrier, ew1, ...fighters, closeThreat];
    prepareNavigationContext(threatenedShips);
    const escortVel = supportVelocity(ew1, threatenedShips, undefined);
    expect(escortVel[0]).toBeLessThan(0);
  });
});
