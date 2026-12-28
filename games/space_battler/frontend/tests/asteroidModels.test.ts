import { describe, expect, it } from "vitest";
import {
  ASTEROID_VARIANTS,
  asteroidVariantRadiusScale,
  pointInAsteroidLocal,
  selectAsteroidVariantIndex,
} from "../src/canvas/asteroidModels";
import {
  type MapObstacle,
  mapObstacleHitFraction,
  resolveMapContacts,
} from "../src/engine/battleMaps";
import type { ShipState } from "../src/types/combat";

function makeAsteroid(variantIndex: number, radius = 150, rotation = 0): MapObstacle {
  return {
    id: `test_ast_${variantIndex}`,
    kind: "asteroid",
    pos: [0, 0],
    previousPos: [0, 0],
    velocity: [0, 0],
    radius,
    variantIndex,
    rotation,
    orbitRadius: 0,
    orbitPhase: 0,
    orbitSpeed: 0,
    rotationSpeed: 0,
  };
}

function makeShip(pos: [number, number], velocity: [number, number], size = 12): ShipState {
  return {
    id: "ship_0",
    pos: [...pos],
    velocity: [...velocity],
    size,
    maxSpeed: 200,
    isAlive: true,
    isDocked: false,
    isDebris: false,
    hullClass: "fighter",
  } as unknown as ShipState;
}

describe("irregular asteroid models", () => {
  it("defines 9 unique variants with valid polygons inside unit radius", () => {
    expect(ASTEROID_VARIANTS).toHaveLength(9);
    const ids = new Set<string>();
    for (const variant of ASTEROID_VARIANTS) {
      expect(ids.has(variant.id)).toBe(false);
      ids.add(variant.id);
      expect(variant.hull.length).toBeGreaterThanOrEqual(6);
      expect(variant.facets.length).toBeGreaterThan(0);

      let maxR = 0;
      let signedArea2 = 0;
      for (let i = 0; i < variant.hull.length; i++) {
        const [x, y] = variant.hull[i];
        const [nx, ny] = variant.hull[(i + 1) % variant.hull.length];
        const r = Math.hypot(x, y);
        expect(r).toBeLessThanOrEqual(1.0);
        if (r > maxR) maxR = r;
        signedArea2 += x * ny - nx * y;
      }
      expect(maxR).toBeGreaterThan(0.75);
      // Consistent non-degenerate CW winding in Canvas Y-down coordinates
      expect(Math.abs(signedArea2)).toBeGreaterThan(0.5);
      expect(signedArea2).toBeGreaterThan(0);

      let maxRayScale = 0;
      for (let a = 0; a < 8; a++) {
        const scale = asteroidVariantRadiusScale(variant, (a * Math.PI) / 4);
        expect(scale).toBeGreaterThanOrEqual(0);
        expect(scale).toBeLessThanOrEqual(1.0);
        if (scale > maxRayScale) maxRayScale = scale;
      }
      expect(maxRayScale).toBeGreaterThan(0.5);
    }
  });

  it("maps size tiers deterministically without colliding identical-length ids", () => {
    expect(selectAsteroidVariantIndex("small_a", 80)).toBeGreaterThanOrEqual(0);
    expect(selectAsteroidVariantIndex("small_a", 80)).toBeLessThanOrEqual(2);
    expect(selectAsteroidVariantIndex("med_a", 120)).toBeGreaterThanOrEqual(3);
    expect(selectAsteroidVariantIndex("med_a", 120)).toBeLessThanOrEqual(5);
    expect(selectAsteroidVariantIndex("large_a", 220)).toBeGreaterThanOrEqual(6);
    expect(selectAsteroidVariantIndex("large_a", 220)).toBeLessThanOrEqual(8);

    // Deterministic repeatability
    const first = selectAsteroidVariantIndex("drifting_field_3", 100);
    expect(selectAsteroidVariantIndex("drifting_field_3", 100)).toBe(first);

    // Same-length IDs produce variation instead of collapsing via id.length % 5
    const sameLenVariants = new Set(
      Array.from({ length: 12 }, (_, i) =>
        selectAsteroidVariantIndex(`ast_${String(i).padStart(2, "0")}`, 120),
      ),
    );
    expect(sameLenVariants.size).toBeGreaterThan(1);
  });

  it("lets rays and ships pass through empty concave space inside bounding circle while colliding on rock", () => {
    // Variant 4 (Crescent Hook) has a deep concave bay on its bottom-right side (+0.45, +0.45)
    const crescent = ASTEROID_VARIANTS[4];
    expect(pointInAsteroidLocal(crescent.hull, 0.45, 0.45)).toBe(false);
    expect(pointInAsteroidLocal(crescent.hull, -0.58, -0.1)).toBe(true);

    const asteroid = makeAsteroid(4, 150, 0);
    // Ray traveling straight through the empty lower-right concave bay inside radius=150
    const missT = mapObstacleHitFraction([asteroid], [120, 40], [40, 120]);
    expect(missT).toBe(Infinity);

    // Ray striking the solid left spine of the crescent
    const hitT = mapObstacleHitFraction([asteroid], [-200, -15], [0, -15]);
    expect(hitT).toBeGreaterThan(0);
    expect(hitT).toBeLessThan(1);

    // Ship passing inside bounding circle through empty crescent bay should NOT collide
    const bayShip = makeShip([75, 75], [0, 20], 10);
    let bayContacts = 0;
    resolveMapContacts([bayShip], [asteroid], new Map([[bayShip.id, [75, 65]]]), 1 / 60, () => {
      bayContacts++;
    });
    expect(bayContacts).toBe(0);

    // Ship flying into the solid left spine MUST collide and be pushed outward
    const rockShip = makeShip([-90, -15], [40, 0], 14);
    let rockContacts = 0;
    resolveMapContacts(
      [rockShip],
      [asteroid],
      new Map([[rockShip.id, [-150, -15]]]),
      1 / 60,
      () => {
        rockContacts++;
      },
    );
    expect(rockContacts).toBe(1);
    expect(rockShip.velocity[0]).toBeLessThan(0);
  });
});
