// High-detail procedural Canvas 2D hull renderer for both faction variants
// of the Cruiser (Human Armored Line Cruiser & Alien Swept Obsidian-Crimson Predator Cruiser).
// Concept reference: cruisers_sheet.jpg (Human LEFT, Alien RIGHT).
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
  const r = Math.max(0.45, s * 0.0042);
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
  ctx.lineWidth = Math.max(0.45, s * 0.005);
  ctx.stroke();
}

function scaleDeckPolygons(polys: ReadonlyArray<readonly Point[]>, size: number): HullPolygon[] {
  return polys.map((poly) => poly.map(([x, y]): HullPoint => [x * size, y * size]));
}

// ── Public Entry Points ──────────────────────────────────────────────────────

export function drawCruiserHull(ctx: CanvasRenderingContext2D, ship: ShipState): void {
  const s = ship.size;
  ctx.save();
  if (ship.team === 1) {
    drawAlienCruiserHull(ctx, s);
  } else {
    drawHumanCruiserHull(ctx, s);
  }
  ctx.restore();
}

export function getHumanCruiserDeckPolygons(size = 160): HullPolygon[] {
  return scaleDeckPolygons(HUMAN_CRUISER_DECK_POLYGONS, size);
}

export function getAlienCruiserDeckPolygons(size = 152): HullPolygon[] {
  return scaleDeckPolygons(ALIEN_CRUISER_DECK_POLYGONS, size);
}

// ═════════════════════════════════════════════════════════════════════════════
// HUMAN CRUISER (Wide Armored Brutalist Line Cruiser, team === 0)
// Concept: cruisers_sheet.jpg (LEFT ship)
// Canonical mount pads:
//   - Fore central railgun turret pad: (+0.22 * s, 0)
//   - Aft central railgun turret pad: (-0.18 * s, 0)
//   - Port / Starboard 4-tube missile sponsons: (+0.135 * s, ±0.35 * s)
//   - Port / Starboard wing PD turret pads: (-0.34 * s, ±0.39 * s)
//   - Port / Starboard forward PD blisters: (+0.34 * s, ±0.35 * s)
//   - Raised aft bridge citadel: (-0.44 * s, 0)
// ═════════════════════════════════════════════════════════════════════════════

const H_STEEL_TOP = "#8a95a0";
const H_STEEL_HI = "#6e7985";
const H_STEEL_MID = "#505a66";
const H_STEEL_LO = "#38404a";
const H_STEEL_DEEP = "#222830";
const H_TRENCH = "#12161c";
const H_SEAM = "rgba(7, 10, 15, 0.92)";
const H_BEVEL_HI = "rgba(226, 236, 248, 0.34)";
const H_BEVEL_SOFT = "rgba(186, 198, 212, 0.2)";
const H_AMBER = "#c88725";
const H_AMBER_HI = "#e3a43a";
const H_AMBER_DARK = "#231c13";
const H_CYAN = "#38bdf8";
const H_CYAN_CORE = "#e6faff";

// Canonical Human Cruiser hull silhouette (symmetric around Y=0, +X bow right)
const H_CRUISER_DECK_UPPER: readonly Point[] = [
  [-0.86, 0.0],
  [-0.86, 0.14],
  [-0.82, 0.18],
  [-0.82, 0.4],
  [-0.64, 0.42],
  [-0.56, 0.36],
  [-0.45, 0.56],
  [-0.22, 0.56],
  [-0.1, 0.38],
  [-0.02, 0.38],
  [0.02, 0.43],
  [0.25, 0.43],
  [0.3, 0.36],
  [0.54, 0.36],
  [0.78, 0.3],
  [0.92, 0.23],
  [0.93, 0.17],
  [0.91, 0.12],
  [0.58, 0.12],
  [0.55, 0.0],
];

export const HUMAN_CRUISER_DECK_POLYGONS: readonly (readonly Point[])[] = [
  expandSymmetricPoly(H_CRUISER_DECK_UPPER),
];

const H_WING_SPONSON_UPPER: readonly Point[] = [
  [-0.58, 0.22],
  [-0.45, 0.56],
  [-0.22, 0.56],
  [-0.1, 0.37],
  [-0.12, 0.22],
];

const H_PROW_UPPER: readonly Point[] = [
  [0.3, 0.15],
  [0.3, 0.35],
  [0.54, 0.35],
  [0.78, 0.29],
  [0.92, 0.225],
  [0.925, 0.17],
  [0.905, 0.125],
  [0.58, 0.125],
];

function drawHumanBevelPoly(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  topCol: string,
  botCol: string,
  lineScale = 0.0065,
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

  if (highlightTopEdge && s >= 24 && pts.length >= 2) {
    ctx.strokeStyle = H_BEVEL_HI;
    ctx.lineWidth = Math.max(0.4, s * lineScale * 0.5);
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
    ctx.lineTo(pts[1][0] * s, pts[1][1] * s);
    ctx.stroke();
  }
}

function drawCruiserTurretPad(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  s: number,
): void {
  // Recessed armored octagonal well
  drawOctagonPath(ctx, cx, cy, outerR, s);
  ctx.fillStyle = H_TRENCH;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.6, s * 0.0055);
  ctx.stroke();

  // Raised beveled turret collar ring
  const padGrad = ctx.createLinearGradient(
    (cx - outerR) * s,
    (cy - outerR) * s,
    (cx + outerR) * s,
    (cy + outerR) * s,
  );
  padGrad.addColorStop(0, H_STEEL_TOP);
  padGrad.addColorStop(0.5, H_STEEL_MID);
  padGrad.addColorStop(1, H_STEEL_LO);
  drawOctagonPath(ctx, cx, cy, outerR * 0.84, s);
  ctx.fillStyle = padGrad;
  ctx.fill();
  ctx.stroke();

  // Inner dark turntable ring
  ctx.fillStyle = H_STEEL_DEEP;
  ctx.beginPath();
  ctx.arc(cx * s, cy * s, outerR * 0.56 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Center mounting hub
  ctx.fillStyle = H_STEEL_MID;
  ctx.beginPath();
  ctx.arc(cx * s, cy * s, outerR * 0.34 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawBroadsideTorpedoBay(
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

  // Armored outer bezel housing
  drawHumanBevelPoly(
    ctx,
    [
      [xLeft, y0],
      [xRight, y0],
      [xRight, y1],
      [xLeft, y1],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_LO,
    0.0055,
    false,
  );

  // Dark recessed missile/torpedo bay trench
  const padX = w * 0.1;
  const padY = h * 0.12;
  ctx.fillStyle = H_TRENCH;
  ctx.fillRect((xLeft + padX) * s, (y0 + padY) * s, (w - padX * 2) * s, (h - padY * 2) * s);
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.45, s * 0.0045);
  ctx.strokeRect((xLeft + padX) * s, (y0 + padY) * s, (w - padX * 2) * s, (h - padY * 2) * s);

  // 4 vertical cylindrical torpedo/missile launch tubes
  const tubes = 4;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;
  const cellW = innerW / tubes;
  const tubeW = cellW * 0.7;
  const tubeH = innerH * 0.9;

  for (let i = 0; i < tubes; i++) {
    const tx = xLeft + padX + i * cellW + (cellW - tubeW) * 0.5;
    const ty = y0 + padY + (innerH - tubeH) * 0.5;

    const tg = ctx.createLinearGradient(tx * s, 0, (tx + tubeW) * s, 0);
    tg.addColorStop(0, "#37404c");
    tg.addColorStop(0.32, "#7e8a98");
    tg.addColorStop(0.55, "#b4bec9");
    tg.addColorStop(0.82, "#515b69");
    tg.addColorStop(1, "#222933");
    ctx.fillStyle = tg;
    ctx.fillRect(tx * s, ty * s, tubeW * s, tubeH * s);
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.4, s * 0.0038);
    ctx.strokeRect(tx * s, ty * s, tubeW * s, tubeH * s);

    // Subtle dark end-cap collars & narrow center reinforcing band
    if (s >= 40) {
      ctx.fillStyle = "#1a2028";
      ctx.fillRect(tx * s, ty * s, tubeW * s, tubeH * 0.1 * s);
      ctx.fillRect(tx * s, (ty + tubeH * 0.9) * s, tubeW * s, tubeH * 0.1 * s);
      ctx.fillStyle = "rgba(18, 22, 28, 0.55)";
      const bandY = (ty + tubeH * 0.48) * s;
      ctx.fillRect(tx * s, bandY, tubeW * s, tubeH * 0.05 * s);
    }
  }
}

export function drawHumanCruiserHull(ctx: CanvasRenderingContext2D, s: number): void {
  const showMicro = s >= 28;

  // 1. Four heavy rear cyan thruster nozzles (inner & outer pairs)
  const thrusters: readonly { y: number; xNozzle: number; len: number; hh: number }[] = [
    { y: 0.21, xNozzle: -0.89, len: 0.26, hh: 0.056 },
    { y: 0.35, xNozzle: -0.85, len: 0.22, hh: 0.048 },
  ];
  for (const side of [-1, 1]) {
    for (const t of thrusters) {
      const yc = side * t.y;
      drawRecessedThrusterPlume(
        ctx,
        t.xNozzle,
        yc,
        t.len,
        t.hh,
        s,
        H_CYAN_CORE,
        "56, 189, 248",
        "14, 165, 233",
      );

      const bellGrad = ctx.createLinearGradient(
        0,
        (yc - t.hh * 1.15) * s,
        0,
        (yc + t.hh * 1.15) * s,
      );
      bellGrad.addColorStop(0, H_STEEL_HI);
      bellGrad.addColorStop(0.5, "#2b323b");
      bellGrad.addColorStop(1, "#14191f");
      ctx.fillStyle = bellGrad;
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.6, s * 0.0058);
      ctx.beginPath();
      ctx.moveTo(t.xNozzle * s, (yc - t.hh * 0.88) * s);
      ctx.lineTo((t.xNozzle + 0.09) * s, (yc - t.hh * 1.15) * s);
      ctx.lineTo((t.xNozzle + 0.09) * s, (yc + t.hh * 1.15) * s);
      ctx.lineTo(t.xNozzle * s, (yc + t.hh * 0.88) * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Glowing cyan nozzle throat rim
      ctx.fillStyle = "rgba(125, 211, 252, 0.9)";
      ctx.fillRect(t.xNozzle * s, (yc - t.hh * 0.68) * s, 0.016 * s, t.hh * 1.36 * s);

      if (showMicro) {
        ctx.strokeStyle = H_BEVEL_SOFT;
        ctx.lineWidth = Math.max(0.35, s * 0.0038);
        strokeLine(ctx, t.xNozzle + 0.04, yc - t.hh * 0.95, t.xNozzle + 0.04, yc + t.hh * 0.95, s);
      }
    }
  }

  // 2. Main brutalist line cruiser hull silhouette (matches HUMAN_CRUISER_DECK_POLYGONS)
  const hullGrad = ctx.createLinearGradient(0, -0.56 * s, 0, 0.56 * s);
  hullGrad.addColorStop(0, H_STEEL_TOP);
  hullGrad.addColorStop(0.28, H_STEEL_HI);
  hullGrad.addColorStop(0.68, H_STEEL_MID);
  hullGrad.addColorStop(1, H_STEEL_LO);
  tracePoly(ctx, HUMAN_CRUISER_DECK_POLYGONS[0], s);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.95, s * 0.01);
  ctx.lineJoin = "bevel";
  ctx.stroke();

  if (s <= 36) {
    ctx.strokeStyle = "rgba(56, 189, 248, 0.48)";
    ctx.lineWidth = Math.max(0.6, s * 0.014);
    ctx.stroke();
  }

  // 3. Recessed central bow notch trench & twin inner mechanical jaw rails
  ctx.fillStyle = H_TRENCH;
  ctx.fillRect(0.46 * s, -0.13 * s, 0.36 * s, 0.26 * s);
  drawHumanBevelPoly(
    ctx,
    [
      [0.44, -0.11],
      [0.64, -0.1],
      [0.68, -0.06],
      [0.68, 0.06],
      [0.64, 0.1],
      [0.44, 0.11],
    ],
    s,
    H_STEEL_HI,
    H_STEEL_DEEP,
    0.0055,
  );
  for (const side of [-1, 1]) {
    ctx.fillStyle = H_STEEL_MID;
    ctx.fillRect(0.62 * s, (side < 0 ? -0.118 : 0.088) * s, 0.22 * s, 0.03 * s);
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.35, s * 0.0035);
    ctx.strokeRect(0.62 * s, (side < 0 ? -0.118 : 0.088) * s, 0.22 * s, 0.03 * s);
  }

  // 4. Aft engine nacelle cowlings with ochre-yellow rear trim bands & central tail block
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
    0.006,
  );
  // Armored central stern tail block with segmented panel plates
  if (showMicro) {
    for (const py of [-0.075, 0.01]) {
      drawHumanBevelPoly(
        ctx,
        [
          [-0.81, py],
          [-0.6, py],
          [-0.6, py + 0.065],
          [-0.81, py + 0.065],
        ],
        s,
        H_STEEL_TOP,
        H_STEEL_MID,
        0.004,
        false,
      );
    }
    ctx.fillStyle = H_TRENCH;
    ctx.fillRect(-0.83 * s, -0.018 * s, 0.24 * s, 0.036 * s);
    // Ochre stern detail pips
    ctx.fillStyle = H_AMBER;
    ctx.fillRect(-0.62 * s, -0.07 * s, 0.036 * s, 0.02 * s);
    ctx.fillRect(-0.62 * s, 0.05 * s, 0.036 * s, 0.02 * s);
  }

  for (const side of [-1, 1]) {
    drawHumanBevelPoly(
      ctx,
      mirrorY(
        [
          [-0.82, 0.155],
          [-0.56, 0.155],
          [-0.56, 0.405],
          [-0.82, 0.39],
        ],
        side,
      ),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.0058,
    );
    // Ochre-yellow nacelle rear trim band
    const y0 = Math.min(side * 0.255, side * 0.39);
    const y1 = Math.max(side * 0.255, side * 0.39);
    ctx.fillStyle = H_AMBER;
    ctx.fillRect(-0.77 * s, y0 * s, 0.028 * s, (y1 - y0) * s);
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.35, s * 0.0038);
    ctx.strokeRect(-0.77 * s, y0 * s, 0.028 * s, (y1 - y0) * s);
  }

  // 5. Wide flanking trapezoidal PD wing sponsons with vertical ochre hazard stripes
  for (const side of [-1, 1]) {
    drawHumanBevelPoly(
      ctx,
      mirrorY(H_WING_SPONSON_UPPER, side),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.0068,
    );

    // Broad ochre-yellow trim stripe across outer wing sponson (aft & fore)
    for (const sx of [-0.42, -0.26]) {
      const yMin = Math.min(side * 0.27, side * 0.545);
      const yMax = Math.max(side * 0.27, side * 0.545);
      ctx.fillStyle = H_AMBER;
      ctx.fillRect(sx * s, yMin * s, 0.03 * s, (yMax - yMin) * s);
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.35, s * 0.0036);
      ctx.strokeRect(sx * s, yMin * s, 0.03 * s, (yMax - yMin) * s);
    }

    // Recessed PD turret mounting pad centered on the wing sponson
    drawCruiserTurretPad(ctx, -0.34, side * 0.39, 0.068, s);

    if (showMicro) {
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.4, s * 0.0042);
      strokeLine(ctx, -0.45, side * 0.51, -0.22, side * 0.51, s);
      drawRivetRow(ctx, -0.43, side * 0.48, -0.24, side * 0.48, 5, s, H_BEVEL_HI);
    }
  }

  // 6. Twin forward armored prow arms with diagonal ochre hazard trim
  for (const side of [-1, 1]) {
    drawHumanBevelPoly(
      ctx,
      mirrorY(H_PROW_UPPER, side),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.0068,
    );

    // Inner beveled armor plate on prow
    drawHumanBevelPoly(
      ctx,
      mirrorY(
        [
          [0.42, 0.145],
          [0.86, 0.14],
          [0.895, 0.18],
          [0.85, 0.215],
          [0.42, 0.28],
        ],
        side,
      ),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.0052,
    );

    // Sleek angled ochre-yellow trim stripe along forward prow shoulder + recessed louver groove
    ctx.fillStyle = H_AMBER;
    tracePoly(
      ctx,
      mirrorY(
        [
          [0.43, 0.255],
          [0.54, 0.245],
          [0.56, 0.275],
          [0.45, 0.29],
        ],
        side,
      ),
      s,
    );
    ctx.fill();
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.35, s * 0.0034);
    ctx.stroke();

    const hzProw = mirrorY(
      [
        [0.56, 0.24],
        [0.75, 0.215],
        [0.75, 0.248],
        [0.56, 0.272],
      ],
      side,
    );
    drawHazardStripeRect(
      ctx,
      hzProw,
      s,
      0.56,
      0.75,
      Math.min(side * 0.215, side * 0.272),
      Math.max(side * 0.215, side * 0.272),
      0.032,
      0.014,
      side * 0.016,
      H_AMBER_HI,
      H_AMBER_DARK,
      H_SEAM,
    );

    // Small forward PD blister mount pad flush on outer prow shoulder
    drawCruiserTurretPad(ctx, 0.36, side * 0.32, 0.036, s);

    if (showMicro) {
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.4, s * 0.0042);
      strokeLine(ctx, 0.56, side * 0.135, 0.58, side * 0.33, s);
      strokeLine(ctx, 0.74, side * 0.135, 0.76, side * 0.28, s);
      drawRivetRow(ctx, 0.48, side * 0.2, 0.84, side * 0.175, 5, s, H_BEVEL_HI);
      // Bow corner cyan nav pips
      ctx.fillStyle = H_CYAN;
      ctx.fillRect(0.875 * s, (side < 0 ? -0.205 : 0.19) * s, 0.02 * s, 0.015 * s);
    }
  }

  // 7. Broadside recessed 4-tube missile/torpedo sponsons (mid-forward)
  for (const side of [-1, 1]) {
    drawBroadsideTorpedoBay(ctx, 0.01, 0.26, 0.255, 0.425, side, s);

    // Diagonal ochre chevron vent plate aft of torpedo bay
    drawHazardStripeRect(
      ctx,
      mirrorY(
        [
          [-0.1, 0.22],
          [-0.02, 0.22],
          [-0.02, 0.33],
          [-0.1, 0.33],
        ],
        side,
      ),
      s,
      -0.1,
      -0.02,
      Math.min(side * 0.22, side * 0.33),
      Math.max(side * 0.22, side * 0.33),
      0.028,
      0.013,
      side * 0.016,
      H_AMBER,
      H_AMBER_DARK,
      H_SEAM,
    );
  }

  // 8. Central raised armored dorsal spine decking
  drawHumanBevelPoly(
    ctx,
    [
      [-0.58, -0.15],
      [-0.46, -0.21],
      [0.34, -0.21],
      [0.44, -0.15],
      [0.44, 0.15],
      [0.34, 0.21],
      [-0.46, 0.21],
      [-0.58, 0.15],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_LO,
    0.0068,
  );

  // Subtle recessed spine trench lines connecting the two turret pads
  if (showMicro) {
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.42, s * 0.0046);
    strokeLine(ctx, -0.52, -0.145, 0.38, -0.145, s);
    strokeLine(ctx, -0.52, 0.145, 0.38, 0.145, s);
    strokeLine(ctx, -0.02, -0.205, -0.02, 0.205, s);
  }

  // 9. Fore & aft central armored railgun turret mounting pads
  // Forward recoil track recess
  ctx.fillStyle = H_TRENCH;
  ctx.fillRect(0.28 * s, -0.042 * s, 0.2 * s, 0.084 * s);
  ctx.fillRect(-0.11 * s, -0.042 * s, 0.16 * s, 0.084 * s);
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.45, s * 0.0045);
  ctx.strokeRect(0.28 * s, -0.042 * s, 0.2 * s, 0.084 * s);
  ctx.strokeRect(-0.11 * s, -0.042 * s, 0.16 * s, 0.084 * s);

  drawCruiserTurretPad(ctx, 0.22, 0, 0.112, s);
  drawCruiserTurretPad(ctx, -0.18, 0, 0.118, s);

  // 10. Raised aft bridge citadel superstructure
  drawHumanBevelPoly(
    ctx,
    [
      [-0.56, -0.125],
      [-0.48, -0.165],
      [-0.36, -0.165],
      [-0.31, -0.115],
      [-0.31, 0.115],
      [-0.36, 0.165],
      [-0.48, 0.165],
      [-0.56, 0.125],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_MID,
    0.0062,
  );
  // Upper bridge tier
  drawHumanBevelPoly(
    ctx,
    [
      [-0.51, -0.085],
      [-0.36, -0.085],
      [-0.36, 0.085],
      [-0.51, 0.085],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_LO,
    0.0052,
  );
  // Glowing cyan forward bridge visor slit
  drawGlowSlit(
    ctx,
    [
      [-0.345, -0.06],
      [-0.345, 0.06],
    ],
    s,
    0.011,
    "rgba(56, 189, 248, 0.28)",
    "rgba(56, 189, 248, 0.85)",
    H_CYAN_CORE,
  );
  // Sensor dome on bridge roof
  ctx.fillStyle = H_STEEL_DEEP;
  ctx.beginPath();
  ctx.arc(-0.44 * s, 0, 0.044 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.45, s * 0.0045);
  ctx.stroke();
  ctx.fillStyle = H_STEEL_TOP;
  ctx.beginPath();
  ctx.arc(-0.44 * s, 0, 0.026 * s, 0, Math.PI * 2);
  ctx.fill();

  // Subtle ochre accent bars on bridge flanks
  ctx.fillStyle = H_AMBER_HI;
  ctx.fillRect(-0.49 * s, -0.14 * s, 0.06 * s, 0.016 * s);
  ctx.fillRect(-0.49 * s, 0.124 * s, 0.06 * s, 0.016 * s);
}

// ═════════════════════════════════════════════════════════════════════════════
// ALIEN CRUISER (Swept Obsidian-Crimson Predator Cruiser, team === 1)
// Concept: cruisers_sheet.jpg (RIGHT ship)
// Canonical mount pads:
//   - Dorsal carapace main turret: (-0.18 * s, 0)
//   - Port / Starboard flank cyan-core weapon pods: (-0.14 * s, ±0.395 * s)
//   - Port / Starboard dual wing cannon batteries: (+0.20 * s, ±0.505 * s)
//   - Spinal lance energy channel: (+0.12 * s .. +0.80 * s, 0)
// ═════════════════════════════════════════════════════════════════════════════

const A_OBS_TOP = "#4e545e";
const A_OBS_HI = "#343942";
const A_OBS_MID = "#22262e";
const A_OBS_DEEP = "#12151a";
const A_TRENCH = "#090a0e";
const A_SEAM = "rgba(3, 4, 7, 0.94)";
const A_BEVEL_HI = "rgba(188, 206, 224, 0.25)";
const A_CRIMSON = "#c42436";
const A_CRIMSON_HI = "#f43f5e";
const A_CRIMSON_DARK = "#68111b";
const A_CYAN_CORE = "#ecfdff";

// Canonical Alien Cruiser hull silhouette (symmetric around Y=0, +X bow right)
const A_CRUISER_DECK_UPPER: readonly Point[] = [
  [-0.78, 0.0],
  [-0.78, 0.15],
  [-0.7, 0.26],
  [-0.56, 0.28],
  [-0.78, 0.5],
  [-0.66, 0.51],
  [-0.4, 0.34],
  [-0.38, 0.725],
  [-0.04, 0.725],
  [0.14, 0.36],
  [0.34, 0.33],
  [0.64, 0.24],
  [0.94, 0.13],
  [0.86, 0.1],
  [0.62, 0.12],
  [0.26, 0.11],
  [0.18, 0.05],
  [0.18, 0.0],
];

export const ALIEN_CRUISER_DECK_POLYGONS: readonly (readonly Point[])[] = [
  expandSymmetricPoly(A_CRUISER_DECK_UPPER),
];

const A_REAR_FIN_UPPER: readonly Point[] = [
  [-0.44, 0.24],
  [-0.78, 0.5],
  [-0.66, 0.51],
  [-0.32, 0.31],
];

const A_MAIN_WING_UPPER: readonly Point[] = [
  [-0.4, 0.3],
  [-0.32, 0.69],
  [-0.1, 0.69],
  [0.14, 0.36],
  [-0.08, 0.28],
];

const A_MANDIBLE_UPPER: readonly Point[] = [
  [0.14, 0.17],
  [0.32, 0.33],
  [0.64, 0.24],
  [0.94, 0.13],
  [0.86, 0.102],
  [0.52, 0.135],
  [0.28, 0.115],
];

const A_CARAPACE_UPPER: readonly Point[] = [
  [-0.64, 0.0],
  [-0.58, 0.16],
  [-0.32, 0.27],
  [0.02, 0.27],
  [0.22, 0.14],
  [0.26, 0.06],
  [0.26, 0.0],
];

function drawAlienBevelPoly(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  topCol: string,
  botCol: string,
  lineScale = 0.0068,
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

export function drawAlienCruiserHull(ctx: CanvasRenderingContext2D, s: number): void {
  const showMicro = s >= 28;

  // 1. Dual wing cannons protruding forward from delta wing leading edges (drawn under trim)
  for (const side of [-1, 1]) {
    for (const wy of [0.475, 0.525]) {
      const y = side * wy;
      ctx.fillStyle = A_OBS_HI;
      ctx.strokeStyle = A_SEAM;
      ctx.lineWidth = Math.max(0.45, s * 0.0045);
      ctx.fillRect(0.06 * s, (y - 0.015) * s, 0.25 * s, 0.03 * s);
      ctx.strokeRect(0.06 * s, (y - 0.015) * s, 0.25 * s, 0.03 * s);
      // Crimson muzzle bands
      ctx.fillStyle = A_CRIMSON_HI;
      ctx.fillRect(0.24 * s, (y - 0.017) * s, 0.025 * s, 0.034 * s);
      ctx.fillRect(0.14 * s, (y - 0.016) * s, 0.018 * s, 0.032 * s);
    }
  }

  // 2. Four rear cyan-red thruster vents & exhaust plumes
  for (const side of [-1, 1]) {
    // Outer thruster: bright cyan core inside crimson-rimmed nacelle
    drawRecessedThrusterPlume(
      ctx,
      -0.71,
      side * 0.22,
      0.24,
      0.056,
      s,
      A_CYAN_CORE,
      "34, 211, 238",
      "8, 145, 178",
    );
    ctx.fillStyle = A_OBS_MID;
    ctx.strokeStyle = A_CRIMSON;
    ctx.lineWidth = Math.max(0.55, s * 0.0055);
    ctx.beginPath();
    ctx.moveTo(-0.73 * s, (side * 0.22 - 0.048) * s);
    ctx.lineTo(-0.63 * s, (side * 0.22 - 0.064) * s);
    ctx.lineTo(-0.63 * s, (side * 0.22 + 0.064) * s);
    ctx.lineTo(-0.73 * s, (side * 0.22 + 0.048) * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner thruster: crimson-red exhaust glow
    drawRecessedThrusterPlume(
      ctx,
      -0.75,
      side * 0.115,
      0.16,
      0.038,
      s,
      "#ffd9de",
      "244, 63, 94",
      "159, 18, 57",
    );
    ctx.fillStyle = A_OBS_DEEP;
    ctx.strokeStyle = A_SEAM;
    ctx.lineWidth = Math.max(0.45, s * 0.0045);
    ctx.fillRect(-0.76 * s, (side * 0.115 - 0.034) * s, 0.08 * s, 0.068 * s);
    ctx.strokeRect(-0.76 * s, (side * 0.115 - 0.034) * s, 0.08 * s, 0.068 * s);
    ctx.fillStyle = "rgba(244, 63, 94, 0.85)";
    ctx.fillRect(-0.76 * s, (side * 0.115 - 0.022) * s, 0.014 * s, 0.044 * s);
  }

  // 3. Main swept obsidian-crimson cruiser silhouette (matches ALIEN_CRUISER_DECK_POLYGONS)
  const hullGrad = ctx.createLinearGradient(0, -0.7 * s, 0, 0.7 * s);
  hullGrad.addColorStop(0, A_OBS_TOP);
  hullGrad.addColorStop(0.32, A_OBS_HI);
  hullGrad.addColorStop(0.68, A_OBS_MID);
  hullGrad.addColorStop(1, A_OBS_DEEP);
  tracePoly(ctx, ALIEN_CRUISER_DECK_POLYGONS[0], s);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.95, s * 0.01);
  ctx.lineJoin = "miter";
  ctx.stroke();

  if (s <= 36) {
    ctx.strokeStyle = "rgba(244, 63, 94, 0.58)";
    ctx.lineWidth = Math.max(0.6, s * 0.014);
    ctx.stroke();
  }

  // 4. Wide swept angular rear stabilizing fins with glowing crimson slit
  for (const side of [-1, 1]) {
    drawAlienBevelPoly(
      ctx,
      mirrorY(A_REAR_FIN_UPPER, side),
      s,
      side < 0 ? A_OBS_TOP : A_OBS_HI,
      side < 0 ? A_OBS_MID : A_OBS_DEEP,
      0.0068,
    );
    drawGlowSlit(
      ctx,
      [
        [-0.48, side * 0.3],
        [-0.7, side * 0.46],
      ],
      s,
      0.01,
      "rgba(244, 63, 94, 0.25)",
      "rgba(244, 63, 94, 0.8)",
      "#ff99ab",
    );
  }

  // 5. Wide swept main delta wings with crimson leading-edge armor & tip blades
  for (const side of [-1, 1]) {
    drawAlienBevelPoly(
      ctx,
      mirrorY(A_MAIN_WING_UPPER, side),
      s,
      side < 0 ? A_OBS_TOP : A_OBS_HI,
      side < 0 ? A_OBS_MID : A_OBS_DEEP,
      0.007,
    );

    // Bold crimson leading-edge trim ribbon
    drawAlienBevelPoly(
      ctx,
      mirrorY(
        [
          [-0.1, 0.69],
          [0.14, 0.36],
          [0.08, 0.34],
          [-0.14, 0.64],
        ],
        side,
      ),
      s,
      side < 0 ? A_CRIMSON_HI : A_CRIMSON,
      A_CRIMSON_DARK,
      0.005,
    );

    // Trailing outer wing crimson trim
    drawAlienBevelPoly(
      ctx,
      mirrorY(
        [
          [-0.36, 0.69],
          [-0.24, 0.69],
          [-0.28, 0.56],
          [-0.38, 0.56],
        ],
        side,
      ),
      s,
      A_CRIMSON,
      A_CRIMSON_DARK,
      0.0045,
    );

    // Sharp angular wingtip endplate blade
    drawAlienBevelPoly(
      ctx,
      mirrorY(
        [
          [-0.38, 0.725],
          [-0.04, 0.725],
          [-0.08, 0.68],
          [-0.34, 0.68],
        ],
        side,
      ),
      s,
      side < 0 ? A_OBS_TOP : A_OBS_HI,
      A_OBS_DEEP,
      0.0052,
    );
    drawGlowSlit(
      ctx,
      [
        [-0.26, side * 0.708],
        [-0.14, side * 0.708],
      ],
      s,
      0.009,
      "rgba(244, 63, 94, 0.25)",
      "rgba(244, 63, 94, 0.78)",
      "#ff99ab",
    );

    // Crimson ribbed gill vents at wing-to-mandible root
    if (showMicro) {
      ctx.strokeStyle = A_CRIMSON_HI;
      ctx.lineWidth = Math.max(0.45, s * 0.006);
      for (let gx = 0.14; gx <= 0.26; gx += 0.032) {
        strokeLine(ctx, gx, side * 0.26, gx + 0.02, side * 0.33, s);
      }
    }
  }

  // 6. Heavy twin flank weapon pods with bright glowing cyan-teal forward cores
  for (const side of [-1, 1]) {
    drawAlienBevelPoly(
      ctx,
      mirrorY(
        [
          [-0.36, 0.345],
          [-0.32, 0.445],
          [0.02, 0.445],
          [0.08, 0.395],
          [0.02, 0.345],
        ],
        side,
      ),
      s,
      side < 0 ? A_OBS_TOP : A_OBS_HI,
      A_OBS_DEEP,
      0.006,
    );
    // Cyan glowing core lens at forward end of flank pod
    drawGlowSlit(
      ctx,
      [
        [-0.01, side * 0.395],
        [0.055, side * 0.395],
      ],
      s,
      0.016,
      "rgba(6, 182, 212, 0.35)",
      "rgba(34, 211, 238, 0.88)",
      A_CYAN_CORE,
    );
    // Armored pod segmentation seams
    if (showMicro) {
      ctx.strokeStyle = A_SEAM;
      ctx.lineWidth = Math.max(0.4, s * 0.0042);
      strokeLine(ctx, -0.18, side * 0.35, -0.18, side * 0.44, s);
      strokeLine(ctx, -0.06, side * 0.35, -0.06, side * 0.44, s);
      ctx.strokeStyle = A_BEVEL_HI;
      strokeLine(ctx, -0.32, side * 0.43, 0.01, side * 0.43, s);
    }
  }

  // 7. Central recessed dark trench & bright glowing cyan-teal spinal lance channel
  ctx.fillStyle = A_TRENCH;
  ctx.beginPath();
  ctx.moveTo(0.08 * s, -0.07 * s);
  ctx.lineTo(0.86 * s, -0.032 * s);
  ctx.lineTo(0.86 * s, 0.032 * s);
  ctx.lineTo(0.08 * s, 0.07 * s);
  ctx.closePath();
  ctx.fill();

  // Outer lance energy halo + crisp core (zero shadowBlur)
  drawGlowSlit(
    ctx,
    [
      [0.14, 0],
      [0.82, 0],
    ],
    s,
    0.032,
    "rgba(6, 182, 212, 0.42)",
    "rgba(34, 211, 238, 0.9)",
    A_CYAN_CORE,
  );
  // Bright elongated diamond capacitor flare at base of spinal lance
  drawAlienBevelPoly(
    ctx,
    [
      [0.12, 0],
      [0.22, -0.05],
      [0.38, 0],
      [0.22, 0.05],
    ],
    s,
    A_CYAN_CORE,
    "rgba(34, 211, 238, 0.95)",
    0.0018,
  );

  // 8. Massive forked forward mandibles with serrated inner teeth & crimson bevels
  for (const side of [-1, 1]) {
    // Inner serrated jaw teeth framing the lance channel
    for (let tx = 0.36; tx <= 0.64; tx += 0.075) {
      drawAlienBevelPoly(
        ctx,
        mirrorY(
          [
            [tx, 0.12],
            [tx + 0.035, 0.078],
            [tx + 0.06, 0.12],
          ],
          side,
        ),
        s,
        A_OBS_HI,
        A_OBS_DEEP,
        0.0038,
      );
    }

    drawAlienBevelPoly(
      ctx,
      mirrorY(A_MANDIBLE_UPPER, side),
      s,
      side < 0 ? A_OBS_TOP : A_OBS_HI,
      side < 0 ? A_OBS_MID : A_OBS_DEEP,
      0.0072,
    );

    // Crimson inner blade bevel along each mandible
    drawAlienBevelPoly(
      ctx,
      mirrorY(
        [
          [0.28, 0.125],
          [0.52, 0.135],
          [0.86, 0.102],
          [0.82, 0.125],
          [0.5, 0.165],
          [0.28, 0.165],
        ],
        side,
      ),
      s,
      side < 0 ? A_CRIMSON_HI : A_CRIMSON,
      A_CRIMSON_DARK,
      0.0048,
    );

    // Outer cheek crimson glowing vent slit
    drawGlowSlit(
      ctx,
      [
        [0.42, side * 0.24],
        [0.58, side * 0.2],
      ],
      s,
      0.01,
      "rgba(244, 63, 94, 0.26)",
      "rgba(244, 63, 94, 0.8)",
      "#ff99ab",
    );

    if (showMicro) {
      ctx.strokeStyle = A_BEVEL_HI;
      ctx.lineWidth = Math.max(0.35, s * 0.004);
      strokeLine(ctx, 0.34, side * 0.31, 0.88, side * 0.145, s);
      ctx.strokeStyle = A_SEAM;
      strokeLine(ctx, 0.52, side * 0.16, 0.56, side * 0.255, s);
      strokeLine(ctx, 0.72, side * 0.14, 0.75, side * 0.205, s);
    }
  }

  // 9. Segmented charcoal-obsidian central carapace spine
  const spineGrad = ctx.createLinearGradient(0, -0.27 * s, 0, 0.27 * s);
  spineGrad.addColorStop(0, A_OBS_TOP);
  spineGrad.addColorStop(0.5, A_OBS_HI);
  spineGrad.addColorStop(1, A_OBS_DEEP);
  tracePoly(ctx, expandSymmetricPoly(A_CARAPACE_UPPER), s);
  ctx.fillStyle = spineGrad;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.75, s * 0.008);
  ctx.stroke();

  // Overlapping hexagonal carapace armor plates
  drawAlienBevelPoly(
    ctx,
    [
      [-0.5, 0],
      [-0.36, -0.17],
      [-0.14, -0.17],
      [0.02, 0],
      [-0.14, 0.17],
      [-0.36, 0.17],
    ],
    s,
    A_OBS_TOP,
    A_OBS_DEEP,
    0.0058,
  );

  // Symmetric multi-slit glowing crimson carapace gill vents (3 stacks per flank)
  for (const side of [-1, 1]) {
    // Aft triple gill stack
    for (let i = 0; i < 3; i++) {
      const gx = -0.45 + i * 0.036;
      drawGlowSlit(
        ctx,
        [
          [gx, side * (0.145 + i * 0.008)],
          [gx + 0.025, side * (0.195 + i * 0.006)],
        ],
        s,
        0.0085,
        "rgba(244, 63, 94, 0.25)",
        "rgba(244, 63, 94, 0.85)",
        "#ff99ab",
      );
    }
    // Mid triple gill stack
    for (let i = 0; i < 3; i++) {
      const gx = -0.22 + i * 0.036;
      drawGlowSlit(
        ctx,
        [
          [gx, side * 0.198],
          [gx + 0.022, side * 0.238],
        ],
        s,
        0.0085,
        "rgba(244, 63, 94, 0.24)",
        "rgba(244, 63, 94, 0.82)",
        "#ff99ab",
      );
    }
    // Fore angled twin gill vents
    for (let i = 0; i < 2; i++) {
      const gx = 0.02 + i * 0.04;
      drawGlowSlit(
        ctx,
        [
          [gx, side * (0.195 - i * 0.022)],
          [gx + 0.038, side * (0.158 - i * 0.02)],
        ],
        s,
        0.009,
        "rgba(244, 63, 94, 0.25)",
        "rgba(244, 63, 94, 0.8)",
        "#ff99ab",
      );
    }
    // Subtle cyan cheek accent inside outer rear thruster cowling
    if (showMicro) {
      drawGlowSlit(
        ctx,
        [
          [-0.66, side * 0.22],
          [-0.59, side * 0.22],
        ],
        s,
        0.0085,
        "rgba(6, 182, 212, 0.24)",
        "rgba(34, 211, 238, 0.82)",
        A_CYAN_CORE,
      );
    }
  }

  // Central aft tail spine louver slats
  ctx.fillStyle = A_TRENCH;
  ctx.fillRect(-0.72 * s, -0.055 * s, 0.18 * s, 0.11 * s);
  if (showMicro) {
    ctx.strokeStyle = A_CRIMSON;
    ctx.lineWidth = Math.max(0.4, s * 0.0045);
    for (let lx = -0.69; lx <= -0.57; lx += 0.032) {
      strokeLine(ctx, lx, -0.042, lx, 0.042, s);
    }
  }

  // 10. Dorsal obsidian-crimson turret mounting pad at (-0.18, 0)
  drawOctagonPath(ctx, -0.18, 0, 0.105, s);
  ctx.fillStyle = A_CRIMSON_DARK;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.55, s * 0.006);
  ctx.stroke();

  const padGrad = ctx.createLinearGradient(-0.26 * s, -0.1 * s, -0.1 * s, 0.1 * s);
  padGrad.addColorStop(0, A_OBS_TOP);
  padGrad.addColorStop(0.5, A_OBS_MID);
  padGrad.addColorStop(1, A_OBS_DEEP);
  drawOctagonPath(ctx, -0.18, 0, 0.088, s);
  ctx.fillStyle = padGrad;
  ctx.fill();
  ctx.strokeStyle = A_CRIMSON;
  ctx.lineWidth = Math.max(0.55, s * 0.0065);
  ctx.stroke();

  ctx.fillStyle = A_TRENCH;
  ctx.beginPath();
  ctx.arc(-0.18 * s, 0, 0.052 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.stroke();

  ctx.fillStyle = A_OBS_HI;
  ctx.beginPath();
  ctx.arc(-0.18 * s, 0, 0.025 * s, 0, Math.PI * 2);
  ctx.fill();
}
