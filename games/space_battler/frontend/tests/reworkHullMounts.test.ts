import { describe, expect, it } from "vitest";
import { getAlienGiantDeckPolygons } from "../src/canvas/alienGiantHull";
import {
  getAlienCarrierDeckPolygons,
  getHumanCarrierDeckPolygons,
} from "../src/canvas/carrierHull";
import {
  getAlienCorvetteDeckPolygons,
  getHumanCorvetteDeckPolygons,
} from "../src/canvas/corvetteHull";
import {
  getAlienCruiserDeckPolygons,
  getHumanCruiserDeckPolygons,
} from "../src/canvas/cruiserHull";
import {
  getAlienFrigateDeckPolygons,
  getHumanFrigateDeckPolygons,
} from "../src/canvas/frigateHull";
import { type HullPolygon, isPointInsideHullDeck } from "../src/canvas/hullMountValidator";
import { getHumanGiantDeckPolygons } from "../src/canvas/humanGiantHull";
import {
  getAlienTenderDeckPolygons,
  getHumanTenderDeckPolygons,
} from "../src/canvas/tenderHull";
import {
  createAlienNoseSniperGiant,
  createCarrier,
  createCorvette,
  createCruiser,
  createFrigate,
  createHumanBroadsideGiant,
  createTender,
} from "../src/engine/reworkProfiles";
import type { ShipState } from "../src/engine/types";

const MIN_DECK_INSET = 3;

function assertAllMountsInsideDeck(
  ship: ShipState,
  polygons: ReadonlyArray<HullPolygon>,
  minInset: number,
): void {
  const offenders: string[] = [];
  for (const t of ship.turrets) {
    const [x, y] = t.offset;
    if (!isPointInsideHullDeck(x, y, polygons, minInset)) {
      offenders.push(
        `  ${t.id} at (${x.toFixed(2)}, ${y.toFixed(2)}) [${t.weapon.category}] (minInset=${minInset})`,
      );
    }
  }
  expect(
    offenders,
    `${ship.hullModel} has ${offenders.length} turret mount(s) outside or too close to hull deck:\n${offenders.join("\n")}`,
  ).toEqual([]);
}

function assertPortStarboardSymmetry(ship: ShipState): void {
  const port = ship.turrets.filter((t) => t.offset[1] < -1e-6).length;
  const stbd = ship.turrets.filter((t) => t.offset[1] > 1e-6).length;
  expect(port, `${ship.hullModel} port (${port}) vs starboard (${stbd}) count mismatch`).toBe(stbd);
}

function assertNoDuplicateOffsets(ship: ShipState): void {
  const seen = new Map<string, string>();
  const duplicates: string[] = [];
  for (const t of ship.turrets) {
    const key = `${t.offset[0].toFixed(3)},${t.offset[1].toFixed(3)}`;
    const prev = seen.get(key);
    if (prev) {
      duplicates.push(`  ${t.id} duplicates ${prev} at (${key})`);
    } else {
      seen.set(key, t.id);
    }
  }
  expect(
    duplicates,
    `${ship.hullModel} has duplicate turret mount coordinates:\n${duplicates.join("\n")}`,
  ).toEqual([]);
}

describe("giant hull turret mounts", () => {
  it("seats all 70 human_obereg_giant turrets inside armored deck polygons with margin", () => {
    const ship = createHumanBroadsideGiant(0, [0, 0], 0, "human_test");
    expect(ship.turrets).toHaveLength(70);
    assertAllMountsInsideDeck(ship, getHumanGiantDeckPolygons(ship.size), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });

  it("seats all 54 alien_monolith_giant turrets inside armored deck polygons with margin", () => {
    const ship = createAlienNoseSniperGiant(1, [0, 0], 0, "alien_test");
    expect(ship.turrets).toHaveLength(54);
    assertAllMountsInsideDeck(ship, getAlienGiantDeckPolygons(ship.size), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });
});

describe("corvette hull turret mounts", () => {
  it("seats all 3 human corvette turrets inside armored deck polygons with margin", () => {
    const ship = createCorvette(0, [0, 0], 0, "human_corvette_test");
    expect(ship.turrets).toHaveLength(3);
    assertAllMountsInsideDeck(ship, getHumanCorvetteDeckPolygons(32), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });

  it("seats all 3 alien corvette turrets inside armored deck polygons with margin", () => {
    const ship = createCorvette(1, [0, 0], 0, "alien_corvette_test");
    expect(ship.turrets).toHaveLength(3);
    assertAllMountsInsideDeck(ship, getAlienCorvetteDeckPolygons(30), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });
});

describe("frigate hull turret mounts", () => {
  it("seats all 5 human frigate turrets inside armored deck polygons with margin", () => {
    const ship = createFrigate(0, [0, 0], 0, "human_frigate_test");
    expect(ship.turrets).toHaveLength(5);
    assertAllMountsInsideDeck(ship, getHumanFrigateDeckPolygons(78), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });

  it("seats all 5 alien frigate turrets inside armored deck polygons with margin", () => {
    const ship = createFrigate(1, [0, 0], 0, "alien_frigate_test");
    expect(ship.turrets).toHaveLength(5);
    assertAllMountsInsideDeck(ship, getAlienFrigateDeckPolygons(74), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });
});

describe("cruiser hull turret mounts", () => {
  it("seats all 8 human cruiser turrets inside armored deck polygons with margin", () => {
    const ship = createCruiser(0, [0, 0], 0, "human_cruiser_test");
    expect(ship.turrets).toHaveLength(8);
    assertAllMountsInsideDeck(ship, getHumanCruiserDeckPolygons(160), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });

  it("seats all 7 alien cruiser turrets inside armored deck polygons with margin", () => {
    const ship = createCruiser(1, [0, 0], 0, "alien_cruiser_test");
    expect(ship.turrets).toHaveLength(7);
    assertAllMountsInsideDeck(ship, getAlienCruiserDeckPolygons(152), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });
});

describe("carrier hull turret mounts", () => {
  it("seats all 8 human carrier turrets inside armored deck polygons with margin", () => {
    const ship = createCarrier(0, [0, 0], 0, "human_carrier_test");
    expect(ship.turrets).toHaveLength(8);
    assertAllMountsInsideDeck(ship, getHumanCarrierDeckPolygons(ship.size), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });

  it("seats all 8 alien carrier turrets inside armored deck polygons with margin", () => {
    const ship = createCarrier(1, [0, 0], 0, "alien_carrier_test");
    expect(ship.turrets).toHaveLength(8);
    assertAllMountsInsideDeck(ship, getAlienCarrierDeckPolygons(ship.size), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });
});

describe("tender hull turret mounts", () => {
  it("seats all 4 human tender turrets inside armored deck polygons with margin", () => {
    const ship = createTender(0, [0, 0], 0, "human_tender_test");
    expect(ship.turrets).toHaveLength(4);
    assertAllMountsInsideDeck(ship, getHumanTenderDeckPolygons(ship.size), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });

  it("seats all 4 alien tender turrets inside armored deck polygons with margin", () => {
    const ship = createTender(1, [0, 0], 0, "alien_tender_test");
    expect(ship.turrets).toHaveLength(4);
    assertAllMountsInsideDeck(ship, getAlienTenderDeckPolygons(ship.size), MIN_DECK_INSET);
    assertPortStarboardSymmetry(ship);
    assertNoDuplicateOffsets(ship);
  });
});
