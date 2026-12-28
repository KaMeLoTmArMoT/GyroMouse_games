import type { ProjectileState, ShipState, Vector2 } from "../types/combat";
import { fighterRecoveryDirection, recoveryApproachVelocity } from "./fighterRecovery";
import { rotatePoint, vecAdd, vecDistance, vecScale, vecSub } from "./math2d";
import { shieldHavenSlotPosition } from "./shieldHaven";
import { HULL_PROFILES, instantiateTurrets } from "./shipProfiles";

export const HANGAR_TURNAROUND = 4.5;
export const TRACTOR_DURATION = 0.7;
export const CATAPULT_DURATION = 0.75;
export const LAUNCH_BOOST = 180;
export const CARRIER_FABRICATION_INTERVAL = 20;
const CARRIER_WING_CAPACITY = 16;
const fabrication = new WeakMap<
  ShipState,
  { started: number; serial: number; ships: ShipState[] }
>();
const carriersScratch: ShipState[] = [];

export function carrierFabricationProgress(carrier: ShipState, time: number) {
  const state = fabrication.get(carrier);
  let currentWings = 0;
  const ships = state?.ships;
  if (ships) {
    for (let i = 0; i < ships.length; i++) {
      const ship = ships[i];
      if (
        ship.isAlive &&
        !ship.isDebris &&
        ship.team === carrier.team &&
        ship.flagshipId === carrier.id &&
        ship.hullClass === "strike_craft"
      ) {
        currentWings++;
      }
    }
  }
  return {
    timerRemaining: carrier.isAlive
      ? Math.max(0, CARRIER_FABRICATION_INTERVAL - (time - (state?.started ?? time)))
      : 0,
    currentWings,
    maxWings: CARRIER_WING_CAPACITY,
  };
}

function fabricateCarrierWings(ships: ShipState[], time: number): void {
  const carriers = carriersScratch;
  carriers.length = 0;
  for (let i = 0; i < ships.length; i++) {
    const ship = ships[i];
    if (ship.hullClass === "carrier" && !ship.isDebris) carriers.push(ship);
  }
  for (let c = 0; c < carriers.length; c++) {
    const carrier = carriers[c];
    if (!carrier.isAlive) continue;
    let state = fabrication.get(carrier);
    if (!state || time < state.started) {
      state = { started: time, serial: 0, ships };
      fabrication.set(carrier, state);
    }
    state.ships = ships;
    const cycles = Math.floor((time - state.started + 1e-9) / CARRIER_FABRICATION_INTERVAL);
    if (cycles < 1) continue;
    state.started += cycles * CARRIER_FABRICATION_INTERVAL;
    const count = Math.min(
      cycles * 2,
      CARRIER_WING_CAPACITY - carrierFabricationProgress(carrier, time).currentWings,
    );
    const profile = HULL_PROFILES.strike_craft;
    for (let i = 0; i < count; i++) {
      let id: string;
      do {
        id = `${carrier.id}_fabricated_${state.serial++}`;
      } while (ships.some((ship) => ship.id === id));
      ships.push({
        id,
        name: `Raider ${id}`,
        team: carrier.team,
        groupId: carrier.groupId,
        hullClass: "strike_craft",
        flagshipId: carrier.id,
        pos: [...carrier.pos],
        velocity: [...carrier.velocity],
        heading: carrier.heading,
        maxSpeed: profile.speed,
        turnRate: profile.turnRate,
        size: profile.size,
        shieldMax: profile.shieldMax,
        shieldCurrent: profile.shieldMax,
        shieldRegen: profile.shieldRegen,
        shieldDelayTimer: 0,
        shieldOfflineTimer: 0,
        shieldRechargeDelay: profile.shieldRechargeDelay,
        armorMax: profile.armorMax,
        armorCurrent: profile.armorMax,
        armorRating: profile.armorRating,
        hullMax: profile.hullMax,
        hullCurrent: profile.hullMax,
        cost: profile.cost,
        isAlive: true,
        isDocked: true,
        hangarLaunchAt: time + fighterLaunchDelay(carrier, i),
        turrets: instantiateTurrets(profile, id, state.serial),
      });
    }
  }
}
const tractors = new WeakMap<ShipState, { started: number; local: Vector2 }>();
const launches = new WeakMap<ShipState, { started: number; side: number }>();

export function sharesCarrierCorridor(a: ShipState, b: ShipState): boolean {
  const guest = (craft: ShipState, carrier: ShipState) =>
    carrier.hullClass === "carrier" &&
    craft.flagshipId === carrier.id &&
    (craft.carrierRecovering === true || launches.has(craft));
  return a.team === b.team && (guest(a, b) || guest(b, a));
}

function isReworkCarrier(ship: ShipState): boolean {
  return (ship.hullModel as string | undefined) === "carrier";
}

function craftSlot(craft: ShipState): number {
  return Number(craft.id.split("_").at(-1)) || 0;
}

function deckSide(craft: ShipState): number {
  return craftSlot(craft) % 2 === 0 ? 1 : -1;
}

function fighterLaunchDelay(carrier: ShipState, index: number): number {
  if (!isReworkCarrier(carrier)) return 1 + Math.floor(index / 8) * 2.5;
  return carrier.team === 0 ? 1 + index * 0.28 : 1 + Math.floor(index / 2) * 0.55;
}

export function carrierRecoveryPoint(carrier: ShipState, craft: ShipState): Vector2 {
  if (isReworkCarrier(carrier)) {
    const local: Vector2 =
      carrier.team === 0
        ? [-carrier.size * 1.08, 0]
        : [-carrier.size * 0.22, deckSide(craft) * carrier.size * 1.08];
    return vecAdd(carrier.pos, rotatePoint(local, carrier.heading));
  }
  return shieldHavenSlotPosition(carrier, deckSide(craft) > 0 ? "starboard-aft" : "port-aft");
}

export function storeCarrierAuxiliaries(ships: ShipState[]): void {
  for (const carrier of ships.filter((ship) => ship.hullClass === "carrier")) {
    fabrication.set(carrier, { started: 0, serial: 0, ships });
    let fighter = 0;
    for (const craft of ships.filter((ship) => ship.flagshipId === carrier.id)) {
      if (craft.hullClass !== "strike_craft" && craft.hullClass !== "corvette") continue;
      craft.isDocked = true;
      craft.hangarLaunchAt =
        craft.hullClass === "corvette" ? 0.5 : fighterLaunchDelay(carrier, fighter++);
      craft.hangarTurnaroundUntil = undefined;
      craft.carrierRecovering = false;
      tractors.delete(craft);
      launches.delete(craft);
      craft.pos = [...carrier.pos];
      craft.velocity = [0, 0];
    }
  }
}

export function updateCarrierHangars(
  ships: ShipState[],
  time: number,
  onShieldRestore?: (ship: ShipState, amount: number) => void,
): void {
  fabricateCarrierWings(ships, time);
  for (const craft of ships) {
    if (!craft.isAlive || !craft.flagshipId) continue;
    const carrier = ships.find(
      (ship) =>
        ship.id === craft.flagshipId && ship.team === craft.team && ship.hullClass === "carrier",
    );
    if (!carrier) continue;
    if (!carrier.isAlive) {
      if (craft.isDocked) {
        craft.isAlive = false;
        craft.hullCurrent = 0;
      }
      craft.carrierRecovering = false;
      tractors.delete(craft);
      launches.delete(craft);
      continue;
    }
    if (
      !craft.isDocked &&
      craft.hullClass === "strike_craft" &&
      (craft.hullCurrent < craft.hullMax * 0.7 || craft.shieldCurrent <= 0)
    ) {
      craft.carrierRecovering = true;
      craft.havenParentId = null;
      craft.havenSlotId = null;
      craft.havenState = "none";
    }
    if (craft.carrierRecovering && !craft.isDocked) {
      craft.fighterPhase = "recover";
      const tractor = tractors.get(craft);
      if (tractor && time + 1e-9 >= tractor.started + TRACTOR_DURATION) {
        tractors.delete(craft);
        craft.isDocked = true;
        craft.havenParentId = null;
        craft.havenSlotId = null;
        craft.havenState = "none";
        craft.hangarTurnaroundUntil = time + HANGAR_TURNAROUND;
        craft.hangarLaunchAt = undefined;
        craft.navigationTargetId = undefined;
        craft.dogfightTargetId = undefined;
        for (const turret of craft.turrets) turret.currentTargetId = null;
      }
    }
    if (!craft.isDocked) continue;
    craft.pos = [...carrier.pos];
    craft.velocity = [...carrier.velocity];
    craft.heading = carrier.heading;
    const launchAt = craft.hangarTurnaroundUntil ?? craft.hangarLaunchAt ?? Infinity;
    if (time + 1e-9 < launchAt) continue;
    if (craft.hangarTurnaroundUntil !== undefined) {
      const restored = craft.shieldMax - craft.shieldCurrent;
      craft.shieldCurrent = craft.shieldMax;
      onShieldRestore?.(craft, restored);
      craft.shieldDelayTimer = 0;
      craft.shieldOfflineTimer = 0;
      craft.armorCurrent = Math.min(craft.armorMax, craft.armorCurrent + craft.armorMax * 0.5);
      craft.hullCurrent = Math.min(craft.hullMax, craft.hullCurrent + craft.hullMax * 0.5);
    }
    craft.isDocked = false;
    craft.hangarLaunchAt = undefined;
    craft.hangarTurnaroundUntil = undefined;
    craft.carrierRecovering = false;
    craft.recoveryStarted = undefined;
    craft.fighterPhase = "staging";
    const side = deckSide(craft);
    if (isReworkCarrier(carrier)) {
      const local: Vector2 =
        carrier.team === 0
          ? [(0.25 + (craftSlot(craft) % 3) * 0.12) * carrier.size, 0]
          : [0.12 * carrier.size, side * 0.72 * carrier.size];
      craft.pos = vecAdd(carrier.pos, rotatePoint(local, carrier.heading));
      craft.heading =
        carrier.team === 0 ? carrier.heading : carrier.heading + side * (Math.PI * 0.32);
    } else {
      craft.pos = shieldHavenSlotPosition(carrier, side > 0 ? "starboard-forward" : "port-forward");
      craft.heading = carrier.heading;
    }
    craft.velocity = vecAdd(carrier.velocity, rotatePoint([LAUNCH_BOOST, 0], craft.heading));
    launches.set(craft, { started: time, side });
  }
}

export function moveCarrierRecovery(
  craft: ShipState,
  ships: ShipState[],
  dt: number,
  time = 0,
  projectiles: readonly ProjectileState[] = [],
): boolean {
  if (!craft.carrierRecovering) return false;
  const carrier = ships.find((ship) => ship.id === craft.flagshipId && ship.isAlive);
  if (!carrier) return false;
  const destination = carrierRecoveryPoint(carrier, craft);
  let tractor = tractors.get(craft);
  if (
    !tractor &&
    vecDistance(craft.pos, destination) <= 60 &&
    vecDistance(craft.velocity, carrier.velocity) < 40
  ) {
    tractor = {
      started: time,
      local: rotatePoint(vecSub(craft.pos, carrier.pos), -carrier.heading),
    };
    tractors.set(craft, tractor);
  }
  if (tractor) {
    const progress = Math.min(1, (time + dt - tractor.started) / TRACTOR_DURATION);
    const bay: Vector2 = isReworkCarrier(carrier)
      ? carrier.team === 0
        ? [-carrier.size * 0.48, 0]
        : [-carrier.size * 0.12, deckSide(craft) * carrier.size * 0.52]
      : [-carrier.size * 0.35, deckSide(craft) * carrier.size * 0.45];
    const local = vecAdd(vecScale(tractor.local, 1 - progress), vecScale(bay, progress));
    craft.pos = vecAdd(
      vecAdd(carrier.pos, vecScale(carrier.velocity, dt)),
      rotatePoint(local, carrier.heading),
    );
    craft.velocity = vecAdd(
      carrier.velocity,
      rotatePoint(
        vecScale(vecSub(bay, tractor.local), progress < 1 ? 1 / TRACTOR_DURATION : 0),
        carrier.heading,
      ),
    );
    craft.heading = carrier.heading;
    return true;
  }
  const direction = fighterRecoveryDirection(craft, destination, ships, time, projectiles);
  craft.velocity = recoveryApproachVelocity(craft, carrier, destination, direction, dt);
  craft.heading = Math.atan2(direction[1], direction[0]);
  craft.pos = vecAdd(craft.pos, vecScale(craft.velocity, dt));
  return true;
}

export function moveCarrierLaunch(
  craft: ShipState,
  ships: ShipState[],
  dt: number,
  time: number,
): boolean {
  const launch = launches.get(craft);
  if (!launch) return false;
  const carrier = ships.find((ship) => ship.id === craft.flagshipId && ship.isAlive);
  const elapsed = time - launch.started;
  if (!carrier || craft.isDocked || craft.carrierRecovering || elapsed >= CATAPULT_DURATION) {
    launches.delete(craft);
    return false;
  }
  let fan = launch.side * 0.35 * Math.max(0, elapsed / CATAPULT_DURATION);
  if (isReworkCarrier(carrier)) {
    fan =
      carrier.team === 0
        ? 0
        : launch.side * (Math.PI * 0.32 + 0.25 * Math.max(0, elapsed / CATAPULT_DURATION));
  }
  craft.heading = carrier.heading + fan;
  craft.velocity = vecAdd(carrier.velocity, rotatePoint([LAUNCH_BOOST, 0], craft.heading));
  craft.pos = vecAdd(craft.pos, vecScale(craft.velocity, dt));
  return true;
}
