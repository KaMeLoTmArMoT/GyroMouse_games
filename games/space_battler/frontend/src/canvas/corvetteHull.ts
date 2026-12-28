// High-detail procedural Canvas 2D hull renderer for both faction variants
// of the Corvette / Gunship (Human Escort Gunship & Alien Strike Corvette).
// Concept reference: corvettes_concept_sheet_1798246354238.jpg (Human LEFT, Alien RIGHT).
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

function traceMirrorPoly(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  side: number,
): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0] * s, pts[0][1] * side * s);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0] * s, pts[i][1] * side * s);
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
  ctx.lineWidth = Math.max(2.0, s * thickness * 3.1);
  ctx.stroke();

  trace();
  ctx.strokeStyle = midGlow;
  ctx.lineWidth = Math.max(1.2, s * thickness * 1.7);
  ctx.stroke();

  trace();
  ctx.strokeStyle = coreColor;
  ctx.lineWidth = Math.max(0.65, s * thickness * 0.72);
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
  if (s < 24 || count <= 0) return;
  const r = Math.max(0.45, s * 0.0072);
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

  // Tight recessed inner glow inside the nozzle throat
  const throat = ctx.createRadialGradient(x0 + hh * 0.25, yc, hh * 0.08, x0, yc, hh * 1.15);
  throat.addColorStop(0, coreColor);
  throat.addColorStop(0.55, `rgba(${midRgb}, 0.72)`);
  throat.addColorStop(1, `rgba(${outerRgb}, 0)`);
  ctx.fillStyle = throat;
  ctx.beginPath();
  ctx.ellipse(x0, yc, hh * 0.85, hh * 0.92, 0, 0, Math.PI * 2);
  ctx.fill();

  // Sleek tapered feathered exhaust cone
  const jet = ctx.createLinearGradient(x0, yc, x0 - len, yc);
  jet.addColorStop(0, coreColor);
  jet.addColorStop(0.22, `rgba(${midRgb}, 0.75)`);
  jet.addColorStop(0.58, `rgba(${outerRgb}, 0.28)`);
  jet.addColorStop(1, `rgba(${outerRgb}, 0)`);
  ctx.fillStyle = jet;
  ctx.beginPath();
  ctx.moveTo(x0, yc - hh * 0.78);
  ctx.quadraticCurveTo(x0 - len * 0.42, yc - hh * 0.44, x0 - len, yc);
  ctx.quadraticCurveTo(x0 - len * 0.42, yc + hh * 0.44, x0, yc + hh * 0.78);
  ctx.closePath();
  ctx.fill();

  // Narrow white-hot core streak
  const core = ctx.createLinearGradient(x0, yc, x0 - len * 0.48, yc);
  core.addColorStop(0, coreColor);
  core.addColorStop(0.5, `rgba(${midRgb}, 0.65)`);
  core.addColorStop(1, `rgba(${outerRgb}, 0)`);
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.moveTo(x0, yc - hh * 0.36);
  ctx.quadraticCurveTo(x0 - len * 0.24, yc - hh * 0.16, x0 - len * 0.48, yc);
  ctx.quadraticCurveTo(x0 - len * 0.24, yc + hh * 0.16, x0, yc + hh * 0.36);
  ctx.closePath();
  ctx.fill();
}

function scaleDeckPolygons(polys: ReadonlyArray<readonly Point[]>, size: number): HullPolygon[] {
  return polys.map((poly) => poly.map(([x, y]): HullPoint => [x * size, y * size]));
}

// ── Public Entry Points ──────────────────────────────────────────────────────

export function drawCorvetteHull(ctx: CanvasRenderingContext2D, ship: ShipState): void {
  const s = ship.size;
  const isAlien = ship.team === 1;
  ctx.save();
  if (isAlien) {
    drawAlienStrikeCorvette(ctx, s);
  } else {
    drawHumanEscortGunship(ctx, s);
  }
  ctx.restore();
}

export function getHumanCorvetteDeckPolygons(size = 32): HullPolygon[] {
  return scaleDeckPolygons([H_DECK_POLY], size);
}

export function getAlienCorvetteDeckPolygons(size = 30): HullPolygon[] {
  return scaleDeckPolygons([A_DECK_POLY], size);
}

// ═════════════════════════════════════════════════════════════════════════════
// HUMAN ESCORT GUNSHIP (Chunky Brutalist Wedge-Hexagonal Hull, team === 0)
// Canonical turret pads:
//   - Forward dorsal: (+0.18 * s, 0)
//   - Port flank:     (-0.22 * s, -0.42 * s)
//   - Starboard flank:(-0.22 * s, +0.42 * s)
// ═════════════════════════════════════════════════════════════════════════════

const H_STEEL_TOP = "#828c97";
const H_STEEL_HI = "#68727e";
const H_STEEL_MID = "#4c5560";
const H_STEEL_LO = "#353c45";
const H_STEEL_DEEP = "#21262d";
const H_TRENCH = "#12161c";
const H_SEAM = "rgba(7, 10, 15, 0.92)";
const H_BEVEL_HI = "rgba(222, 232, 242, 0.38)";
const H_BEVEL_SOFT = "rgba(186, 198, 212, 0.2)";
const H_AMBER = "#c98524";
const H_AMBER_HI = "#e4a235";
const H_AMBER_DARK = "#241d14";
const H_CYAN = "#38bdf8";
const H_CYAN_CORE = "#e6faff";

// Canonical hoisted Human Corvette hull silhouette (symmetric around Y=0)
const H_DECK_UPPER: readonly Point[] = [
  [-0.78, 0.0],
  [-0.78, 0.44],
  [-0.54, 0.47],
  [-0.38, 0.72],
  [-0.08, 0.72],
  [0.16, 0.48],
  [0.52, 0.44],
  [0.84, 0.3],
  [0.94, 0.16],
  [0.94, 0.0],
];
const H_DECK_POLY: readonly Point[] = expandSymmetricPoly(H_DECK_UPPER);

const H_SPONSON_UPPER: readonly Point[] = [
  [-0.55, 0.26],
  [-0.55, 0.46],
  [-0.38, 0.72],
  [-0.08, 0.72],
  [0.14, 0.48],
  [0.14, 0.26],
];

const H_BOW_CHEEK_UPPER: readonly Point[] = [
  [0.06, 0.22],
  [0.16, 0.47],
  [0.52, 0.43],
  [0.84, 0.29],
  [0.92, 0.15],
  [0.44, 0.18],
];

const H_DORSAL_SPINE_UPPER: readonly Point[] = [
  [-0.72, 0.0],
  [-0.72, 0.18],
  [-0.44, 0.2],
  [-0.32, 0.24],
  [0.36, 0.23],
  [0.52, 0.16],
  [0.54, 0.0],
];

const H_BOW_GLACIS_UPPER: readonly Point[] = [
  [0.42, 0.0],
  [0.42, 0.21],
  [0.78, 0.18],
  [0.92, 0.13],
  [0.92, 0.0],
];

const H_TURRET_PADS: ReadonlyArray<{ x: number; y: number; r: number }> = [
  { x: 0.18, y: 0.0, r: 0.145 },
  { x: -0.22, y: -0.42, r: 0.132 },
  { x: -0.22, y: 0.42, r: 0.132 },
];

function drawHumanBevelPoly(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  topCol: string,
  botCol: string,
  lineScale = 0.011,
  highlightTopEdge = true,
): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const g = ctx.createLinearGradient(-0.2 * s, minY * s, 0.2 * s, maxY * s);
  g.addColorStop(0, topCol);
  g.addColorStop(1, botCol);
  tracePoly(ctx, pts, s);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.65, s * lineScale);
  ctx.lineJoin = "bevel";
  ctx.stroke();

  if (highlightTopEdge && s >= 16 && pts.length >= 2) {
    ctx.strokeStyle = H_BEVEL_HI;
    ctx.lineWidth = Math.max(0.42, s * lineScale * 0.54);
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
    ctx.lineTo(pts[1][0] * s, pts[1][1] * s);
    ctx.stroke();
  }
}

function drawHumanTurretPad(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  s: number,
  showMicro: boolean,
): void {
  // Recessed dark octagonal base plinth
  drawOctagonPath(ctx, x, y, r * 1.12, s);
  ctx.fillStyle = H_TRENCH;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.55, s * 0.009);
  ctx.stroke();

  // Raised armored octagonal turret pad
  const padGrad = ctx.createLinearGradient((x - r) * s, (y - r) * s, (x + r) * s, (y + r) * s);
  padGrad.addColorStop(0, H_STEEL_TOP);
  padGrad.addColorStop(0.5, H_STEEL_MID);
  padGrad.addColorStop(1, H_STEEL_LO);
  drawOctagonPath(ctx, x, y, r, s);
  ctx.fillStyle = padGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.5, s * 0.0085);
  ctx.stroke();

  // Upper-left lit bevel arc on the ring
  if (showMicro) {
    ctx.strokeStyle = H_BEVEL_HI;
    ctx.lineWidth = Math.max(0.42, s * 0.006);
    ctx.beginPath();
    ctx.arc(x * s, y * s, r * 0.84 * s, Math.PI * 0.85, Math.PI * 1.85);
    ctx.stroke();
  }

  // Dark recessed mounting collar ring
  ctx.fillStyle = H_STEEL_DEEP;
  ctx.beginPath();
  ctx.arc(x * s, y * s, r * 0.66 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.45, s * 0.007);
  ctx.stroke();

  // Inner metallic turret ring + center alignment boss
  ctx.fillStyle = H_STEEL_MID;
  ctx.beginPath();
  ctx.arc(x * s, y * s, r * 0.48 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.stroke();

  ctx.fillStyle = H_STEEL_TOP;
  ctx.beginPath();
  ctx.arc((x - r * 0.05) * s, (y - r * 0.05) * s, r * 0.22 * s, 0, Math.PI * 2);
  ctx.fill();
}

function drawHumanEscortGunship(ctx: CanvasRenderingContext2D, s: number): void {
  const showMicro = s >= 18;

  // 1. Twin stern thrusters with tight recessed cyan glow & tapered plume
  for (const side of [-1, 1]) {
    const yc = side * 0.3;
    drawRecessedThrusterPlume(
      ctx,
      -0.9,
      yc,
      0.34,
      0.088,
      s,
      H_CYAN_CORE,
      "56, 189, 248",
      "14, 165, 233",
    );

    // Exhaust nozzle housing bell attached flush to stern nacelle
    const bellGrad = ctx.createLinearGradient(0, (yc - 0.11) * s, 0, (yc + 0.11) * s);
    bellGrad.addColorStop(0, "#4e5762");
    bellGrad.addColorStop(0.5, "#262c34");
    bellGrad.addColorStop(1, "#15191f");
    ctx.fillStyle = bellGrad;
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.65, s * 0.011);
    ctx.beginPath();
    ctx.moveTo(-0.91 * s, (yc - 0.082) * s);
    ctx.lineTo(-0.76 * s, (yc - 0.112) * s);
    ctx.lineTo(-0.76 * s, (yc + 0.112) * s);
    ctx.lineTo(-0.91 * s, (yc + 0.082) * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner recessed cyan emitter rim inside nozzle throat
    ctx.fillStyle = "rgba(125, 211, 252, 0.85)";
    ctx.fillRect(-0.91 * s, (yc - 0.062) * s, 0.022 * s, 0.124 * s);

    if (showMicro) {
      ctx.strokeStyle = H_BEVEL_SOFT;
      ctx.lineWidth = Math.max(0.4, s * 0.007);
      strokeLine(ctx, -0.855, yc - 0.09, -0.855, yc + 0.09, s);
      strokeLine(ctx, -0.805, yc - 0.098, -0.805, yc + 0.098, s);
    }
  }

  // 2. Main brutalist wedge-hexagonal base hull (matches getHumanCorvetteDeckPolygons)
  const baseGrad = ctx.createLinearGradient(0, -0.72 * s, 0, 0.72 * s);
  baseGrad.addColorStop(0, H_STEEL_TOP);
  baseGrad.addColorStop(0.28, H_STEEL_HI);
  baseGrad.addColorStop(0.62, H_STEEL_MID);
  baseGrad.addColorStop(1, H_STEEL_LO);
  tracePoly(ctx, H_DECK_POLY, s);
  ctx.fillStyle = baseGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.95, s * 0.017);
  ctx.lineJoin = "bevel";
  ctx.stroke();

  // Crisp subtle blue-steel edge rim at tiny tactical scales for instant IFF readability
  if (s <= 28) {
    ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
    ctx.lineWidth = Math.max(0.65, s * 0.022);
    ctx.stroke();
  }

  // 3. Stern armored nacelle cowlings flanking center exhaust block
  for (const side of [-1, 1]) {
    drawHumanBevelPoly(
      ctx,
      mirrorY(
        [
          [-0.78, 0.18],
          [-0.53, 0.18],
          [-0.53, 0.43],
          [-0.76, 0.43],
          [-0.79, 0.36],
        ],
        side,
      ),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.011,
    );
    // Tiny stern amber flank marker tick (concept sheet detail)
    ctx.fillStyle = H_AMBER_HI;
    ctx.fillRect(-0.74 * s, (side < 0 ? -0.43 : 0.39) * s, 0.065 * s, 0.036 * s);
    if (showMicro) {
      drawRivetRow(ctx, -0.71, side * 0.24, -0.57, side * 0.24, 3, s, H_BEVEL_HI);
    }
  }

  // Center stern recessed bulkhead block
  drawHumanBevelPoly(
    ctx,
    [
      [-0.8, -0.14],
      [-0.64, -0.16],
      [-0.64, 0.16],
      [-0.8, 0.14],
    ],
    s,
    H_STEEL_MID,
    H_STEEL_DEEP,
    0.01,
    false,
  );

  // 4. Wide hexagonal flank sponsons (port & starboard)
  for (const side of [-1, 1]) {
    drawHumanBevelPoly(
      ctx,
      mirrorY(H_SPONSON_UPPER, side),
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.012,
    );

    // Inner beveled frame seam on sponson
    const inner = mirrorY(
      [
        [-0.49, 0.3],
        [-0.36, 0.64],
        [-0.1, 0.64],
        [0.06, 0.45],
        [0.06, 0.3],
      ],
      side,
    );
    traceMirrorPoly(ctx, inner, s, 1);
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.5, s * 0.0085);
    ctx.stroke();

    if (showMicro) {
      // Diagonal armor rib lines fanning from outer sponson corners
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.42, s * 0.007);
      strokeLine(ctx, -0.38, side * 0.72, -0.36, side * 0.64, s);
      strokeLine(ctx, -0.08, side * 0.72, -0.1, side * 0.64, s);
      strokeLine(ctx, -0.22, side * 0.64, -0.22, side * 0.72, s);
      // Top-left specular bevel line on leading outer edge
      ctx.strokeStyle = H_BEVEL_HI;
      ctx.lineWidth = Math.max(0.4, s * 0.006);
      strokeLine(ctx, -0.36, side * 0.695, -0.1, side * 0.695, s);
      drawRivetRow(ctx, -0.34, side * 0.67, -0.12, side * 0.67, 4, s, H_BEVEL_HI);
    }
  }

  // Prominent amber flank hazard stripe band (concept art signature!)
  for (const side of [-1, 1]) {
    const cheekPts = mirrorY(H_BOW_CHEEK_UPPER, side);
    drawHumanBevelPoly(
      ctx,
      cheekPts,
      s,
      side < 0 ? H_STEEL_TOP : H_STEEL_HI,
      side < 0 ? H_STEEL_MID : H_STEEL_LO,
      0.012,
    );

    const hzPts = mirrorY(
      [
        [0.17, 0.305],
        [0.54, 0.275],
        [0.57, 0.345],
        [0.19, 0.388],
      ],
      side,
    );
    ctx.save();
    tracePoly(ctx, hzPts, s);
    ctx.clip();
    ctx.fillStyle = H_AMBER;
    ctx.fillRect(0.14 * s, Math.min(side * 0.24, side * 0.42) * s, 0.46 * s, 0.19 * s);
    // Diagonal dark hazard bars across rear half of the amber stripe
    ctx.fillStyle = H_AMBER_DARK;
    for (let hx = 0.15; hx < 0.37; hx += 0.044) {
      ctx.beginPath();
      ctx.moveTo(hx * s, side * 0.25 * s);
      ctx.lineTo((hx + 0.02) * s, side * 0.25 * s);
      ctx.lineTo((hx - 0.014) * s, side * 0.42 * s);
      ctx.lineTo((hx - 0.034) * s, side * 0.42 * s);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Subtle dark border enclosing hazard band
    tracePoly(ctx, hzPts, s);
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.45, s * 0.007);
    ctx.stroke();

    // Forward vertical cooling grille slots beside dorsal spine
    if (showMicro) {
      ctx.fillStyle = H_TRENCH;
      const vx = 0.27;
      const vy = side < 0 ? -0.272 : 0.214;
      ctx.fillRect(vx * s, vy * s, 0.08 * s, 0.058 * s);
      ctx.strokeStyle = H_STEEL_TOP;
      ctx.lineWidth = Math.max(0.35, s * 0.0055);
      for (let gx = vx + 0.018; gx < vx + 0.072; gx += 0.02) {
        strokeLine(ctx, gx, vy + 0.008, gx, vy + 0.05, s);
      }

      // Cheek panel seam & rivets
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.42, s * 0.007);
      strokeLine(ctx, 0.6, side * 0.22, 0.65, side * 0.38, s);
      strokeLine(ctx, 0.76, side * 0.19, 0.8, side * 0.3, s);
      strokeLine(ctx, 0.18, side * 0.42, 0.56, side * 0.37, s);
      drawRivetRow(ctx, 0.46, side * 0.39, 0.74, side * 0.32, 4, s, H_BEVEL_HI);
    }
  }

  // 6. Heavy beveled bow glacis slab ahead of bridge
  const glacisGrad = ctx.createLinearGradient(0.42 * s, -0.21 * s, 0.92 * s, 0.21 * s);
  glacisGrad.addColorStop(0, H_STEEL_TOP);
  glacisGrad.addColorStop(0.55, H_STEEL_HI);
  glacisGrad.addColorStop(1, H_STEEL_MID);
  tracePoly(ctx, expandSymmetricPoly(H_BOW_GLACIS_UPPER), s);
  ctx.fillStyle = glacisGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.7, s * 0.012);
  ctx.stroke();

  // Inner armored nose plate
  drawHumanBevelPoly(
    ctx,
    [
      [0.58, -0.11],
      [0.86, -0.09],
      [0.91, -0.06],
      [0.91, 0.06],
      [0.86, 0.09],
      [0.58, 0.11],
    ],
    s,
    H_STEEL_HI,
    H_STEEL_LO,
    0.009,
  );
  if (showMicro) {
    ctx.strokeStyle = H_BEVEL_HI;
    ctx.lineWidth = Math.max(0.42, s * 0.0065);
    strokeLine(ctx, 0.6, -0.095, 0.85, -0.075, s);
    ctx.strokeStyle = H_SEAM;
    strokeLine(ctx, 0.74, -0.1, 0.74, 0.1, s);
  }

  // 7. Central raised dorsal spine & armored bridge superstructure
  const spineGrad = ctx.createLinearGradient(0, -0.24 * s, 0, 0.24 * s);
  spineGrad.addColorStop(0, H_STEEL_TOP);
  spineGrad.addColorStop(0.48, H_STEEL_HI);
  spineGrad.addColorStop(1, H_STEEL_LO);
  tracePoly(ctx, expandSymmetricPoly(H_DORSAL_SPINE_UPPER), s);
  ctx.fillStyle = spineGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.8, s * 0.013);
  ctx.stroke();

  // Rear cooling intake louvers on stern spine
  ctx.fillStyle = H_TRENCH;
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.45, s * 0.007);
  ctx.fillRect(-0.63 * s, -0.115 * s, 0.15 * s, 0.23 * s);
  ctx.strokeRect(-0.63 * s, -0.115 * s, 0.15 * s, 0.23 * s);
  if (showMicro) {
    ctx.strokeStyle = H_STEEL_TOP;
    ctx.lineWidth = Math.max(0.45, s * 0.0075);
    for (let lx = -0.605; lx <= -0.5; lx += 0.028) {
      strokeLine(ctx, lx, -0.095, lx, 0.095, s);
    }
  }

  // Raised midship command hatch / reactor housing
  drawHumanBevelPoly(
    ctx,
    [
      [-0.43, -0.135],
      [-0.08, -0.135],
      [-0.03, -0.1],
      [-0.03, 0.1],
      [-0.08, 0.135],
      [-0.43, 0.135],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_MID,
    0.01,
  );
  // Central square armored cupola hatch
  drawHumanBevelPoly(
    ctx,
    [
      [-0.36, -0.075],
      [-0.18, -0.075],
      [-0.18, 0.075],
      [-0.36, 0.075],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_LO,
    0.0085,
  );
  if (showMicro) {
    strokeLine(ctx, -0.27, -0.13, -0.27, -0.075, s);
    strokeLine(ctx, -0.27, 0.075, -0.27, 0.13, s);
  }

  // 8. Recessed cyan bridge visor chevron cleanly ahead of forward turret pad
  ctx.fillStyle = H_TRENCH;
  ctx.beginPath();
  ctx.moveTo(0.39 * s, -0.155 * s);
  ctx.lineTo(0.525 * s, -0.085 * s);
  ctx.lineTo(0.545 * s, 0);
  ctx.lineTo(0.525 * s, 0.085 * s);
  ctx.lineTo(0.39 * s, 0.155 * s);
  ctx.lineTo(0.37 * s, 0.105 * s);
  ctx.lineTo(0.47 * s, 0.055 * s);
  ctx.lineTo(0.48 * s, 0);
  ctx.lineTo(0.47 * s, -0.055 * s);
  ctx.lineTo(0.37 * s, -0.105 * s);
  ctx.closePath();
  ctx.fill();
  drawGlowSlit(
    ctx,
    [
      [0.405, -0.125],
      [0.502, -0.068],
      [0.512, 0],
      [0.502, 0.068],
      [0.405, 0.125],
    ],
    s,
    0.022,
    "rgba(56, 189, 248, 0.34)",
    "rgba(56, 189, 248, 0.78)",
    H_CYAN_CORE,
  );

  // Small forward armor rim brow over bridge
  drawHumanBevelPoly(
    ctx,
    [
      [0.355, -0.092],
      [0.435, -0.062],
      [0.445, 0],
      [0.435, 0.062],
      [0.355, 0.092],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_MID,
    0.008,
  );

  // 9. Three raised octagonal turret pads at exact canonical coordinates
  for (const pad of H_TURRET_PADS) {
    drawHumanTurretPad(ctx, pad.x, pad.y, pad.r, s, showMicro);
  }

  // Forward amber corner running pips on bow shoulder
  if (showMicro) {
    ctx.fillStyle = H_CYAN;
    ctx.fillRect(0.84 * s, -0.19 * s, 0.026 * s, 0.02 * s);
    ctx.fillRect(0.84 * s, 0.17 * s, 0.026 * s, 0.02 * s);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// ALIEN STRIKE CORVETTE (Swept-Wing Obsidian-Crimson Arrowhead, team === 1)
// Canonical turret pads:
//   - Central dorsal:     (-0.10 * s, 0)
//   - Port wing pod:      (-0.18 * s, -0.46 * s)
//   - Starboard wing pod: (-0.18 * s, +0.46 * s)
// ═════════════════════════════════════════════════════════════════════════════

const A_OBS_TOP = "#4c4246";
const A_OBS_HI = "#382f34";
const A_OBS_MID = "#272025";
const A_OBS_DEEP = "#110d11";
const A_TRENCH = "#090609";
const A_SEAM = "rgba(4, 2, 5, 0.94)";
const A_BEVEL_HI = "rgba(220, 198, 204, 0.24)";
const A_CRIMSON = "#bf2b35";
const A_CRIMSON_HI = "#e43e47";
const A_CRIMSON_DARK = "#6b151c";
const A_CYAN_CORE = "#ecfdff";

// Canonical hoisted Alien Corvette hull silhouette (symmetric around Y=0)
const A_DECK_UPPER: readonly Point[] = [
  [-0.78, 0.0],
  [-0.78, 0.15],
  [-0.74, 0.22],
  [-0.74, 0.4],
  [-0.56, 0.45],
  [-0.42, 0.62],
  [-0.34, 0.84],
  [-0.14, 0.84],
  [0.14, 0.42],
  [0.32, 0.34],
  [0.64, 0.24],
  [1.04, 0.08],
  [0.9, 0.05],
  [0.64, 0.0],
];
const A_DECK_POLY: readonly Point[] = expandSymmetricPoly(A_DECK_UPPER);

const A_WING_UPPER: readonly Point[] = [
  [-0.56, 0.4],
  [-0.42, 0.62],
  [-0.34, 0.84],
  [-0.14, 0.84],
  [0.14, 0.42],
  [-0.08, 0.24],
  [-0.46, 0.26],
];

const A_WING_TRIM_UPPER: readonly Point[] = [
  [-0.34, 0.84],
  [-0.14, 0.84],
  [0.12, 0.45],
  [0.05, 0.45],
  [-0.18, 0.78],
  [-0.31, 0.78],
];

const A_MANDIBLE_UPPER: readonly Point[] = [
  [0.24, 0.25],
  [0.58, 0.21],
  [1.04, 0.08],
  [0.88, 0.05],
  [0.56, 0.1],
  [0.34, 0.12],
];

const A_SPINE_UPPER: readonly Point[] = [
  [-0.72, 0.0],
  [-0.72, 0.15],
  [-0.42, 0.22],
  [0.14, 0.22],
  [0.46, 0.11],
  [0.62, 0.0],
];

const A_TURRET_PADS: ReadonlyArray<{ x: number; y: number; r: number }> = [
  { x: -0.1, y: 0.0, r: 0.142 },
  { x: -0.18, y: -0.46, r: 0.13 },
  { x: -0.18, y: 0.46, r: 0.13 },
];

function drawAlienBevelPoly(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  topCol: string,
  botCol: string,
  lineScale = 0.011,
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

function drawAlienCarapacePad(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  s: number,
  showMicro: boolean,
): void {
  // Raised crimson-rimmed hexagonal/octagonal carapace plinth
  drawOctagonPath(ctx, x, y, r * 1.15, s);
  ctx.fillStyle = A_CRIMSON_DARK;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.55, s * 0.009);
  ctx.stroke();

  // Sharp obsidian armored housing
  const padGrad = ctx.createLinearGradient((x - r) * s, (y - r) * s, (x + r) * s, (y + r) * s);
  padGrad.addColorStop(0, A_OBS_TOP);
  padGrad.addColorStop(0.52, A_OBS_MID);
  padGrad.addColorStop(1, A_OBS_DEEP);
  drawOctagonPath(ctx, x, y, r, s);
  ctx.fillStyle = padGrad;
  ctx.fill();
  ctx.strokeStyle = A_CRIMSON;
  ctx.lineWidth = Math.max(0.65, s * 0.011);
  ctx.stroke();

  // Recessed dark turret well
  ctx.fillStyle = A_TRENCH;
  ctx.beginPath();
  ctx.arc(x * s, y * s, r * 0.68 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.45, s * 0.007);
  ctx.stroke();

  // Crimson inner mounting ring
  ctx.fillStyle = A_CRIMSON;
  ctx.beginPath();
  ctx.arc(x * s, y * s, r * 0.48 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.stroke();

  // Dark gunmetal/obsidian center core
  ctx.fillStyle = A_OBS_HI;
  ctx.beginPath();
  ctx.arc(x * s, y * s, r * 0.25 * s, 0, Math.PI * 2);
  ctx.fill();

  if (showMicro) {
    ctx.strokeStyle = A_BEVEL_HI;
    ctx.lineWidth = Math.max(0.38, s * 0.0055);
    ctx.beginPath();
    ctx.arc(x * s, y * s, r * 0.85 * s, Math.PI * 0.9, Math.PI * 1.75);
    ctx.stroke();
  }
}

function drawAlienStrikeCorvette(ctx: CanvasRenderingContext2D, s: number): void {
  const showMicro = s >= 18;

  // 1. Triple stern thrusters with tight recessed orange-red glow & tapered plumes
  const thrusters: ReadonlyArray<{ x: number; y: number; hh: number; len: number }> = [
    { x: -0.84, y: -0.31, hh: 0.072, len: 0.3 },
    { x: -0.86, y: 0.0, hh: 0.082, len: 0.38 },
    { x: -0.84, y: 0.31, hh: 0.072, len: 0.3 },
  ];
  for (const t of thrusters) {
    drawRecessedThrusterPlume(
      ctx,
      t.x,
      t.y,
      t.len,
      t.hh,
      s,
      "#fff1e0",
      "251, 146, 60",
      "220, 38, 38",
    );

    // Dark obsidian thruster collar nozzle
    const bellGrad = ctx.createLinearGradient(
      0,
      (t.y - t.hh * 1.35) * s,
      0,
      (t.y + t.hh * 1.35) * s,
    );
    bellGrad.addColorStop(0, A_OBS_TOP);
    bellGrad.addColorStop(0.55, A_OBS_MID);
    bellGrad.addColorStop(1, A_TRENCH);
    ctx.fillStyle = bellGrad;
    ctx.strokeStyle = A_SEAM;
    ctx.lineWidth = Math.max(0.6, s * 0.01);
    ctx.beginPath();
    ctx.moveTo(t.x * s, (t.y - t.hh * 1.05) * s);
    ctx.lineTo((t.x + 0.14) * s, (t.y - t.hh * 1.35) * s);
    ctx.lineTo((t.x + 0.14) * s, (t.y + t.hh * 1.35) * s);
    ctx.lineTo(t.x * s, (t.y + t.hh * 1.05) * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner crimson-amber nozzle throat glow
    ctx.fillStyle = "rgba(251, 113, 80, 0.9)";
    ctx.fillRect(t.x * s, (t.y - t.hh * 0.72) * s, 0.024 * s, t.hh * 1.44 * s);
  }

  // 2. Wingtip micro-antenna spikes (signature concept silhouette detail)
  if (showMicro) {
    ctx.strokeStyle = A_CRIMSON;
    ctx.lineWidth = Math.max(0.55, s * 0.01);
    for (const side of [-1, 1]) {
      strokeLine(ctx, -0.17, side * 0.84, -0.05, side * 0.84, s);
    }
  }

  // 3. Main swept-wing obsidian arrowhead chassis (matches getAlienCorvetteDeckPolygons)
  const hullGrad = ctx.createLinearGradient(0, -0.84 * s, 0, 0.84 * s);
  hullGrad.addColorStop(0, A_OBS_TOP);
  hullGrad.addColorStop(0.28, A_OBS_HI);
  hullGrad.addColorStop(0.62, A_OBS_MID);
  hullGrad.addColorStop(1, A_OBS_DEEP);
  tracePoly(ctx, A_DECK_POLY, s);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.95, s * 0.017);
  ctx.lineJoin = "miter";
  ctx.stroke();

  // Subtle crimson silhouette rim for instant tactical zoom readability
  if (s <= 28) {
    ctx.strokeStyle = "rgba(228, 62, 71, 0.6)";
    ctx.lineWidth = Math.max(0.65, s * 0.022);
    ctx.stroke();
  }

  // 4. Swept delta wings + crisp crimson leading/trailing trim blades
  for (const side of [-1, 1]) {
    drawAlienBevelPoly(
      ctx,
      mirrorY(A_WING_UPPER, side),
      s,
      side < 0 ? A_OBS_TOP : A_OBS_HI,
      side < 0 ? A_OBS_MID : A_OBS_DEEP,
      0.011,
    );

    // Leading-edge crimson armor blade trim
    drawAlienBevelPoly(
      ctx,
      mirrorY(A_WING_TRIM_UPPER, side),
      s,
      side < 0 ? A_CRIMSON_HI : A_CRIMSON,
      A_CRIMSON_DARK,
      0.0085,
    );

    // Trailing stern wing fin crimson accent
    drawAlienBevelPoly(
      ctx,
      mirrorY(
        [
          [-0.71, 0.39],
          [-0.49, 0.45],
          [-0.44, 0.56],
          [-0.65, 0.43],
        ],
        side,
      ),
      s,
      A_CRIMSON,
      A_CRIMSON_DARK,
      0.0075,
    );

    // Internal angular chitinous wing plate seams
    if (showMicro) {
      ctx.strokeStyle = A_SEAM;
      ctx.lineWidth = Math.max(0.45, s * 0.0075);
      strokeLine(ctx, -0.45, side * 0.56, -0.14, side * 0.68, s);
      strokeLine(ctx, -0.14, side * 0.68, -0.02, side * 0.44, s);
      ctx.strokeStyle = A_BEVEL_HI;
      ctx.lineWidth = Math.max(0.36, s * 0.0055);
      strokeLine(ctx, -0.32, side * 0.78, 0.04, side * 0.45, s);
    }

    // Cheek gill intake ribs along forward wing root
    if (showMicro) {
      ctx.strokeStyle = A_TRENCH;
      ctx.lineWidth = Math.max(0.5, s * 0.01);
      for (let gx = 0.21; gx <= 0.37; gx += 0.036) {
        const gy = 0.3 - (gx - 0.21) * 0.34;
        strokeLine(ctx, gx, side * gy, gx + 0.02, side * (gy + 0.05), s);
      }
    }
  }

  // 5. Recessed inner dark central cleft between forward split mandibles
  ctx.fillStyle = A_TRENCH;
  ctx.beginPath();
  ctx.moveTo(0.46 * s, -0.13 * s);
  ctx.lineTo(0.92 * s, -0.055 * s);
  ctx.lineTo(0.92 * s, 0.055 * s);
  ctx.lineTo(0.46 * s, 0.13 * s);
  ctx.closePath();
  ctx.fill();

  // Inner armored nose tongue inside cleft
  drawAlienBevelPoly(
    ctx,
    [
      [0.48, -0.06],
      [0.72, -0.04],
      [0.76, 0],
      [0.72, 0.04],
      [0.48, 0.06],
    ],
    s,
    A_OBS_HI,
    A_OBS_DEEP,
    0.008,
  );

  // 6. Predatory split-mandible bow pincers with crisp crimson outer blades
  for (const side of [-1, 1]) {
    drawAlienBevelPoly(
      ctx,
      mirrorY(A_MANDIBLE_UPPER, side),
      s,
      side < 0 ? A_OBS_TOP : A_OBS_HI,
      side < 0 ? A_OBS_MID : A_OBS_DEEP,
      0.011,
    );

    // Sharp crimson outer mandible edge trim
    drawAlienBevelPoly(
      ctx,
      mirrorY(
        [
          [0.36, 0.23],
          [0.64, 0.195],
          [1.04, 0.08],
          [0.9, 0.09],
          [0.6, 0.155],
          [0.38, 0.185],
        ],
        side,
      ),
      s,
      side < 0 ? A_CRIMSON_HI : A_CRIMSON,
      A_CRIMSON_DARK,
      0.008,
    );

    if (showMicro) {
      ctx.strokeStyle = A_BEVEL_HI;
      ctx.lineWidth = Math.max(0.38, s * 0.0055);
      strokeLine(ctx, 0.44, side * 0.18, 0.88, side * 0.085, s);
    }
  }

  // 7. Central obsidian dorsal carapace spine + stern crimson louver recess
  const spineGrad = ctx.createLinearGradient(0, -0.22 * s, 0, 0.22 * s);
  spineGrad.addColorStop(0, A_OBS_TOP);
  spineGrad.addColorStop(0.5, A_OBS_HI);
  spineGrad.addColorStop(1, A_OBS_DEEP);
  tracePoly(ctx, expandSymmetricPoly(A_SPINE_UPPER), s);
  ctx.fillStyle = spineGrad;
  ctx.fill();
  ctx.strokeStyle = A_SEAM;
  ctx.lineWidth = Math.max(0.75, s * 0.012);
  ctx.stroke();

  // Sharp inner crimson diamond outline framing midship carapace
  tracePoly(
    ctx,
    [
      [-0.3, 0],
      [-0.14, -0.19],
      [0.14, -0.18],
      [0.32, 0],
      [0.14, 0.18],
      [-0.14, 0.19],
    ],
    s,
  );
  ctx.strokeStyle = A_CRIMSON;
  ctx.lineWidth = Math.max(0.6, s * 0.01);
  ctx.stroke();

  // Stern central cooling vent slits between rear nacelles
  ctx.fillStyle = A_TRENCH;
  ctx.fillRect(-0.62 * s, -0.075 * s, 0.18 * s, 0.15 * s);
  if (showMicro) {
    ctx.strokeStyle = A_OBS_TOP;
    ctx.lineWidth = Math.max(0.45, s * 0.0075);
    for (let lx = -0.58; lx <= -0.47; lx += 0.035) {
      strokeLine(ctx, lx, -0.058, lx, 0.058, s);
    }
  }

  // 8. Central glowing cyan-white energy core slit in forward arrowhead (clean gap from dorsal pad)
  ctx.fillStyle = A_TRENCH;
  ctx.beginPath();
  ctx.moveTo(0.16 * s, -0.044 * s);
  ctx.lineTo(0.34 * s, -0.038 * s);
  ctx.lineTo(0.57 * s, 0);
  ctx.lineTo(0.34 * s, 0.038 * s);
  ctx.lineTo(0.16 * s, 0.044 * s);
  ctx.closePath();
  ctx.fill();
  drawGlowSlit(
    ctx,
    [
      [0.19, 0],
      [0.52, 0],
    ],
    s,
    0.028,
    "rgba(56, 189, 248, 0.36)",
    "rgba(56, 189, 248, 0.85)",
    A_CYAN_CORE,
  );

  // Small forward diamond nose trim framing energy core
  ctx.strokeStyle = A_CRIMSON;
  ctx.lineWidth = Math.max(0.48, s * 0.008);
  tracePoly(
    ctx,
    [
      [0.12, -0.08],
      [0.35, -0.09],
      [0.62, 0],
      [0.35, 0.09],
      [0.12, 0.08],
    ],
    s,
  );
  ctx.stroke();

  // 9. Three raised crimson carapace turret pads at exact canonical coordinates
  for (const pad of A_TURRET_PADS) {
    drawAlienCarapacePad(ctx, pad.x, pad.y, pad.r, s, showMicro);
  }
}
