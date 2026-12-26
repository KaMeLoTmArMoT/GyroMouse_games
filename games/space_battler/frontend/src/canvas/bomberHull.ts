// High-detail procedural Canvas 2D hull renderer for both faction variants
// of the Torpedo Bomber (Human & Alien).
// Concept reference: torpedo_bomber_concept_sheet_v2 (Human TOP, Alien BOTTOM).
// Local frame: +X bow-right, -X stern-left, centered at (0, 0), scaled by ship.size.
// Target envelope: length ~1.98 * s (-0.96..+1.02), width ~1.76 * s (±0.88).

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

function mirrorY(pts: readonly Point[], side: number): Point[] {
  return pts.map(([x, y]) => [x, y * side] as const);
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
    ctx.lineTo(upperPts[i][0] * s, -upperPts[i][1] * s);
  }
  ctx.closePath();
}

function drawFeatheredPlume(
  ctx: CanvasRenderingContext2D,
  xBase: number,
  yCenter: number,
  length: number,
  halfWidth: number,
  s: number,
  midRgb: string,
  outerRgb: string,
): void {
  const x0 = xBase * s;
  const yc = yCenter * s;
  const hw = halfWidth * s;
  const len = length * s;

  // Soft wide feathered halo using radial gradient stretched horizontally
  ctx.save();
  ctx.translate(x0 - len * 0.42, yc);
  ctx.scale(1, 0.36);
  const halo = ctx.createRadialGradient(len * 0.32, 0, hw * 0.1, len * 0.05, 0, len * 0.62);
  halo.addColorStop(0, `rgba(${midRgb}, 0.55)`);
  halo.addColorStop(0.45, `rgba(${outerRgb}, 0.22)`);
  halo.addColorStop(1, `rgba(${outerRgb}, 0)`);
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(len * 0.05, 0, len * 0.62, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Inner curved jet cone
  const jet = ctx.createLinearGradient(x0, yc, x0 - len * 0.85, yc);
  jet.addColorStop(0, "#ffffff");
  jet.addColorStop(0.18, `rgba(224, 247, 255, 0.92)`);
  jet.addColorStop(0.5, `rgba(${midRgb}, 0.58)`);
  jet.addColorStop(1, `rgba(${outerRgb}, 0)`);
  ctx.fillStyle = jet;
  ctx.beginPath();
  ctx.moveTo(x0, yc - hw * 0.82);
  ctx.quadraticCurveTo(x0 - len * 0.42, yc - hw * 0.48, x0 - len * 0.85, yc);
  ctx.quadraticCurveTo(x0 - len * 0.42, yc + hw * 0.48, x0, yc + hw * 0.82);
  ctx.closePath();
  ctx.fill();

  // Tight white-cyan hot core
  const core = ctx.createLinearGradient(x0, yc, x0 - len * 0.42, yc);
  core.addColorStop(0, "#ffffff");
  core.addColorStop(0.6, "rgba(186, 238, 255, 0.72)");
  core.addColorStop(1, "rgba(56, 189, 248, 0)");
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.moveTo(x0, yc - hw * 0.44);
  ctx.quadraticCurveTo(x0 - len * 0.22, yc - hw * 0.2, x0 - len * 0.42, yc);
  ctx.quadraticCurveTo(x0 - len * 0.22, yc + hw * 0.2, x0, yc + hw * 0.44);
  ctx.closePath();
  ctx.fill();
}

function drawGlowSlit(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  s: number,
  thickness: number,
  glowColor: string,
  coreColor: string,
): void {
  ctx.lineCap = "round";
  ctx.strokeStyle = glowColor;
  ctx.lineWidth = Math.max(1.8, s * thickness * 2.6);
  ctx.beginPath();
  ctx.moveTo(x1 * s, y1 * s);
  ctx.lineTo(x2 * s, y2 * s);
  ctx.stroke();

  ctx.strokeStyle = coreColor;
  ctx.lineWidth = Math.max(0.7, s * thickness);
  ctx.beginPath();
  ctx.moveTo(x1 * s, y1 * s);
  ctx.lineTo(x2 * s, y2 * s);
  ctx.stroke();
  ctx.lineCap = "butt";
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
  if (s < 28 || count <= 0) return;
  const r = Math.max(0.45, s * 0.0075);
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    ctx.beginPath();
    ctx.arc((x1 + (x2 - x1) * t) * s, (y1 + (y2 - y1) * t) * s, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ── Public Entry Point ───────────────────────────────────────────────────────

export function drawTorpedoBomberHull(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  const s = ship.size;
  const isAlien = ship.team === 1;
  ctx.save();
  if (isAlien) {
    drawAlienTorpedoBomber(ctx, s, primaryColor, darkColor, accentColor);
  } else {
    drawHumanTorpedoBomber(ctx, s, primaryColor, darkColor, accentColor);
  }
  ctx.restore();
}

// ═════════════════════════════════════════════════════════════════════════════
// HUMAN TORPEDO BOMBER (Brutalist Cast-Steel Slab + Amber Hazard Torpedo Pods)
// ═════════════════════════════════════════════════════════════════════════════

const H_STEEL_TOP = "#6e7680";
const H_STEEL_HI = "#575f68";
const H_STEEL_MID = "#40464e";
const H_STEEL_LO = "#2c3239";
const H_STEEL_DEEP = "#1d2126";
const H_TRENCH = "#121519";
const H_SEAM = "rgba(6, 8, 12, 0.9)";
const H_BEVEL_HI = "rgba(218, 226, 236, 0.34)";
const H_BEVEL_SOFT = "rgba(186, 196, 208, 0.18)";
const H_AMBER = "#c98324";
const H_AMBER_HI = "#e6a438";
const H_ORANGE_CAP = "#d96c24";
const H_TEAM_BLUE = "#38bdf8";
const H_TEAM_STEEL_BLUE = "#246e98";
const H_CYAN_CORE = "#dcf8ff";

function drawHumanBevelPlate(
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
  const g = ctx.createLinearGradient(0, minY * s, 0, maxY * s);
  g.addColorStop(0, topCol);
  g.addColorStop(1, botCol);
  tracePoly(ctx, pts, s);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.65, s * lineScale);
  ctx.stroke();

  if (s >= 18) {
    ctx.strokeStyle = H_BEVEL_HI;
    ctx.lineWidth = Math.max(0.45, s * lineScale * 0.58);
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
    ctx.lineTo(pts[1][0] * s, pts[1][1] * s);
    ctx.stroke();
  }
}

function drawHumanTurretBlister(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  s: number,
  showMicro: boolean,
): void {
  // Recessed housing
  ctx.fillStyle = H_STEEL_DEEP;
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.5, s * 0.008);
  ctx.beginPath();
  ctx.roundRect((tx - 0.068) * s, (ty - 0.058) * s, 0.136 * s, 0.116 * s, 0.018 * s);
  ctx.fill();
  ctx.stroke();

  // Raised circular turret ring
  ctx.fillStyle = H_STEEL_MID;
  ctx.beginPath();
  ctx.arc(tx * s, ty * s, 0.04 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.stroke();

  if (showMicro) {
    // Specular turret top cap
    ctx.fillStyle = H_STEEL_TOP;
    ctx.beginPath();
    ctx.arc((tx - 0.006) * s, (ty - 0.006) * s, 0.024 * s, 0, Math.PI * 2);
    ctx.fill();
    // Twin gun barrels pointing +X
    ctx.strokeStyle = "#8a95a2";
    ctx.lineWidth = Math.max(0.45, s * 0.009);
    ctx.beginPath();
    ctx.moveTo((tx + 0.01) * s, (ty - 0.015) * s);
    ctx.lineTo((tx + 0.088) * s, (ty - 0.015) * s);
    ctx.moveTo((tx + 0.01) * s, (ty + 0.015) * s);
    ctx.lineTo((tx + 0.088) * s, (ty + 0.015) * s);
    ctx.stroke();
  }
}

function drawHumanTorpedoBomber(
  ctx: CanvasRenderingContext2D,
  s: number,
  _primaryColor: string,
  _darkColor: string,
  _accentColor: string,
): void {
  const showMicro = s >= 20;

  // 1. Twin feathered cyan-blue thruster plumes
  for (const side of [-1, 1]) {
    drawFeatheredPlume(ctx, -0.84, side * 0.27, 0.56, 0.115, s, "56, 189, 248", "14, 165, 233");
  }

  // 2. Twin boxy rear thruster blocks & ribbed exhaust bells
  for (const side of [-1, 1]) {
    const yc = side * 0.27;
    // Exhaust bell
    const bellG = ctx.createLinearGradient(0, (yc - 0.105) * s, 0, (yc + 0.105) * s);
    bellG.addColorStop(0, "#464e58");
    bellG.addColorStop(0.5, "#23282e");
    bellG.addColorStop(1, "#16191e");
    ctx.fillStyle = bellG;
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.7, s * 0.011);
    ctx.beginPath();
    ctx.moveTo(-0.88 * s, (yc - 0.085) * s);
    ctx.lineTo(-0.74 * s, (yc - 0.105) * s);
    ctx.lineTo(-0.74 * s, (yc + 0.105) * s);
    ctx.lineTo(-0.88 * s, (yc + 0.085) * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Ribbed nozzle rings
    if (showMicro) {
      ctx.strokeStyle = "rgba(196, 208, 222, 0.28)";
      ctx.lineWidth = Math.max(0.45, s * 0.008);
      for (const nx of [-0.84, -0.795]) {
        ctx.beginPath();
        ctx.moveTo(nx * s, (yc - 0.09) * s);
        ctx.lineTo(nx * s, (yc + 0.09) * s);
        ctx.stroke();
      }
    }

    // Inner cyan thruster throat glow
    ctx.fillStyle = "rgba(125, 211, 252, 0.65)";
    ctx.fillRect(-0.88 * s, (yc - 0.068) * s, 0.022 * s, 0.136 * s);

    // Armored boxy thruster cowling
    drawHumanBevelPlate(
      ctx,
      mirrorY(
        [
          [-0.75, 0.14],
          [-0.5, 0.14],
          [-0.5, 0.4],
          [-0.73, 0.39],
          [-0.76, 0.32],
        ],
        side,
      ),
      s,
      side < 0 ? H_STEEL_HI : H_STEEL_MID,
      H_STEEL_LO,
    );
    if (showMicro) {
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.45, s * 0.007);
      ctx.beginPath();
      ctx.moveTo(-0.63 * s, side * 0.15 * s);
      ctx.lineTo(-0.63 * s, side * 0.39 * s);
      ctx.stroke();
      drawRivetRow(ctx, -0.71, side * 0.34, -0.54, side * 0.34, 3, s, H_BEVEL_HI);
    }
  }

  // Central stern bumper block
  drawHumanBevelPlate(
    ctx,
    [
      [-0.81, -0.09],
      [-0.66, -0.11],
      [-0.66, 0.11],
      [-0.81, 0.09],
    ],
    s,
    H_STEEL_MID,
    H_STEEL_DEEP,
  );

  // 3. Heavy swept trapezoidal wings (outer envelope to y = ±0.88)
  const wingUpper: Point[] = [
    [-0.56, 0.42],
    [-0.38, 0.85],
    [-0.16, 0.88],
    [0.08, 0.56],
    [0.08, 0.38],
    [-0.56, 0.38],
  ];
  for (const side of [-1, 1]) {
    const pts = mirrorY(wingUpper, side);
    drawHumanBevelPlate(ctx, pts, s, H_STEEL_HI, H_STEEL_LO, 0.012);

    // Beveled inner wing panel seam
    const innerWing = mirrorY(
      [
        [-0.48, 0.45],
        [-0.34, 0.78],
        [-0.18, 0.8],
        [0.0, 0.54],
        [0.0, 0.45],
      ],
      side,
    );
    tracePoly(ctx, innerWing, s);
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.55, s * 0.008);
    ctx.stroke();

    // Subtle diagonal wing armor seam
    if (showMicro) {
      ctx.strokeStyle = H_BEVEL_SOFT;
      ctx.lineWidth = Math.max(0.45, s * 0.006);
      ctx.beginPath();
      ctx.moveTo(-0.34 * s, side * 0.78 * s);
      ctx.lineTo(-0.18 * s, side * 0.8 * s);
      ctx.stroke();
    }

    // Muted steel-blue faction identification stripe along outer shoulder
    const trim = mirrorY(
      [
        [-0.36, 0.81],
        [-0.18, 0.84],
        [-0.13, 0.77],
        [-0.32, 0.75],
      ],
      side,
    );
    tracePoly(ctx, trim, s);
    ctx.fillStyle = H_TEAM_STEEL_BLUE;
    ctx.fill();
    ctx.strokeStyle = H_TEAM_BLUE;
    ctx.lineWidth = Math.max(0.5, s * 0.009);
    ctx.stroke();

    // Tiny amber running pip on wingtip
    ctx.fillStyle = H_AMBER_HI;
    ctx.beginPath();
    ctx.arc(-0.27 * s, side * 0.82 * s, Math.max(0.6, s * 0.013), 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Main brutalist hull chassis (rear deck + waisted midship + beveled prow)
  const chassisHalf: Point[] = [
    [-0.71, 0.2],
    [-0.62, 0.44],
    [-0.34, 0.49],
    [-0.16, 0.43],
    [0.08, 0.34],
    [0.42, 0.32],
    [0.5, 0.39],
    [0.72, 0.38],
    [0.92, 0.24],
    [0.99, 0.11],
    [0.99, 0.0],
  ];
  const chassisGrad = ctx.createLinearGradient(0, -0.49 * s, 0, 0.49 * s);
  chassisGrad.addColorStop(0, H_STEEL_TOP);
  chassisGrad.addColorStop(0.24, H_STEEL_HI);
  chassisGrad.addColorStop(0.58, H_STEEL_MID);
  chassisGrad.addColorStop(1, H_STEEL_LO);
  traceSymmetricPoly(ctx, chassisHalf, s);
  ctx.fillStyle = chassisGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.95, s * 0.016);
  ctx.stroke();

  // Crisp subtle blue hull edge rim for tiny tactical zoom readability
  if (s <= 40) {
    ctx.strokeStyle = "rgba(56, 189, 248, 0.44)";
    ctx.lineWidth = Math.max(0.7, s * 0.018);
    ctx.stroke();
  }

  // 5. Midship recessed cooling vent trenches & amber hazard trim strips
  for (const side of [-1, 1]) {
    ctx.fillStyle = H_TRENCH;
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.5, s * 0.008);
    const vy = side < 0 ? -0.275 : 0.125;
    ctx.fillRect(0.06 * s, vy * s, 0.37 * s, 0.15 * s);
    ctx.strokeRect(0.06 * s, vy * s, 0.37 * s, 0.15 * s);

    // 3 armored cooling vent cell housings per side
    for (let i = 0; i < 3; i++) {
      const cx = (0.115 + i * 0.118) * s;
      const cy = side * 0.2 * s;
      ctx.fillStyle = H_STEEL_MID;
      ctx.fillRect(cx - 0.036 * s, cy - 0.052 * s, 0.072 * s, 0.104 * s);
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.45, s * 0.007);
      ctx.strokeRect(cx - 0.036 * s, cy - 0.052 * s, 0.072 * s, 0.104 * s);
      if (showMicro) {
        ctx.fillStyle = H_STEEL_DEEP;
        ctx.fillRect(cx - 0.02 * s, cy - 0.03 * s, 0.04 * s, 0.06 * s);
        ctx.strokeStyle = H_BEVEL_SOFT;
        ctx.lineWidth = Math.max(0.35, s * 0.005);
        ctx.beginPath();
        ctx.moveTo(cx - 0.026 * s, cy - 0.04 * s);
        ctx.lineTo(cx + 0.026 * s, cy - 0.04 * s);
        ctx.stroke();
      }
    }

    // Fine muted amber hazard strip framing midship trench
    if (showMicro) {
      const hy = side * 0.295 * s - 0.011 * s;
      ctx.fillStyle = H_AMBER;
      ctx.fillRect(0.06 * s, hy, 0.37 * s, 0.022 * s);
      ctx.fillStyle = H_TRENCH;
      for (let hx = 0.07; hx < 0.42; hx += 0.042) {
        ctx.beginPath();
        ctx.moveTo(hx * s, hy);
        ctx.lineTo((hx + 0.02) * s, hy);
        ctx.lineTo((hx + 0.007) * s, hy + 0.022 * s);
        ctx.lineTo((hx - 0.013) * s, hy + 0.022 * s);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // 6. Thick beveled stubby armored prow slab + recessed cyan emitter slit
  const prowHalf: Point[] = [
    [0.42, 0.0],
    [0.42, 0.26],
    [0.5, 0.36],
    [0.72, 0.35],
    [0.91, 0.22],
    [0.97, 0.1],
    [0.97, 0.0],
  ];
  const prowGrad = ctx.createLinearGradient(0.42 * s, -0.36 * s, 0.97 * s, 0.36 * s);
  prowGrad.addColorStop(0, H_STEEL_TOP);
  prowGrad.addColorStop(0.55, H_STEEL_HI);
  prowGrad.addColorStop(1, H_STEEL_MID);
  traceSymmetricPoly(ctx, prowHalf, s);
  ctx.fillStyle = prowGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.8, s * 0.013);
  ctx.stroke();

  // Inner faceted prow cap slab
  const prowCap: Point[] = [
    [0.52, 0.0],
    [0.52, 0.17],
    [0.64, 0.24],
    [0.83, 0.18],
    [0.89, 0.08],
    [0.89, 0.0],
  ];
  traceSymmetricPoly(ctx, prowCap, s);
  ctx.fillStyle = H_STEEL_MID;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.55, s * 0.009);
  ctx.stroke();

  // Bevel highlight on prow cheek
  if (showMicro) {
    for (const side of [-1, 1]) {
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.45, s * 0.008);
      ctx.beginPath();
      ctx.moveTo(0.62 * s, side * 0.24 * s);
      ctx.lineTo(0.67 * s, side * 0.35 * s);
      ctx.moveTo(0.78 * s, side * 0.2 * s);
      ctx.lineTo(0.84 * s, side * 0.27 * s);
      ctx.stroke();

      ctx.strokeStyle = H_BEVEL_HI;
      ctx.lineWidth = Math.max(0.4, s * 0.006);
      ctx.beginPath();
      ctx.moveTo(0.51 * s, side * 0.34 * s);
      ctx.lineTo(0.71 * s, side * 0.33 * s);
      ctx.stroke();

      drawRivetRow(ctx, 0.56, side * 0.3, 0.72, side * 0.29, 3, s, H_BEVEL_HI);
      // Outer bow cheek bevel step seam
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.45, s * 0.007);
      ctx.beginPath();
      ctx.moveTo(0.44 * s, side * 0.28 * s);
      ctx.lineTo(0.55 * s, side * 0.22 * s);
      ctx.moveTo(0.82 * s, side * 0.18 * s);
      ctx.lineTo(0.86 * s, side * 0.09 * s);
      ctx.stroke();
      // Tiny prow running pip (amber rear, cyan front)
      ctx.fillStyle = H_AMBER_HI;
      ctx.fillRect(0.57 * s, side * 0.135 * s - 0.009 * s, 0.032 * s, 0.018 * s);
      ctx.fillStyle = H_TEAM_BLUE;
      ctx.fillRect(0.72 * s, side * 0.135 * s - 0.009 * s, 0.032 * s, 0.018 * s);
    }
  }

  // Recessed bow emitter bay + glowing cyan emitter slit
  ctx.fillStyle = H_TRENCH;
  ctx.beginPath();
  ctx.moveTo(0.86 * s, -0.09 * s);
  ctx.lineTo(0.98 * s, -0.075 * s);
  ctx.lineTo(0.98 * s, 0.075 * s);
  ctx.lineTo(0.86 * s, 0.09 * s);
  ctx.closePath();
  ctx.fill();
  drawGlowSlit(ctx, 0.92, -0.06, 0.92, 0.06, s, 0.026, "rgba(56, 189, 248, 0.54)", H_CYAN_CORE);

  // 7. Rear louver cooling bay + 4 twin-barrel turret blisters
  ctx.fillStyle = H_TRENCH;
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.45, s * 0.007);
  ctx.fillRect(-0.56 * s, -0.095 * s, 0.18 * s, 0.19 * s);
  ctx.strokeRect(-0.56 * s, -0.095 * s, 0.18 * s, 0.19 * s);
  if (showMicro) {
    ctx.strokeStyle = H_STEEL_TOP;
    ctx.lineWidth = Math.max(0.45, s * 0.0075);
    for (let lx = -0.53; lx <= -0.4; lx += 0.03) {
      ctx.beginPath();
      ctx.moveTo(lx * s, -0.078 * s);
      ctx.lineTo(lx * s, 0.078 * s);
      ctx.stroke();
    }
  }

  for (const side of [-1, 1]) {
    drawHumanTurretBlister(ctx, -0.42, side * 0.34, s, showMicro);
    drawHumanTurretBlister(ctx, -0.15, side * 0.33, s, showMicro);

    // Brutalist stern deck armor ribs & hatch plates flanking rear louver bay
    if (showMicro) {
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.45, s * 0.007);
      ctx.beginPath();
      ctx.moveTo(-0.62 * s, side * 0.14 * s);
      ctx.lineTo(-0.34 * s, side * 0.14 * s);
      ctx.moveTo(-0.36 * s, side * 0.14 * s);
      ctx.lineTo(-0.36 * s, side * 0.44 * s);
      ctx.stroke();

      ctx.fillStyle = H_STEEL_LO;
      ctx.fillRect(-0.56 * s, side * 0.19 * s - 0.028 * s, 0.095 * s, 0.056 * s);
      ctx.strokeRect(-0.56 * s, side * 0.19 * s - 0.028 * s, 0.095 * s, 0.056 * s);
      ctx.fillStyle = H_BEVEL_SOFT;
      ctx.fillRect(-0.545 * s, side * 0.19 * s - 0.014 * s, 0.065 * s, 0.028 * s);
    }
  }

  // 8. Central raised dorsal spine girder & stepped armored bridge tower
  ctx.fillStyle = H_STEEL_DEEP;
  ctx.fillRect(0.02 * s, -0.068 * s, 0.5 * s, 0.136 * s);
  ctx.fillStyle = H_STEEL_HI;
  ctx.fillRect(0.04 * s, -0.038 * s, 0.46 * s, 0.076 * s);
  if (showMicro) {
    for (const cx of [0.12, 0.24, 0.36]) {
      ctx.fillStyle = H_STEEL_TOP;
      ctx.fillRect(cx * s, -0.062 * s, 0.04 * s, 0.124 * s);
      ctx.strokeStyle = H_SEAM;
      ctx.lineWidth = Math.max(0.4, s * 0.006);
      ctx.strokeRect(cx * s, -0.062 * s, 0.04 * s, 0.124 * s);
    }
  }
  drawHumanBevelPlate(
    ctx,
    [
      [0.42, -0.088],
      [0.54, -0.088],
      [0.54, 0.088],
      [0.42, 0.088],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_MID,
  );

  // Stepped hexagonal bridge lower base
  const bridgeHalf: Point[] = [
    [-0.36, 0.0],
    [-0.36, 0.14],
    [-0.24, 0.21],
    [0.02, 0.21],
    [0.14, 0.12],
    [0.14, 0.0],
  ];
  traceSymmetricPoly(ctx, bridgeHalf, s);
  const bridgeGrad = ctx.createLinearGradient(0, -0.21 * s, 0, 0.21 * s);
  bridgeGrad.addColorStop(0, H_STEEL_TOP);
  bridgeGrad.addColorStop(1, H_STEEL_LO);
  ctx.fillStyle = bridgeGrad;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.7, s * 0.012);
  ctx.stroke();

  // Mid bridge deck
  traceSymmetricPoly(
    ctx,
    [
      [-0.28, 0.0],
      [-0.28, 0.1],
      [-0.19, 0.135],
      [0.0, 0.135],
      [0.08, 0.08],
      [0.08, 0.0],
    ],
    s,
  );
  ctx.fillStyle = H_STEEL_HI;
  ctx.fill();
  ctx.strokeStyle = H_SEAM;
  ctx.lineWidth = Math.max(0.55, s * 0.009);
  ctx.stroke();

  // Upper command hatch block
  drawHumanBevelPlate(
    ctx,
    [
      [-0.21, -0.055],
      [-0.08, -0.055],
      [-0.05, -0.035],
      [-0.05, 0.035],
      [-0.08, 0.055],
      [-0.21, 0.055],
    ],
    s,
    H_STEEL_TOP,
    H_STEEL_MID,
  );

  // Cyan bridge visor slit
  drawGlowSlit(ctx, 0.095, -0.05, 0.095, 0.05, s, 0.022, "rgba(56, 189, 248, 0.56)", H_CYAN_CORE);

  // 9. Twin EXTERNAL HEAVY TORPEDO PODS (integrated cast-steel sleeve + muted weathered amber stripes + orange-amber warhead nosecap)
  for (const side of [-1, 1]) {
    const py = side * 0.57;
    const h = 0.12;

    // Rear mount bracket linking pod cleanly into the wing root
    drawHumanBevelPlate(
      ctx,
      [
        [-0.44, py - 0.1],
        [-0.24, py - 0.1],
        [-0.24, py + 0.1],
        [-0.44, py + 0.1],
      ],
      s,
      H_STEEL_MID,
      H_STEEL_DEEP,
    );

    // Main beveled cast-steel pod housing
    const podPts: Point[] = [
      [-0.36, py - h * 0.96],
      [0.24, py - h * 0.96],
      [0.34, py - h * 0.68],
      [0.34, py + h * 0.68],
      [0.24, py + h * 0.96],
      [-0.36, py + h * 0.96],
    ];
    drawHumanBevelPlate(ctx, podPts, s, H_STEEL_TOP, H_STEEL_LO, 0.012);

    // Muted recessed hazard stripe panel on top of pod (faithful to concept sheet!)
    const stripeTop = py - h * 0.42;
    const stripeH = h * 0.84;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-0.22 * s, stripeTop * s, 0.34 * s, stripeH * s);
    ctx.clip();
    ctx.fillStyle = H_AMBER;
    ctx.fillRect(-0.22 * s, stripeTop * s, 0.34 * s, stripeH * s);
    ctx.fillStyle = H_STEEL_MID;
    for (let sx = -0.26; sx < 0.16; sx += 0.068) {
      ctx.beginPath();
      ctx.moveTo(sx * s, stripeTop * s);
      ctx.lineTo((sx + 0.032) * s, stripeTop * s);
      ctx.lineTo((sx - 0.01) * s, (stripeTop + stripeH) * s);
      ctx.lineTo((sx - 0.042) * s, (stripeTop + stripeH) * s);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    // Crisp dark border framing the hazard strip panel
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.45, s * 0.007);
    ctx.strokeRect(-0.22 * s, stripeTop * s, 0.34 * s, stripeH * s);

    // Armored forward launch clamp framing the torpedo cylinder
    ctx.fillStyle = H_STEEL_TOP;
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.55, s * 0.009);
    ctx.fillRect(0.2 * s, (py - h * 0.92) * s, 0.08 * s, h * 1.84 * s);
    ctx.strokeRect(0.2 * s, (py - h * 0.92) * s, 0.08 * s, h * 1.84 * s);

    // Inner steel-blue identification trim strip
    ctx.strokeStyle = H_TEAM_BLUE;
    ctx.lineWidth = Math.max(0.55, s * 0.011);
    ctx.beginPath();
    ctx.moveTo(-0.32 * s, (py - side * h * 0.88) * s);
    ctx.lineTo(0.18 * s, (py - side * h * 0.88) * s);
    ctx.stroke();

    // Heavy cylindrical dark-gunmetal torpedo warhead protruding forward
    const whGrad = ctx.createLinearGradient(0, (py - h * 0.66) * s, 0, (py + h * 0.66) * s);
    whGrad.addColorStop(0, "#5c6672");
    whGrad.addColorStop(0.42, "#2f363f");
    whGrad.addColorStop(1, "#181c22");
    ctx.fillStyle = whGrad;
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.65, s * 0.011);
    ctx.beginPath();
    ctx.moveTo(0.26 * s, (py - h * 0.64) * s);
    ctx.lineTo(0.43 * s, (py - h * 0.6) * s);
    ctx.quadraticCurveTo(0.56 * s, py * s, 0.43 * s, (py + h * 0.6) * s);
    ctx.lineTo(0.26 * s, (py + h * 0.64) * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Copper / orange-amber warhead collar ring
    ctx.fillStyle = H_AMBER_HI;
    ctx.fillRect(0.38 * s, (py - h * 0.6) * s, 0.042 * s, h * 1.2 * s);

    // Warm orange-amber warhead nosecap tip
    const capGrad = ctx.createRadialGradient(
      0.47 * s,
      (py - h * 0.16) * s,
      0.008 * s,
      0.47 * s,
      py * s,
      0.088 * s,
    );
    capGrad.addColorStop(0, "#ffe4a8");
    capGrad.addColorStop(0.48, H_ORANGE_CAP);
    capGrad.addColorStop(1, "#8f3412");
    ctx.fillStyle = capGrad;
    ctx.beginPath();
    ctx.moveTo(0.422 * s, (py - h * 0.54) * s);
    ctx.quadraticCurveTo(0.57 * s, py * s, 0.422 * s, (py + h * 0.54) * s);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = H_SEAM;
    ctx.lineWidth = Math.max(0.5, s * 0.008);
    ctx.stroke();
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// ALIEN TORPEDO BOMBER (Obsidian Forked-Delta + Crimson Trim + Cyan Conduit)
// ═════════════════════════════════════════════════════════════════════════════

const A_OBS_ABYSS = "#080a0e";
const A_OBS_DEEP = "#11141a";
const A_OBS_MID = "#1d2129";
const A_OBS_PLATE = "#2b303a";
const A_OBS_HIGH = "#3e4452";
const A_BEVEL_RIM = "rgba(182, 194, 214, 0.28)";

const A_CRIMSON_DARK = "#3a1018";
const A_CRIMSON_BASE = "#681d2a";
const A_CRIMSON_MID = "#8e2c3c";
const A_CRIMSON_RIM = "#ba4052";

const A_CYAN_MID = "#18b8d8";
const A_CYAN_GLOW = "#38e8ff";
const A_CYAN_CORE = "#e2fcff";

const A_PLASMA_ORANGE = "#fb6b36";
const A_PLASMA_CRIMSON = "#c82636";

function drawAlienPlate(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  topCol: string,
  botCol: string,
  rimCol = A_BEVEL_RIM,
): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const g = ctx.createLinearGradient(0, minY * s, 0, maxY * s);
  g.addColorStop(0, topCol);
  g.addColorStop(1, botCol);
  tracePoly(ctx, pts, s);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = A_OBS_ABYSS;
  ctx.lineWidth = Math.max(0.65, s * 0.011);
  ctx.stroke();

  if (s >= 18) {
    ctx.strokeStyle = rimCol;
    ctx.lineWidth = Math.max(0.45, s * 0.007);
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
    ctx.lineTo(pts[1][0] * s, pts[1][1] * s);
    ctx.stroke();
  }
}

function drawAlienCrimsonTrim(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
): void {
  const g = ctx.createLinearGradient(
    pts[0][0] * s,
    pts[0][1] * s,
    pts[pts.length - 1][0] * s,
    pts[pts.length - 1][1] * s,
  );
  g.addColorStop(0, A_CRIMSON_MID);
  g.addColorStop(0.55, A_CRIMSON_BASE);
  g.addColorStop(1, A_CRIMSON_DARK);
  tracePoly(ctx, pts, s);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = A_CRIMSON_RIM;
  ctx.lineWidth = Math.max(0.55, s * 0.009);
  ctx.stroke();
}

function drawAlienVentLouvers(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  count: number,
  s: number,
): void {
  ctx.fillStyle = A_OBS_ABYSS;
  ctx.fillRect((x - 0.01) * s, (y - 0.022) * s, (count * 0.024 + 0.012) * s, 0.044 * s);
  ctx.fillStyle = A_CRIMSON_RIM;
  for (let i = 0; i < count; i++) {
    ctx.fillRect((x + i * 0.024) * s, (y - 0.014) * s, 0.013 * s, 0.028 * s);
  }
}

function drawAlienTorpedoBomber(
  ctx: CanvasRenderingContext2D,
  s: number,
  _primaryColor: string,
  _darkColor: string,
  _accentColor: string,
): void {
  const showMicro = s >= 20;

  // 1. Twin feathered cyan-blue thruster plumes
  for (const side of [-1, 1]) {
    drawFeatheredPlume(ctx, -0.8, side * 0.27, 0.56, 0.11, s, "56, 232, 255", "24, 184, 216");
  }

  // 2. Outer aggressive swept delta wings + crimson edge armor
  for (const side of [-1, 1]) {
    const wing = mirrorY(
      [
        [-0.64, 0.34],
        [-0.38, 0.88],
        [-0.1, 0.88],
        [0.14, 0.54],
        [0.14, 0.32],
      ],
      side,
    );
    drawAlienPlate(ctx, wing, s, A_OBS_PLATE, A_OBS_DEEP);

    // Bold crimson outer delta leading edge
    const trim = mirrorY(
      [
        [-0.38, 0.88],
        [-0.1, 0.88],
        [0.14, 0.54],
        [0.06, 0.52],
        [-0.14, 0.82],
        [-0.35, 0.82],
      ],
      side,
    );
    drawAlienCrimsonTrim(ctx, trim, s);

    if (showMicro) {
      drawGlowSlit(
        ctx,
        -0.3,
        side * 0.72,
        -0.21,
        side * 0.72,
        s,
        0.013,
        "rgba(56, 232, 255, 0.35)",
        A_CYAN_CORE,
      );
    }
  }

  // 3. Rear engine exhaust vents & crimson armored cowls
  for (const side of [-1, 1]) {
    const yc = side * 0.27;
    ctx.fillStyle = A_OBS_DEEP;
    ctx.strokeStyle = A_OBS_ABYSS;
    ctx.lineWidth = Math.max(0.65, s * 0.01);
    ctx.beginPath();
    ctx.moveTo(-0.84 * s, (yc - 0.078) * s);
    ctx.lineTo(-0.68 * s, (yc - 0.098) * s);
    ctx.lineTo(-0.68 * s, (yc + 0.098) * s);
    ctx.lineTo(-0.84 * s, (yc + 0.078) * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner cyan exhaust throat
    ctx.fillStyle = "rgba(56, 232, 255, 0.65)";
    ctx.fillRect(-0.84 * s, (yc - 0.058) * s, 0.02 * s, 0.116 * s);

    // Crimson exhaust shroud cuff
    drawAlienCrimsonTrim(
      ctx,
      mirrorY(
        [
          [-0.76, 0.15],
          [-0.6, 0.17],
          [-0.56, 0.37],
          [-0.72, 0.35],
        ],
        side,
      ),
      s,
    );
  }

  // Central rear tail stinger
  drawAlienPlate(
    ctx,
    [
      [-0.86, 0],
      [-0.64, -0.095],
      [-0.52, -0.06],
      [-0.52, 0.06],
      [-0.64, 0.095],
    ],
    s,
    A_OBS_HIGH,
    A_OBS_DEEP,
    A_CRIMSON_RIM,
  );

  // 4. Recessed forward central bay + triple metallic emitter barrels with muzzle collars
  ctx.fillStyle = A_OBS_ABYSS;
  ctx.fillRect(0.32 * s, -0.16 * s, 0.54 * s, 0.32 * s);
  if (showMicro) {
    for (const by of [-0.068, 0, 0.068]) {
      const bg = ctx.createLinearGradient(0, (by - 0.02) * s, 0, (by + 0.02) * s);
      bg.addColorStop(0, "#707a8a");
      bg.addColorStop(0.5, "#3a404c");
      bg.addColorStop(1, "#1e222a");
      ctx.fillStyle = bg;
      ctx.fillRect(0.42 * s, (by - 0.019) * s, 0.39 * s, 0.038 * s);
      ctx.strokeStyle = A_OBS_ABYSS;
      ctx.lineWidth = Math.max(0.4, s * 0.006);
      ctx.strokeRect(0.42 * s, (by - 0.019) * s, 0.39 * s, 0.038 * s);
      // Barrel clamp collar & muzzle ring
      ctx.fillStyle = A_OBS_MID;
      ctx.fillRect(0.46 * s, (by - 0.022) * s, 0.07 * s, 0.044 * s);
      ctx.fillStyle = "#8a94a6";
      ctx.fillRect(0.78 * s, (by - 0.021) * s, 0.03 * s, 0.042 * s);
    }
  }

  // 5. Main aggressive obsidian carapace + sharp forked armored mandibles
  const bodyHalf: Point[] = [
    [-0.7, 0.0],
    [-0.62, 0.19],
    [-0.42, 0.39],
    [-0.14, 0.42],
    [0.14, 0.29],
    [0.34, 0.39],
    [0.64, 0.3],
    [1.02, 0.145],
    [0.95, 0.095],
    [0.54, 0.125],
    [0.44, 0.1],
    [0.44, 0.0],
  ];
  const bodyGrad = ctx.createLinearGradient(0, -0.44 * s, 0, 0.44 * s);
  bodyGrad.addColorStop(0, A_OBS_HIGH);
  bodyGrad.addColorStop(0.32, A_OBS_PLATE);
  bodyGrad.addColorStop(0.72, A_OBS_MID);
  bodyGrad.addColorStop(1, A_OBS_DEEP);
  traceSymmetricPoly(ctx, bodyHalf, s);
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = A_OBS_ABYSS;
  ctx.lineWidth = Math.max(0.95, s * 0.016);
  ctx.stroke();

  // Sharp layered crimson trim & cheek vents
  for (const side of [-1, 1]) {
    // Forward mandible outer crimson armor edge
    drawAlienCrimsonTrim(
      ctx,
      mirrorY(
        [
          [0.34, 0.39],
          [0.64, 0.3],
          [1.02, 0.145],
          [0.95, 0.095],
          [0.62, 0.22],
          [0.36, 0.31],
        ],
        side,
      ),
      s,
    );

    // Midship crimson shoulder chevron
    drawAlienCrimsonTrim(
      ctx,
      mirrorY(
        [
          [-0.44, 0.23],
          [-0.22, 0.41],
          [-0.02, 0.3],
          [-0.14, 0.24],
          [-0.25, 0.31],
          [-0.41, 0.19],
        ],
        side,
      ),
      s,
    );

    // Sleek swept rear dorsal stabilizer blade (rooted cleanly into shoulder)
    const finBody = mirrorY(
      [
        [-0.75, 0.65],
        [-0.36, 0.39],
        [-0.26, 0.42],
        [-0.64, 0.69],
      ],
      side,
    );
    drawAlienPlate(ctx, finBody, s, A_OBS_HIGH, A_OBS_DEEP, A_CRIMSON_RIM);
    const finEdge = mirrorY(
      [
        [-0.75, 0.65],
        [-0.36, 0.39],
        [-0.33, 0.42],
        [-0.69, 0.68],
      ],
      side,
    );
    drawAlienCrimsonTrim(ctx, finEdge, s);

    // Rear carapace louver vents (matches concept sheet!)
    if (showMicro) {
      drawAlienVentLouvers(ctx, -0.5, side * 0.16, 4, s);
      drawAlienVentLouvers(ctx, -0.02, side * 0.29, 3, s);
      // Inner obsidian wing armor seam
      ctx.strokeStyle = A_OBS_ABYSS;
      ctx.lineWidth = Math.max(0.45, s * 0.007);
      ctx.beginPath();
      ctx.moveTo(-0.46 * s, side * 0.68 * s);
      ctx.lineTo(-0.18 * s, side * 0.68 * s);
      ctx.stroke();
    }

    // Flanking cyan vent slit strips
    drawGlowSlit(
      ctx,
      -0.02,
      side * 0.225,
      0.24,
      side * 0.225,
      s,
      0.017,
      "rgba(56, 232, 255, 0.38)",
      A_CYAN_CORE,
    );
  }

  // 6. Segmented glowing cyan dorsal spine conduit + hexagonal reactor node
  ctx.fillStyle = A_OBS_ABYSS;
  ctx.fillRect(-0.14 * s, -0.064 * s, 0.62 * s, 0.128 * s);
  drawGlowSlit(ctx, -0.12, 0, 0.44, 0, s, 0.04, "rgba(56, 232, 255, 0.46)", A_CYAN_CORE);

  if (showMicro) {
    ctx.fillStyle = A_OBS_MID;
    for (let rx = -0.06; rx <= 0.41; rx += 0.056) {
      ctx.fillRect(rx * s, -0.06 * s, 0.017 * s, 0.12 * s);
    }
  }

  // Hexagonal reactor bezel & glowing cyan reactor core
  const rx = -0.22;
  const bezelPts: Point[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    bezelPts.push([rx + Math.cos(a) * 0.145, Math.sin(a) * 0.145]);
  }
  drawAlienPlate(ctx, bezelPts, s, A_OBS_HIGH, A_OBS_DEEP, A_CRIMSON_RIM);

  const pitPts: Point[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    pitPts.push([rx + Math.cos(a) * 0.102, Math.sin(a) * 0.102]);
  }
  tracePoly(ctx, pitPts, s);
  ctx.fillStyle = A_OBS_ABYSS;
  ctx.fill();

  const rg = ctx.createRadialGradient(rx * s, 0, 0.01 * s, rx * s, 0, 0.125 * s);
  rg.addColorStop(0, A_CYAN_CORE);
  rg.addColorStop(0.36, A_CYAN_GLOW);
  rg.addColorStop(0.7, "rgba(24, 184, 216, 0.34)");
  rg.addColorStop(1, "rgba(24, 184, 216, 0)");
  ctx.fillStyle = rg;
  ctx.beginPath();
  ctx.arc(rx * s, 0, 0.125 * s, 0, Math.PI * 2);
  ctx.fill();

  const corePts: Point[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    corePts.push([rx + Math.cos(a) * 0.058, Math.sin(a) * 0.058]);
  }
  tracePoly(ctx, corePts, s);
  ctx.fillStyle = A_CYAN_CORE;
  ctx.fill();
  ctx.strokeStyle = A_CYAN_MID;
  ctx.lineWidth = Math.max(0.5, s * 0.009);
  ctx.stroke();

  // 7. Twin shoulder-mounted PLASMA-TORPEDO PODS (sleek obsidian sleeve + glowing cyan coils + clamped crimson-orange warhead tip)
  for (const side of [-1, 1]) {
    const py = side * 0.57;
    const h = 0.108;

    // Mounting pylon
    ctx.fillStyle = A_OBS_DEEP;
    ctx.fillRect(-0.36 * s, (py - side * 0.12) * s, 0.32 * s, side * 0.12 * s);

    // Tapered obsidian armored pod sleeve
    const podPts: Point[] = [
      [-0.44, py],
      [-0.22, py - h],
      [0.26, py - h * 0.88],
      [0.36, py - h * 0.52],
      [0.26, py - h * 0.42],
      [0.26, py + h * 0.42],
      [0.36, py + h * 0.52],
      [0.26, py + h * 0.88],
      [-0.22, py + h],
    ];
    drawAlienPlate(ctx, podPts, s, A_OBS_HIGH, A_OBS_DEEP, A_CRIMSON_RIM);

    // Crimson outer pod edge accent
    ctx.strokeStyle = A_CRIMSON_RIM;
    ctx.lineWidth = Math.max(0.65, s * 0.014);
    ctx.beginPath();
    ctx.moveTo(-0.2 * s, (py + side * h * 0.92) * s);
    ctx.lineTo(0.24 * s, (py + side * h * 0.82) * s);
    ctx.stroke();

    // Open cyan energy coil chamber
    ctx.fillStyle = A_OBS_ABYSS;
    ctx.fillRect(-0.08 * s, (py - h * 0.48) * s, 0.24 * s, h * 0.96 * s);
    drawGlowSlit(ctx, -0.05, py, 0.13, py, s, 0.032, "rgba(56, 232, 255, 0.48)", A_CYAN_CORE);
    if (showMicro) {
      ctx.fillStyle = A_OBS_MID;
      for (const gx of [-0.01, 0.05, 0.1]) {
        ctx.fillRect(gx * s, (py - h * 0.48) * s, 0.016 * s, h * 0.96 * s);
      }
    }

    // Crisp crimson-orange plasma warhead tip (tight glow, no muddy ball)
    const whGrad = ctx.createRadialGradient(
      0.34 * s,
      py * s,
      0.008 * s,
      0.34 * s,
      py * s,
      0.115 * s,
    );
    whGrad.addColorStop(0, "rgba(255, 224, 168, 0.72)");
    whGrad.addColorStop(0.45, "rgba(251, 107, 54, 0.36)");
    whGrad.addColorStop(1, "rgba(200, 38, 54, 0)");
    ctx.fillStyle = whGrad;
    ctx.beginPath();
    ctx.arc(0.34 * s, py * s, 0.115 * s, 0, Math.PI * 2);
    ctx.fill();

    // Sharp glowing warhead cone clamped by the pod muzzle claws
    ctx.fillStyle = A_PLASMA_CRIMSON;
    ctx.beginPath();
    ctx.moveTo(0.24 * s, (py - h * 0.4) * s);
    ctx.lineTo(0.45 * s, py * s);
    ctx.lineTo(0.24 * s, (py + h * 0.4) * s);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = A_PLASMA_ORANGE;
    ctx.beginPath();
    ctx.moveTo(0.26 * s, (py - h * 0.28) * s);
    ctx.lineTo(0.44 * s, py * s);
    ctx.lineTo(0.26 * s, (py + h * 0.28) * s);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#fff7ed";
    ctx.beginPath();
    ctx.moveTo(0.32 * s, (py - h * 0.12) * s);
    ctx.lineTo(0.42 * s, py * s);
    ctx.lineTo(0.32 * s, (py + h * 0.12) * s);
    ctx.closePath();
    ctx.fill();
  }
}
