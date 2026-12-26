// High-detail Canvas 2D hull renderer for the Human Broadside Giant ("Obereg").
// Design reference: human_v2_heavy_slab (Stepped Heavy Slab Brutalist Battleship).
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
  steelTop: string;
  steelHi: string;
  steelMid: string;
  steelLo: string;
  steelDeep: string;
  baySteel: string;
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
  amberPip: string;
  glowBright: string;
  warmMetal: string;
}

function buildPalette(primaryColor: string, darkColor: string, accentColor: string): Palette {
  const primary = parseHex(primaryColor);
  const dark = parseHex(darkColor);
  const accent = parseHex(accentColor);

  // Weathered heavy brutalist gunmetal / cast steel matching human_v2_heavy_slab.
  const gunTop: Rgb = [122, 125, 130];
  const gunHi: Rgb = [98, 102, 108];
  const gunMid: Rgb = [68, 72, 78];
  const gunLo: Rgb = [46, 50, 56];
  const gunDeep: Rgb = [30, 33, 39];
  const warm: Rgb = [92, 82, 72];
  const black: Rgb = [5, 7, 11];
  const white: Rgb = [238, 242, 248];
  const amber: Rgb = [224, 142, 28];

  return {
    primary,
    accent,
    steelTop: rgba(mixRgb(gunTop, dark, 0.08), 1),
    steelHi: rgba(mixRgb(gunHi, dark, 0.12), 1),
    steelMid: rgba(mixRgb(gunMid, dark, 0.18), 1),
    steelLo: rgba(mixRgb(gunLo, dark, 0.22), 1),
    steelDeep: rgba(mixRgb(gunDeep, dark, 0.25), 1),
    baySteel: rgba(mixRgb(gunDeep, black, 0.28), 1),
    slabLight: rgba(mixRgb(gunTop, white, 0.14), 0.18),
    slabDark: rgba(black, 0.36),
    trench: rgba(mixRgb(gunDeep, black, 0.45), 1),
    abyss: rgba(mixRgb(gunDeep, black, 0.78), 1),
    seam: rgba(black, 0.84),
    bevelHi: rgba(mixRgb(gunTop, white, 0.56), 0.52),
    bevelSoft: rgba(mixRgb(gunHi, white, 0.36), 0.28),
    bevelLo: rgba(black, 0.88),
    rivet: rgba(mixRgb(gunTop, white, 0.38), 0.36),
    amber: rgba(amber, 0.94),
    amberPip: rgba([248, 174, 42], 0.96),
    glowBright: rgba(mixRgb(primary, white, 0.88), 1),
    warmMetal: rgba(warm, 0.14),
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
  const r = 1.4 * u;
  for (const [rx, ry] of coords) {
    ctx.fillRect(rx * u - r / 2, ry * u - r / 2, r, r);
  }
}

/**
 * Unmistakable stepped brutalist T-silhouette / heavy industrial dumbbell:
 * - Wide stern armored wing-sponsons flaring out to y = ±170
 * - Dramatically pinched recessed midship waist at y = ±96
 * - Wide squared-off hammerhead armored bow block stepping out to y = ±130
 *   with a flat squared prow face at x = +322 wrapping a recessed cyan emitter bay.
 */
const STERN_CORE_UPPER: ReadonlyArray<[number, number]> = [
  [-38, -94],
  [-38, -110],
  [-86, -170],
  [-176, -170],
  [-214, -108],
  [-246, -102],
  [-246, -54],
];

const SPONSON_WING_UPPER: ReadonlyArray<[number, number]> = [
  [-42, -102],
  [-88, -169],
  [-174, -169],
  [-212, -106],
  [-194, -84],
  [-62, -84],
];

const BOW_HAMMERHEAD_UPPER: ReadonlyArray<[number, number]> = [
  [162, -130],
  [242, -130],
  [272, -114],
  [322, -46],
  [322, -32],
  [298, -28],
  [268, -36],
  [252, -32],
  [246, -18],
];

const WAIST_DECK_UPPER: ReadonlyArray<[number, number]> = [
  [160, -86],
  [-46, -86],
  [-68, -106],
  [-192, -106],
  [-234, -94],
  [-242, -60],
];

const BUNKER_TIER1_UPPER: ReadonlyArray<[number, number]> = [
  [-26, -18],
  [-42, -46],
  [-82, -62],
  [-142, -62],
  [-168, -42],
  [-172, -18],
];

const BUNKER_TIER2_UPPER: ReadonlyArray<[number, number]> = [
  [-46, -14],
  [-60, -32],
  [-92, -40],
  [-130, -40],
  [-146, -26],
  [-148, -12],
];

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
  const pitch = 10.5 * u;
  const barW = 4.4 * u;
  const slant = h * 0.9;
  for (let sx = x - slant - pitch; sx < x + w + slant; sx += pitch) {
    ctx.beginPath();
    ctx.moveTo(sx, y + h);
    ctx.lineTo(sx + barW, y + h);
    ctx.lineTo(sx + barW + slant, y);
    ctx.lineTo(sx + slant, y);
    ctx.closePath();
    ctx.fill();
  }

  // Deep recessed shadow gradient inside hazard gunwale trench
  const shade = ctx.createLinearGradient(0, y, 0, y + h);
  shade.addColorStop(0, "rgba(0,0,0,0.58)");
  shade.addColorStop(0.28, "rgba(0,0,0,0.08)");
  shade.addColorStop(0.75, "rgba(0,0,0,0.1)");
  shade.addColorStop(1, "rgba(0,0,0,0.6)");
  ctx.fillStyle = shade;
  ctx.fillRect(x, y, w, h);
  ctx.restore();

  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.15 * u);
  ctx.strokeRect(x, y, w, h);
}

/**
 * Clean tapered blue ion exhaust plumes exiting the four heavy blocky stern nacelles.
 */
function drawExhaustPlumes(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const bellYs = [-78, -28, 28, 78];
  const exitX = -326 * u;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";

  for (let i = 0; i < bellYs.length; i++) {
    const cy = bellYs[i] * u;
    const inner = i === 1 || i === 2;
    const len = (inner ? 88 : 78) * u;
    const hh = (inner ? 13 : 11.5) * u;

    // Soft outer ion bloom
    const bloom = ctx.createRadialGradient(
      exitX - 8 * u,
      cy,
      1 * u,
      exitX - 24 * u,
      cy,
      len * 0.58,
    );
    bloom.addColorStop(0, rgba(pal.primary, 0.36));
    bloom.addColorStop(0.45, rgba(pal.accent, 0.14));
    bloom.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = bloom;
    ctx.beginPath();
    ctx.arc(exitX - 24 * u, cy, len * 0.58, 0, Math.PI * 2);
    ctx.fill();

    // Tight tapered ion jet
    const jet = ctx.createLinearGradient(exitX + 3 * u, cy, exitX - len, cy);
    jet.addColorStop(0, rgba(mixRgb(pal.primary, [255, 255, 255], 0.9), 0.96));
    jet.addColorStop(0.22, rgba(pal.primary, 0.74));
    jet.addColorStop(0.6, rgba(pal.accent, 0.24));
    jet.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = jet;
    ctx.beginPath();
    ctx.moveTo(exitX + 2 * u, cy - hh * 0.76);
    ctx.quadraticCurveTo(exitX - len * 0.38, cy - hh * 0.32, exitX - len, cy);
    ctx.quadraticCurveTo(exitX - len * 0.38, cy + hh * 0.32, exitX + 2 * u, cy + hh * 0.76);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Four distinct heavy blocky stern thruster housings with exposed coolant pipes,
 * thick stepped collars, dark ribbed nozzle bells, and clear negative-space gaps.
 */
function drawSternThrusterPods(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const pods: ReadonlyArray<{ cy: number; h: number }> = [
    { cy: -78, h: 30 },
    { cy: -28, h: 32 },
    { cy: 28, h: 32 },
    { cy: 78, h: 30 },
  ];

  // Recessed armored stern bulkhead spine between the inner thruster pods
  ctx.fillStyle = pal.steelDeep;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.8, 1.4 * u);
  ctx.fillRect(-260 * u, -96 * u, 24 * u, 192 * u);
  ctx.strokeRect(-260 * u, -96 * u, 24 * u, 192 * u);

  // Small central armored tail stub between the two inner pods
  ctx.fillStyle = pal.steelLo;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.1 * u);
  ctx.fillRect(-284 * u, -8 * u, 28 * u, 16 * u);
  ctx.strokeRect(-284 * u, -8 * u, 28 * u, 16 * u);
  ctx.strokeStyle = pal.bevelSoft;
  ctx.beginPath();
  ctx.moveTo(-283 * u, -7 * u);
  ctx.lineTo(-257 * u, -7 * u);
  ctx.stroke();

  for (const pod of pods) {
    const cy = pod.cy * u;
    const hh = pod.h * 0.5;

    // Exposed armored coolant pipes bridging stern bulkhead into pod
    for (const dy of [-8, 0, 8]) {
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(1.4, 3.8 * u);
      ctx.beginPath();
      ctx.moveTo(-234 * u, (pod.cy + dy * 0.72) * u);
      ctx.lineTo(-256 * u, (pod.cy + dy) * u);
      ctx.stroke();

      ctx.strokeStyle = dy < 0 ? pal.steelHi : pal.steelMid;
      ctx.lineWidth = Math.max(0.8, 2.0 * u);
      ctx.beginPath();
      ctx.moveTo(-234 * u, (pod.cy + dy * 0.72) * u);
      ctx.lineTo(-256 * u, (pod.cy + dy) * u);
      ctx.stroke();
    }

    // Cast shadow beneath each heavy blocky pod
    drawDropShadow(
      ctx,
      () => {
        drawPolygon(
          ctx,
          [
            [-252, pod.cy - hh],
            [-304, pod.cy - hh],
            [-309, pod.cy - hh + 5],
            [-309, pod.cy + hh - 5],
            [-304, pod.cy + hh],
            [-252, pod.cy + hh],
          ],
          u,
        );
      },
      u,
      3.5,
      6,
      0.58,
    );

    // Tapered dark ribbed nozzle bell
    const bh = pod.h * 0.42 * u;
    const bellGrad = ctx.createLinearGradient(0, cy - bh, 0, cy + bh);
    bellGrad.addColorStop(0, pal.steelHi);
    bellGrad.addColorStop(0.28, pal.steelMid);
    bellGrad.addColorStop(0.76, pal.steelDeep);
    bellGrad.addColorStop(1, pal.abyss);
    ctx.fillStyle = bellGrad;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.7, 1.3 * u);
    drawPolygon(
      ctx,
      [
        [-306, pod.cy - pod.h * 0.36],
        [-326, pod.cy - pod.h * 0.28],
        [-326, pod.cy + pod.h * 0.28],
        [-306, pod.cy + pod.h * 0.36],
      ],
      u,
    );
    ctx.fill();
    ctx.stroke();

    // Nozzle cooling rings
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.5, 1.0 * u);
    for (const bx of [-313, -319]) {
      ctx.beginPath();
      ctx.moveTo(bx * u, cy - bh * 0.78);
      ctx.lineTo(bx * u, cy + bh * 0.78);
      ctx.stroke();
    }

    // Glowing cyan inner nozzle throat
    const throat = ctx.createLinearGradient(-326 * u, cy, -311 * u, cy);
    throat.addColorStop(0, pal.glowBright);
    throat.addColorStop(0.48, rgba(pal.primary, 0.75));
    throat.addColorStop(1, rgba(pal.accent, 0));
    ctx.fillStyle = throat;
    ctx.fillRect(-326 * u, cy - bh * 0.54, 11 * u, bh * 1.08);

    // Blocky heavy armored thruster housing slab
    const hGrad = ctx.createLinearGradient(0, (pod.cy - hh) * u, 0, (pod.cy + hh) * u);
    hGrad.addColorStop(0, pal.steelTop);
    hGrad.addColorStop(0.24, pal.steelHi);
    hGrad.addColorStop(0.58, pal.steelMid);
    hGrad.addColorStop(0.88, pal.steelLo);
    hGrad.addColorStop(1, pal.abyss);
    ctx.fillStyle = hGrad;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.9, 1.6 * u);
    drawPolygon(
      ctx,
      [
        [-250, pod.cy - hh],
        [-303, pod.cy - hh],
        [-309, pod.cy - hh + 5],
        [-309, pod.cy + hh - 5],
        [-303, pod.cy + hh],
        [-250, pod.cy + hh],
      ],
      u,
    );
    ctx.fill();
    ctx.stroke();

    // Thick stepped collar band on housing
    ctx.fillStyle = pal.steelLo;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.6, 1.1 * u);
    ctx.fillRect(-298 * u, (pod.cy - hh + 2) * u, 16 * u, (pod.h - 4) * u);
    ctx.strokeRect(-298 * u, (pod.cy - hh + 2) * u, 16 * u, (pod.h - 4) * u);

    // Inner recessed top armor plate on housing
    ctx.fillStyle = pal.steelMid;
    ctx.strokeStyle = pal.bevelSoft;
    ctx.lineWidth = Math.max(0.45, 0.85 * u);
    ctx.fillRect(-276 * u, (pod.cy - hh + 6) * u, 21 * u, (pod.h - 12) * u);
    ctx.strokeRect(-276 * u, (pod.cy - hh + 6) * u, 21 * u, (pod.h - 12) * u);

    // Crisp upper bevel highlight along thruster housing
    ctx.strokeStyle = pal.bevelHi;
    ctx.lineWidth = Math.max(0.6, 1.25 * u);
    ctx.beginPath();
    ctx.moveTo(-303 * u, (pod.cy - hh + 1.2) * u);
    ctx.lineTo(-251 * u, (pod.cy - hh + 1.2) * u);
    ctx.stroke();

    // Tiny amber indicator pip on outer pods
    if (Math.abs(pod.cy) > 50) {
      ctx.fillStyle = pal.amberPip;
      ctx.fillRect(-268 * u, (pod.cy + (pod.cy < 0 ? -2 : -0.5)) * u, 3 * u, 2.5 * u);
    }
  }
}

/**
 * Wide flared angular rear armored wing-sponsons forming the iconic T-silhouette.
 */
function drawSternBlockAndSponsons(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  // Base stern hull block spanning behind the wide flared sponsons
  const baseGrad = ctx.createLinearGradient(0, -170 * u, 0, 170 * u);
  baseGrad.addColorStop(0, pal.steelHi);
  baseGrad.addColorStop(0.26, pal.steelMid);
  baseGrad.addColorStop(0.7, pal.steelLo);
  baseGrad.addColorStop(1, pal.abyss);

  drawDropShadow(ctx, () => drawSymmetricPoly(ctx, STERN_CORE_UPPER, u), u, 5, 11, 0.6);
  drawSymmetricPoly(ctx, STERN_CORE_UPPER, u);
  ctx.fillStyle = baseGrad;
  ctx.fill();
  ctx.strokeStyle = pal.bevelLo;
  ctx.lineWidth = Math.max(1.2, 2.4 * u);
  ctx.stroke();

  // Wide flared angular wing-sponsons (port & starboard)
  for (const side of [-1, 1]) {
    const pts: ReadonlyArray<[number, number]> = SPONSON_WING_UPPER.map(([x, y]) => [x, side * y]);
    const yMin = Math.min(...pts.map((p) => p[1])) * u;
    const yMax = Math.max(...pts.map((p) => p[1])) * u;
    const grad = ctx.createLinearGradient(0, yMin, 0, yMax);
    if (side < 0) {
      grad.addColorStop(0, pal.steelTop);
      grad.addColorStop(0.28, pal.steelHi);
      grad.addColorStop(0.72, pal.steelMid);
      grad.addColorStop(1, pal.steelLo);
    } else {
      grad.addColorStop(0, pal.steelMid);
      grad.addColorStop(0.54, pal.steelLo);
      grad.addColorStop(1, pal.steelDeep);
    }

    drawPolygon(ctx, pts, u);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.9, 1.8 * u);
    ctx.stroke();

    // Subtle weathered warm-steel oxidation wash across sponson deck
    ctx.save();
    drawPolygon(ctx, pts, u);
    ctx.clip();
    ctx.fillStyle = pal.warmMetal;
    ctx.fillRect(-165 * u, side < 0 ? -168 * u : 108 * u, 68 * u, 60 * u);

    // Recessed inner beveled armor panel on wing-sponson
    ctx.fillStyle = side < 0 ? pal.slabLight : pal.slabDark;
    drawPolygon(
      ctx,
      [
        [-58, side * 110],
        [-94, side * 158],
        [-168, side * 158],
        [-198, side * 108],
        [-184, side * 98],
        [-74, side * 98],
      ],
      u,
    );
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.6, 1.2 * u);
    ctx.stroke();

    // Heavy stepped outer armor bumper frame along peak of wing
    ctx.strokeStyle = side < 0 ? pal.bevelHi : pal.bevelSoft;
    ctx.lineWidth = Math.max(0.9, 1.9 * u);
    ctx.beginPath();
    ctx.moveTo(-210 * u, side * 108 * u);
    ctx.lineTo(-174 * u, side * 168 * u);
    ctx.lineTo(-88 * u, side * 168 * u);
    ctx.lineTo(-42 * u, side * 104 * u);
    ctx.stroke();

    // Transverse armor plate seam cuts inside wing
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.5, 1.0 * u);
    for (const sx of [-156, -128, -100]) {
      ctx.beginPath();
      ctx.moveTo(sx * u, side * 102 * u);
      ctx.lineTo(sx * u, side * 169 * u);
      ctx.stroke();
    }

    ctx.restore();

    // Crisp amber marker pips on outer sponson bevel
    ctx.fillStyle = pal.amberPip;
    ctx.fillRect(-132 * u, side * 161 * u - 1.5 * u, 7 * u, 3 * u);
    ctx.fillRect(-200 * u, side * 124 * u - 1.5 * u, 3.2 * u, 2.8 * u);

    drawRivets(
      ctx,
      [
        [-96, side * 158],
        [-164, side * 158],
        [-192, side * 116],
        [-64, side * 118],
      ],
      u,
      pal,
    );

    // Embedded twin armored sponson turret bay sockets (matches concept's heavy wing turrets)
    for (const tx of [-174, -84]) {
      ctx.fillStyle = pal.abyss;
      ctx.strokeStyle = pal.bevelSoft;
      ctx.lineWidth = Math.max(0.6, 1.0 * u);
      ctx.fillRect((tx - 15) * u, (side * 120 - 14) * u, 30 * u, 28 * u);
      ctx.strokeRect((tx - 15) * u, (side * 120 - 14) * u, 30 * u, 28 * u);

      ctx.fillStyle = pal.steelDeep;
      ctx.beginPath();
      ctx.arc(tx * u, side * 120 * u, 8.6 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
}

/**
 * Recessed midship waist deck with amber-orange diagonal hazard stripes and
 * dark individual railgun bay ledges (so live turrets at y = ±120 sit on solid steel
 * while the silhouette stays unmistakably pinched relative to bow & stern!).
 */
function drawMidshipWaistAndGunwales(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  // 1. Dark recessed broadside railgun bay ledges along the waist (x = -46..+160, y = ±120)
  // Using distinct notched bays keeps the pinched battleship waist silhouette clear!
  for (const side of [-1, 1] as const) {
    // Low dark steel connecting spine bar behind railgun pads
    ctx.fillStyle = pal.abyss;
    ctx.fillRect(-52 * u, side < 0 ? -108 * u : 88 * u, 212 * u, 20 * u);

    for (let i = 0; i < 16; i++) {
      const gx = -225 + (i / 15) * 450;
      // Only draw projecting waist bay teeth for the recessed midship waist (x between -46 and +160)
      if (gx < -46 || gx > 160) continue;

      const bayY0 = side < 0 ? -131 : 94;
      const bayH = 37;
      ctx.fillStyle = pal.baySteel;
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(0.6, 1.15 * u);
      drawPolygon(ctx, buildWaistBayToothPoly(gx, side, bayY0, bayH), u);
      ctx.fill();
      ctx.stroke();

      // Subtle bevel edge on bay tooth
      ctx.strokeStyle = pal.bevelSoft;
      ctx.lineWidth = Math.max(0.4, 0.75 * u);
      ctx.beginPath();
      ctx.moveTo((gx - 7.5) * u, (side < 0 ? -130 : 130) * u);
      ctx.lineTo((gx + 7.5) * u, (side < 0 ? -130 : 130) * u);
      ctx.stroke();

      // Circular recessed railgun socket at exact hardpoint (gx, ±120)
      ctx.fillStyle = pal.steelDeep;
      ctx.strokeStyle = pal.bevelSoft;
      ctx.lineWidth = Math.max(0.45, 0.85 * u);
      ctx.beginPath();
      ctx.arc(gx * u, side * 120 * u, 7.6 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(0.35, 0.65 * u);
      ctx.beginPath();
      ctx.arc(gx * u, side * 120 * u, 4.6 * u, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // 2. Narrow raised central armored waist deck running cleanly from stern to bow block
  drawDropShadow(ctx, () => drawSymmetricPoly(ctx, WAIST_DECK_UPPER, u), u, 4.5, 9, 0.58);

  const deckGrad = ctx.createLinearGradient(0, -106 * u, 0, 106 * u);
  deckGrad.addColorStop(0, pal.steelTop);
  deckGrad.addColorStop(0.24, pal.steelHi);
  deckGrad.addColorStop(0.62, pal.steelMid);
  deckGrad.addColorStop(1, pal.steelDeep);
  drawSymmetricPoly(ctx, WAIST_DECK_UPPER, u);
  ctx.fillStyle = deckGrad;
  ctx.fill();
  ctx.strokeStyle = pal.bevelLo;
  ctx.lineWidth = Math.max(1.0, 2.0 * u);
  ctx.stroke();

  // Clip interior industrial deck details inside waist deck
  ctx.save();
  drawSymmetricPoly(ctx, WAIST_DECK_UPPER, u);
  ctx.clip();

  // Transverse expansion seams
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.5, 1.0 * u);
  for (const sx of [-196, -152, -96, -46, -4, 38, 80, 122]) {
    ctx.beginPath();
    ctx.moveTo(sx * u, -106 * u);
    ctx.lineTo(sx * u, 106 * u);
    ctx.stroke();
  }

  // Heavy recessed amber-orange diagonal hazard warning tracks lining both gunwales of waist
  for (const side of [-1, 1]) {
    drawHazardStrip(ctx, -40, 158, side * 78.5, 4.8, u, pal);
    ctx.fillStyle = pal.amberPip;
    ctx.fillRect(-45 * u, (side * 78.5 - 1.5) * u, 3 * u, 3 * u);
    ctx.fillRect(160 * u, (side * 78.5 - 1.5) * u, 3 * u, 3 * u);

    // 6 chunky armored clamp/coil housings flanking the centerline trench (matches concept!)
    for (let i = 0; i < 6; i++) {
      const bx = -22 + i * 29;
      ctx.fillStyle = pal.trench;
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(0.5, 0.9 * u);
      ctx.fillRect(bx * u, (side * 46 - 13) * u, 21 * u, 26 * u);
      ctx.strokeRect(bx * u, (side * 46 - 13) * u, 21 * u, 26 * u);

      // Raised steel module cap with inner bolt line
      const mGrad = ctx.createLinearGradient(0, (side * 46 - 10) * u, 0, (side * 46 + 10) * u);
      mGrad.addColorStop(0, pal.steelTop);
      mGrad.addColorStop(0.5, pal.steelMid);
      mGrad.addColorStop(1, pal.steelDeep);
      ctx.fillStyle = mGrad;
      ctx.strokeStyle = pal.bevelSoft;
      ctx.lineWidth = Math.max(0.4, 0.8 * u);
      ctx.fillRect((bx + 2.5) * u, (side * 46 - 9.5) * u, 16 * u, 19 * u);
      ctx.strokeRect((bx + 2.5) * u, (side * 46 - 9.5) * u, 16 * u, 19 * u);

      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(0.4, 0.75 * u);
      ctx.beginPath();
      ctx.moveTo((bx + 10.5) * u, (side * 46 - 8.5) * u);
      ctx.lineTo((bx + 10.5) * u, (side * 46 + 8.5) * u);
      ctx.stroke();
    }

    // Twin banks of 3 armored pill-shaped coolant vents flanking rear louver bay
    for (let k = 0; k < 3; k++) {
      const py = side * (42 + k * 15);
      ctx.fillStyle = pal.abyss;
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(0.5, 0.9 * u);
      ctx.beginPath();
      ctx.roundRect(-218 * u, (py - 4.8) * u, 30 * u, 9.6 * u, 3 * u);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = pal.steelMid;
      ctx.beginPath();
      ctx.roundRect(-215 * u, (py - 2.6) * u, 24 * u, 5.2 * u, 1.8 * u);
      ctx.fill();
    }
  }

  // Prominent transverse rear engineering louvered radiator grille (aft of bunker)
  ctx.fillStyle = pal.abyss;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.7, 1.3 * u);
  ctx.fillRect(-234 * u, -29 * u, 48 * u, 58 * u);
  ctx.strokeRect(-234 * u, -29 * u, 48 * u, 58 * u);
  for (let gx = -229; gx <= -191; gx += 4.8) {
    ctx.fillStyle = pal.steelMid;
    ctx.fillRect(gx * u, -25 * u, 2.3 * u, 50 * u);
    ctx.strokeStyle = pal.bevelSoft;
    ctx.lineWidth = Math.max(0.35, 0.6 * u);
    ctx.beginPath();
    ctx.moveTo(gx * u, -25 * u);
    ctx.lineTo(gx * u, 25 * u);
    ctx.stroke();
  }
  ctx.strokeStyle = pal.bevelSoft;
  ctx.lineWidth = Math.max(0.45, 0.8 * u);
  ctx.strokeRect(-232 * u, -27 * u, 44 * u, 54 * u);

  // Twin heavy steel centerline railgun trench
  ctx.fillStyle = pal.abyss;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.8, 1.4 * u);
  ctx.fillRect(-28 * u, -22 * u, 198 * u, 44 * u);
  ctx.strokeRect(-28 * u, -22 * u, 198 * u, 44 * u);

  // Twin parallel heavy steel rails inside the recessed spine trench
  for (const ry of [-10, 10]) {
    const rGrad = ctx.createLinearGradient(0, (ry - 4.5) * u, 0, (ry + 4.5) * u);
    rGrad.addColorStop(0, pal.steelTop);
    rGrad.addColorStop(0.5, pal.steelMid);
    rGrad.addColorStop(1, pal.steelDeep);
    ctx.fillStyle = rGrad;
    ctx.fillRect(-18 * u, (ry - 4.5) * u, 182 * u, 9 * u);
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.45, 0.8 * u);
    ctx.strokeRect(-18 * u, (ry - 4.5) * u, 182 * u, 9 * u);
  }

  // Heavy transverse clamp bridges locking twin spine rails
  for (const cx of [10, 56, 102, 146]) {
    ctx.fillStyle = pal.steelHi;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.6, 1.1 * u);
    ctx.fillRect(cx * u, -25 * u, 14 * u, 50 * u);
    ctx.strokeRect(cx * u, -25 * u, 14 * u, 50 * u);
    ctx.strokeStyle = pal.bevelHi;
    ctx.lineWidth = Math.max(0.45, 0.85 * u);
    ctx.beginPath();
    ctx.moveTo((cx + 1) * u, -24 * u);
    ctx.lineTo((cx + 13) * u, -24 * u);
    ctx.stroke();
  }

  // Crisp upper directional bevel along pinched waist perimeter
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.8, 1.6 * u);
  ctx.beginPath();
  ctx.moveTo(-234 * u, -94 * u);
  ctx.lineTo(-192 * u, -106 * u);
  ctx.lineTo(-68 * u, -106 * u);
  ctx.lineTo(-46 * u, -86 * u);
  ctx.lineTo(158 * u, -86 * u);
  ctx.stroke();

  ctx.restore();
}

/**
 * Heavy cross-braced stepped octagonal armored bunker rising prominently in the stern block.
 */
function drawArmoredBunker(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  // Prominent heavy vertical cross-bracing ribs flanking the bunker cleanly inside the wing shoulders
  for (const rx of [-144, -92]) {
    for (const side of [-1, 1]) {
      const yTop = side < 0 ? -136 : 56;
      const ribH = 80;
      const ribGrad = ctx.createLinearGradient(rx * u, 0, (rx + 18) * u, 0);
      ribGrad.addColorStop(0, pal.steelLo);
      ribGrad.addColorStop(0.45, pal.steelTop);
      ribGrad.addColorStop(1, pal.steelLo);
      ctx.fillStyle = ribGrad;
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(0.7, 1.3 * u);
      ctx.fillRect(rx * u, yTop * u, 18 * u, ribH * u);
      ctx.strokeRect(rx * u, yTop * u, 18 * u, ribH * u);

      // End-cap bevel highlight & recessed center groove
      ctx.strokeStyle = pal.bevelHi;
      ctx.lineWidth = Math.max(0.45, 0.9 * u);
      ctx.beginPath();
      const capY = side < 0 ? yTop + 1 : yTop + ribH - 1;
      ctx.moveTo((rx + 1) * u, capY * u);
      ctx.lineTo((rx + 17) * u, capY * u);
      ctx.stroke();

      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(0.45, 0.85 * u);
      ctx.beginPath();
      ctx.moveTo((rx + 9) * u, (yTop + 4) * u);
      ctx.lineTo((rx + 9) * u, (yTop + ribH - 4) * u);
      ctx.stroke();
    }
  }

  // Tier 1: Heavy stepped octagonal bunker base with deep cast shadow
  drawDropShadow(ctx, () => drawSymmetricPoly(ctx, BUNKER_TIER1_UPPER, u), u, 6, 13, 0.72);

  const b1Grad = ctx.createLinearGradient(0, -62 * u, 0, 62 * u);
  b1Grad.addColorStop(0, pal.steelTop);
  b1Grad.addColorStop(0.28, pal.steelHi);
  b1Grad.addColorStop(0.68, pal.steelLo);
  b1Grad.addColorStop(1, pal.abyss);
  drawSymmetricPoly(ctx, BUNKER_TIER1_UPPER, u);
  ctx.fillStyle = b1Grad;
  ctx.fill();
  ctx.strokeStyle = pal.bevelLo;
  ctx.lineWidth = Math.max(1.0, 1.9 * u);
  ctx.stroke();

  // Tier 1 bold top-lit chamfer bevel
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.8, 1.6 * u);
  ctx.beginPath();
  ctx.moveTo(-168 * u, -42 * u);
  ctx.lineTo(-142 * u, -62 * u);
  ctx.lineTo(-82 * u, -62 * u);
  ctx.lineTo(-42 * u, -46 * u);
  ctx.lineTo(-26 * u, -18 * u);
  ctx.stroke();

  // Tier 2: Raised armored command citadel cap
  drawDropShadow(ctx, () => drawSymmetricPoly(ctx, BUNKER_TIER2_UPPER, u), u, 4, 8, 0.62);

  const b2Grad = ctx.createLinearGradient(0, -40 * u, 0, 40 * u);
  b2Grad.addColorStop(0, pal.steelTop);
  b2Grad.addColorStop(0.45, pal.steelMid);
  b2Grad.addColorStop(1, pal.steelLo);
  drawSymmetricPoly(ctx, BUNKER_TIER2_UPPER, u);
  ctx.fillStyle = b2Grad;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.9, 1.5 * u);
  ctx.stroke();

  // Raised command turret/crown plate
  ctx.fillStyle = pal.steelHi;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.7, 1.2 * u);
  drawPolygon(
    ctx,
    [
      [-126, -15],
      [-84, -15],
      [-74, -8],
      [-74, 8],
      [-84, 15],
      [-126, 15],
      [-132, 8],
      [-132, -8],
    ],
    u,
  );
  ctx.fill();
  ctx.stroke();

  // Inner recessed crown hatch
  ctx.fillStyle = pal.steelLo;
  ctx.strokeStyle = pal.bevelSoft;
  ctx.lineWidth = Math.max(0.45, 0.8 * u);
  ctx.fillRect(-118 * u, -9 * u, 28 * u, 18 * u);
  ctx.strokeRect(-118 * u, -9 * u, 28 * u, 18 * u);

  // Armored bow-facing bridge visor slits
  ctx.fillStyle = pal.abyss;
  ctx.fillRect(-62 * u, -15 * u, 9 * u, 30 * u);
  ctx.fillStyle = pal.glowBright;
  for (const vy of [-10, -3.5, 3.5, 10]) {
    ctx.fillRect(-59.5 * u, (vy - 1.1) * u, 4.5 * u, 2.2 * u);
  }

  // Forward armored glacis nose block protruding onto centerline railgun trench
  ctx.fillStyle = pal.steelMid;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.7, 1.2 * u);
  ctx.fillRect(-30 * u, -16 * u, 30 * u, 32 * u);
  ctx.strokeRect(-30 * u, -16 * u, 30 * u, 32 * u);

  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.55, 1.1 * u);
  ctx.beginPath();
  ctx.moveTo(-132 * u, -8 * u);
  ctx.lineTo(-126 * u, -15 * u);
  ctx.lineTo(-84 * u, -15 * u);
  ctx.stroke();

  drawRivets(
    ctx,
    [
      [-136, -54],
      [-88, -54],
      [-136, 54],
      [-88, 54],
      [-58, -26],
      [-58, 26],
    ],
    u,
    pal,
  );
}

/**
 * Heavy chamfered hammerhead / squared armored bow block (+X) stepping sharply OUT
 * from the narrow midship waist, wrapping a square-ish recessed cyan shield-dome bay.
 */
function drawHammerheadBowAndEmitter(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const emitX = 286 * u;

  // 1. Massive solid squared/chamfered hammerhead bow armor block (solid steel aft of emitter bay!)
  drawDropShadow(ctx, () => drawSymmetricPoly(ctx, BOW_HAMMERHEAD_UPPER, u), u, 5, 11, 0.62);

  // Dark recessed cavity strictly INSIDE the forward (+X) prow bay behind the glowing dome
  ctx.fillStyle = pal.abyss;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.8, 1.4 * u);
  drawPolygon(
    ctx,
    [
      [324, -40],
      [252, -40],
      [244, -28],
      [244, 28],
      [252, 40],
      [324, 40],
    ],
    u,
  );
  ctx.fill();
  ctx.stroke();

  // Solid armored bow hull block wrapping seamlessly behind (x = 154..252) & around the bay
  const bowGrad = ctx.createLinearGradient(0, -130 * u, 0, 130 * u);
  bowGrad.addColorStop(0, pal.steelTop);
  bowGrad.addColorStop(0.22, pal.steelHi);
  bowGrad.addColorStop(0.68, pal.steelMid);
  bowGrad.addColorStop(1, pal.steelDeep);
  drawPolygon(
    ctx,
    [
      [154, -92],
      [162, -130],
      [242, -130],
      [272, -114],
      [322, -46],
      [322, -32],
      [298, -28],
      [268, -36],
      [250, -32],
      [246, -18],
      [246, 18],
      [250, 32],
      [268, 36],
      [298, 28],
      [322, 32],
      [322, 46],
      [272, 114],
      [242, 130],
      [162, 130],
      [154, 92],
    ],
    u,
  );
  ctx.fillStyle = bowGrad;
  ctx.fill();
  ctx.strokeStyle = pal.bevelLo;
  ctx.lineWidth = Math.max(1.2, 2.3 * u);
  ctx.stroke();

  // Clip bow armor seams, chamfer bevel facets & weathered plating
  ctx.save();
  drawPolygon(
    ctx,
    [
      [154, -92],
      [162, -130],
      [242, -130],
      [272, -114],
      [322, -46],
      [322, -32],
      [298, -28],
      [268, -36],
      [250, -32],
      [246, -18],
      [246, 18],
      [250, 32],
      [268, 36],
      [298, 28],
      [322, 32],
      [322, 46],
      [272, 114],
      [242, 130],
      [162, 130],
      [154, 92],
    ],
    u,
  );
  ctx.clip();

  // Subtle vertical weathered steel shading zones on solid bow bridge
  ctx.fillStyle = pal.warmMetal;
  ctx.fillRect(156 * u, -130 * u, 52 * u, 260 * u);

  // Heavy central armored spine-latch block bridging midship railgun trench into solid bow deck
  ctx.fillStyle = pal.steelHi;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.7, 1.3 * u);
  ctx.fillRect(154 * u, -30 * u, 68 * u, 60 * u);
  ctx.strokeRect(154 * u, -30 * u, 68 * u, 60 * u);

  // Recessed armored center cap on bow spine bridge
  ctx.fillStyle = pal.steelMid;
  ctx.strokeStyle = pal.bevelSoft;
  ctx.lineWidth = Math.max(0.5, 0.9 * u);
  ctx.fillRect(166 * u, -18 * u, 42 * u, 36 * u);
  ctx.strokeRect(166 * u, -18 * u, 42 * u, 36 * u);
  ctx.strokeStyle = pal.seam;
  ctx.beginPath();
  ctx.moveTo(188 * u, -18 * u);
  ctx.lineTo(188 * u, 18 * u);
  ctx.moveTo(222 * u, -30 * u);
  ctx.lineTo(222 * u, 30 * u);
  ctx.stroke();

  // Heavy vertical armor plate seam joining midship bridge to prow jaw block
  ctx.fillStyle = pal.steelLo;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.2 * u);
  ctx.fillRect(222 * u, -24 * u, 24 * u, 48 * u);
  ctx.strokeRect(222 * u, -24 * u, 24 * u, 48 * u);

  for (const side of [-1, 1]) {
    // Bold angled 45° cheek armor bevel facet
    ctx.fillStyle = side < 0 ? pal.slabLight : pal.slabDark;
    drawPolygon(
      ctx,
      [
        [162, side * 130],
        [242, side * 130],
        [272, side * 114],
        [322, side * 46],
        [292, side * 40],
        [252, side * 90],
        [226, side * 102],
        [162, side * 102],
      ],
      u,
    );
    ctx.fill();

    // Heavy structural armor plating seams
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.7, 1.35 * u);
    ctx.beginPath();
    ctx.moveTo(154 * u, side * 56 * u);
    ctx.lineTo(314 * u, side * 56 * u);
    ctx.moveTo(222 * u, side * 130 * u);
    ctx.lineTo(222 * u, side * 30 * u);
    ctx.moveTo(246 * u, side * 124 * u);
    ctx.lineTo(294 * u, side * 56 * u);
    ctx.moveTo(162 * u, side * 98 * u);
    ctx.lineTo(222 * u, side * 98 * u);
    ctx.stroke();

    // Soft bevel highlight alongside main seam
    ctx.strokeStyle = pal.bevelSoft;
    ctx.lineWidth = Math.max(0.45, 0.85 * u);
    ctx.beginPath();
    ctx.moveTo(156 * u, (side * 56 + 1.4) * u);
    ctx.lineTo(308 * u, (side * 56 + 1.4) * u);
    ctx.stroke();

    // Inner cyan reflection glow along squared jaw walls facing emitter bay
    ctx.strokeStyle = rgba(pal.primary, 0.62);
    ctx.lineWidth = Math.max(0.9, 1.8 * u);
    ctx.beginPath();
    ctx.moveTo(318 * u, side * 32 * u);
    ctx.lineTo(298 * u, side * 28 * u);
    ctx.lineTo(268 * u, side * 36 * u);
    ctx.lineTo(250 * u, side * 32 * u);
    ctx.stroke();

    // Symmetrical paired amber (aft) & cyan (forward) indicator pips
    ctx.fillStyle = pal.amberPip;
    ctx.fillRect(184 * u, (side * 46 - 1.7) * u, 6.6 * u, 3.4 * u);
    ctx.fillStyle = rgba(pal.primary, 0.96);
    ctx.fillRect(230 * u, (side * 46 - 1.7) * u, 5.8 * u, 3.4 * u);

    drawRivets(
      ctx,
      [
        [170, side * 120],
        [214, side * 120],
        [214, side * 66],
        [244, side * 112],
        [278, side * 80],
        [308, side * 48],
      ],
      u,
      pal,
    );
  }

  // Bold top-lit chamfer bevel highlight across squared upper hammerhead bow
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(1.0, 2.1 * u);
  ctx.beginPath();
  ctx.moveTo(154 * u, -92 * u);
  ctx.lineTo(162 * u, -130 * u);
  ctx.lineTo(242 * u, -130 * u);
  ctx.lineTo(272 * u, -114 * u);
  ctx.lineTo(322 * u, -46 * u);
  ctx.stroke();

  ctx.restore();

  // Inner stepped cyan-lit armor ribs inside the recessed forward (+X) prow bay
  ctx.strokeStyle = rgba(pal.primary, 0.48);
  ctx.lineWidth = Math.max(0.7, 1.3 * u);
  for (const r of [18, 26, 34]) {
    ctx.beginPath();
    ctx.arc(emitX, 0, r * u, Math.PI * 0.58, Math.PI * 1.42);
    ctx.stroke();
  }

  // Radiant cyan shield dome emitter core projecting forward inside the squared bay
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const halo = ctx.createRadialGradient(emitX, 0, 2 * u, emitX, 0, 44 * u);
  halo.addColorStop(0, rgba(mixRgb(pal.primary, [255, 255, 255], 0.96), 0.98));
  halo.addColorStop(0.24, rgba(pal.primary, 0.74));
  halo.addColorStop(0.56, rgba(pal.accent, 0.28));
  halo.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(emitX, 0, 44 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Machined emitter lens housing
  ctx.fillStyle = pal.glowBright;
  ctx.strokeStyle = rgba(pal.primary, 0.96);
  ctx.lineWidth = Math.max(0.9, 1.6 * u);
  ctx.beginPath();
  ctx.arc(emitX, 0, 11.5 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Subtle recessed cyan glow reflection ticks along inner prow lip
  ctx.fillStyle = rgba(pal.primary, 0.52);
  for (const py of [-22, 22]) {
    ctx.fillRect(318 * u, (py - 3.5) * u, 2.2 * u, 7 * u);
  }

  // Seat the 2 forwardmost broadside railguns per side (x = 195, 225, y = ±120) cleanly on bow cheeks
  for (const side of [-1, 1]) {
    for (const gx of [195, 225]) {
      ctx.fillStyle = pal.abyss;
      ctx.beginPath();
      ctx.arc(gx * u, side * 120 * u, 9.6 * u, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = pal.steelDeep;
      ctx.strokeStyle = pal.bevelSoft;
      ctx.lineWidth = Math.max(0.5, 0.9 * u);
      ctx.beginPath();
      ctx.arc(gx * u, side * 120 * u, 7.6 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
}

/**
 * Subtle perimeter PD turret collars placed only where they sit cleanly on solid steel armor
 * (avoids floating dotted circles in the pinched waist empty space).
 */
function drawSeatedPdCollars(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const collars: ReadonlyArray<[number, number]> = [
    // Bow hammerhead armor deck (cleanly inset from bevels)
    [292, -62],
    [292, 62],
    // Stern wing-sponson armor corners
    [-198, -124],
    [-198, 124],
    [-68, -128],
    [-68, 128],
  ];
  for (const [px, py] of collars) {
    ctx.fillStyle = pal.abyss;
    ctx.strokeStyle = pal.bevelSoft;
    ctx.lineWidth = Math.max(0.45, 0.85 * u);
    ctx.beginPath();
    ctx.arc(px * u, py * u, 5 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function drawRunningLights(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const pips: ReadonlyArray<[number, number, string, number]> = [
    [296, -84, pal.amberPip, 1.9],
    [296, 84, pal.amberPip, 1.9],
    [168, -122, pal.amberPip, 1.7],
    [168, 122, pal.amberPip, 1.7],
    [-238, -96, pal.amberPip, 1.6],
    [-238, 96, pal.amberPip, 1.6],
    [242, -122, rgba(pal.primary, 0.88), 1.6],
    [242, 122, rgba(pal.primary, 0.88), 1.6],
  ];
  for (const [lx, ly, col, r] of pips) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(lx * u, ly * u, r * u, 0, Math.PI * 2);
    ctx.fill();
  }
}

function buildWaistBayToothPoly(
  gx: number,
  side: -1 | 1,
  bayY0 = side < 0 ? -131 : 94,
  bayH = 37,
): Array<[number, number]> {
  return [
    [gx - 11.5, bayY0 + (side < 0 ? 4 : 0)],
    [gx - 8, bayY0],
    [gx + 8, bayY0],
    [gx + 11.5, bayY0 + (side < 0 ? 4 : 0)],
    [gx + 11.5, bayY0 + bayH - (side > 0 ? 4 : 0)],
    [gx + 8, bayY0 + bayH],
    [gx - 8, bayY0 + bayH],
    [gx - 11.5, bayY0 + bayH - (side > 0 ? 4 : 0)],
  ];
}

function mirrorSymmetricDeckPoly(
  upperPts: ReadonlyArray<[number, number]>,
  u: number,
): Array<[number, number]> {
  const poly: Array<[number, number]> = [];
  for (let i = 0; i < upperPts.length; i++) {
    poly.push([upperPts[i][0] * u, upperPts[i][1] * u]);
  }
  for (let i = upperPts.length - 1; i >= 0; i--) {
    poly.push([upperPts[i][0] * u, -upperPts[i][1] * u]);
  }
  return poly;
}

/**
 * Returns the mountable armored deck polygons for the Human Obereg Giant in local
 * ship coordinates scaled to `size` (default 400 -> 1:1 with reworkProfiles).
 */
export function getHumanGiantDeckPolygons(size = 400): Array<Array<[number, number]>> {
  const u = size / 400;
  const scalePoly = (pts: ReadonlyArray<[number, number]>): Array<[number, number]> =>
    pts.map(([x, y]) => [x * u, y * u]);

  const polys: Array<Array<[number, number]>> = [
    mirrorSymmetricDeckPoly(STERN_CORE_UPPER, u),
    mirrorSymmetricDeckPoly(WAIST_DECK_UPPER, u),
    mirrorSymmetricDeckPoly(BOW_HAMMERHEAD_UPPER, u),
  ];

  for (const side of [-1, 1] as const) {
    polys.push(SPONSON_WING_UPPER.map(([x, y]) => [x * u, side * -y * u]));
  }

  // Projecting broadside waist railgun bay teeth along x = -46..+160
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < 16; i++) {
      const gx = -225 + (i / 15) * 450;
      if (gx < -46 || gx > 160) continue;
      polys.push(scalePoly(buildWaistBayToothPoly(gx, side)));
    }
  }

  return polys;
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

  // 1. Clean tapered blue ion exhaust plumes trailing the 4 distinct stern thruster pods
  drawExhaustPlumes(ctx, u, pal);

  // 2. Four distinct heavy blocky stern thruster pods with exposed coolant pipes & collars
  drawSternThrusterPods(ctx, u, pal);

  // 3. WIDE flared angular rear armored wing-sponsons forming the unmistakable T-silhouette
  drawSternBlockAndSponsons(ctx, u, pal);

  // 4. Pinched recessed midship waist deck, amber hazard gunwales, notched railgun bay ledges
  //    & twin-rail centerline trench
  drawMidshipWaistAndGunwales(ctx, u, pal);

  // 5. Heavy cross-braced stepped octagonal armored bunker rising prominently in the stern block
  drawArmoredBunker(ctx, u, pal);

  // 6. Heavy chamfered hammerhead squared bow block wrapping the glowing cyan shield emitter bay
  drawHammerheadBowAndEmitter(ctx, u, pal);

  // 7. Seated perimeter PD collars & micro amber/cyan status pips
  drawSeatedPdCollars(ctx, u, pal);
  drawRunningLights(ctx, u, pal);

  ctx.restore();
}
