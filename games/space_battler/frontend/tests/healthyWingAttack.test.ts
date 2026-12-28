import { describe, expect, it, vi } from "vitest";
import { FighterMissionSystem } from "../src/engine/fighterMissionSystem";
import { buildFleetFromSlots } from "../src/engine/fleetBuilder";
import type { GroupOrder, HullClass, ShipState, Vector2 } from "../src/types/combat";

function makeShip(
  id: string,
  hullClass: HullClass,
  pos: Vector2,
  team = 0,
  subtype?: string,
): ShipState {
  const result = buildFleetFromSlots([{ id, hullClass, groupId: 1, subtype }], team, pos[0], 0)[0];
  result.id = id;
  result.pos = [...pos];
  result.velocity = [0, 0];
  result.heading = 0;
  return result;
}

function makeMission(ships: ShipState[]) {
  const orders = new Map<number, GroupOrder>([
    [1, { groupId: 1, priority: "capitals", stance: "optimal_range" }],
  ]);
  const context = {
    timeElapsed: 0,
    ships,
    projectiles: [],
    orders,
  };
  const onEgress = vi.fn();
  const system = new FighterMissionSystem(context, onEgress);
  system.ensureWings(ships);
  system.updateWings(ships);
  return { context, system, onEgress };
}

describe("continuous attack for healthy wings", () => {
  it("keeps a healthy mosquito wing in attack after onShot and cooldown when safe", () => {
    const wingmates = [
      makeShip("m1", "strike_craft", [-600, -40], 0, "mosquito"),
      makeShip("m2", "strike_craft", [-600, 40], 0, "mosquito"),
    ];
    const capital = makeShip("cap", "battleship", [0, 0], 1);
    capital.turrets = [];
    const ships = [...wingmates, capital];
    const { system, context, onEgress } = makeMission(ships);

    expect(wingmates.every((m) => m.fighterPhase === "attack")).toBe(true);
    for (const m of wingmates) {
      system.onShot(m, capital);
      for (const turret of m.turrets) turret.cooldownTimer = 10;
    }

    expect(wingmates.every((m) => m.fighterPhase === "attack")).toBe(true);
    expect(wingmates.every((m) => m.lastMissionShotTime === 0)).toBe(true);
    expect(onEgress).not.toHaveBeenCalled();

    context.timeElapsed = 0.5;
    system.updateWings(ships);
    expect(wingmates.every((m) => m.fighterPhase === "attack")).toBe(true);
    expect(system.getVisuals()[0].phase).toBe("attack");
    expect(onEgress).not.toHaveBeenCalled();
  });

  it("still egresses a damaged mosquito on onShot", () => {
    const mosquito = makeShip("m1", "strike_craft", [-600, 0], 0, "mosquito");
    const capital = makeShip("cap", "battleship", [0, 0], 1);
    capital.turrets = [];
    const ships = [mosquito, capital];
    const { system, onEgress } = makeMission(ships);

    const totalMax = mosquito.shieldMax + mosquito.armorMax + mosquito.hullMax;
    mosquito.shieldCurrent = 0;
    mosquito.armorCurrent = 0;
    mosquito.hullCurrent = Math.max(1, totalMax * 0.45);

    system.onShot(mosquito, capital);
    expect(mosquito.fighterPhase).toBe("egress");
    expect(onEgress).toHaveBeenCalledOnce();
  });

  it("still egresses a mosquito with an offline shield on onShot", () => {
    const mosquito = makeShip("m1", "strike_craft", [-600, 0], 0, "mosquito");
    const capital = makeShip("cap", "battleship", [0, 0], 1);
    capital.turrets = [];
    const ships = [mosquito, capital];
    const { system, onEgress } = makeMission(ships);

    mosquito.shieldOfflineTimer = 2;
    system.onShot(mosquito, capital);
    expect(mosquito.fighterPhase).toBe("egress");
    expect(onEgress).toHaveBeenCalledOnce();
  });

  it("keeps a healthy mosquito committed to attack under overlapping flak and closes inside 750u", () => {
    const mosquito = makeShip("m1", "strike_craft", [-1300, 0], 0, "mosquito");
    const flakA = makeShip("fa", "corvette", [0, 100], 1);
    const flakB = makeShip("fb", "corvette", [0, -100], 1);
    const ships = [mosquito, flakA, flakB];
    const { system, context, onEgress } = makeMission(ships);

    expect(mosquito.fighterPhase).toBe("attack");
    expect(onEgress).not.toHaveBeenCalled();

    const dt = 1 / 60;
    let minDist = Infinity;
    for (let tick = 1; tick <= 240; tick++) {
      context.timeElapsed = tick * dt;
      system.updateWings(ships);
      const decision = system.updateCycle(mosquito, flakA, dt, ships);
      mosquito.heading = decision.heading;
      mosquito.velocity = [
        Math.cos(decision.heading) * decision.speed,
        Math.sin(decision.heading) * decision.speed,
      ];
      mosquito.pos = [
        mosquito.pos[0] + mosquito.velocity[0] * dt,
        mosquito.pos[1] + mosquito.velocity[1] * dt,
      ];
      const dist = Math.hypot(mosquito.pos[0] - flakA.pos[0], mosquito.pos[1] - flakA.pos[1]);
      if (dist < minDist) minDist = dist;
    }

    expect(minDist).toBeLessThan(750);
  });

  it("still forces egress for a damaged or shield-offline mosquito under overlapping flak", () => {
    const mosquito = makeShip("m1", "strike_craft", [-300, 0], 0, "mosquito");
    const capital = makeShip("cap", "battleship", [1000, 0], 1);
    capital.turrets = [];
    const flakA = makeShip("fa", "corvette", [0, 100], 1);
    const flakB = makeShip("fb", "corvette", [0, -100], 1);
    mosquito.shieldOfflineTimer = 2;
    const ships = [mosquito, capital, flakA, flakB];
    const { system, onEgress } = makeMission(ships);

    expect(mosquito.fighterPhase).toBe("egress");
    expect(onEgress).toHaveBeenCalledOnce();
  });

  it("forces egress for a healthy mosquito inside hard clearance distance", () => {
    const capital = makeShip("cap", "battleship", [0, 0], 1);
    capital.turrets = [];
    const mosquito = makeShip(
      "m1",
      "strike_craft",
      [-Math.max(1, capital.size - 10), 0],
      0,
      "mosquito",
    );
    const ships = [mosquito, capital];
    const { system, onEgress } = makeMission(ships);

    expect(mosquito.fighterPhase).toBe("egress");
    expect(onEgress).toHaveBeenCalledOnce();
  });
});
