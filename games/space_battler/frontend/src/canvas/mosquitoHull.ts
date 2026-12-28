// High-detail procedural Canvas 2D hull renderer for both faction variants
// (Human & Alien) of the Mosquito interceptor.
// Approved concept: mosquito_interceptor_sheet_v2 (Human TOP, Alien BOTTOM).
// Style refs: human_v2_heavy_slab (cast gunmetal) & alien_v1_monolith_base (obsidian/crimson).
// Coordinate frame: nose RIGHT (+X), stern LEFT (-X), centered at (0, 0).
// Scaled by ship.size (reference combat size = 5, baked into ShipSpriteCache at high res).

import type { ShipState } from "../types/combat";

type Point = readonly [number, number];

// ── Shared geometry helpers ──────────────────────────────────────────────────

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

function traceSymmetricPoly(
  ctx: CanvasRenderingContext2D,
  upperPts: readonly Point[],
  s: number,
): void {
  ctx.beginPath();
  ctx.moveTo(upperPts[0][0] * s, upperPts[0][1] * s);
  for (let i = 1; i < upperPts.length; i++) {
    ctx.lineTo(upperPts[i][0] * s, upperPts[i][1] * s);
  }
  for (let i = upperPts.length - 1; i >= 0; i--) {
    if (upperPts[i][1] === 0 && (i === 0 || i === upperPts.length - 1)) continue;
    ctx.lineTo(upperPts[i][0] * s, -upperPts[i][1] * s);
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

function strokeMirrorLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  s: number,
  side: number,
): void {
  strokeLine(ctx, x1, y1 * side, x2, y2 * side, s);
}

// ── Human Mosquito Palette (cast gunmetal + blue team trim + amber hazards) ─

const H_STEEL_TOP = "#848d98";
const H_STEEL_HI = "#68727e";
const H_STEEL_MID = "#4c545f";
const H_STEEL_LO = "#343b44";
const H_STEEL_DEEP = "#20252d";
const H_TRENCH = "#0f1217";
const H_SEAM = "rgba(8, 10, 14, 0.86)";
const H_BEVEL_HI = "rgba(220, 228, 238, 0.44)";
const H_BEVEL_SOFT = "rgba(186, 198, 212, 0.22)";
const H_AMBER = "#d99322";
const H_AMBER_DARK = "#1a1612";
const H_BLUE_BRIGHT = "#e0f2fe";

// ── Human Mosquito Geometry (matched to mosquito_interceptor_sheet_v2) ───────

// Long sleek needle-dart proportions: nose tip +1.18, pitot +1.30, stern bells -0.90
const H_MAIN_WING: readonly Point[] = [
  [-0.08, 0.22],
  [-0.28, 0.3],
  [-0.44, 0.56],
  [-0.6, 0.56],
  [-0.68, 0.34],
  [-0.72, 0.22],
];

const H_MAIN_WING_PANEL: readonly Point[] = [
  [-0.24, 0.29],
  [-0.42, 0.51],
  [-0.55, 0.51],
  [-0.62, 0.31],
  [-0.52, 0.26],
];

const H_CANARD: readonly Point[] = [
  [0.64, 0.072],
  [0.54, 0.205],
  [0.49, 0.195],
  [0.515, 0.095],
];

const H_TAIL_FIN: readonly Point[] = [
  [-0.48, 0.175],
  [-0.74, 0.38],
  [-0.84, 0.365],
  [-0.69, 0.185],
];

const H_FUSELAGE_UPPER: readonly Point[] = [
  [1.18, 0],
  [0.98, -0.044],
  [0.68, -0.086],
  [0.36, -0.118],
  [0.14, -0.155],
  [-0.05, -0.225],
  [-0.18, -0.232],
  [-0.3, -0.205],
  [-0.48, -0.215],
  [-0.68, -0.235],
  [-0.8, -0.21],
  [-0.82, -0.11],
  [-0.88, -0.07],
  [-0.88, 0],
];

const H_SPINE_UPPER: readonly Point[] = [
  [1.06, 0],
  [0.72, -0.042],
  [0.34, -0.076],
  [0.1, -0.112],
  [-0.16, -0.132],
  [-0.38, -0.118],
  [-0.66, -0.128],
  [-0.8, -0.09],
  [-0.8, 0],
];

const H_CANOPY_COLLAR: readonly Point[] = [
  [0.14, 0],
  [0.05, -0.082],
  [-0.15, -0.102],
  [-0.3, -0.08],
  [-0.36, -0.038],
  [-0.36, 0],
];

const H_CANOPY_GLASS: readonly Point[] = [
  [0.11, 0],
  [0.03, -0.064],
  [-0.14, -0.082],
  [-0.27, -0.064],
  [-0.32, -0.028],
  [-0.32, 0],
];

// ── Human Mosquito Renderer ──────────────────────────────────────────────────

function drawHumanPlume(ctx: CanvasRenderingContext2D, s: number, primaryColor: string): void {
  for (const side of [-1, 1]) {
    const ey = side * 0.145 * s;

    // Soft outer plasma halo
    const halo = ctx.createLinearGradient(-0.88 * s, ey, -1.56 * s, ey);
    halo.addColorStop(0, "rgba(186, 230, 253, 0.9)");
    halo.addColorStop(0.24, primaryColor);
    halo.addColorStop(0.62, "rgba(14, 165, 233, 0.34)");
    halo.addColorStop(1, "rgba(14, 165, 233, 0)");

    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.moveTo(-0.88 * s, ey - 0.056 * s);
    ctx.quadraticCurveTo(-1.18 * s, ey - 0.05 * s, -1.56 * s, ey);
    ctx.quadraticCurveTo(-1.18 * s, ey + 0.05 * s, -0.88 * s, ey + 0.056 * s);
    ctx.closePath();
    ctx.fill();

    // Hot white-cyan core needle
    const core = ctx.createLinearGradient(-0.88 * s, ey, -1.26 * s, ey);
    core.addColorStop(0, "#ffffff");
    core.addColorStop(0.45, "rgba(125, 211, 252, 0.85)");
    core.addColorStop(1, "rgba(125, 211, 252, 0)");

    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.moveTo(-0.88 * s, ey - 0.028 * s);
    ctx.lineTo(-1.26 * s, ey);
    ctx.lineTo(-0.88 * s, ey + 0.028 * s);
    ctx.closePath();
    ctx.fill();
  }
}

function drawHumanThrusters(ctx: CanvasRenderingContext2D, s: number): void {
  // Small central stern tail fairing between twin nozzles
  traceSymmetricPoly(
    ctx,
    [
      [-0.78, 0],
      [-0.86, -0.058],
      [-0.9, -0.044],
      [-0.9, 0],
    ],
    s,
  );
  ctx.fillStyle = H_STEEL_DEEP;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.5, s * 0.011);
  ctx.stroke();

  for (const side of [-1, 1]) {
    const ey = side * 0.145;
    // Recessed cylindrical nozzle bell
    const ng = ctx.createLinearGradient(0, (ey - 0.068) * s, 0, (ey + 0.068) * s);
    ng.addColorStop(0, H_STEEL_HI);
    ng.addColorStop(0.35, H_STEEL_MID);
    ng.addColorStop(0.75, H_STEEL_LO);
    ng.addColorStop(1, H_STEEL_DEEP);

    tracePoly(
      ctx,
      [
        [-0.76, ey - 0.066],
        [-0.9, ey - 0.054],
        [-0.9, ey + 0.054],
        [-0.76, ey + 0.066],
      ],
      s,
    );
    ctx.fillStyle = ng;
    ctx.fill();
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.55, s * 0.012);
    ctx.stroke();

    // Nozzle collar rings
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.45, s * 0.01);
    strokeLine(ctx, -0.825, ey - 0.06, -0.825, ey + 0.06, s);
    strokeLine(ctx, -0.87, ey - 0.056, -0.87, ey + 0.056, s);

    // Hot exhaust glow inside bell
    ctx.fillStyle = H_BLUE_BRIGHT;
    ctx.fillRect(-0.904 * s, (ey - 0.036) * s, 0.02 * s, 0.072 * s);
  }
}

function drawHumanHazardStrip(ctx: CanvasRenderingContext2D, s: number, side: number): void {
  ctx.save();
  traceMirrorPoly(
    ctx,
    [
      [-0.29, 0.235],
      [-0.56, 0.235],
      [-0.585, 0.28],
      [-0.31, 0.28],
    ],
    s,
    side,
  );
  ctx.clip();

  ctx.fillStyle = H_AMBER_DARK;
  ctx.fillRect(-0.62 * s, Math.min(0.22 * side, 0.29 * side) * s, 0.36 * s, 0.07 * s);

  ctx.strokeStyle = H_AMBER;
  ctx.lineWidth = Math.max(0.65, s * 0.02);
  for (let i = 0; i < 6; i++) {
    const x0 = -0.3 - i * 0.048;
    strokeLine(ctx, x0, 0.22 * side, x0 - 0.032, 0.295 * side, s);
  }
  ctx.restore();

  // Crisp border around hazard box
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.4, s * 0.009);
  traceMirrorPoly(
    ctx,
    [
      [-0.29, 0.235],
      [-0.56, 0.235],
      [-0.585, 0.28],
      [-0.31, 0.28],
    ],
    s,
    side,
  );
  ctx.stroke();
}

function drawHumanWingsAndCanards(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
): void {
  // Fine wingtip barrel stubs protruding cleanly forward from outer wingtip
  ctx.fillStyle = H_STEEL_HI;
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.45, s * 0.009);
  for (const side of [-1, 1]) {
    ctx.fillRect(-0.5 * s, (side * 0.568 - 0.01) * s, 0.24 * s, 0.02 * s);
    ctx.strokeRect(-0.5 * s, (side * 0.568 - 0.01) * s, 0.24 * s, 0.02 * s);
  }

  // Swept brutalist main wings
  for (const side of [-1, 1]) {
    const wg = ctx.createLinearGradient(-0.26 * s, side * 0.21 * s, -0.52 * s, side * 0.56 * s);
    wg.addColorStop(0, side < 0 ? H_STEEL_TOP : H_STEEL_HI);
    wg.addColorStop(0.55, H_STEEL_MID);
    wg.addColorStop(1, H_STEEL_LO);

    traceMirrorPoly(ctx, H_MAIN_WING, s, side);
    ctx.fillStyle = wg;
    ctx.fill();
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.65, s * 0.014);
    ctx.stroke();

    // Recessed inner panel plate
    traceMirrorPoly(ctx, H_MAIN_WING_PANEL, s, side);
    ctx.fillStyle = side < 0 ? "rgba(22, 26, 34, 0.16)" : "rgba(10, 14, 20, 0.28)";
    ctx.fill();
    ctx.strokeStyle = "rgba(10, 14, 20, 0.58)";
    ctx.lineWidth = Math.max(0.45, s * 0.009);
    ctx.stroke();

    // Crisp cast-steel panel seam tick
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.4, s * 0.008);
    strokeMirrorLine(ctx, -0.45, 0.28, -0.47, 0.51, s, side);

    // Subtle blue team trim along outer leading edge bevel
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = Math.max(0.65, s * 0.016);
    strokeMirrorLine(ctx, -0.29, 0.305, -0.435, 0.545, s, side);

    // Top-edge metallic bevel highlight
    if (side < 0) {
      ctx.strokeStyle = H_BEVEL_HI;
      ctx.lineWidth = Math.max(0.5, s * 0.011);
      strokeLine(ctx, -0.08, -0.22, -0.28, -0.3, s);
      strokeLine(ctx, -0.44, -0.56, -0.6, -0.56, s);
    }

    // Wing-root amber hazard stripe
    drawHumanHazardStrip(ctx, s, side);

    // Tiny amber wingtip pip
    ctx.fillStyle = H_AMBER;
    ctx.fillRect(-0.56 * s, (side * 0.53 - 0.008) * s, 0.025 * s, 0.016 * s);
  }

  // Tiny swept-back bow canards positioned forward on the needle nose
  for (const side of [-1, 1]) {
    traceMirrorPoly(ctx, H_CANARD, s, side);
    ctx.fillStyle = side < 0 ? H_STEEL_TOP : H_STEEL_MID;
    ctx.fill();
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.5, s * 0.011);
    ctx.stroke();

    // Subtle blue team accent on canard leading edge
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = Math.max(0.55, s * 0.013);
    strokeMirrorLine(ctx, 0.635, 0.082, 0.542, 0.198, s, side);
  }
}

function drawHumanFuselage(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  accentColor: string,
): void {
  // Sharp forward pitot / probe needle seamlessly attached to nose ferrule
  ctx.strokeStyle = "#9aa6b4";
  ctx.lineWidth = Math.max(0.7, s * 0.015);
  strokeLine(ctx, 1.11, 0, 1.31, 0, s);
  ctx.strokeStyle = H_BLUE_BRIGHT;
  ctx.lineWidth = Math.max(0.35, s * 0.007);
  strokeLine(ctx, 1.15, 0, 1.31, 0, s);

  // Main hull body gradient (top-lit brutalist gunmetal)
  const hullGrad = ctx.createLinearGradient(0, -0.24 * s, 0, 0.24 * s);
  hullGrad.addColorStop(0, H_STEEL_TOP);
  hullGrad.addColorStop(0.28, H_STEEL_HI);
  hullGrad.addColorStop(0.55, H_STEEL_MID);
  hullGrad.addColorStop(0.84, H_STEEL_LO);
  hullGrad.addColorStop(1, H_STEEL_DEEP);

  traceSymmetricPoly(ctx, H_FUSELAGE_UPPER, s);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.75, s * 0.016);
  ctx.stroke();

  // Raised central armored spine deck
  const spineGrad = ctx.createLinearGradient(0, -0.14 * s, 0, 0.14 * s);
  spineGrad.addColorStop(0, "#8d96a2");
  spineGrad.addColorStop(0.45, H_STEEL_HI);
  spineGrad.addColorStop(1, H_STEEL_MID);

  traceSymmetricPoly(ctx, H_SPINE_UPPER, s);
  ctx.fillStyle = spineGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.55, s * 0.011);
  ctx.stroke();

  // Side recessed shoulder intake pockets (flanking cockpit)
  for (const side of [-1, 1]) {
    traceMirrorPoly(
      ctx,
      [
        [-0.08, 0.165],
        [-0.25, 0.205],
        [-0.31, 0.168],
        [-0.14, 0.138],
      ],
      s,
      side,
    );
    ctx.fillStyle = H_TRENCH;
    ctx.fill();
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.45, s * 0.008);
    ctx.stroke();

    // Subtle amber shoulder pip
    ctx.fillStyle = H_AMBER;
    ctx.fillRect(-0.18 * s, (side * 0.208 - 0.007) * s, 0.024 * s, 0.014 * s);
  }

  // Crisp transverse armor panel seams along the slender nose
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.4, s * 0.008);
  for (const px of [0.96, 0.72, 0.48, 0.28, 0.16, -0.4, -0.68]) {
    const hw = px > 0.8 ? 0.036 : px > 0.6 ? 0.064 : px > 0.2 ? 0.086 : 0.125;
    strokeLine(ctx, px, -hw, px, hw, s);
  }

  // Subtle top bevel ridge line
  ctx.strokeStyle = H_BEVEL_HI;
  ctx.lineWidth = Math.max(0.5, s * 0.01);
  strokeLine(ctx, 1.08, -0.006, 0.34, -0.072, s);
  strokeLine(ctx, 0.34, -0.072, -0.66, -0.122, s);

  // Subtle blue team nose crest (crisp blue read at tactical zoom without washing out gunmetal)
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(0.75, s * 0.018);
  strokeLine(ctx, 0.2, 0, 0.94, 0, s);
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = Math.max(0.4, s * 0.009);
  strokeLine(ctx, 0.26, 0, 0.86, 0, s);

  // Recessed dorsal intake louvers aft of cockpit
  ctx.fillStyle = H_TRENCH;
  ctx.fillRect(-0.69 * s, -0.062 * s, 0.18 * s, 0.124 * s);
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.45, s * 0.009);
  ctx.strokeRect(-0.69 * s, -0.062 * s, 0.18 * s, 0.124 * s);

  ctx.strokeStyle = H_STEEL_MID;
  ctx.lineWidth = Math.max(0.45, s * 0.011);
  for (let i = 0; i < 6; i++) {
    const lx = -0.668 + i * 0.029;
    strokeLine(ctx, lx, -0.052, lx, 0.052, s);
  }

  // Triple "000" vent cutouts flanking the dorsal spine (visible ahead of tail fins)
  ctx.fillStyle = H_TRENCH;
  ctx.strokeStyle = H_BEVEL_SOFT;
  ctx.lineWidth = Math.max(0.3, s * 0.005);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const vx = (-0.49 + i * 0.044) * s;
      const vy = (side * 0.162 - 0.014) * s;
      ctx.fillRect(vx, vy, 0.022 * s, 0.028 * s);
      ctx.strokeRect(vx, vy, 0.022 * s, 0.028 * s);
    }
  }
}

function drawHumanCanopyAndTails(ctx: CanvasRenderingContext2D, s: number): void {
  // Armored cockpit collar frame
  traceSymmetricPoly(ctx, H_CANOPY_COLLAR, s);
  ctx.fillStyle = H_STEEL_DEEP;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.55, s * 0.012);
  ctx.stroke();

  // Dark tinted curved glass canopy
  const glass = ctx.createLinearGradient(0.1 * s, -0.075 * s, -0.3 * s, 0.075 * s);
  glass.addColorStop(0, "#1f425d");
  glass.addColorStop(0.36, "#0e2030");
  glass.addColorStop(0.75, "#08121b");
  glass.addColorStop(1, "#182b3d");

  traceSymmetricPoly(ctx, H_CANOPY_GLASS, s);
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.strokeStyle = H_STEEL_HI;
  ctx.lineWidth = Math.max(0.5, s * 0.011);
  ctx.stroke();

  // Canopy structural bow mullions
  ctx.strokeStyle = H_STEEL_MID;
  ctx.lineWidth = Math.max(0.5, s * 0.011);
  strokeLine(ctx, -0.03, -0.072, -0.03, 0.072, s);
  strokeLine(ctx, -0.17, -0.08, -0.17, 0.08, s);

  // Crisp cyan-white specular canopy glint
  ctx.strokeStyle = "rgba(186, 230, 253, 0.88)";
  ctx.lineWidth = Math.max(0.65, s * 0.016);
  ctx.beginPath();
  ctx.moveTo(0.05 * s, -0.026 * s);
  ctx.quadraticCurveTo(-0.06 * s, -0.054 * s, -0.18 * s, -0.048 * s);
  ctx.stroke();

  ctx.fillStyle = H_BLUE_BRIGHT;
  ctx.beginPath();
  ctx.ellipse(0.005 * s, -0.028 * s, 0.044 * s, 0.013 * s, -0.12, 0, Math.PI * 2);
  ctx.fill();

  // Twin canted dorsal stabilizer tail fins
  for (const side of [-1, 1]) {
    const fg = ctx.createLinearGradient(-0.5 * s, side * 0.17 * s, -0.78 * s, side * 0.37 * s);
    fg.addColorStop(0, side < 0 ? H_STEEL_TOP : H_STEEL_HI);
    fg.addColorStop(1, H_STEEL_LO);

    traceMirrorPoly(ctx, H_TAIL_FIN, s, side);
    ctx.fillStyle = fg;
    ctx.fill();
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.6, s * 0.013);
    ctx.stroke();

    if (side < 0) {
      ctx.strokeStyle = H_BEVEL_HI;
      ctx.lineWidth = Math.max(0.5, s * 0.01);
      strokeLine(ctx, -0.48, -0.175, -0.74, -0.38, s);
    }
  }
}

function drawHumanMosquito(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  accentColor: string,
): void {
  drawHumanPlume(ctx, s, primaryColor);
  drawHumanThrusters(ctx, s);
  drawHumanWingsAndCanards(ctx, s, primaryColor);
  drawHumanFuselage(ctx, s, primaryColor, accentColor);
  drawHumanCanopyAndTails(ctx, s);
}

// ── Alien Mosquito Palette (obsidian carapace + matte crimson trim + cyan core)

const A_OBS_ABYSS = "#08090d";
const A_OBS_DEEP = "#131720";
const A_OBS_MID = "#232935";
const A_OBS_PLATE = "#353c4c";
const A_OBS_HIGH = "#4c5569";
const A_BEVEL_SPEC = "rgba(226, 232, 244, 0.38)";
const A_CRIM_DARK = "#3a1018";
const A_CRIM_BASE = "#6e1f2b";
const A_CRIM_MID = "#962c3b";
const A_CRIM_RIM = "#c44555";
const A_CYAN_DEEP = "#0c6478";
const A_CYAN_GLOW = "#38e8ff";
const A_CYAN_CORE = "#e6fdff";

// ── Alien Mosquito Geometry (matched to mosquito_interceptor_sheet_v2) ───────

const A_MAIN_WING: readonly Point[] = [
  [-0.08, 0.22],
  [-0.28, 0.33],
  [-0.44, 0.56],
  [-0.6, 0.54],
  [-0.68, 0.33],
  [-0.72, 0.22],
];

const A_TAIL_FIN: readonly Point[] = [
  [-0.46, 0.165],
  [-0.74, 0.385],
  [-0.84, 0.365],
  [-0.68, 0.18],
];

// Sleek muscular shoulders tapering into long parallel forked needle mandibles
const A_MANDIBLE: readonly Point[] = [
  [-0.04, 0.225],
  [0.14, 0.225],
  [0.24, 0.26],
  [0.42, 0.225],
  [0.68, 0.16],
  [1.24, 0.095],
  [1.14, 0.068],
  [0.66, 0.072],
  [0.18, 0.082],
  [-0.04, 0.092],
];

const A_MANDIBLE_TRIM: readonly Point[] = [
  [0.15, 0.225],
  [0.24, 0.265],
  [0.43, 0.23],
  [0.69, 0.164],
  [1.24, 0.095],
  [1.06, 0.088],
  [0.65, 0.14],
  [0.41, 0.205],
  [0.235, 0.238],
  [0.145, 0.202],
];

// Rear body chassis stops around x = -0.02 so the central glowing cyan
// spinal accelerator channel stays COMPLETELY OPEN from the hex core (+-0.28) to the bow (+0.78)!
const A_BODY_UPPER: readonly Point[] = [
  [-0.02, -0.09],
  [-0.1, -0.225],
  [-0.28, -0.265],
  [-0.48, -0.225],
  [-0.68, -0.24],
  [-0.82, -0.195],
  [-0.82, -0.09],
  [-0.88, -0.055],
  [-0.88, 0],
];

// ── Alien Mosquito Renderer ──────────────────────────────────────────────────

function drawAlienPlume(ctx: CanvasRenderingContext2D, s: number): void {
  for (const side of [-1, 1]) {
    const ey = side * 0.145 * s;
    const outer = ctx.createLinearGradient(-0.88 * s, ey, -1.54 * s, ey);
    outer.addColorStop(0, "rgba(255, 206, 140, 0.95)");
    outer.addColorStop(0.24, "rgba(239, 68, 68, 0.9)");
    outer.addColorStop(0.62, "rgba(185, 28, 28, 0.36)");
    outer.addColorStop(1, "rgba(153, 27, 27, 0)");

    ctx.fillStyle = outer;
    ctx.beginPath();
    ctx.moveTo(-0.88 * s, ey - 0.056 * s);
    ctx.quadraticCurveTo(-1.18 * s, ey - 0.048 * s, -1.54 * s, ey);
    ctx.quadraticCurveTo(-1.18 * s, ey + 0.048 * s, -0.88 * s, ey + 0.056 * s);
    ctx.closePath();
    ctx.fill();

    // Hot amber-white inner needle
    const core = ctx.createLinearGradient(-0.88 * s, ey, -1.24 * s, ey);
    core.addColorStop(0, "#fff7ed");
    core.addColorStop(0.45, "rgba(251, 146, 60, 0.88)");
    core.addColorStop(1, "rgba(239, 68, 68, 0)");

    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.moveTo(-0.88 * s, ey - 0.026 * s);
    ctx.lineTo(-1.24 * s, ey);
    ctx.lineTo(-0.88 * s, ey + 0.026 * s);
    ctx.closePath();
    ctx.fill();
  }
}

function drawAlienThrusters(ctx: CanvasRenderingContext2D, s: number): void {
  // Sleek obsidian-crimson central tail spine fairing between twin nozzles
  traceSymmetricPoly(
    ctx,
    [
      [-0.76, 0],
      [-0.86, -0.056],
      [-0.91, -0.042],
      [-0.91, 0],
    ],
    s,
  );
  ctx.fillStyle = A_OBS_PLATE;
  ctx.fill();
  ctx.strokeStyle = A_CRIM_RIM;
  ctx.lineWidth = Math.max(0.5, s * 0.011);
  ctx.stroke();

  for (const side of [-1, 1]) {
    const ey = side * 0.145;
    tracePoly(
      ctx,
      [
        [-0.76, ey - 0.064],
        [-0.89, ey - 0.05],
        [-0.89, ey + 0.05],
        [-0.76, ey + 0.064],
      ],
      s,
    );
    ctx.fillStyle = A_OBS_DEEP;
    ctx.fill();
    ctx.strokeStyle = A_CRIM_MID;
    ctx.lineWidth = Math.max(0.55, s * 0.012);
    ctx.stroke();

    // Hot orange-crimson engine slit
    ctx.fillStyle = "#fdba74";
    ctx.fillRect(-0.895 * s, (ey - 0.032) * s, 0.022 * s, 0.064 * s);
  }
}

function drawAlienCrimsonPlate(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  side: number,
): void {
  const g = ctx.createLinearGradient(
    pts[0][0] * s,
    pts[0][1] * side * s,
    pts[pts.length - 1][0] * s,
    pts[pts.length - 1][1] * side * s,
  );
  g.addColorStop(0, side < 0 ? A_CRIM_MID : A_CRIM_BASE);
  g.addColorStop(0.55, A_CRIM_BASE);
  g.addColorStop(1, A_CRIM_DARK);

  traceMirrorPoly(ctx, pts, s, side);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = A_CRIM_RIM;
  ctx.lineWidth = Math.max(0.55, s * 0.011);
  ctx.stroke();
}

function drawAlienSpinalAccelerator(ctx: CanvasRenderingContext2D, s: number): void {
  // Deep recessed accelerator trough running continuously from hex core (-0.24) to bow (+0.74)
  ctx.fillStyle = A_OBS_ABYSS;
  ctx.fillRect(-0.24 * s, -0.086 * s, 0.98 * s, 0.172 * s);

  // Crisp metallic side rails framing the accelerator trough
  ctx.strokeStyle = A_OBS_HIGH;
  ctx.lineWidth = Math.max(0.45, s * 0.009);
  strokeLine(ctx, -0.24, -0.082, 0.74, -0.082, s);
  strokeLine(ctx, -0.24, 0.082, 0.74, 0.082, s);

  // Soft wide cyan bloom inside trough
  const bloom = ctx.createLinearGradient(0, -0.082 * s, 0, 0.082 * s);
  bloom.addColorStop(0, "rgba(56, 232, 255, 0)");
  bloom.addColorStop(0.32, "rgba(56, 232, 255, 0.24)");
  bloom.addColorStop(0.5, "rgba(56, 232, 255, 0.65)");
  bloom.addColorStop(0.68, "rgba(56, 232, 255, 0.24)");
  bloom.addColorStop(1, "rgba(56, 232, 255, 0)");
  ctx.fillStyle = bloom;
  ctx.fillRect(-0.22 * s, -0.08 * s, 0.94 * s, 0.16 * s);

  // Crisp glowing cyan rail spine
  ctx.strokeStyle = A_CYAN_GLOW;
  ctx.lineWidth = Math.max(1.1, s * 0.03);
  strokeLine(ctx, -0.22, 0, 0.74, 0, s);

  ctx.strokeStyle = A_CYAN_CORE;
  ctx.lineWidth = Math.max(0.55, s * 0.013);
  strokeLine(ctx, -0.22, 0, 0.72, 0, s);

  // Iconic segmented accelerator coil bars (12 crisp dark dividers)
  ctx.fillStyle = A_OBS_DEEP;
  for (let i = 0; i < 12; i++) {
    const tx = -0.14 + i * 0.07;
    ctx.fillRect(tx * s, -0.056 * s, 0.02 * s, 0.112 * s);
  }
}

function drawAlienWingsAndMandibles(ctx: CanvasRenderingContext2D, s: number): void {
  // Swept angular brutalist main wings
  for (const side of [-1, 1]) {
    const wg = ctx.createLinearGradient(-0.2 * s, side * 0.22 * s, -0.52 * s, side * 0.55 * s);
    wg.addColorStop(0, side < 0 ? A_OBS_HIGH : A_OBS_PLATE);
    wg.addColorStop(0.55, A_OBS_MID);
    wg.addColorStop(1, A_OBS_DEEP);

    traceMirrorPoly(ctx, A_MAIN_WING, s, side);
    ctx.fillStyle = wg;
    ctx.fill();
    ctx.strokeStyle = A_OBS_ABYSS;
    ctx.lineWidth = Math.max(0.65, s * 0.013);
    ctx.stroke();

    // Matte crimson leading-edge & wingtip blade trim
    drawAlienCrimsonPlate(
      ctx,
      [
        [-0.08, 0.22],
        [-0.28, 0.33],
        [-0.44, 0.56],
        [-0.6, 0.54],
        [-0.57, 0.495],
        [-0.42, 0.512],
        [-0.27, 0.295],
        [-0.1, 0.205],
      ],
      s,
      side,
    );

    // Subtle charcoal wing panel seam
    ctx.strokeStyle = A_BEVEL_SPEC;
    ctx.lineWidth = Math.max(0.4, s * 0.008);
    if (side < 0) {
      strokeMirrorLine(ctx, -0.26, 0.34, -0.42, 0.5, s, side);
    }
  }

  // Twin forked needle bow mandibles (frame the open cyan spine channel!)
  for (const side of [-1, 1]) {
    const mg = ctx.createLinearGradient(0.14 * s, side * 0.24 * s, 1.18 * s, side * 0.08 * s);
    mg.addColorStop(0, side < 0 ? A_OBS_HIGH : A_OBS_PLATE);
    mg.addColorStop(0.52, A_OBS_MID);
    mg.addColorStop(1, A_OBS_DEEP);

    traceMirrorPoly(ctx, A_MANDIBLE, s, side);
    ctx.fillStyle = mg;
    ctx.fill();
    ctx.strokeStyle = A_OBS_ABYSS;
    ctx.lineWidth = Math.max(0.6, s * 0.013);
    ctx.stroke();

    // Crimson outer mandible blade trim
    drawAlienCrimsonPlate(ctx, A_MANDIBLE_TRIM, s, side);

    // Internal armor panel seam lines along mandible haunch
    ctx.strokeStyle = A_OBS_ABYSS;
    ctx.lineWidth = Math.max(0.4, s * 0.008);
    strokeMirrorLine(ctx, 0.42, 0.225, 0.36, 0.08, s, side);
    strokeMirrorLine(ctx, 0.68, 0.16, 0.64, 0.072, s, side);

    if (side < 0) {
      ctx.strokeStyle = A_BEVEL_SPEC;
      ctx.lineWidth = Math.max(0.45, s * 0.009);
      strokeLine(ctx, 0.24, -0.258, 0.68, -0.162, s);
      strokeLine(ctx, 0.68, -0.162, 1.22, -0.095, s);
    }
  }
}

function drawAlienBodyAndCore(ctx: CanvasRenderingContext2D, s: number): void {
  // Rear obsidian carapace chassis (open in front of x = -0.02 so spinal rail shines through!)
  const bg = ctx.createLinearGradient(0, -0.27 * s, 0, 0.27 * s);
  bg.addColorStop(0, A_OBS_HIGH);
  bg.addColorStop(0.32, A_OBS_PLATE);
  bg.addColorStop(0.65, A_OBS_MID);
  bg.addColorStop(1, A_OBS_DEEP);

  traceSymmetricPoly(ctx, A_BODY_UPPER, s);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = A_OBS_ABYSS;
  ctx.lineWidth = Math.max(0.75, s * 0.015);
  ctx.stroke();

  // Re-draw spinal accelerator cleanly ON TOP of the rear body seam, stopping at core
  drawAlienSpinalAccelerator(ctx, s);

  // Matte crimson rear flank armor ribs & inner cheek plates
  for (const side of [-1, 1]) {
    drawAlienCrimsonPlate(
      ctx,
      [
        [-0.08, 0.145],
        [-0.22, 0.255],
        [-0.4, 0.22],
        [-0.26, 0.135],
      ],
      s,
      side,
    );

    drawAlienCrimsonPlate(
      ctx,
      [
        [-0.5, 0.145],
        [-0.74, 0.17],
        [-0.81, 0.115],
        [-0.54, 0.1],
      ],
      s,
      side,
    );

    // Flank cyan energy slits machined inside dark recessed slots
    ctx.fillStyle = A_OBS_ABYSS;
    ctx.fillRect(0.02 * s, (side * 0.145 - 0.019) * s, 0.26 * s, 0.038 * s);

    ctx.strokeStyle = "rgba(56, 232, 255, 0.34)";
    ctx.lineWidth = Math.max(1.2, s * 0.028);
    strokeMirrorLine(ctx, 0.04, 0.145, 0.26, 0.145, s, side);

    ctx.strokeStyle = A_CYAN_GLOW;
    ctx.lineWidth = Math.max(0.55, s * 0.012);
    strokeMirrorLine(ctx, 0.04, 0.145, 0.26, 0.145, s, side);
  }

  // Hexagonal recessed reactor core collar (iconic Alien Monolith centerpiece!)
  const cx = -0.34 * s;
  const rOuter = 0.115 * s;
  ctx.fillStyle = A_OBS_ABYSS;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const px = cx + Math.cos(a) * rOuter;
    const py = Math.sin(a) * rOuter * 0.9;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = A_OBS_HIGH;
  ctx.lineWidth = Math.max(0.65, s * 0.015);
  ctx.stroke();

  // Inner radial collar bevel lines
  ctx.strokeStyle = A_OBS_PLATE;
  ctx.lineWidth = Math.max(0.45, s * 0.01);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * rOuter * 0.45, Math.sin(a) * rOuter * 0.4);
    ctx.lineTo(cx + Math.cos(a) * rOuter * 0.95, Math.sin(a) * rOuter * 0.85);
    ctx.stroke();
  }

  // Glowing cyan crystal core node
  const coreGrad = ctx.createRadialGradient(cx, 0, rOuter * 0.04, cx, 0, rOuter * 0.82);
  coreGrad.addColorStop(0, A_CYAN_CORE);
  coreGrad.addColorStop(0.36, A_CYAN_GLOW);
  coreGrad.addColorStop(0.74, A_CYAN_DEEP);
  coreGrad.addColorStop(1, "rgba(12, 100, 120, 0)");

  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(cx, 0, rOuter * 0.82, 0, Math.PI * 2);
  ctx.fill();

  // Crisp faceted white-cyan hexagonal core crystal
  ctx.fillStyle = A_CYAN_CORE;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const px = cx + Math.cos(a) * rOuter * 0.34;
    const py = Math.sin(a) * rOuter * 0.3;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();

  // Twin canted dorsal tail fins with crisp crimson outer blade trim
  for (const side of [-1, 1]) {
    const fg = ctx.createLinearGradient(-0.48 * s, side * 0.17 * s, -0.78 * s, side * 0.38 * s);
    fg.addColorStop(0, side < 0 ? A_OBS_HIGH : A_OBS_PLATE);
    fg.addColorStop(1, A_OBS_DEEP);

    traceMirrorPoly(ctx, A_TAIL_FIN, s, side);
    ctx.fillStyle = fg;
    ctx.fill();
    ctx.strokeStyle = A_OBS_ABYSS;
    ctx.lineWidth = Math.max(0.55, s * 0.012);
    ctx.stroke();

    drawAlienCrimsonPlate(
      ctx,
      [
        [-0.46, 0.165],
        [-0.74, 0.385],
        [-0.78, 0.37],
        [-0.51, 0.165],
      ],
      s,
      side,
    );
  }
}

function drawAlienMosquito(ctx: CanvasRenderingContext2D, s: number): void {
  drawAlienPlume(ctx, s);
  drawAlienThrusters(ctx, s);
  drawAlienWingsAndMandibles(ctx, s);
  drawAlienBodyAndCore(ctx, s);
}

// ── Public Entry Point ───────────────────────────────────────────────────────

export function drawMosquitoHull(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  primaryColor: string,
  _darkColor: string,
  accentColor: string,
): void {
  const s = ship.size;
  const isAlien = ship.team === 1;
  ctx.save();
  if (isAlien) {
    drawAlienMosquito(ctx, s);
  } else {
    drawHumanMosquito(ctx, s, primaryColor, accentColor);
  }
  ctx.restore();
}
