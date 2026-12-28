import { describe, expect, it } from "vitest";
import {
  canRegenShield,
  initShipDamageModel,
  noteShieldCollapse,
  SHIELD_COLLAPSE_CAPITAL_S,
  SHIELD_COLLAPSE_SMALL_S,
} from "../src/engine/damageModel";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import type { ShipWeaponSystem } from "../src/engine/shipWeaponSystem";
import { ClientCombatSimulation } from "../src/engine/simulation";
import type { ShipState } from "../src/types/combat";

function makeShip(hullClass: ShipState["hullClass"], team: number): ShipState {
  const [ship] = buildFleetFromSlots([{ id: `s_${team}`, hullClass, groupId: 1 }], team, 0, 0);
  initShipDamageModel(ship, 8);
  return ship;
}

function setup(hullClass: ShipState["hullClass"] = "cruiser") {
  const sim = new ClientCombatSimulation();
  const attacker = makeShip("cruiser", 0);
  const target = makeShip(hullClass, 1);
  sim.addShip(attacker);
  sim.addShip(target);
  const weapon = {
    ...attacker.turrets[0].weapon,
    weaponType: "plasma" as const,
    shieldMultiplier: 1,
    armorMultiplier: 1,
    hullMultiplier: 1,
  };
  const hit = (dmg: number) =>
    (sim as unknown as { weapons: ShipWeaponSystem }).weapons.applyDamage(
      target,
      dmg,
      weapon,
      0,
      attacker.id,
      attacker.turrets[0].id,
      [target.pos[0] + 100, target.pos[1]],
    );
  return { sim, target, hit };
}

describe("shield collapse window", () => {
  it("triggers once when shield drops to 0 and scales by hull size", () => {
    const { target, hit } = setup("cruiser");
    hit(target.shieldCurrent + 1);
    expect(target.shieldCurrent).toBe(0);
    expect(target.shieldOfflineTimer).toBe(SHIELD_COLLAPSE_CAPITAL_S);
    target.shieldOfflineTimer = 1.25;
    hit(10);
    expect(target.shieldOfflineTimer).toBe(1.25);

    const small = makeShip("strike_craft", 0);
    small.shieldCurrent = 5;
    small.shieldCurrent = 0;
    noteShieldCollapse(small, 5);
    expect(small.shieldOfflineTimer).toBe(SHIELD_COLLAPSE_SMALL_S);
  });

  it("lengthens the window with damaged deflectors", () => {
    const ship = makeShip("cruiser", 0);
    if (ship.subsystems) ship.subsystems.shieldDeflectors.health = 0.5;
    ship.shieldCurrent = 0;
    noteShieldCollapse(ship, 10);
    expect(ship.shieldOfflineTimer).toBeCloseTo(SHIELD_COLLAPSE_CAPITAL_S * 1.5, 9);
  });

  it("blocks regen while offline, then resumes", () => {
    const { sim, target, hit } = setup("cruiser");
    hit(target.shieldCurrent + 1);
    target.shieldRegen = 50;
    target.shieldDelayTimer = 0;
    for (let i = 0; i < 60 * 5; i++) {
      target.shieldDelayTimer = 0;
      sim.update(1 / 60);
    }
    expect(target.shieldCurrent).toBe(0);
    expect(target.shieldOfflineTimer).toBeGreaterThan(0);
    for (let i = 0; i < 60 * 3; i++) {
      target.shieldDelayTimer = 0;
      sim.update(1 / 60);
    }
    expect(target.shieldOfflineTimer).toBe(0);
    expect(target.shieldCurrent).toBeGreaterThan(0);
  });

  it("blocks regen when reactor == 0", () => {
    const ship = makeShip("cruiser", 0);
    expect(canRegenShield(ship)).toBe(true);
    if (ship.subsystems) ship.subsystems.reactor.health = 0;
    expect(canRegenShield(ship)).toBe(false);
  });

  it("is deterministic", () => {
    const run = () => {
      const { sim, target, hit } = setup("cruiser");
      hit(target.shieldCurrent + 1);
      for (let i = 0; i < 300; i++) sim.update(1 / 60);
      return [target.shieldCurrent, target.shieldOfflineTimer, target.hullCurrent];
    };
    expect(run()).toEqual(run());
  });
});
