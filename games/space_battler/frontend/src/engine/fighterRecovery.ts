import type { ProjectileState, ShipState, Vector2 } from "../types/combat";
import { clamp, vecAdd, vecDistance, vecDot, vecNormalize, vecScale, vecSub } from "./math2d";
import { type NavigationContext, navigationContext } from "./navigationContext";
import { isCapitalShip, shieldEnvelopeRadius } from "./shieldGeometry";

function craftSeed(id: string): number {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

/** Blend into an orbit tangent before entering a friendly capital's repulsor. */
export function friendlyShieldRecoveryDirection(
  craft: ShipState,
  destination: Vector2,
  ships: ShipState[],
  direct: Vector2,
  navContext?: NavigationContext,
): Vector2 {
  const ctx = navContext ?? navigationContext(ships);
  let list: readonly ShipState[];
  if (ctx) {
    const teamCapitals = ctx.capitalsByTeam.get(craft.team);
    if (!teamCapitals || teamCapitals.length === 0) return direct;
    list = teamCapitals;
  } else {
    list = ships;
  }
  const craftX = craft.pos[0];
  const craftY = craft.pos[1];
  const destX = destination[0];
  const destY = destination[1];
  const directX = direct[0];
  const directY = direct[1];
  const craftEnvelope = shieldEnvelopeRadius(craft);
  const destDx = destX - craftX;
  const destDy = destY - craftY;
  const destDist = Math.sqrt(destDx * destDx + destDy * destDy);
  const tangentX = -directY;
  const tangentY = directX;
  let routeX = directX;
  let routeY = directY;
  let routeChanged = false;
  let bestDetour = Infinity;
  for (let i = 0; i < list.length; i++) {
    const capital = list[i];
    if (
      !capital.isAlive ||
      capital.isDocked ||
      capital.isDebris ||
      (!ctx && (capital.team !== craft.team || !isCapitalShip(capital)))
    )
      continue;
    const capX = capital.pos[0];
    const capY = capital.pos[1];
    const radius = shieldEnvelopeRadius(capital) + craftEnvelope + 60;
    // The assigned deck corridor is intentionally allowed through its own umbrella.
    if (capital.id === craft.flagshipId) {
      const ddx = destX - capX;
      const ddy = destY - capY;
      if (ddx * ddx + ddy * ddy < radius * radius) continue;
    }
    const ox = capX - craftX;
    const oy = capY - craftY;
    const along = ox * directX + oy * directY;
    if (along <= 0 || along >= destDist || along > 900) continue;
    const crossX = ox - directX * along;
    const crossY = oy - directY * along;
    const lateral = Math.sqrt(crossX * crossX + crossY * crossY);
    if (lateral > radius + 150) continue;
    const distance = Math.sqrt(ox * ox + oy * oy);
    const side = crossX * tangentX + crossY * tangentY >= 0 ? -1 : 1;
    const wpX = capX + tangentX * (side * radius);
    const wpY = capY + tangentY * (side * radius);
    const dw1x = craftX - wpX;
    const dw1y = craftY - wpY;
    const dw2x = wpX - destX;
    const dw2y = wpY - destY;
    const detour = Math.sqrt(dw1x * dw1x + dw1y * dw1y) + Math.sqrt(dw2x * dw2x + dw2y * dw2y);
    if (detour >= bestDetour) continue;
    bestDetour = detour;
    const outX = distance < 1e-6 ? 0 : -ox / distance;
    const outY = distance < 1e-6 ? 0 : -oy / distance;
    const orbitX = outY * side;
    const orbitY = -outX * side;
    const outScale = clamp((radius - distance) / 80, 0, 1);
    const perimRawX = orbitX + outX * outScale;
    const perimRawY = orbitY + outY * outScale;
    const perimLen = Math.sqrt(perimRawX * perimRawX + perimRawY * perimRawY);
    const perimX = perimLen < 1e-6 ? 0 : perimRawX / perimLen;
    const perimY = perimLen < 1e-6 ? 0 : perimRawY / perimLen;
    const blend = clamp((radius + 180 - distance) / 180, 0, 1);
    const toWpX = wpX - craftX;
    const toWpY = wpY - craftY;
    const toWpLen = Math.sqrt(toWpX * toWpX + toWpY * toWpY);
    const toWpNormX = toWpLen < 1e-6 ? 0 : toWpX / toWpLen;
    const toWpNormY = toWpLen < 1e-6 ? 0 : toWpY / toWpLen;
    const rawRouteX = toWpNormX * (1 - blend) + perimX * blend;
    const rawRouteY = toWpNormY * (1 - blend) + perimY * blend;
    const rawRouteLen = Math.sqrt(rawRouteX * rawRouteX + rawRouteY * rawRouteY);
    routeX = rawRouteLen < 1e-6 ? 0 : rawRouteX / rawRouteLen;
    routeY = rawRouteLen < 1e-6 ? 0 : rawRouteY / rawRouteLen;
    routeChanged = true;
  }
  return routeChanged ? [routeX, routeY] : direct;
}

export function recoveryApproachVelocity(
  craft: ShipState,
  carrier: ShipState,
  destination: Vector2,
  direction: Vector2,
  dt: number,
): Vector2 {
  const speed = Math.min(craft.maxSpeed, vecDistance(craft.pos, destination) * 1.5);
  const desired = vecAdd(carrier.velocity, vecScale(direction, speed));
  const change = vecSub(desired, craft.velocity);
  const length = vecDistance([0, 0], change);
  return vecAdd(
    craft.velocity,
    vecScale(change, length > 0 ? Math.min(1, (240 * dt) / length) : 0),
  );
}

// Shared by deck recovery and mission egress; fade jinks out on final docking approach.
export function fighterRecoveryDirection(
  craft: ShipState,
  destination: Vector2,
  ships: ShipState[],
  time: number,
  projectiles: readonly ProjectileState[] = [],
  navContext?: NavigationContext,
): Vector2 {
  const delta = vecSub(destination, craft.pos);
  const distance = vecDistance([0, 0], delta);
  const direct = vecNormalize(delta);
  if (distance < 60) return direct;
  const context = navContext ?? navigationContext(ships);
  const route = friendlyShieldRecoveryDirection(craft, destination, ships, direct, context);
  let nearest = 300;
  let fireLine: { pos: Vector2; direction: Vector2 } | null = null;
  const grid = context?.separationGrid.ships === ships ? context.separationGrid : undefined;
  grid?.query(craft, 300);
  for (
    let index = grid ? grid.nextIndex(0) : 0;
    index < ships.length;
    index = grid ? grid.nextIndex(index + 1) : index + 1
  ) {
    const peer = ships[index];
    if (!peer.isAlive || peer.isDocked || peer.isDebris || peer.team === craft.team) continue;
    const range = vecDistance(craft.pos, peer.pos);
    const direction: Vector2 = [Math.cos(peer.heading), Math.sin(peer.heading)];
    if (range >= nearest || vecDot(direction, vecSub(craft.pos, peer.pos)) <= 0) continue;
    nearest = range;
    fireLine = { pos: peer.pos, direction };
  }
  for (const projectile of projectiles) {
    if (projectile.ownerTeam === craft.team || projectile.lifetime <= 0) continue;
    const range = vecDistance(craft.pos, projectile.pos);
    const direction = vecNormalize(projectile.velocity);
    if (range >= nearest || vecDot(direction, vecSub(craft.pos, projectile.pos)) <= 0) continue;
    nearest = range;
    fireLine = { pos: projectile.pos, direction };
  }
  if (!fireLine) return route;
  const seed = craftSeed(craft.id);
  const normal: Vector2 = [-fireLine.direction[1], fireLine.direction[0]];
  const offset = vecDot(vecSub(craft.pos, fireLine.pos), normal);
  const side = Math.abs(offset) > 1 ? Math.sign(offset) : seed % 2 ? 1 : -1;
  const phase = (seed / 4294967296) * Math.PI * 2;
  const frequency = 2.5 + ((seed >>> 8) % 1000) / 500;
  const amplitude =
    (0.5 + 0.2 * Math.sin(time * frequency + phase)) *
    Math.min(1, distance / 180) *
    (0.5 + 0.5 * (1 - nearest / 300));
  return friendlyShieldRecoveryDirection(
    craft,
    destination,
    ships,
    vecNormalize(vecAdd(direct, vecScale(normal, side * amplitude))),
    context,
  );
}
