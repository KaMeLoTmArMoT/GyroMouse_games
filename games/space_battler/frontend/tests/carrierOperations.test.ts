import { describe, expect, it } from "vitest";
import {
  CATAPULT_DURATION,
  carrierFabricationProgress,
  carrierRecoveryPoint,
  HANGAR_TURNAROUND,
  LAUNCH_BOOST,
  moveCarrierLaunch,
  moveCarrierRecovery,
  storeCarrierAuxiliaries,
  TRACTOR_DURATION,
  updateCarrierHangars,
} from "../src/engine/carrierHangar";
import {
  fighterRecoveryDirection,
  friendlyShieldRecoveryDirection,
} from "../src/engine/fighterRecovery";
import {
  buildFleetFromSlots,
  fleetSlotCost,
  redeployFleetRemnants,
} from "../src/engine/fleetBuilder";
import {
  capitalIntent,
  carrierStandoffVelocity,
  corvetteWolfpack,
  dogfightTarget,
  escortVelocity,
  withinPursuitTheater,
} from "../src/engine/flightControl";
import {
  rotatePoint,
  vecAdd,
  vecDistance,
  vecDot,
  vecNormalize,
  vecScale,
  vecSub,
} from "../src/engine/math2d";
import { isCapitalShip, shieldEnvelopeRadius } from "../src/engine/shieldGeometry";
import { findNavigationTarget } from "../src/engine/shipNavigationSystem";
import { HULL_PROFILES, pointDefenseMode } from "../src/engine/shipProfiles";
import { ClientCombatSimulation } from "../src/engine/simulation";
import type { HullClass, ProjectileState, Vector2, WeaponDefinition } from "../src/types/combat";

describe("carrier fleet loadout", () => {
  function battle(wingSize: 8 | 16) {
    const ships = buildFleetFromSlots(
      [{ id: "carrier", groupId: 1, hullClass: "carrier", wingSize, escortCount: 2 }],
      0,
      0,
      0,
    );
    const enemy = buildFleetFromSlots(
      [{ id: "enemy", groupId: 2, hullClass: "battleship" }],
      1,
      8000,
      Math.PI,
    )[0];
    const sim = new ClientCombatSimulation();
    for (const ship of [...ships, enemy]) {
      ship.turrets = [];
      ship.maxSpeed = 0;
      sim.addShip(ship);
    }
    return {
      sim,
      carrier: ships[0],
      fighters: ships.filter((ship) => ship.hullClass === "strike_craft"),
      escorts: ships.filter((ship) => ship.hullClass === "corvette"),
    };
  }

  function advance(sim: ClientCombatSimulation, seconds: number) {
    for (let i = 0; i < Math.round(seconds * 60); i++) sim.update(1 / 60);
  }

  it.each([8, 16] as const)("launches a %i-craft wing in eight-craft deck waves", (size) => {
    const { sim, carrier, fighters, escorts } = battle(size);
    expect(
      fighters.every(
        (ship) => ship.isDocked && ship.pos[0] === carrier.pos[0] && ship.pos[1] === carrier.pos[1],
      ),
    ).toBe(true);
    advance(sim, 29 / 60);
    expect(escorts.every((ship) => ship.isDocked)).toBe(true);
    advance(sim, 1 / 60);
    expect(escorts.every((ship) => !ship.isDocked)).toBe(true);
    advance(sim, 29 / 60);
    expect(fighters.every((ship) => ship.isDocked)).toBe(true);
    advance(sim, 1 / 60);
    expect(fighters.filter((ship) => !ship.isDocked)).toHaveLength(8);
    advance(sim, 149 / 60);
    expect(fighters.filter((ship) => !ship.isDocked)).toHaveLength(8);
    advance(sim, 1 / 60);
    expect(fighters.filter((ship) => !ship.isDocked)).toHaveLength(size);
  });

  it("stores damaged craft internally for exactly 4.5 seconds and repairs on relaunch", () => {
    const { sim, carrier, fighters } = battle(8);
    advance(sim, 1);
    const craft = fighters[0];
    craft.hullCurrent = craft.hullMax * 0.2;
    craft.armorCurrent = craft.armorMax * 0.1;
    craft.shieldCurrent = 0;
    craft.pos = carrierRecoveryPoint(carrier, craft);
    craft.velocity = [...carrier.velocity];
    advance(sim, 1 / 60);
    expect(craft.isDocked).toBe(false);
    advance(sim, 0.7);
    expect(craft.isDocked).toBe(true);
    expect(craft.pos).toEqual(carrier.pos);
    advance(sim, 269 / 60);
    expect(craft.isDocked).toBe(true);
    expect(craft.hullCurrent).toBeCloseTo(craft.hullMax * 0.2);
    advance(sim, 1 / 60);
    expect(craft.isDocked).toBe(false);
    expect(craft.shieldCurrent).toBe(craft.shieldMax);
    expect(craft.hullCurrent).toBeCloseTo(craft.hullMax * 0.7);
    expect(craft.armorCurrent).toBeCloseTo(craft.armorMax * 0.6);
    expect(craft.carrierRecovering).toBe(false);
  });

  it("charges the calibrated hull and optional auxiliaries", () => {
    const slot = { id: "carrier", groupId: 1, hullClass: "carrier" as const };
    expect(fleetSlotCost(slot)).toBe(3000);
    expect(fleetSlotCost({ ...slot, wingSize: 8 })).toBe(3960);
    expect(fleetSlotCost({ ...slot, wingSize: 16, escortCount: 2 })).toBe(5620);
    expect(HULL_PROFILES.carrier.turrets.map((mount) => pointDefenseMode(mount.weapon))).toEqual([
      "flak",
      "laser",
      "laser",
      "laser",
    ]);
    expect(isCapitalShip(slot)).toBe(true);
  });

  it.each([0, 1])(
    "deploys each carrier's paid craft for team %i and preserves survivors on redeploy",
    (team) => {
      const ships = buildFleetFromSlots(
        [
          { id: "a", groupId: 1, hullClass: "carrier", wingSize: 8, escortCount: 1 },
          { id: "b", groupId: 1, hullClass: "carrier", wingSize: 16, escortCount: 2 },
        ],
        team,
        0,
        team === 0 ? 0 : Math.PI,
      );
      const carriers = ships.filter((ship) => ship.hullClass === "carrier");
      expect(carriers).toHaveLength(2);
      expect(ships.filter((ship) => ship.hullClass === "strike_craft")).toHaveLength(24);
      expect(ships.filter((ship) => ship.hullClass === "corvette")).toHaveLength(3);
      expect(ships.filter((ship) => ship.flagshipId === carriers[0].id)).toHaveLength(9);
      expect(ships.filter((ship) => ship.flagshipId === carriers[1].id)).toHaveLength(18);
      const ids = ships.map((ship) => ship.id).sort();
      const assignments = ships.map((ship) => [ship.id, ship.flagshipId]);
      redeployFleetRemnants(ships);
      expect(ships.map((ship) => ship.id).sort()).toEqual(ids);
      expect(ships.map((ship) => [ship.id, ship.flagshipId])).toEqual(assignments);
    },
  );
});

function carrierShip(
  hullClass: HullClass,
  id: string,
  team = 0,
  pos: Vector2 = [0, 0],
) {
  const craft = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, 0, 0)[0];
  craft.id = id;
  craft.pos = [...pos];
  return craft;
}

const carrierOrder = { groupId: 1, priority: "nearest", stance: "optimal_range" } as const;

describe("carrier staging and catapults", () => {
  it("matches a moving carrier before a linear 0.7-second tractor glide", () => {
    const carrier = carrierShip("carrier", "carrier");
    const craft = carrierShip("strike_craft", "craft_0");
    carrier.velocity = [30, 10];
    carrier.heading = Math.PI / 3;
    craft.flagshipId = carrier.id;
    craft.carrierRecovering = true;
    const pad = carrierRecoveryPoint(carrier, craft);
    expect(vecDistance(pad, carrier.pos)).toBeLessThan(shieldEnvelopeRadius(carrier));
    expect(rotatePoint(vecSub(pad, carrier.pos), -carrier.heading)[0]).toBeLessThan(0);
    craft.pos = [...pad];
    craft.velocity = [130, 10];
    moveCarrierRecovery(craft, [carrier, craft], 0.01, 0);
    updateCarrierHangars([carrier, craft], 1);
    expect(craft.isDocked).toBeFalsy();
    craft.pos = [...pad];
    craft.velocity = [...carrier.velocity];
    moveCarrierRecovery(craft, [carrier, craft], TRACTOR_DURATION / 2, 1);
    const bay = rotatePoint([-carrier.size * 0.35, carrier.size * 0.45], carrier.heading);
    const midpoint = vecAdd(carrier.pos, vecScale(vecAdd(vecSub(pad, carrier.pos), bay), 0.5));
    expect(
      vecDistance(craft.pos, vecAdd(midpoint, vecScale(carrier.velocity, TRACTOR_DURATION / 2))),
    ).toBeLessThan(1e-8);
    updateCarrierHangars([carrier, craft], 1 + TRACTOR_DURATION / 2);
    expect(craft.isDocked).toBeFalsy();
    updateCarrierHangars([carrier, craft], 1 + TRACTOR_DURATION);
    expect(craft.isDocked).toBe(true);
    expect(craft.velocity).toEqual(carrier.velocity);
  });

  it("emerges at a forward flank tube with carrier momentum then fans out", () => {
    const carrier = carrierShip("carrier", "carrier");
    const craft = carrierShip("strike_craft", "craft_0");
    carrier.heading = Math.PI / 2;
    carrier.velocity = [20, 30];
    craft.flagshipId = carrier.id;
    craft.isDocked = true;
    craft.hangarLaunchAt = 0;
    updateCarrierHangars([carrier, craft], 0);
    expect(craft.isDocked).toBe(false);
    const local = rotatePoint(vecSub(craft.pos, carrier.pos), -carrier.heading);
    expect(local[0]).toBeCloseTo(carrier.size * 0.65);
    expect(local[1]).toBeCloseTo(carrier.size * 1.05);
    expect(craft.velocity[0]).toBeCloseTo(20);
    expect(craft.velocity[1]).toBeCloseTo(30 + LAUNCH_BOOST);
    const start = [...craft.pos] as [number, number];
    expect(moveCarrierLaunch(craft, [carrier], 0.1, 0.3)).toBe(true);
    expect(vecDistance(start, craft.pos)).toBeLessThan(30);
    expect(craft.heading).toBeGreaterThan(carrier.heading);
    expect(moveCarrierLaunch(craft, [carrier], 0.1, CATAPULT_DURATION)).toBe(false);
  });
});

describe("bounded wolfpack hunting", () => {
  it("allows initial fighter ingress but releases a craft that disengages after contact", () => {
    const hunter = carrierShip("strike_craft", "hunter");
    const enemy = carrierShip("strike_craft", "enemy", 1);
    enemy.pos = [800, 0];
    expect(withinPursuitTheater(hunter, enemy, [hunter, enemy])).toBe(true);
    enemy.pos = [500, 0];
    expect(withinPursuitTheater(hunter, enemy, [hunter, enemy])).toBe(true);
    enemy.pos = [601, 0];
    expect(findNavigationTarget(hunter, carrierOrder, [hunter, enemy])).toBeNull();
  });

  it.each([
    ["strike_craft", 601],
    ["corvette", 601],
    ["missile_frigate", 1451],
    ["cruiser", 901],
    ["battleship", 901],
    ["dreadnought", 901],
  ] as const)("breaks %s pursuit beyond its tactical limit", (hull, distance) => {
    const hunter = carrierShip(hull, "hunter");
    const enemy = carrierShip("strike_craft", "enemy", 1);
    enemy.pos = [distance, 0];
    const other = carrierShip("corvette", "other", 1);
    other.pos = [-2000, 0];
    const fleet = [hunter, enemy, other];
    if (hull === "corvette") fleet.push(carrierShip("battleship", "capital"));
    hunter.navigationTargetId = enemy.id;
    hunter.dogfightTargetId = enemy.id;
    expect(findNavigationTarget(hunter, carrierOrder, fleet, enemy.id)).not.toBe(enemy);
    expect(dogfightTarget(hunter, fleet, 0)).toBeNull();
    if (hull !== "strike_craft" && hull !== "corvette")
      expect(capitalIntent(hunter, enemy, fleet, carrierOrder).velocity[0]).toBeLessThanOrEqual(0);
    if (hull === "corvette")
      expect(escortVelocity(hunter, enemy, [hunter, enemy])[0]).toBeGreaterThan(0);
  });

  it("reserves a picket and pairs excess corvettes against isolated craft, prioritizing gunboats", () => {
    const capital = carrierShip("battleship", "capital");
    const escorts = [0, 1, 2].map((i) => {
      const escort = carrierShip("corvette", `escort_${i}`);
      escort.flagshipId = capital.id;
      escort.pos = [200, i * 40];
      return escort;
    });
    const straggler = carrierShip("strike_craft", "straggler", 1);
    straggler.pos = [500, 0];
    const grouped = carrierShip("strike_craft", "grouped", 1);
    grouped.pos = [200, 450];
    const ally = carrierShip("cruiser", "ally", 1);
    ally.pos = [200, 500];
    const secondAlly = carrierShip("missile_frigate", "second-ally", 1);
    secondAlly.pos = [0, 500];
    const fleet = [capital, ...escorts, straggler, grouped, ally, secondAlly];
    expect(corvetteWolfpack(escorts[0], fleet)).toEqual([]);
    expect(corvetteWolfpack(escorts[1], fleet)).toEqual(escorts.slice(1));
    for (const hunter of escorts.slice(1))
      expect(findNavigationTarget(hunter, carrierOrder, fleet)?.id).toBe(straggler.id);
    const gunboat = carrierShip("corvette", "gunboat", 1);
    gunboat.pos = [550, 0];
    expect(findNavigationTarget(escorts[1], carrierOrder, [...fleet, gunboat])?.id).toBe(
      gunboat.id,
    );
    straggler.pos = [1100, 0];
    escorts[1].pos = [700, 0];
    expect(withinPursuitTheater(escorts[1], straggler, fleet)).toBe(false);
  });
});

describe("corvette flak escort screen", () => {
  it.each(["carrier", "battleship", "dreadnought"] as const)(
    "screens a threatened %s toward the predicted strike vector even during a wolfpack attack",
    (hull) => {
      const capital = carrierShip(hull, "capital");
      const escorts = [0, 1, 2].map((i) => {
        const escort = carrierShip("corvette", `escort_${i}`);
        escort.flagshipId = capital.id;
        escort.pos = [-100, i * 20];
        return escort;
      });
      const strike = carrierShip("strike_craft", "strike", 1);
      strike.pos = [600, 200];
      strike.velocity = [-100, -100];
      const enemyCapital = carrierShip("battleship", "enemy", 1);
      enemyCapital.pos = [-500, 0];
      const fleet = [capital, ...escorts, strike, enemyCapital];
      const escort = escorts[1];
      expect(corvetteWolfpack(escort, fleet)).toHaveLength(2);
      const velocity = escortVelocity(escort, enemyCapital, fleet);
      expect(velocity[0]).toBeGreaterThan(0);
      expect(velocity[1]).toBeLessThan(0);
      escort.pos = [300, 0];
      expect(escortVelocity(escort, enemyCapital, fleet)).toEqual([0, 0]);
    },
  );

  it("screens the nearest threatened capital and follows its velocity", () => {
    const escort = carrierShip("corvette", "escort");
    const safe = carrierShip("carrier", "safe");
    safe.pos = [-500, 0];
    escort.flagshipId = safe.id;
    const capital = carrierShip("battleship", "threatened");
    capital.pos = [400, 0];
    capital.velocity = [10, 0];
    const strike = carrierShip("strike_craft", "strike", 1);
    strike.pos = [1000, 0];
    strike.velocity = [10, 0];
    escort.pos = [700, 0];
    expect(escortVelocity(escort, null, [escort, safe, capital, strike])).toEqual([10, 0]);
  });

  it("resumes ordinary escort behavior when the strike threat disappears or flak is absent", () => {
    const capital = carrierShip("carrier", "capital");
    const escort = carrierShip("corvette", "escort_0");
    escort.flagshipId = capital.id;
    escort.pos = [300, 0];
    const strike = carrierShip("strike_craft", "strike", 1);
    strike.pos = [600, 0];
    const fleet = [capital, escort, strike];
    const screened = escortVelocity(escort, null, fleet);
    expect(screened).toEqual([0, 0]);
    strike.isDocked = true;
    const normal = escortVelocity(escort, null, fleet);
    expect(normal).not.toEqual(screened);
    strike.isDocked = false;
    escort.shieldCurrent = escort.shieldMax * 0.39;
    expect(escortVelocity(escort, null, fleet)).toEqual(
      escortVelocity(escort, null, [capital, escort]),
    );
    escort.shieldCurrent = escort.shieldMax;
    escort.turrets.forEach((turret) => {
      turret.weapon.flak = undefined;
    });
    expect(escortVelocity(escort, null, fleet)).toEqual(normal);
    strike.isAlive = false;
    expect(escortVelocity(escort, null, fleet)).toEqual(normal);
  });
});

describe("carrier fabrication", () => {
  it("fabricates a docked pair every 20 seconds and launches it next wave", () => {
    const carrier = carrierShip("carrier", "deck");
    const ships = [carrier];
    storeCarrierAuxiliaries(ships);
    updateCarrierHangars(ships, 19.999);
    expect(ships).toHaveLength(1);
    expect(carrierFabricationProgress(carrier, 10)).toEqual({
      timerRemaining: 10,
      currentWings: 0,
      maxWings: 16,
    });
    updateCarrierHangars(ships, 20);
    expect(ships).toHaveLength(3);
    for (const craft of ships.slice(1)) {
      expect(craft.isDocked).toBe(true);
      expect(craft.flagshipId).toBe(carrier.id);
      expect(craft.pos).toEqual(carrier.pos);
      expect(craft.hullCurrent).toBe(HULL_PROFILES.strike_craft.hullMax);
      expect(craft.turrets.length).toBeGreaterThan(0);
    }
    updateCarrierHangars(ships, 21);
    expect(ships.slice(1).every((craft) => !craft.isDocked)).toBe(true);
    updateCarrierHangars(ships, 40);
    expect(ships).toHaveLength(5);
    expect(new Set(ships.map((craft) => craft.id)).size).toBe(5);
  });

  it("counts docked and deployed survivors, caps at 16, and replaces losses", () => {
    const ships = buildFleetFromSlots(
      [{ id: "deck", hullClass: "carrier", groupId: 1, wingSize: 16 }],
      0,
      0,
      0,
    );
    const carrier = ships[0];
    updateCarrierHangars(ships, 20);
    expect(ships).toHaveLength(17);
    ships[1].isAlive = false;
    updateCarrierHangars(ships, 40);
    expect(ships).toHaveLength(18);
    expect(carrierFabricationProgress(carrier, 40).currentWings).toBe(16);
    carrier.isAlive = false;
    updateCarrierHangars(ships, 60);
    expect(ships).toHaveLength(18);
    expect(ships.at(-1)?.isAlive).toBe(false);
  });

  it("catches up elapsed cycles and resets its clock on redeployment", () => {
    const carrier = carrierShip("carrier", "deck");
    const ships = [carrier];
    storeCarrierAuxiliaries(ships);
    updateCarrierHangars(ships, 60);
    expect(ships).toHaveLength(7);
    storeCarrierAuxiliaries(ships);
    updateCarrierHangars(ships, 19);
    expect(ships).toHaveLength(7);
    updateCarrierHangars(ships, 20);
    expect(ships).toHaveLength(9);
  });

  it("retains fabricated ships in the simulation's authoritative fleet", () => {
    const sim = new ClientCombatSimulation();
    const carrier = carrierShip("carrier", "deck");
    const enemy = carrierShip("carrier", "enemy", 1, [8000, 0]);
    for (const craft of [carrier, enemy]) {
      craft.turrets = [];
      craft.maxSpeed = 0;
      sim.addShip(craft);
    }
    for (let i = 0; i < 1201; i++) sim.update(1 / 60);
    expect(sim.ships.filter((craft) => craft.flagshipId === carrier.id)).toHaveLength(2);
  });
});

describe("situational recovery evasion", () => {
  it("moves away from either side of the nearest firing line", () => {
    const craft = carrierShip("strike_craft", "fighter");
    const enemy = carrierShip("strike_craft", "enemy", 1, [-100, -20]);
    const route = () => fighterRecoveryDirection(craft, [1000, 0], [craft, enemy], 1);
    expect(route()[1]).toBeGreaterThan(0);
    enemy.pos[1] = 20;
    expect(route()[1]).toBeLessThan(0);
    enemy.heading = Math.PI;
    expect(route()).toEqual([1, 0]);
    enemy.heading = 0;
    enemy.isAlive = false;
    expect(route()).toEqual([1, 0]);
  });

  it("uses per-craft phase and frequency deterministically and fades near docking", () => {
    const craft = carrierShip("strike_craft", "fighter-a");
    const other = carrierShip("strike_craft", "fighter-b");
    const enemy = carrierShip("strike_craft", "enemy", 1, [-100, -20]);
    const route = (time: number) => fighterRecoveryDirection(craft, [1000, 0], [enemy], time);
    expect(route(1)).toEqual(route(1));
    expect(route(1)).not.toEqual(fighterRecoveryDirection(other, [1000, 0], [enemy], 1));
    expect(route(1)).not.toEqual(route(2));
    expect(fighterRecoveryDirection(craft, [59, 0], [enemy], 1)).toEqual([1, 0]);
  });

  it("prioritizes a closer incoming projectile and ignores friendly or departing shots", () => {
    const craft = carrierShip("strike_craft", "fighter");
    const enemy = carrierShip("strike_craft", "enemy", 1, [-200, -20]);
    const projectile: ProjectileState = {
      id: "shot",
      ownerId: enemy.id,
      ownerTeam: 1,
      pos: [-50, 20],
      velocity: [100, 0],
      lifetime: 1,
      weaponType: "missile",
      damage: 1,
      targetId: craft.id,
      hp: 1,
      maxHp: 1,
      weapon: HULL_PROFILES.strike_craft.turrets[0].weapon,
    };
    const route = () => fighterRecoveryDirection(craft, [1000, 0], [enemy], 1, [projectile]);
    expect(route()[1]).toBeLessThan(0);
    projectile.ownerTeam = 0;
    expect(route()[1]).toBeGreaterThan(0);
    projectile.ownerTeam = 1;
    projectile.velocity = [-100, 0];
    expect(route()[1]).toBeGreaterThan(0);
  });

  it.each(["carrier", "battleship", "dreadnought"] as const)(
    "curves tangentially around a friendly %s shield",
    (hullClass) => {
      const capital = carrierShip(hullClass, "capital", 0, [500, 0]);
      const craft = carrierShip("strike_craft", "fighter");
      const radius = shieldEnvelopeRadius(capital) + shieldEnvelopeRadius(craft) + 60;
      craft.pos = [500 - radius, 0];
      const route = friendlyShieldRecoveryDirection(craft, [1200, 0], [capital], [1, 0]);
      expect(Math.abs(route[1])).toBeGreaterThan(0.9);
      expect(vecDot(route, vecNormalize(vecSub(capital.pos, craft.pos)))).toBeLessThan(0.01);
      craft.pos[0] += 1;
      const next = friendlyShieldRecoveryDirection(craft, [1200, 0], [capital], [1, 0]);
      expect(vecDistance(route, next)).toBeLessThan(0.05);
    },
  );
});

function standoffShip(id: string, hullClass: HullClass, pos: Vector2, team = 0) {
  const result = carrierShip(hullClass, id, team, pos);
  result.turrets = [];
  return result;
}

describe("carrier rear anchor", () => {
  it("holds 1400u behind friendly capitals regardless of brawl orders", () => {
    const carrier = standoffShip("deck", "carrier", [-1400, 0]);
    const ally = standoffShip("line", "battleship", [0, 0]);
    const enemy = standoffShip("enemy", "battleship", [700, 0], 1);
    const ships = [carrier, ally, enemy];
    expect(
      capitalIntent(carrier, enemy, ships, {
        groupId: 1,
        priority: "capitals",
        stance: "brawl",
      }).velocity,
    ).toEqual([0, 0]);
    carrier.pos = [-1000, 0];
    for (let i = 0; i < 600; i++) {
      const velocity = carrierStandoffVelocity(carrier, ships);
      carrier.pos[0] += velocity[0] * 0.1;
      carrier.pos[1] += velocity[1] * 0.1;
    }
    expect(vecDistance(carrier.pos, ally.pos)).toBeCloseTo(1400, 1);
    expect(vecDistance(carrier.pos, enemy.pos)).toBeCloseTo(2100, 1);
  });

  it("holds an isolated pocket and reverses when a hostile capital closes within 1200u", () => {
    const carrier = standoffShip("deck", "carrier", [0, 0]);
    const enemy = standoffShip("enemy", "battleship", [1400, 0], 1);
    expect(carrierStandoffVelocity(carrier, [carrier, enemy])).toEqual([0, 0]);
    enemy.pos = [1100, 0];
    expect(carrierStandoffVelocity(carrier, [carrier, enemy])[0]).toBeLessThan(0);
  });
});

describe("fighter evasive recovery", () => {
  it("jinks away from pursuing fire while advancing and fades on final approach", () => {
    const carrier = standoffShip("deck", "carrier", [1200, 0]);
    const craft = standoffShip("craft", "strike_craft", [0, 0]);
    const pursuer = standoffShip("pursuer", "corvette", [-200, 0], 1);
    craft.flagshipId = carrier.id;
    craft.carrierRecovering = true;
    const ships = [carrier, craft, pursuer];
    moveCarrierRecovery(craft, ships, 1 / 60, Math.PI / 8);
    expect(craft.velocity[0]).toBeGreaterThan(0);
    expect(Math.abs(craft.velocity[1])).toBeGreaterThan(0);
    craft.pos = [0, 0];
    craft.velocity = [0, 0];
    moveCarrierRecovery(craft, ships, 1 / 60, (Math.PI * 3) / 8);
    expect(Math.abs(craft.velocity[1])).toBeGreaterThan(0);
    craft.pos = [0, 0];
    craft.velocity = [0, 0];
    pursuer.pos = [-300, 0];
    moveCarrierRecovery(craft, ships, 1 / 60, Math.PI / 8);
    const pad = carrierRecoveryPoint(carrier, craft);
    expect(craft.velocity[1] / craft.velocity[0]).toBeCloseTo(pad[1] / pad[0]);
    craft.pos = carrierRecoveryPoint(carrier, craft);
    craft.velocity = [0, 0];
    moveCarrierRecovery(craft, ships, 1 / 60, Math.PI / 8);
    expect(craft.isDocked).toBeFalsy();
    expect(vecDistance(craft.pos, pad)).toBeGreaterThan(0);
  });

  it("routes near an intervening capital umbrella and ignores capitals outside the return corridor", () => {
    const craft = standoffShip("craft", "strike_craft", [0, 0]);
    const pursuer = standoffShip("pursuer", "strike_craft", [-200, 0], 1);
    const escort = standoffShip("escort", "dreadnought", [500, 300]);
    expect(
      fighterRecoveryDirection(craft, [1200, 0], [craft, pursuer, escort], 0)[1],
    ).toBeGreaterThan(0);
    escort.pos = [-500, 300];
    expect(fighterRecoveryDirection(craft, [1200, 0], [craft, pursuer, escort], 0)).toEqual(
      fighterRecoveryDirection(craft, [1200, 0], [craft, pursuer], 0),
    );
  });
});

describe("shield collapse penetration", () => {
  const weapon: WeaponDefinition = {
    weaponType: "missile",
    name: "torpedo",
    damage: 100,
    cooldown: 1,
    range: 1200,
    projectileSpeed: 300,
    trackingSpeed: 1,
    shieldMultiplier: 1,
    armorMultiplier: 1,
    hullMultiplier: 1,
    cost: 1,
  };

  it.each(["missile", "railgun", "beam_laser"] as const)(
    "handles %s residual damage",
    (weaponType) => {
      const target = standoffShip("target", "battleship", [0, 0]);
      target.shieldCurrent = 30;
      target.armorCurrent = 10;
      target.armorRating = 0;
      const beforeHull = target.hullCurrent;
      const sim = new ClientCombatSimulation();
      sim.addShip(target);
      sim["weapons"].applyDamage(target, 100, { ...weapon, weaponType }, 1);
      expect(target.shieldCurrent).toBe(0);
      expect(target.armorCurrent).toBe(weaponType === "missile" ? 10 : 0);
      expect(target.hullCurrent).toBe(beforeHull - (weaponType === "missile" ? 0 : 60));
      expect(sim.stats[1].damageDealt).toBe(weaponType === "missile" ? 30 : 100);
    },
  );

  it("allows a subsequent torpedo to damage an already collapsed shield", () => {
    const target = standoffShip("target", "battleship", [0, 0]);
    target.shieldCurrent = 0;
    target.armorCurrent = 0;
    const beforeHull = target.hullCurrent;
    const sim = new ClientCombatSimulation();
    sim.addShip(target);
    sim["weapons"].applyDamage(target, 100, weapon, 1);
    expect(target.hullCurrent).toBe(beforeHull - 100);
  });

  it("forms wolfpacks with <=2 corvettes per carrier and hunts strike-craft swarms past 600u tether", () => {
    const cv1 = carrierShip("carrier", "cv_1");
    cv1.pos = [0, -200];
    const cv2 = carrierShip("carrier", "cv_2");
    cv2.pos = [0, 200];
    const corvs = [0, 1, 2, 3].map((i) => {
      const c = carrierShip("corvette", `corv_${i}`);
      c.flagshipId = i < 2 ? cv1.id : cv2.id;
      c.pos = [650, i < 2 ? -200 + i * 40 : 200 + (i - 2) * 40];
      return c;
    });
    const swarm = [0, 1, 2, 3].map((i) => {
      const f = carrierShip("strike_craft", `swarm_${i}`, 1);
      f.pos = [1050, -100 + i * 60];
      return f;
    });
    const fleet = [cv1, cv2, ...corvs, ...swarm];
    expect(corvetteWolfpack(corvs[0], fleet)).toHaveLength(2);
    expect(corvetteWolfpack(corvs[2], fleet)).toHaveLength(2);
    expect(withinPursuitTheater(corvs[0], swarm[0], fleet)).toBe(true);
    expect(escortVelocity(corvs[0], swarm[0], fleet)[0]).toBeGreaterThan(0);
  });

  it("continues carrier strike_craft recovery and docking after carrier shields break while releasing shield-haven guests", () => {
    const sim = new ClientCombatSimulation();
    const carrier = carrierShip("carrier", "carrier", 0, [0, 0]);
    const craft = carrierShip("strike_craft", "craft_0", 0, [40, 0]);
    craft.flagshipId = carrier.id;
    craft.shieldCurrent = 0;
    craft.hullCurrent = craft.hullMax * 0.5;
    const corvette = carrierShip("corvette", "escort_0", 0, [0, 100]);
    corvette.shieldCurrent = 0;

    sim.addShip(carrier);
    sim.addShip(craft);
    sim.addShip(corvette);

    // Tether corvette in shieldHaven while carrier still has shields; carrier craft should NOT enter shieldHaven.
    sim.shieldHaven.update([carrier, craft, corvette], 0);
    expect(sim.shieldHaven.getLease(corvette.id)?.parentId).toBe(carrier.id);
    expect(sim.shieldHaven.getLease(craft.id)).toBeNull();
    expect(craft.havenState).toBe("none");

    // Break carrier shields (carrier remains alive with armor/hull).
    carrier.shieldCurrent = 0;
    sim.shieldHaven.releaseGuests(carrier.id);
    expect(corvette.havenState).toBe("releasing");

    // Carrier craft still recovers, docks, and repairs even with carrier shields at 0.
    updateCarrierHangars([carrier, craft], 1);
    expect(craft.carrierRecovering).toBe(true);
    craft.pos = [...carrierRecoveryPoint(carrier, craft)];
    craft.velocity = [...carrier.velocity];
    moveCarrierRecovery(craft, [carrier, craft], 0.01, 1);
    updateCarrierHangars([carrier, craft], 1 + TRACTOR_DURATION);
    expect(craft.isDocked).toBe(true);
    updateCarrierHangars([carrier, craft], 1 + TRACTOR_DURATION + HANGAR_TURNAROUND);
    expect(craft.isDocked).toBe(false);
    expect(craft.hullCurrent).toBe(craft.hullMax);
  });
});
