import { describe, expect, it } from "vitest";
import {
  ARENA_RADIUS,
  configureArena,
  DEFAULT_ARENA_RADIUS,
} from "../src/engine/arenaBoundary";
import {
  circleContactFraction,
  createMapObstacles,
  mapObstacleHitFraction,
  resolveMapContacts,
} from "../src/engine/battleMaps";
import { CollisionContactSolver } from "../src/engine/collisionContactSolver";
import {
  FighterMissionSystem,
  swarmFlakFear,
  wingSlotOffset,
} from "../src/engine/fighterMissionSystem";
import { acquireMountTarget, capitalFinishPriority, mountPosition } from "../src/engine/fireControl";
import { buildFleetFromSlots, computeDynamicArenaRadius } from "../src/engine/fleetBuilder";
import { calculateSeparation } from "../src/engine/flightBehaviors";
import {
  capitalIntent,
  limitVelocity,
  obstacleFlankingVelocity,
  rescueRouteRisk,
  scoutVelocity,
  supportVelocity,
  tenderRescueTarget,
} from "../src/engine/flightControl";
import { clamp, vecAdd, vecDistance, vecDot, vecScale, vecSub } from "../src/engine/math2d";
import {
  blendMediumSquadVelocity,
  MediumSquadState,
  mediumSquadSlotOffset,
  partitionMediumSquadSizes,
} from "../src/engine/mediumSquadSystem";
import {
  NavigationContext,
  NavigationNeighborhoodCache,
  prepareNavigationContext,
} from "../src/engine/navigationContext";
import {
  obstacleCourseCorrection,
  obstacleFlankingWaypoint,
} from "../src/engine/obstacleNavigation";
import { activeShieldRadius, isCapitalShip, shieldEnvelopeRadius } from "../src/engine/shieldGeometry";
import { ShieldHavenSystem } from "../src/engine/shieldHaven";
import {
  findNavigationTarget,
  hostileFlakThreats,
  updateShipNavigation,
} from "../src/engine/shipNavigationSystem";
import { flakThreatRadius } from "../src/engine/shipProfiles";
import { ClientCombatSimulation } from "../src/engine/simulation";
import { INTEL_GHOST, INTEL_SPOTTED, TeamIntel } from "../src/engine/teamIntel";
import type {
  GroupOrder,
  HullClass,
  ProjectileState,
  ShipState,
  Vector2,
} from "../src/types/combat";

function ship(hullClass: HullClass) {
  const result = buildFleetFromSlots([{ id: hullClass, hullClass, groupId: 1 }], 0, 0, 0)[0];
  result.pos = [0, 0];
  result.velocity = [0, 0];
  return result;
}

describe("predictive obstacle sphere casting", () => {
  it("routes ingress tangent to a friendly capital shield before reaching it", () => {
    const craft = ship("strike_craft");
    const capital = ship("battleship");
    capital.pos = [500, 0];
    const correction = obstacleCourseCorrection(craft, [craft, capital], 200, 0);
    expect(Math.abs(correction)).toBeGreaterThan(0.2);
    expect(
      obstacleCourseCorrection(
        craft,
        [capital],
        200 * Math.cos(correction),
        200 * Math.sin(correction),
      ),
    ).toBe(0);
  });

  it("predicts a crossing capital and ignores one moving away faster", () => {
    const craft = ship("strike_craft");
    const capital = ship("battleship");
    capital.pos = [400, 400];
    capital.velocity = [0, -200];
    expect(Math.abs(obstacleCourseCorrection(craft, [capital], 200, 0))).toBeGreaterThan(0);
    capital.pos = [400, 0];
    capital.velocity = [300, 0];
    expect(obstacleCourseCorrection(craft, [capital], 200, 0)).toBe(0);
  });

  it("capitals ignore light craft but yield to massive debris", () => {
    const capital = ship("dreadnought");
    const obstacle = ship("corvette");
    obstacle.pos = [500, 0];
    expect(obstacleCourseCorrection(capital, [obstacle], 100, 0)).toBe(0);
    obstacle.isDebris = true;
    obstacle.isAlive = false;
    obstacle.size = 100;
    expect(Math.abs(obstacleCourseCorrection(capital, [obstacle], 100, 0))).toBeGreaterThan(0);
    obstacle.pos = [2000, 0];
    expect(obstacleCourseCorrection(capital, [obstacle], 100, 0)).toBe(0);
  });
});

describe("direct-fire obstacle flanking", () => {
  it("extends a tangent waypoint outside the cruiser clearance envelope", () => {
    const cruiser = ship("cruiser");
    const target = ship("battleship");
    cruiser.pos = [-600, 0];
    target.pos = [600, 0];
    const obstacles = createMapObstacles("megaboulder");
    const waypoint = obstacleFlankingWaypoint(cruiser, target, obstacles);
    expect(waypoint).not.toBeNull();
    if (!waypoint) throw new Error("Missing flanking waypoint");
    expect(Math.abs(waypoint[1])).toBeGreaterThan(obstacles[0].radius);
    const clearance = activeShieldRadius(cruiser) + obstacles[0].radius + 60;
    // A tangent may contact the envelope, but must never cross its interior.
    expect(
      circleContactFraction(
        cruiser.pos[0],
        cruiser.pos[1],
        waypoint[0] - cruiser.pos[0],
        waypoint[1] - cruiser.pos[1],
        clearance - 1e-6,
      ),
    ).toBe(Infinity);
    expect(obstacleFlankingWaypoint(cruiser, target, obstacles)).toEqual(waypoint);
  });

  it("leaves clear firing lines and missile-only hulls on their existing course", () => {
    const cruiser = ship("cruiser");
    const target = ship("battleship");
    cruiser.pos = [-600, 500];
    target.pos = [600, 500];
    const obstacles = createMapObstacles("megaboulder");
    expect(obstacleFlankingVelocity(cruiser, target, obstacles)).toBeNull();
    expect(obstacleFlankingVelocity(cruiser, target, [])).toBeNull();
    const frigate = ship("missile_frigate");
    frigate.pos = [-600, 0];
    target.pos = [600, 0];
    expect(obstacleFlankingVelocity(frigate, target, obstacles)).toBeNull();
  });

  it("also flanks when only the predicted firing line is obscured", () => {
    const cruiser = ship("cruiser");
    const target = ship("battleship");
    cruiser.pos = [-600, 500];
    target.pos = [600, 500];
    const obstacles = createMapObstacles("megaboulder");
    expect(mapObstacleHitFraction(obstacles, cruiser.pos, target.pos)).toBe(Infinity);
    expect(
      obstacleFlankingWaypoint(cruiser, target, obstacles, cruiser.pos, [600, -500]),
    ).not.toBeNull();
  });

  it("bounds incoming cruiser momentum while preserving boundary-orbit thrust", () => {
    const cruiser = ship("cruiser");
    const target = ship("battleship");
    const obstacles = createMapObstacles("megaboulder");
    const clearance = activeShieldRadius(cruiser) + obstacles[0].radius + 60;
    cruiser.pos = [-clearance, 0];
    cruiser.heading = 0;
    cruiser.velocity = [cruiser.maxSpeed, 0];
    target.id = "enemy";
    target.team = 1;
    target.pos = [600, 0];
    const ships = [cruiser, target];
    updateShipNavigation(
      cruiser,
      target,
      ships,
      1 / 60,
      {
        shieldHaven: new ShieldHavenSystem(),
        orders: new Map(),
        timeElapsed: 0,
        projectiles: [],
        ships,
        mapObstacles: obstacles,
      },
      () => ({ heading: 0, speed: 0 }),
    );
    expect(Math.hypot(...cruiser.pos)).toBeGreaterThanOrEqual(clearance);
    expect(cruiser.velocity[0]).toBeCloseTo(0);
    expect(Math.abs(cruiser.velocity[1])).toBeGreaterThan(0);
  });

  it.each([600, 1200])(
    "flies a cruiser around an asteroid and reacquires a firing solution from %s units away",
    (distance) => {
      const cruiser = ship("cruiser");
      const target = ship("battleship");
      cruiser.pos = [-distance, 0];
      cruiser.heading = 0;
      target.id = "enemy";
      target.team = 1;
      target.pos = [600, 0];
      const ships = [cruiser, target];
      const obstacles = createMapObstacles("megaboulder");
      const gun = cruiser.turrets.find((turret) => turret.weapon.weaponType === "beam_laser");
      if (!gun) throw new Error("Missing cruiser primary gun");
      expect(acquireMountTarget(cruiser, gun, target, ships, [], [], obstacles)).toBeNull();
      const context = {
        shieldHaven: new ShieldHavenSystem(),
        orders: new Map(),
        timeElapsed: 0,
        projectiles: [],
        ships,
        mapObstacles: obstacles,
      };
      let minimumDistance = distance;
      let solution = null;
      const dt = 1 / 60;
      for (let frame = 0; frame < 60 * 40; frame++) {
        context.timeElapsed = frame * dt;
        updateShipNavigation(cruiser, target, ships, dt, context, () => ({ heading: 0, speed: 0 }));
        minimumDistance = Math.min(minimumDistance, Math.hypot(...cruiser.pos));
        expect(Math.hypot(...cruiser.velocity)).toBeLessThanOrEqual(cruiser.maxSpeed + 1e-9);
        solution = acquireMountTarget(cruiser, gun, target, ships, [], [], obstacles);
        if (solution) break;
      }
      expect(minimumDistance).toBeGreaterThanOrEqual(
        activeShieldRadius(cruiser) + obstacles[0].radius + 60 - 1e-6,
      );
      expect(Math.abs(cruiser.pos[1])).toBeGreaterThan(obstacles[0].radius);
      expect(solution).not.toBeNull();
      expect(mapObstacleHitFraction(obstacles, mountPosition(cruiser, gun), target.pos)).toBe(
        Infinity,
      );
      expect(obstacleFlankingVelocity(cruiser, target, obstacles)).toBeNull();
    },
  );
});

function cadenceShip(hullClass: HullClass, id: string, team = 0): ShipState {
  const result = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, 0, 0)[0];
  result.id = id;
  result.pos = [0, 0];
  return result;
}

describe("navigation neighborhood reaction cadence", () => {
  it("reuses all neighborhood values and refreshes only the staggered cohort", () => {
    const ships = Array.from({ length: 12 }, (_, i) => cadenceShip("corvette", `ship-${i}`));
    const cache = new NavigationNeighborhoodCache();
    let previous = new NavigationContext(ships, cache);
    for (let tick = 2; tick <= 7; tick++) {
      const next = new NavigationContext([...ships], cache);
      for (const [index, pilot] of ships.entries()) {
        expect(next.localDensity.get(pilot) === previous.localDensity.get(pilot)).toBe(
          index % 6 !== tick % 6,
        );
        expect(next.anchors.get(pilot)).toBe(previous.anchors.get(pilot));
        expect(next.safe.get(pilot)).toBe(previous.safe.get(pilot));
        expect(next.isolated.get(pilot)).toBe(previous.isolated.get(pilot));
      }
      previous = next;
    }
  });

  it("shares an explicit battle cache between constructor and preparation calls", () => {
    const pilot = cadenceShip("corvette", "pilot");
    const fleet = [pilot];
    const cache = new NavigationNeighborhoodCache();
    const first = new NavigationContext(fleet, cache);
    expect(prepareNavigationContext(fleet, cache).localDensity.get(pilot)).toBe(
      first.localDensity.get(pilot),
    );
  });

  it("refreshes anchor, flak safety, density, and isolation when the pilot cohort reacts", () => {
    const pilot = cadenceShip("missile_frigate", "pilot");
    const near = cadenceShip("carrier", "near");
    const far = cadenceShip("carrier", "far");
    const flak = [cadenceShip("corvette", "flak-a"), cadenceShip("corvette", "flak-b")];
    near.pos = [100, 0];
    far.pos = [200, 0];
    const fleet = [pilot, near, far, ...flak];
    const cache = new NavigationNeighborhoodCache();
    const first = new NavigationContext(fleet, cache);
    expect(first.anchors.get(pilot)).toBe(near);
    expect(first.safe.get(pilot)).toBe(false);
    expect(first.localDensity.get(pilot)?.get(0)).toBe(5);
    expect(first.isolated.get(pilot)).toBe(false);
    for (const peer of [near, ...flak]) peer.pos = [2000, 0];
    for (let tick = 2; tick < 6; tick++) {
      const retained = new NavigationContext(fleet, cache);
      expect(retained.anchors.get(pilot)).toBe(near);
      expect(retained.safe.get(pilot)).toBe(false);
      expect(retained.localDensity.get(pilot)).toBe(first.localDensity.get(pilot));
      expect(retained.isolated.get(pilot)).toBe(false);
    }
    const reaction = new NavigationContext(fleet, cache);
    expect(reaction.anchors.get(pilot)).toBe(far);
    expect(reaction.safe.get(pilot)).toBe(true);
    expect(reaction.localDensity.get(pilot)?.get(0)).toBe(2);
    expect(reaction.isolated.get(pilot)).toBe(true);
  });

  it("keeps standalone snapshots fresh when a supporting peer moves", () => {
    const pilot = cadenceShip("missile_frigate", "pilot");
    const peer = cadenceShip("corvette", "peer");
    const fleet = [pilot, peer];
    expect(prepareNavigationContext(fleet).localDensity.get(pilot)?.get(0)).toBe(2);
    peer.pos = [2000, 0];
    expect(prepareNavigationContext(fleet).localDensity.get(pilot)?.get(0)).toBe(1);
  });

  it("reuses at exactly 18 units but invalidates displacement beyond that bound", () => {
    const pilot = cadenceShip("corvette", "pilot");
    const cache = new NavigationNeighborhoodCache();
    const first = new NavigationContext([pilot], cache);
    pilot.pos = [18, 0];
    const second = new NavigationContext([pilot], cache);
    expect(second.localDensity.get(pilot)).toBe(first.localDensity.get(pilot));
    pilot.pos = [18, 0.1];
    expect(new NavigationContext([pilot], cache).localDensity.get(pilot)).not.toBe(
      second.localDensity.get(pilot),
    );
  });

  it.each(["death", "docking", "debris", "team", "hull", "replacement", "addition", "removal"])(
    "invalidates immediately on fleet %s",
    (change) => {
      const pilot = cadenceShip("corvette", "pilot");
      const capital = cadenceShip("carrier", "capital");
      let fleet = [pilot, capital];
      const cache = new NavigationNeighborhoodCache();
      const first = new NavigationContext(fleet, cache);
      if (change === "death") capital.isAlive = false;
      if (change === "docking") capital.isDocked = true;
      if (change === "debris") capital.isDebris = true;
      if (change === "team") capital.team = 1;
      if (change === "hull") capital.hullClass = "strike_craft";
      if (change === "replacement") fleet = [pilot, cadenceShip("carrier", "capital")];
      if (change === "addition") fleet.push(cadenceShip("corvette", "new"));
      if (change === "removal") fleet = [pilot];
      const next = new NavigationContext(fleet, cache);
      expect(next.localDensity.get(pilot)).not.toBe(first.localDensity.get(pilot));
      if (["death", "docking", "debris", "team", "hull", "removal"].includes(change))
        expect(next.anchors.get(pilot)).toBeUndefined();
      if (change === "replacement") expect(next.anchors.get(pilot)).toBe(fleet[1]);
    },
  );

  it("invalidates flagship changes and capital haven envelope changes", () => {
    const pilot = cadenceShip("corvette", "pilot");
    const near = cadenceShip("carrier", "near");
    const far = cadenceShip("carrier", "far");
    far.pos = [1000, 0];
    const fleet = [pilot, near, far];
    const cache = new NavigationNeighborhoodCache();
    const first = new NavigationContext(fleet, cache);
    expect(first.anchors.get(pilot)).toBe(near);
    pilot.flagshipId = far.id;
    const second = new NavigationContext(fleet, cache);
    expect(second.anchors.get(pilot)).toBe(far);
    expect(second.localDensity.get(pilot)).not.toBe(first.localDensity.get(pilot));
    far.havenRadiusMultiplier = 1.2;
    expect(new NavigationContext(fleet, cache).localDensity.get(pilot)).not.toBe(
      second.localDensity.get(pilot),
    );
  });

  it("does not advance another battle's cadence", () => {
    const pilot = cadenceShip("corvette", "pilot");
    const fleet = [pilot];
    const cache = new NavigationNeighborhoodCache();
    const first = new NavigationContext(fleet, cache);
    const other = cadenceShip("corvette", "other");
    for (let i = 0; i < 8; i++) prepareNavigationContext([other]);
    expect(new NavigationContext(fleet, cache).localDensity.get(pilot)).toBe(
      first.localDensity.get(pilot),
    );
  });
});

function scalarShip(id: string, hullClass: HullClass, pos: Vector2, team = 0): ShipState {
  const result = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, 0, 0)[0];
  result.id = id;
  result.pos = pos;
  result.heading = 0;
  result.velocity = [0, 0];
  return result;
}

// Legacy vector stage with no navigation target: compare exact IEEE-754 results,
// including sequential shield projections and the final speed limit/integration.
function coastingVelocity(craft: ShipState, ships: ShipState[], dt: number): Vector2 {
  const forward: Vector2 = [Math.cos(craft.heading), Math.sin(craft.heading)];
  const right: Vector2 = [-Math.sin(craft.heading), Math.cos(craft.heading)];
  const forwardSpeed = vecDot(craft.velocity, forward);
  const lateralSpeed =
    vecDot(craft.velocity, right) *
    Math.max(0, 1 - dt * (craft.hullClass === "strike_craft" ? 2.5 : 5.0));
  const accel = craft.hullClass === "strike_craft" ? 240.0 : 110.0;
  let velocity = vecAdd(
    vecScale(forward, forwardSpeed + clamp(-forwardSpeed, -accel * dt, accel * dt)),
    vecScale(right, lateralSpeed),
  );
  if (craft.hullClass === "strike_craft") {
    for (const capital of ships) {
      if (!capital.isAlive || !isCapitalShip(capital)) continue;
      const distance = vecDistance(craft.pos, capital.pos);
      if (distance < 1e-6) continue;
      const clearance =
        shieldEnvelopeRadius(capital) + shieldEnvelopeRadius(craft) + craft.size * 3;
      const toward = vecScale(vecSub(capital.pos, craft.pos), 1 / distance);
      const closing = vecDot(vecSub(velocity, capital.velocity), toward);
      const safeClosing = Math.max(0, (distance - clearance) / 0.5);
      if (closing > safeClosing)
        velocity = vecSub(velocity, vecScale(toward, closing - safeClosing));
    }
  }
  return limitVelocity(velocity, craft.maxSpeed);
}

describe("scalar navigation invariants", () => {
  it("preserves flak order, inclusive range, and live eligibility with a prepared context", () => {
    const craft = scalarShip("craft", "strike_craft", [0, 0]);
    const first = scalarShip("first", "corvette", [0, 0], 2);
    const second = scalarShip("second", "corvette", [0, 0], 1);
    const initiallyDocked = scalarShip("docked", "corvette", [0, 0], 1);
    initiallyDocked.isDocked = true;
    const radius = flakThreatRadius(first);
    first.pos = [radius, 0];
    const far = scalarShip("far", "corvette", [radius + 1, 0], 1);
    const ships = [
      craft,
      first,
      scalarShip("ally", "corvette", [0, 0]),
      second,
      initiallyDocked,
      far,
    ];
    expect(hostileFlakThreats(craft, ships)).toEqual([first, second]);
    prepareNavigationContext(ships);
    expect(hostileFlakThreats(craft, ships)).toEqual([first, second]);
    first.isAlive = false;
    second.isDebris = true;
    initiallyDocked.isDocked = false;
    expect(hostileFlakThreats(craft, ships)).toEqual([initiallyDocked]);
  });

  it.each(["strike_craft", "cruiser"] as const)(
    "retains exact %s coasting velocity and position across shield projections",
    (hullClass) => {
      for (let sample = 0; sample < 24; sample++) {
        const craft = scalarShip(`craft-${sample}`, hullClass, [13.125, -29.75]);
        craft.heading = (sample - 12) * 0.237;
        craft.velocity = [Math.cos(sample) * 430.125, Math.sin(sample) * 317.75];
        const first = scalarShip("first", "battleship", [180.5, 35.25]);
        const second = scalarShip("second", "cruiser", [-115.25, -170.5], 1);
        const far = scalarShip("far", "carrier", [8000, 8000], 1);
        first.velocity = [-17.125, 23.75];
        second.velocity = [12.5, -8.125];
        const ships = [craft, first, second, far];
        const dt = sample % 2 ? 1 / 60 : 1 / 120;
        const expectedVelocity = coastingVelocity(craft, ships, dt);
        const expectedPos = vecAdd(craft.pos, vecScale(expectedVelocity, dt));
        updateShipNavigation(
          craft,
          null,
          ships,
          dt,
          {
            timeElapsed: 0,
            orders: new Map(),
            projectiles: [],
            ships,
            shieldHaven: new ShieldHavenSystem(),
          },
          () => ({ heading: 0, speed: 0 }),
        );
        for (const axis of [0, 1]) {
          expect(craft.velocity[axis]).toBe(expectedVelocity[axis]);
          expect(craft.pos[axis]).toBe(expectedPos[axis]);
        }
      }
    },
  );
});

describe("safe haven occupancy invariants", () => {
  it.each([false, true])(
    "counts live docked/debris occupants and preserves ties with context=%s",
    (prepared) => {
      const craft = scalarShip("craft", "strike_craft", [0, 0]);
      const first = scalarShip("first", "cruiser", [-500, 0]);
      const second = scalarShip("second", "cruiser", [500, 0]);
      const docked = scalarShip("docked", "strike_craft", [-500, 0]);
      docked.isDocked = true;
      docked.safeHavenId = first.id;
      const debris = scalarShip("debris", "strike_craft", [-500, 0]);
      debris.isDebris = true;
      debris.safeHavenId = first.id;
      const dead = scalarShip("dead", "strike_craft", [500, 0]);
      dead.isAlive = false;
      dead.safeHavenId = second.id;
      const enemy = scalarShip("enemy", "battleship", [4000, 0], 1);
      enemy.safeHavenId = second.id;
      const ships = [craft, first, second, docked, debris, dead, enemy];
      const context = {
        timeElapsed: 0,
        orders: new Map<number, GroupOrder>(),
        projectiles: [] as ProjectileState[],
      };
      const system = new FighterMissionSystem(context, () => {});
      system.ensureWings([craft]);
      if (prepared) prepareNavigationContext(ships);
      system.updateCycle(craft, enemy, 1 / 60, ships);
      expect(craft.safeHavenId).toBe(second.id);
      expect(craft.safeHavenTimer).toBe(2);

      // Critical damage ignores occupancy; equal distances retain the first anchor.
      craft.hullCurrent = craft.hullMax * 0.2;
      context.timeElapsed = 0.3;
      system.updateCycle(craft, enemy, 1 / 60, ships);
      expect(craft.safeHavenId).toBe(first.id);

      // An unexpired haven remains selected, then a live death invalidates the lookup.
      craft.hullCurrent = craft.hullMax;
      context.timeElapsed = 0.6;
      system.updateCycle(craft, enemy, 1 / 60, ships);
      expect(craft.safeHavenId).toBe(first.id);
      expect(craft.safeHavenTimer).toBe(2 - (0.6 - 0.3));
      first.isAlive = false;
      context.timeElapsed = 0.9;
      system.updateCycle(craft, enemy, 1 / 60, ships);
      expect(craft.safeHavenId).toBe(second.id);
    },
  );
});

const GRID_HULLS: HullClass[] = [
  "strike_craft",
  "corvette",
  "missile_frigate",
  "cruiser",
  "battleship",
  "dreadnought",
  "carrier",
  "tender",
];

function makeGridShip(index: number): ShipState {
  const hullClass = GRID_HULLS[index % GRID_HULLS.length];
  const result = buildFleetFromSlots([{ id: `${index}`, hullClass, groupId: 1 }], index % 3, 0, 0)[0];
  result.id = `${index}`;
  return result;
}

function expectFullScan(ships: ShipState[]): void {
  // This array has no prepared context, so it exercises the unchanged all-peer narrowphase.
  const unindexed = [...ships];
  for (const peer of ships) {
    const expected = calculateSeparation(peer, unindexed);
    const actual = calculateSeparation(peer, ships);
    expect(Object.is(actual[0], expected[0])).toBe(true);
    expect(Object.is(actual[1], expected[1])).toBe(true);
  }
}

describe("separation spatial broadphase", () => {
  it("is bit-identical to full scans across hulls, shields, velocities and storage orders", () => {
    const cache = new NavigationNeighborhoodCache();
    let seed = 123456789;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    for (let epoch = 0; epoch < 8; epoch++) {
      const ships = Array.from({ length: 96 }, (_, index) => {
        const peer = makeGridShip(index);
        peer.pos = [(random() - 0.5) * 6500, (random() - 0.5) * 6500];
        peer.velocity = [(random() - 0.5) * 600, (random() - 0.5) * 600];
        peer.heading = random() * Math.PI * 2;
        peer.size *= 0.5 + random() * 4;
        peer.havenRadiusMultiplier = 1 + random() * 2;
        if (index % 5 === 0) peer.shieldCurrent = 0;
        if (index % 11 === 0) peer.isDocked = true;
        if (index % 13 === 0) peer.isDebris = true;
        if (index % 17 === 0) peer.isAlive = false;
        return peer;
      });
      // Multiple contributing cells and coincident peers exercise addition order and ID ties.
      for (let index = 1; index < 16; index++) ships[index].pos = [index * 23, index % 3];
      ships[0].pos = [...ships[1].pos];
      ships.reverse();
      prepareNavigationContext(ships, cache);
      expectFullScan(ships);
      ships[3].isAlive = false;
      ships[10].isAlive = true;
      expectFullScan(ships);
    }
  });

  it("keeps distant braking peers, enlarged envelopes and arena overflow conservative", () => {
    const ships = Array.from({ length: 8 }, (_, index) => makeGridShip(index));
    for (const peer of ships) {
      peer.pos = [12000 + Number(peer.id) * 110, -12000];
      peer.velocity = [0, 0];
    }
    ships[0].pos = [0, 0];
    ships[0].velocity = [1600, 700];
    ships[1].pos = [3000, 1000];
    ships[1].velocity = [-1600, -700];
    ships[3].size = 1500;
    ships[3].havenRadiusMultiplier = 4;
    prepareNavigationContext(ships);
    expectFullScan(ships);
    expect(calculateSeparation(ships[0], [...ships])).not.toEqual([0, 0]);
  });

  it("prunes remote cells, yields ascending source indices and reuses epoch storage", () => {
    const cache = new NavigationNeighborhoodCache();
    const ships = Array.from({ length: 300 }, (_, index) => {
      const peer = makeGridShip(index);
      peer.pos = index < 4 ? [index * 10, 0] : [1500, 1500];
      peer.velocity = [0, 0];
      return peer;
    });
    const boundaryIndices = [31, 32, 63, 64, 255, 256, 299];
    // Keep boundary indices within the same SPATIAL_CELL_SIZE (512) bucket as ships[0] at [0, 0].
    for (const index of boundaryIndices) ships[index].pos = [index % 2 ? -150 : 150, 0];
    const grid = prepareNavigationContext(ships, cache).separationGrid;
    grid.query(ships[0]);
    const indices: number[] = [];
    for (let index = grid.nextIndex(0); index < ships.length; index = grid.nextIndex(index + 1))
      indices.push(index);
    expect(indices).toEqual([0, 1, 2, 3, ...boundaryIndices]);
    expectFullScan(ships);
    ships[5].pos = [25, 0];
    expect(prepareNavigationContext(ships, cache).separationGrid).toBe(grid);
    grid.query(ships[0]);
    expect(grid.nextIndex(4)).toBe(5);
    expectFullScan(ships);
    prepareNavigationContext([], cache).separationGrid.query(ships[0]);
    expect(grid.nextIndex(0)).toBe(0);
  });

  it("falls back for source-array aliases whose membership differs from the snapshot", () => {
    const source = [makeGridShip(0), makeGridShip(1), makeGridShip(2)];
    const snapshot = [source[0], source[2]];
    for (const peer of source) {
      peer.pos = [Number(peer.id) * 10, 0];
      peer.velocity = [0, 0];
    }
    prepareNavigationContext(snapshot, new NavigationNeighborhoodCache(), [], source);
    expectFullScan(source);
  });
});

function wave9Ship(hullClass: HullClass, id: string, x = 0, team = 0) {
  const result = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, 0, 0)[0];
  result.id = id;
  result.pos = [x, 0];
  result.velocity = [0, 0];
  return result;
}

const wave9Order = { groupId: 1, priority: "capitals", stance: "optimal_range" } as const;

describe("wave 9 tactical coordination", () => {
  it("rescues globally and balances capital importance with distance", () => {
    const tender = wave9Ship("tender", "t");
    const dread = wave9Ship("dreadnought", "d", 1600);
    const frigate = wave9Ship("missile_frigate", "f", 900);
    dread.shieldCurrent = frigate.shieldCurrent = 0;
    expect(tenderRescueTarget(tender, [tender, frigate, dread])).toBe(dread);
    const nearer = wave9Ship("dreadnought", "n", 1000);
    nearer.shieldCurrent = 0;
    expect(tenderRescueTarget(tender, [dread, nearer])).toBe(nearer);
  });

  it("rescues heavy capitals through dense crossfire while vetoing exposed light allies", () => {
    const tender = wave9Ship("tender", "t");
    const wounded = wave9Ship("dreadnought", "d", 1800);
    wounded.shieldCurrent = 0;
    const a = wave9Ship("battleship", "a", 900, 1);
    const b = wave9Ship("dreadnought", "b", 1000, 1);
    const ships = [tender, wounded, a, b];
    expect(rescueRouteRisk(tender, wounded, ships)).toBeGreaterThanOrEqual(1.5);
    expect(tenderRescueTarget(tender, ships)).toBe(wounded);
    const clearance = activeShieldRadius(wounded) + activeShieldRadius(tender) + 30;
    tender.pos = [wounded.pos[0] + clearance, 0];
    expect(supportVelocity(tender, ships)).toEqual([0, 0]);
    const exposed = wave9Ship("missile_frigate", "f", 1800);
    exposed.shieldCurrent = 0;
    tender.pos = [0, 0];
    expect(tenderRescueTarget(tender, [tender, exposed, a, b])).toBeUndefined();
  });

  it("routes a front-side tender around the capital instead of through its hull", () => {
    const tender = wave9Ship("tender", "t", 300);
    const wounded = wave9Ship("dreadnought", "d");
    wounded.shieldCurrent = 0;
    const enemy = wave9Ship("battleship", "e", 900, 1);
    const ships = [tender, wounded, enemy];
    expect(tenderRescueTarget(tender, ships)).toBe(wounded);
    const velocity = supportVelocity(tender, ships);
    expect(velocity[1]).not.toBe(0);
    const closestTime = Math.max(
      0,
      -(tender.pos[0] * velocity[0]) / (velocity[0] ** 2 + velocity[1] ** 2),
    );
    const closestDistance = Math.hypot(
      tender.pos[0] + velocity[0] * closestTime,
      velocity[1] * closestTime,
    );
    expect(closestDistance).toBeGreaterThan(wounded.size + tender.size);
  });

  it("wounded capitals rendezvous with tenders beyond 800 units", () => {
    const wounded = wave9Ship("battleship", "b");
    wounded.shieldCurrent = 0;
    wounded.hullCurrent = wounded.hullMax * 0.2;
    wounded.heading = 0;
    const tender = wave9Ship("tender", "t", 1400);
    const context = new ClientCombatSimulation();
    updateShipNavigation(wounded, null, [wounded, tender], 0.1, context, () => ({
      heading: 0,
      speed: 0,
    }));
    expect(wounded.velocity[0]).toBeGreaterThan(0);
  });

  it("heavy ships share finishing locks across groups without saturation penalties", () => {
    const heavy = wave9Ship("battleship", "h");
    const target = wave9Ship("carrier", "c", 700, 1);
    target.shieldCurrent = 0;
    target.velocity = [100, 0];
    const alternative = wave9Ship("carrier", "other", 650, 1);
    const allies = Array.from({ length: 4 }, (_, i) => {
      const ally = wave9Ship("battleship", `ally${i}`);
      ally.groupId = i + 2;
      ally.navigationTargetId = target.id;
      return ally;
    });
    const ships = [heavy, target, alternative, ...allies];
    expect(capitalFinishPriority(heavy, target, ships)).toBe(9);
    expect(findNavigationTarget(heavy, wave9Order, ships)).toBe(target);
    for (const ally of allies) ally.groupId = heavy.groupId;
    expect(findNavigationTarget(heavy, wave9Order, ships)).toBe(target);
    target.shieldCurrent = 1;
    expect(capitalFinishPriority(heavy, target, ships)).toBe(0);
  });

  it("closes on exposed retreaters and resumes standoff after shield recovery", () => {
    const heavy = wave9Ship("battleship", "h");
    const target = wave9Ship("carrier", "c", 650, 1);
    target.velocity = [80, 0];
    target.shieldCurrent = 0;
    const aggressive = capitalIntent(heavy, target, [heavy, target], wave9Order);
    target.shieldCurrent = target.shieldMax;
    const normal = capitalIntent(heavy, target, [heavy, target], wave9Order);
    expect(aggressive.velocity[0]).toBeGreaterThan(normal.velocity[0]);
    expect(aggressive.velocity[0]).toBeGreaterThan(0);
  });

  it("aligns a shieldless cruiser heading with its escape vector and retreats at full maxSpeed", () => {
    const cruiser = wave9Ship("cruiser", "cr", 0);
    const enemy = wave9Ship("battleship", "en", 350, 1);
    enemy.pos = [350, 120];
    cruiser.shieldCurrent = 0;
    const intent = capitalIntent(cruiser, enemy, [cruiser, enemy], wave9Order);
    expect(intent.velocity[0]).toBeLessThan(0);
    expect(Math.hypot(...intent.velocity)).toBeCloseTo(cruiser.maxSpeed, 6);
    expect(intent.heading).toBeCloseTo(Math.atan2(intent.velocity[1], intent.velocity[0]), 6);
  });

  it("pulls back a low-shield cruiser away from close threat centroid when an ally remains", () => {
    const healthy = wave9Ship("cruiser", "cr_ok", 0);
    const lowShield = wave9Ship("cruiser", "cr_low", 0);
    const ally = wave9Ship("cruiser", "ally", -400, 0);
    const enemy = wave9Ship("battleship", "en", 550, 1);
    enemy.pos = [550, 80];
    lowShield.shieldCurrent = lowShield.shieldMax * 0.1;
    const healthyIntent = capitalIntent(healthy, enemy, [healthy, ally, enemy], wave9Order);
    const lowIntent = capitalIntent(lowShield, enemy, [lowShield, ally, enemy], wave9Order);
    expect(lowIntent.velocity[0]).toBeLessThan(0);
    expect(lowIntent.velocity[0]).toBeLessThan(healthyIntent.velocity[0]);
    expect(Math.hypot(...lowIntent.velocity)).toBeCloseTo(lowShield.maxSpeed, 6);
    expect(lowIntent.heading).toBeCloseTo(
      Math.atan2(lowIntent.velocity[1], lowIntent.velocity[0]),
      6,
    );
  });

  it("keeps cruiser in shield-recovery pullback from 10% through 30% until 55%", () => {
    const healthy = wave9Ship("cruiser", "cr_hyst_ok", 0);
    const cruiser = wave9Ship("cruiser", "cr_hyst", 0);
    const ally = wave9Ship("cruiser", "ally_hyst", -400, 0);
    const enemy = wave9Ship("battleship", "en_hyst", 550, 1);
    enemy.pos = [550, 80];
    const healthyIntent = capitalIntent(healthy, enemy, [healthy, ally, enemy], wave9Order);
    const ships = [cruiser, ally, enemy];

    cruiser.shieldCurrent = cruiser.shieldMax * 0.1;
    const enterIntent = capitalIntent(cruiser, enemy, ships, wave9Order);
    expect(enterIntent.velocity[0]).toBeLessThan(healthyIntent.velocity[0]);
    expect(Math.hypot(...enterIntent.velocity)).toBeCloseTo(cruiser.maxSpeed, 6);

    cruiser.shieldCurrent = cruiser.shieldMax * 0.3;
    const holdIntent = capitalIntent(cruiser, enemy, ships, wave9Order);
    expect(holdIntent.velocity[0]).toBeLessThan(healthyIntent.velocity[0]);
    expect(Math.hypot(...holdIntent.velocity)).toBeCloseTo(cruiser.maxSpeed, 6);

    cruiser.shieldCurrent = cruiser.shieldMax * 0.55;
    const exitIntent = capitalIntent(cruiser, enemy, ships, wave9Order);
    expect(exitIntent.velocity[0]).toBeCloseTo(healthyIntent.velocity[0], 6);
    expect(Math.hypot(...exitIntent.velocity)).toBeLessThan(cruiser.maxSpeed);
  });

  it("requires four committed attackers for swarm courage", () => {
    const corvette = wave9Ship("corvette", "c", 400, 1);
    const fighters = Array.from({ length: 4 }, (_, i) => {
      const fighter = wave9Ship("strike_craft", `f${i}`);
      fighter.fighterPhase = "attack";
      fighter.navigationTargetId = corvette.id;
      return fighter;
    });
    expect(swarmFlakFear(fighters[0], corvette, fighters.slice(0, 3))).toBe(1);
    expect(swarmFlakFear(fighters[0], corvette, fighters)).toBe(0.5);
    fighters[3].fighterPhase = "recover";
    expect(swarmFlakFear(fighters[0], corvette, fighters)).toBe(1);
  });

  it("caches obstacle avoidance side while the same obstacle remains active", () => {
    const mover = wave9Ship("cruiser", "m0", -500);
    const obstacle = wave9Ship("battleship", "obs0", 0);
    // Slightly above bearing -> initial side is positive; then slightly below -> must keep cached side.
    const first = obstacleCourseCorrection(mover, [mover, obstacle], 100, 1);
    const second = obstacleCourseCorrection(mover, [mover, obstacle], 100, -1);
    expect(Math.abs(first)).toBeGreaterThan(0);
    expect(Math.sign(second)).toBe(Math.sign(first));
  });

  it("prefers INTEL_SPOTTED over transient INTEL_GHOST pings and retains previous target across hulls", () => {
    const intel = new TeamIntel();
    const frigate = wave9Ship("missile_frigate", "f0", 0, 0);
    frigate.shipSlot = 0;
    const spotted = wave9Ship("cruiser", "e_spotted", 600, 1);
    spotted.shipSlot = 1;
    const ghost = wave9Ship("cruiser", "e_ghost", 350, 1);
    ghost.shipSlot = 2;

    intel.teams[0].status[1] = INTEL_SPOTTED;
    intel.teams[0].lastSeenTick[1] = 10;
    intel.teams[0].status[2] = INTEL_GHOST;
    intel.teams[0].lastSeenTick[2] = 10;
    intel.teams[0].ghostExpireTick[2] = 200;

    const ships = [frigate, spotted, ghost];
    // Closer ghost must not yank committed spotted target.
    expect(
      findNavigationTarget(frigate, wave9Order, ships, spotted.id, undefined, undefined, intel),
    ).toBe(spotted);

    // Non-combatCapital retains previous valid spotted target when a slightly closer rival appears.
    const closerSpotted = wave9Ship("cruiser", "e_closer", 560, 1);
    closerSpotted.shipSlot = 3;
    intel.teams[0].status[3] = INTEL_SPOTTED;
    intel.teams[0].lastSeenTick[3] = 10;
    expect(
      findNavigationTarget(
        frigate,
        wave9Order,
        [frigate, spotted, closerSpotted],
        spotted.id,
        undefined,
        undefined,
        intel,
      ),
    ).toBe(spotted);
  });

  it("attenuates back-rank corvette approach when separation is active", () => {
    const front = wave9Ship("corvette", "c_front", 0, 0);
    const back = wave9Ship("corvette", "c_back", -40, 0);
    const enemy = wave9Ship("corvette", "e0", 400, 1);
    const ships = [front, back, enemy];
    const sim = new ClientCombatSimulation();
    updateShipNavigation(back, enemy, ships, 1 / 60, sim, () => ({ heading: 0, speed: 0 }));
    // Back-rank corvette must not shove forward (+X) into the front-rank corvette inside separation clearance.
    expect(back.velocity[0]).toBeLessThanOrEqual(0);
  });

  it("retains committed in-range corvette wolfpack target even when 4+ allies are assigned to it", () => {
    const corvette = wave9Ship("corvette", "c0", 0, 0);
    const committed = wave9Ship("corvette", "e_committed", 250, 1);
    const alternative = wave9Ship("corvette", "e_alt", 260, 1);
    const allies = Array.from({ length: 4 }, (_, i) => {
      const ally = wave9Ship("corvette", `ally${i}`, -20 * (i + 1), 0);
      ally.navigationTargetId = committed.id;
      return ally;
    });
    const ships = [corvette, ...allies, committed, alternative];
    // Committed corvette must not drop its in-range target due to the >=4 assignment saturation cliff.
    expect(findNavigationTarget(corvette, wave9Order, ships, committed.id)).toBe(committed);
    // Uncommitted corvette still spreads to the unsaturated target.
    expect(findNavigationTarget(corvette, wave9Order, ships)).toBe(alternative);
  });
});

describe("fighter wings of 7 and phase-adaptive formations", () => {
  function wingFighter(id: string, x: number, y: number) {
    const f = wave9Ship("strike_craft", id, x, 0);
    f.pos = [x, y];
    return f;
  }

  it("forms single wings up to 7 craft and splits 8+ craft evenly", () => {
    const context = { timeElapsed: 0, orders: new Map<number, GroupOrder>(), projectiles: [] };
    const seven = Array.from({ length: 7 }, (_, i) => wingFighter(`f${i}`, -600, i * 20));
    const system7 = new FighterMissionSystem(context, () => {});
    system7.ensureWings(seven);
    expect(system7.getVisuals()).toHaveLength(1);
    expect(seven.map((s) => s.wingSlot)).toEqual([3, 2, 1, 0, -1, -2, -3]);

    const eight = Array.from({ length: 8 }, (_, i) => wingFighter(`g${i}`, -600, i * 20));
    const system8 = new FighterMissionSystem(context, () => {});
    system8.ensureWings(eight);
    expect(system8.getVisuals().map((w) => w.members.length)).toEqual([4, 4]);
  });

  it("compacts healthy wing slots dynamically when a member is lost or recovering", () => {
    const context = { timeElapsed: 0, orders: new Map<number, GroupOrder>(), projectiles: [] };
    const fighters = Array.from({ length: 7 }, (_, i) => wingFighter(`f${i}`, -600, i * 20));
    const enemy = wave9Ship("battleship", "target", 1200, 1);
    const system = new FighterMissionSystem(context, () => {});
    system.ensureWings([...fighters, enemy]);
    // Remove f1 (dead/missing from aliveShips) and mark f4 as recovering.
    fighters[4].carrierRecovering = true;
    const alive = [...fighters.filter((_, i) => i !== 1), enemy];
    system.updateWings(alive);
    const healthy = fighters.filter((_, i) => i !== 1 && i !== 4);
    expect(healthy.map((s) => s.wingSlot)).toEqual([-2, -1, 0, 1, 2]);
  });

  it("adapts slot offsets across staging/rejoin, attack, and egress phases", () => {
    expect(wingSlotOffset(2, "staging")).toEqual([-52, 84]);
    expect(wingSlotOffset(2, "rejoin")).toEqual([-52, 84]);
    expect(wingSlotOffset(2, "attack")).toEqual([-28, 110]);
    expect(wingSlotOffset(2, "egress")).toEqual([-40, 150]);
    expect(wingSlotOffset(-2, "egress")).toEqual([-40, -150]);
    expect(wingSlotOffset(0, "egress")).toEqual([-0, 20]);
  });

  it("groups free ring-spawned fighters by polar angle around the enemy centroid", () => {
    const context = { timeElapsed: 0, orders: new Map<number, GroupOrder>(), projectiles: [] };
    const enemy = wave9Ship("battleship", "target", 0, 1);
    enemy.pos = [0, 0];
    const ring = Array.from({ length: 14 }, (_, i) => {
      const angle = (i / 14) * Math.PI * 2 - Math.PI;
      return wingFighter(`r${i}`, Math.cos(angle) * 900, Math.sin(angle) * 900);
    });
    const system = new FighterMissionSystem(context, () => {});
    system.ensureWings([...ring, enemy]);
    const visuals = system.getVisuals();
    expect(visuals).toHaveLength(2);
    for (const wing of visuals) {
      const ys = wing.members.map((id) => ring.find((f) => f.id === id)!.pos[1]);
      const allNonPos = ys.every((y) => y <= 1e-6);
      const allNonNeg = ys.every((y) => y >= -1e-6);
      expect(allNonPos || allNonNeg).toBe(true);
    }
  });
});

describe("medium squads (9+ corvettes and missile frigates)", () => {
  it("partitions 9+ ships into balanced 2-4 ship squads favoring size 3", () => {
    expect(partitionMediumSquadSizes(9)).toEqual([3, 3, 3]);
    expect(partitionMediumSquadSizes(10)).toEqual([4, 3, 3]);
    expect(partitionMediumSquadSizes(11)).toEqual([4, 4, 3]);
    expect(partitionMediumSquadSizes(12)).toEqual([3, 3, 3, 3]);
    expect(mediumSquadSlotOffset("corvette", 1)).toEqual([-50, -75]);
    expect(mediumSquadSlotOffset("corvette", 2)).toEqual([-50, 75]);
    expect(mediumSquadSlotOffset("missile_frigate", 1)).toEqual([-65, -95]);
    expect(mediumSquadSlotOffset("missile_frigate", 2)).toEqual([-65, 95]);
  });

  it("forms squads only at 9+ ships and only disbands/regroups when a squad leader dies", () => {
    const state = new MediumSquadState();
    const eight = Array.from({ length: 8 }, (_, i) =>
      wave9Ship("corvette", `c${String(i).padStart(2, "0")}`, -400, 0),
    );
    state.update(eight);
    expect(state.getSquads()).toHaveLength(0);

    const ten = Array.from({ length: 10 }, (_, i) =>
      wave9Ship("corvette", `c${String(i).padStart(2, "0")}`, -400, 0),
    );
    state.update(ten);
    expect(state.getSquads().map((s) => s.members.length)).toEqual([4, 3, 3]);
    const squad0 = state.getSquads()[0];
    const squad1 = state.getSquads()[1];
    const squad2 = state.getSquads()[2];

    // Wingman death in squad0 must NOT disband or regroup any squad.
    ten[1].isAlive = false;
    state.update(ten.filter((s) => s.isAlive));
    expect(state.getSquads()).toHaveLength(3);
    expect(state.getSquads()[0]).toBe(squad0);
    expect(state.getSquads()[0].members.map((m) => m.id)).toEqual(["c00", "c02", "c03"]);
    expect(state.getSquads()[1]).toBe(squad1);
    expect(state.getSquads()[2]).toBe(squad2);

    // Leader death in squad0 disbands squad0 and regroups its 2 survivors; squad1 & squad2 stay intact.
    ten[0].isAlive = false;
    state.update(ten.filter((s) => s.isAlive));
    // Total alive is now 8 (< 9), so survivors become solo while squad1 & squad2 remain intact.
    expect(state.getSquads()).toHaveLength(2);
    expect(state.get(ten[2])).toBeUndefined();
    expect(state.get(ten[3])).toBeUndefined();
    expect(state.getSquads()).toContain(squad1);
    expect(state.getSquads()).toContain(squad2);
  });

  it("regroups disbanded survivors into a new squad when bucket remains >= 9", () => {
    const state = new MediumSquadState();
    const twelve = Array.from({ length: 12 }, (_, i) =>
      wave9Ship("missile_frigate", `f${String(i).padStart(2, "0")}`, -400, 1),
    );
    state.update(twelve);
    expect(state.getSquads().map((s) => s.members.length)).toEqual([3, 3, 3, 3]);

    // Leader of first squad dies -> 11 alive (>= 9), 2 survivors regroup into a 2-ship squad.
    twelve[0].isAlive = false;
    state.update(twelve.filter((s) => s.isAlive));
    expect(state.getSquads().map((s) => s.members.length)).toEqual([3, 3, 3, 2]);
    expect(state.get(twelve[1])?.leader).toBe(twelve[1]);
    expect(state.get(twelve[2])?.leader).toBe(twelve[1]);
  });

  it("shares leader target and blends flank pull while yielding to separation", () => {
    const squad = Array.from({ length: 9 }, (_, i) =>
      wave9Ship("corvette", `c${String(i).padStart(2, "0")}`, -400, 0),
    );
    const enemyA = wave9Ship("battleship", "enemy_a", 600, 0);
    const enemyB = wave9Ship("battleship", "enemy_b", 600, 200);
    const all = [...squad, enemyA, enemyB];
    const cache = new NavigationNeighborhoodCache();
    const ctx = prepareNavigationContext(all, cache);

    squad[0].navigationTargetId = enemyB.id;
    const wingmanTarget = findNavigationTarget(squad[1], wave9Order, all, undefined, null, ctx);
    expect(wingmanTarget).toBe(enemyB);

    // Wingman far from slot gets pulled toward leader's flank; high separation suppresses pull.
    squad[0].pos = [0, 0];
    squad[0].heading = 0;
    squad[1].pos = [0, 0];
    const base: Vector2 = [squad[1].maxSpeed, 0];
    const pulled = blendMediumSquadVelocity(squad[1], base, [0, 0], ctx.mediumSquads, ctx.byId);
    expect(pulled[1]).toBeLessThan(0);
    const yielded = blendMediumSquadVelocity(
      squad[1],
      base,
      [0, squad[1].maxSpeed],
      ctx.mediumSquads,
      ctx.byId,
    );
    expect(yielded).toEqual(base);
  });
});

describe("scout recon navigation", () => {
  it("clamps scout lateral drift tightly to 0.25 * maxSpeed", () => {
    const scout = wave9Ship("scout", "sc_drift", 0, 0);
    scout.heading = 0;
    // Inject strong sideways velocity
    scout.velocity = [40, scout.maxSpeed];
    const enemy = wave9Ship("cruiser", "enemy_c", 780, 1);
    const context = new ClientCombatSimulation();
    updateShipNavigation(scout, enemy, [scout, enemy], 1 / 60, context, () => ({
      heading: 0,
      speed: 0,
    }));
    const rightX = -Math.sin(scout.heading);
    const rightY = Math.cos(scout.heading);
    const lateralSpeed = Math.abs(scout.velocity[0] * rightX + scout.velocity[1] * rightY);
    expect(lateralSpeed).toBeLessThanOrEqual(scout.maxSpeed * 0.25 + 1e-6);
  });

  it("orbits enemy cluster at wide standoff, spreads from friendly scouts, and respects safeRadius * 0.85", () => {
    const scoutA = wave9Ship("scout", "sc_a", -400, 0);
    scoutA.pos = [0, 780];
    const scoutB = wave9Ship("scout", "sc_b", -400, 0);
    scoutB.pos = [40, 780];
    const enemy = wave9Ship("battleship", "en_bb", 0, 1);
    enemy.pos = [0, 0];
    const all = [scoutA, scoutB, enemy];
    const safeRadius = 2000;

    // Friendly scouts close together should push apart
    const sepVelA = scoutVelocity(scoutA, enemy, all, safeRadius);
    const sepVelB = scoutVelocity(scoutB, enemy, all, safeRadius);
    expect(sepVelA[0]).toBeLessThan(sepVelB[0]);

    // When far from safeRadius * 0.85, scout steers inward
    const outerScout = wave9Ship("scout", "sc_outer", 0, 0);
    outerScout.pos = [safeRadius * 0.88, 0];
    const outerVel = scoutVelocity(outerScout, enemy, [outerScout, enemy], safeRadius);
    expect(outerVel[0]).toBeLessThan(0);

    // At 780u standoff, velocity is predominantly tangential
    const soloScout = wave9Ship("scout", "sc_solo", 0, 0);
    soloScout.pos = [780, 0];
    const soloVel = scoutVelocity(soloScout, enemy, [soloScout, enemy], safeRadius);
    expect(Math.abs(soloVel[1])).toBeGreaterThan(Math.abs(soloVel[0]) * 2);

    // Nearest-enemy standoff floor pushes outward when an outer-edge enemy is < 650u
    const outerEw = wave9Ship("ew_frigate", "en_ew", 420, 1);
    const scoutNearEw = wave9Ship("scout", "sc_near_ew", 0, 0);
    scoutNearEw.pos = [780, 0];
    const floorVel = scoutVelocity(scoutNearEw, enemy, [scoutNearEw, enemy, outerEw], safeRadius);
    expect(floorVel[0]).toBeGreaterThan(0);
  });

  it("keeps scout speed within maxSpeed and stays inside ARENA_RADIUS over 600 ticks", () => {
    const sim = new ClientCombatSimulation();
    const scout = wave9Ship("scout", "sc_sim", -600, 0);
    const enemy = wave9Ship("battleship", "en_sim", 600, 1);
    enemy.turrets = [];
    sim.addShip(scout);
    sim.addShip(enemy);

    let maxObservedSpeed = 0;
    let maxObservedRadius = 0;
    let ticksRun = 0;
    for (let tick = 0; tick < 600; tick++) {
      sim.update(1 / 60);
      if (!scout.isAlive) break;
      ticksRun++;
      const speed = Math.hypot(scout.velocity[0], scout.velocity[1]);
      const radius = Math.hypot(scout.pos[0], scout.pos[1]);
      if (speed > maxObservedSpeed) maxObservedSpeed = speed;
      if (radius > maxObservedRadius) maxObservedRadius = radius;
    }

    expect(ticksRun).toBe(600);
    expect(maxObservedSpeed).toBeLessThanOrEqual(scout.maxSpeed + 1e-3);
    expect(maxObservedRadius).toBeLessThan(ARENA_RADIUS);
  });

  it("clamps scout speed to maxSpeed after colliding with a battleship or moving MapObstacle", () => {
    const sim = new ClientCombatSimulation();
    const scout = wave9Ship("scout", "sc_col", 0, 0);
    expect(scout.maxSpeed).toBe(185);
    const battleship = wave9Ship("battleship", "bb_col", 0, 1);
    battleship.turrets = [];
    // Tangential scout velocity + closing battleship impulse would exceed maxSpeed without clamping.
    scout.pos = [0, 0];
    scout.velocity = [0, scout.maxSpeed];
    battleship.pos = [scout.size + battleship.size - 2, 0];
    battleship.velocity = [-80, 0];
    sim.addShip(scout);
    sim.addShip(battleship);

    sim.update(1 / 60);
    const shipCollisionSpeed = Math.hypot(scout.velocity[0], scout.velocity[1]);
    expect(shipCollisionSpeed).toBeLessThanOrEqual(scout.maxSpeed + 1e-3);

    // Moving MapObstacle tangential + normal impulse should also stay clamped to maxSpeed.
    const obstacle = createMapObstacles("drifting_field")[0];
    expect(obstacle).toBeDefined();
    obstacle.previousPos = [0, 0];
    obstacle.pos = [10, 0];
    obstacle.velocity = [600, 0];
    scout.pos = [obstacle.pos[0] + obstacle.radius + scout.size - 1, 0];
    scout.velocity = [0, scout.maxSpeed];
    resolveMapContacts(
      [scout],
      [obstacle],
      new Map([[scout.id, [scout.pos[0], scout.pos[1]]]]),
      1 / 60,
    );
    const mapCollisionSpeed = Math.hypot(scout.velocity[0], scout.velocity[1]);
    expect(mapCollisionSpeed).toBeLessThanOrEqual(scout.maxSpeed + 1e-3);
  });

  it("assigns unique IDs and keeps scout within maxSpeed and ARENA_RADIUS in 15 strike_craft + 1 scout vs 15 strike_craft + 1 ew_frigate", () => {
    const blueSlots = [
      ...Array.from({ length: 15 }, (_, i) => ({
        id: `b_sc_${i}`,
        hullClass: "strike_craft" as const,
        groupId: 1,
      })),
      { id: "b_scout", hullClass: "scout" as const, groupId: 1 },
    ];
    const redSlots = [
      ...Array.from({ length: 15 }, (_, i) => ({
        id: `r_sc_${i}`,
        hullClass: "strike_craft" as const,
        groupId: 1,
      })),
      { id: "r_ew", hullClass: "ew_frigate" as const, groupId: 1 },
    ];
    const arenaRadius = computeDynamicArenaRadius(blueSlots, redSlots);
    configureArena(arenaRadius);
    try {
      const baseX = Math.round(1100 * (arenaRadius / DEFAULT_ARENA_RADIUS));
      for (const intelEnabled of [false, true]) {
        const sim = new ClientCombatSimulation("empty_void", { intelEnabled });
        for (const ship of buildFleetFromSlots(blueSlots, 0, -baseX, 0)) sim.addShip(ship);
        for (const ship of buildFleetFromSlots(redSlots, 1, baseX, Math.PI)) sim.addShip(ship);

        const ids = new Set(sim.ships.map((s) => s.id));
        expect(ids.size).toBe(sim.ships.length);

        const scout = sim.ships.find((s) => s.hullClass === "scout");
        expect(scout).toBeDefined();
        if (!scout) throw new Error("Missing scout");

        let maxObservedSpeed = 0;
        let maxObservedRadius = 0;
        for (let tick = 0; tick < 3600; tick++) {
          sim.update(1 / 60);
          if (!scout.isAlive) break;
          const speed = Math.hypot(scout.velocity[0], scout.velocity[1]);
          const radius = Math.hypot(scout.pos[0], scout.pos[1]);
          if (speed > maxObservedSpeed) maxObservedSpeed = speed;
          if (radius > maxObservedRadius) maxObservedRadius = radius;
        }

        expect(maxObservedSpeed).toBeLessThanOrEqual(scout.maxSpeed + 1e-3);
        expect(maxObservedRadius).toBeLessThan(ARENA_RADIUS);
      }
    } finally {
      configureArena(DEFAULT_ARENA_RADIUS);
    }
  });
});

describe("strike_craft 2.5D flyover and progressive separation", () => {
  it("skips hard collision between same-faction strike_craft and ramps separation from 16u to 11u", () => {
    const [a, b] = buildFleetFromSlots(
      [
        { id: "sc_a", hullClass: "strike_craft", groupId: 1 },
        { id: "sc_b", hullClass: "strike_craft", groupId: 1 },
      ],
      0,
      0,
      0,
    );
    a.pos = [0, 0];
    b.pos = [4, 0];
    a.velocity = [100, 0];
    b.velocity = [-100, 0];

    const sim = new ClientCombatSimulation("empty_void");
    const solver = new CollisionContactSolver(sim, (victim) => {
      victim.isAlive = false;
    });
    solver.resolveShipCollisions([a, b], 1 / 60, false);
    expect(a.pos).toEqual([0, 0]);
    expect(b.pos).toEqual([4, 0]);
    expect(a.velocity).toEqual([100, 0]);
    expect(b.velocity).toEqual([-100, 0]);

    a.velocity = [0, 0];
    b.velocity = [0, 0];
    const fleet = [a, b];

    b.pos = [17, 0];
    prepareNavigationContext(fleet);
    expect(calculateSeparation(a, fleet)).toEqual([0, 0]);
    expect(calculateSeparation(a, [...fleet])).toEqual([0, 0]);

    b.pos = [15, 0];
    prepareNavigationContext(fleet);
    const gentle = calculateSeparation(a, fleet);
    expect(gentle[0]).toBeLessThan(0);
    expect(Math.abs(gentle[0])).toBeLessThan(a.maxSpeed * 0.2);

    b.pos = [11, 0];
    prepareNavigationContext(fleet);
    const strong = calculateSeparation(a, fleet);
    expect(strong[0]).toBeCloseTo(-a.maxSpeed * 2.2, 6);
    expect(calculateSeparation(a, [...fleet])).toEqual(strong);
  });

  it("lets strike_craft fly over allied carriers without collision or separation push", () => {
    const [carrier, fighter] = buildFleetFromSlots(
      [
        { id: "car", hullClass: "carrier", groupId: 1 },
        { id: "sc", hullClass: "strike_craft", groupId: 1 },
      ],
      0,
      0,
      0,
    );
    carrier.pos = [0, 0];
    carrier.velocity = [20, 0];
    fighter.pos = [10, 0];
    fighter.velocity = [-80, 30];

    const sim = new ClientCombatSimulation("empty_void");
    const solver = new CollisionContactSolver(sim, (victim) => {
      victim.isAlive = false;
    });
    solver.resolveShipCollisions([carrier, fighter], 1 / 60, false);
    expect(carrier.pos).toEqual([0, 0]);
    expect(carrier.velocity).toEqual([20, 0]);
    expect(fighter.pos).toEqual([10, 0]);
    expect(fighter.velocity).toEqual([-80, 30]);

    const fleet = [carrier, fighter];
    prepareNavigationContext(fleet);
    expect(calculateSeparation(fighter, fleet)).toEqual([0, 0]);
    expect(calculateSeparation(fighter, [...fleet])).toEqual([0, 0]);
  });
});

describe("battleship spinal weapon heading preservation", () => {
  it("keeps spinal railgun bow-aiming in formation when lateral avoidance runs", () => {
    const sim = new ClientCombatSimulation("empty_void");
    const battleships = buildFleetFromSlots(
      [
        { id: "bb_1", hullClass: "battleship", groupId: 1 },
        { id: "bb_2", hullClass: "battleship", groupId: 1 },
        { id: "bb_3", hullClass: "battleship", groupId: 1 },
      ],
      0,
      -525,
      0,
    );
    battleships[0].pos = [-525, -240];
    battleships[1].pos = [-525, 0];
    battleships[2].pos = [-525, 240];
    for (const bb of battleships) {
      bb.heading = 0;
      bb.velocity = [0, 0];
      sim.addShip(bb);
    }

    const [carrier] = buildFleetFromSlots(
      [{ id: "car_1", hullClass: "carrier", groupId: 2 }],
      1,
      525,
      Math.PI,
    );
    carrier.pos = [525, 0];
    carrier.velocity = [0, 0];
    sim.addShip(carrier);

    let railgunShots = 0;
    sim.onProjectileFire = (type) => {
      if (type === "railgun") railgunShots++;
    };
    for (let tick = 0; tick < 600; tick++) {
      sim.update(1 / 60);
    }

    expect(railgunShots).toBeGreaterThan(0);
    expect(carrier.shieldCurrent < carrier.shieldMax || carrier.hullCurrent < carrier.hullMax).toBe(
      true,
    );
  });

  it("caps predictive obstacle horizon for slow station-keeping speeds", () => {
    const bb = ship("battleship");
    const peer = ship("battleship");
    peer.id = "peer_bb";
    // At 8 u/s, an uncapped 750/8 = 93.75s horizon would flag a peer 600u ahead;
    // capped at 15s (120u travel), 600u is well beyond contact.
    peer.pos = [600, 0];
    expect(obstacleCourseCorrection(bb, [bb, peer], 8, 0)).toBe(0);
  });
});

describe("frigate retreat smoothing", () => {
  it("keeps a missile_frigate in pullback hysteresis across 0 -> 0.05 shield until >= 0.35", () => {
    const frigate = ship("missile_frigate");
    frigate.id = "frigate_hyst";
    frigate.team = 0;
    frigate.pos = [0, 0];
    frigate.heading = 0;
    frigate.hullCurrent = frigate.hullMax;

    const enemy = ship("battleship");
    enemy.id = "enemy_bb";
    enemy.team = 1;
    const gunRange = Math.max(
      ...frigate.turrets
        .filter((t) => t.weapon.weaponType === "missile")
        .map((t) => t.weapon.range),
    );
    enemy.pos = [gunRange * 0.5, 0];

    const order: GroupOrder = {
      groupId: 1,
      stance: "aggressive",
      priority: "balanced",
      focusTargetId: enemy.id,
      formation: "line",
    };

    // Full shields: engages normally (not retreating directly away).
    frigate.shieldCurrent = frigate.shieldMax;
    const healthy = capitalIntent(frigate, enemy, [frigate, enemy], order, 0);

    // Shield breaks to 0: enters pullback hysteresis.
    frigate.shieldCurrent = 0;
    const depleted = capitalIntent(frigate, enemy, [frigate, enemy], order, 0);
    expect(depleted.velocity[0]).toBeLessThan(0);

    // Tiny regen tick (0 -> 0.05): must remain in pullback hysteresis.
    frigate.shieldCurrent = frigate.shieldMax * 0.05;
    const regenerating = capitalIntent(frigate, enemy, [frigate, enemy], order, 0);
    expect(regenerating.velocity[0]).toBeLessThan(0);
    expect(regenerating.velocity).toEqual(depleted.velocity);

    // Reaches exit threshold (>= 0.35): exits pullback hysteresis.
    frigate.shieldCurrent = frigate.shieldMax * 0.35;
    const recovered = capitalIntent(frigate, enemy, [frigate, enemy], order, 0);
    expect(recovered.velocity).toEqual(healthy.velocity);
  });

  it("latches escort slide sign while overlapping a friendly capital and clears when separated", () => {
    const [capital, frigate] = buildFleetFromSlots(
      [
        { id: "cap_0", hullClass: "battleship", groupId: 1 },
        { id: "frig_0", hullClass: "missile_frigate", groupId: 1 },
      ],
      0,
      0,
      0,
    );
    capital.pos = [0, 0];
    frigate.pos = [150, 0];
    frigate.heading = 0;
    frigate.velocity = [0, 10];
    const fleet = [capital, frigate];
    prepareNavigationContext(fleet);

    const first = calculateSeparation(frigate, fleet);
    expect(first[1]).toBeGreaterThan(0);

    // Tiny velocity reversal across the tangent deadband keeps the latched sign.
    frigate.velocity = [0, -10];
    const second = calculateSeparation(frigate, fleet);
    expect(second[1]).toBeGreaterThan(0);
    expect(calculateSeparation(frigate, [...fleet])).toEqual(second);

    // Moving outside escort margin clears the latch so re-entry picks fresh velocity sign.
    frigate.pos = [2000, 0];
    prepareNavigationContext(fleet);
    expect(calculateSeparation(frigate, fleet)).toEqual([0, 0]);

    frigate.pos = [150, 0];
    frigate.velocity = [0, -10];
    prepareNavigationContext(fleet);
    const reentered = calculateSeparation(frigate, fleet);
    expect(reentered[1]).toBeLessThan(0);
  });
});
