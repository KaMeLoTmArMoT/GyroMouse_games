// High-detail procedural Canvas 2D hull renderer for both faction variants
// of the Fleet Carrier (Human Wide-Bellied Heavy Carrier & Alien Bulbous Obsidian Monolith).
// Concept reference: carrier_tender_concept_sheet_v2.jpg (top row: Human LEFT, Alien RIGHT).
// Local frame: +X bow-right, -X stern-left, centered at (0, 0), scaled by ship.size.
// Zero shadowBlur is used so baked high-res sprites stay crisp and fast.

import type { ShipState } from "../types/combat";
import type { HullPoint, HullPolygon } from "./hullMountValidator";

type Point = readonly [number, number];

// ── Shared geometry helpers ──────────────────────────────────────────────────

function mirrorY(pts: readonly Point[], side: number): Point[] {
  return pts.map(([x, y]) => [x, y * side] as const);
}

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

function tracePoly(ctx: CanvasRenderingContext2D, pts: readonly Point[], s: number): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0] * s, pts[i][1] * s);
  }
  ctx.closePath();
}

function strokeLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  s: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x1 * s, y1 * s);
  ctx.lineTo(x2 * s, y2 * s);
  ctx.stroke();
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
  ctx.lineWidth = Math.max(2.2, s * thickness * 3.1);
  ctx.stroke();

  trace();
  ctx.strokeStyle = midGlow;
  ctx.lineWidth = Math.max(1.3, s * thickness * 1.65);
  ctx.stroke();

  trace();
  ctx.strokeStyle = coreColor;
  ctx.lineWidth = Math.max(0.7, s * thickness * 0.68);
  ctx.stroke();

  ctx.restore();
}

function drawChevron(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  dx: number,
  halfSpan: number,
  s: number,
  outerGlow: string,
  midGlow: string,
  coreColor: string,
  thickness: number,
): void {
  const pts: readonly Point[] = [
    [cx - dx, cy - halfSpan],
    [cx + dx, cy],
    [cx - dx, cy + halfSpan],
  ];
  drawGlowSlit(ctx, pts, s, thickness, outerGlow, midGlow, coreColor);
}

function drawRivetRow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  count: number,
  s: number,
  color: string,
): void {
  if (s < 32 || count <= 0) return;
  const r = Math.max(0.45, s * 0.004);
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    ctx.beginPath();
    ctx.arc((x1 + (x2 - x1) * t) * s, (y1 + (y2 - y1) * t) * s, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawOctagonPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  s: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + Math.PI / 8;
    const px = (cx + Math.cos(a) * r) * s;
    const py = (cy + Math.sin(a) * r) * s;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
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

  const throat = ctx.createRadialGradient(x0 + hh * 0.25, yc, hh * 0.08, x0, yc, hh * 1.15);
  throat.addColorStop(0, coreColor);
  throat.addColorStop(0.55, `rgba(${midRgb}, 0.78)`);
  throat.addColorStop(1, `rgba(${outerRgb}, 0)`);
  ctx.fillStyle = throat;
  ctx.beginPath();
  ctx.ellipse(x0, yc, hh * 0.85, hh * 0.92, 0, 0, Math.PI * 2);
  ctx.fill();

  const jet = ctx.createLinearGradient(x0, yc, x0 - len, yc);
  jet.addColorStop(0, coreColor);
  jet.addColorStop(0.24, `rgba(${midRgb}, 0.74)`);
  jet.addColorStop(0.62, `rgba(${outerRgb}, 0.26)`);
  jet.addColorStop(1, `rgba(${outerRgb}, 0)`);
  ctx.fillStyle = jet;
  ctx.beginPath();
  ctx.moveTo(x0, yc - hh * 0.78);
  ctx.quadraticCurveTo(x0 - len * 0.42, yc - hh * 0.42, x0 - len, yc);
  ctx.quadraticCurveTo(x0 - len * 0.42, yc + hh * 0.42, x0, yc + hh * 0.78);
  ctx.closePath();
  ctx.fill();
}

function drawHazardStripeRect(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  xStart: number,
  xEnd: number,
  yMin: number,
  yMax: number,
  barStep: number,
  barWidth: number,
  skew: number,
  amberColor: string,
  darkColor: string,
  seamColor: string,
): void {
  ctx.save();
  tracePoly(ctx, pts, s);
  ctx.clip();
  ctx.fillStyle = amberColor;
  ctx.fillRect((xStart - 0.06) * s, yMin * s, (xEnd - xStart + 0.12) * s, (yMax - yMin) * s);
  ctx.fillStyle = darkColor;
  for (let hx = xStart - 0.06; hx <= xEnd + 0.06; hx += barStep) {
    ctx.beginPath();
    ctx.moveTo(hx * s, yMin * s);
    ctx.lineTo((hx + barWidth) * s, yMin * s);
    ctx.lineTo((hx + barWidth + skew) * s, yMax * s);
    ctx.lineTo((hx + skew) * s, yMax * s);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  tracePoly(ctx, pts, s);
  ctx.strokeStyle = seamColor;
  ctx.lineWidth = Math.max(0.45, s * 0.0045);
  ctx.stroke();
}

function drawHazardStripeVertical(
  ctx: CanvasRenderingContext2D,
  x: number,
  yMin: number,
  yMax: number,
  width: number,
  s: number,
  barStep: number,
  barHeight: number,
  skew: number,
  amberColor: string,
  darkColor: string,
  seamColor: string,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x * s, yMin * s, width * s, (yMax - yMin) * s);
  ctx.clip();
  ctx.fillStyle = amberColor;
  ctx.fillRect(x * s, yMin * s, width * s, (yMax - yMin) * s);
  ctx.fillStyle = darkColor;
  for (let hy = yMin - 0.04; hy <= yMax + 0.04; hy += barStep) {
    ctx.beginPath();
    ctx.moveTo(x * s, hy * s);
    ctx.lineTo((x + width) * s, (hy + skew) * s);
    ctx.lineTo((x + width) * s, (hy + skew + barHeight) * s);
    ctx.lineTo(x * s, (hy + barHeight) * s);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  ctx.strokeStyle = seamColor;
  ctx.lineWidth = Math.max(0.45, s * 0.0042);
  ctx.strokeRect(x * s, yMin * s, width * s, (yMax - yMin) * s);
}

function scaleDeckPolygons(polys: ReadonlyArray<readonly Point[]>, size: number): HullPolygon[] {
  return polys.map((poly) => poly.map(([x, y]): HullPoint => [x * size, y * size]));
}

// ── Public Entry Points ──────────────────────────────────────────────────────

export function drawCarrierHull(ctx: CanvasRenderingContext2D, ship: ShipState): void {
  const s = ship.size;
  ctx.save();
  if (ship.team === 1) {
    drawAlienCarrierHull(ctx, s);
  } else {
    drawHumanCarrierHull(ctx, s);
  }
  ctx.restore();
}

export function getHumanCarrierDeckPolygons(size = 240): HullPolygon[] {
  return scaleDeckPolygons(HUMAN_CARRIER_DECK_POLYGONS, size);
}

export function getAlienCarrierDeckPolygons(size = 240): HullPolygon[] {
  return scaleDeckPolygons(ALIEN_CARRIER_DECK_POLYGONS, size);
}

// ═════════════════════════════════════════════════════════════════════════════
// HUMAN FLEET CARRIER (Wide-Bellied Heavy Armored Carrier, team === 0)
// Concept: carrier_tender_concept_sheet_v2.jpg (TOP LEFT)
// ═════════════════════════════════════════════════════════════════════════════

const H_STEEL_TOP = "#8b96a3";
const H_STEEL_HI = "#6c7785";
const H_STEEL_MID = "#56616e";
const H_STEEL_LO = "#39424d";
const H_STEEL_DEEP = "#242a33";
const H_TRENCH = "#10141a";
const H_SEAM = "rgba(8, 11, 16, 0.92)";
const H_BEVEL_HI = "rgba(226, 236, 248, 0.3)";
const H_AMBER = "#d49b24";
const H_AMBER_DARK = "#1f1a12";
const H_BAY_AMBER = "#f59e0b";
const H_BAY_WARM = "#ffedd5";
const H_CYAN = "#38bdf8";
const H_CYAN_CORE = "#e6faff";

const H_CARRIER_DECK_UPPER: readonly Point[] = [
  [-0.9, 0.0],
  [-0.9, 0.24],
  [-0.94, 0.29],
  [-0.92, 0.44],
  [-0.7, 0.48],
  [-0.52, 0.49],
  [-0.44, 0.65],
  [0.06, 0.65],
  [0.14, 0.48],
  [0.44, 0.47],
  [0.72, 0.39],
  [0.9, 0.28],
  [0.92, 0.14],
  [0.86, 0.11],
  [0.86, 0.0],
];

export const HUMAN_CARRIER_DECK_POLYGONS: readonly (readonly Point[])[] = [
  expandSymmetricPoly(H_CARRIER_DECK_UPPER),
];

function drawHumanBevelPoly(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  topCol: string,
  botCol: string,
  lineScale = 0.006,
  highlightTopEdge = true,
): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const g = ctx.createLinearGradient(-0.1 * s, minY * s, 0.1 * s, maxY * s);
  g.addColorStop(0, topCol);
  g.addColorStop(1, botCol);
  tracePoly(ctx, pts, s);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.6, s * lineScale);
  ctx.lineJoin = "bevel";
  ctx.stroke();

  if (highlightTopEdge && s >= 24 && pts.length >= 2) {
    ctx.strokeStyle = H_BEVEL_HI;
    ctx.lineWidth = Math.max(0.35, s * lineScale * 0.45);
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
    ctx.lineTo(pts[1][0] * s, pts[1][1] * s);
    ctx.stroke();
  }
}

function drawCarrierTurretPad(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  s: number,
): void {
  drawOctagonPath(ctx, cx, cy, outerR, s);
  ctx.fillStyle = H_TRENCH;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.5, s * 0.0045);
  ctx.stroke();

  const padGrad = ctx.createLinearGradient(
    (cx - outerR) * s,
    (cy - outerR) * s,
    (cx + outerR) * s,
    (cy + outerR) * s,
  );
  padGrad.addColorStop(0, H_STEEL_TOP);
  padGrad.addColorStop(0.5, H_STEEL_MID);
  padGrad.addColorStop(1, H_STEEL_LO);
  drawOctagonPath(ctx, cx, cy, outerR * 0.82, s);
  ctx.fillStyle = padGrad;
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = H_STEEL_DEEP;
  ctx.beginPath();
  ctx.arc(cx * s, cy * s, outerR * 0.46 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

export function drawHumanCarrierHull(ctx: CanvasRenderingContext2D, s: number): void {
  const showMicro = s >= 28;

  // 1. Twin outer rear ion thruster pods flanking the stern landing bay
  for (const side of [-1, 1]) {
    const yc = side * 0.34;
    drawRecessedThrusterPlume(
      ctx,
      -0.96,
      yc,
      0.26,
      0.068,
      s,
      H_CYAN_CORE,
      "56, 189, 248",
      "14, 165, 233",
    );

    ctx.fillStyle = H_STEEL_DEEP;
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.55, s * 0.0052);
    ctx.beginPath();
    ctx.moveTo(-0.97 * s, (yc - 0.062) * s);
    ctx.lineTo(-0.86 * s, (yc - 0.08) * s);
    ctx.lineTo(-0.86 * s, (yc + 0.08) * s);
    ctx.lineTo(-0.97 * s, (yc + 0.062) * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "rgba(125, 211, 252, 0.94)";
    ctx.fillRect(-0.964 * s, (yc - 0.044) * s, 0.018 * s, 0.088 * s);
  }

  // 2. Main wide-bellied heavy armored hull slab
  const hullGrad = ctx.createLinearGradient(0, -0.62 * s, 0, 0.62 * s);
  hullGrad.addColorStop(0, H_STEEL_TOP);
  hullGrad.addColorStop(0.28, H_STEEL_HI);
  hullGrad.addColorStop(0.65, H_STEEL_MID);
  hullGrad.addColorStop(1, H_STEEL_LO);
  tracePoly(ctx, HUMAN_CARRIER_DECK_POLYGONS[0], s);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.95, s * 0.0095);
  ctx.lineJoin = "bevel";
  ctx.stroke();

  if (s <= 36) {
    ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
    ctx.lineWidth = Math.max(0.6, s * 0.012);
    ctx.stroke();
  }

  // 3. Bulging symmetrical armored hangar drums (port & starboard, "pregnant" silhouette)
  for (const side of [-1, 1]) {
    const yInner = side * 0.44;
    const yOuter = side * 0.645;
    const yMin = Math.min(yInner, yOuter);
    const yMax = Math.max(yInner, yOuter);
    const drumH = yMax - yMin;

    // Cylindrical shaded drum body
    const drumGrad = ctx.createLinearGradient(0, yMin * s, 0, yMax * s);
    if (side < 0) {
      drumGrad.addColorStop(0, H_STEEL_DEEP);
      drumGrad.addColorStop(0.28, H_STEEL_HI);
      drumGrad.addColorStop(0.55, H_STEEL_TOP);
      drumGrad.addColorStop(0.84, H_STEEL_MID);
      drumGrad.addColorStop(1, H_STEEL_LO);
    } else {
      drumGrad.addColorStop(0, H_STEEL_LO);
      drumGrad.addColorStop(0.22, H_STEEL_MID);
      drumGrad.addColorStop(0.48, H_STEEL_TOP);
      drumGrad.addColorStop(0.75, H_STEEL_HI);
      drumGrad.addColorStop(1, H_STEEL_DEEP);
    }

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-0.44 * s, yMin * s, 0.49 * s, drumH * s, 0.045 * s);
    ctx.fillStyle = drumGrad;
    ctx.fill();
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.7, s * 0.007);
    ctx.stroke();
    ctx.restore();

    // Vertical yellow-black hazard bands near aft & forward ends of each drum
    drawHazardStripeVertical(
      ctx,
      -0.37,
      yMin + 0.012,
      yMax - 0.012,
      0.042,
      s,
      0.032,
      0.015,
      0.012,
      H_AMBER,
      H_AMBER_DARK,
      H_SEAM,
    );
    drawHazardStripeVertical(
      ctx,
      -0.06,
      yMin + 0.012,
      yMax - 0.012,
      0.042,
      s,
      0.032,
      0.015,
      0.012,
      H_AMBER,
      H_AMBER_DARK,
      H_SEAM,
    );

    // Drum panel ribs
    if (showMicro) {
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.45, s * 0.0045);
      strokeLine(ctx, -0.2, yMin + 0.008, -0.2, yMax - 0.008, s);
      strokeLine(ctx, -0.42, (yMin + yMax) * 0.5, 0.03, (yMin + yMax) * 0.5, s);
      drawRivetRow(ctx, -0.31, yMin + 0.025, -0.09, yMin + 0.025, 5, s, H_BEVEL_HI);
    }

    // Horizontal yellow-black hazard shoulder stripe between hull deck and drum
    drawHazardStripeRect(
      ctx,
      mirrorY(
        [
          [-0.48, 0.415],
          [0.34, 0.415],
          [0.34, 0.448],
          [-0.48, 0.448],
        ],
        side,
      ),
      s,
      -0.48,
      0.34,
      Math.min(side * 0.415, side * 0.448),
      Math.max(side * 0.415, side * 0.448),
      0.034,
      0.016,
      side * 0.016,
      H_AMBER,
      H_AMBER_DARK,
      H_SEAM,
    );
  }

  // 4. Heavy flanking armored cheek plates framing stern bay and bow catapult
  for (const side of [-1, 1]) {
    // Stern engine pod housing
    drawHumanBevelPoly(
      ctx,
      mirrorY(
        [
          [-0.91, 0.2],
          [-0.54, 0.2],
          [-0.52, 0.45],
          [-0.91, 0.43],
        ],
        side,
      ),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.0055,
    );

    // Sweeping forward armored bow flank deck
    drawHumanBevelPoly(
      ctx,
      mirrorY(
        [
          [0.08, 0.13],
          [0.84, 0.125],
          [0.91, 0.16],
          [0.88, 0.275],
          [0.7, 0.38],
          [0.42, 0.435],
          [0.08, 0.415],
        ],
        side,
      ),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.0055,
    );

    // Hazard stripe rails edging the bow axial catapult slot
    drawHazardStripeRect(
      ctx,
      mirrorY(
        [
          [0.14, 0.125],
          [0.82, 0.125],
          [0.82, 0.155],
          [0.14, 0.155],
        ],
        side,
      ),
      s,
      0.14,
      0.82,
      Math.min(side * 0.125, side * 0.155),
      Math.max(side * 0.125, side * 0.155),
      0.036,
      0.017,
      side * 0.016,
      H_AMBER,
      H_AMBER_DARK,
      H_SEAM,
    );

    if (showMicro) {
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.4, s * 0.004);
      for (const sx of [0.22, 0.48, 0.68]) {
        strokeLine(ctx, sx, side * 0.16, sx + 0.03, side * 0.38, s);
      }
      strokeLine(ctx, -0.76, side * 0.21, -0.76, side * 0.43, s);
      strokeLine(ctx, -0.64, side * 0.21, -0.64, side * 0.44, s);
      drawRivetRow(ctx, 0.26, side * 0.28, 0.72, side * 0.25, 6, s, H_BEVEL_HI);
    }

    // Circular armored turret pads matching mounted PD positions
    drawCarrierTurretPad(ctx, -0.35, side * 0.28, 0.048, s);
    drawCarrierTurretPad(ctx, 0.28, side * 0.315, 0.056, s);
  }

  // 5. STERN AXIAL "IN" LANDING BAY MOUTH (pronounced warm amber-orange bay)
  ctx.save();
  const bayPts: readonly Point[] = [
    [-0.91, -0.19],
    [-0.54, -0.16],
    [-0.54, 0.16],
    [-0.91, 0.19],
  ];
  tracePoly(ctx, bayPts, s);
  ctx.fillStyle = H_TRENCH;
  ctx.fill();

  // Warm amber interior deck wash growing brighter toward the inner hangar doors
  const bayGrad = ctx.createLinearGradient(-0.91 * s, 0, -0.54 * s, 0);
  bayGrad.addColorStop(0, "rgba(245, 158, 11, 0.16)");
  bayGrad.addColorStop(0.42, "rgba(245, 158, 11, 0.52)");
  bayGrad.addColorStop(0.84, "rgba(251, 146, 60, 0.92)");
  bayGrad.addColorStop(1, H_BAY_WARM);
  tracePoly(ctx, bayPts, s);
  ctx.fillStyle = bayGrad;
  ctx.fill();

  // Subtle recessed inner floor glow bar
  drawGlowSlit(
    ctx,
    [
      [-0.56, -0.13],
      [-0.56, 0.13],
    ],
    s,
    0.022,
    "rgba(245, 158, 11, 0.45)",
    "rgba(251, 146, 60, 0.92)",
    H_BAY_WARM,
  );

  // Inner landing bay lip framing with hazard warning stripes
  for (const side of [-1, 1]) {
    drawHazardStripeRect(
      ctx,
      mirrorY(
        [
          [-0.86, 0.155],
          [-0.58, 0.138],
          [-0.58, 0.165],
          [-0.86, 0.184],
        ],
        side,
      ),
      s,
      -0.86,
      -0.58,
      Math.min(side * 0.138, side * 0.184),
      Math.max(side * 0.138, side * 0.184),
      0.036,
      0.017,
      side * 0.014,
      H_AMBER,
      H_AMBER_DARK,
      H_SEAM,
    );
  }
  if (showMicro) {
    ctx.strokeStyle = "rgba(255, 237, 213, 0.55)";
    ctx.lineWidth = Math.max(0.45, s * 0.0042);
    strokeLine(ctx, -0.82, -0.11, -0.58, -0.09, s);
    strokeLine(ctx, -0.82, 0.11, -0.58, 0.09, s);
  }
  tracePoly(ctx, bayPts, s);
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.65, s * 0.006);
  ctx.stroke();
  ctx.restore();

  // Warm amber outer threshold beacon ticks at stern opening
  for (const side of [-1, 1]) {
    ctx.fillStyle = H_BAY_AMBER;
    ctx.fillRect(-0.905 * s, (side * 0.175 - 0.012) * s, 0.035 * s, 0.024 * s);
  }

  // 6. BOW AXIAL "OUT" CATAPULT LAUNCH SLOT (pronounced cyan trough + lit chevrons)
  const slotPts: readonly Point[] = [
    [0.06, -0.112],
    [0.88, -0.095],
    [0.88, 0.095],
    [0.06, 0.112],
  ];
  tracePoly(ctx, slotPts, s);
  ctx.fillStyle = H_TRENCH;
  ctx.fill();

  // Inner bright cyan catapult launch throat wash
  const slotGrad = ctx.createLinearGradient(0.06 * s, 0, 0.88 * s, 0);
  slotGrad.addColorStop(0, H_CYAN_CORE);
  slotGrad.addColorStop(0.24, "rgba(56, 189, 248, 0.82)");
  slotGrad.addColorStop(0.65, "rgba(14, 165, 233, 0.34)");
  slotGrad.addColorStop(1, "rgba(14, 165, 233, 0.08)");
  tracePoly(ctx, slotPts, s);
  ctx.fillStyle = slotGrad;
  ctx.fill();

  // Crisp inner launch bay exit glow bar
  drawGlowSlit(
    ctx,
    [
      [0.095, -0.085],
      [0.095, 0.085],
    ],
    s,
    0.022,
    "rgba(56, 189, 248, 0.48)",
    "rgba(56, 189, 248, 0.94)",
    H_CYAN_CORE,
  );

  // Five crisp lit cyan forward-pointing chevrons (`>>>>>`) along axial catapult
  for (let i = 0; i < 5; i++) {
    const cx = 0.24 + i * 0.125;
    drawChevron(
      ctx,
      cx,
      0,
      0.044,
      0.056,
      s,
      "rgba(56, 189, 248, 0.38)",
      "rgba(56, 189, 248, 0.92)",
      H_CYAN_CORE,
      0.012,
    );
  }

  // Forward catapult slot side guide rails
  ctx.strokeStyle = H_STEEL_TOP;
  ctx.lineWidth = Math.max(0.55, s * 0.0055);
  strokeLine(ctx, 0.08, -0.105, 0.88, -0.088, s);
  strokeLine(ctx, 0.08, 0.105, 0.88, 0.088, s);

  tracePoly(ctx, slotPts, s);
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.65, s * 0.006);
  ctx.stroke();

  // 7. Raised hexagonal/octagonal armored island bridge superstructure amidships
  drawHumanBevelPoly(
    ctx,
    [
      [-0.5, -0.12],
      [-0.36, -0.22],
      [-0.08, -0.22],
      [0.08, -0.13],
      [0.08, 0.13],
      [-0.08, 0.22],
      [-0.36, 0.22],
      [-0.5, 0.12],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_MID,
    0.006,
  );
  // Secondary raised deck tier
  drawHumanBevelPoly(
    ctx,
    [
      [-0.42, -0.08],
      [-0.31, -0.145],
      [-0.1, -0.145],
      [0.01, -0.08],
      [0.01, 0.08],
      [-0.1, 0.145],
      [-0.31, 0.145],
      [-0.42, 0.08],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_LO,
    0.005,
  );
  // Top armor cap with crisp seam
  drawHumanBevelPoly(
    ctx,
    [
      [-0.32, -0.075],
      [-0.12, -0.075],
      [-0.08, 0],
      [-0.12, 0.075],
      [-0.32, 0.075],
      [-0.36, 0],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_MID,
    0.0045,
  );
  // Faint cyan bridge visor & aft nav marker
  drawGlowSlit(
    ctx,
    [
      [-0.095, -0.045],
      [-0.095, 0.045],
    ],
    s,
    0.01,
    "rgba(56, 189, 248, 0.28)",
    "rgba(56, 189, 248, 0.85)",
    H_CYAN_CORE,
  );
  ctx.fillStyle = H_CYAN;
  ctx.fillRect(-0.46 * s, -0.016 * s, 0.02 * s, 0.032 * s);
}

// ═════════════════════════════════════════════════════════════════════════════
// ALIEN FLEET CARRIER (Bulbous-Curved Obsidian Monolith, team === 1)
// Concept: carrier_tender_concept_sheet_v2.jpg (TOP RIGHT)
// ═════════════════════════════════════════════════════════════════════════════

const A_OBS_TOP = "#3b414d";
const A_OBS_HI = "#2b303a";
const A_OBS_MID = "#1e222b";
const A_OBS_DEEP = "#11141a";
const A_TRENCH = "#090a0e";
const A_SEAM = "rgba(3, 4, 7, 0.94)";
const A_BRONZE = "#6e5a44";
const A_BRONZE_DARK = "#3d3124";
const A_RIM = "rgba(180, 192, 210, 0.2)";
const A_MAGENTA = "#f43f5e";
const A_MAGENTA_CORE = "#ffe0ec";
const A_IN_CORE = "#fed7aa";

const A_CARRIER_DECK_UPPER: readonly Point[] = [
  [-0.86, 0.0],
  [-0.88, 0.16],
  [-0.82, 0.31],
  [-0.64, 0.44],
  [-0.36, 0.56],
  [-0.02, 0.62],
  [0.28, 0.58],
  [0.54, 0.48],
  [0.74, 0.34],
  [0.88, 0.18],
  [0.92, 0.0],
];

export const ALIEN_CARRIER_DECK_POLYGONS: readonly (readonly Point[])[] = [
  expandSymmetricPoly(A_CARRIER_DECK_UPPER),
];

function traceSmoothAlienHull(ctx: CanvasRenderingContext2D, s: number): void {
  ctx.beginPath();
  ctx.moveTo(0.92 * s, 0);
  // Starboard sweeping bulbous carapace
  ctx.bezierCurveTo(0.89 * s, 0.26 * s, 0.62 * s, 0.56 * s, 0.18 * s, 0.62 * s);
  ctx.bezierCurveTo(-0.26 * s, 0.64 * s, -0.68 * s, 0.48 * s, -0.85 * s, 0.29 * s);
  ctx.lineTo(-0.88 * s, 0.16 * s);
  ctx.lineTo(-0.86 * s, -0.16 * s);
  ctx.lineTo(-0.85 * s, -0.29 * s);
  // Port sweeping bulbous carapace
  ctx.bezierCurveTo(-0.68 * s, -0.48 * s, -0.26 * s, -0.64 * s, 0.18 * s, -0.62 * s);
  ctx.bezierCurveTo(0.62 * s, -0.56 * s, 0.89 * s, -0.26 * s, 0.92 * s, 0);
  ctx.closePath();
}

export function drawAlienCarrierHull(ctx: CanvasRenderingContext2D, s: number): void {
  const showMicro = s >= 28;

  // 1. Compact recessed dark-amber/crimson stern vents
  for (const side of [-1, 1]) {
    const yc = side * 0.21;
    drawRecessedThrusterPlume(
      ctx,
      -0.88,
      yc,
      0.16,
      0.044,
      s,
      "#ffe3cc",
      "255, 88, 72",
      "170, 26, 38",
    );
    ctx.fillStyle = A_OBS_DEEP;
    ctx.strokeStyle = A_SEAM;
    ctx.lineWidth = Math.max(0.5, s * 0.005);
    ctx.fillRect(-0.89 * s, (yc - 0.046) * s, 0.08 * s, 0.092 * s);
    ctx.strokeRect(-0.89 * s, (yc - 0.046) * s, 0.08 * s, 0.092 * s);
    ctx.fillStyle = A_MAGENTA;
    ctx.fillRect(-0.885 * s, (yc - 0.032) * s, 0.014 * s, 0.064 * s);
  }

  // 2. Massive wide-bellied bulbous-curved obsidian monolith body
  const hullGrad = ctx.createLinearGradient(0, -0.64 * s, 0, 0.64 * s);
  hullGrad.addColorStop(0, A_OBS_TOP);
  hullGrad.addColorStop(0.28, A_OBS_HI);
  hullGrad.addColorStop(0.68, A_OBS_MID);
  hullGrad.addColorStop(1, A_OBS_DEEP);
  traceSmoothAlienHull(ctx, s);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.95, s * 0.0095);
  ctx.stroke();

  if (s <= 36) {
    ctx.strokeStyle = "rgba(244, 63, 94, 0.52)";
    ctx.lineWidth = Math.max(0.6, s * 0.012);
    ctx.stroke();
  }

  // 3. Sweeping side hangar pouches & bronze/graphite curved structural ribs
  for (const side of [-1, 1]) {
    // Outer sweeping curved rib ridge framing the bulbous pouch
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-0.74 * s, side * 0.25 * s);
    ctx.bezierCurveTo(
      -0.46 * s,
      side * 0.44 * s,
      -0.02 * s,
      side * 0.52 * s,
      0.42 * s,
      side * 0.44 * s,
    );
    ctx.bezierCurveTo(
      0.66 * s,
      side * 0.36 * s,
      0.78 * s,
      side * 0.22 * s,
      0.86 * s,
      side * 0.09 * s,
    );
    ctx.strokeStyle = A_BRONZE;
    ctx.lineWidth = Math.max(0.9, s * 0.014);
    ctx.stroke();
    ctx.strokeStyle = A_SEAM;
    ctx.lineWidth = Math.max(0.45, s * 0.0045);
    ctx.stroke();
    ctx.restore();

    // Inner curved graphite rib tracing along the spine flank
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-0.72 * s, side * 0.14 * s);
    ctx.bezierCurveTo(
      -0.36 * s,
      side * 0.24 * s,
      0.16 * s,
      side * 0.24 * s,
      0.64 * s,
      side * 0.14 * s,
    );
    ctx.strokeStyle = A_BRONZE_DARK;
    ctx.lineWidth = Math.max(0.8, s * 0.012);
    ctx.stroke();
    ctx.restore();

    // 4. LATERAL "IN" DOCKING BAYS (warm amber-red recessed bays, slightly aft on both sides)
    const inBayPts: readonly Point[] = mirrorY(
      [
        [-0.44, 0.32],
        [-0.02, 0.32],
        [0.02, 0.53],
        [-0.38, 0.54],
      ],
      side,
    );
    tracePoly(ctx, inBayPts, s);
    ctx.fillStyle = A_TRENCH;
    ctx.fill();

    // Warm amber-red inner pocket glow (brightest deep near the spine)
    const inGrad = ctx.createLinearGradient(0, side * 0.3 * s, 0, side * 0.55 * s);
    inGrad.addColorStop(0, A_IN_CORE);
    inGrad.addColorStop(0.28, "rgba(249, 115, 22, 0.88)");
    inGrad.addColorStop(0.7, "rgba(220, 38, 38, 0.45)");
    inGrad.addColorStop(1, "rgba(127, 29, 29, 0.14)");
    tracePoly(ctx, inBayPts, s);
    ctx.fillStyle = inGrad;
    ctx.fill();

    // Vertical structural ribs spanning the amber-red docking bay mouth
    ctx.strokeStyle = A_OBS_MID;
    ctx.lineWidth = Math.max(0.9, s * 0.02);
    for (const rx of [-0.31, -0.19, -0.07]) {
      strokeLine(ctx, rx, side * 0.315, rx + 0.018, side * 0.535, s);
    }
    if (showMicro) {
      drawGlowSlit(
        ctx,
        [
          [-0.38, side * 0.345],
          [-0.05, side * 0.345],
        ],
        s,
        0.013,
        "rgba(249, 115, 22, 0.36)",
        "rgba(249, 115, 22, 0.85)",
        A_IN_CORE,
      );
    }

    tracePoly(ctx, inBayPts, s);
    ctx.strokeStyle = A_BRONZE;
    ctx.lineWidth = Math.max(0.65, s * 0.0075);
    ctx.stroke();

    // 5. FORWARD-ANGLED LATERAL "OUT" LAUNCH GATES (pronounced crimson-magenta w/ lit chevrons)
    const outGatePts: readonly Point[] = mirrorY(
      [
        [0.12, 0.21],
        [0.32, 0.19],
        [0.58, 0.44],
        [0.36, 0.49],
      ],
      side,
    );
    tracePoly(ctx, outGatePts, s);
    ctx.fillStyle = A_TRENCH;
    ctx.fill();

    // Luminous crimson-magenta launch ramp wash
    const outGrad = ctx.createLinearGradient(0.2 * s, side * 0.22 * s, 0.52 * s, side * 0.46 * s);
    outGrad.addColorStop(0, "rgba(255, 224, 236, 0.92)");
    outGrad.addColorStop(0.28, "rgba(244, 63, 94, 0.82)");
    outGrad.addColorStop(0.75, "rgba(219, 39, 119, 0.34)");
    outGrad.addColorStop(1, "rgba(131, 24, 67, 0.08)");
    tracePoly(ctx, outGatePts, s);
    ctx.fillStyle = outGrad;
    ctx.fill();

    // Four crisp forward-outward pointing crimson-magenta chevron guide lights along each gate
    const gateDirX = 0.26;
    const gateDirY = side * 0.26;
    const gLen = Math.hypot(gateDirX, gateDirY);
    const ux = gateDirX / gLen;
    const uy = gateDirY / gLen;
    const px = -uy;
    const py = ux;

    for (let i = 0; i < 4; i++) {
      const t = 0.2 + i * 0.2;
      const cx = 0.18 + gateDirX * t * 1.15;
      const cy = side * 0.22 + gateDirY * t * 1.15;
      const chevronPts: readonly Point[] = [
        [cx - ux * 0.028 + px * 0.056, cy - uy * 0.028 + py * 0.056],
        [cx + ux * 0.032, cy + uy * 0.032],
        [cx - ux * 0.028 - px * 0.056, cy - uy * 0.028 - py * 0.056],
      ];
      drawGlowSlit(
        ctx,
        chevronPts,
        s,
        0.012,
        "rgba(236, 72, 153, 0.42)",
        "rgba(244, 63, 94, 0.94)",
        A_MAGENTA_CORE,
      );
    }

    tracePoly(ctx, outGatePts, s);
    ctx.strokeStyle = A_BRONZE;
    ctx.lineWidth = Math.max(0.65, s * 0.007);
    ctx.stroke();

    if (showMicro) {
      ctx.strokeStyle = A_RIM;
      ctx.lineWidth = Math.max(0.35, s * 0.0038);
      strokeLine(ctx, 0.56, side * 0.12, 0.82, side * 0.1, s);
    }
  }

  // 6. Raised sculpted central obsidian carapace running bow-to-stern
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0.88 * s, 0);
  ctx.bezierCurveTo(0.76 * s, 0.11 * s, 0.46 * s, 0.15 * s, 0.12 * s, 0.145 * s);
  ctx.bezierCurveTo(-0.24 * s, 0.19 * s, -0.58 * s, 0.16 * s, -0.78 * s, 0.08 * s);
  ctx.lineTo(-0.78 * s, -0.08 * s);
  ctx.bezierCurveTo(-0.58 * s, -0.16 * s, -0.24 * s, -0.19 * s, 0.12 * s, -0.145 * s);
  ctx.bezierCurveTo(0.46 * s, -0.15 * s, 0.76 * s, -0.11 * s, 0.88 * s, 0);
  ctx.closePath();

  const spineGrad = ctx.createLinearGradient(0, -0.18 * s, 0, 0.18 * s);
  spineGrad.addColorStop(0, A_OBS_TOP);
  spineGrad.addColorStop(0.45, A_OBS_HI);
  spineGrad.addColorStop(1, A_OBS_DEEP);
  ctx.fillStyle = spineGrad;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.75, s * 0.0075);
  ctx.stroke();

  // Inner sculpted ridge dome on the command carapace
  ctx.beginPath();
  ctx.moveTo(0.44 * s, 0);
  ctx.bezierCurveTo(0.26 * s, 0.095 * s, -0.08 * s, 0.13 * s, -0.34 * s, 0.075 * s);
  ctx.lineTo(-0.34 * s, -0.075 * s);
  ctx.bezierCurveTo(-0.08 * s, -0.13 * s, 0.26 * s, -0.095 * s, 0.44 * s, 0);
  ctx.closePath();
  const domeGrad = ctx.createLinearGradient(0, -0.1 * s, 0, 0.1 * s);
  domeGrad.addColorStop(0, "#474f5e");
  domeGrad.addColorStop(0.5, A_OBS_HI);
  domeGrad.addColorStop(1, A_OBS_DEEP);
  ctx.fillStyle = domeGrad;
  ctx.fill();
  ctx.strokeStyle = A_BRONZE_DARK;
  ctx.lineWidth = Math.max(0.5, s * 0.005);
  ctx.stroke();

  if (showMicro) {
    ctx.strokeStyle = A_BRONZE;
    ctx.lineWidth = Math.max(0.35, s * 0.0038);
    strokeLine(ctx, 0.48, -0.06, 0.8, -0.03, s);
    strokeLine(ctx, 0.48, 0.06, 0.8, 0.03, s);
    strokeLine(ctx, -0.7, -0.04, -0.38, -0.055, s);
    strokeLine(ctx, -0.7, 0.04, -0.38, 0.055, s);
  }
  ctx.restore();

  // Subtle crimson-magenta spine sensor pip
  ctx.fillStyle = A_MAGENTA;
  ctx.beginPath();
  ctx.ellipse(0.68 * s, 0, 0.038 * s, 0.015 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = A_MAGENTA_CORE;
  ctx.beginPath();
  ctx.ellipse(0.68 * s, 0, 0.02 * s, 0.007 * s, 0, 0, Math.PI * 2);
  ctx.fill();
}
