import { describe, expect, it } from "vitest";
import type { MapObstacle } from "../src/engine/battleMaps";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import { prepareNavigationContext } from "../src/engine/navigationContext";
import { ClientCombatSimulation } from "../src/engine/simulation";
import {
  CAPITAL_GHOST_TICKS,
  INTEL_GHOST,
  INTEL_SPOTTED,
  INTEL_UNSEEN,
  SENSOR_PROFILES,
  SMALL_GHOST_TICKS,
  SPOT_HOLD_TICKS,
  TeamIntel,
} from "../src/engine/teamIntel";
import type { HullClass, ShipState, Vector2 } from "../src/types/combat";

const STEP = 1 / 60;

function makeShip(
  id: string,
  hullClass: HullClass,
  team: number,
  pos: Vector2,
  heading = 0,
  slot?: number,
): ShipState {
  const ship = buildFleetFromSlots([{ id, hullClass, groupId: 1 }], team, pos[0], heading)[0];
  ship.pos = [pos[0], pos[1]];
  ship.velocity = [0, 0];
  ship.heading = heading;
  if (slot !== undefined) ship.shipSlot = slot;
  return ship;
}

describe("TeamIntel & shipSlot", () => {
  it("assigns unique shipSlots and keeps shipSlot stable on death", () => {
    const sim = new ClientCombatSimulation("empty_void", { intelEnabled: true });
    const blue = makeShip("b0", "corvette", 0, [0, 0], 0);
    const red = makeShip("r0", "corvette", 1, [200, 0], Math.PI);
    sim.addShip(blue);
    sim.addShip(red);

    expect(blue.shipSlot).toBe(0);
    expect(red.shipSlot).toBe(1);

    sim.update(STEP);
    expect(sim.teamIntel.isSpotted(0, red)).toBe(true);

    // Kill red ship directly via hull=0 + step or weapon system; slot stays 1 while intel clears.
    red.hullCurrent = 0;
    (sim as unknown as { weapons: { destroyShip: (s: ShipState, t?: number) => void } }).weapons.destroyShip(
      red,
      0,
    );

    expect(red.isAlive).toBe(false);
    expect(red.shipSlot).toBe(1);
    expect(sim.teamIntel.isKnown(0, red)).toBe(false);
    expect(sim.teamIntel.isSpotted(0, red)).toBe(false);
  });

  it("distinguishes 360-degree radar from forward optics cone", () => {
    const intel = new TeamIntel();
    // Corvette observer at origin facing +X (heading = 0).
    // Corvette radarRadius = 750, opticsRadius = 1100.
    // Target corvette (signature 1.0) at distance 900: outside radar (750), inside optics (1100).
    const observer = makeShip("obs", "corvette", 0, [0, 0], 0, 0);
    const behind = makeShip("behind", "corvette", 1, [-900, 0], 0, 1);
    const ahead = makeShip("ahead", "corvette", 1, [900, 0], Math.PI, 2);
    const closeBehind = makeShip("close_behind", "corvette", 1, [-600, 0], 0, 3);

    const ships = [observer, behind, ahead, closeBehind];
    const nav = prepareNavigationContext(ships);
    intel.update(0, STEP, ships, nav, []);

    expect(intel.isSpotted(0, ahead)).toBe(true);
    expect(intel.isSpotted(0, closeBehind)).toBe(true);
    expect(intel.isSpotted(0, behind)).toBe(false);
  });

  it("detects high-signature capitals beyond 1.0x base sensor radius", () => {
    const intel = new TeamIntel();
    // Strike craft observer facing +X: radar=550, optics=850.
    // Battleship signature = 2.4 -> effective optics = 850 * 2.4 = 2040.
    // Corvette signature = 1.0 -> effective optics = 850.
    const observer = makeShip("obs", "strike_craft", 0, [0, 0], 0, 0);
    const farCapital = makeShip("cap", "battleship", 1, [1600, 0], Math.PI, 1);
    const farEscort = makeShip("esc", "corvette", 1, [1600, 100], Math.PI, 2);

    const ships = [observer, farCapital, farEscort];
    const nav = prepareNavigationContext(ships);
    intel.update(0, STEP, ships, nav, []);

    expect(SENSOR_PROFILES.battleship.signature).toBeGreaterThan(2);
    expect(intel.isSpotted(0, farCapital)).toBe(true);
    expect(intel.isKnown(0, farEscort)).toBe(false);
  });

  it("occludes detection when a mapObstacle blocks line of sight", () => {
    const intel = new TeamIntel();
    const observer = makeShip("obs", "corvette", 0, [-200, 0], 0, 0);
    const target = makeShip("tgt", "corvette", 1, [200, 0], Math.PI, 1);
    const obstacle: MapObstacle = {
      id: "rock",
      kind: "asteroid",
      pos: [0, 0],
      previousPos: [0, 0],
      velocity: [0, 0],
      radius: 80,
      orbitRadius: 0,
      orbitAngle: 0,
      orbitSpeed: 0,
      spin: 0,
    };

    const ships = [observer, target];
    const nav = prepareNavigationContext(ships);
    intel.update(0, STEP, ships, nav, [obstacle]);

    expect(intel.isKnown(0, target)).toBe(false);

    // Without obstacle, same geometry is spotted.
    intel.update(0, STEP, ships, nav, []);
    expect(intel.isSpotted(0, target)).toBe(true);
  });

  it("decays spotted -> ghost (with dead reckoning) -> unseen", () => {
    const intel = new TeamIntel();
    const observer = makeShip("obs", "corvette", 0, [0, 0], 0, 0);
    const target = makeShip("tgt", "corvette", 1, [300, 0], 0, 1);
    target.velocity = [60, 0];

    const ships = [observer, target];
    let nav = prepareNavigationContext(ships);
    intel.update(0, STEP, ships, nav, []);
    expect(intel.getStatus(0, 1)).toBe(INTEL_SPOTTED);

    // Move target far out of range so it won't be re-spotted on subsequent sweeps.
    target.pos = [5000, 0];
    nav = prepareNavigationContext(ships);

    // Still spotted up to SPOT_HOLD_TICKS.
    for (let t = 1; t <= SPOT_HOLD_TICKS; t++) {
      intel.update(t, STEP, ships, nav, []);
      expect(intel.getStatus(0, 1)).toBe(INTEL_SPOTTED);
    }

    // Decays to ghost at tick = SPOT_HOLD_TICKS + 1.
    const ghostStartTick = SPOT_HOLD_TICKS + 1;
    intel.update(ghostStartTick, STEP, ships, nav, []);
    expect(intel.getStatus(0, 1)).toBe(INTEL_GHOST);

    // Extrapolates ghost position on subsequent ticks.
    const out: Vector2 = [0, 0];
    expect(intel.getGhostPos(0, 1, out)).toBe(true);
    const xBefore = out[0];
    intel.update(ghostStartTick + 1, STEP, ships, nav, []);
    expect(intel.getGhostPos(0, 1, out)).toBe(true);
    expect(out[0]).toBeCloseTo(xBefore + 60 * STEP, 5);

    // Expires to unseen at ghostStartTick + SMALL_GHOST_TICKS.
    intel.update(ghostStartTick + SMALL_GHOST_TICKS, STEP, ships, nav, []);
    expect(intel.getStatus(0, 1)).toBe(INTEL_UNSEEN);
    expect(intel.getGhostPos(0, 1, out)).toBe(false);
    expect(CAPITAL_GHOST_TICKS).toBeGreaterThan(SMALL_GHOST_TICKS);
  });
});
