import { describe, expect, it } from "vitest";
import {
  applySubsystemDamage,
  checkReactorDetonation,
  computeOverpenAndCrit,
  getCrewCooldownMultiplier,
  getReactorCooldownMultiplier,
  initShipDamageModel,
  packShipRatios,
  resolveArmorSector,
  SUBSYSTEM_KEYS,
  tickCrewRepair,
  unpackShipRatios,
} from "../src/engine/damageModel";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import type { ShipWeaponSystem } from "../src/engine/shipWeaponSystem";
import { ClientCombatSimulation } from "../src/engine/simulation";
import {
  createSimulationSnapshotBuffer,
  packSimulationSnapshot,
  prepareSimulationSnapshotBuffer,
  ShipWord,
} from "../src/engine/simulationWorkerProtocol";
import type { ShipState } from "../src/types/combat";

function makeShip(hullClass: ShipState["hullClass"] = "cruiser", team = 0): ShipState {
  const [ship] = buildFleetFromSlots([{ id: `ship_${team}`, hullClass, groupId: 1 }], team, 0, 0);
  return ship;
}

describe("resolveArmorSector (8-zone normalized lookup without atan2)", () => {
  const half = 100;

  it("maps all 8 sectors using default 0.70 / -0.70 thresholds", () => {
    expect(resolveArmorSector(85, 0, half)).toBe(0); // Nose
    expect(resolveArmorSector(70.1, -10, half)).toBe(0); // Nose edge
    expect(resolveArmorSector(70, -10, half)).toBe(1); // Port Fore upper bound
    expect(resolveArmorSector(25.1, -10, half)).toBe(1); // Port Fore lower bound
    expect(resolveArmorSector(25, -10, half)).toBe(2); // Port Mid upper bound
    expect(resolveArmorSector(0, -10, half)).toBe(2); // Port Mid center
    expect(resolveArmorSector(-25, -10, half)).toBe(2); // Port Mid lower bound
    expect(resolveArmorSector(-25.1, -10, half)).toBe(3); // Port Aft upper bound
    expect(resolveArmorSector(-70, -10, half)).toBe(3); // Port Aft lower bound
    expect(resolveArmorSector(-70.1, -10, half)).toBe(4); // Stern
    expect(resolveArmorSector(-90, 20, half)).toBe(4); // Stern starboard side
    expect(resolveArmorSector(-70, 0, half)).toBe(5); // Starboard Aft (localY >= 0)
    expect(resolveArmorSector(-25.1, 10, half)).toBe(5);
    expect(resolveArmorSector(-25, 10, half)).toBe(6); // Starboard Mid
    expect(resolveArmorSector(0, 0, half)).toBe(6);
    expect(resolveArmorSector(25, 10, half)).toBe(6);
    expect(resolveArmorSector(25.1, 10, half)).toBe(7); // Starboard Fore
    expect(resolveArmorSector(70, 10, half)).toBe(7);
  });

  it("supports Alien Nose Sniper noseThreshold = 0.55", () => {
    expect(resolveArmorSector(56, -5, half, 0.55)).toBe(0); // Nose
    expect(resolveArmorSector(56, 5, half, 0.55)).toBe(0); // Nose
    expect(resolveArmorSector(55, -5, half, 0.55)).toBe(1); // Port Fore
    expect(resolveArmorSector(55, 5, half, 0.55)).toBe(7); // Starboard Fore
  });

  it("clamps coordinates beyond ship half-length", () => {
    expect(resolveArmorSector(500, 0, half)).toBe(0);
    expect(resolveArmorSector(-500, -50, half)).toBe(4);
  });
});

describe("initShipDamageModel", () => {
  it("initializes 8 weighted armor sectors and 5 subsystems with full repairCap", () => {
    const ship = makeShip();
    ship.armorMax = 800;
    ship.armorCurrent = 400;
    const weights = [2, 1, 1, 1, 1, 1, 1, 0]; // 0 falls back to 1 -> sum = 9
    initShipDamageModel(ship, 8, 0.55, -0.7, weights);
    expect(ship.armorSectorCount).toBe(8);
    expect(ship.noseThreshold).toBe(0.55);
    expect(ship.sternThreshold).toBe(-0.7);
    expect(ship.armorSectorsMax?.length).toBe(8);
    expect(ship.armorSectors?.length).toBe(8);
    const maxSum = (ship.armorSectorsMax ?? []).reduce((a, b) => a + b, 0);
    const curSum = (ship.armorSectors ?? []).reduce((a, b) => a + b, 0);
    expect(maxSum).toBeCloseTo(800, 6);
    expect(curSum).toBeCloseTo(400, 6);
    expect(ship.reactorDetonated).toBe(false);
    for (const key of SUBSYSTEM_KEYS) {
      expect(ship.subsystems?.[key]).toEqual({ health: 1, repairCap: 1 });
    }
  });

  it("keeps 1-sector ships free of sector arrays", () => {
    const ship = makeShip();
    initShipDamageModel(ship, 1);
    expect(ship.armorSectorCount).toBe(1);
    expect(ship.armorSectors).toBeUndefined();
    expect(ship.armorSectorsMax).toBeUndefined();
    expect(ship.subsystems?.reactor).toEqual({ health: 1, repairCap: 1 });
  });
});

describe("subsystems, dynamic repairCap, and crew repair", () => {
  it("reduces repairCap by damageRatio * 0.30 and clamps at 0", () => {
    const ship = makeShip();
    initShipDamageModel(ship, 8);
    applySubsystemDamage(ship, "reactor", 0.5);
    expect(ship.subsystems?.reactor.health).toBeCloseTo(0.5, 6);
    expect(ship.subsystems?.reactor.repairCap).toBeCloseTo(0.85, 6);

    applySubsystemDamage(ship, "reactor", 4.0);
    expect(ship.subsystems?.reactor.health).toBe(0);
    expect(ship.subsystems?.reactor.repairCap).toBe(0);
  });

  it("repairs only the 5 subsystems up to repairCap, never armor or hull", () => {
    const ship = makeShip();
    initShipDamageModel(ship, 8);
    ship.hullCurrent = ship.hullMax * 0.5;
    ship.armorCurrent = ship.armorMax * 0.5;
    applySubsystemDamage(ship, "mainEngines", 0.6); // repairCap = 0.82
    tickCrewRepair(ship, 10, 0.2);
    expect(ship.subsystems?.mainEngines.health).toBeCloseTo(0.82, 6);
    expect(ship.hullCurrent).toBe(ship.hullMax * 0.5);
    expect(ship.armorCurrent).toBe(ship.armorMax * 0.5);
  });

  it("uses minimum 10% repair efficiency while crew > 0 and stops completely at crew == 0", () => {
    const ship = makeShip();
    initShipDamageModel(ship, 8);
    applySubsystemDamage(ship, "thrusters", 0.5); // health 0.5, cap 0.85
    if (ship.subsystems) ship.subsystems.crew.health = 0.02; // below 10%
    tickCrewRepair(ship, 1, 0.5); // 0.5 * 0.10 * 1 = +0.05
    expect(ship.subsystems?.thrusters.health).toBeCloseTo(0.55, 6);

    if (ship.subsystems) ship.subsystems.crew.health = 0;
    tickCrewRepair(ship, 5, 1.0);
    expect(ship.subsystems?.thrusters.health).toBeCloseTo(0.55, 6);
  });
});

describe("death-spiral caps and overpen/crit formula", () => {
  it("caps crew CD multiplier at 2.2x and reactor CD multiplier at 2.5x", () => {
    const ship = makeShip();
    expect(getCrewCooldownMultiplier(ship)).toBe(1);
    expect(getReactorCooldownMultiplier(ship)).toBe(1);

    initShipDamageModel(ship, 8);
    expect(getCrewCooldownMultiplier(ship)).toBe(1);
    expect(getReactorCooldownMultiplier(ship)).toBe(1);

    if (ship.subsystems) {
      ship.subsystems.crew.health = 0.5;
      ship.subsystems.reactor.health = 0.5;
    }
    expect(getCrewCooldownMultiplier(ship)).toBeCloseTo(1.6, 6);
    expect(getReactorCooldownMultiplier(ship)).toBeCloseTo(1.75, 6);

    if (ship.subsystems) {
      ship.subsystems.crew.health = 0;
      ship.subsystems.reactor.health = 0;
    }
    expect(getCrewCooldownMultiplier(ship)).toBeCloseTo(2.2, 6);
    expect(getReactorCooldownMultiplier(ship)).toBeCloseTo(2.5, 6);
  });

  it("computes overpen, critChance, and critMultiplier accurately", () => {
    const full = computeOverpenAndCrit(100, 0, 0.1);
    expect(full.overpen).toBe(1);
    expect(full.critChance).toBeCloseTo(0.55, 6);
    expect(full.critMultiplier).toBeCloseTo(2.5, 6);

    const half = computeOverpenAndCrit(100, 50, 0.05);
    expect(half.overpen).toBeCloseTo(0.5, 6);
    expect(half.critChance).toBeCloseTo(0.275, 6);
    expect(half.critMultiplier).toBeCloseTo(1.75, 6);

    const none = computeOverpenAndCrit(40, 80, 0.05);
    expect(none.overpen).toBe(0);
    expect(none.critChance).toBeCloseTo(0.05, 6);
    expect(none.critMultiplier).toBe(1);

    const tinyPen = computeOverpenAndCrit(0.5, 0);
    expect(tinyPen.overpen).toBeCloseTo(0.5, 6);
  });
});

describe("reactor shield shutoff, detonation, and weapon integration", () => {
  it("only detonates when reactor == 0, deep pen weapon, mid sector (2 or 6), and rng < 0.20", () => {
    const ship = makeShip();
    initShipDamageModel(ship, 8);
    expect(checkReactorDetonation(ship, true, 2, 0.01)).toBe(false); // reactor alive

    if (ship.subsystems) ship.subsystems.reactor.health = 0;
    expect(checkReactorDetonation(ship, false, 2, 0.01)).toBe(false); // not deep pen
    expect(checkReactorDetonation(ship, true, 0, 0.01)).toBe(false); // nose
    expect(checkReactorDetonation(ship, true, 4, 0.01)).toBe(false); // stern
    expect(checkReactorDetonation(ship, true, 2, 0.2)).toBe(false); // >= 20%
    expect(checkReactorDetonation(ship, true, 6, 0.199)).toBe(true); // starboard mid hit
    expect(ship.reactorDetonated).toBe(true);
    expect(checkReactorDetonation(ship, true, 2, 0.01)).toBe(false); // already detonated
  });

  it("disables shields when reactor == 0 in ShipWeaponSystem.applyDamage", () => {
    const sim = new ClientCombatSimulation();
    const attacker = makeShip("cruiser", 0);
    const target = makeShip("cruiser", 1);
    initShipDamageModel(target, 8);
    if (target.subsystems) target.subsystems.reactor.health = 0;
    target.shieldCurrent = target.shieldMax;
    target.armorSectors?.fill(0);
    target.armorCurrent = 0;
    sim.addShip(attacker);
    sim.addShip(target);

    const hullBefore = target.hullCurrent;
    const weapon = {
      ...attacker.turrets[0].weapon,
      weaponType: "plasma" as const,
      shieldMultiplier: 1,
      armorMultiplier: 1,
      hullMultiplier: 1,
    };
    (sim as unknown as { weapons: ShipWeaponSystem }).weapons.applyDamage(
      target,
      50,
      weapon,
      0,
      attacker.id,
      attacker.turrets[0].id,
      [target.pos[0] + 100, target.pos[1]],
    );
    expect(target.shieldCurrent).toBe(0);
    expect(target.hullCurrent).toBeLessThan(hullBefore);
  });

  it("propagates shock bleed-through damage to all subsystems on Nose hull breach", () => {
    const sim = new ClientCombatSimulation();
    const attacker = makeShip("cruiser", 0);
    const target = makeShip("cruiser", 1);
    target.heading = 0;
    initShipDamageModel(target, 8);
    target.shieldCurrent = 0;
    target.armorSectors?.fill(0);
    target.armorCurrent = 0;
    sim.addShip(attacker);
    sim.addShip(target);

    const weapon = {
      ...attacker.turrets[0].weapon,
      weaponType: "plasma" as const,
      shieldMultiplier: 1,
      armorMultiplier: 1,
      hullMultiplier: 1,
      baseCritChance: 0,
      penetration: 0,
    };
    (sim as unknown as { weapons: ShipWeaponSystem }).weapons.applyDamage(
      target,
      target.hullMax * 0.4,
      weapon,
      0,
      attacker.id,
      attacker.turrets[0].id,
      [target.pos[0] + target.size, target.pos[1]],
    );

    const subs = target.subsystems!;
    // Primary sector 0 (Nose) is shieldDeflectors (0.4 * 0.7 = 0.28).
    expect(subs.shieldDeflectors.health).toBeLessThan(0.75);
    // Forward/mid deep breach gives crew & reactor higher shock (0.4 * 0.4 = 0.16) than aft engines/thrusters (0.4 * 0.25 = 0.10).
    expect(subs.crew.health).toBeLessThan(1);
    expect(subs.reactor.health).toBeLessThan(1);
    expect(subs.mainEngines.health).toBeLessThan(1);
    expect(subs.thrusters.health).toBeLessThan(1);
    expect(subs.crew.health).toBeLessThan(subs.mainEngines.health);
    expect(subs.reactor.health).toBeLessThan(subs.thrusters.health);
  });

  it("applies crew and reactor cooldown multipliers in ShipWeaponSystem.fireWeapon", () => {
    const sim = new ClientCombatSimulation();
    const shooter = makeShip("cruiser", 0);
    const target = makeShip("cruiser", 1);
    target.pos = [shooter.pos[0] + 200, shooter.pos[1]];
    sim.addShip(shooter);
    sim.addShip(target);

    const turret = shooter.turrets.find((t) => t.weapon.projectileSpeed > 0);
    if (!turret) throw new Error("Expected projectile turret");

    initShipDamageModel(shooter, 1);
    if (shooter.subsystems) {
      shooter.subsystems.crew.health = 0;
      shooter.subsystems.reactor.health = 0;
    }
    (sim as unknown as { weapons: ShipWeaponSystem }).weapons.fireWeapon(
      shooter,
      turret,
      target.pos,
      target,
    );
    expect(turret.cooldownTimer).toBeCloseTo(turret.weapon.cooldown * 2.2 * 2.5, 6);
  });
});

describe("snapshot Uint8 ratio packing", () => {
  it("round-trips 8 sector ratios + 5 subsystem ratios through 4 Uint32 words", () => {
    const ship = makeShip();
    initShipDamageModel(ship, 8);
    if (!ship.armorSectors || !ship.armorSectorsMax || !ship.subsystems) {
      throw new Error("Expected initialized damage model");
    }
    const sectorRatios = [1.0, 0.8, 0.6, 0.4, 0.2, 0.1, 0.0, 0.5];
    for (let i = 0; i < 8; i++) {
      ship.armorSectors[i] = ship.armorSectorsMax[i] * sectorRatios[i];
    }
    const subRatios = [0.9, 0.7, 0.5, 0.3, 0.1];
    SUBSYSTEM_KEYS.forEach((key, idx) => {
      if (ship.subsystems) ship.subsystems[key].health = subRatios[idx];
    });

    const words = new Uint32Array(4);
    packShipRatios(ship, words, 0);
    const out = new Float32Array(13);
    unpackShipRatios(words, 0, out);

    for (let i = 0; i < 8; i++) {
      expect(out[i]).toBeCloseTo(sectorRatios[i], 2);
    }
    for (let i = 0; i < 5; i++) {
      expect(out[8 + i]).toBeCloseTo(subRatios[i], 2);
    }
  });

  it("packs aggregate armor ratio and full subsystems for legacy 1-sector ships", () => {
    const sim = new ClientCombatSimulation();
    const ship = makeShip();
    ship.armorCurrent = ship.armorMax * 0.5;
    sim.addShip(ship);
    const buffer = createSimulationSnapshotBuffer();
    packSimulationSnapshot(sim, buffer);
    const views = prepareSimulationSnapshotBuffer(buffer);
    const out = new Float32Array(13);
    unpackShipRatios(views.shipsUint32, ShipWord.sectorArmor0, out);
    for (let i = 0; i < 8; i++) {
      expect(out[i]).toBeCloseTo(0.5, 2);
    }
    for (let i = 8; i < 13; i++) {
      expect(out[i]).toBe(1);
    }
  });
});
