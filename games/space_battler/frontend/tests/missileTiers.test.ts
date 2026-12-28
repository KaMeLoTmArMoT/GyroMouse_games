import { describe, expect, it, vi } from "vitest";
import { ProjectileEngine } from "../src/engine/projectileEngine";
import type { ProjectileState, ShipState, Vector2, WeaponDefinition } from "../src/types/combat";

const STEP = 1 / 60;

function makeWeapon(overrides: Partial<WeaponDefinition> = {}): WeaponDefinition {
  return {
    name: "Test Missile",
    weaponType: "missile",
    damage: 100,
    range: 2000,
    cooldown: 1,
    projectileSpeed: 100,
    trackingSpeed: 2,
    shieldMultiplier: 1,
    armorMultiplier: 1,
    hullMultiplier: 1,
    cost: 10,
    ...overrides,
  };
}

function makeShip(id: string, pos: Vector2, team = 1): ShipState {
  return {
    id,
    name: id,
    team,
    groupId: 1,
    hullClass: "cruiser",
    pos: [...pos],
    velocity: [0, 0],
    heading: 0,
    size: 20,
    isAlive: true,
    isDebris: false,
    isDocked: false,
    shieldCurrent: 0,
    shieldMax: 0,
    shieldRegen: 0,
    shieldDelayTimer: 0,
    armorCurrent: 0,
    armorMax: 0,
    armorRating: 0,
    hullCurrent: 1000,
    hullMax: 1000,
    maxSpeed: 0,
    turnRate: 0,
    turrets: [],
    cost: 100,
  };
}

function makeProjectile(overrides: Partial<ProjectileState> = {}): ProjectileState {
  const weapon = overrides.weapon ?? makeWeapon();
  return {
    id: "m-1",
    weaponType: weapon.weaponType,
    weapon,
    damage: weapon.damage,
    ownerId: "shooter",
    ownerTeam: 0,
    pos: [0, 0],
    velocity: [weapon.projectileSpeed, 0],
    lifetime: 10,
    targetId: null,
    hp: 30,
    maxHp: 30,
    ...overrides,
  };
}

function makeEngine() {
  const onMissileIntercept = vi.fn();
  const engine = new ProjectileEngine({
    applyShipDamage: vi.fn(),
    onMissileIntercept,
    onDetonate: vi.fn(),
    onFlakAudio: vi.fn(),
  });
  return { engine, onMissileIntercept };
}

describe("3-tier missile/torpedo WeaponDefinition fields", () => {
  it("ramps speed linearly from projectileSpeed up to missileMaxSpeed without overshooting", () => {
    const { engine } = makeEngine();
    const weapon = makeWeapon({
      projectileSpeed: 100,
      missileAccel: 600, // +10 u/s per 60Hz tick
      missileMaxSpeed: 125,
    });
    const missile = makeProjectile({ weapon, velocity: [100, 0] });
    engine.projectiles.push(missile);

    const prev = new Map<string, Vector2>();
    // Tick 1: 100 -> 110
    engine.updateProjectiles(STEP, [], prev);
    expect(Math.hypot(missile.velocity[0], missile.velocity[1])).toBeCloseTo(110, 6);
    // Tick 2: 110 -> 120
    engine.updateProjectiles(STEP, [], prev);
    expect(Math.hypot(missile.velocity[0], missile.velocity[1])).toBeCloseTo(120, 6);
    // Tick 3: 120 -> capped at 125 (no overshoot to 130)
    engine.updateProjectiles(STEP, [], prev);
    expect(Math.hypot(missile.velocity[0], missile.velocity[1])).toBeCloseTo(125, 6);
    // Tick 4: remains at 125
    engine.updateProjectiles(STEP, [], prev);
    expect(Math.hypot(missile.velocity[0], missile.velocity[1])).toBeCloseTo(125, 6);
  });

  it("overrides hardcoded 0.8 / 2.5 turn rate when missileTurnRate is set", () => {
    const target = makeShip("target", [500, 250], 1);
    const prev = new Map<string, Vector2>([[target.id, [...target.pos]]]);

    const slowTurnWeapon = makeWeapon({ name: "Heavy Siege Torpedo", missileTurnRate: 0.4 });
    const fastTurnWeapon = makeWeapon({ name: "Heavy Siege Torpedo", missileTurnRate: 4.0 });

    const slowEngine = makeEngine().engine;
    const slowMissile = makeProjectile({
      id: "slow",
      weapon: slowTurnWeapon,
      velocity: [200, 0],
      targetId: target.id,
      hp: 120,
      maxHp: 120,
    });
    slowEngine.projectiles.push(slowMissile);
    slowEngine.updateProjectiles(STEP, [target], prev);
    const slowAngle = Math.atan2(slowMissile.velocity[1], slowMissile.velocity[0]);

    const fastEngine = makeEngine().engine;
    const fastMissile = makeProjectile({
      id: "fast",
      weapon: fastTurnWeapon,
      velocity: [200, 0],
      targetId: target.id,
      hp: 120,
      maxHp: 120,
    });
    fastEngine.projectiles.push(fastMissile);
    fastEngine.updateProjectiles(STEP, [target], prev);
    const fastAngle = Math.atan2(fastMissile.velocity[1], fastMissile.velocity[0]);

    expect(slowAngle).toBeCloseTo(0.4 * STEP, 5);
    expect(fastAngle).toBeCloseTo(4.0 * STEP, 5);
  });

  it("larger hitRadius makes rotary and flak PD intercept easier than hitRadius = 0", () => {
    // Rotary PD passing 12 units away from a stationary missile:
    // default rotary trigger radius is 5, so hitRadius=0 misses, hitRadius=10 hits (5 + 10 = 15 >= 12).
    const rotaryWeapon = makeWeapon({
      name: "Rotary PD",
      weaponType: "point_defense",
      projectileSpeed: 1200,
    });

    const runRotaryCheck = (hitRadius: number) => {
      const { engine, onMissileIntercept } = makeEngine();
      const missile = makeProjectile({
        id: `m-${hitRadius}`,
        ownerTeam: 1,
        pos: [10, 12],
        velocity: [0, 0],
        hp: 10,
        maxHp: 10,
        weapon: makeWeapon({ hitRadius }),
      });
      const pdShot = makeProjectile({
        id: `pd-${hitRadius}`,
        ownerTeam: 0,
        pos: [0, 0],
        velocity: [1200, 0],
        weaponType: "point_defense",
        weapon: rotaryWeapon,
      });
      engine.projectiles.push(missile, pdShot);
      engine.updateProjectiles(STEP, [], new Map());
      return onMissileIntercept.mock.calls.length;
    };

    expect(runRotaryCheck(0)).toBe(0);
    expect(runRotaryCheck(10)).toBe(1);

    // Flak PD passing 12 units away with triggerRadius=5, blastRadius=6:
    // hitRadius=0 misses (5 < 12), hitRadius=10 triggers & damages (5+10 >= 12, 6+10 >= 12).
    const flakWeapon = makeWeapon({
      name: "Flak PD",
      weaponType: "point_defense",
      projectileSpeed: 1200,
      flak: { lifetime: 1, triggerRadius: 5, blastRadius: 6, missileDamage: 150 },
    });

    const runFlakCheck = (hitRadius: number) => {
      const { engine, onMissileIntercept } = makeEngine();
      const missile = makeProjectile({
        id: `mf-${hitRadius}`,
        ownerTeam: 1,
        pos: [10, 12],
        velocity: [0, 0],
        hp: 120,
        maxHp: 120,
        weapon: makeWeapon({ hitRadius }),
      });
      const flakShot = makeProjectile({
        id: `flak-${hitRadius}`,
        ownerTeam: 0,
        pos: [0, 0],
        velocity: [1200, 0],
        weaponType: "point_defense",
        weapon: flakWeapon,
      });
      engine.projectiles.push(missile, flakShot);
      engine.updateProjectiles(STEP, [], new Map());
      return onMissileIntercept.mock.calls.length;
    };

    expect(runFlakCheck(0)).toBe(0);
    expect(runFlakCheck(10)).toBe(1);
  });
});
