// Camera projection, viewport fitting, and screen-to-world hit-testing for TacticalCanvas.

import {
  INTEL_GHOST,
  INTEL_UNSEEN,
  isProjectileVisibleInIntel,
  shipIntelStatus,
} from "../engine/teamIntel";
import type { IntelView, ProjectileState, ShipState } from "../types/combat";
import { projectileAtPoint } from "./projectileSelection";

export type TacticalCamera = { x: number; y: number; zoom: number; pitchDeg: number };

export const MIN_CAMERA_ZOOM = 0.025;
export const MAX_CAMERA_ZOOM = 24.0;

export function clampCameraPitch(deg: number): number {
  return Math.max(25, Math.min(90, deg));
}

export function pitchVerticalScale(pitchDeg: number): number {
  return Math.sin((clampCameraPitch(pitchDeg) * Math.PI) / 180);
}

/** Screen coordinates are canvas pixels; camera offsets are unprojected pixels. */
export function screenToWorldPoint(
  x: number,
  y: number,
  width: number,
  height: number,
  camera: TacticalCamera,
): [number, number] {
  const verticalScale = pitchVerticalScale(camera.pitchDeg);
  return [
    (x - width / 2 - camera.x) / camera.zoom,
    ((y - height / 2) / verticalScale - camera.y) / camera.zoom,
  ];
}

export function fitCameraToFleet(
  camera: TacticalCamera,
  ships: readonly ShipState[],
  canvasWidth: number,
  canvasHeight: number,
): boolean {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let count = 0;
  for (let i = 0; i < ships.length; i++) {
    const ship = ships[i];
    if (!ship.isAlive || ship.isDocked) continue;
    const pad = ship.size * 2;
    if (ship.pos[0] - pad < minX) minX = ship.pos[0] - pad;
    if (ship.pos[0] + pad > maxX) maxX = ship.pos[0] + pad;
    if (ship.pos[1] - pad < minY) minY = ship.pos[1] - pad;
    if (ship.pos[1] + pad > maxY) maxY = ship.pos[1] + pad;
    count++;
  }
  if (count === 0) return false;
  camera.zoom = Math.max(
    MIN_CAMERA_ZOOM,
    Math.min(0.85, canvasWidth / (maxX - minX), canvasHeight / (maxY - minY)),
  );
  camera.x = -((minX + maxX) / 2) * camera.zoom;
  camera.y = -((minY + maxY) / 2) * camera.zoom;
  return true;
}

export function pickShipAtClientPoint(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  camera: TacticalCamera,
  ships: readonly ShipState[],
  intelView: IntelView = "god",
  fogOfWarEnabled = false,
): string | null {
  const rect = canvas.getBoundingClientRect();
  const clickX = ((clientX - rect.left) * canvas.clientWidth) / rect.width;
  const clickY = ((clientY - rect.top) * canvas.clientHeight) / rect.height;
  const [worldX, worldY] = screenToWorldPoint(
    clickX,
    clickY,
    canvas.clientWidth,
    canvas.clientHeight,
    camera,
  );

  let clickedShip: string | null = null;
  let minD = 50;
  for (let i = 0; i < ships.length; i++) {
    const ship = ships[i];
    if (!ship.isAlive || ship.isDocked) continue;
    const status = shipIntelStatus(ship, intelView, fogOfWarEnabled);
    if (status === INTEL_UNSEEN) continue;
    const pos = status === INTEL_GHOST && ship.ghostPos ? ship.ghostPos : ship.pos;
    const d = Math.hypot(pos[0] - worldX, pos[1] - worldY);
    if (d < Math.max(ship.size * 1.5, minD)) {
      minD = d;
      clickedShip = ship.id;
    }
  }
  return clickedShip;
}

export function pickProjectileAtClientPoint(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  camera: TacticalCamera,
  projectiles: ProjectileState[],
  shipClicked: boolean,
  ships: readonly ShipState[] = [],
  intelView: IntelView = "god",
  fogOfWarEnabled = false,
): string | null {
  const rect = canvas.getBoundingClientRect();
  const x = ((clientX - rect.left) * canvas.clientWidth) / rect.width;
  const y = ((clientY - rect.top) * canvas.clientHeight) / rect.height;
  const [worldX, worldY] = screenToWorldPoint(
    x,
    y,
    canvas.clientWidth,
    canvas.clientHeight,
    camera,
  );
  const visibleProjectiles =
    fogOfWarEnabled && intelView !== "god"
      ? projectiles.filter((p) => isProjectileVisibleInIntel(p, ships, intelView, fogOfWarEnabled))
      : projectiles;
  return projectileAtPoint(
    visibleProjectiles,
    worldX,
    worldY,
    (camera.zoom * rect.width) / canvas.clientWidth,
    (camera.zoom * pitchVerticalScale(camera.pitchDeg) * rect.height) / canvas.clientHeight,
    shipClicked,
  );
}
