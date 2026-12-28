import { describe, expect, it, vi } from "vitest";
import {
  getBallisticMeta,
  ProjectileEngine,
  setBallisticMeta,
} from "../src/engine/projectileEngine";
import type { ProjectileState, ShipState, Vector2, WeaponDefinition } from "../src/types/combat";

const STEP = 1 / 60;

function makeWeapon(overrides: Partial<WeaponDefinition> = {}): WeaponDefinition {
  return {
    name: "Test Gun",
    weaponType: "railgun",
    damage: 100,
    range: 2000,
    cooldown: 1,
    projectileSpeed: 2400,
    shieldMultiplier: 1,
    armorMultiplier: 1,
    hullMultiplier: 1,
    ...overrides,
  };
}

function makeShip(
  id: string,
  pos: Vector2,
  size = 6,
  team = 1,
  overrides: Partial<ShipState> = {},
): ShipState {
  return {
    id,
    team,
    pos: [...pos],
    velocity: [0, 0],
    heading: 0,
    size,
    isAlive: true,
    isDebris: false,
    isDocked: false,
    shieldCurrent: 0,
    shieldMax: 0,
    shieldRegen: 0,
    armorCurrent: 0,
    armorMax: 0,
    hullCurrent: 1000,
    hullMax: 1000,
    maxSpeed: 0,
    turnRate: 0,
    turrets: [],
    ...overrides,
  } as unknown as ShipState;
}

function makeProjectile(
  id: string,
  pos: Vector2,
  velocity: Vector2,
  damage = 100,
  weaponType: ProjectileState["weaponType"] = "railgun",
  weapon: WeaponDefinition = makeWeapon({ weaponType, damage }),
): ProjectileState {
  return {
    id,
    weaponType,
    weapon,
    damage,
    ownerId: "shooter",
    ownerTeam: 0,
    pos: [...pos],
    velocity: [...velocity],
    lifetime: 5,
    targetId: null,
    hp: 10,
    maxHp: 10,
  };
}

function makeHarness() {
  const hits: Array<{ shipId: string; damage: number; origin: Vector2 }> = [];
  const detonations: Array<{ pos: Vector2; radius: number; team: number }> = [];
  const engine = new ProjectileEngine({
    applyShipDamage(ship, damage, _weapon, _team, _attackerId, _mountId, origin) {
      hits.push({ shipId: ship.id, damage, origin: [...origin] });
    },
    onMissileIntercept: vi.fn(),
    onDetonate(pos, radius, ownerTeam) {
      detonations.push({ pos: [...pos], radius, team: ownerTeam });
    },
    onFlakAudio: vi.fn(),
  });
  return { engine, hits, detonations };
}

function previousMap(ships: ShipState[]): ReadonlyMap<string, Vector2> {
  return new Map(ships.map((s) => [s.id, [...s.pos] as Vector2]));
}

describe("Wave 2B ballistics rework", () => {
  describe("railgun piercing", () => {
    it("pierces 3 mosquitoes in a line (1.0 -> 0.65 -> 0.30 -> stop on 3rd) without double-hits", () => {
      const { engine, hits } = makeHarness();
      const m1 = makeShip("m1", [100, 0], 6);
      const m2 = makeShip("m2", [250, 0], 6);
      const m3 = makeShip("m3", [400, 0], 6);
      const m4 = makeShip("m4", [550, 0], 6);
      const ships = [m1, m2, m3, m4];

      // 6000 u/s covers 100 u per tick so we test multi-tick piercing & no double-hits.
      const shot = makeProjectile("rail_1", [50, 0], [6000, 0], 100, "railgun");
      const meta = setBallisticMeta(shot, { kind: "railgun", penBudget: 1.0, thinCost: 0.35 });
      engine.projectiles.push(shot);

      // Tick 1: 50 -> 150, hits m1 (budget 1.0 -> 0.65)
      engine.updateProjectiles(STEP, ships, previousMap(ships));
      expect(hits.map((h) => h.shipId)).toEqual(["m1"]);
      expect(meta.penBudget).toBeCloseTo(0.65, 6);
      expect(shot.hp).toBeGreaterThan(0);

      // Tick 2: 150 -> 250, hits m2 (budget 0.65 -> 0.30), no double-hit on m1
      engine.updateProjectiles(STEP, ships, previousMap(ships));
      expect(hits.map((h) => h.shipId)).toEqual(["m1", "m2"]);
      expect(meta.penBudget).toBeCloseTo(0.3, 6);
      expect(shot.hp).toBeGreaterThan(0);

      // Tick 3: 250 -> 350, flies across space, no double-hit on m2
      engine.updateProjectiles(STEP, ships, previousMap(ships));
      expect(hits.map((h) => h.shipId)).toEqual(["m1", "m2"]);

      // Tick 4: 350 -> 450, hits m3 (budget 0.30 -> 0, terminated before m4)
      engine.updateProjectiles(STEP, ships, previousMap(ships));
      expect(hits.map((h) => h.shipId)).toEqual(["m1", "m2", "m3"]);
      expect(getBallisticMeta(shot)?.penBudget).toBe(0);
      expect(shot.hp).toBe(0);
      expect(engine.projectiles).toHaveLength(0);
    });

    it("stops immediately on a thick target (Giant) after piercing a mosquito", () => {
      const { engine, hits } = makeHarness();
      const mosquito = makeShip("m1", [100, 0], 6);
      const giant = makeShip("giant", [600, 0], 400);
      const behind = makeShip("m2", [1100, 0], 6);
      const ships = [mosquito, giant, behind];

      const shot = makeProjectile("rail_giant", [50, 0], [18000, 0], 200, "railgun");
      const meta = setBallisticMeta(shot, { kind: "railgun", penBudget: 1.0, thinCost: 0.35 });
      engine.projectiles.push(shot);

      // Same-tick swept piercing hits mosquito then giant and terminates before behind.
      engine.updateProjectiles(STEP, ships, previousMap(ships));
      expect(hits.map((h) => h.shipId)).toEqual(["m1", "giant"]);
      expect(meta.penBudget).toBe(0);
      expect(shot.hp).toBe(0);
    });

    it("never double-hits the same ship when lingering inside its radius across ticks", () => {
      const { engine, hits } = makeHarness();
      const wide = makeShip("m_wide", [100, 0], 14);
      const shot = makeProjectile("rail_slow", [95, 0], [60, 0], 50, "railgun");
      setBallisticMeta(shot, { kind: "railgun", penBudget: 1.0, thinCost: 0.35 });
      engine.projectiles.push(shot);

      for (let i = 0; i < 10; i++) {
        engine.updateProjectiles(STEP, [wide], previousMap([wide]));
      }
      expect(hits).toHaveLength(1);
    });
  });

  describe("AP unarmedPierces and fuse", () => {
    it("ignores 1st mosquito (unarmedPierces=1), arms on 2nd, and detonates small AoE in open space", () => {
      const { engine, hits, detonations } = makeHarness();
      const m1 = makeShip("m1", [100, 0], 6);
      const m2 = makeShip("m2", [180, 0], 6);
      // Positioned near the open-space detonation point after fuseDelay = 0.05 s at 1200 u/s
      // past m2's leading surface (180 - 6 = 174, so detonation at x = 174 + 60 = 234).
      const bystander = makeShip("bystander", [234, 20], 6);
      const ships = [m1, m2, bystander];

      const shot = makeProjectile("ap_1", [80, 0], [1200, 0], 100, "railgun");
      const meta = setBallisticMeta(shot, {
        kind: "ap",
        penBudget: 1.0,
        thinCost: 0.175,
        armingThreshold: 14,
        fuseDelay: 0.05,
        aoeRadius: 40,
        aoeDamage: 50,
      });
      engine.projectiles.push(shot);

      // Tick 1: 80 -> 100, hits m1 kinetically, fuse remains unarmed.
      engine.updateProjectiles(STEP, ships, previousMap(ships));
      expect(hits.map((h) => h.shipId)).toEqual(["m1"]);
      expect(meta.unarmedPierces).toBe(1);
      expect(meta.penBudget).toBeCloseTo(0.825, 6);
      expect(meta.fuseArmed).toBeFalsy();
      expect(detonations).toHaveLength(0);

      // Advance until m2 is hit (ticks 2..5: 100->120->140->160->180)
      for (let i = 0; i < 4; i++) {
        engine.updateProjectiles(STEP, ships, previousMap(ships));
      }
      expect(hits.map((h) => h.shipId)).toEqual(["m1", "m2"]);
      expect(meta.unarmedPierces).toBe(2);
      expect(meta.fuseArmed).toBe(true);
      expect(detonations).toHaveLength(0);

      // Advance through fuseDelay (0.05 s = 3 ticks)
      for (let i = 0; i < 3; i++) {
        engine.updateProjectiles(STEP, ships, previousMap(ships));
      }
      expect(detonations).toHaveLength(1);
      expect(detonations[0].radius).toBe(40);
      expect(detonations[0].pos[0]).toBeCloseTo(234, 1);
      // Bystander (size=6) at center distance 20 inside radius 40 has surfaceDist = 14,
      // so it receives 50 * (1 - 14/40) = 32.5.
      const bystanderHit = hits.find((h) => h.shipId === "bystander");
      expect(bystanderHit?.damage).toBeCloseTo(32.5, 4);
      expect(engine.projectiles).toHaveLength(0);
    });

    it("arms immediately on a thick target and detonates after fuseDelay", () => {
      const { engine, hits, detonations } = makeHarness();
      const giant = makeShip("giant", [200, 0], 100);
      const near = makeShip("near", [130, 0], 6);
      const ships = [giant, near];

      const shot = makeProjectile("ap_thick", [90, 0], [1200, 0], 120, "railgun");
      const meta = setBallisticMeta(shot, {
        kind: "ap",
        armingThreshold: 14,
        fuseDelay: 0.05,
        aoeRadius: 60,
        aoeDamage: 80,
      });
      engine.projectiles.push(shot);

      // Tick 1: hits giant at x=100 (surface), arms immediately.
      engine.updateProjectiles(STEP, ships, previousMap(ships));
      expect(hits.map((h) => h.shipId)).toEqual(["giant"]);
      expect(meta.fuseArmed).toBe(true);
      expect(detonations).toHaveLength(0);

      // Tick 4: fuse expires after 0.05 s -> detonates.
      for (let i = 0; i < 3; i++) {
        engine.updateProjectiles(STEP, ships, previousMap(ships));
      }
      expect(detonations).toHaveLength(1);
      expect(detonations[0].radius).toBe(60);
      expect(engine.projectiles).toHaveLength(0);
    });
  });

  describe("shared HE / torpedo AoE linear falloff", () => {
    it("applies linear falloff (center=100%, mid=50%, edge/outside=0%) for both HE and torpedo", () => {
      for (const kind of ["he", "torpedo"] as const) {
        const { engine, hits, detonations } = makeHarness();
        const center = makeShip("center", [100, 0], 4);
        const mid = makeShip("mid", [150, 0], 4);
        const edge = makeShip("edge", [200, 0], 4);
        const outside = makeShip("outside", [250, 0], 4);
        const ships = [center, mid, edge, outside];

        const weaponType = kind === "torpedo" ? "missile" : "railgun";
        const shot = makeProjectile(`${kind}_1`, [90, 0], [600, 0], 100, weaponType);
        setBallisticMeta(shot, {
          kind,
          aoeRadius: 100,
          aoeDamage: 100,
          fuseDelay: 0,
        });
        engine.projectiles.push(shot);

        engine.updateProjectiles(STEP, ships, previousMap(ships));
        expect(detonations).toHaveLength(1);
        expect(shot.hp).toBe(0);

        const byId = new Map(hits.map((h) => [h.shipId, h.damage]));
        // center hit distance is ~4 u (surface contact of radius-4 ship) when swept;
        // verify direct applyAoeExplosion gives exact 100% / 50% / 0%.
        expect(byId.get("center")).toBeGreaterThan(95);
        expect(byId.get("edge")).toBeUndefined();
        expect(byId.get("outside")).toBeUndefined();

        // Exact math check on the shared helper using surface distance (size=4):
        // center (d=0 -> sd=0 -> 100), mid (d=50 -> sd=46 -> 54),
        // edge (d=100 -> sd=96 -> 4), outside (d=150 -> sd=146 -> 0).
        hits.length = 0;
        engine.applyAoeExplosion([100, 0], 100, 100, shot.weapon, 0, "shooter", undefined, ships);
        const exact = new Map(hits.map((h) => [h.shipId, h.damage]));
        expect(exact.get("center")).toBeCloseTo(100, 6);
        expect(exact.get("mid")).toBeCloseTo(54, 6);
        expect(exact.get("edge")).toBeCloseTo(4, 6);
        expect(exact.get("outside")).toBeUndefined();
      }
    });
  });

  describe("strictly 2D collisions", () => {
    it("hits a target regardless of visualZ (no 2.5D flyover immunity)", () => {
      const { engine, hits } = makeHarness();
      const target = makeShip("flyover", [100, 0], 10, 1, {
        visualZ: 500,
      } as Partial<ShipState>);
      const shot = makeProjectile("rail_2d", [50, 0], [6000, 0], 75, "railgun");
      setBallisticMeta(shot, { kind: "railgun", penBudget: 1.0, thinCost: 0.35 });
      engine.projectiles.push(shot);

      engine.updateProjectiles(STEP, [target], previousMap([target]));
      expect(hits).toHaveLength(1);
      expect(hits[0].shipId).toBe("flyover");
      expect(hits[0].damage).toBe(75);
    });
  });

  describe("elongated giant hull hit detection (shields down)", () => {
    it("lets broadside shots pass empty space outside the hull ellipse instead of hitting r=size", () => {
      const { engine, hits } = makeHarness();
      const giant = makeShip("obereg", [0, 0], 400, 1, {
        hullModel: "human_obereg_giant",
        hullClass: "dreadnought",
        heading: 0,
        shieldCurrent: 0,
        shieldMax: 24000,
      });
      // Ellipse semi-axes are rx = 328, ry = 168. A shot along y = 280 passes well inside r=400
      // but clearly outside the hull ellipse (ry = 168).
      const missShot = makeProjectile("miss_broadside", [-500, 280], [6000, 0], 100, "plasma");
      engine.projectiles.push(missShot);
      for (let i = 0; i < 10; i++) {
        engine.updateProjectiles(STEP, [giant], previousMap([giant]));
      }
      expect(hits).toHaveLength(0);
      expect(missShot.hp).toBeGreaterThan(0);

      // A shot aimed straight at the broadside hits at the hull surface (y ≈ 168), not y = 400.
      const hitShot = makeProjectile("hit_broadside", [0, 450], [0, -6000], 100, "plasma");
      engine.projectiles.push(hitShot);
      for (let i = 0; i < 4; i++) {
        engine.updateProjectiles(STEP, [giant], previousMap([giant]));
      }
      expect(hits).toHaveLength(1);
      expect(hits[0].origin[1]).toBeCloseTo(168, 0);
    });

    it("keeps shield-up hits stopping on the shield bubble radius", () => {
      const { engine, hits } = makeHarness();
      const giant = makeShip("obereg_shielded", [0, 0], 400, 1, {
        hullModel: "human_obereg_giant",
        hullClass: "dreadnought",
        heading: 0,
        shieldCurrent: 5000,
        shieldMax: 24000,
      });
      // Shield envelope radius = 400 * 1.68 = 672.
      const hitShot = makeProjectile("shield_hit", [0, 720], [0, -6000], 100, "plasma");
      engine.projectiles.push(hitShot);
      engine.updateProjectiles(STEP, [giant], previousMap([giant]));
      expect(hits).toHaveLength(1);
      expect(hits[0].origin[1]).toBeCloseTo(672, 0);
    });
  });
});
