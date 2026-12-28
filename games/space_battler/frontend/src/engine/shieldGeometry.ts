import type { ShipState } from "../types/combat";
import { clamp } from "./math2d";

export function isCapitalShip(ship: Pick<ShipState, "hullClass">): boolean {
  return (
    ship.hullClass === "carrier" ||
    ship.hullClass === "battleship" ||
    ship.hullClass === "dreadnought" ||
    ship.hullClass === "cruiser"
  );
}

/** Authoritative envelope, including the capital's enlarged haven umbrella. */
export function shieldEnvelopeRadius(
  ship: Pick<ShipState, "hullClass" | "size" | "havenRadiusMultiplier">,
): number {
  return ship.size * (isCapitalShip(ship) ? 1.68 * (ship.havenRadiusMultiplier ?? 1) : 1.4);
}

export function activeShieldRadius(ship: ShipState): number {
  return ship.shieldCurrent > 0 ? shieldEnvelopeRadius(ship) : ship.size;
}

/** Local-space semi-axes [rx, ry] for elongated giant hulls, matching reworkHullRenderer.ts. */
export function hullEllipseAxes(
  ship: Pick<ShipState, "hullModel" | "size">,
): [number, number] | null {
  if (ship.hullModel === "human_obereg_giant") return [ship.size * 0.82, ship.size * 0.42];
  if (ship.hullModel === "alien_monolith_giant") return [ship.size * 0.88, ship.size * 0.31];
  return null;
}

/** Distance from ship center to the visual hull boundary along direction (dirX, dirY). */
export function directionalHullRadius(
  ship: Pick<ShipState, "hullModel" | "size" | "heading">,
  dirX: number,
  dirY: number,
): number {
  const axes = hullEllipseAxes(ship);
  if (!axes) return ship.size;
  const len = Math.hypot(dirX, dirY);
  if (len <= 1e-9) return axes[1];
  const ux = dirX / len;
  const uy = dirY / len;
  const cos = Math.cos(ship.heading);
  const sin = Math.sin(ship.heading);
  const lx = ux * cos + uy * sin;
  const ly = -ux * sin + uy * cos;
  return 1 / Math.hypot(lx / axes[0], ly / axes[1]);
}

/** Distance from ship center to active shield bubble (if up) or visual hull surface (if down). */
export function directionalSurfaceRadius(
  ship: ShipState,
  dirX: number,
  dirY: number,
): number {
  return ship.shieldCurrent > 0
    ? shieldEnvelopeRadius(ship)
    : directionalHullRadius(ship, dirX, dirY);
}

/** Contact pressure grows with shield charge without changing the damage hitbox. */
export function shieldRepulsorRadius(ship: ShipState): number {
  const charge = clamp(ship.shieldCurrent / Math.max(1, ship.shieldMax), 0, 1);
  return ship.size + (shieldEnvelopeRadius(ship) - ship.size) * charge;
}

export function capitalSeparationDistance(a: ShipState, b: ShipState): number {
  return isCapitalShip(a) && isCapitalShip(b)
    ? (a.size + b.size) * (a.team === b.team ? 1.8 : 2.5) + 30
    : 0;
}

export function isHeavyCapitalShip(ship: Pick<ShipState, "hullClass">): boolean {
  return isCapitalShip(ship) && ship.hullClass !== "cruiser";
}

export function isEscortShip(ship: Pick<ShipState, "hullClass">): boolean {
  return (
    ship.hullClass === "corvette" ||
    ship.hullClass === "missile_frigate" ||
    ship.hullClass === "tender"
  );
}

/** Physical escort buffer is independent of shield charge and applies to either pair order. */
export function escortCapitalStandoff(a: ShipState, b: ShipState): number {
  return (isEscortShip(a) && isCapitalShip(b)) || (isEscortShip(b) && isCapitalShip(a))
    ? Math.max(220, a.size + b.size + 90)
    : 0;
}
