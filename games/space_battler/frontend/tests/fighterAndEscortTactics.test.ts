import { describe, expect, it, vi } from "vitest";
import { type CrewVeterancy, crewDecisionPeriod } from "../src/engine/crewVeterancy";
import { FighterMissionSystem } from "../src/engine/fighterMissionSystem";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import {
  capitalIntent,
  escortVelocity,
  FIGHTER_DISPERSAL_RADIUS,
  fighterDispersal,
  fighterIngressHeading,
  orbitVelocity,
  withinPursuitTheater,
} from "../src/engine/flightControl";
import { skirmishFleetVelocity } from "../src/engine/flightBehaviors";
import { normalizeAngle, vecDistance, vecDot, vecNormalize, vecSub } from "../src/engine/math2d";
import {
  antiKitePursuitLimit,
  prepareNavigationContext,
  tacticalDensity,
  tacticalSupportRadius,
} from "../src/engine/navigationContext";
import { shieldEnvelopeRadius } from "../src/engine/shieldGeometry";
import { ShieldHavenSystem } from "../src/engine/shieldHaven";
import {
  fighterShieldWaypoint,
  fighterTacticalTick,
  findNavigationTarget,
  hostileFlakThreats,
  updateShipNavigation,
} from "../src/engine/shipNavigationSystem";
import { flakThreatRadius } from "../src/engine/shipProfiles";
import { ClientCombatSimulation } from "../src/engine/simulation";
import type { GroupOrder, HullClass, ProjectileState, ShipState, Vector2 } from "../src/types/combat";
import { ARENA_RADIUS } from "../src/engine/arenaBoundary";


function ship(hullClass: HullClass, id: string, x = 0, team = 0) {
  const result = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, 0, 0)[0];
  result.id = id;
  result.pos = [x, 0];
  result.velocity = [0, 0];
  return result;
}

const order = { groupId: 1, priority: "nearest", stance: "optimal_range" } as const;
const heavyHulls = [
  "missile_frigate",
  "cruiser",
  "battleship",
  "dreadnought",
  "carrier",
  "tender",
] as const;

describe("hull-aware isolated targets", () => {
  it.each([
    ["strike_craft", 400],
    ["corvette", 400],
    ["missile_frigate", 500],
    ["cruiser", 500],
    ["battleship", 600],
    ["dreadnought", 600],
    ["carrier", 600],
    ["tender", 600],
  ] as const)("preserves the stock %s support horizon", (hull, radius) => {
    expect(tacticalSupportRadius(ship(hull, "target"))).toBeCloseTo(radius);
  });

  it.each(["strike_craft", "corvette", ...heavyHulls] as const)(
    "%s scales isolation with independently changed geometry and weapon reach",
    (hull) => {
      for (const metric of ["geometry", "weapons"] as const) {
        const target = ship(hull, "target", 0, 1);
        const stockRadius = tacticalSupportRadius(target);
        const peers = [
          ship("corvette", "first", stockRadius * 1.25, 1),
          ship("corvette", "second", -stockRadius * 1.25, 1),
        ];
        const ships = [target, ...peers];
        expect(prepareNavigationContext(ships).isolated.get(target)).toBe(true);
        if (metric === "geometry") target.size *= 2;
        else for (const turret of target.turrets) turret.weapon.range *= 2;
        expect(tacticalSupportRadius(target)).toBeCloseTo(stockRadius * 1.5);
        expect(tacticalDensity(target, [...ships]).get(1)).toBe(3);
        expect(prepareNavigationContext(ships).isolated.get(target)).toBe(false);
        if (metric === "geometry") target.size /= 4;
        else for (const turret of target.turrets) turret.weapon.range /= 4;
        expect(tacticalSupportRadius(target)).toBeCloseTo(stockRadius * 0.75);
        expect(tacticalDensity(target, [...ships]).get(1)).toBe(1);
        expect(prepareNavigationContext(ships).isolated.get(target)).toBe(true);
      }
    },
  );

  it("accounts for enlarged haven envelopes and unarmed hulls", () => {
    const target = ship("cruiser", "target");
    const stockRadius = tacticalSupportRadius(target);
    target.havenRadiusMultiplier = 2;
    expect(tacticalSupportRadius(target)).toBeCloseTo(stockRadius * 1.5);
    target.turrets = [];
    expect(tacticalSupportRadius(target)).toBeCloseTo(stockRadius * 2);
  });

  it.each(["strike_craft", "corvette", ...heavyHulls] as const)(
    "%s tolerates one supporting peer but not two, excluding inactive hulls",
    (hull) => {
      const target = ship(hull, "target", 0, 1);
      const radius = tacticalSupportRadius(target);
      const first = ship("strike_craft", "first", radius, 1);
      const second = ship("missile_frigate", "second", -radius - 1, 1);
      const dead = ship("cruiser", "dead", 0, 1);
      const docked = ship("strike_craft", "docked", 0, 1);
      const debris = ship("battleship", "debris", 0, 1);
      dead.isAlive = false;
      docked.isDocked = true;
      debris.isDebris = true;
      const ships = [target, first, second, dead, docked, debris];
      expect(prepareNavigationContext(ships).isolated.get(target)).toBe(true);
      second.pos = [-radius, 0];
      expect(prepareNavigationContext(ships).isolated.get(target)).toBe(false);
      expect(tacticalDensity(target, ships).get(1)).toBe(3);
    },
  );

  it.each(["corvette", "missile_frigate", "cruiser"] as const)(
    "%s packs converge on a straggler instead of a nearer supported vessel",
    (hull) => {
      const hunters = Array.from({ length: 3 }, (_, i) => ship(hull, `hunter_${i}`, -i * 20));
      const straggler = ship("missile_frigate", "straggler", 450, 1);
      const supported = ship("cruiser", "supported", -350, 1);
      const support = [ship("corvette", "screen", -650, 1), ship("strike_craft", "wing", -700, 1)];
      const ships = [...hunters, supported, straggler, ...support];
      for (const cached of [false, true]) {
        for (const hunter of hunters) hunter.navigationTargetId = undefined;
        const context = cached ? prepareNavigationContext(ships) : undefined;
        for (const hunter of hunters) {
          const target = findNavigationTarget(hunter, order, ships);
          expect(target).toBe(straggler);
          hunter.navigationTargetId = target?.id;
          context?.adjust(context.navigationAssignments, hunter, target?.id, 1);
        }
      }
    },
  );

  it.each([
    ["strike_craft", 6, 1],
    ["missile_frigate", 5, 2],
  ] as const)("uses local %s attackers (%i) against %i defenders", (hull, count, defenders) => {
    const hunter = ship("missile_frigate", "hunter");
    const right = ship("corvette", "right", 350, 1);
    const left = ship("corvette", "left", -350, 1);
    const allies = Array.from({ length: count }, (_, i) => ship(hull, `ally_${i}`, 100));
    const peers = defenders === 2 ? [ship("corvette", "peer", 650, 1)] : [];
    const ships = [hunter, left, right, ...allies, ...peers];
    expect(tacticalDensity(right, ships).get(0)).toBe(count + 1);
    expect(tacticalDensity(right, ships).get(1)).toBe(defenders);
    expect(findNavigationTarget(hunter, order, ships)).toBe(right);
    for (const ally of allies) ally.pos = [-100, 0];
    prepareNavigationContext(ships);
    expect(findNavigationTarget(hunter, order, ships)).toBe(left);
  });

  it("limits medium focus to four attackers before diverting excess firepower", () => {
    const hunters = Array.from({ length: 5 }, (_, i) => ship("missile_frigate", `hunter_${i}`));
    const straggler = ship("missile_frigate", "straggler", 350, 1);
    const alternative = ship("missile_frigate", "alternative", -350, 1);
    const ships = [...hunters, straggler, alternative];
    const context = prepareNavigationContext(ships);
    for (const hunter of hunters) {
      hunter.navigationTargetId = findNavigationTarget(hunter, order, ships)?.id;
      context.adjust(context.navigationAssignments, hunter, hunter.navigationTargetId, 1);
    }
    expect(hunters.filter((hunter) => hunter.navigationTargetId === straggler.id)).toHaveLength(4);
    expect(hunters[4].navigationTargetId).toBe(alternative.id);
  });
});

describe("anti-kite pursuit", () => {
  it.each([false, true])(
    "unanchored corvettes pursue and advance toward spawn-distance fighters (cached=%s)",
    (cached) => {
      for (const lostCapital of [false, true]) {
        const hunters = Array.from({ length: 3 }, (_, i) =>
          ship("corvette", `hunter_${i}`, -i * 150),
        );
        const friendly = ship("strike_craft", "friendly", 250);
        const enemy = ship("strike_craft", "enemy", 1800, 1);
        const capital = ship("battleship", "capital", -500);
        capital.isAlive = false;
        if (lostCapital) for (const hunter of hunters) hunter.flagshipId = capital.id;
        const ships = [...hunters, friendly, enemy, ...(lostCapital ? [capital] : [])];
        if (cached) prepareNavigationContext(ships);
        for (const hunter of hunters) {
          expect(withinPursuitTheater(hunter, enemy, ships)).toBe(true);
          const target = findNavigationTarget(hunter, order, ships);
          expect(target).toBe(enemy);
          hunter.navigationTargetId = enemy.id;
          expect(escortVelocity(hunter, target, ships)[0]).toBeGreaterThan(0);
          expect(escortVelocity(hunter, null, ships)[0]).toBeGreaterThan(0);
          updateShipNavigation(hunter, target, ships, 1 / 60, new ClientCombatSimulation(), () => ({
            heading: 0,
            speed: 0,
          }));
          expect(hunter.navigationTargetId).toBe(enemy.id);
          expect(hunter.velocity[0]).toBeGreaterThan(0);
        }
      }
    },
  );

  it("unanchored wolfpack followers close their gap while advancing", () => {
    const leader = ship("corvette", "hunter_0");
    const follower = ship("corvette", "hunter_1", -150);
    const enemy = ship("strike_craft", "enemy", 1800, 1);
    const ships = [leader, follower, enemy];
    prepareNavigationContext(ships);
    const solo = orbitVelocity(follower, enemy);
    const supported = escortVelocity(follower, enemy, ships);
    expect(supported[0]).toBeGreaterThan(solo[0]);
    expect(Math.hypot(...supported)).toBeLessThanOrEqual(follower.maxSpeed);
  });

  it.each(heavyHulls)("%s calibrates its dynamic pursuit limit to the stock theater", (hull) => {
    expect(antiKitePursuitLimit(ship(hull, "hunter"))).toBeCloseTo(hull === "missile_frigate" ? 1450 : 900);
  });

  it.each(["geometry", "weapons", "speed"] as const)(
    "scales the pursuit helper with independently changed %s",
    (metric) => {
      const hunter = ship("cruiser", "hunter");
      const stockLimit = antiKitePursuitLimit(hunter);
      if (metric === "geometry") hunter.size *= 2;
      else if (metric === "speed") hunter.maxSpeed *= 2;
      else for (const turret of hunter.turrets) turret.weapon.range *= 2;
      expect(antiKitePursuitLimit(hunter)).toBeGreaterThan(stockLimit);
      if (metric === "geometry") hunter.size /= 4;
      else if (metric === "speed") hunter.maxSpeed /= 4;
      else for (const turret of hunter.turrets) turret.weapon.range /= 4;
      expect(antiKitePursuitLimit(hunter)).toBeLessThan(stockLimit);
    },
  );

  it("uses the hunter's scaled limit when pursuing fighters", () => {
    const hunter = ship("cruiser", "hunter");
    const fighter = ship("strike_craft", "fighter", 1000, 1);
    const other = ship("corvette", "other", -2500, 1);
    const ships = [hunter, fighter, other];
    expect(withinPursuitTheater(hunter, fighter, ships)).toBe(false);
    hunter.maxSpeed *= 2;
    expect(withinPursuitTheater(hunter, fighter, ships)).toBe(true);
  });

  it("uses the anchor's scaled limit for corvette pursuit", () => {
    const anchor = ship("battleship", "anchor");
    const hunter = ship("corvette", "hunter", 500);
    const fighter = ship("strike_craft", "fighter", 1000, 1);
    const ships = [anchor, hunter, fighter];
    expect(withinPursuitTheater(hunter, fighter, ships)).toBe(false);
    anchor.maxSpeed *= 2;
    expect(withinPursuitTheater(hunter, fighter, ships)).toBe(true);
  });

  it.each(heavyHulls)("%s rejects distant fighters while any other enemy hull survives", (hull) => {
    const hunter = ship(hull, "hunter");
    const limit = hull === "missile_frigate" ? 1450 : 900;
    const fighter = ship("strike_craft", "fighter", limit + 1, 1);
    const other = ship("corvette", "other", -2500, 1);
    const ships = [hunter, fighter, other];
    hunter.navigationTargetId = hunter.maneuverTargetId = fighter.id;
    fighter.shieldCurrent = fighter.armorCurrent = 0;
    fighter.hullCurrent = 1;
    expect(withinPursuitTheater(hunter, fighter, ships)).toBe(false);
    expect(findNavigationTarget(hunter, order, ships, fighter.id)).toBe(other);
    expect(capitalIntent(hunter, fighter, ships, order).velocity[0]).toBeLessThanOrEqual(0);
    expect(hunter.maneuverTargetId).toBeUndefined();
    fighter.pos = [limit, 0];
    expect(withinPursuitTheater(hunter, fighter, ships)).toBe(true);
  });

  it.each(heavyHulls)("%s may target distant fighters once only fighters remain", (hull) => {
    const hunter = ship(hull, "hunter");
    const fighter = ship("strike_craft", "fighter", 3000, 1);
    const wingmate = ship("strike_craft", "wingmate", 3200, 1);
    const other = ship("battleship", "other", -2500, 1);
    const ships = [hunter, fighter, wingmate, other];
    for (const state of ["dead", "docked", "debris"] as const) {
      other.isAlive = state !== "dead";
      other.isDocked = state === "docked";
      other.isDebris = state === "debris";
      prepareNavigationContext(ships);
      expect(withinPursuitTheater(hunter, fighter, ships)).toBe(true);
      expect(findNavigationTarget(hunter, order, ships)).toBe(fighter);
    }
  });

  it("clears stale pursuit locks in movement when another enemy hull is still active", () => {
    const hunter = ship("cruiser", "hunter");
    const fighter = ship("strike_craft", "fighter", 1500, 1);
    const other = ship("missile_frigate", "other", -2000, 1);
    hunter.navigationTargetId = hunter.maneuverTargetId = hunter.dogfightTargetId = fighter.id;
    updateShipNavigation(
      hunter,
      fighter,
      [hunter, fighter, other],
      0.1,
      new ClientCombatSimulation(),
      () => ({
        heading: 0,
        speed: 0,
      }),
    );
    expect(hunter.navigationTargetId).toBeUndefined();
    expect(hunter.maneuverTargetId).toBeUndefined();
    expect(hunter.dogfightTargetId).toBeUndefined();
    expect(hunter.velocity[0]).toBeLessThanOrEqual(0);
  });
});

describe("relative shield flank waypoints", () => {
  it.each([false, true])("scales tangent clearance and runout (attack=%s)", (attack) => {
    for (const x of [50, 1000]) {
      const fighter = ship("strike_craft", "fighter", x);
      const capital = ship("battleship", "capital");
      const waypoint = fighterShieldWaypoint(fighter, capital, 1, attack);
      fighter.size *= 2;
      capital.size *= 2;
      fighter.pos = [x * 2, 0];
      const scaled = fighterShieldWaypoint(fighter, capital, 1, attack);
      expect(scaled[0]).toBeCloseTo(waypoint[0] * 2);
      expect(scaled[1]).toBeCloseTo(waypoint[1] * 2);
    }
  });
});

function tacticsShip(id: string, hullClass: HullClass, pos: Vector2, team = 0): ShipState {
  const craft = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, 0, 0)[0];
  craft.id = id;
  craft.pos = pos;
  craft.heading = 0;
  craft.velocity = [0, 0];
  return craft;
}

function mission(ships: ShipState[]) {
  const context = {
    timeElapsed: 0,
    orders: new Map<number, GroupOrder>(),
    projectiles: [] as ProjectileState[],
  };
  const egress = vi.fn();
  const system = new FighterMissionSystem(context, egress);
  system.ensureWings(ships);
  system.updateWings(ships);
  return { context, system, egress };
}

describe("fighter flak denial", () => {
  it("chooses an isolated capital instead of plotting ingress through overlapping flak", () => {
    const craft = tacticsShip("pilot", "strike_craft", [-800, 0]);
    const denied = tacticsShip("denied", "battleship", [0, 0], 1);
    const isolated = tacticsShip("isolated", "cruiser", [1000, 1000], 1);
    const first = tacticsShip("flak-a", "corvette", [0, 150], 1);
    const second = tacticsShip("flak-b", "corvette", [0, -150], 1);
    const ships = [craft, denied, isolated, first, second];
    const order: GroupOrder = { groupId: 1, priority: "capitals", stance: "optimal_range" };
    expect(findNavigationTarget(craft, order, ships, denied.id, denied.id)).toBe(isolated);
  });

  it("slashes a single corvette at full speed, stays in attack when healthy, and egresses when damaged", () => {
    const craft = tacticsShip("pilot", "strike_craft", [-500, 0]);
    const gunboat = tacticsShip("gunboat", "corvette", [0, 0], 1);
    const ships = [craft, gunboat];
    const { system, context, egress } = mission(ships);
    expect(craft.fighterPhase).toBe("attack");
    expect(system.updateCycle(craft, gunboat, 1 / 60, ships).speed).toBe(craft.maxSpeed);
    system.onShot(craft, gunboat);
    expect(craft.fighterPhase).toBe("attack");
    expect(craft.lastMissionShotTime).toBe(0);
    context.timeElapsed = 0.01;
    system.updateWings(ships);
    expect(craft.fighterPhase).toBe("attack");
    expect(egress).not.toHaveBeenCalled();

    craft.shieldCurrent = 0;
    craft.hullCurrent = craft.hullMax * 0.45;
    system.onShot(craft, gunboat);
    expect(craft.fighterPhase).toBe("egress");
    expect(system.updateCycle(craft, gunboat, 1 / 60, ships).speed).toBe(craft.maxSpeed);
    context.timeElapsed = 0.02;
    system.updateWings(ships);
    expect(craft.fighterPhase).toBe("egress");
    expect(egress).toHaveBeenCalledOnce();
  });

  it("aborts a moving corvette pass that cannot discharge before the pass timeout", () => {
    const craft = tacticsShip("pilot", "strike_craft", [-500, 0]);
    craft.turrets[0].cooldownTimer = 10;
    const target = tacticsShip("gunboat", "corvette", [0, 0], 1);
    const ships = [craft, target];
    const { system, context } = mission(ships);
    system.updateWings(ships);
    context.timeElapsed = 1.6;
    system.updateWings(ships);
    expect(craft.fighterPhase).toBe("attack");
    context.timeElapsed = 4.1;
    system.updateWings(ships);
    expect(craft.fighterPhase).toBe("egress");
  });

  it("abandons interception under overlapping flak and retreats toward capital cover", () => {
    const craft = tacticsShip("pilot", "strike_craft", [0, 0]);
    craft.heading = Math.PI;
    const anchor = tacticsShip("cover", "battleship", [-800, 0]);
    const first = tacticsShip("flak-a", "corvette", [300, 100], 1);
    const second = tacticsShip("flak-b", "corvette", [300, -100], 1);
    const opponent = tacticsShip("opponent", "strike_craft", [100, 0], 1);
    const ships = [craft, anchor, first, second, opponent];
    const { system, context } = mission(ships);
    craft.fighterPhase = "intercept";
    craft.dogfightTargetId = opponent.id;
    const retreat = system.updateCycle(craft, first, 1 / 60, ships);
    expect(craft.fighterPhase).toBe("egress");
    expect(craft.dogfightTargetId).toBeUndefined();
    expect(craft.safeHavenId).toBe(anchor.id);
    expect(retreat.speed).toBe(craft.maxSpeed);
    expect(
      vecDot([Math.cos(retreat.heading), Math.sin(retreat.heading)], vecSub(anchor.pos, craft.pos)),
    ).toBeGreaterThan(0);
    for (let tick = 1; tick <= 60; tick++) {
      context.timeElapsed = tick / 60;
      system.updateWings(ships);
      expect(craft.fighterPhase).toBe("egress");
      expect(craft.dogfightTargetId).toBeUndefined();
    }
  });

  it("keeps healthy attack intent committed under a second corvette and egresses once vulnerable", () => {
    const craft = tacticsShip("pilot", "strike_craft", [-500, 0]);
    const first = tacticsShip("flak-a", "corvette", [0, 100], 1);
    const second = tacticsShip("flak-b", "corvette", [1000, -100], 1);
    const ships = [craft, first, second];
    const { system, context } = mission(ships);
    system.updateCycle(craft, first, 1 / 60, ships);
    second.pos = [0, -100];
    context.timeElapsed = 0.001;
    system.updateCycle(craft, first, 1 / 60, ships);
    expect(craft.fighterPhase).toBe("attack");
    craft.shieldOfflineTimer = 1;
    context.timeElapsed = 0.002;
    system.updateCycle(craft, first, 1 / 60, ships);
    expect(craft.fighterPhase).toBe("egress");
  });

  it("ignores dead, docked, debris, friendly, and distant flak hulls", () => {
    const craft = tacticsShip("pilot", "strike_craft", [0, 0]);
    const valid = tacticsShip("valid", "corvette", [0, 0], 1);
    const radius = flakThreatRadius(valid);
    valid.pos = [radius, 0];
    const dead = tacticsShip("dead", "corvette", [10, 0], 1);
    dead.isAlive = false;
    const docked = tacticsShip("docked", "corvette", [10, 0], 1);
    docked.isDocked = true;
    const debris = tacticsShip("debris", "corvette", [10, 0], 1);
    debris.isDebris = true;
    expect(
      hostileFlakThreats(craft, [
        valid,
        dead,
        docked,
        debris,
        tacticsShip("ally", "corvette", [10, 0]),
        tacticsShip("far", "corvette", [radius + 1, 0], 1),
      ]),
    ).toEqual([valid]);
  });
});

describe("tangent shield routing", () => {
  it.each([1, -1])("routes along flank %s with a shield-clear tangent", (side) => {
    const craft = tacticsShip("pilot", "strike_craft", [-900, 0]);
    const capital = tacticsShip("capital", "battleship", [0, 0], 1);
    const waypoint = fighterShieldWaypoint(craft, capital, side, true);
    const direction = vecNormalize(vecSub(waypoint, craft.pos));
    const center = vecSub(capital.pos, craft.pos);
    const closest = vecDistance(
      [0, 0],
      vecSub(center, [
        direction[0] * vecDot(center, direction),
        direction[1] * vecDot(center, direction),
      ]),
    );
    expect(closest).toBeGreaterThan(shieldEnvelopeRadius(capital) + shieldEnvelopeRadius(craft));
    expect(closest).toBeCloseTo(shieldEnvelopeRadius(capital) + shieldEnvelopeRadius(craft) + 20);
    expect(waypoint[1] * side).toBeLessThan(0);
  });

  it.each([true, false])("clears a 500u shield envelope with attack=%s", (attack) => {
    const craft = tacticsShip("pilot", "strike_craft", [-1200, 0]);
    const capital = tacticsShip("capital", "battleship", [0, 0], 1);
    capital.havenRadiusMultiplier = 500 / shieldEnvelopeRadius(capital);
    expect(shieldEnvelopeRadius(capital)).toBeCloseTo(500);
    for (const side of [1, -1]) {
      const waypoint = fighterShieldWaypoint(craft, capital, side, attack);
      const route = vecSub(waypoint, craft.pos);
      const center = vecSub(capital.pos, craft.pos);
      const fraction = Math.max(0, Math.min(1, vecDot(center, route) / vecDot(route, route)));
      const closest = vecDistance(
        [0, 0],
        vecSub(center, [route[0] * fraction, route[1] * fraction]),
      );
      expect(closest).toBeCloseTo(500 + shieldEnvelopeRadius(craft) + (attack ? 20 : 95));
      expect(vecDistance(waypoint, capital.pos)).toBeGreaterThan(500);
    }
  });

  it("provides an outward tangent when launched inside an enlarged capital bubble", () => {
    const craft = tacticsShip("pilot", "strike_craft", [100, 0]);
    const capital = tacticsShip("carrier", "carrier", [0, 0]);
    capital.havenRadiusMultiplier = 3;
    const waypoint = fighterShieldWaypoint(craft, capital, 1);
    expect(waypoint[0]).toBeGreaterThan(shieldEnvelopeRadius(capital));
    expect(waypoint[1]).toBeGreaterThan(200);
  });

  it("keeps friendly and hostile shield collision safety active between tactical ticks", () => {
    const craft = tacticsShip("pilot", "strike_craft", [-180, 0]);
    craft.velocity = [craft.maxSpeed, 100];
    const capital = tacticsShip("capital", "battleship", [0, 0]);
    const enemy = tacticsShip("target", "corvette", [1200, 0], 1);
    const ships = [craft, capital, enemy];
    const cycle = vi.fn(() => ({ heading: 0, speed: craft.maxSpeed }));
    const context = {
      timeElapsed: 0,
      orders: new Map<number, GroupOrder>(),
      projectiles: [],
      ships,
      shieldHaven: new ShieldHavenSystem(),
    };
    updateShipNavigation(craft, enemy, ships, 1 / 60, context, cycle);
    const clearance = shieldEnvelopeRadius(capital) + shieldEnvelopeRadius(craft) + 30;
    expect(craft.velocity[0]).toBeLessThanOrEqual((180 - clearance) / 0.5 + 1e-6);
    expect(craft.velocity[1]).toBeGreaterThan(90);
  });
});

describe("staggered pilot decisions", () => {
  it.each(["attack", "staging"] as const)("evaluates %s at the tactical cadence", (phase) => {
    const craft = tacticsShip("pilot", "strike_craft", [0, 0]);
    craft.fighterPhase = phase;
    const ticks = new Set<number>();
    for (let frame = 0; frame < 60; frame++)
      ticks.add(fighterTacticalTick(craft, frame / 60, [craft]));
    expect(ticks.size).toBeGreaterThanOrEqual(phase === "attack" ? 12 : 5);
    expect(ticks.size).toBeLessThanOrEqual(phase === "attack" ? 13 : 6);
  });

  it("interleaves different pilots instead of reevaluating the whole wing together", () => {
    const pilots = Array.from({ length: 16 }, (_, i) => tacticsShip(`pilot-${i}`, "strike_craft", [0, 0]));
    const previous = pilots.map((craft) => fighterTacticalTick(craft, 0, pilots));
    const counts = [];
    for (let frame = 1; frame <= 12; frame++) {
      let changed = 0;
      pilots.forEach((craft, i) => {
        const tick = fighterTacticalTick(craft, frame / 60, pilots);
        if (tick !== previous[i]) changed++;
        previous[i] = tick;
      });
      counts.push(changed);
    }
    expect(counts.filter((count) => count > 0).length).toBeGreaterThan(2);
    expect(Math.max(...counts)).toBeLessThan(pilots.length);
  });

  it("retains target assessment until a tactical tick, but drops a dead target immediately", () => {
    const craft = tacticsShip("pilot", "strike_craft", [0, 0]);
    const a = tacticsShip("a", "cruiser", [800, 0], 1);
    const b = tacticsShip("b", "cruiser", [1500, 0], 1);
    const ships = [craft, a, b];
    const order: GroupOrder = { groupId: 1, priority: "nearest", stance: "optimal_range" };
    fighterTacticalTick(craft, 0, ships);
    expect(findNavigationTarget(craft, order, ships)).toBe(a);
    b.pos = [100, 0];
    expect(findNavigationTarget(craft, order, ships)).toBe(a);
    a.isAlive = false;
    expect(findNavigationTarget(craft, order, ships)).toBe(b);
  });

  it("holds an evasive line for 150ms and integrates smooth movement on every physics frame", () => {
    const craft = tacticsShip("pilot", "strike_craft", [-800, 0]);
    craft.velocity = [craft.maxSpeed, 0];
    const target = tacticsShip("target", "cruiser", [800, 0], 1);
    const obstacle = tacticsShip("obstacle", "battleship", [-600, -150]);
    const ships = [craft, target, obstacle];
    const { system, context } = mission(ships);
    const first = system.updateCycle(craft, target, 1 / 60, ships);
    target.pos = [-800, 900];
    for (let frame = 1; frame < 9; frame++) {
      context.timeElapsed = frame / 60;
      const maneuver = system.updateCycle(craft, target, 1 / 60, ships);
      expect(maneuver.heading).toBe(first.heading);
    }
    const navigation = { ...context, ships, shieldHaven: new ShieldHavenSystem() };
    let previousHeading = craft.heading;
    for (let frame = 9; frame < 30; frame++) {
      context.timeElapsed = navigation.timeElapsed = frame / 60;
      const position = [...craft.pos] as Vector2;
      updateShipNavigation(
        craft,
        target,
        ships,
        1 / 60,
        navigation,
        system.updateCycle.bind(system),
      );
      expect(vecDistance(position, craft.pos)).toBeGreaterThan(0);
      expect(Math.abs(craft.heading - previousHeading)).toBeLessThanOrEqual(
        craft.turnRate / 60 + 1e-6,
      );
      previousHeading = craft.heading;
    }
  });
});

function flankingShip(id: string, hullClass: HullClass, pos: Vector2, team = 0): ShipState {
  const result = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, 0, 0)[0];
  result.id = id;
  result.pos = pos;
  result.turrets = [];
  return result;
}

function fighter(id: string, pos: Vector2, wingIndex: number): ShipState {
  const result = flankingShip(id, "strike_craft", pos);
  result.wingIndex = wingIndex;
  return result;
}

describe("fighter wing potential fields", () => {
  it("repels other wings at 200u with quadratic falloff without repelling its own echelon", () => {
    const craft = fighter("own", [0, 0], 0);
    const wingmate = fighter("wingmate", [0, 50], 0);
    expect(fighterDispersal(craft, [craft, wingmate])).toEqual([0, 0]);
    const peer = fighter("other", [0, 100], 1);
    const force = fighterDispersal(craft, [craft, peer]);
    expect(force[0]).toBe(0);
    expect(force[1]).toBeCloseTo(-craft.maxSpeed * 0.8 * 0.25);
    peer.pos = [0, 150];
    expect(Math.abs(fighterDispersal(craft, [craft, peer])[1])).toBeLessThan(Math.abs(force[1]));
    peer.pos = [0, FIGHTER_DISPERSAL_RADIUS];
    expect(fighterDispersal(craft, [craft, peer])).toEqual([0, 0]);
  });

  it("pushes wingmates together as a unit rather than stretching their echelon", () => {
    const a = fighter("a", [-30, -25], 0);
    const b = fighter("b", [30, 25], 0);
    const c = fighter("c", [-30, 75], 1);
    const d = fighter("d", [30, 125], 1);
    const ships = [a, b, c, d];
    expect(fighterDispersal(a, ships)).toEqual(fighterDispersal(b, ships));
    expect(fighterDispersal(c, ships)).toEqual(fighterDispersal(d, ships));
    expect(fighterDispersal(a, ships)[1]).toBeLessThan(0);
    expect(fighterDispersal(c, ships)[1]).toBeGreaterThan(0);
  });

  it("breaks coincident wing symmetry with finite opposite pushes and caps dense fields", () => {
    const a = fighter("a", [0, 0], 0);
    const b = fighter("b", [0, 0], 1);
    const first = fighterDispersal(a, [a, b]);
    const second = fighterDispersal(b, [a, b]);
    expect(first[1]).toBeLessThan(0);
    expect(second[1]).toBeCloseTo(-first[1]);
    const crowded = [
      a,
      ...Array.from({ length: 8 }, (_, i) => fighter(`peer_${i}`, [0, 0], i + 1)),
    ];
    expect(vecDistance([0, 0], fighterDispersal(a, crowded))).toBeCloseTo(a.maxSpeed);
  });

  it("ignores hostile fighters, dead wings, and capital hulls", () => {
    const craft = fighter("own", [0, 0], 0);
    const dead = fighter("dead", [0, 50], 1);
    dead.isAlive = false;
    const enemy = fighter("enemy", [0, 50], 2);
    enemy.team = 1;
    const capital = flankingShip("capital", "cruiser", [0, 50]);
    expect(fighterDispersal(craft, [craft, dead, enemy, capital])).toEqual([0, 0]);
  });
});

describe("wide-arc ingress doctrine", () => {
  it.each([0, Math.PI])(
    "assigns repeating center/high/low arcs relative to bearing %s",
    (bearing) => {
      const degrees = [0, 40, -40, 0, 40, -40];
      degrees.forEach((angle, index) => {
        expect(normalizeAngle(fighterIngressHeading(bearing, index) - bearing)).toBeCloseTo(
          (angle * Math.PI) / 180,
        );
      });
    },
  );

  it("separates ingress corridors across fighter groups and holds their bearings during a pass", () => {
    const fighters = buildFleetFromSlots(
      Array.from({ length: 12 }, (_, i) => ({
        id: `fighter_${i}`,
        hullClass: "strike_craft" as const,
        groupId: Math.floor(i / 4) + 1,
      })),
      0,
      -900,
      0,
    );
    const anchor = flankingShip("anchor", "cruiser", [-1500, 0]);
    const target = flankingShip("target", "battleship", [900, 0], 1);
    anchor.maxSpeed = target.maxSpeed = 0;
    fighters.forEach((craft, i) => {
      craft.pos = [-1100 - Math.floor(i / 4) * 80, ((i % 4) - 1.5) * 56];
      craft.turrets = [];
      craft.maxSpeed = 220;
    });
    const sim = new ClientCombatSimulation();
    for (const craft of [anchor, target, ...fighters]) sim.addShip(craft);
    sim.update(1 / 60);
    const bearings = sim.getFighterWingVisuals().map((wing) => wing.heading);
    expect(bearings[0]).toBeCloseTo(0);
    expect(bearings[1]).toBeCloseTo((40 * Math.PI) / 180);
    expect(bearings[2]).toBeCloseTo((-40 * Math.PI) / 180);
    for (let tick = 0; tick < 60 * 5; tick++) sim.update(1 / 60);
    const meanY = (index: number) => {
      const members = fighters.filter((craft) => craft.wingIndex === index);
      return members.reduce((sum, craft) => sum + craft.pos[1], 0) / members.length;
    };
    // Positive ingress bearings approach from below the centerline; negative bearings from above.
    expect(meanY(1)).toBeLessThan(meanY(0) - 100);
    expect(meanY(2)).toBeGreaterThan(meanY(0) + 100);
    target.pos[1] = 200;
    sim.update(1 / 60);
    expect(sim.getFighterWingVisuals().map((wing) => wing.heading)).toEqual(bearings);
  });
});

describe("critically wounded fighter retreat", () => {
  it.each(["battleship", "cruiser", "corvette"] as const)(
    "falls back toward the nearest friendly %s when no haven lease is available",
    (hull) => {
      const craft = flankingShip("wounded", "strike_craft", [0, 0]);
      craft.hullCurrent = craft.hullMax * 0.29;
      craft.shieldCurrent = craft.shieldRegen = 0;
      craft.safeHavenId = "distant";
      craft.safeHavenTimer = 10;
      const distant = flankingShip("distant", "cruiser", [-900, 0]);
      distant.shieldCurrent = distant.shieldRegen = 0;
      const nearest = flankingShip("nearest", hull, [0, 350]);
      nearest.shieldCurrent = nearest.shieldRegen = 0;
      const dead = flankingShip("dead", "cruiser", [0, 100]);
      dead.isAlive = false;
      const target = flankingShip("enemy", "battleship", [1200, 0], 1);
      [distant, nearest, target].forEach((capital) => {
        capital.maxSpeed = 0;
      });
      const sim = new ClientCombatSimulation();
      for (const s of [craft, distant, nearest, dead, target]) sim.addShip(s);
      sim.update(1 / 60);
      expect(craft.fighterPhase).toBe("recover");
      expect(craft.safeHavenId).toBe(nearest.id);
      expect(craft.heading).toBeGreaterThan(0);
      const initialDistance = vecDistance(craft.pos, nearest.pos);
      for (let tick = 0; tick < 60; tick++) sim.update(1 / 60);
      expect(vecDistance(craft.pos, nearest.pos)).toBeLessThan(initialDistance - 20);
    },
  );
});

function crewShip(hullClass: HullClass, team = 0) {
  return buildFleetFromSlots([{ id: hullClass, hullClass, groupId: 1 }], team, 0, 0)[0];
}

describe("crew tactical cadence", () => {
  it("preserves every Pilot tick against the implicit baseline", () => {
    const baseline = crewShip("strike_craft");
    const pilot = structuredClone(baseline);
    for (let frame = 0; frame < 600; frame++) {
      baseline.fighterPhase = pilot.fighterPhase = frame < 300 ? "attack" : "rejoin";
      expect(fighterTacticalTick(pilot, frame / 60, [pilot], "pilot")).toBe(
        fighterTacticalTick(baseline, frame / 60, [baseline]),
      );
    }
  });

  it("orders reaction cadence without changing Pilot's 12/5 Hz baseline", () => {
    for (const combat of [true, false]) {
      const periods = (["recruit", "pilot", "veteran", "ace"] as CrewVeterancy[]).map((tier) =>
        crewDecisionPeriod(tier, combat),
      );
      expect(periods[0]).toBeGreaterThan(periods[1]);
      expect(periods[1]).toBe(1 / (combat ? 12 : 5));
      expect(periods[2]).toBeLessThan(periods[1]);
      expect(periods[3]).toBeLessThan(periods[2]);
    }
  });
});

describe("missile frigate containment", () => {
  it("prefers the fleet-facing side without adding speed or radial thrust", () => {
    const frigate = crewShip("missile_frigate");
    frigate.pos = [1500, 0];
    const carrier = crewShip("carrier");
    carrier.pos = [0, -500];
    const enemy = crewShip("battleship", 1);
    enemy.pos = [3000, 0];
    const escort = crewShip("missile_frigate");
    escort.pos = [2500, 0];
    expect(skirmishFleetVelocity(frigate, [60, 30], [frigate, carrier, enemy, escort], 0)).toEqual([
      60, -30,
    ]);
    expect(skirmishFleetVelocity(frigate, [60, 30], [frigate, enemy, escort])).toEqual([60, 30]);
  });

  it("keeps target-facing standoff inside the arena over sustained flight", () => {
    const frigate = crewShip("missile_frigate");
    frigate.pos = [ARENA_RADIUS - 50, 0];
    frigate.heading = Math.PI;
    frigate.velocity = [frigate.maxSpeed * 0.3, 0];
    const target = crewShip("battleship", 1);
    target.pos = [ARENA_RADIUS - 550, 0];
    const sim = new ClientCombatSimulation();
    sim.ships = [frigate, target];
    for (let frame = 0; frame < 1200; frame++) {
      sim.timeElapsed = frame / 60;
      updateShipNavigation(frigate, target, sim.ships, 1 / 60, sim, () => ({
        heading: 0,
        speed: 0,
      }));
      expect(vecDistance([0, 0], frigate.pos)).toBeLessThan(ARENA_RADIUS + 100);
    }
  });
});


describe("strike craft scout interception", () => {
  it("leaves staging immediately and destroys a 185 u/s scout instead of circling", () => {
    const sim = new ClientCombatSimulation();
    const scout = buildFleetFromSlots([{ id: "blue-scout", hullClass: "scout", groupId: 1 }], 0, 0, 0)[0];
    scout.pos = [0, 0];
    scout.heading = Math.PI / 2;
    scout.velocity = [0, 185];
    sim.addShip(scout);

    const fighters = buildFleetFromSlots(
      [
        { id: "red-sc-1", hullClass: "strike_craft", groupId: 2 },
        { id: "red-sc-2", hullClass: "strike_craft", groupId: 2 },
        { id: "red-sc-3", hullClass: "strike_craft", groupId: 2 },
        { id: "red-sc-4", hullClass: "strike_craft", groupId: 2 },
      ],
      1,
      1200,
      0,
    );
    fighters.forEach((f, idx) => {
      f.pos = [1200, (idx - 1.5) * 60];
      f.heading = Math.PI;
      f.velocity = [-f.maxSpeed, 0];
      sim.addShip(f);
    });

    sim.update(1 / 60);
    expect(fighters.some((f) => f.fighterPhase === "intercept")).toBe(true);

    for (let tick = 1; tick < 1200 && scout.isAlive; tick++) {
      sim.update(1 / 60);
    }
    expect(scout.isAlive).toBe(false);
  });
});
