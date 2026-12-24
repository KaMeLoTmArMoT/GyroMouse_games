// High-detail Canvas 2D hull renderer for the Human Broadside Giant ("Obereg").
// Design reference: human_v2_heavy_slab (Heavy Slab Brutalist).
// Local coordinates: +X bow-right, -X stern-left, center (0, 0), reference size = 400.
// Hitbox envelope: rx = 0.82 * size (328 u), ry = 0.42 * size (168 u).
// Hardpoints: 16 port + 16 stbd railguns at y = ±120, x = -225..+225;
//             32 flak PD around ellipse (290, 145).

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const n = Number.parseInt(full, 16);
  if (Number.isNaN(n)) return [56, 189, 248];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(rgb: Rgb, alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const c = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * c),
    Math.round(a[1] + (b[1] - a[1]) * c),
    Math.round(a[2] + (b[2] - a[2]) * c),
  ];
}

interface Palette {
  primary: Rgb;
  accent: Rgb;
  steelHi: string;
  steelMid: string;
  steelLo: string;
  steelDeep: string;
  slabLight: string;
  slabDark: string;
  trench: string;
  abyss: string;
  seam: string;
  bevelHi: string;
  bevelSoft: string;
  bevelLo: string;
  rivet: string;
  amber: string;
  amberDark: string;
  amberPip: string;
  glowBright: string;
}

function buildPalette(primaryColor: string, darkColor: string, accentColor: string): Palette {
  const primary = parseHex(primaryColor);
  const dark = parseHex(darkColor);
  const accent = parseHex(accentColor);

  // Neutral-warm heavy brutalist gunmetal / weathered steel tinted slightly by darkColor.
  const gunHi: Rgb = [104, 108, 114];
  const gunMid: Rgb = [70, 74, 80];
  const gunLo: Rgb = [46, 50, 56];
  const gunDeep: Rgb = [30, 33, 38];
  const black: Rgb = [6, 8, 12];
  const white: Rgb = [235, 240, 248];
  const amber: Rgb = [217, 134, 24];
  const amberDark: Rgb = [146, 84, 12];

  const baseMid = mixRgb(gunMid, dark, 0.22);
  const baseLo = mixRgb(gunLo, dark, 0.24);
  const baseDeep = mixRgb(gunDeep, dark, 0.26);

  return {
    primary,
    accent,
    steelHi: rgba(mixRgb(gunHi, dark, 0.14), 1),
    steelMid: rgba(baseMid, 1),
    steelLo: rgba(baseLo, 1),
    steelDeep: rgba(baseDeep, 1),
    slabLight: rgba(mixRgb(gunHi, white, 0.12), 0.2),
    slabDark: rgba(black, 0.34),
    trench: rgba(mixRgb(gunDeep, black, 0.42), 1),
    abyss: rgba(mixRgb(gunDeep, black, 0.72), 1),
    seam: rgba(black, 0.78),
    bevelHi: rgba(mixRgb(gunHi, white, 0.52), 0.48),
    bevelSoft: rgba(mixRgb(gunHi, white, 0.34), 0.26),
    bevelLo: rgba(black, 0.82),
    rivet: rgba(mixRgb(gunHi, white, 0.4), 0.34),
    amber: rgba(amber, 0.9),
    amberDark: rgba(amberDark, 0.85),
    amberPip: rgba([245, 166, 35], 0.95),
    glowBright: rgba(mixRgb(primary, white, 0.82), 1),
  };
}

function drawPolygon(
  ctx: CanvasRenderingContext2D,
  pts: ReadonlyArray<[number, number]>,
  u: number,
): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0] * u, pts[0][1] * u);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0] * u, pts[i][1] * u);
  }
  ctx.closePath();
}

function drawSymmetricPoly(
  ctx: CanvasRenderingContext2D,
  upperPts: ReadonlyArray<[number, number]>,
  u: number,
): void {
  ctx.beginPath();
  ctx.moveTo(upperPts[0][0] * u, upperPts[0][1] * u);
  for (let i = 1; i < upperPts.length; i++) {
    ctx.lineTo(upperPts[i][0] * u, upperPts[i][1] * u);
  }
  for (let i = upperPts.length - 1; i >= 0; i--) {
    ctx.lineTo(upperPts[i][0] * u, -upperPts[i][1] * u);
  }
  ctx.closePath();
}

/**
 * Heavy slab brutalist silhouette keeping all 32 railguns (x=-225..225, y=±120)
 * and all 32 PD turrets (ellipse 290×145) cleanly seated inside the 328×168 envelope.
 */
const OUTER_UPPER: ReadonlyArray<[number, number]> = [
  [322, -26],
  [316, -48],
  [288, -82],
  [248, -126],
  [224, -144],
  [172, -148],
  [-48, -148],
  [-74, -162],
  [-158, -162],
  [-196, -150],
  [-242, -134],
  [-274, -108],
  [-296, -92],
  [-306, -72],
];

const BOW_RAM_UPPER: ReadonlyArray<[number, number]> = [
  [322, -26],
  [316, -48],
  [288, -82],
  [248, -126],
  [224, -144],
  [176, -144],
  [160, -106],
  [160, -56],
  [192, -38],
  [220, -34],
  [220, -24],
  [242, -28],
  [272, -30],
  [298, -22],
];

const AFT_SPONSON_UPPER: ReadonlyArray<[number, number]> = [
  [-52, -110],
  [-74, -158],
  [-154, -158],
  [-190, -144],
  [-212, -108],
  [-184, -92],
  [-78, -92],
];

const CENTRAL_DECK_UPPER: ReadonlyArray<[number, number]> = [
  [172, -38],
  [148, -72],
  [120, -82],
  [-36, -82],
  [-62, -104],
  [-168, -104],
  [-212, -88],
  [-248, -66],
  [-256, -44],
];

const BUNKER_TIER1_UPPER: ReadonlyArray<[number, number]> = [
  [-2, -22],
  [-20, -48],
  [-66, -64],
  [-116, -64],
  [-142, -46],
  [-148, -22],
];

const BUNKER_TIER2_UPPER: ReadonlyArray<[number, number]> = [
  [-20, -16],
  [-36, -34],
  [-72, -42],
  [-108, -42],
  [-124, -28],
  [-126, -14],
];

function drawDropShadow(
  ctx: CanvasRenderingContext2D,
  traceFn: () => void,
  u: number,
  offsetY: number,
  blur: number,
  alpha: number,
): void {
  ctx.save();
  ctx.translate(0, offsetY * u);
  ctx.shadowColor = `rgba(2, 4, 8, ${alpha})`;
  ctx.shadowBlur = blur * u;
  traceFn();
  ctx.fillStyle = `rgba(2, 4, 8, ${alpha * 0.5})`;
  ctx.fill();
  ctx.restore();
}

function drawRivets(
  ctx: CanvasRenderingContext2D,
  coords: ReadonlyArray<[number, number]>,
  u: number,
  pal: Palette,
): void {
  ctx.fillStyle = pal.rivet;
  const r = 1.35 * u;
  for (const [rx, ry] of coords) {
    ctx.fillRect(rx * u - r / 2, ry * u - r / 2, r, r);
  }
}

function drawHazardStrip(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  cy: number,
  halfH: number,
  u: number,
  pal: Palette,
): void {
  const x = x0 * u;
  const y = (cy - halfH) * u;
  const w = (x1 - x0) * u;
  const h = halfH * 2 * u;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  ctx.fillStyle = pal.abyss;
  ctx.fillRect(x, y, w, h);

  ctx.fillStyle = pal.amber;
  const pitch = 11 * u;
  const barW = 4.6 * u;
  const slant = h * 0.95;
  for (let sx = x - slant - pitch; sx < x + w + slant; sx += pitch) {
    ctx.beginPath();
    ctx.moveTo(sx, y + h);
    ctx.lineTo(sx + barW, y + h);
    ctx.lineTo(sx + barW + slant, y);
    ctx.lineTo(sx + slant, y);
    ctx.closePath();
    ctx.fill();
  }

  // Subtle recessed dark top/bottom shading inside hazard track
  const shade = ctx.createLinearGradient(0, y, 0, y + h);
  shade.addColorStop(0, "rgba(0,0,0,0.52)");
  shade.addColorStop(0.28, "rgba(0,0,0,0.06)");
  shade.addColorStop(0.75, "rgba(0,0,0,0.08)");
  shade.addColorStop(1, "rgba(0,0,0,0.56)");
  ctx.fillStyle = shade;
  ctx.fillRect(x, y, w, h);

  ctx.restore();

  // Crisp recessed border
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.1 * u);
  ctx.strokeRect(x, y, w, h);
}

/**
 * Clean additive blue ion exhaust plumes exiting the four heavy stern thruster nacelles.
 */
function drawExhaustPlumes(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const bellYs = [-66, -24, 24, 66];
  const exitX = -322 * u;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";

  for (let i = 0; i < bellYs.length; i++) {
    const cy = bellYs[i] * u;
    const inner = i === 1 || i === 2;
    const len = (inner ? 86 : 74) * u;
    const hh = (inner ? 13 : 11.5) * u;

    // Soft outer ion bloom
    const bloom = ctx.createRadialGradient(
      exitX - 6 * u,
      cy,
      1 * u,
      exitX - 20 * u,
      cy,
      len * 0.62,
    );
    bloom.addColorStop(0, rgba(pal.primary, 0.34));
    bloom.addColorStop(0.45, rgba(pal.accent, 0.14));
    bloom.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = bloom;
    ctx.beginPath();
    ctx.arc(exitX - 20 * u, cy, len * 0.62, 0, Math.PI * 2);
    ctx.fill();

    // Tight tapered blue ion core
    const jet = ctx.createLinearGradient(exitX + 3 * u, cy, exitX - len, cy);
    jet.addColorStop(0, rgba(mixRgb(pal.primary, [255, 255, 255], 0.88), 0.94));
    jet.addColorStop(0.2, rgba(pal.primary, 0.72));
    jet.addColorStop(0.58, rgba(pal.accent, 0.24));
    jet.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = jet;
    ctx.beginPath();
    ctx.moveTo(exitX + 2 * u, cy - hh * 0.78);
    ctx.quadraticCurveTo(exitX - len * 0.4, cy - hh * 0.34, exitX - len, cy);
    ctx.quadraticCurveTo(exitX - len * 0.4, cy + hh * 0.34, exitX + 2 * u, cy + hh * 0.78);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Quad heavy armored stern thruster nacelles with recessed feed conduits & tapered nozzle bells.
 */
function drawSternThrusterNacelles(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const nacelles: ReadonlyArray<{ cy: number; h: number }> = [
    { cy: -66, h: 30 },
    { cy: -24, h: 32 },
    { cy: 24, h: 32 },
    { cy: 66, h: 30 },
  ];

  // Recessed dark nacelle mounting bay
  ctx.fillStyle = pal.abyss;
  ctx.fillRect(-308 * u, -86 * u, 28 * u, 172 * u);

  // Armored conduit pipes bridging hull to nacelles
  for (const n of nacelles) {
    const cy = n.cy * u;
    ctx.strokeStyle = pal.steelLo;
    ctx.lineWidth = Math.max(0.9, 2.2 * u);
    for (const dy of [-7, 0, 7]) {
      ctx.beginPath();
      ctx.moveTo(-266 * u, cy + dy * u);
      ctx.lineTo(-288 * u, cy + dy * u);
      ctx.stroke();
    }

    // Nozzle bell (dark tapered cylinder with machined cooling bands)
    const bh = n.h * 0.44 * u;
    const bellGrad = ctx.createLinearGradient(0, cy - bh, 0, cy + bh);
    bellGrad.addColorStop(0, pal.steelHi);
    bellGrad.addColorStop(0.32, pal.steelMid);
    bellGrad.addColorStop(0.74, pal.steelDeep);
    bellGrad.addColorStop(1, pal.abyss);
    ctx.fillStyle = bellGrad;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.7, 1.3 * u);
    drawPolygon(
      ctx,
      [
        [-306, n.cy - n.h * 0.38],
        [-323, n.cy - n.h * 0.3],
        [-323, n.cy + n.h * 0.3],
        [-306, n.cy + n.h * 0.38],
      ],
      u,
    );
    ctx.fill();
    ctx.stroke();

    // Vertical machined nozzle ribs
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.5, 0.9 * u);
    for (const bx of [-312, -317]) {
      ctx.beginPath();
      ctx.moveTo(bx * u, cy - bh * 0.78);
      ctx.lineTo(bx * u, cy + bh * 0.78);
      ctx.stroke();
    }

    // Glowing inner nozzle throat
    const throat = ctx.createLinearGradient(-323 * u, cy, -310 * u, cy);
    throat.addColorStop(0, pal.glowBright);
    throat.addColorStop(0.5, rgba(pal.primary, 0.72));
    throat.addColorStop(1, rgba(pal.accent, 0));
    ctx.fillStyle = throat;
    ctx.fillRect(-323 * u, cy - bh * 0.56, 10 * u, bh * 1.12);

    // Heavy armored nacelle housing slab
    const hh = n.h * 0.5;
    const housGrad = ctx.createLinearGradient(0, (n.cy - hh) * u, 0, (n.cy + hh) * u);
    housGrad.addColorStop(0, pal.steelHi);
    housGrad.addColorStop(0.28, pal.steelMid);
    housGrad.addColorStop(0.75, pal.steelLo);
    housGrad.addColorStop(1, pal.abyss);
    ctx.fillStyle = housGrad;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.8, 1.5 * u);
    drawPolygon(
      ctx,
      [
        [-272, n.cy - hh],
        [-304, n.cy - hh],
        [-308, n.cy - hh + 4],
        [-308, n.cy + hh - 4],
        [-304, n.cy + hh],
        [-272, n.cy + hh],
      ],
      u,
    );
    ctx.fill();
    ctx.stroke();

    // Top bevel & cross seam on nacelle housing
    ctx.strokeStyle = pal.bevelHi;
    ctx.lineWidth = Math.max(0.5, 1.0 * u);
    ctx.beginPath();
    ctx.moveTo(-304 * u, (n.cy - hh + 1) * u);
    ctx.lineTo(-273 * u, (n.cy - hh + 1) * u);
    ctx.stroke();

    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.5, 0.9 * u);
    ctx.beginPath();
    ctx.moveTo(-290 * u, (n.cy - hh) * u);
    ctx.lineTo(-290 * u, (n.cy + hh) * u);
    ctx.stroke();

    // Tiny amber status pip on outer nacelles
    if (Math.abs(n.cy) > 40) {
      ctx.fillStyle = pal.amberPip;
      ctx.fillRect(-284 * u, (n.cy + (n.cy < 0 ? -4 : 2)) * u, 2.5 * u, 2.5 * u);
    }
  }

  // Armored stern bridge deck covering x = -252..-298 so aft PD turrets sit cleanly on steel
  const hoodGrad = ctx.createLinearGradient(0, -82 * u, 0, 82 * u);
  hoodGrad.addColorStop(0, pal.steelHi);
  hoodGrad.addColorStop(0.35, pal.steelMid);
  hoodGrad.addColorStop(0.8, pal.steelLo);
  hoodGrad.addColorStop(1, pal.steelDeep);
  ctx.fillStyle = hoodGrad;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.8, 1.4 * u);
  drawSymmetricPoly(
    ctx,
    [
      [-250, -76],
      [-286, -68],
      [-297, -56],
      [-297, -28],
    ],
    u,
  );
  ctx.fill();
  ctx.stroke();

  // Molded cross seams + top edge bevel on stern overhang deck
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.5, 0.9 * u);
  for (const sy of [-46, 0, 46]) {
    ctx.beginPath();
    ctx.moveTo(-252 * u, sy * u);
    ctx.lineTo(-295 * u, sy * u);
    ctx.stroke();
  }
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.6, 1.15 * u);
  ctx.beginPath();
  ctx.moveTo(-296 * u, -55 * u);
  ctx.lineTo(-285 * u, -67 * u);
  ctx.lineTo(-251 * u, -75 * u);
  ctx.stroke();
}

function drawOuterSlabArmor(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  ctx.save();
  drawSymmetricPoly(ctx, OUTER_UPPER, u);
  ctx.clip();

  // Architectural steel plate tonal zoning
  ctx.fillStyle = pal.slabDark;
  ctx.fillRect(-308 * u, -166 * u, 100 * u, 332 * u);
  ctx.fillStyle = pal.slabLight;
  ctx.fillRect(-162 * u, -166 * u, 118 * u, 332 * u);
  ctx.fillStyle = pal.slabLight;
  ctx.fillRect(172 * u, -166 * u, 88 * u, 332 * u);

  // Structural vertical armor seams
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.2 * u);
  for (const sx of [-238, -172, -108, -46, 16, 78, 140, 174]) {
    ctx.beginPath();
    ctx.moveTo(sx * u, -164 * u);
    ctx.lineTo(sx * u, 164 * u);
    ctx.stroke();
  }

  // Top-left directional bevel highlight along upper hull silhouette
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(1.0, 2.2 * u);
  ctx.beginPath();
  ctx.moveTo(
    OUTER_UPPER[OUTER_UPPER.length - 1][0] * u,
    OUTER_UPPER[OUTER_UPPER.length - 1][1] * u,
  );
  for (let i = OUTER_UPPER.length - 2; i >= 0; i--) {
    ctx.lineTo(OUTER_UPPER[i][0] * u, OUTER_UPPER[i][1] * u);
  }
  ctx.stroke();

  ctx.restore();
}

/**
 * Wide flared brutalist aft sponsons with beveled armor caps and amber marker pips.
 */
function drawAftSponsons(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  for (const side of [-1, 1]) {
    const pts: ReadonlyArray<[number, number]> = AFT_SPONSON_UPPER.map(([x, y]) => [x, side * y]);

    drawDropShadow(ctx, () => drawPolygon(ctx, pts, u), u, side < 0 ? 3.5 : 4.5, 9, 0.54);

    const yMin = Math.min(...pts.map((p) => p[1])) * u;
    const yMax = Math.max(...pts.map((p) => p[1])) * u;
    const grad = ctx.createLinearGradient(0, yMin, 0, yMax);
    if (side < 0) {
      grad.addColorStop(0, pal.steelHi);
      grad.addColorStop(0.32, pal.steelMid);
      grad.addColorStop(1, pal.steelLo);
    } else {
      grad.addColorStop(0, pal.steelMid);
      grad.addColorStop(0.62, pal.steelLo);
      grad.addColorStop(1, pal.steelDeep);
    }

    drawPolygon(ctx, pts, u);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.8, 1.6 * u);
    ctx.stroke();

    // Inner chamfered sponson armor cap
    ctx.strokeStyle = pal.bevelSoft;
    ctx.lineWidth = Math.max(0.5, 1.0 * u);
    drawPolygon(
      ctx,
      [
        [-64, side * 116],
        [-82, side * 149],
        [-148, side * 149],
        [-176, side * 136],
        [-192, side * 110],
        [-172, side * 99],
        [-82, side * 99],
      ],
      u,
    );
    ctx.stroke();

    // Outer edge bevel highlight on top sponson / shadow rim on bottom
    ctx.strokeStyle = side < 0 ? pal.bevelHi : pal.bevelSoft;
    ctx.lineWidth = Math.max(0.7, 1.3 * u);
    ctx.beginPath();
    ctx.moveTo(-190 * u, side * 144 * u);
    ctx.lineTo(-154 * u, side * 158 * u);
    ctx.lineTo(-74 * u, side * 158 * u);
    ctx.stroke();

    // Amber marker pips on sponson corners
    ctx.fillStyle = pal.amberPip;
    ctx.fillRect(-118 * u, side * 151 * u - 1.4 * u, 6.5 * u, 2.8 * u);
    ctx.fillRect(-186 * u, side * 135 * u - 1.4 * u, 3.2 * u, 2.8 * u);

    drawRivets(
      ctx,
      [
        [-80, side * 152],
        [-148, side * 152],
        [-172, side * 138],
        [-66, side * 124],
      ],
      u,
      pal,
    );
  }
}

/**
 * Recessed broadside gunwale trenches, amber-orange hazard warning strips,
 * and 16 recoil pads per side aligned strictly to x = -225..+225, y = ±120.
 */
function drawSingleRecoilPad(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  u: number,
  pal: Palette,
): void {
  ctx.fillStyle = pal.steelDeep;
  ctx.strokeStyle = pal.bevelSoft;
  ctx.lineWidth = Math.max(0.5, 0.9 * u);
  ctx.beginPath();
  ctx.arc(gx * u, gy * u, 8.2 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.4, 0.7 * u);
  ctx.beginPath();
  ctx.arc(gx * u, gy * u, 5.2 * u, 0, Math.PI * 2);
  ctx.stroke();
}

function drawBroadsideGunwales(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  for (const side of [-1, 1]) {
    const stripCy = side * 120 * u;
    const stripH = 27 * u;
    const x0 = -240 * u;
    const x1 = 238 * u;

    // Deep recessed broadside gun trench
    const tGrad = ctx.createLinearGradient(0, stripCy - stripH / 2, 0, stripCy + stripH / 2);
    if (side < 0) {
      tGrad.addColorStop(0, pal.abyss);
      tGrad.addColorStop(0.5, pal.trench);
      tGrad.addColorStop(1, pal.steelLo);
    } else {
      tGrad.addColorStop(0, pal.steelLo);
      tGrad.addColorStop(0.5, pal.trench);
      tGrad.addColorStop(1, pal.abyss);
    }
    ctx.fillStyle = tGrad;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.8, 1.5 * u);
    drawPolygon(
      ctx,
      [
        [-234, side * 120 - 13.5],
        [230, side * 120 - 13.5],
        [238, side * 120 - 7.5],
        [238, side * 120 + 7.5],
        [230, side * 120 + 13.5],
        [-234, side * 120 + 13.5],
        [-240, side * 120 + 7.5],
        [-240, side * 120 - 7.5],
      ],
      u,
    );
    ctx.fill();
    ctx.stroke();

    // Subtle metallic lip along outer gunwale rail
    ctx.strokeStyle = pal.bevelSoft;
    ctx.lineWidth = Math.max(0.5, 1.0 * u);
    ctx.beginPath();
    ctx.moveTo(x0 + 6 * u, stripCy - side * (stripH / 2 - 1 * u));
    ctx.lineTo(x1 - 8 * u, stripCy - side * (stripH / 2 - 1 * u));
    ctx.stroke();

    // Signature recessed amber-orange hazard-striped gunwale track along the midship waist
    drawHazardStrip(ctx, -46, 166, side * 98.5, 5.2, u, pal);

    // Subtle micro-amber divider pips flanking hazard strip
    ctx.fillStyle = pal.amberPip;
    ctx.fillRect(-52 * u, (side * 98.5 - 1.5) * u, 3 * u, 3 * u);
    ctx.fillRect(169 * u, (side * 98.5 - 1.5) * u, 3 * u, 3 * u);

    // 16 individual armored recoil pads seated strictly at railgun coordinates
    for (let i = 0; i < 16; i++) {
      const gx = -225 + (i / 15) * 450;
      if (i > 0) {
        const divX = (gx - 15) * u;
        ctx.strokeStyle = pal.seam;
        ctx.lineWidth = Math.max(0.5, 0.9 * u);
        ctx.beginPath();
        ctx.moveTo(divX, stripCy - 11.5 * u);
        ctx.lineTo(divX, stripCy + 11.5 * u);
        ctx.stroke();

        ctx.strokeStyle = pal.bevelSoft;
        ctx.lineWidth = Math.max(0.4, 0.7 * u);
        ctx.beginPath();
        ctx.moveTo(divX + 1 * u, stripCy - 10 * u);
        ctx.lineTo(divX + 1 * u, stripCy + 10 * u);
        ctx.stroke();
      }
      drawSingleRecoilPad(ctx, gx, side * 120, u, pal);
    }
  }
}

function drawPdHardpointCollars(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  for (let i = 0; i < 32; i++) {
    const angle = (i / 32) * Math.PI * 2;
    const px = Math.cos(angle) * 290 * u;
    const py = Math.sin(angle) * 145 * u;

    ctx.fillStyle = pal.abyss;
    ctx.strokeStyle = pal.bevelSoft;
    ctx.lineWidth = Math.max(0.4, 0.8 * u);
    ctx.beginPath();
    ctx.arc(px, py, 5.2 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

/**
 * Recessed engineering deck, midship spine trench, and armored central longitudinal deck.
 */
function drawCentralDeckAndSpine(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  drawDropShadow(ctx, () => drawSymmetricPoly(ctx, CENTRAL_DECK_UPPER, u), u, 4, 10, 0.56);

  const deckGrad = ctx.createLinearGradient(0, -104 * u, 0, 104 * u);
  deckGrad.addColorStop(0, pal.steelHi);
  deckGrad.addColorStop(0.28, pal.steelMid);
  deckGrad.addColorStop(0.76, pal.steelLo);
  deckGrad.addColorStop(1, pal.steelDeep);
  drawSymmetricPoly(ctx, CENTRAL_DECK_UPPER, u);
  ctx.fillStyle = deckGrad;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.8, 1.5 * u);
  ctx.stroke();

  // Clip interior panel seams and trenches to central deck
  ctx.save();
  drawSymmetricPoly(ctx, CENTRAL_DECK_UPPER, u);
  ctx.clip();

  // Transverse expansion seams
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.5, 1.0 * u);
  for (const sx of [-202, -148, -94, -36, 18, 72, 126]) {
    ctx.beginPath();
    ctx.moveTo(sx * u, -104 * u);
    ctx.lineTo(sx * u, 104 * u);
    ctx.stroke();
  }

  // Midship armor bays flanking spine (recessed panel blocks resembling heavy slab clamps)
  for (const side of [-1, 1]) {
    for (const bx of [-20, 26, 72, 118]) {
      ctx.fillStyle = pal.trench;
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(0.5, 0.9 * u);
      ctx.fillRect(bx * u, (side * 66 - 11) * u, 34 * u, 22 * u);
      ctx.strokeRect(bx * u, (side * 66 - 11) * u, 34 * u, 22 * u);

      // Raised hatch plate inside recess
      ctx.fillStyle = pal.steelMid;
      ctx.strokeStyle = pal.bevelSoft;
      ctx.lineWidth = Math.max(0.4, 0.8 * u);
      ctx.fillRect((bx + 4) * u, (side * 66 - 7.5) * u, 26 * u, 15 * u);
      ctx.strokeRect((bx + 4) * u, (side * 66 - 7.5) * u, 26 * u, 15 * u);
    }

    // Twin banks of 3 armored cylindrical coolant/fuel manifolds on rear engineering deck
    for (let k = 0; k < 3; k++) {
      const py = side * (36 + k * 14);
      const pGrad = ctx.createLinearGradient(0, (py - 4.5) * u, 0, (py + 4.5) * u);
      pGrad.addColorStop(0, pal.steelHi);
      pGrad.addColorStop(0.5, pal.steelMid);
      pGrad.addColorStop(1, pal.abyss);
      ctx.fillStyle = pGrad;
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(0.5, 0.9 * u);
      ctx.beginPath();
      ctx.roundRect(-218 * u, (py - 4.2) * u, 42 * u, 8.4 * u, 2.4 * u);
      ctx.fill();
      ctx.stroke();
    }
  }

  // Prominent transverse rear engineering radiator/louver grille
  ctx.fillStyle = pal.abyss;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.7, 1.2 * u);
  ctx.fillRect(-236 * u, -26 * u, 52 * u, 52 * u);
  ctx.strokeRect(-236 * u, -26 * u, 52 * u, 52 * u);
  for (let gx = -231; gx <= -189; gx += 5.2) {
    ctx.fillStyle = pal.steelLo;
    ctx.fillRect(gx * u, -22 * u, 2.6 * u, 44 * u);
    ctx.strokeStyle = pal.bevelSoft;
    ctx.lineWidth = Math.max(0.4, 0.65 * u);
    ctx.beginPath();
    ctx.moveTo(gx * u, -22 * u);
    ctx.lineTo(gx * u, 22 * u);
    ctx.stroke();
  }
  ctx.strokeStyle = pal.bevelSoft;
  ctx.lineWidth = Math.max(0.4, 0.75 * u);
  ctx.strokeRect(-234 * u, -24 * u, 48 * u, 48 * u);

  // Recessed armored centerline spine trench forward of bunker
  ctx.fillStyle = pal.abyss;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.7, 1.3 * u);
  ctx.fillRect(-16 * u, -22 * u, 206 * u, 44 * u);
  ctx.strokeRect(-16 * u, -22 * u, 206 * u, 44 * u);

  // Inner raised armored spine rail with heavy transverse clamp bridges
  const spGrad = ctx.createLinearGradient(0, -11 * u, 0, 11 * u);
  spGrad.addColorStop(0, pal.steelHi);
  spGrad.addColorStop(0.5, pal.steelMid);
  spGrad.addColorStop(1, pal.steelDeep);
  ctx.fillStyle = spGrad;
  ctx.fillRect(-8 * u, -9.5 * u, 192 * u, 19 * u);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.5, 0.9 * u);
  ctx.strokeRect(-8 * u, -9.5 * u, 192 * u, 19 * u);

  for (const cx of [14, 58, 102, 146]) {
    ctx.fillStyle = pal.steelMid;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.6, 1.0 * u);
    ctx.fillRect(cx * u, -24 * u, 16 * u, 48 * u);
    ctx.strokeRect(cx * u, -24 * u, 16 * u, 48 * u);
    ctx.strokeStyle = pal.bevelHi;
    ctx.lineWidth = Math.max(0.4, 0.8 * u);
    ctx.beginPath();
    ctx.moveTo((cx + 1) * u, -23 * u);
    ctx.lineTo((cx + 15) * u, -23 * u);
    ctx.stroke();
  }

  // Crisp upper directional bevel on central deck perimeter
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.7, 1.5 * u);
  ctx.beginPath();
  ctx.moveTo(-248 * u, -66 * u);
  ctx.lineTo(-212 * u, -88 * u);
  ctx.lineTo(-168 * u, -104 * u);
  ctx.lineTo(-62 * u, -104 * u);
  ctx.lineTo(-36 * u, -82 * u);
  ctx.lineTo(120 * u, -82 * u);
  ctx.lineTo(148 * u, -72 * u);
  ctx.lineTo(172 * u, -38 * u);
  ctx.stroke();

  ctx.restore();
}

/**
 * Heavy brutalist cross-braced central octagonal armored bunker / citadel.
 */
function drawArmoredBunker(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  // Heavy transverse structural cross-ribs stopping strictly inboard of the railgun trench (|y| <= 104)
  for (const side of [-1, 1]) {
    for (const rx of [-110, -76]) {
      const ribGrad = ctx.createLinearGradient(rx * u, 0, (rx + 16) * u, 0);
      ribGrad.addColorStop(0, pal.steelLo);
      ribGrad.addColorStop(0.5, pal.steelHi);
      ribGrad.addColorStop(1, pal.steelLo);
      ctx.fillStyle = ribGrad;
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(0.7, 1.2 * u);
      const yTop = side < 0 ? -103 : 48;
      ctx.fillRect(rx * u, yTop * u, 16 * u, 55 * u);
      ctx.strokeRect(rx * u, yTop * u, 16 * u, 55 * u);

      // End-cap bevel highlight
      ctx.strokeStyle = pal.bevelSoft;
      ctx.lineWidth = Math.max(0.4, 0.8 * u);
      ctx.beginPath();
      ctx.moveTo((rx + 1) * u, (side < 0 ? -102 : 102) * u);
      ctx.lineTo((rx + 15) * u, (side < 0 ? -102 : 102) * u);
      ctx.stroke();
    }
  }

  // Tier 1: Heavy octagonal bunker base with crisp cast shadow
  drawDropShadow(ctx, () => drawSymmetricPoly(ctx, BUNKER_TIER1_UPPER, u), u, 5, 11, 0.66);

  const b1Grad = ctx.createLinearGradient(0, -64 * u, 0, 64 * u);
  b1Grad.addColorStop(0, pal.steelHi);
  b1Grad.addColorStop(0.32, pal.steelMid);
  b1Grad.addColorStop(0.78, pal.steelLo);
  b1Grad.addColorStop(1, pal.abyss);
  drawSymmetricPoly(ctx, BUNKER_TIER1_UPPER, u);
  ctx.fillStyle = b1Grad;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.9, 1.6 * u);
  ctx.stroke();

  // Tier 1 top bevel
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.7, 1.4 * u);
  ctx.beginPath();
  ctx.moveTo(-142 * u, -46 * u);
  ctx.lineTo(-116 * u, -64 * u);
  ctx.lineTo(-66 * u, -64 * u);
  ctx.lineTo(-20 * u, -48 * u);
  ctx.lineTo(-2 * u, -22 * u);
  ctx.stroke();

  // Tier 2: Raised armored command cap
  drawDropShadow(ctx, () => drawSymmetricPoly(ctx, BUNKER_TIER2_UPPER, u), u, 3.5, 7, 0.58);

  const b2Grad = ctx.createLinearGradient(0, -42 * u, 0, 42 * u);
  b2Grad.addColorStop(0, pal.steelHi);
  b2Grad.addColorStop(0.45, pal.steelMid);
  b2Grad.addColorStop(1, pal.steelLo);
  drawSymmetricPoly(ctx, BUNKER_TIER2_UPPER, u);
  ctx.fillStyle = b2Grad;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.8, 1.4 * u);
  ctx.stroke();

  // Armored top crown plate & narrow bridge visor slits
  ctx.fillStyle = pal.steelHi;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.1 * u);
  drawPolygon(
    ctx,
    [
      [-98, -14],
      [-58, -14],
      [-50, -8],
      [-50, 8],
      [-58, 14],
      [-98, 14],
      [-104, 8],
      [-104, -8],
    ],
    u,
  );
  ctx.fill();
  ctx.stroke();

  // Inner recessed bunker crown hatch
  ctx.fillStyle = pal.steelLo;
  ctx.strokeStyle = pal.bevelSoft;
  ctx.lineWidth = Math.max(0.4, 0.75 * u);
  ctx.fillRect(-90 * u, -8 * u, 28 * u, 16 * u);
  ctx.strokeRect(-90 * u, -8 * u, 28 * u, 16 * u);

  // Recessed armored viewport slits facing bow (+X)
  ctx.fillStyle = pal.abyss;
  ctx.fillRect(-38 * u, -14 * u, 9 * u, 28 * u);
  ctx.fillStyle = pal.glowBright;
  for (const vy of [-9, -3, 3, 9]) {
    ctx.fillRect(-35 * u, (vy - 1.1) * u, 4.5 * u, 2.2 * u);
  }

  // Forward armored glacis nose block protruding from bunker onto spine
  ctx.fillStyle = pal.steelMid;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.1 * u);
  ctx.fillRect(-4 * u, -16 * u, 28 * u, 32 * u);
  ctx.strokeRect(-4 * u, -16 * u, 28 * u, 32 * u);

  // Subtle top bevel & rivets on bunker crown
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.5, 1.0 * u);
  ctx.beginPath();
  ctx.moveTo(-104 * u, -8 * u);
  ctx.lineTo(-98 * u, -14 * u);
  ctx.lineTo(-58 * u, -14 * u);
  ctx.stroke();

  drawRivets(
    ctx,
    [
      [-112, -56],
      [-68, -56],
      [-112, 56],
      [-68, 56],
      [-34, -26],
      [-34, 26],
    ],
    u,
    pal,
  );
}

/**
 * Massive brutalist chamfered bow ram wrapping around the glowing cyan shield emitter cavity.
 */
function drawBowRamAndEmitter(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const emitX = 256 * u;

  // 1. Recessed U-shaped dark armored cavity behind emitter
  ctx.fillStyle = pal.abyss;
  drawSymmetricPoly(
    ctx,
    [
      [314, -34],
      [282, -44],
      [226, -40],
      [212, -22],
    ],
    u,
  );
  ctx.fill();

  // Inner angled bunker ribs reflecting soft cyan light from emitter dome
  ctx.strokeStyle = rgba(pal.primary, 0.38);
  ctx.lineWidth = Math.max(0.7, 1.25 * u);
  for (const r of [18, 28, 38]) {
    ctx.beginPath();
    ctx.arc(emitX, 0, r * u, Math.PI * 0.56, Math.PI * 1.44);
    ctx.stroke();
  }

  // 2. Radiant cyan bow shield dome emitter core
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const halo = ctx.createRadialGradient(emitX, 0, 2 * u, emitX, 0, 44 * u);
  halo.addColorStop(0, rgba(mixRgb(pal.primary, [255, 255, 255], 0.94), 0.96));
  halo.addColorStop(0.24, rgba(pal.primary, 0.68));
  halo.addColorStop(0.56, rgba(pal.accent, 0.24));
  halo.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(emitX, 0, 44 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Emitter machined lens ring & subtle inner cross-reticle arc
  ctx.fillStyle = pal.glowBright;
  ctx.strokeStyle = rgba(pal.primary, 0.95);
  ctx.lineWidth = Math.max(0.8, 1.5 * u);
  ctx.beginPath();
  ctx.arc(emitX, 0, 11 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 3. Thick chamfered armored bow ram wrapping cleanly around cavity
  drawDropShadow(ctx, () => drawSymmetricPoly(ctx, BOW_RAM_UPPER, u), u, 4, 9, 0.56);

  const ramGrad = ctx.createLinearGradient(0, -144 * u, 0, 144 * u);
  ramGrad.addColorStop(0, pal.steelHi);
  ramGrad.addColorStop(0.24, pal.steelMid);
  ramGrad.addColorStop(0.76, pal.steelLo);
  ramGrad.addColorStop(1, pal.steelDeep);
  drawSymmetricPoly(ctx, BOW_RAM_UPPER, u);
  ctx.fillStyle = ramGrad;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.9, 1.8 * u);
  ctx.stroke();

  // Clip bow armor seam lines and chamfer bevels inside ram polygon
  ctx.save();
  drawSymmetricPoly(ctx, BOW_RAM_UPPER, u);
  ctx.clip();

  for (const side of [-1, 1]) {
    // Heavy outer stepped armor bevel facet
    ctx.fillStyle = side < 0 ? pal.slabLight : pal.slabDark;
    drawPolygon(
      ctx,
      [
        [176, side * 144],
        [224, side * 144],
        [248, side * 126],
        [288, side * 82],
        [264, side * 72],
        [236, side * 102],
        [220, side * 110],
        [174, side * 110],
      ],
      u,
    );
    ctx.fill();

    // Heavy geometric armor plating seams (reset strokeStyle/lineWidth cleanly every iteration!)
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.6, 1.25 * u);
    ctx.beginPath();
    ctx.moveTo(160 * u, side * 56 * u);
    ctx.lineTo(298 * u, side * 56 * u);
    ctx.moveTo(220 * u, side * 144 * u);
    ctx.lineTo(220 * u, side * 30 * u);
    ctx.moveTo(248 * u, side * 126 * u);
    ctx.lineTo(288 * u, side * 56 * u);
    ctx.moveTo(176 * u, side * 104 * u);
    ctx.lineTo(220 * u, side * 104 * u);
    ctx.stroke();

    // Soft bevel highlight alongside primary longitudinal seam
    ctx.strokeStyle = pal.bevelSoft;
    ctx.lineWidth = Math.max(0.4, 0.8 * u);
    ctx.beginPath();
    ctx.moveTo(162 * u, (side * 56 + 1.4) * u);
    ctx.lineTo(292 * u, (side * 56 + 1.4) * u);
    ctx.stroke();

    // Inner cyan reflection along the thick jaw edge facing the dome
    ctx.strokeStyle = rgba(pal.primary, 0.5);
    ctx.lineWidth = Math.max(0.7, 1.5 * u);
    ctx.beginPath();
    ctx.moveTo(296 * u, side * 23 * u);
    ctx.lineTo(272 * u, side * 30 * u);
    ctx.lineTo(242 * u, side * 28 * u);
    ctx.stroke();

    // Crisp recessed micro-pips on bow armor cheek (amber outer, cyan inner matching concept)
    ctx.fillStyle = pal.amberPip;
    ctx.fillRect(194 * u, (side * 46 - 1.6) * u, 6.2 * u, 3.2 * u);
    ctx.fillStyle = rgba(pal.primary, 0.94);
    ctx.fillRect(236 * u, (side * 46 - 1.6) * u, 5.4 * u, 3.2 * u);

    // Corner armor rivets
    drawRivets(
      ctx,
      [
        [176, side * 134],
        [212, side * 134],
        [212, side * 66],
        [244, side * 116],
        [278, side * 78],
        [308, side * 40],
      ],
      u,
      pal,
    );
  }

  // Bold top-lit chamfer bevel highlight across upper bow ram
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.9, 2.0 * u);
  ctx.beginPath();
  ctx.moveTo(160 * u, -56 * u);
  ctx.lineTo(160 * u, -106 * u);
  ctx.lineTo(176 * u, -144 * u);
  ctx.lineTo(224 * u, -144 * u);
  ctx.lineTo(248 * u, -126 * u);
  ctx.lineTo(288 * u, -82 * u);
  ctx.lineTo(316 * u, -48 * u);
  ctx.lineTo(322 * u, -26 * u);
  ctx.stroke();

  ctx.restore();

  // Re-draw recessed sockets + machined recoil pads for the 2 forwardmost railguns per side seated on bow ram
  for (const side of [-1, 1]) {
    for (const gx of [195, 225]) {
      ctx.fillStyle = pal.abyss;
      ctx.beginPath();
      ctx.arc(gx * u, side * 120 * u, 10.2 * u, 0, Math.PI * 2);
      ctx.fill();
      drawSingleRecoilPad(ctx, gx, side * 120, u, pal);
    }
  }

  // Subtle recessed cyan glow reflection ticks along inner prow lip
  ctx.fillStyle = rgba(pal.primary, 0.42);
  for (const py of [-14, 14]) {
    ctx.fillRect(306 * u, (py - 3.5) * u, 2.2 * u, 7 * u);
  }

  // Subtle recessed dark steel prow lip seating the bow PD turret (290, 0) without blocking glow
  ctx.fillStyle = pal.steelDeep;
  ctx.strokeStyle = pal.bevelSoft;
  ctx.lineWidth = Math.max(0.5, 0.85 * u);
  ctx.beginPath();
  ctx.arc(290 * u, 0, 5.6 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawRunningLights(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const pips: ReadonlyArray<[number, number, string, number]> = [
    [290, -76, pal.amberPip, 1.9],
    [290, 76, pal.amberPip, 1.9],
    [186, -142, pal.amberPip, 1.7],
    [186, 142, pal.amberPip, 1.7],
    [-254, -108, pal.amberPip, 1.6],
    [-254, 108, pal.amberPip, 1.6],
    [232, -134, rgba(pal.primary, 0.85), 1.5],
    [232, 134, rgba(pal.primary, 0.85), 1.5],
  ];
  for (const [lx, ly, col, r] of pips) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(lx * u, ly * u, r * u, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function drawHumanOberegGiant(
  ctx: CanvasRenderingContext2D,
  size: number,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  const u = size / 400;
  const pal = buildPalette(primaryColor, darkColor, accentColor);

  ctx.save();

  // 1. Clean additive blue ion exhaust plumes trailing the quad stern nacelles
  drawExhaustPlumes(ctx, u, pal);

  // 2. Heavy brutalist slab outer hull with strong top-to-bottom 3D steel value gradient
  const hullGrad = ctx.createLinearGradient(0, -162 * u, 0, 162 * u);
  hullGrad.addColorStop(0, pal.steelHi);
  hullGrad.addColorStop(0.24, pal.steelMid);
  hullGrad.addColorStop(0.6, pal.steelLo);
  hullGrad.addColorStop(1, pal.abyss);
  drawSymmetricPoly(ctx, OUTER_UPPER, u);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = pal.bevelLo;
  ctx.lineWidth = Math.max(1.2, 2.5 * u);
  ctx.stroke();

  drawOuterSlabArmor(ctx, u, pal);

  // 3. Quad heavy armored stern thruster nacelles + aft PD overhang deck
  drawSternThrusterNacelles(ctx, u, pal);

  // 4. Wide chamfered brutalist aft flank sponsons
  drawAftSponsons(ctx, u, pal);

  // 5. Recessed broadside gunwale trenches, amber hazard strips, and PD hardpoint collars
  drawBroadsideGunwales(ctx, u, pal);
  drawPdHardpointCollars(ctx, u, pal);

  // 6. Central armored longitudinal deck, rear engineering louvers/manifolds & spine trench
  drawCentralDeckAndSpine(ctx, u, pal);

  // 7. Heavy cross-braced octagonal central armored bunker / citadel
  drawArmoredBunker(ctx, u, pal);

  // 8. Thick chamfered bow ram wrapping around the glowing cyan shield emitter cavity
  drawBowRamAndEmitter(ctx, u, pal);

  // 9. Micro amber & cyan navigation/status pips
  drawRunningLights(ctx, u, pal);

  ctx.restore();
}
