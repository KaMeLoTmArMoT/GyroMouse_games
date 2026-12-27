// High-detail procedural Canvas 2D hull renderer for both faction variants
// of the Shield Tender (Human Airy Light-Steel Core Ring & Alien Ethereal Lotus Crescent).
// Concept reference: carrier_tender_concept_sheet_v2.jpg (bottom row: Human LEFT, Alien RIGHT).
// Local frame: +X bow-right, -X stern-left, centered at (0, 0), scaled by ship.size.
// Zero shadowBlur is used so baked high-res sprites stay crisp and fast.

import type { ShipState } from "../types/combat";
import type { HullPoint, HullPolygon } from "./hullMountValidator";

type Point = readonly [number, number];

// ── Shared geometry helpers ──────────────────────────────────────────────────

function expandSymmetricPoly(upperPts: readonly Point[]): Point[] {
  const result: Point[] = [];
  for (let i = 0; i < upperPts.length; i++) {
    result.push(upperPts[i]);
  }
  for (let i = upperPts.length - 1; i >= 0; i--) {
    const [x, y] = upperPts[i];
    if (y === 0 && (i === 0 || i === upperPts.length - 1)) continue;
    result.push([x, -y]);
  }
  return result;
}

function drawGlowSlit(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  thickness: number,
  outerGlow: string,
  midGlow: string,
  coreColor: string,
): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0] * s, pts[i][1] * s);
    }
  };

  trace();
  ctx.strokeStyle = outerGlow;
  ctx.lineWidth = Math.max(2.0, s * thickness * 3.0);
  ctx.stroke();

  trace();
  ctx.strokeStyle = midGlow;
  ctx.lineWidth = Math.max(1.2, s * thickness * 1.6);
  ctx.stroke();

  trace();
  ctx.strokeStyle = coreColor;
  ctx.lineWidth = Math.max(0.65, s * thickness * 0.65);
  ctx.stroke();

  ctx.restore();
}

function drawRecessedThrusterPlume(
  ctx: CanvasRenderingContext2D,
  xNozzle: number,
  yCenter: number,
  length: number,
  halfHeight: number,
  s: number,
  coreColor: string,
  midRgb: string,
  outerRgb: string,
): void {
  const x0 = xNozzle * s;
  const yc = yCenter * s;
  const hh = halfHeight * s;
  const len = length * s;

  const throat = ctx.createRadialGradient(x0 + hh * 0.2, yc, hh * 0.08, x0, yc, hh * 1.1);
  throat.addColorStop(0, coreColor);
  throat.addColorStop(0.55, `rgba(${midRgb}, 0.72)`);
  throat.addColorStop(1, `rgba(${outerRgb}, 0)`);
  ctx.fillStyle = throat;
  ctx.beginPath();
  ctx.ellipse(x0, yc, hh * 0.85, hh * 0.9, 0, 0, Math.PI * 2);
  ctx.fill();

  const jet = ctx.createLinearGradient(x0, yc, x0 - len, yc);
  jet.addColorStop(0, coreColor);
  jet.addColorStop(0.28, `rgba(${midRgb}, 0.66)`);
  jet.addColorStop(0.68, `rgba(${outerRgb}, 0.18)`);
  jet.addColorStop(1, `rgba(${outerRgb}, 0)`);
  ctx.fillStyle = jet;
  ctx.beginPath();
  ctx.moveTo(x0, yc - hh * 0.72);
  ctx.quadraticCurveTo(x0 - len * 0.42, yc - hh * 0.36, x0 - len, yc);
  ctx.quadraticCurveTo(x0 - len * 0.42, yc + hh * 0.36, x0, yc + hh * 0.72);
  ctx.closePath();
  ctx.fill();
}

function scaleDeckPolygons(polys: ReadonlyArray<readonly Point[]>, size: number): HullPolygon[] {
  return polys.map((poly) => poly.map(([x, y]): HullPoint => [x * size, y * size]));
}

// ── Public Entry Points ──────────────────────────────────────────────────────

export function drawTenderHull(ctx: CanvasRenderingContext2D, ship: ShipState): void {
  const s = ship.size;
  ctx.save();
  if (ship.team === 1) {
    drawAlienTenderHull(ctx, s);
  } else {
    drawHumanTenderHull(ctx, s);
  }
  ctx.restore();
}

export function getHumanTenderDeckPolygons(size = 110): HullPolygon[] {
  return scaleDeckPolygons(HUMAN_TENDER_DECK_POLYGONS, size);
}

export function getAlienTenderDeckPolygons(size = 110): HullPolygon[] {
  return scaleDeckPolygons(ALIEN_TENDER_DECK_POLYGONS, size);
}

// ═════════════════════════════════════════════════════════════════════════════
// HUMAN SHIELD TENDER (Airy Light-Steel Curving Frame & Shield Dish, team === 0)
// Concept: carrier_tender_concept_sheet_v2.jpg (BOTTOM LEFT)
// ═════════════════════════════════════════════════════════════════════════════

const H_LIGHT_TOP = "#dce5ee";
const H_LIGHT_HI = "#bcc8d4";
const H_LIGHT_MID = "#93a3b5";
const H_LIGHT_LO = "#64748b";
const H_LIGHT_DEEP = "#334155";
const H_SEAM = "rgba(18, 28, 40, 0.86)";
const H_CYAN = "#38bdf8";
const H_CYAN_SOFT = "#7dd3fc";
const H_CYAN_CORE = "#e0f2fe";

// Encloses turret mounts: (-0.68, ±0.26) and (0.42, ±0.28) with generous margin.
const H_TENDER_DECK_UPPER: readonly Point[] = [
  [-0.8, 0.0],
  [-0.82, 0.24],
  [-0.78, 0.36],
  [-0.52, 0.38],
  [-0.24, 0.44],
  [0.14, 0.44],
  [0.52, 0.36],
  [0.78, 0.24],
  [0.9, 0.1],
  [0.9, 0.0],
];

export const HUMAN_TENDER_DECK_POLYGONS: readonly (readonly Point[])[] = [
  expandSymmetricPoly(H_TENDER_DECK_UPPER),
];

export function drawHumanTenderHull(ctx: CanvasRenderingContext2D, s: number): void {
  const showMicro = s >= 24;
  const cx = -0.06;

  // 1. Subtle soft blue rear thrusters (center + twin flanking pods)
  const nozzles: readonly { x: number; y: number; len: number; hh: number }[] = [
    { x: -0.84, y: 0, len: 0.17, hh: 0.044 },
    { x: -0.8, y: -0.22, len: 0.19, hh: 0.048 },
    { x: -0.8, y: 0.22, len: 0.19, hh: 0.048 },
  ];
  for (const n of nozzles) {
    drawRecessedThrusterPlume(
      ctx,
      n.x,
      n.y,
      n.len,
      n.hh,
      s,
      H_CYAN_CORE,
      "56, 189, 248",
      "14, 165, 233",
    );
    ctx.fillStyle = H_LIGHT_DEEP;
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.5, s * 0.005);
    ctx.beginPath();
    ctx.roundRect((n.x - 0.015) * s, (n.y - n.hh * 0.92) * s, 0.085 * s, n.hh * 1.84 * s, 0.02 * s);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "rgba(186, 230, 253, 0.9)";
    ctx.fillRect((n.x - 0.01) * s, (n.y - n.hh * 0.65) * s, 0.014 * s, n.hh * 1.3 * s);
  }

  // 2. Slim twin auxiliary pylons with faint blue energy conduit arcs
  for (const side of [-1, 1]) {
    // Energy conduit filaments connecting pylon to core ring
    ctx.save();
    ctx.strokeStyle = "rgba(125, 211, 252, 0.45)";
    ctx.lineWidth = Math.max(0.9, s * 0.016);
    ctx.beginPath();
    ctx.moveTo(-0.08 * s, side * 0.4 * s);
    ctx.quadraticCurveTo(-0.14 * s, side * 0.51 * s, -0.18 * s, side * 0.6 * s);
    ctx.moveTo(0.06 * s, side * 0.36 * s);
    ctx.quadraticCurveTo(-0.04 * s, side * 0.49 * s, -0.06 * s, side * 0.6 * s);
    ctx.stroke();

    ctx.strokeStyle = "rgba(224, 242, 254, 0.78)";
    ctx.lineWidth = Math.max(0.45, s * 0.006);
    ctx.stroke();
    ctx.restore();

    // Swept slim strut arm cradling the auxiliary pod
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-0.32 * s, side * 0.34 * s);
    ctx.bezierCurveTo(-0.28 * s, side * 0.49 * s, -0.22 * s, side * 0.59 * s, -0.19 * s, side * 0.62 * s);
    ctx.lineTo(-0.1 * s, side * 0.62 * s);
    ctx.bezierCurveTo(-0.12 * s, side * 0.53 * s, -0.04 * s, side * 0.45 * s, 0.08 * s, side * 0.37 * s);
    ctx.closePath();

    const strutGrad = ctx.createLinearGradient(0, side * 0.34 * s, 0, side * 0.64 * s);
    strutGrad.addColorStop(0, H_LIGHT_HI);
    strutGrad.addColorStop(0.55, H_LIGHT_TOP);
    strutGrad.addColorStop(1, H_LIGHT_MID);
    ctx.fillStyle = strutGrad;
    ctx.fill();
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.55, s * 0.0058);
    ctx.stroke();
    ctx.restore();

    // Slim rounded cylindrical auxiliary emitter pod at outer tip
    ctx.save();
    const pyMin = Math.min(side * 0.6, side * 0.695);
    const pyMax = Math.max(side * 0.6, side * 0.695);
    const podGrad = ctx.createLinearGradient(0, pyMin * s, 0, pyMax * s);
    podGrad.addColorStop(0, H_LIGHT_TOP);
    podGrad.addColorStop(0.5, H_LIGHT_HI);
    podGrad.addColorStop(1, H_LIGHT_MID);
    ctx.beginPath();
    ctx.roundRect(-0.27 * s, pyMin * s, 0.25 * s, (pyMax - pyMin) * s, 0.042 * s);
    ctx.fillStyle = podGrad;
    ctx.fill();
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.55, s * 0.0058);
    ctx.stroke();

    // Faint blue glow strip inside pod face
    ctx.fillStyle = H_CYAN_SOFT;
    ctx.fillRect(-0.19 * s, (pyMin + 0.032) * s, 0.1 * s, 0.022 * s);
    ctx.restore();
  }

  // 3. Smooth aerodynamic light-steel & white-grey main body wrapping the core ring
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0.92 * s, 0);
  // Starboard smooth curve from rounded bow around wide core belly to stern
  ctx.bezierCurveTo(0.92 * s, 0.14 * s, 0.72 * s, 0.24 * s, 0.42 * s, 0.31 * s);
  ctx.bezierCurveTo(0.24 * s, 0.41 * s, 0.04 * s, 0.45 * s, -0.18 * s, 0.43 * s);
  ctx.bezierCurveTo(-0.38 * s, 0.41 * s, -0.56 * s, 0.35 * s, -0.76 * s, 0.3 * s);
  ctx.lineTo(-0.82 * s, 0.16 * s);
  ctx.lineTo(-0.82 * s, -0.16 * s);
  ctx.lineTo(-0.76 * s, -0.3 * s);
  // Port mirror curve
  ctx.bezierCurveTo(-0.56 * s, -0.35 * s, -0.38 * s, -0.41 * s, -0.18 * s, -0.43 * s);
  ctx.bezierCurveTo(0.04 * s, -0.45 * s, 0.24 * s, -0.41 * s, 0.42 * s, -0.31 * s);
  ctx.bezierCurveTo(0.72 * s, -0.24 * s, 0.92 * s, -0.14 * s, 0.92 * s, 0);
  ctx.closePath();

  const hullGrad = ctx.createLinearGradient(0, -0.46 * s, 0, 0.46 * s);
  hullGrad.addColorStop(0, H_LIGHT_TOP);
  hullGrad.addColorStop(0.28, H_LIGHT_HI);
  hullGrad.addColorStop(0.66, H_LIGHT_MID);
  hullGrad.addColorStop(1, H_LIGHT_LO);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.85, s * 0.0085);
  ctx.stroke();

  if (s <= 36) {
    ctx.strokeStyle = "rgba(56, 189, 248, 0.5)";
    ctx.lineWidth = Math.max(0.6, s * 0.013);
    ctx.stroke();
  }
  ctx.restore();

  // 4. Sculpted inner curved rib fairings (bow fairing & stern cradle)
  ctx.save();
  // Forward streamlined nose cowl
  ctx.beginPath();
  ctx.moveTo(0.89 * s, 0);
  ctx.bezierCurveTo(0.85 * s, 0.1 * s, 0.62 * s, 0.17 * s, 0.32 * s, 0.15 * s);
  ctx.bezierCurveTo(0.26 * s, 0.08 * s, 0.26 * s, -0.08 * s, 0.32 * s, -0.15 * s);
  ctx.bezierCurveTo(0.62 * s, -0.17 * s, 0.85 * s, -0.1 * s, 0.89 * s, 0);
  ctx.closePath();
  const noseGrad = ctx.createLinearGradient(0.3 * s, -0.16 * s, 0.3 * s, 0.16 * s);
  noseGrad.addColorStop(0, "#ebf2f8");
  noseGrad.addColorStop(0.55, H_LIGHT_HI);
  noseGrad.addColorStop(1, H_LIGHT_MID);
  ctx.fillStyle = noseGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.55, s * 0.0055);
  ctx.stroke();

  // Aft streamlined reactor cowl
  ctx.beginPath();
  ctx.moveTo(-0.42 * s, 0);
  ctx.bezierCurveTo(-0.46 * s, 0.14 * s, -0.62 * s, 0.17 * s, -0.78 * s, 0.13 * s);
  ctx.lineTo(-0.78 * s, -0.13 * s);
  ctx.bezierCurveTo(-0.62 * s, -0.17 * s, -0.46 * s, -0.14 * s, -0.42 * s, 0);
  ctx.closePath();
  ctx.fillStyle = noseGrad;
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Soft curved cyan bow sensor strip
  ctx.save();
  ctx.beginPath();
  ctx.arc(0.74 * s, 0, 0.12 * s, -0.58, 0.58);
  ctx.strokeStyle = "rgba(56, 189, 248, 0.36)";
  ctx.lineWidth = Math.max(2.0, s * 0.036);
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.strokeStyle = H_CYAN_CORE;
  ctx.lineWidth = Math.max(0.7, s * 0.012);
  ctx.stroke();
  ctx.restore();

  // Panel contour lines on flanking ribs
  if (showMicro) {
    ctx.strokeStyle = "rgba(30, 41, 59, 0.55)";
    ctx.lineWidth = Math.max(0.4, s * 0.0042);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(0.32 * s, side * 0.19 * s);
      ctx.quadraticCurveTo(0.52 * s, side * 0.21 * s, 0.68 * s, side * 0.14 * s);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-0.46 * s, side * 0.18 * s);
      ctx.quadraticCurveTo(-0.6 * s, side * 0.22 * s, -0.74 * s, side * 0.19 * s);
      ctx.stroke();
    }
  }

  // 5. Large luminous soft cyan concentric shield-projector ring/dish amidships
  const outerBezelR = 0.35;
  const bezelGrad = ctx.createRadialGradient(
    cx * s,
    0,
    outerBezelR * 0.72 * s,
    cx * s,
    0,
    outerBezelR * s,
  );
  bezelGrad.addColorStop(0, H_LIGHT_DEEP);
  bezelGrad.addColorStop(0.55, H_LIGHT_TOP);
  bezelGrad.addColorStop(1, H_LIGHT_MID);
  ctx.fillStyle = bezelGrad;
  ctx.beginPath();
  ctx.arc(cx * s, 0, outerBezelR * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.65, s * 0.006);
  ctx.stroke();

  // Deep luminous cyan dish interior
  const dishR = 0.29;
  const dishGrad = ctx.createRadialGradient(cx * s, 0, dishR * 0.06 * s, cx * s, 0, dishR * s);
  dishGrad.addColorStop(0, H_CYAN_CORE);
  dishGrad.addColorStop(0.22, "rgba(186, 230, 253, 0.92)");
  dishGrad.addColorStop(0.52, "rgba(56, 189, 248, 0.56)");
  dishGrad.addColorStop(0.84, "rgba(14, 116, 144, 0.76)");
  dishGrad.addColorStop(1, "rgba(8, 47, 73, 0.96)");
  ctx.fillStyle = dishGrad;
  ctx.beginPath();
  ctx.arc(cx * s, 0, dishR * s, 0, Math.PI * 2);
  ctx.fill();

  // Concentric soft cyan projector rings
  ctx.strokeStyle = "rgba(125, 211, 252, 0.9)";
  ctx.lineWidth = Math.max(1.0, s * 0.018);
  ctx.beginPath();
  ctx.arc(cx * s, 0, dishR * 0.88 * s, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = H_CYAN_CORE;
  ctx.lineWidth = Math.max(0.6, s * 0.0085);
  ctx.beginPath();
  ctx.arc(cx * s, 0, dishR * 0.64 * s, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "rgba(224, 242, 254, 0.72)";
  ctx.lineWidth = Math.max(0.5, s * 0.006);
  ctx.beginPath();
  ctx.arc(cx * s, 0, dishR * 0.36 * s, 0, Math.PI * 2);
  ctx.stroke();

  // Bright projector core star dot
  const coreGlow = ctx.createRadialGradient(cx * s, 0, 0, cx * s, 0, dishR * 0.24 * s);
  coreGlow.addColorStop(0, "#ffffff");
  coreGlow.addColorStop(0.45, H_CYAN_CORE);
  coreGlow.addColorStop(1, "rgba(56, 189, 248, 0)");
  ctx.fillStyle = coreGlow;
  ctx.beginPath();
  ctx.arc(cx * s, 0, dishR * 0.24 * s, 0, Math.PI * 2);
  ctx.fill();

  // Bow & stern curved cradle clasp lips overlapping outer bezel slightly
  for (const dir of [-1, 1]) {
    ctx.fillStyle = H_LIGHT_HI;
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.5, s * 0.005);
    ctx.beginPath();
    ctx.roundRect(
      (cx + dir * (dishR + 0.01) - 0.055) * s,
      -0.065 * s,
      0.11 * s,
      0.13 * s,
      0.03 * s,
    );
    ctx.fill();
    ctx.stroke();
  }
  // Tiny soft cyan status accent on bow clasp
  ctx.fillStyle = H_CYAN;
  ctx.beginPath();
  ctx.arc((cx + dishR + 0.015) * s, 0, 0.018 * s, 0, Math.PI * 2);
  ctx.fill();
}

// ═════════════════════════════════════════════════════════════════════════════
// ALIEN SHIELD TENDER (Ethereal Obsidian & Rose-Crimson Lotus Crescent, team === 1)
// Concept: carrier_tender_concept_sheet_v2.jpg (BOTTOM RIGHT)
// ═════════════════════════════════════════════════════════════════════════════

const A_OBS_TOP = "#4a4452";
const A_OBS_HI = "#332e3a";
const A_OBS_MID = "#211e27";
const A_OBS_DEEP = "#121016";
const A_SEAM = "rgba(6, 4, 10, 0.92)";
const A_ROSE_RIM = "rgba(244, 114, 182, 0.28)";
const A_PINK = "#fb7185";
const A_PINK_SOFT = "#f472b6";
const A_PINK_CORE = "#ffe4ec";

// Encloses turret mounts: (-0.65, ±0.20) and (0.35, ±0.24) with generous margin.
const A_TENDER_DECK_UPPER: readonly Point[] = [
  [-0.78, 0.0],
  [-0.8, 0.18],
  [-0.68, 0.3],
  [-0.36, 0.42],
  [0.08, 0.44],
  [0.48, 0.32],
  [0.74, 0.16],
  [0.84, 0.0],
];

export const ALIEN_TENDER_DECK_POLYGONS: readonly (readonly Point[])[] = [
  expandSymmetricPoly(A_TENDER_DECK_UPPER),
];

function drawEnergyFilament(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
  s: number,
  outerCol: string,
  innerCol: string,
): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x1 * s, y1 * s);
  ctx.quadraticCurveTo(cx * s, cy * s, x2 * s, y2 * s);
  ctx.strokeStyle = outerCol;
  ctx.lineWidth = Math.max(1.2, s * 0.018);
  ctx.stroke();

  ctx.strokeStyle = innerCol;
  ctx.lineWidth = Math.max(0.45, s * 0.0055);
  ctx.stroke();
  ctx.restore();
}

function drawRoseGem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  s: number,
): void {
  ctx.save();
  ctx.translate(cx * s, cy * s);
  ctx.rotate(rot);
  const g = ctx.createRadialGradient(0, 0, rx * 0.08 * s, 0, 0, rx * 1.15 * s);
  g.addColorStop(0, A_PINK_CORE);
  g.addColorStop(0.45, A_PINK_SOFT);
  g.addColorStop(0.85, "rgba(225, 29, 72, 0.72)");
  g.addColorStop(1, "rgba(225, 29, 72, 0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx * 1.35 * s, ry * 1.35 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = A_PINK_CORE;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx * 0.55 * s, ry * 0.45 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawAlienTenderHull(ctx: CanvasRenderingContext2D, s: number): void {
  const showMicro = s >= 24;
  const ringCx = -0.02;
  const ringR = 0.29;

  // 1. Tiny delicate rear rose-crimson glow vents
  const vents: readonly { x: number; y: number; len: number; hh: number }[] = [
    { x: -0.78, y: -0.17, len: 0.16, hh: 0.036 },
    { x: -0.78, y: 0.17, len: 0.16, hh: 0.036 },
  ];
  for (const v of vents) {
    drawRecessedThrusterPlume(
      ctx,
      v.x,
      v.y,
      v.len,
      v.hh,
      s,
      A_PINK_CORE,
      "244, 114, 182",
      "225, 29, 72",
    );
  }

  // 2. Gossamer crimson-pink energy filaments linking lotus arms to core ring
  for (const side of [-1, 1]) {
    drawEnergyFilament(
      ctx,
      -0.36,
      side * 0.46,
      -0.22,
      side * 0.28,
      ringCx - ringR * 0.56,
      side * ringR * 0.72,
      s,
      "rgba(244, 114, 182, 0.26)",
      "rgba(255, 228, 236, 0.78)",
    );
    drawEnergyFilament(
      ctx,
      -0.02,
      side * 0.64,
      -0.08,
      side * 0.44,
      ringCx,
      side * ringR * 0.96,
      s,
      "rgba(244, 114, 182, 0.24)",
      "rgba(255, 228, 236, 0.72)",
    );
    drawEnergyFilament(
      ctx,
      0.24,
      side * 0.54,
      0.16,
      side * 0.34,
      ringCx + ringR * 0.58,
      side * ringR * 0.74,
      s,
      "rgba(244, 114, 182, 0.26)",
      "rgba(255, 228, 236, 0.78)",
    );
    drawEnergyFilament(
      ctx,
      -0.46,
      side * 0.22,
      -0.34,
      side * 0.1,
      ringCx - ringR * 0.92,
      side * 0.04,
      s,
      "rgba(244, 114, 182, 0.28)",
      "rgba(255, 228, 236, 0.72)",
    );
    drawEnergyFilament(
      ctx,
      0.42,
      side * 0.18,
      0.32,
      side * 0.08,
      ringCx + ringR * 0.92,
      side * 0.04,
      s,
      "rgba(244, 114, 182, 0.28)",
      "rgba(255, 228, 236, 0.72)",
    );
  }

  // 3. Outer glowing translucent crimson-pink energy lattice ring at core (open dark void center)
  // Soft outer aura
  const auraGrad = ctx.createRadialGradient(
    ringCx * s,
    0,
    ringR * 0.62 * s,
    ringCx * s,
    0,
    ringR * 1.48 * s,
  );
  auraGrad.addColorStop(0, "rgba(244, 114, 182, 0)");
  auraGrad.addColorStop(0.45, "rgba(244, 114, 182, 0.28)");
  auraGrad.addColorStop(0.68, "rgba(251, 113, 133, 0.56)");
  auraGrad.addColorStop(1, "rgba(225, 29, 72, 0)");
  ctx.fillStyle = auraGrad;
  ctx.beginPath();
  ctx.arc(ringCx * s, 0, ringR * 1.48 * s, 0, Math.PI * 2);
  ctx.fill();

  // Translucent dark-void core interior
  ctx.fillStyle = "rgba(12, 8, 16, 0.9)";
  ctx.beginPath();
  ctx.arc(ringCx * s, 0, ringR * 0.8 * s, 0, Math.PI * 2);
  ctx.fill();

  // Interwoven rose-pink lattice waves along the ring perimeter
  for (let i = 0; i < 12; i++) {
    const a1 = (i * Math.PI * 2) / 12;
    const a2 = a1 + (Math.PI * 2) / 4.2;
    const midA = (a1 + a2) * 0.5;
    const rOuter = ringR * 1.05;
    drawEnergyFilament(
      ctx,
      ringCx + Math.cos(a1) * ringR * 0.92,
      Math.sin(a1) * ringR * 0.92,
      ringCx + Math.cos(midA) * rOuter,
      Math.sin(midA) * rOuter,
      ringCx + Math.cos(a2) * ringR * 0.92,
      Math.sin(a2) * ringR * 0.92,
      s,
      "rgba(244, 114, 182, 0.25)",
      "rgba(255, 228, 236, 0.65)",
    );
  }

  // Primary luminous crimson-pink ring
  ctx.strokeStyle = "rgba(251, 113, 133, 0.55)";
  ctx.lineWidth = Math.max(2.2, s * 0.036);
  ctx.beginPath();
  ctx.arc(ringCx * s, 0, ringR * s, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = A_PINK_CORE;
  ctx.lineWidth = Math.max(0.85, s * 0.012);
  ctx.beginPath();
  ctx.arc(ringCx * s, 0, ringR * s, 0, Math.PI * 2);
  ctx.stroke();

  // 4. Symmetrical sweeping obsidian lotus/crescent curved arms (smooth, zero spikes!)
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.beginPath();
    // Outer sweeping arc from aft shoulder curving wide to forward rounded crescent tip
    ctx.moveTo(-0.44 * s, side * 0.24 * s);
    ctx.bezierCurveTo(
      -0.4 * s,
      side * 0.54 * s,
      -0.1 * s,
      side * 0.78 * s,
      0.24 * s,
      side * 0.68 * s,
    );
    ctx.bezierCurveTo(
      0.38 * s,
      side * 0.63 * s,
      0.46 * s,
      side * 0.56 * s,
      0.48 * s,
      side * 0.5 * s,
    );
    // Return smoothly along inner crescent curve
    ctx.bezierCurveTo(
      0.34 * s,
      side * 0.57 * s,
      0.14 * s,
      side * 0.64 * s,
      -0.06 * s,
      side * 0.62 * s,
    );
    ctx.bezierCurveTo(
      -0.28 * s,
      side * 0.59 * s,
      -0.36 * s,
      side * 0.42 * s,
      -0.3 * s,
      side * 0.26 * s,
    );
    ctx.closePath();

    const armGrad = ctx.createLinearGradient(-0.2 * s, side * 0.24 * s, 0.2 * s, side * 0.74 * s);
    armGrad.addColorStop(0, A_OBS_DEEP);
    armGrad.addColorStop(0.45, A_OBS_MID);
    armGrad.addColorStop(0.8, A_OBS_TOP);
    armGrad.addColorStop(1, A_OBS_HI);
    ctx.fillStyle = armGrad;
    ctx.fill();
    ctx.strokeStyle = A_SEAM;
    ctx.lineWidth = Math.max(0.7, s * 0.007);
    ctx.stroke();

    // Soft rose-slate inner highlight along crescent curve
    if (showMicro) {
      ctx.beginPath();
      ctx.moveTo(-0.36 * s, side * 0.34 * s);
      ctx.bezierCurveTo(
        -0.3 * s,
        side * 0.58 * s,
        0.0 * s,
        side * 0.72 * s,
        0.34 * s,
        side * 0.6 * s,
      );
      ctx.strokeStyle = A_ROSE_RIM;
      ctx.lineWidth = Math.max(0.45, s * 0.006);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 5. Sleek tapered aft obsidian body & twin delicate side pods
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-0.82 * s, 0);
  ctx.bezierCurveTo(-0.76 * s, 0.14 * s, -0.58 * s, 0.28 * s, -0.32 * s, 0.26 * s);
  ctx.bezierCurveTo(-0.26 * s, 0.16 * s, -0.3 * s, 0.06 * s, -0.36 * s, 0);
  ctx.bezierCurveTo(-0.3 * s, -0.06 * s, -0.26 * s, -0.16 * s, -0.32 * s, -0.26 * s);
  ctx.bezierCurveTo(-0.58 * s, -0.28 * s, -0.76 * s, -0.14 * s, -0.82 * s, 0);
  ctx.closePath();

  const bodyGrad = ctx.createLinearGradient(-0.5 * s, -0.26 * s, -0.5 * s, 0.26 * s);
  bodyGrad.addColorStop(0, A_OBS_TOP);
  bodyGrad.addColorStop(0.5, A_OBS_MID);
  bodyGrad.addColorStop(1, A_OBS_DEEP);
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.75, s * 0.0075);
  ctx.stroke();

  if (s <= 36) {
    ctx.strokeStyle = "rgba(244, 114, 182, 0.55)";
    ctx.lineWidth = Math.max(0.6, s * 0.013);
    ctx.stroke();
  }

  // Soft curved rose-pink node gems on aft flank lobes
  for (const side of [-1, 1]) {
    drawRoseGem(ctx, -0.56, side * 0.13, 0.062, 0.028, side * 0.14, s);
  }
  ctx.restore();

  // 6. Delicate forward obsidian split-petals cradling the front of the energy ring
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0.3 * s, side * 0.26 * s);
    ctx.bezierCurveTo(0.42 * s, side * 0.28 * s, 0.68 * s, side * 0.18 * s, 0.84 * s, side * 0.055 * s);
    ctx.bezierCurveTo(0.72 * s, side * 0.11 * s, 0.5 * s, side * 0.15 * s, 0.34 * s, side * 0.1 * s);
    ctx.bezierCurveTo(0.3 * s, side * 0.15 * s, 0.28 * s, side * 0.21 * s, 0.3 * s, side * 0.26 * s);
    ctx.closePath();

    const petalGrad = ctx.createLinearGradient(0.4 * s, side * 0.1 * s, 0.6 * s, side * 0.26 * s);
    petalGrad.addColorStop(0, A_OBS_DEEP);
    petalGrad.addColorStop(0.5, A_OBS_MID);
    petalGrad.addColorStop(1, A_OBS_TOP);
    ctx.fillStyle = petalGrad;
    ctx.fill();
    ctx.strokeStyle = A_SEAM;
    ctx.lineWidth = Math.max(0.65, s * 0.0065);
    ctx.stroke();

    // Soft rose-pink gem node nestled on each forward petal
    drawRoseGem(ctx, 0.46, side * 0.18, 0.052, 0.022, -side * 0.24, s);

    if (showMicro) {
      drawGlowSlit(
        ctx,
        [
          [0.58, side * 0.125],
          [0.74, side * 0.085],
        ],
        s,
        0.007,
        "rgba(244, 114, 182, 0.24)",
        "rgba(251, 113, 133, 0.78)",
        A_PINK_CORE,
      );
    }
    ctx.restore();
  }

  // Subtle glowing inner crescent accents hugging the core ring on port & starboard
  if (showMicro) {
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(ringCx * s, 0, ringR * 1.12 * s, side * 1.05, side * 2.08, side < 0);
      ctx.strokeStyle = A_PINK;
      ctx.lineWidth = Math.max(0.55, s * 0.0075);
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.restore();
    }
  }
}
