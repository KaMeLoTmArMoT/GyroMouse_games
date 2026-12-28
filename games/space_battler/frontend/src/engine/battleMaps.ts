import {
  circleAsteroidPenetrationLocal,
  getAsteroidVariant,
  segmentAsteroidHitFractionLocal,
  selectAsteroidVariantIndex,
} from "../canvas/asteroidModels";
import type { ShipState, Vector2 } from "../types/combat";
import { limitVelocity } from "./flightBehaviors";

const _localNormal: [number, number] = [1, 0];

export const BATTLE_MAPS = [
  { id: "empty_void", label: "Empty Void", description: "Open Space" },
  { id: "megaboulder", label: "Megaboulder", description: "Giant Central Asteroid" },
  { id: "twin_pillars", label: "Twin Pillars", description: "Dual Monoliths & Chokepoint" },
  { id: "drifting_field", label: "Drifting Field", description: "Dynamic Asteroid Orbit" },
  { id: "orbital_station", label: "Orbital Station", description: "Rotating Central Station" },
] as const;

export type BattleMapId = (typeof BATTLE_MAPS)[number]["id"];

export interface MapObstacle {
  id: string;
  kind: "asteroid" | "station";
  pos: Vector2;
  previousPos: Vector2;
  velocity: Vector2;
  radius: number;
  variantIndex?: number;
  rotation: number;
  orbitRadius: number;
  orbitPhase: number;
  orbitSpeed: number;
  rotationSpeed: number;
}

export function createMapObstacles(map: BattleMapId): MapObstacle[] {
  const obstacles: MapObstacle[] = [];
  const add = (
    kind: MapObstacle["kind"],
    radius: number,
    orbitRadius: number,
    orbitPhase: number,
    orbitSpeed = 0,
    rotationSpeed = 0,
  ) => {
    const id = `${map}_${obstacles.length}`;
    obstacles.push({
      id,
      kind,
      radius,
      variantIndex: kind === "asteroid" ? selectAsteroidVariantIndex(id, radius) : undefined,
      pos: [orbitRadius * Math.cos(orbitPhase), orbitRadius * Math.sin(orbitPhase)],
      previousPos: [orbitRadius * Math.cos(orbitPhase), orbitRadius * Math.sin(orbitPhase)],
      velocity: [
        -orbitRadius * orbitSpeed * Math.sin(orbitPhase),
        orbitRadius * orbitSpeed * Math.cos(orbitPhase),
      ],
      rotation: orbitPhase,
      orbitRadius,
      orbitPhase,
      orbitSpeed,
      rotationSpeed,
    });
  };
  switch (map) {
    case "megaboulder":
      add("asteroid", 280, 0, 0);
      break;
    case "twin_pillars":
      add("asteroid", 175, 450, Math.PI);
      add("asteroid", 175, 450, 0);
      break;
    case "drifting_field":
      for (let i = 0; i < 8; i++) {
        const orbitRadius = 600 + (i % 2) * 400;
        add(
          "asteroid",
          80 + (i % 4) * 20,
          orbitRadius,
          (i * Math.PI) / 4,
          (15 + (i % 4) * 5) / orbitRadius,
        );
      }
      break;
    case "orbital_station":
      add("station", 220, 0, 0, 0, 0.05);
      break;
  }
  return obstacles;
}

export function updateMapObstacles(obstacles: MapObstacle[], time: number): void {
  for (const obstacle of obstacles) {
    obstacle.previousPos[0] = obstacle.pos[0];
    obstacle.previousPos[1] = obstacle.pos[1];
    const angle = obstacle.orbitPhase + time * obstacle.orbitSpeed;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    obstacle.pos[0] = obstacle.orbitRadius * cos;
    obstacle.pos[1] = obstacle.orbitRadius * sin;
    obstacle.velocity[0] = -obstacle.orbitRadius * obstacle.orbitSpeed * sin;
    obstacle.velocity[1] = obstacle.orbitRadius * obstacle.orbitSpeed * cos;
    obstacle.rotation = obstacle.orbitPhase + time * obstacle.rotationSpeed;
  }
}

/** Allocation-free swept contact fraction against a circular solid. */
export function circleContactFraction(
  x: number,
  y: number,
  dx: number,
  dy: number,
  radius: number,
): number {
  const c = x * x + y * y - radius * radius;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy;
  const b = x * dx + y * dy;
  if (a === 0 || b >= 0) return Infinity;
  const discriminant = b * b - a * c;
  if (discriminant < 0) return Infinity;
  const t = (-b - Math.sqrt(discriminant)) / a;
  return t >= 0 && t <= 1 ? t : Infinity;
}

export function mapObstacleHitFraction(
  obstacles: readonly MapObstacle[],
  from: Vector2,
  to: Vector2,
): number {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  let first = Infinity;
  for (const obstacle of obstacles) {
    const ox = from[0] - obstacle.pos[0];
    const oy = from[1] - obstacle.pos[1];
    const tBroad = circleContactFraction(ox, oy, dx, dy, obstacle.radius);
    if (!Number.isFinite(tBroad) || tBroad >= first) continue;
    if (obstacle.kind !== "asteroid") {
      first = tBroad;
      continue;
    }
    const variant = getAsteroidVariant(obstacle.variantIndex, obstacle.id, obstacle.radius);
    const invR = 1 / obstacle.radius;
    const cos = Math.cos(-obstacle.rotation);
    const sin = Math.sin(-obstacle.rotation);
    const lx1 = (ox * cos - oy * sin) * invR;
    const ly1 = (ox * sin + oy * cos) * invR;
    const tx = to[0] - obstacle.pos[0];
    const ty = to[1] - obstacle.pos[1];
    const lx2 = (tx * cos - ty * sin) * invR;
    const ly2 = (tx * sin + ty * cos) * invR;
    const tPoly = segmentAsteroidHitFractionLocal(variant.hull, lx1, ly1, lx2, ly2);
    if (tPoly < first) first = tPoly;
  }
  return first;
}

export function resolveMapContacts(
  ships: ShipState[],
  obstacles: MapObstacle[],
  previousPositions: ReadonlyMap<string, Vector2>,
  dt: number,
  onContact?: (ship: ShipState) => void,
): void {
  for (const ship of ships) {
    if (!ship.isAlive || ship.isDocked) continue;
    const start = previousPositions.get(ship.id) ?? ship.pos;
    for (const obstacle of obstacles) {
      const clearance = ship.size + obstacle.radius;
      const tBroad = circleContactFraction(
        start[0] - obstacle.previousPos[0],
        start[1] - obstacle.previousPos[1],
        ship.pos[0] - start[0] - (obstacle.pos[0] - obstacle.previousPos[0]),
        ship.pos[1] - start[1] - (obstacle.pos[1] - obstacle.previousPos[1]),
        clearance,
      );
      if (!Number.isFinite(tBroad)) continue;

      let t = tBroad;
      let nx = 1;
      let ny = 0;
      let targetDist = clearance + 0.01;

      if (obstacle.kind === "asteroid") {
        const variant = getAsteroidVariant(obstacle.variantIndex, obstacle.id, obstacle.radius);
        const invR = 1 / obstacle.radius;
        const pad = ship.size * invR;
        const relMove = Math.hypot(
          ship.pos[0] - start[0] - (obstacle.pos[0] - obstacle.previousPos[0]),
          ship.pos[1] - start[1] - (obstacle.pos[1] - obstacle.previousPos[1]),
        );
        const steps = Math.max(
          1,
          Math.min(8, Math.ceil((relMove * (1 - tBroad)) / Math.max(1, ship.size * 0.5))),
        );
        const prevRot = obstacle.rotation - obstacle.rotationSpeed * dt;
        let hitPen = -1;
        let hitT = Infinity;
        for (let s = 0; s <= steps; s++) {
          const sampleT = tBroad + ((1 - tBroad) * s) / steps;
          const sx = start[0] + (ship.pos[0] - start[0]) * sampleT;
          const sy = start[1] + (ship.pos[1] - start[1]) * sampleT;
          const obx =
            obstacle.previousPos[0] + (obstacle.pos[0] - obstacle.previousPos[0]) * sampleT;
          const oby =
            obstacle.previousPos[1] + (obstacle.pos[1] - obstacle.previousPos[1]) * sampleT;
          const rot = prevRot + (obstacle.rotation - prevRot) * sampleT;
          const cosNeg = Math.cos(-rot);
          const sinNeg = Math.sin(-rot);
          const dxLocal = sx - obx;
          const dyLocal = sy - oby;
          const lx = (dxLocal * cosNeg - dyLocal * sinNeg) * invR;
          const ly = (dxLocal * sinNeg + dyLocal * cosNeg) * invR;
          const pen = circleAsteroidPenetrationLocal(variant.hull, lx, ly, pad, _localNormal);
          if (pen >= 0) {
            hitPen = pen;
            hitT = sampleT;
            const cosPos = Math.cos(rot);
            const sinPos = Math.sin(rot);
            nx = _localNormal[0] * cosPos - _localNormal[1] * sinPos;
            ny = _localNormal[0] * sinPos + _localNormal[1] * cosPos;
            break;
          }
        }
        if (hitPen < 0) continue;
        t = hitT;
        const contactDist =
          (start[0] +
            (ship.pos[0] - start[0]) * t -
            (obstacle.previousPos[0] + (obstacle.pos[0] - obstacle.previousPos[0]) * t)) *
            nx +
          (start[1] +
            (ship.pos[1] - start[1]) * t -
            (obstacle.previousPos[1] + (obstacle.pos[1] - obstacle.previousPos[1]) * t)) *
            ny;
        targetDist = contactDist + hitPen * obstacle.radius + 0.01;
      } else {
        const dx =
          start[0] +
          (ship.pos[0] - start[0]) * t -
          (obstacle.previousPos[0] + (obstacle.pos[0] - obstacle.previousPos[0]) * t);
        const dy =
          start[1] +
          (ship.pos[1] - start[1]) * t -
          (obstacle.previousPos[1] + (obstacle.pos[1] - obstacle.previousPos[1]) * t);
        const distance = Math.hypot(dx, dy);
        nx = distance > 1e-6 ? dx / distance : 1;
        ny = distance > 1e-6 ? dy / distance : 0;
      }

      onContact?.(ship);
      const preSpeed = Math.hypot(ship.velocity[0], ship.velocity[1]);
      const vx = ship.velocity[0] - obstacle.velocity[0];
      const vy = ship.velocity[1] - obstacle.velocity[1];
      const normal = vx * nx + vy * ny;
      const outward = normal < 0 ? -normal * 0.2 : normal;
      ship.velocity[0] = obstacle.velocity[0] + (vx - normal * nx) * 0.98 + outward * nx;
      ship.velocity[1] = obstacle.velocity[1] + (vy - normal * ny) * 0.98 + outward * ny;
      if (ship.isAlive && !ship.isDebris) {
        const maxSpeed = Math.max(
          preSpeed,
          ship.maxSpeed * (ship.hullClass === "tender" ? 1.35 : 1),
        );
        const clamped = limitVelocity(ship.velocity, maxSpeed);
        ship.velocity[0] = clamped[0];
        ship.velocity[1] = clamped[1];
      }
      if (obstacle.kind === "asteroid") {
        const pushX =
          start[0] +
          (ship.pos[0] - start[0]) * t -
          (obstacle.previousPos[0] + (obstacle.pos[0] - obstacle.previousPos[0]) * t);
        const pushY =
          start[1] +
          (ship.pos[1] - start[1]) * t -
          (obstacle.previousPos[1] + (obstacle.pos[1] - obstacle.previousPos[1]) * t);
        const currentProj = pushX * nx + pushY * ny;
        const delta = Math.max(0, targetDist - currentProj);
        ship.pos[0] =
          obstacle.pos[0] +
          pushX +
          nx * delta +
          (ship.velocity[0] - obstacle.velocity[0]) * dt * (1 - t);
        ship.pos[1] =
          obstacle.pos[1] +
          pushY +
          ny * delta +
          (ship.velocity[1] - obstacle.velocity[1]) * dt * (1 - t);
      } else {
        ship.pos[0] =
          obstacle.pos[0] +
          nx * targetDist +
          (ship.velocity[0] - obstacle.velocity[0]) * dt * (1 - t);
        ship.pos[1] =
          obstacle.pos[1] +
          ny * targetDist +
          (ship.velocity[1] - obstacle.velocity[1]) * dt * (1 - t);
      }
    }
  }
}
