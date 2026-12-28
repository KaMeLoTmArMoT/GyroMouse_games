import { describe, expect, it } from "vitest";
import { SUBSYSTEM_KEYS } from "../src/engine/damageModel";
import { BROADSIDE_FLIP_COOLDOWN, shouldFlipBroadside } from "../src/engine/flightCapitalManeuvers";
import {
  createAlienNoseSniperGiant,
  createHumanBroadsideGiant,
  createMosquito,
  createTorpedoBomber,
} from "../src/engine/reworkProfiles";

describe("rework vertical slice profiles", () => {
  it("creates Human Broadside Giant with 8-sector armor, 5 subsystems, 70 turrets, and spec ranges", () => {
    const giant = createHumanBroadsideGiant(0, [-1500, 0], 0, "human_giant_0");

    expect(giant.team).toBe(0);
    expect(giant.pos).toEqual([-1500, 0]);
    expect(giant.heading).toBe(0);
    expect(giant.id).toBe("human_giant_0");
    expect(giant.size).toBe(400);
    expect(giant.armorSectorCount).toBe(8);
    expect(giant.noseThreshold).toBe(0.7);
    expect(giant.sternThreshold).toBe(-0.7);
    expect(giant.armorSectors).toHaveLength(8);
    expect(giant.armorSectorsMax).toHaveLength(8);
    expect(Object.keys(giant.subsystems ?? {}).sort()).toEqual([...SUBSYSTEM_KEYS].sort());

    expect(giant.turrets).toHaveLength(70);
    expect(giant.turretCount).toBe(70);
    expect(giant.turrets.length).toBeGreaterThanOrEqual(60);
    expect(giant.turrets.length).toBeLessThanOrEqual(100);

    const railguns = giant.turrets.filter((t) => t.weapon.weaponType === "railgun");
    const pdTurrets = giant.turrets.filter((t) => t.weapon.weaponType === "point_defense");
    const shortPd = pdTurrets.filter((t) => t.id.includes("_pd_"));
    const suppressionFlak = pdTurrets.filter((t) => t.id.includes("_supp_flak_"));
    expect(railguns.length).toBe(32);
    expect(pdTurrets.length).toBe(38);
    expect(shortPd.length).toBe(32);
    expect(suppressionFlak.length).toBe(6);
    for (const turret of railguns) {
      expect(turret.weapon.range).toBeGreaterThanOrEqual(2000);
      expect(turret.weapon.range).toBeLessThanOrEqual(2500);
      expect(turret.weapon.projectileSpeed).toBeGreaterThanOrEqual(2400);
      expect(turret.weapon.projectileSpeed).toBeLessThanOrEqual(2800);
    }
    for (const turret of shortPd) {
      expect(turret.weapon.range).toBeGreaterThanOrEqual(650);
      expect(turret.weapon.range).toBeLessThanOrEqual(1200);
    }
    for (const turret of suppressionFlak) {
      expect(turret.weapon.range).toBeGreaterThanOrEqual(1500);
      expect(turret.weapon.range).toBeLessThanOrEqual(1600);
      expect(turret.weapon.flak).toBeDefined();
      expect(turret.weapon.flak!.lifetime * turret.weapon.projectileSpeed).toBeGreaterThanOrEqual(
        turret.weapon.range,
      );
      expect(turret.weapon.flak!.spread).toBeGreaterThan(0.035);
    }
  });

  it("creates Alien Nose Sniper Giant with widened nose armor (~35-40%), 54 turrets, and spinal lasers", () => {
    const giant = createAlienNoseSniperGiant(1, [1500, 0], Math.PI, "alien_giant_0");

    expect(giant.team).toBe(1);
    expect(giant.size).toBe(400);
    expect(giant.armorSectorCount).toBe(8);
    expect(giant.noseThreshold).toBe(0.55);
    expect(giant.armorSectors).toHaveLength(8);
    expect(giant.armorSectorsMax).toHaveLength(8);
    expect(Object.keys(giant.subsystems ?? {}).sort()).toEqual([...SUBSYSTEM_KEYS].sort());

    const noseShare = giant.armorSectorsMax![0] / giant.armorMax;
    expect(noseShare).toBeGreaterThanOrEqual(0.35);
    expect(noseShare).toBeLessThanOrEqual(0.4);

    expect(giant.turrets).toHaveLength(54);
    expect(giant.turretCount).toBe(54);

    const spinalLasers = giant.turrets.filter((t) => t.weapon.weaponType === "beam_laser");
    const pdTurrets = giant.turrets.filter((t) => t.weapon.weaponType === "point_defense");
    const shortPd = pdTurrets.filter((t) => t.id.includes("_pd_") && !t.id.includes("_pulse_pd_"));
    const pulsePd = pdTurrets.filter((t) => t.id.includes("_pulse_pd_"));
    expect(spinalLasers.length).toBeGreaterThan(0);
    expect(pdTurrets.length).toBe(30);
    expect(shortPd.length).toBe(24);
    expect(pulsePd.length).toBe(6);
    for (const turret of spinalLasers) {
      expect(turret.isSpinalGimbal).toBe(true);
      expect(turret.weapon.range).toBeGreaterThanOrEqual(3800);
      expect(turret.weapon.range).toBeLessThanOrEqual(4500);
    }
    for (const turret of shortPd) {
      expect(turret.weapon.range).toBeGreaterThanOrEqual(650);
      expect(turret.weapon.range).toBeLessThanOrEqual(900);
    }
    for (const turret of pulsePd) {
      expect(turret.weapon.name).toBe("Pulse Intercept Array");
      expect(turret.weapon.range).toBeGreaterThanOrEqual(1500);
      expect(turret.weapon.range).toBeLessThanOrEqual(1550);
      expect(turret.weapon.trackingSpeed).toBeGreaterThan(5.5);
      expect(turret.weapon.cooldown).toBeGreaterThanOrEqual(0.28);
      expect(turret.weapon.cooldown).toBeLessThanOrEqual(0.36);
      expect(turret.weapon.damage).toBeGreaterThanOrEqual(2);
      expect(turret.weapon.damage).toBeLessThanOrEqual(3);
      expect(turret.weapon.flak).toBeDefined();
      expect(turret.weapon.flak!.lifetime).toBeGreaterThanOrEqual(1.0);
      expect(turret.weapon.flak!.lifetime * turret.weapon.projectileSpeed).toBeGreaterThanOrEqual(
        turret.weapon.range,
      );
      expect(turret.weapon.flak!.blastRadius).toBeGreaterThanOrEqual(32);
      expect(turret.weapon.flak!.blastRadius).toBeLessThanOrEqual(36);
      expect(turret.weapon.flak!.missileDamage).toBeGreaterThanOrEqual(4);
      expect(turret.weapon.flak!.missileDamage).toBeLessThanOrEqual(20);
      expect(turret.weapon.flak!.spread).toBeGreaterThanOrEqual(0.045);
      expect(turret.weapon.flak!.spread).toBeLessThanOrEqual(0.055);
    }
  });

  it("creates piloted and drone mosquitoes with correct scale, speed, turn rate, and G-limits", () => {
    const piloted = createMosquito(0, [0, 0], 0, "mosq_piloted");
    const drone = createMosquito(1, [10, 0], Math.PI, "mosq_drone", false);

    for (const craft of [piloted, drone]) {
      expect(craft.size).toBeGreaterThanOrEqual(4);
      expect(craft.size).toBeLessThanOrEqual(6);
      expect(craft.maxSpeed).toBeGreaterThanOrEqual(350);
      expect(craft.maxSpeed).toBeLessThanOrEqual(500);
      expect(craft.turnRate).toBeGreaterThanOrEqual(4.5);
      expect(craft.turnRate).toBeLessThanOrEqual(6.0);
      expect(craft.armorSectorCount).toBe(1);
      expect(craft.turretCount).toBe(craft.turrets.length);
    }

    expect(piloted.maxLateralG).toBeGreaterThanOrEqual(900);
    expect(piloted.maxLateralG).toBeLessThanOrEqual(1400);
    expect(drone.maxLateralG).toBe(Infinity);

    const gun = piloted.turrets[0].weapon;
    expect(gun.projectileSpeed).toBe(1300);
    expect(gun.damage).toBe(20);
    expect(gun.armorMultiplier).toBe(0.55);
    expect(gun.penetration).toBe(14);
  });

  it("creates Torpedo Bomber with spec size and torpedo speed", () => {
    const bomber = createTorpedoBomber(0, [0, 200], 0, "bomber_0");

    expect(bomber.size).toBeGreaterThanOrEqual(8);
    expect(bomber.size).toBeLessThanOrEqual(14);
    expect(bomber.armorSectorCount).toBe(1);
    expect(bomber.turrets).toHaveLength(1);
    expect(bomber.turretCount).toBe(1);

    const torpedo = bomber.turrets[0].weapon;
    expect(torpedo.weaponType).toBe("missile");
    expect(torpedo.projectileSpeed).toBeGreaterThanOrEqual(450);
    expect(torpedo.projectileSpeed).toBeLessThanOrEqual(650);
    expect(torpedo.fuelDuration).toBeGreaterThan(0);
  });
});

describe("shouldFlipBroadside", () => {
  it("uses 52s default cooldown inside the 45-60s spec range", () => {
    expect(BROADSIDE_FLIP_COOLDOWN).toBe(52);
    expect(shouldFlipBroadside(0.2, 0.8, 51.99)).toBe(false);
    expect(shouldFlipBroadside(0.2, 0.8, 52)).toBe(true);
    expect(shouldFlipBroadside(0.2, 0.8, 60)).toBe(true);
  });

  it("requires active side breached (< 0.25) and opposite sufficiently stronger (+0.20)", () => {
    expect(shouldFlipBroadside(0.25, 0.9, 60)).toBe(false);
    expect(shouldFlipBroadside(0.24, 0.45, 60)).toBe(true);
    expect(shouldFlipBroadside(0.24, 0.44, 60)).toBe(false);
  });

  it("holds current broadside when both sides are breached", () => {
    expect(shouldFlipBroadside(0.1, 0.25, 120)).toBe(false);
    expect(shouldFlipBroadside(0, 0, 120)).toBe(false);
    expect(shouldFlipBroadside(0.05, 0.2, 120)).toBe(false);
  });

  it("respects custom cooldown override", () => {
    expect(shouldFlipBroadside(0.1, 0.9, 44, 45)).toBe(false);
    expect(shouldFlipBroadside(0.1, 0.9, 45, 45)).toBe(true);
  });
});
