// High-detail procedural Canvas 2D hull renderer for both faction variants
// of the Frigate / Destroyer (Human Armored Catamaran Destroyer & Alien Forked Obsidian-Crimson Frigate).
// Concept reference: frigate_destroyer_sheet_1798248616315.jpg (Human LEFT, Alien RIGHT).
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
  const r = Math.max(0.45, s * 0.0046);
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

  const core = ctx.createLinearGradient(x0, yc, x0 - len * 0.5, yc);
  core.addColorStop(0, coreColor);
  core.addColorStop(0.5, `rgba(${midRgb}, 0.6)`);
  core.addColorStop(1, `rgba(${outerRgb}, 0)`);
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.moveTo(x0, yc - hh * 0.36);
  ctx.quadraticCurveTo(x0 - len * 0.24, yc - hh * 0.16, x0 - len * 0.5, yc);
  ctx.quadraticCurveTo(x0 - len * 0.24, yc + hh * 0.16, x0, yc + hh * 0.36);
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
  ctx.lineWidth = Math.max(0.45, s * 0.0055);
  ctx.stroke();
}

function scaleDeckPolygons(polys: ReadonlyArray<readonly Point[]>, size: number): HullPolygon[] {
  return polys.map((poly) => poly.map(([x, y]): HullPoint => [x * size, y * size]));
}

// ── Public Entry Points ──────────────────────────────────────────────────────

export function drawFrigateHull(ctx: CanvasRenderingContext2D, ship: ShipState): void {
  const s = ship.size;
  ctx.save();
  if (ship.team === 1) {
    drawAlienFrigateHull(ctx, s);
  } else {
    drawHumanFrigateHull(ctx, s);
  }
  ctx.restore();
}

export function getHumanFrigateDeckPolygons(size = 78): HullPolygon[] {
  return scaleDeckPolygons(HUMAN_FRIGATE_DECK_POLYGONS, size);
}

export function getAlienFrigateDeckPolygons(size = 74): HullPolygon[] {
  return scaleDeckPolygons(ALIEN_FRIGATE_DECK_POLYGONS, size);
}

// ═════════════════════════════════════════════════════════════════════════════
// HUMAN FRIGATE / DESTROYER (Elongated Boxy-Armored Catamaran Slab, team === 0)
// Concept: frigate_destroyer_sheet_1798248616315.jpg (LEFT ship)
// Canonical mount pads:
//   - Central twin rail turret: (-0.02 * s, 0)
//   - Port / Starboard 2x4 VLS pods: (-0.16 * s, ±0.30 * s)
//   - Aft bridge citadel: (-0.42 * s, 0)
// ═════════════════════════════════════════════════════════════════════════════

const H_STEEL_TOP = "#848f9a";
const H_STEEL_HI = "#6a7480";
const H_STEEL_MID = "#4f5863";
const H_STEEL_LO = "#373e47";
const H_STEEL_DEEP = "#22272e";
const H_TRENCH = "#12161c";
const H_SEAM = "rgba(7, 10, 15, 0.92)";
const H_BEVEL_HI = "rgba(222, 234, 246, 0.34)";
const H_BEVEL_SOFT = "rgba(186, 198, 212, 0.2)";
const H_AMBER = "#c88725";
const H_AMBER_HI = "#e3a43a";
const H_AMBER_DARK = "#231c13";
const H_CYAN = "#38bdf8";
const H_CYAN_CORE = "#e6faff";

// Canonical hoisted Human Frigate hull silhouette (symmetric around Y=0, +X bow right)
const H_DECK_UPPER: readonly Point[] = [
  [-0.86, 0.0],
  [-0.86, 0.14],
  [-0.84, 0.17],
  [-0.84, 0.29],
  [-0.78, 0.31],
  [-0.68, 0.31],
  [-0.61, 0.37],
  [-0.56, 0.37],
  [-0.53, 0.44],
  [-0.27, 0.44],
  [-0.24, 0.38],
  [-0.04, 0.38],
  [0.02, 0.29],
  [0.34, 0.29],
  [0.44, 0.31],
  [0.72, 0.27],
  [0.92, 0.22],
  [0.94, 0.18],
  [0.92, 0.11],
  [0.54, 0.11],
  [0.5, 0.09],
  [0.5, 0.0],
];

export const HUMAN_FRIGATE_DECK_POLYGONS: readonly (readonly Point[])[] = [
  expandSymmetricPoly(H_DECK_UPPER),
];

const H_SHOULDER_UPPER: readonly Point[] = [
  [-0.6, 0.18],
  [-0.56, 0.37],
  [-0.53, 0.44],
  [-0.27, 0.44],
  [-0.24, 0.37],
  [-0.22, 0.18],
];

const H_VLS_POD_UPPER: readonly Point[] = [
  [-0.25, 0.21],
  [-0.25, 0.375],
  [-0.06, 0.375],
  [-0.06, 0.21],
];

const H_PRONG_UPPER: readonly Point[] = [
  [0.34, 0.125],
  [0.44, 0.3],
  [0.72, 0.265],
  [0.92, 0.215],
  [0.935, 0.175],
  [0.92, 0.115],
  [0.54, 0.115],
];

const H_MID_WAIST_UPPER: readonly Point[] = [
  [-0.06, 0.15],
  [-0.06, 0.275],
  [0.38, 0.275],
  [0.46, 0.295],
  [0.56, 0.15],
];

function drawHumanBevelPoly(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  topCol: string,
  botCol: string,
  lineScale = 0.0075,
  highlightTopEdge = true,
): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const g = ctx.createLinearGradient(-0.15 * s, minY * s, 0.15 * s, maxY * s);
  g.addColorStop(0, topCol);
  g.addColorStop(1, botCol);
  tracePoly(ctx, pts, s);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.65, s * lineScale);
  ctx.lineJoin = "bevel";
  ctx.stroke();

  if (highlightTopEdge && s >= 20 && pts.length >= 2) {
    ctx.strokeStyle = H_BEVEL_HI;
    ctx.lineWidth = Math.max(0.4, s * lineScale * 0.52);
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
    ctx.lineTo(pts[1][0] * s, pts[1][1] * s);
    ctx.stroke();
  }
}

function drawVlsPod2x4(
  ctx: CanvasRenderingContext2D,
  xLeft: number,
  xRight: number,
  yInner: number,
  yOuter: number,
  side: number,
  s: number,
): void {
  const y0 = Math.min(yInner * side, yOuter * side);
  const y1 = Math.max(yInner * side, yOuter * side);
  const w = xRight - xLeft;
  const h = y1 - y0;

  // Raised beveled armored housing frame
  const podPts: Point[] = [
    [xLeft, y0],
    [xRight, y0],
    [xRight, y1],
    [xLeft, y1],
  ];
  drawHumanBevelPoly(ctx, podPts, s, H_STEEL_TOP, H_STEEL_LO, 0.0065, false);

  // Dark recessed missile launch bay well
  const padX = w * 0.1;
  const padY = h * 0.12;
  ctx.fillStyle = H_TRENCH;
  ctx.fillRect((xLeft + padX) * s, (y0 + padY) * s, (w - padX * 2) * s, (h - padY * 2) * s);
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.45, s * 0.005);
  ctx.strokeRect((xLeft + padX) * s, (y0 + padY) * s, (w - padX * 2) * s, (h - padY * 2) * s);

  // 2x4 grid of circular VLS silo hatches with crisp metallic rims
  const cols = 4;
  const rows = 2;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;
  const cellW = innerW / cols;
  const cellH = innerH / rows;
  const r = Math.min(cellW, cellH) * 0.38;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cx = (xLeft + padX + (col + 0.5) * cellW) * s;
      const cy = (y0 + padY + (row + 0.5) * cellH) * s;

      // Outer silo collar rim
      ctx.fillStyle = "#8a94a0";
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.12 * s, 0, Math.PI * 2);
      ctx.fill();

      // Dark silo cap
      ctx.fillStyle = "#161b22";
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.8 * s, 0, Math.PI * 2);
      ctx.fill();

      // Subtle inner specular highlight
      if (s >= 28) {
        ctx.fillStyle = "#48525e";
        ctx.beginPath();
        ctx.arc(cx - r * 0.14 * s, cy - r * 0.14 * s, r * 0.34 * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

export function drawHumanFrigateHull(ctx: CanvasRenderingContext2D, s: number): void {
  const showMicro = s >= 24;

  // 1. Twin heavy rear engine nozzles with glowing cyan exhaust plumes
  for (const side of [-1, 1]) {
    const yc = side * 0.22;
    drawRecessedThrusterPlume(
      ctx,
      -0.91,
      yc,
      0.28,
      0.068,
      s,
      H_CYAN_CORE,
      "56, 189, 248",
      "14, 165, 233",
    );

    const bellGrad = ctx.createLinearGradient(0, (yc - 0.082) * s, 0, (yc + 0.082) * s);
    bellGrad.addColorStop(0, H_STEEL_HI);
    bellGrad.addColorStop(0.5, "#2b323b");
    bellGrad.addColorStop(1, "#14191f");
    ctx.fillStyle = bellGrad;
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.6, s * 0.0075);
    ctx.beginPath();
    ctx.moveTo(-0.92 * s, (yc - 0.062) * s);
    ctx.lineTo(-0.82 * s, (yc - 0.082) * s);
    ctx.lineTo(-0.82 * s, (yc + 0.082) * s);
    ctx.lineTo(-0.92 * s, (yc + 0.062) * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Glowing cyan nozzle rim throat
    ctx.fillStyle = "rgba(125, 211, 252, 0.9)";
    ctx.fillRect(-0.92 * s, (yc - 0.048) * s, 0.018 * s, 0.096 * s);

    if (showMicro) {
      ctx.strokeStyle = H_BEVEL_SOFT;
      ctx.lineWidth = Math.max(0.35, s * 0.0045);
      strokeLine(ctx, -0.875, yc - 0.068, -0.875, yc + 0.068, s);
    }
  }

  // 2. Main brutalist catamaran slab hull (matches HUMAN_FRIGATE_DECK_POLYGONS)
  const hullGrad = ctx.createLinearGradient(0, -0.44 * s, 0, 0.44 * s);
  hullGrad.addColorStop(0, H_STEEL_TOP);
  hullGrad.addColorStop(0.28, H_STEEL_HI);
  hullGrad.addColorStop(0.68, H_STEEL_MID);
  hullGrad.addColorStop(1, H_STEEL_LO);
  tracePoly(ctx, HUMAN_FRIGATE_DECK_POLYGONS[0], s);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.95, s * 0.012);
  ctx.lineJoin = "bevel";
  ctx.stroke();

  if (s <= 30) {
    ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
    ctx.lineWidth = Math.max(0.6, s * 0.016);
    ctx.stroke();
  }

  // 3. Recessed central bow notch inner bulkhead & armored ram core
  ctx.fillStyle = H_TRENCH;
  ctx.fillRect(0.42 * s, -0.125 * s, 0.28 * s, 0.25 * s);
  drawHumanBevelPoly(
    ctx,
    [
      [0.36, -0.115],
      [0.64, -0.105],
      [0.7, -0.065],
      [0.7, 0.065],
      [0.64, 0.105],
      [0.36, 0.115],
    ],
    s,
    H_STEEL_HI,
    H_STEEL_LO,
    0.0065,
  );
  if (showMicro) {
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.4, s * 0.005);
    strokeLine(ctx, 0.54, -0.105, 0.54, 0.105, s);
    strokeLine(ctx, 0.44, -0.065, 0.65, -0.065, s);
    strokeLine(ctx, 0.44, 0.065, 0.65, 0.065, s);
    ctx.strokeStyle = H_BEVEL_HI;
    ctx.lineWidth = Math.max(0.35, s * 0.004);
    strokeLine(ctx, 0.56, -0.055, 0.67, -0.055, s);
  }

  // 4. Rear engine nacelle cowlings & aft central armored deck
  drawHumanBevelPoly(
    ctx,
    [
      [-0.86, -0.14],
      [-0.56, -0.14],
      [-0.56, 0.14],
      [-0.86, 0.14],
    ],
    s,
    H_STEEL_HI,
    H_STEEL_LO,
    0.007,
  );

  // Twin aft capacitor/cargo crates on central stern deck
  for (const side of [-1, 1]) {
    for (let cx = -0.78; cx <= -0.68; cx += 0.085) {
      drawHumanBevelPoly(
        ctx,
        [
          [cx, side * 0.03],
          [cx + 0.065, side * 0.03],
          [cx + 0.065, side * 0.1],
          [cx, side * 0.1],
        ],
        s,
        H_STEEL_TOP,
        H_STEEL_LO,
        0.005,
        false,
      );
    }
  }

  for (const side of [-1, 1]) {
    drawHumanBevelPoly(
      ctx,
      mirrorY(
        [
          [-0.84, 0.155],
          [-0.56, 0.155],
          [-0.56, 0.3],
          [-0.84, 0.285],
        ],
        side,
      ),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.007,
    );

    // Subtle glowing cyan coolant radiator vent panel on aft nacelle
    ctx.fillStyle = H_TRENCH;
    ctx.fillRect(-0.81 * s, (side < 0 ? -0.255 : 0.215) * s, 0.1 * s, 0.04 * s);
    ctx.fillStyle = "rgba(56, 189, 248, 0.55)";
    ctx.fillRect(-0.79 * s, (side < 0 ? -0.245 : 0.225) * s, 0.055 * s, 0.02 * s);
  }

  // 5. Wide rear armored shoulder sponsons with ochre-yellow caution stripes
  for (const side of [-1, 1]) {
    drawHumanBevelPoly(
      ctx,
      mirrorY(H_SHOULDER_UPPER, side),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.008,
    );

    // Recessed shoulder caution stripe band (vertical chevron band)
    const hzAft = mirrorY(
      [
        [-0.49, 0.25],
        [-0.42, 0.25],
        [-0.42, 0.42],
        [-0.49, 0.42],
      ],
      side,
    );
    drawHazardStripeRect(
      ctx,
      hzAft,
      s,
      -0.49,
      -0.42,
      Math.min(side * 0.25, side * 0.42),
      Math.max(side * 0.25, side * 0.42),
      0.032,
      0.015,
      side * 0.02,
      H_AMBER,
      H_AMBER_DARK,
      H_SEAM,
    );

    // Secondary outer corner caution tick
    drawHazardStripeRect(
      ctx,
      mirrorY(
        [
          [-0.33, 0.34],
          [-0.28, 0.34],
          [-0.28, 0.42],
          [-0.33, 0.42],
        ],
        side,
      ),
      s,
      -0.33,
      -0.28,
      Math.min(side * 0.34, side * 0.42),
      Math.max(side * 0.34, side * 0.42),
      0.026,
      0.012,
      side * 0.014,
      H_AMBER_HI,
      H_AMBER_DARK,
      H_SEAM,
    );

    if (showMicro) {
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.42, s * 0.005);
      strokeLine(ctx, -0.53, side * 0.41, -0.27, side * 0.41, s);
      drawRivetRow(ctx, -0.52, side * 0.36, -0.35, side * 0.36, 4, s, H_BEVEL_HI);
    }
  }

  // 6. Midship waist flank armor & triple auxiliary side pods with brass end caps
  for (const side of [-1, 1]) {
    drawHumanBevelPoly(
      ctx,
      mirrorY(H_MID_WAIST_UPPER, side),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.0075,
    );

    // Horizontal ochre-yellow hazard strip inboard of side pods
    const hzMid = mirrorY(
      [
        [0.04, 0.21],
        [0.29, 0.21],
        [0.29, 0.245],
        [0.04, 0.245],
      ],
      side,
    );
    drawHazardStripeRect(
      ctx,
      hzMid,
      s,
      0.04,
      0.29,
      Math.min(side * 0.21, side * 0.245),
      Math.max(side * 0.21, side * 0.245),
      0.028,
      0.013,
      side * 0.016,
      H_AMBER_HI,
      H_AMBER_DARK,
      H_SEAM,
    );

    // Three protruding auxiliary side pods along flank waist
    for (const px of [0.06, 0.145, 0.23]) {
      const yPod0 = Math.min(side * 0.26, side * 0.315);
      const yPod1 = Math.max(side * 0.26, side * 0.315);
      ctx.fillStyle = H_STEEL_DEEP;
      ctx.fillRect(px * s, yPod0 * s, 0.056 * s, (yPod1 - yPod0) * s);
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.4, s * 0.0048);
      ctx.strokeRect(px * s, yPod0 * s, 0.056 * s, (yPod1 - yPod0) * s);
      // Ochre-brass end cap
      ctx.fillStyle = H_AMBER;
      ctx.fillRect((px + 0.008) * s, (side < 0 ? -0.31 : 0.292) * s, 0.04 * s, 0.018 * s);
    }
  }

  // 7. Twin forward catamaran prongs with beveled armor plates
  for (const side of [-1, 1]) {
    drawHumanBevelPoly(
      ctx,
      mirrorY(H_PRONG_UPPER, side),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.0085,
    );

    // Inner longitudinal armor bevel plate along prong
    drawHumanBevelPoly(
      ctx,
      mirrorY(
        [
          [0.44, 0.145],
          [0.86, 0.135],
          [0.9, 0.165],
          [0.86, 0.195],
          [0.44, 0.23],
        ],
        side,
      ),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.006,
    );

    if (showMicro) {
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.42, s * 0.005);
      strokeLine(ctx, 0.56, side * 0.125, 0.58, side * 0.28, s);
      strokeLine(ctx, 0.74, side * 0.125, 0.76, side * 0.255, s);
      drawRivetRow(ctx, 0.48, side * 0.245, 0.84, side * 0.205, 5, s, H_BEVEL_HI);
    }
  }

  // 8. Recessed side 2x4 VLS missile/torpedo launch bay pods (forward & aft)
  for (const side of [-1, 1]) {
    drawHumanBevelPoly(
      ctx,
      mirrorY(H_VLS_POD_UPPER, side),
      s,
      H_STEEL_MID,
      H_STEEL_DEEP,
      0.006,
      false,
    );
    drawVlsPod2x4(ctx, -0.245, -0.065, 0.215, 0.37, side, s);
  }

  // 9. Central raised dorsal spine & armored bridge citadel
  drawHumanBevelPoly(
    ctx,
    [
      [-0.56, -0.13],
      [-0.46, -0.19],
      [-0.22, -0.19],
      [-0.14, -0.14],
      [0.34, -0.13],
      [0.4, -0.09],
      [0.4, 0.09],
      [0.34, 0.13],
      [-0.14, 0.14],
      [-0.22, 0.19],
      [-0.46, 0.19],
      [-0.56, 0.13],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_LO,
    0.0085,
  );

  // Raised bridge citadel tower (aft of main turret mount)
  drawHumanBevelPoly(
    ctx,
    [
      [-0.5, -0.115],
      [-0.42, -0.155],
      [-0.26, -0.155],
      [-0.2, -0.11],
      [-0.2, 0.11],
      [-0.26, 0.155],
      [-0.42, 0.155],
      [-0.5, 0.115],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_MID,
    0.0075,
  );
  // Top roof hatch cap
  drawHumanBevelPoly(
    ctx,
    [
      [-0.44, -0.08],
      [-0.27, -0.08],
      [-0.27, 0.08],
      [-0.44, 0.08],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_LO,
    0.006,
  );

  // Twin micro comms antennas sweeping aft from bridge roof
  if (showMicro) {
    ctx.strokeStyle = H_BEVEL_HI;
    ctx.lineWidth = Math.max(0.45, s * 0.005);
    strokeLine(ctx, -0.37, -0.055, -0.5, -0.115, s);
    strokeLine(ctx, -0.37, 0.055, -0.5, 0.115, s);
  }

  // Forward central spine rail recess / barrel trough ahead of turret pad
  ctx.fillStyle = H_TRENCH;
  ctx.fillRect(0.06 * s, -0.045 * s, 0.28 * s, 0.09 * s);
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.45, s * 0.0055);
  ctx.strokeRect(0.06 * s, -0.045 * s, 0.28 * s, 0.09 * s);

  // 10. Central raised octagonal turret mounting pad at (-0.02, 0) for live twin rail turret
  drawOctagonPath(ctx, -0.02, 0, 0.125, s);
  ctx.fillStyle = H_TRENCH;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.55, s * 0.0065);
  ctx.stroke();

  const padGrad = ctx.createLinearGradient(-0.12 * s, -0.12 * s, 0.1 * s, 0.12 * s);
  padGrad.addColorStop(0, H_STEEL_TOP);
  padGrad.addColorStop(0.5, H_STEEL_MID);
  padGrad.addColorStop(1, H_STEEL_LO);
  drawOctagonPath(ctx, -0.02, 0, 0.105, s);
  ctx.fillStyle = padGrad;
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = H_STEEL_DEEP;
  ctx.beginPath();
  ctx.arc(-0.02 * s, 0, 0.068 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = H_STEEL_MID;
  ctx.beginPath();
  ctx.arc(-0.02 * s, 0, 0.046 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Subtle forward bow corner cyan nav pips
  if (showMicro) {
    ctx.fillStyle = H_CYAN;
    ctx.fillRect(0.87 * s, -0.195 * s, 0.022 * s, 0.015 * s);
    ctx.fillRect(0.87 * s, 0.18 * s, 0.022 * s, 0.015 * s);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// ALIEN FRIGATE / DESTROYER (Forked Obsidian-Crimson Arrowhead, team === 1)
// Concept: frigate_destroyer_sheet_1798248616315.jpg (RIGHT ship)
// Canonical mount pads:
//   - Dorsal carapace turret: (-0.14 * s, 0)
//   - Port / Starboard flank torpedo pods: (-0.06 * s, ±0.35 * s)
//   - Spinal lance energy channel: (+0.10 * s .. +0.78 * s, 0)
// ═════════════════════════════════════════════════════════════════════════════

const A_OBS_TOP = "#4c525b";
const A_OBS_HI = "#333841";
const A_OBS_MID = "#21252c";
const A_OBS_DEEP = "#121419";
const A_TRENCH = "#090a0e";
const A_SEAM = "rgba(3, 4, 7, 0.94)";
const A_BEVEL_HI = "rgba(186, 204, 220, 0.25)";
const A_CRIMSON = "#c42436";
const A_CRIMSON_HI = "#f43f5e";
const A_CRIMSON_DARK = "#68111b";
const A_CYAN_CORE = "#ecfdff";

// Canonical hoisted Alien Frigate hull silhouette (symmetric around Y=0, +X bow right)
const A_DECK_UPPER: readonly Point[] = [
  [-0.8, 0.0],
  [-0.8, 0.12],
  [-0.76, 0.24],
  [-0.58, 0.29],
  [-0.74, 0.43],
  [-0.64, 0.44],
  [-0.4, 0.3],
  [-0.36, 0.43],
  [-0.14, 0.47],
  [0.08, 0.41],
  [0.24, 0.24],
  [0.34, 0.32],
  [0.72, 0.23],
  [1.02, 0.09],
  [0.88, 0.065],
  [0.64, 0.11],
  [0.24, 0.11],
  [0.18, 0.06],
  [0.18, 0.0],
];

export const ALIEN_FRIGATE_DECK_POLYGONS: readonly (readonly Point[])[] = [
  expandSymmetricPoly(A_DECK_UPPER),
];

const A_SWEPT_FIN_UPPER: readonly Point[] = [
  [-0.52, 0.22],
  [-0.74, 0.43],
  [-0.64, 0.44],
  [-0.38, 0.28],
];

const A_SHOULDER_POD_UPPER: readonly Point[] = [
  [-0.44, 0.24],
  [-0.36, 0.43],
  [-0.14, 0.465],
  [0.06, 0.405],
  [0.14, 0.28],
  [-0.08, 0.2],
];

const A_MANDIBLE_UPPER: readonly Point[] = [
  [0.16, 0.18],
  [0.34, 0.32],
  [0.72, 0.23],
  [1.02, 0.09],
  [0.88, 0.068],
  [0.54, 0.125],
  [0.26, 0.12],
];

const A_CARAPACE_UPPER: readonly Point[] = [
  [-0.68, 0.0],
  [-0.64, 0.13],
  [-0.36, 0.21],
  [-0.02, 0.22],
  [0.22, 0.13],
  [0.28, 0.06],
  [0.28, 0.0],
];

function drawAlienBevelPoly(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  topCol: string,
  botCol: string,
  lineScale = 0.0075,
): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const g = ctx.createLinearGradient(-0.15 * s, minY * s, 0.15 * s, maxY * s);
  g.addColorStop(0, topCol);
  g.addColorStop(1, botCol);
  tracePoly(ctx, pts, s);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.65, s * lineScale);
  ctx.lineJoin = "miter";
  ctx.stroke();
}

export function drawAlienFrigateHull(ctx: CanvasRenderingContext2D, s: number): void {
  const showMicro = s >= 24;

  // 1. Rear outer cyan-teal exhaust plumes & recessed thruster bells
  for (const side of [-1, 1]) {
    const yc = side * 0.21;
    drawRecessedThrusterPlume(
      ctx,
      -0.8,
      yc,
      0.26,
      0.06,
      s,
      A_CYAN_CORE,
      "34, 211, 238",
      "8, 145, 178",
    );

    // Thruster nozzle housing
    ctx.fillStyle = A_OBS_MID;
    ctx.strokeStyle = A_SEAM;
    ctx.lineWidth = Math.max(0.55, s * 0.007);
    ctx.beginPath();
    ctx.moveTo(-0.82 * s, (yc - 0.05) * s);
    ctx.lineTo(-0.72 * s, (yc - 0.072) * s);
    ctx.lineTo(-0.72 * s, (yc + 0.072) * s);
    ctx.lineTo(-0.82 * s, (yc + 0.05) * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "rgba(34, 211, 238, 0.85)";
    ctx.fillRect(-0.82 * s, (yc - 0.036) * s, 0.016 * s, 0.072 * s);
  }

  // Central aft crimson reactor exhaust vent glow
  drawRecessedThrusterPlume(ctx, -0.8, 0, 0.16, 0.042, s, "#ffd9de", "244, 63, 94", "159, 18, 57");

  // 2. Main forked obsidian-crimson arrowhead silhouette (matches ALIEN_FRIGATE_DECK_POLYGONS)
  const hullGrad = ctx.createLinearGradient(0, -0.47 * s, 0, 0.47 * s);
  hullGrad.addColorStop(0, A_OBS_TOP);
  hullGrad.addColorStop(0.32, A_OBS_HI);
  hullGrad.addColorStop(0.68, A_OBS_MID);
  hullGrad.addColorStop(1, A_OBS_DEEP);
  tracePoly(ctx, ALIEN_FRIGATE_DECK_POLYGONS[0], s);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.95, s * 0.012);
  ctx.lineJoin = "miter";
  ctx.stroke();

  if (s <= 30) {
    ctx.strokeStyle = "rgba(244, 63, 94, 0.58)";
    ctx.lineWidth = Math.max(0.6, s * 0.016);
    ctx.stroke();
  }

  // 3. Swept angular rear fins with crimson blade trim
  for (const side of [-1, 1]) {
    drawAlienBevelPoly(
      ctx,
      mirrorY(A_SWEPT_FIN_UPPER, side),
      s,
      side < 0 ? A_OBS_TOP : A_OBS_HI,
      side < 0 ? A_OBS_MID : A_OBS_DEEP,
      0.0075,
    );
    drawAlienBevelPoly(
      ctx,
      mirrorY(
        [
          [-0.56, 0.27],
          [-0.74, 0.43],
          [-0.67, 0.435],
          [-0.5, 0.3],
        ],
        side,
      ),
      s,
      side < 0 ? A_CRIMSON_HI : A_CRIMSON,
      A_CRIMSON_DARK,
      0.006,
    );
  }

  // 4. Inner crimson structural ribs peeking between core & shoulder pods
  for (const side of [-1, 1]) {
    drawAlienBevelPoly(
      ctx,
      mirrorY(
        [
          [-0.24, 0.19],
          [0.14, 0.21],
          [0.24, 0.155],
          [0.18, 0.125],
          [-0.2, 0.145],
        ],
        side,
      ),
      s,
      A_CRIMSON,
      A_CRIMSON_DARK,
      0.006,
    );
  }

  // 5. Shoulder / flank carapace pods housing heavy torpedo launchers
  for (const side of [-1, 1]) {
    drawAlienBevelPoly(
      ctx,
      mirrorY(A_SHOULDER_POD_UPPER, side),
      s,
      side < 0 ? A_OBS_TOP : A_OBS_HI,
      side < 0 ? A_OBS_MID : A_OBS_DEEP,
      0.008,
    );

    // Outer torpedo launcher tube pod protruding forward from shoulder
    const tY0 = Math.min(side * 0.32, side * 0.385);
    const tY1 = Math.max(side * 0.32, side * 0.385);
    drawAlienBevelPoly(
      ctx,
      [
        [-0.22, tY0],
        [0.09, tY0],
        [0.13, (tY0 + tY1) * 0.5],
        [0.09, tY1],
        [-0.22, tY1],
      ],
      s,
      side < 0 ? A_OBS_TOP : A_OBS_HI,
      A_OBS_DEEP,
      0.0065,
    );

    // Glowing crimson torpedo tube slit on flank pod
    drawGlowSlit(
      ctx,
      [
        [-0.12, side * 0.352],
        [0.06, side * 0.352],
      ],
      s,
      0.011,
      "rgba(244, 63, 94, 0.25)",
      "rgba(244, 63, 94, 0.72)",
      "#ff99ab",
    );

    // Dark recessed forward torpedo muzzle aperture + crimson tip ticks
    ctx.fillStyle = A_TRENCH;
    ctx.fillRect(0.08 * s, (side < 0 ? -0.372 : 0.332) * s, 0.036 * s, 0.04 * s);
    ctx.fillStyle = A_CRIMSON_HI;
    ctx.fillRect(0.095 * s, (side < 0 ? -0.382 : 0.372) * s, 0.024 * s, 0.01 * s);
    ctx.fillRect(0.095 * s, (side < 0 ? -0.332 : 0.322) * s, 0.024 * s, 0.01 * s);

    if (showMicro) {
      ctx.strokeStyle = A_BEVEL_HI;
      ctx.lineWidth = Math.max(0.35, s * 0.0042);
      strokeLine(ctx, -0.34, side * 0.415, -0.14, side * 0.445, s);
      // Crimson inner flank bevel accent
      drawAlienBevelPoly(
        ctx,
        mirrorY(
          [
            [-0.4, 0.3],
            [-0.36, 0.43],
            [-0.28, 0.445],
            [-0.32, 0.32],
          ],
          side,
        ),
        s,
        A_CRIMSON,
        A_CRIMSON_DARK,
        0.005,
      );
    }
  }

  // 6. Central recessed dark trench for the glowing cyan-teal spinal lance channel
  ctx.fillStyle = A_TRENCH;
  ctx.beginPath();
  ctx.moveTo(0.08 * s, -0.055 * s);
  ctx.lineTo(0.84 * s, -0.032 * s);
  ctx.lineTo(0.84 * s, 0.032 * s);
  ctx.lineTo(0.08 * s, 0.055 * s);
  ctx.closePath();
  ctx.fill();

  // Intense cyan-teal spinal lance energy channel (signature feature!)
  drawGlowSlit(
    ctx,
    [
      [0.12, 0],
      [0.78, 0],
    ],
    s,
    0.032,
    "rgba(6, 182, 212, 0.42)",
    "rgba(34, 211, 238, 0.9)",
    A_CYAN_CORE,
  );

  // Twin inner needle fangs framing the lance tip
  for (const side of [-1, 1]) {
    drawAlienBevelPoly(
      ctx,
      mirrorY(
        [
          [0.54, 0.055],
          [0.82, 0.038],
          [0.78, 0.062],
          [0.52, 0.082],
        ],
        side,
      ),
      s,
      A_OBS_HI,
      A_OBS_DEEP,
      0.005,
    );
  }

  // 7. Razor-sharp twin-prong forward mandibles with crimson inner trims & sensor slits
  for (const side of [-1, 1]) {
    drawAlienBevelPoly(
      ctx,
      mirrorY(A_MANDIBLE_UPPER, side),
      s,
      side < 0 ? A_OBS_TOP : A_OBS_HI,
      side < 0 ? A_OBS_MID : A_OBS_DEEP,
      0.0085,
    );

    // Crimson blade trim along inner channel edge of each mandible
    drawAlienBevelPoly(
      ctx,
      mirrorY(
        [
          [0.24, 0.14],
          [0.54, 0.125],
          [0.88, 0.068],
          [0.82, 0.088],
          [0.5, 0.155],
          [0.26, 0.17],
        ],
        side,
      ),
      s,
      side < 0 ? A_CRIMSON_HI : A_CRIMSON,
      A_CRIMSON_DARK,
      0.0055,
    );

    // Cheek glowing crimson sensor slit
    drawGlowSlit(
      ctx,
      [
        [0.34, side * 0.22],
        [0.48, side * 0.19],
      ],
      s,
      0.011,
      "rgba(244, 63, 94, 0.28)",
      "rgba(244, 63, 94, 0.78)",
      "#ff99ab",
    );

    if (showMicro) {
      ctx.strokeStyle = A_BEVEL_HI;
      ctx.lineWidth = Math.max(0.38, s * 0.0045);
      strokeLine(ctx, 0.36, side * 0.29, 0.94, side * 0.11, s);
      ctx.strokeStyle = A_SEAM;
      strokeLine(ctx, 0.52, side * 0.15, 0.58, side * 0.26, s);
      strokeLine(ctx, 0.72, side * 0.12, 0.76, side * 0.21, s);
    }
  }

  // 8. Segmented obsidian-crimson dorsal carapace spine
  const spineGrad = ctx.createLinearGradient(0, -0.22 * s, 0, 0.22 * s);
  spineGrad.addColorStop(0, A_OBS_TOP);
  spineGrad.addColorStop(0.5, A_OBS_HI);
  spineGrad.addColorStop(1, A_OBS_DEEP);
  tracePoly(ctx, expandSymmetricPoly(A_CARAPACE_UPPER), s);
  ctx.fillStyle = spineGrad;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.75, s * 0.009);
  ctx.stroke();

  // Overlapping chevron armor plate ridge segments along spine
  for (const segX of [-0.52, -0.34]) {
    drawAlienBevelPoly(
      ctx,
      [
        [segX, 0],
        [segX + 0.12, -0.14],
        [segX + 0.2, 0],
        [segX + 0.12, 0.14],
      ],
      s,
      A_OBS_TOP,
      A_OBS_DEEP,
      0.006,
    );
  }

  // Glowing crimson carapace sensor slits flanking midship core
  for (const side of [-1, 1]) {
    drawGlowSlit(
      ctx,
      [
        [-0.46, side * 0.14],
        [-0.28, side * 0.18],
      ],
      s,
      0.011,
      "rgba(244, 63, 94, 0.28)",
      "rgba(244, 63, 94, 0.78)",
      "#ff99ab",
    );
    drawGlowSlit(
      ctx,
      [
        [-0.14, side * 0.19],
        [0.02, side * 0.175],
      ],
      s,
      0.01,
      "rgba(244, 63, 94, 0.24)",
      "rgba(244, 63, 94, 0.72)",
      "#ff99ab",
    );

    // Subtle forward cyan-teal emitter chevron pointing into spinal lance channel
    drawGlowSlit(
      ctx,
      [
        [0.06, side * 0.095],
        [0.18, side * 0.052],
      ],
      s,
      0.012,
      "rgba(6, 182, 212, 0.3)",
      "rgba(34, 211, 238, 0.8)",
      A_CYAN_CORE,
    );
  }

  // Central aft crimson vent louver slats
  ctx.fillStyle = A_TRENCH;
  ctx.fillRect(-0.74 * s, -0.055 * s, 0.14 * s, 0.11 * s);
  if (showMicro) {
    ctx.strokeStyle = A_CRIMSON;
    ctx.lineWidth = Math.max(0.4, s * 0.005);
    for (let lx = -0.71; lx <= -0.62; lx += 0.03) {
      strokeLine(ctx, lx, -0.04, lx, 0.04, s);
    }
  }

  // 9. Dorsal obsidian-crimson turret mounting pad at (-0.14, 0)
  drawOctagonPath(ctx, -0.14, 0, 0.11, s);
  ctx.fillStyle = A_CRIMSON_DARK;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.55, s * 0.0065);
  ctx.stroke();

  const padGrad = ctx.createLinearGradient(-0.22 * s, -0.1 * s, -0.06 * s, 0.1 * s);
  padGrad.addColorStop(0, A_OBS_TOP);
  padGrad.addColorStop(0.5, A_OBS_MID);
  padGrad.addColorStop(1, A_OBS_DEEP);
  drawOctagonPath(ctx, -0.14, 0, 0.092, s);
  ctx.fillStyle = padGrad;
  ctx.fill();
  ctx.strokeStyle = A_CRIMSON;
  ctx.lineWidth = Math.max(0.55, s * 0.007);
  ctx.stroke();

  ctx.fillStyle = A_TRENCH;
  ctx.beginPath();
  ctx.arc(-0.14 * s, 0, 0.058 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.stroke();

  ctx.fillStyle = A_OBS_HI;
  ctx.beginPath();
  ctx.arc(-0.14 * s, 0, 0.028 * s, 0, Math.PI * 2);
  ctx.fill();
}
