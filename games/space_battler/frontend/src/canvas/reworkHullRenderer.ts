// Dedicated procedural hull silhouettes for Phase 1 rework ships.
// All coordinates are local to the ship frame oriented along +X (bow right, stern left).

import type { HullModelId, ShipState } from "../types/combat";
import { drawAlienMonolithGiant } from "./alienGiantHull";
import { drawHumanOberegGiant } from "./humanGiantHull";

export function drawReworkHull(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  hullModel: HullModelId,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  ctx.save();
  switch (hullModel) {
    case "human_obereg_giant":
      drawHumanOberegGiant(ctx, ship.size, primaryColor, darkColor, accentColor);
      break;
    case "alien_monolith_giant":
      drawAlienMonolithGiant(ctx, ship.size, primaryColor, darkColor, accentColor);
      break;
    case "mosquito":
      drawMosquito(ctx, ship, primaryColor, darkColor, accentColor);
      break;
    case "torpedo_bomber":
      drawTorpedoBomber(ctx, ship, primaryColor, darkColor, accentColor);
      break;
  }
  ctx.restore();
}

function drawMosquito(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  const s = ship.size;

  // Sharp needle thruster plume
  const plume = ctx.createLinearGradient(-s * 0.72, 0, -s * 1.65, 0);
  plume.addColorStop(0, "#ffffff");
  plume.addColorStop(0.35, primaryColor);
  plume.addColorStop(1, "rgba(56, 189, 248, 0)");
  ctx.fillStyle = plume;
  ctx.beginPath();
  ctx.moveTo(-s * 0.68, -s * 0.12);
  ctx.lineTo(-s * 1.65, 0);
  ctx.lineTo(-s * 0.68, s * 0.12);
  ctx.closePath();
  ctx.fill();

  // Swept-back micro-wings so the nose unambiguously reads along +X
  ctx.fillStyle = darkColor;
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(0.8, s * 0.09);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * 0.32, side * s * 0.18);
    ctx.lineTo(-s * 0.42, side * s * 0.78);
    ctx.lineTo(-s * 0.64, side * s * 0.68);
    ctx.lineTo(-s * 0.32, side * s * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Sleek narrow dart/needle fuselage
  ctx.fillStyle = darkColor;
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(0.9, s * 0.1);
  ctx.beginPath();
  ctx.moveTo(s * 1.28, 0);
  ctx.lineTo(s * 0.1, -s * 0.26);
  ctx.lineTo(-s * 0.82, -s * 0.18);
  ctx.lineTo(-s * 0.68, 0);
  ctx.lineTo(-s * 0.82, s * 0.18);
  ctx.lineTo(s * 0.1, s * 0.26);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Centerline spine highlight
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = Math.max(0.6, s * 0.05);
  ctx.beginPath();
  ctx.moveTo(-s * 0.58, 0);
  ctx.lineTo(s * 1.05, 0);
  ctx.stroke();

  // Tiny bright cockpit glint
  ctx.fillStyle = "#e0f2fe";
  ctx.beginPath();
  ctx.ellipse(s * 0.36, 0, s * 0.22, s * 0.085, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawTorpedoBomber(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  const s = ship.size;

  // Heavy twin rear engine glow
  for (const side of [-1, 1]) {
    const ey = side * s * 0.28;
    const plume = ctx.createLinearGradient(-s * 0.72, ey, -s * 1.48, ey);
    plume.addColorStop(0, "#fef08a");
    plume.addColorStop(0.4, "#f97316");
    plume.addColorStop(1, "rgba(249, 115, 22, 0)");
    ctx.fillStyle = plume;
    ctx.beginPath();
    ctx.moveTo(-s * 0.7, ey - s * 0.12);
    ctx.lineTo(-s * 1.48, ey);
    ctx.lineTo(-s * 0.7, ey + s * 0.12);
    ctx.closePath();
    ctx.fill();
  }

  // Wider chunky delta/wedge body
  ctx.fillStyle = darkColor;
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(1, s * 0.075);
  ctx.beginPath();
  ctx.moveTo(s * 0.96, 0);
  ctx.lineTo(s * 0.42, -s * 0.42);
  ctx.lineTo(-s * 0.18, -s * 0.84);
  ctx.lineTo(-s * 0.78, -s * 0.72);
  ctx.lineTo(-s * 0.72, 0);
  ctx.lineTo(-s * 0.78, s * 0.72);
  ctx.lineTo(-s * 0.18, s * 0.84);
  ctx.lineTo(s * 0.42, s * 0.42);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Twin side torpedo pods tipped with orange/red warhead nosecaps
  for (const side of [-1, 1]) {
    const py = side * s * 0.54;
    ctx.fillStyle = "#1e293b";
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = Math.max(0.8, s * 0.055);
    ctx.beginPath();
    ctx.roundRect(-s * 0.56, py - s * 0.15, s * 1.06, s * 0.3, s * 0.06);
    ctx.fill();
    ctx.stroke();

    // Warhead nosecap
    ctx.fillStyle = side === -1 ? "#f97316" : "#ef4444";
    ctx.beginPath();
    ctx.moveTo(s * 0.48, py - s * 0.13);
    ctx.lineTo(s * 0.8, py);
    ctx.lineTo(s * 0.48, py + s * 0.13);
    ctx.closePath();
    ctx.fill();

    // Hot warhead tip band
    ctx.strokeStyle = "#fde047";
    ctx.lineWidth = Math.max(0.6, s * 0.035);
    ctx.beginPath();
    ctx.moveTo(s * 0.5, py - s * 0.12);
    ctx.lineTo(s * 0.5, py + s * 0.12);
    ctx.stroke();
  }

  // Central armored spine & cockpit
  ctx.fillStyle = accentColor;
  ctx.beginPath();
  ctx.moveTo(s * 0.72, 0);
  ctx.lineTo(s * 0.16, -s * 0.18);
  ctx.lineTo(-s * 0.56, -s * 0.18);
  ctx.lineTo(-s * 0.56, s * 0.18);
  ctx.lineTo(s * 0.16, s * 0.18);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#bae6fd";
  ctx.beginPath();
  ctx.ellipse(s * 0.28, 0, s * 0.18, s * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();
}
