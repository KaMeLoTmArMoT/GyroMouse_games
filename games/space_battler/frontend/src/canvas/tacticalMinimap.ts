// Tactical minimap coordinate mapping and 60fps canvas renderer.

import { activeArenaRadius, ARENA_RADIUS } from "../engine/flightControl";
import { isCapitalShip } from "../engine/shieldGeometry";
import { INTEL_GHOST, INTEL_UNSEEN, shipIntelStatus } from "../engine/teamIntel";
import type { HullClass, IntelView, ShipState } from "../types/combat";
import type { TacticalPresentationState } from "./simulationPresenter";
import { screenToWorldPoint, type TacticalCamera } from "./tacticalCamera";
import type { Viewport } from "./viewport";

export const MINIMAP_SIZE = 176;
export const MINIMAP_WORLD_EXTENT_SCALE = 1.1;

export function worldToMinimapPoint(
  worldX: number,
  worldY: number,
  minimapSize = MINIMAP_SIZE,
  arenaRadius = ARENA_RADIUS,
): [number, number] {
  const halfExtent = arenaRadius * MINIMAP_WORLD_EXTENT_SCALE;
  const scale = minimapSize / (2 * halfExtent);
  return [(worldX + halfExtent) * scale, (worldY + halfExtent) * scale];
}

export function minimapToWorldPoint(
  minimapX: number,
  minimapY: number,
  minimapSize = MINIMAP_SIZE,
  arenaRadius = ARENA_RADIUS,
): [number, number] {
  const halfExtent = arenaRadius * MINIMAP_WORLD_EXTENT_SCALE;
  const scale = (2 * halfExtent) / minimapSize;
  return [minimapX * scale - halfExtent, minimapY * scale - halfExtent];
}

export function computeCameraWorldBounds(
  camera: TacticalCamera,
  canvasWidth: number,
  canvasHeight: number,
): Viewport {
  const [minX, minY] = screenToWorldPoint(0, 0, canvasWidth, canvasHeight, camera);
  const [maxX, maxY] = screenToWorldPoint(
    canvasWidth,
    canvasHeight,
    canvasWidth,
    canvasHeight,
    camera,
  );
  return { minX, minY, maxX, maxY };
}

export function panCameraToWorldPoint(
  camera: TacticalCamera,
  worldX: number,
  worldY: number,
): void {
  camera.x = -worldX * camera.zoom;
  camera.y = -worldY * camera.zoom;
}

export function minimapShipRadius(hullClass: HullClass): number {
  if (hullClass === "strike_craft") return 0.8;
  if (isCapitalShip({ hullClass })) return 2.2;
  return 1.4;
}

export function minimapShipColor(ship: Pick<ShipState, "team" | "isDebris">): string {
  if (ship.isDebris) return "#64748b";
  return ship.team === 0 ? "#38bdf8" : "#f87171";
}

export function renderTacticalMinimap(
  canvas: HTMLCanvasElement,
  sim: Pick<TacticalPresentationState, "ships" | "mapObstacles" | "timeElapsed">,
  camera: TacticalCamera,
  mainCanvasWidth: number,
  mainCanvasHeight: number,
  selectedShipId: string | null | undefined,
  intelView: IntelView = "god",
  fogOfWarEnabled = false,
  arenaRadius = ARENA_RADIUS,
): void {
  const size = MINIMAP_SIZE;
  const pixelRatio = (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1;
  const backingSize = Math.round(size * pixelRatio);
  if (canvas.width !== backingSize || canvas.height !== backingSize) {
    canvas.width = backingSize;
    canvas.height = backingSize;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(backingSize / size, 0, 0, backingSize / size, 0, 0);
  ctx.clearRect(0, 0, size, size);

  const halfExtent = arenaRadius * MINIMAP_WORLD_EXTENT_SCALE;
  const pxPerWorld = size / (2 * halfExtent);
  const center = size / 2;

  // Outer arena boundary circle
  ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(center, center, arenaRadius * pxPerWorld, 0, Math.PI * 2);
  ctx.stroke();

  // Active shrinking safe radius ring
  const safeRadius = activeArenaRadius(sim.timeElapsed);
  if (safeRadius < arenaRadius) {
    ctx.strokeStyle =
      safeRadius < arenaRadius * 0.6 ? "rgba(239, 68, 68, 0.75)" : "rgba(245, 158, 11, 0.75)";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(center, center, safeRadius * pxPerWorld, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Map obstacles
  for (let i = 0; i < sim.mapObstacles.length; i++) {
    const obstacle = sim.mapObstacles[i];
    const [ox, oy] = worldToMinimapPoint(obstacle.pos[0], obstacle.pos[1], size, arenaRadius);
    const radius = Math.max(2, obstacle.radius * pxPerWorld);
    ctx.fillStyle = "rgba(148, 163, 184, 0.24)";
    ctx.strokeStyle = "rgba(148, 163, 184, 0.42)";
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    if (obstacle.kind === "station") {
      const sides = 6;
      for (let s = 0; s < sides; s++) {
        const angle = obstacle.rotation + (s * Math.PI * 2) / sides;
        const px = ox + Math.cos(angle) * radius;
        const py = oy + Math.sin(angle) * radius;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else {
      ctx.arc(ox, oy, radius, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();
  }

  // Ships filtered by TeamIntel fog-of-war
  for (let i = 0; i < sim.ships.length; i++) {
    const ship = sim.ships[i];
    if (ship.isDocked || (!ship.isAlive && !ship.isDebris)) continue;
    const status = shipIntelStatus(ship, intelView, fogOfWarEnabled);
    if (status === INTEL_UNSEEN) continue;

    const isGhost = status === INTEL_GHOST;
    const pos = isGhost && ship.ghostPos ? ship.ghostPos : ship.pos;
    const [sx, sy] = worldToMinimapPoint(pos[0], pos[1], size, arenaRadius);
    const dotRadius = minimapShipRadius(ship.hullClass);

    ctx.globalAlpha = isGhost ? 0.45 : 1;
    ctx.fillStyle = minimapShipColor(ship);
    ctx.beginPath();
    ctx.arc(sx, sy, dotRadius, 0, Math.PI * 2);
    ctx.fill();

    if (!isGhost && ship.id === selectedShipId) {
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = "#f8fafc";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(sx, sy, dotRadius + 2.2, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // Camera viewport rectangle
  if (mainCanvasWidth > 0 && mainCanvasHeight > 0) {
    const bounds = computeCameraWorldBounds(camera, mainCanvasWidth, mainCanvasHeight);
    const [vx0, vy0] = worldToMinimapPoint(bounds.minX, bounds.minY, size, arenaRadius);
    const [vx1, vy1] = worldToMinimapPoint(bounds.maxX, bounds.maxY, size, arenaRadius);
    ctx.strokeStyle = "rgba(103, 232, 249, 0.8)";
    ctx.lineWidth = 1;
    ctx.strokeRect(vx0, vy0, vx1 - vx0, vy1 - vy0);
  }

  ctx.restore();
}
