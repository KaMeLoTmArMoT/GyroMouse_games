import { describe, expect, it } from "vitest";
import {
  REWORK_PRESET_GROUPS,
  REWORK_PRESET_META,
} from "../src/components/fleet/ReworkPresetDropdown";
import { OrdnanceAvoidanceBlock } from "../src/engine/flightBehaviors";
import { spinalEscape } from "../src/engine/flightCapitalManeuvers";
import {
  eligibleHarmonicRecipient,
  HARMONIC_SURFACE_GAP,
  harmonicSurfaceGap,
  tenderSupportMaxCenterDist,
} from "../src/engine/harmonicShieldSystem";
import { assembleReworkPreset, REWORK_PRESETS } from "../src/engine/reworkPresets";
import {
  createAlienNoseSniperGiant,
  createCarrier,
  createCorvette,
  createCruiser,
  createFrigate,
  createHumanBroadsideGiant,
  createMosquito,
  createTender,
  createTorpedoBomber,
} from "../src/engine/reworkProfiles";
import { hullEllipseAxes, shieldEnvelopeRadius } from "../src/engine/shieldGeometry";
import { ShieldHavenSystem } from "../src/engine/shieldHaven";
import { ClientCombatSimulation } from "../src/engine/simulation";
import { SENSOR_PROFILES } from "../src/engine/teamIntel";
import type { ShipState, WeaponDefinition } from "../src/types/combat";

// Intentional stand-off / siege weapons whose range may exceed same-class forward optics.
const STANDOFF_WEAPON_ALLOWLIST = new Set([
  "Heavy Siege Torpedo", // BOMBER_TORPEDO (2600u): stand-off torpedo launched past bomber optics.
  "Spinal Lance Laser", // ALIEN_MAIN_LANCE (3900u): siege lance sized for extreme-range sniping.
]);

function buildAllReworkProfiles(): ShipState[] {
  return [
    createHumanBroadsideGiant(0, [0, 0], 0, "inv_human_giant"),
    createAlienNoseSniperGiant(1, [0, 0], 0, "inv_alien_giant"),
    createCarrier(0, [0, 0], 0, "inv_human_carrier"),
    createCarrier(1, [0, 0], 0, "inv_alien_carrier"),
    createCruiser(0, [0, 0], 0, "inv_human_cruiser"),
    createCruiser(1, [0, 0], 0, "inv_alien_cruiser"),
    createTender(0, [0, 0], 0, "inv_human_tender"),
    createTender(1, [0, 0], 0, "inv_alien_tender"),
    createCorvette(0, [0, 0], 0, "inv_human_corvette"),
    createCorvette(1, [0, 0], 0, "inv_alien_corvette"),
    createFrigate(0, [0, 0], 0, "inv_human_frigate"),
    createFrigate(1, [0, 0], 0, "inv_alien_frigate"),
    createTorpedoBomber(0, [0, 0], 0, "inv_human_bomber"),
    createTorpedoBomber(1, [0, 0], 0, "inv_alien_bomber"),
    createMosquito(0, [0, 0], 0, "inv_human_mosq_piloted", true),
    createMosquito(0, [0, 0], 0, "inv_human_mosq_drone", false),
    createMosquito(1, [0, 0], 0, "inv_alien_mosq_piloted", true),
    createMosquito(1, [0, 0], 0, "inv_alien_mosq_drone", false),
  ];
}

function sameClassOpticsRange(ship: ShipState): number {
  const profile = SENSOR_PROFILES[ship.hullClass];
  return profile.opticsRadius * profile.signature;
}

function radarRangeVsClass(observer: ShipState, targetClass: ShipState["hullClass"]): number {
  return SENSOR_PROFILES[observer.hullClass].radarRadius * SENSOR_PROFILES[targetClass].signature;
}

function maxWeaponRange(ship: ShipState, predicate: (w: WeaponDefinition) => boolean): number {
  let max = 0;
  for (const turret of ship.turrets) {
    if (predicate(turret.weapon) && turret.weapon.range > max) {
      max = turret.weapon.range;
    }
  }
  return max;
}

function countByRole(ships: readonly ShipState[]) {
  const counts = {
    giant: 0,
    carrier: 0,
    cruiser: 0,
    tender: 0,
    frigate: 0,
    corvette: 0,
    mosquito: 0,
    bomber: 0,
  };
  for (const s of ships) {
    if (s.hullModel === "human_obereg_giant" || s.hullModel === "alien_monolith_giant") {
      counts.giant++;
    } else if (s.hullModel === "carrier") {
      counts.carrier++;
    } else if (s.hullModel === "cruiser") {
      counts.cruiser++;
    } else if (s.hullModel === "tender") {
      counts.tender++;
    } else if (s.hullModel === "frigate") {
      counts.frigate++;
    } else if (s.hullModel === "corvette") {
      counts.corvette++;
    } else if (s.hullModel === "mosquito") {
      counts.mosquito++;
    } else if (s.hullModel === "torpedo_bomber") {
      counts.bomber++;
    }
  }
  return counts;
}

function parseLabelCounts(label: string) {
  const counts = {
    giant: 0,
    carrier: 0,
    cruiser: 0,
    tender: 0,
    frigate: 0,
    corvette: 0,
    mosquito: 0,
    bomber: 0,
  };
  const base = label.replace(/\s*\(.*?\)\s*/g, "");
  for (const part of base.split("+")) {
    const match = part
      .trim()
      .match(
        /^(?:(\d+)\s*)?(Alien Giant|Alien|Giant|G|Carriers?|Cruis|Cr|Tenders?|Frig|F|Corvettes?|C|Mosq|Bomb)$/i,
      );
    expect(match, `Unrecognized preset label token "${part.trim()}" in "${label}"`).not.toBeNull();
    if (!match) continue;
    const qty = match[1] ? Number(match[1]) : 1;
    const unit = match[2].toLowerCase();
    if (unit === "giant" || unit === "alien giant" || unit === "alien" || unit === "g") {
      counts.giant += qty;
    } else if (unit === "carrier" || unit === "carriers") {
      counts.carrier += qty;
    } else if (unit === "cruis" || unit === "cr") {
      counts.cruiser += qty;
    } else if (unit === "tender" || unit === "tenders") {
      counts.tender += qty;
    } else if (unit === "frig" || unit === "f") {
      counts.frigate += qty;
    } else if (unit === "corvette" || unit === "corvettes" || unit === "c") {
      counts.corvette += qty;
    } else if (unit === "mosq") {
      counts.mosquito += qty;
    } else if (unit === "bomb") {
      counts.bomber += qty;
    }
  }
  return counts;
}

describe("rework invariants", () => {
  const profiles = buildAllReworkProfiles();

  it("hull vs shield radius: shield envelope strictly exceeds rendered hull radius/half-size", () => {
    for (const ship of profiles) {
      if (ship.shieldMax <= 0) continue;
      const shieldR = shieldEnvelopeRadius(ship);
      const axes = hullEllipseAxes(ship);
      const maxHullHalf = axes ? Math.max(ship.size, axes[0], axes[1]) : ship.size;
      expect(
        shieldR,
        `${ship.id}: shield radius ${shieldR} must exceed hull radius ${maxHullHalf}`,
      ).toBeGreaterThan(maxHullHalf);
    }
  });

  it("sensor vs weapon range: same-class forward optics >= primary weapon range (except allowlisted stand-off)", () => {
    for (const ship of profiles) {
      const opticsR = sameClassOpticsRange(ship);
      for (const turret of ship.turrets) {
        const w = turret.weapon;
        if (w.weaponType === "point_defense" || STANDOFF_WEAPON_ALLOWLIST.has(w.name)) continue;
        expect(
          opticsR,
          `${ship.id} (${ship.hullClass}): same-class optics ${opticsR} < ${w.name} range ${w.range}`,
        ).toBeGreaterThanOrEqual(w.range);
      }
    }
  });

  it("sensor vs PD range: giants detect strike_craft on radar beyond own PD/flak range", () => {
    const giants = [
      createHumanBroadsideGiant(0, [0, 0], 0, "human_giant"),
      createAlienNoseSniperGiant(1, [0, 0], 0, "alien_giant"),
    ];
    for (const giant of giants) {
      const radarVsStrike = radarRangeVsClass(giant, "strike_craft");
      const maxPdRange = maxWeaponRange(giant, (w) => w.weaponType === "point_defense");
      expect(maxPdRange, `${giant.id}: expected PD weapons`).toBeGreaterThan(0);
      expect(
        radarVsStrike,
        `${giant.id}: radar vs strike_craft ${radarVsStrike} < PD range ${maxPdRange}`,
      ).toBeGreaterThanOrEqual(maxPdRange);
    }
  });

  it("class speed hierarchy: mosquito > torpedo_bomber > corvette > frigate > cruiser > giant for both factions", () => {
    for (const team of [0, 1] as const) {
      const mosquito = createMosquito(team, [0, 0], 0, `m_${team}`, true);
      const bomber = createTorpedoBomber(team, [0, 0], 0, `b_${team}`);
      const corvette = createCorvette(team, [0, 0], 0, `c_${team}`);
      const frigate = createFrigate(team, [0, 0], 0, `f_${team}`);
      const cruiser = createCruiser(team, [0, 0], 0, `cr_${team}`);
      const giant =
        team === 0
          ? createHumanBroadsideGiant(team, [0, 0], 0, "g_0")
          : createAlienNoseSniperGiant(team, [0, 0], 0, "g_1");

      expect(mosquito.maxSpeed, `team ${team}: mosquito > bomber`).toBeGreaterThan(bomber.maxSpeed);
      expect(bomber.maxSpeed, `team ${team}: bomber > corvette`).toBeGreaterThan(corvette.maxSpeed);
      expect(corvette.maxSpeed, `team ${team}: corvette > frigate`).toBeGreaterThan(frigate.maxSpeed);
      expect(frigate.maxSpeed, `team ${team}: frigate > cruiser`).toBeGreaterThan(cruiser.maxSpeed);
      expect(cruiser.maxSpeed, `team ${team}: cruiser > giant`).toBeGreaterThan(giant.maxSpeed);
    }
  });

  it("PD class scaling: range and anti-missile DPS/turret scale strictly by ship class", () => {
    const antiMissileDps = (w: WeaponDefinition): number =>
      (w.flak?.missileDamage ?? w.damage) / w.cooldown;
    const maxPdDps = (ship: ShipState): number => {
      let max = 0;
      for (const turret of ship.turrets) {
        if (turret.weapon.weaponType === "point_defense") {
          const dps = antiMissileDps(turret.weapon);
          if (dps > max) max = dps;
        }
      }
      return max;
    };

    const humanGiant = createHumanBroadsideGiant(0, [0, 0], 0, "pd_g_0");
    const suppressionFlak = humanGiant.turrets.find(
      (t) => t.weapon.name === "Long-Range Suppression Flak",
    )?.weapon;
    expect(suppressionFlak, "expected Long-Range Suppression Flak on human giant").toBeDefined();
    if (!suppressionFlak) return;
    const suppressionDps = antiMissileDps(suppressionFlak);

    for (const team of [0, 1] as const) {
      const corvette = createCorvette(team, [0, 0], 0, `pd_c_${team}`);
      const frigate = createFrigate(team, [0, 0], 0, `pd_f_${team}`);
      const cruiser = createCruiser(team, [0, 0], 0, `pd_cr_${team}`);
      const giant = team === 0 ? humanGiant : createAlienNoseSniperGiant(team, [0, 0], 0, "pd_g_1");

      const corvetteRange = maxWeaponRange(corvette, (w) => w.weaponType === "point_defense");
      const frigateRange = maxWeaponRange(frigate, (w) => w.weaponType === "point_defense");
      const cruiserRange = maxWeaponRange(cruiser, (w) => w.weaponType === "point_defense");
      const giantRange = maxWeaponRange(giant, (w) => w.weaponType === "point_defense");

      expect(corvetteRange, `team ${team}: corvette PD range < frigate PD range`).toBeLessThan(
        frigateRange,
      );
      expect(frigateRange, `team ${team}: frigate PD range < cruiser PD range`).toBeLessThan(
        cruiserRange,
      );
      expect(cruiserRange, `team ${team}: cruiser PD range < giant PD range`).toBeLessThan(
        giantRange,
      );

      const corvetteDps = maxPdDps(corvette);
      const frigateDps = maxPdDps(frigate);
      const cruiserDps = maxPdDps(cruiser);

      expect(
        corvetteDps,
        `team ${team}: corvette PD anti-missile DPS/turret < frigate`,
      ).toBeLessThan(frigateDps);
      expect(
        frigateDps,
        `team ${team}: frigate PD anti-missile DPS/turret < cruiser`,
      ).toBeLessThan(cruiserDps);
      expect(
        cruiserDps,
        `team ${team}: cruiser PD anti-missile DPS/turret < HUMAN_SUPPRESSION_FLAK`,
      ).toBeLessThan(suppressionDps);
    }
  });

  it("preset/UI consistency: metadata covers every preset ID and matches spawn counts", () => {
    const metaKeys = Object.keys(REWORK_PRESET_META).sort();
    const presetIds = [...REWORK_PRESETS].sort();
    expect(metaKeys).toEqual(presetIds);

    for (const id of REWORK_PRESETS) {
      const meta = REWORK_PRESET_META[id];
      expect(REWORK_PRESET_GROUPS).toContain(meta.group);

      const ships = assembleReworkPreset(id, 42);
      const team0 = ships.filter((s) => s.team === 0);
      const team1 = ships.filter((s) => s.team === 1);

      const expectedBlue = parseLabelCounts(meta.blue);
      const expectedRed = parseLabelCounts(meta.red);
      expect(countByRole(team0), `${id} blue counts`).toEqual(expectedBlue);
      expect(countByRole(team1), `${id} red counts`).toEqual(expectedRed);
    }
  });

  it("tender support reach: giant_tender_vs_mixed_strike spawn distance satisfies harmonic transfer and aura", () => {
    const ships = assembleReworkPreset("giant_tender_vs_mixed_strike", 42);
    const giant = ships.find((s) => s.id === "human_giant_0");
    const tender = ships.find((s) => s.id === "tender_0_0");
    expect(giant, "expected human_giant_0 in giant_tender_vs_mixed_strike").toBeDefined();
    expect(tender, "expected tender_0_0 in giant_tender_vs_mixed_strike").toBeDefined();
    if (!giant || !tender) return;

    giant.shieldCurrent = giant.shieldMax * 0.5;
    expect(harmonicSurfaceGap(tender, giant)).toBeLessThanOrEqual(HARMONIC_SURFACE_GAP);
    expect(eligibleHarmonicRecipient(tender, giant)).toBe(true);

    const haven = new ShieldHavenSystem();
    haven.cleanup(ships);
    expect(giant.havenRadiusMultiplier).toBe(1.2);
    expect(haven.overflowMultiplier(giant)).toBe(0.9);

    const outOfRange = tenderSupportMaxCenterDist(tender, giant) + 1;
    tender.pos = [giant.pos[0] - outOfRange, giant.pos[1]];
    expect(eligibleHarmonicRecipient(tender, giant)).toBe(false);
    haven.cleanup(ships);
    expect(giant.havenRadiusMultiplier).toBe(1);
    expect(haven.overflowMultiplier(giant)).toBe(1);
  });

  it("weapon sanity: finite positive damage/cooldown/range and valid missileAccel speed cap", () => {
    const seen = new Map<string, WeaponDefinition>();
    for (const ship of profiles) {
      for (const turret of ship.turrets) {
        if (!seen.has(turret.weapon.name)) {
          seen.set(turret.weapon.name, turret.weapon);
        }
      }
    }
    expect(seen.size).toBeGreaterThan(0);

    for (const [name, w] of seen) {
      expect(Number.isFinite(w.damage) && w.damage > 0, `${name}: invalid damage ${w.damage}`).toBe(
        true,
      );
      expect(
        Number.isFinite(w.cooldown) && w.cooldown > 0,
        `${name}: invalid cooldown ${w.cooldown}`,
      ).toBe(true);
      expect(Number.isFinite(w.range) && w.range > 0, `${name}: invalid range ${w.range}`).toBe(
        true,
      );
      if (w.missileAccel !== undefined && w.missileAccel > 0) {
        expect(
          w.missileMaxSpeed !== undefined &&
            Number.isFinite(w.missileMaxSpeed) &&
            w.missileMaxSpeed >= w.projectileSpeed,
          `${name}: missileMaxSpeed ${w.missileMaxSpeed} must be >= projectileSpeed ${w.projectileSpeed}`,
        ).toBe(true);
      }
    }
  });

  it("spinal avoidance ignores zero-speed spinal turrets behind (x <= 0) and ahead (x > 0) without NaN or phantom dodge", () => {
    const enemy = createAlienNoseSniperGiant(1, [0, 0], 0, "nan_enemy_giant");
    const spinal = enemy.turrets.find((t) => t.isSpinalGimbal);
    expect(spinal, "expected spinal turret on alien giant").toBeDefined();
    if (!spinal) return;
    enemy.turrets = [
      {
        ...spinal,
        cooldownTimer: 0,
        weapon: { ...spinal.weapon, projectileSpeed: 0 },
      },
    ];
    enemy.heading = 0;
    const muzzleX = enemy.pos[0] + spinal.offset[0];
    const craft = createCorvette(0, [0, 0], 0, "nan_craft");

    const cases: Array<{ label: string; x: number; expectZero: boolean }> = [
      { label: "far behind (4200u)", x: muzzleX - 4200, expectZero: true },
      { label: "close behind (x <= 0)", x: muzzleX - 10, expectZero: true },
      { label: "in front (x > 0)", x: muzzleX + 500, expectZero: false },
    ];
    for (const { label, x, expectZero } of cases) {
      craft.pos = [x, 0];
      craft.escapeUntil = 0;

      const esc = spinalEscape(craft, [craft, enemy], [], 0);
      expect(esc.every(Number.isFinite), `${label}: spinalEscape must be finite`).toBe(true);
      expect(
        Math.hypot(esc[0], esc[1]),
        `${label}: no 2x maxSpeed phantom dodge kick`,
      ).toBeLessThan(craft.maxSpeed * 2);
      if (expectZero) {
        expect(esc, `${label}: zero phantom dodge from spinalEscape`).toEqual([0, 0]);
      }

      const direct = OrdnanceAvoidanceBlock(craft, [], [craft, enemy], 0, "corridor", [10, -20]);
      expect(direct.every(Number.isFinite), `${label}: OrdnanceAvoidanceBlock must be finite`).toBe(
        true,
      );
      if (expectZero) {
        expect(direct, `${label}: base velocity unchanged with zero phantom dodge`).toEqual([
          10, -20,
        ]);
      }
    }
  });

  it("simulation finiteness: dreadnought_armada_vs_carrier_swarm keeps all ships and projectiles finite", () => {
    const sim = new ClientCombatSimulation();
    for (const ship of assembleReworkPreset("dreadnought_armada_vs_carrier_swarm", 42)) {
      sim.addShip(ship);
    }

    const dt = 1 / 60;
    for (let tick = 0; tick < 120; tick++) {
      sim.update(dt);
    }

    expect(sim.ships.length).toBeGreaterThan(0);
    for (const ship of sim.ships) {
      expect(
        Number.isFinite(ship.pos[0]) && Number.isFinite(ship.pos[1]),
        `${ship.id}: non-finite pos ${ship.pos}`,
      ).toBe(true);
      expect(
        Number.isFinite(ship.velocity[0]) && Number.isFinite(ship.velocity[1]),
        `${ship.id}: non-finite velocity ${ship.velocity}`,
      ).toBe(true);
      expect(Number.isFinite(ship.heading), `${ship.id}: non-finite heading ${ship.heading}`).toBe(
        true,
      );
      expect(
        Number.isFinite(ship.shieldCurrent),
        `${ship.id}: non-finite shieldCurrent ${ship.shieldCurrent}`,
      ).toBe(true);
      expect(
        Number.isFinite(ship.armorCurrent),
        `${ship.id}: non-finite armorCurrent ${ship.armorCurrent}`,
      ).toBe(true);
      expect(
        Number.isFinite(ship.hullCurrent),
        `${ship.id}: non-finite hullCurrent ${ship.hullCurrent}`,
      ).toBe(true);
    }

    for (const proj of sim.projectiles) {
      expect(
        Number.isFinite(proj.pos[0]) && Number.isFinite(proj.pos[1]),
        `${proj.id}: non-finite projectile pos ${proj.pos}`,
      ).toBe(true);
      expect(
        Number.isFinite(proj.velocity[0]) && Number.isFinite(proj.velocity[1]),
        `${proj.id}: non-finite projectile velocity ${proj.velocity}`,
      ).toBe(true);
    }
  });
});
