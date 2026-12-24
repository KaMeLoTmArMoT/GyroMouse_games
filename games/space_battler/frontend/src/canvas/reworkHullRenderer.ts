// Dedicated procedural hull silhouettes for Phase 1 rework ships.
// All coordinates are local to the ship frame oriented along +X (bow right, stern left).

import type { HullModelId, ShipState } from "../types/combat";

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
      drawOberegGiant(ctx, ship, primaryColor, darkColor, accentColor);
      break;
    case "alien_monolith_giant":
      drawAlienMonolithGiant(ctx, ship, primaryColor, darkColor, accentColor);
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

function drawOberegGiant(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  const s = ship.size;
  const rx = s * 0.82;
  const ry = s * 0.42;

  // Rear quad thruster glows
  for (const yFrac of [-0.22, -0.09, 0.09, 0.22]) {
    const ty = s * yFrac;
    const tx = -s * 0.78;
    const plume = ctx.createLinearGradient(tx, ty, tx - s * 0.24, ty);
    plume.addColorStop(0, "#e0f2fe");
    plume.addColorStop(0.4, primaryColor);
    plume.addColorStop(1, "rgba(56, 189, 248, 0)");
    ctx.fillStyle = plume;
    ctx.beginPath();
    ctx.moveTo(tx, ty - s * 0.032);
    ctx.lineTo(tx - s * 0.24, ty);
    ctx.lineTo(tx, ty + s * 0.032);
    ctx.closePath();
    ctx.fill();
  }

  // Outer armored ellipsoid-ring hull
  const bodyGrad = ctx.createLinearGradient(0, -ry, 0, ry);
  bodyGrad.addColorStop(0, "#334155");
  bodyGrad.addColorStop(0.28, darkColor);
  bodyGrad.addColorStop(0.5, "#1e293b");
  bodyGrad.addColorStop(0.72, darkColor);
  bodyGrad.addColorStop(1, "#020617");

  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(1.8, s * 0.012);
  ctx.stroke();

  // Inner armored ring collar (gives the "Obereg" shield-ring silhouette)
  ctx.beginPath();
  ctx.ellipse(0, 0, rx * 0.86, ry * 0.76, 0, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(186, 230, 253, 0.35)";
  ctx.lineWidth = Math.max(1, s * 0.008);
  ctx.stroke();

  // Recessed port & starboard broadside battery strips
  for (const side of [-1, 1]) {
    const stripY = side * s * 0.3;
    ctx.fillStyle = "#020617";
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = Math.max(0.8, s * 0.005);
    ctx.beginPath();
    ctx.rect(-s * 0.56, stripY - s * 0.042, s * 1.12, s * 0.084);
    ctx.fill();
    ctx.stroke();

    // Individual battery recess dividers
    ctx.strokeStyle = "rgba(125, 211, 252, 0.45)";
    ctx.lineWidth = Math.max(0.6, s * 0.003);
    for (let i = 0; i < 8; i++) {
      const gx = -s * 0.49 + (i / 7) * s * 0.98;
      ctx.beginPath();
      ctx.moveTo(gx, stripY - s * 0.036);
      ctx.lineTo(gx, stripY + s * 0.036);
      ctx.stroke();
    }
  }

  // Armored dorsal rib plates across the mid-hull
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, 0, rx * 0.84, ry * 0.72, 0, 0, Math.PI * 2);
  ctx.clip();

  for (const xFrac of [-0.52, -0.34, -0.16, 0.02, 0.2, 0.38]) {
    const x = s * xFrac;
    ctx.fillStyle = "#1e293b";
    ctx.strokeStyle = "rgba(56, 189, 248, 0.42)";
    ctx.lineWidth = Math.max(0.8, s * 0.004);
    ctx.fillRect(x, -ry * 0.72, s * 0.09, ry * 1.44);
    ctx.strokeRect(x, -ry * 0.72, s * 0.09, ry * 1.44);
  }
  ctx.restore();

  // Armored dorsal spine
  const spineGrad = ctx.createLinearGradient(0, -s * 0.11, 0, s * 0.11);
  spineGrad.addColorStop(0, "#475569");
  spineGrad.addColorStop(0.5, "#94a3b8");
  spineGrad.addColorStop(1, "#0f172a");
  ctx.fillStyle = spineGrad;
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(1, s * 0.006);
  ctx.beginPath();
  ctx.moveTo(-s * 0.66, -s * 0.08);
  ctx.lineTo(s * 0.54, -s * 0.11);
  ctx.lineTo(s * 0.72, 0);
  ctx.lineTo(s * 0.54, s * 0.11);
  ctx.lineTo(-s * 0.66, s * 0.08);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Dorsal spine centerline seam
  ctx.strokeStyle = "#e0f2fe";
  ctx.lineWidth = Math.max(0.8, s * 0.004);
  ctx.beginPath();
  ctx.moveTo(-s * 0.58, 0);
  ctx.lineTo(s * 0.62, 0);
  ctx.stroke();

  // Bow shield emitter dome
  const domeX = s * 0.64;
  const domeGrad = ctx.createRadialGradient(domeX, 0, s * 0.01, domeX, 0, s * 0.15);
  domeGrad.addColorStop(0, "#e0f2fe");
  domeGrad.addColorStop(0.45, "#38bdf8");
  domeGrad.addColorStop(1, "rgba(2, 132, 199, 0)");
  ctx.fillStyle = domeGrad;
  ctx.beginPath();
  ctx.arc(domeX, 0, s * 0.15, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#0ea5e9";
  ctx.strokeStyle = "#bae6fd";
  ctx.lineWidth = Math.max(0.9, s * 0.005);
  ctx.beginPath();
  ctx.ellipse(domeX, 0, s * 0.085, s * 0.065, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Stern thruster nacelles
  for (const yFrac of [-0.22, -0.09, 0.09, 0.22]) {
    ctx.fillStyle = "#0f172a";
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = Math.max(0.8, s * 0.004);
    ctx.beginPath();
    ctx.rect(-s * 0.81, s * yFrac - s * 0.032, s * 0.09, s * 0.064);
    ctx.fill();
    ctx.stroke();
  }
}

function drawAlienMonolithGiant(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  const s = ship.size;
  const cyanGlow = "#22d3ee";
  const cyanBright = "#a5f3fc";
  const obsidian = "#090d16";
  const slate = "#182233";

  // Swept aft stabilizer pylons
  for (const side of [-1, 1]) {
    ctx.fillStyle = obsidian;
    ctx.strokeStyle = cyanGlow;
    ctx.lineWidth = Math.max(1.2, s * 0.006);
    ctx.beginPath();
    ctx.moveTo(-s * 0.28, side * s * 0.22);
    ctx.lineTo(-s * 0.72, side * s * 0.44);
    ctx.lineTo(-s * 0.88, side * s * 0.34);
    ctx.lineTo(-s * 0.62, side * s * 0.14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Pylon glowing vent strip
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = Math.max(0.9, s * 0.005);
    ctx.beginPath();
    ctx.moveTo(-s * 0.4, side * s * 0.24);
    ctx.lineTo(-s * 0.76, side * s * 0.37);
    ctx.stroke();
  }

  // Main elongated monolith/pyramid hull (~0.88 * size half-length, heavy beveled nose wedge)
  const hullGrad = ctx.createLinearGradient(-s * 0.88, -s * 0.34, s * 0.88, s * 0.34);
  hullGrad.addColorStop(0, slate);
  hullGrad.addColorStop(0.35, obsidian);
  hullGrad.addColorStop(0.65, darkColor);
  hullGrad.addColorStop(1, "#0b1220");

  ctx.beginPath();
  ctx.moveTo(s * 0.88, 0);
  ctx.lineTo(s * 0.56, -s * 0.18);
  ctx.lineTo(s * 0.16, -s * 0.31);
  ctx.lineTo(-s * 0.58, -s * 0.28);
  ctx.lineTo(-s * 0.84, -s * 0.14);
  ctx.lineTo(-s * 0.76, 0);
  ctx.lineTo(-s * 0.84, s * 0.14);
  ctx.lineTo(-s * 0.58, s * 0.28);
  ctx.lineTo(s * 0.16, s * 0.31);
  ctx.lineTo(s * 0.56, s * 0.18);
  ctx.closePath();
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = cyanGlow;
  ctx.lineWidth = Math.max(1.8, s * 0.011);
  ctx.stroke();

  // Heavy beveled nose armor plates (emphasizing noseThreshold = 0.55)
  for (const side of [-1, 1]) {
    ctx.fillStyle = slate;
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = Math.max(1, s * 0.005);
    ctx.beginPath();
    ctx.moveTo(s * 0.84, side * s * 0.03);
    ctx.lineTo(s * 0.54, side * s * 0.15);
    ctx.lineTo(s * 0.14, side * s * 0.24);
    ctx.lineTo(s * 0.24, side * s * 0.09);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Diagonal glowing energy seam vents
    ctx.strokeStyle = cyanBright;
    ctx.lineWidth = Math.max(0.8, s * 0.004);
    for (const xFrac of [-0.46, -0.24, -0.02, 0.2]) {
      ctx.beginPath();
      ctx.moveTo(s * xFrac, side * s * 0.12);
      ctx.lineTo(s * (xFrac - 0.1), side * s * 0.25);
      ctx.stroke();
    }
  }

  // Recessed central spinal laser channel + wider bow emitter bay for 8 spinal mounts
  ctx.fillStyle = "#020617";
  ctx.strokeStyle = cyanGlow;
  ctx.lineWidth = Math.max(1, s * 0.005);
  ctx.beginPath();
  ctx.rect(-s * 0.42, -s * 0.055, s * 1.12, s * 0.11);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#020617";
  ctx.strokeStyle = cyanGlow;
  ctx.lineWidth = Math.max(1, s * 0.005);
  ctx.beginPath();
  ctx.rect(s * 0.68, -s * 0.165, s * 0.16, s * 0.33);
  ctx.fill();
  ctx.stroke();

  // Spinal core glow
  const coreGrad = ctx.createLinearGradient(-s * 0.35, 0, s * 0.82, 0);
  coreGrad.addColorStop(0, "rgba(34, 211, 238, 0.15)");
  coreGrad.addColorStop(0.55, cyanGlow);
  coreGrad.addColorStop(1, cyanBright);
  ctx.fillStyle = coreGrad;
  ctx.fillRect(-s * 0.38, -s * 0.022, s * 1.18, s * 0.044);

  // Focusing coil gates along the spinal channel
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = Math.max(1, s * 0.006);
  for (const xFrac of [0.18, 0.38, 0.58, 0.74]) {
    ctx.beginPath();
    ctx.moveTo(s * xFrac, -s * 0.068);
    ctx.lineTo(s * xFrac, s * 0.068);
    ctx.stroke();
  }

  // Rear exhaust slit glow
  const exhaust = ctx.createLinearGradient(-s * 0.76, 0, -s * 1.02, 0);
  exhaust.addColorStop(0, cyanBright);
  exhaust.addColorStop(0.45, cyanGlow);
  exhaust.addColorStop(1, "rgba(34, 211, 238, 0)");
  ctx.fillStyle = exhaust;
  ctx.beginPath();
  ctx.moveTo(-s * 0.76, -s * 0.1);
  ctx.lineTo(-s * 1.02, 0);
  ctx.lineTo(-s * 0.76, s * 0.1);
  ctx.closePath();
  ctx.fill();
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
