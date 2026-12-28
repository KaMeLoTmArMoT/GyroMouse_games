// Dedicated high-detail procedural Canvas 2D hull for the Alien Monolith Nose Sniper Giant.
// Approved concept: alien_v1_monolith_base (Obsidian & Crimson Monolith).
// Coordinate convention: +X bow-right, -X stern-left, center (0, 0).
// Tuned for size = 400 (ellipse rx ≈ 0.88 * s, ry ≈ 0.31..0.33 * s) and exact reworkProfiles hardpoints:
//   - 8 spinal beam_laser mounts at x = 0.775 * s (310), y = -0.14..+0.14 * s (-56..+56)
//   - 16 secondary plasma mounts at y = ±0.2625 * s (±105), x = -0.40..+0.40 * s (-160..+160)
//   - 24 PD laser mounts along ellipse (0.70 * s, 0.325 * s) = (280, 130)

// Neutral charcoal / obsidian metallic value band (paired with human_v2_heavy_slab)
const OBSIDIAN_ABYSS = "#07080b";
const OBSIDIAN_DEEP = "#111318";
const OBSIDIAN_MID = "#1d2027";
const OBSIDIAN_PLATE = "#2a2e38";
const OBSIDIAN_HIGH = "#3c414d";
const BEVEL_RIM = "#555c6b";
const BEVEL_SPEC = "rgba(218, 224, 236, 0.32)";

// Matte crimson armored trim palette
const CRIMSON_DARK = "#2f1016";
const CRIMSON_BASE = "#581f29";
const CRIMSON_MID = "#762936";
const CRIMSON_RIM = "#9e3c4c";
const CRIMSON_HIGH = "rgba(218, 120, 132, 0.46)";
const CRIMSON_VENT = "#e34252";

// Focused cyan energy accents (reactor core, spinal accelerator, subtle flank slits)
const CYAN_DEEP = "#0c6478";
const CYAN_MID = "#16b8d8";
const CYAN_GLOW = "#38e8ff";
const CYAN_CORE = "#dcfbff";

type Point = readonly [number, number];

function tracePoly(ctx: CanvasRenderingContext2D, pts: readonly Point[], scale = 1, dy = 0): void {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const x = pts[i][0] * scale;
    const y = pts[i][1] * scale + dy;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function mirrorY(pts: readonly Point[], side: number): Point[] {
  return pts.map(([x, y]) => [x, y * side] as const);
}

function drawCrimsonTrim(
  ctx: CanvasRenderingContext2D,
  pts: readonly Point[],
  s: number,
  side: number,
): void {
  const m = mirrorY(pts, side);
  const g = ctx.createLinearGradient(
    m[0][0] * s,
    m[0][1] * s,
    m[m.length - 1][0] * s,
    m[m.length - 1][1] * s,
  );
  g.addColorStop(0, side < 0 ? CRIMSON_MID : CRIMSON_BASE);
  g.addColorStop(0.55, CRIMSON_BASE);
  g.addColorStop(1, CRIMSON_DARK);

  tracePoly(ctx, m, s);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = CRIMSON_RIM;
  ctx.lineWidth = Math.max(0.75, s * 0.0024);
  ctx.stroke();

  if (side < 0) {
    ctx.strokeStyle = CRIMSON_HIGH;
    ctx.lineWidth = Math.max(0.65, s * 0.0018);
    ctx.beginPath();
    ctx.moveTo(m[0][0] * s, m[0][1] * s);
    ctx.lineTo(m[1][0] * s, m[1][1] * s);
    ctx.stroke();
  }
}

function drawCyanSlit(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  s: number,
  thickness = 0.0055,
): void {
  ctx.strokeStyle = "rgba(56, 232, 255, 0.24)";
  ctx.lineWidth = Math.max(2.2, s * thickness * 2.2);
  ctx.beginPath();
  ctx.moveTo(x1 * s, y1 * s);
  ctx.lineTo(x2 * s, y2 * s);
  ctx.stroke();

  ctx.strokeStyle = CYAN_GLOW;
  ctx.lineWidth = Math.max(0.85, s * thickness);
  ctx.beginPath();
  ctx.moveTo(x1 * s, y1 * s);
  ctx.lineTo(x2 * s, y2 * s);
  ctx.stroke();

  ctx.strokeStyle = CYAN_CORE;
  ctx.lineWidth = Math.max(0.45, s * thickness * 0.4);
  ctx.beginPath();
  ctx.moveTo(x1 * s, y1 * s);
  ctx.lineTo(x2 * s, y2 * s);
  ctx.stroke();
}

export function drawAlienMonolithGiant(
  ctx: CanvasRenderingContext2D,
  size: number,
  _primaryColor: string,
  _darkColor: string,
  _accentColor: string,
): void {
  const s = size;

  ctx.save();
  ctx.lineJoin = "miter";
  ctx.miterLimit = 3;
  ctx.lineCap = "round";

  drawSternThrusters(ctx, s);
  drawAftPylons(ctx, s);
  drawMainCarapace(ctx, s);
  drawBroadsideTerraces(ctx, s);
  drawDorsalArmorShrouds(ctx, s);
  drawPdHardpointPads(ctx, s);
  drawSpinalAccelerator(ctx, s);
  drawReactorCore(ctx, s);
  drawBowLanceBay(ctx, s);
  drawBowMandibles(ctx, s);
  drawSternOverhangProngs(ctx, s);
  drawMicroDetails(ctx, s);

  ctx.restore();
}

function drawSternThrusters(ctx: CanvasRenderingContext2D, s: number): void {
  const bells: readonly [number, number, number, number][] = [
    [-0.72, 0, 0.095, 0.058], // center heavy drive bell
    [-0.71, -0.145, 0.088, 0.044], // port flanking thruster
    [-0.71, 0.145, 0.088, 0.044], // starboard flanking thruster
  ];

  for (const [xBack, yc, len, hw] of bells) {
    // Subtle controlled inner exhaust glow tucked closely behind bell
    const gLen = hw * 2.1;
    const glow = ctx.createRadialGradient(
      (xBack - len - 0.01) * s,
      yc * s,
      s * 0.004,
      (xBack - len - 0.01) * s,
      yc * s,
      gLen * s,
    );
    glow.addColorStop(0, "rgba(220, 251, 255, 0.45)");
    glow.addColorStop(0.28, "rgba(56, 232, 255, 0.2)");
    glow.addColorStop(0.6, "rgba(12, 100, 120, 0.08)");
    glow.addColorStop(1, "rgba(6, 9, 15, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.ellipse((xBack - len - 0.015) * s, yc * s, gLen * s, hw * 1.15 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // Matte-crimson thruster collar shroud
    tracePoly(
      ctx,
      [
        [xBack + 0.03, yc - hw * 1.2],
        [xBack - len * 0.25, yc - hw * 1.12],
        [xBack - len * 0.25, yc + hw * 1.12],
        [xBack + 0.03, yc + hw * 1.2],
      ],
      s,
    );
    ctx.fillStyle = CRIMSON_BASE;
    ctx.fill();
    ctx.strokeStyle = CRIMSON_RIM;
    ctx.lineWidth = Math.max(0.8, s * 0.0024);
    ctx.stroke();

    // Dark gunmetal tapered exhaust nozzle bell
    const nozzleGrad = ctx.createLinearGradient(0, (yc - hw) * s, 0, (yc + hw) * s);
    nozzleGrad.addColorStop(0, OBSIDIAN_HIGH);
    nozzleGrad.addColorStop(0.45, OBSIDIAN_MID);
    nozzleGrad.addColorStop(1, OBSIDIAN_ABYSS);

    tracePoly(
      ctx,
      [
        [xBack - len * 0.22, yc - hw * 0.96],
        [xBack - len, yc - hw * 0.78],
        [xBack - len, yc + hw * 0.78],
        [xBack - len * 0.22, yc + hw * 0.96],
      ],
      s,
    );
    ctx.fillStyle = nozzleGrad;
    ctx.fill();
    ctx.strokeStyle = BEVEL_RIM;
    ctx.lineWidth = Math.max(0.9, s * 0.0028);
    ctx.stroke();

    // Vertical cooling ribs along nozzle bell
    ctx.strokeStyle = "rgba(7, 8, 11, 0.7)";
    ctx.lineWidth = Math.max(0.9, s * 0.0026);
    for (const f of [-0.52, 0, 0.52]) {
      ctx.beginPath();
      ctx.moveTo((xBack - len * 0.24) * s, (yc + hw * f * 0.92) * s);
      ctx.lineTo((xBack - len * 0.98) * s, (yc + hw * f * 0.74) * s);
      ctx.stroke();
    }

    // Inner cyan-white nozzle lip rim
    ctx.strokeStyle = "rgba(56, 232, 255, 0.55)";
    ctx.lineWidth = Math.max(0.9, s * 0.0025);
    ctx.beginPath();
    ctx.moveTo((xBack - len + 0.004) * s, (yc - hw * 0.62) * s);
    ctx.lineTo((xBack - len + 0.004) * s, (yc + hw * 0.62) * s);
    ctx.stroke();
  }
}

function drawAftPylons(ctx: CanvasRenderingContext2D, s: number): void {
  for (const side of [-1, 1]) {
    // 1. Wide outer swept stabilizer wing
    const outerWing: readonly Point[] = [
      [-0.24, 0.27],
      [-0.51, 0.435],
      [-0.64, 0.435],
      [-0.78, 0.305],
      [-0.62, 0.22],
    ];
    const wingGrad = ctx.createLinearGradient(
      -0.3 * s,
      0.26 * side * s,
      -0.74 * s,
      0.44 * side * s,
    );
    wingGrad.addColorStop(0, side < 0 ? OBSIDIAN_HIGH : OBSIDIAN_PLATE);
    wingGrad.addColorStop(0.5, OBSIDIAN_MID);
    wingGrad.addColorStop(1, OBSIDIAN_DEEP);
    tracePoly(ctx, mirrorY(outerWing, side), s);
    ctx.fillStyle = wingGrad;
    ctx.fill();
    ctx.strokeStyle = BEVEL_RIM;
    ctx.lineWidth = Math.max(1.1, s * 0.0036);
    ctx.stroke();

    // Matte crimson leading & trailing armor trims on outer stabilizer
    drawCrimsonTrim(
      ctx,
      [
        [-0.27, 0.275],
        [-0.51, 0.432],
        [-0.625, 0.432],
        [-0.56, 0.398],
        [-0.36, 0.278],
      ],
      s,
      side,
    );

    // Swept end-plate winglet bar
    drawCrimsonTrim(
      ctx,
      [
        [-0.47, 0.432],
        [-0.69, 0.432],
        [-0.71, 0.444],
        [-0.45, 0.444],
      ],
      s,
      side,
    );

    // Recessed charcoal armor rib slab inside outer wing
    tracePoly(
      ctx,
      mirrorY(
        [
          [-0.4, 0.295],
          [-0.56, 0.388],
          [-0.69, 0.345],
          [-0.61, 0.262],
        ],
        side,
      ),
      s,
    );
    ctx.fillStyle = OBSIDIAN_ABYSS;
    ctx.fill();
    ctx.strokeStyle = BEVEL_RIM;
    ctx.lineWidth = Math.max(0.7, s * 0.0022);
    ctx.stroke();

    // Layered armor rib lines inside the outer wing recess
    ctx.strokeStyle = OBSIDIAN_HIGH;
    ctx.lineWidth = Math.max(0.9, s * 0.0028);
    for (const dx of [0, 0.055, 0.11]) {
      ctx.beginPath();
      ctx.moveTo((-0.48 - dx) * s, side * 0.32 * s);
      ctx.lineTo((-0.55 - dx) * s, side * 0.368 * s);
      ctx.stroke();
    }

    // 2. Inner raised swept dorsal stabilizer fin (overlapping root)
    tracePoly(
      ctx,
      mirrorY(
        [
          [-0.46, 0.205],
          [-0.74, 0.338],
          [-0.86, 0.338],
          [-0.76, 0.242],
          [-0.62, 0.175],
        ],
        side,
      ),
      s,
    );
    ctx.fillStyle = "rgba(0, 0, 0, 0.52)";
    ctx.fill();

    const innerFinGrad = ctx.createLinearGradient(
      -0.48 * s,
      0.18 * side * s,
      -0.84 * s,
      0.33 * side * s,
    );
    innerFinGrad.addColorStop(0, side < 0 ? OBSIDIAN_HIGH : OBSIDIAN_PLATE);
    innerFinGrad.addColorStop(1, OBSIDIAN_DEEP);
    tracePoly(
      ctx,
      mirrorY(
        [
          [-0.48, 0.196],
          [-0.75, 0.328],
          [-0.87, 0.328],
          [-0.77, 0.236],
          [-0.63, 0.168],
        ],
        side,
      ),
      s,
    );
    ctx.fillStyle = innerFinGrad;
    ctx.fill();
    ctx.strokeStyle = BEVEL_RIM;
    ctx.lineWidth = Math.max(0.95, s * 0.003);
    ctx.stroke();

    // Matte crimson leading spine along inner fin
    drawCrimsonTrim(
      ctx,
      [
        [-0.5, 0.198],
        [-0.75, 0.326],
        [-0.862, 0.326],
        [-0.825, 0.302],
        [-0.56, 0.188],
      ],
      s,
      side,
    );

    // Subtle cyan running light near wing shoulder
    drawCyanSlit(ctx, -0.45, side * 0.338, -0.485, side * 0.352, s, 0.0035);
  }
}

const MAIN_CARAPACE_PTS: readonly Point[] = [
  [0.83, -0.115],
  [0.72, -0.195],
  [0.54, -0.285],
  [0.32, -0.324],
  [0.18, -0.305],
  [0.06, -0.33],
  [-0.25, -0.33],
  [-0.53, -0.285],
  [-0.73, -0.205],
  [-0.77, -0.115],
  [-0.68, -0.075],
  [-0.68, 0.075],
  [-0.77, 0.115],
  [-0.73, 0.205],
  [-0.53, 0.285],
  [-0.25, 0.33],
  [0.06, 0.33],
  [0.18, 0.305],
  [0.32, 0.324],
  [0.54, 0.285],
  [0.72, 0.195],
  [0.83, 0.115],
  [0.76, 0],
];

const BOW_LANCE_BAY_PTS: readonly Point[] = [
  [0.615, -0.155],
  [0.835, -0.142],
  [0.835, 0.142],
  [0.615, 0.155],
];

/**
 * Returns the mountable armored deck polygons for the Alien Monolith Giant in local
 * ship coordinates scaled to `size` (default 400 -> 1:1 with reworkProfiles).
 */
export function getAlienGiantDeckPolygons(size = 400): Array<Array<[number, number]>> {
  const scalePoly = (pts: readonly Point[]): Array<[number, number]> =>
    pts.map(([x, y]) => [x * size, y * size]);
  return [scalePoly(MAIN_CARAPACE_PTS), scalePoly(BOW_LANCE_BAY_PTS)];
}

function drawMainCarapace(ctx: CanvasRenderingContext2D, s: number): void {
  const hullPts = MAIN_CARAPACE_PTS;

  // Neutral charcoal metallic directional shading (port-lit / starboard-shadowed)
  const hullGrad = ctx.createLinearGradient(0, -0.34 * s, 0, 0.34 * s);
  hullGrad.addColorStop(0, OBSIDIAN_HIGH);
  hullGrad.addColorStop(0.22, OBSIDIAN_PLATE);
  hullGrad.addColorStop(0.52, OBSIDIAN_MID);
  hullGrad.addColorStop(0.8, OBSIDIAN_DEEP);
  hullGrad.addColorStop(1, OBSIDIAN_ABYSS);

  tracePoly(ctx, hullPts, s);
  ctx.fillStyle = hullGrad;
  ctx.fill();

  ctx.save();
  tracePoly(ctx, hullPts, s);
  ctx.clip();

  // Subtle recessed dark steel wash in aft bay and mid flank shadows
  const shade = ctx.createLinearGradient(0, 0.12 * s, 0, 0.34 * s);
  shade.addColorStop(0, "rgba(0, 0, 0, 0)");
  shade.addColorStop(1, "rgba(0, 0, 0, 0.62)");
  ctx.fillStyle = shade;
  ctx.fillRect(-0.9 * s, 0.12 * s, 1.8 * s, 0.24 * s);

  // Crisp subtle top-edge light band on port side
  const sheen = ctx.createLinearGradient(0, -0.34 * s, 0, -0.17 * s);
  sheen.addColorStop(0, "rgba(218, 224, 236, 0.14)");
  sheen.addColorStop(1, "rgba(218, 224, 236, 0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(-0.9 * s, -0.35 * s, 1.8 * s, 0.2 * s);

  // Dark gunmetal structural bulkhead seams
  ctx.strokeStyle = "rgba(7, 8, 11, 0.58)";
  ctx.lineWidth = Math.max(0.85, s * 0.0026);
  for (const xFrac of [-0.52, -0.18, 0.08, 0.36]) {
    ctx.beginPath();
    ctx.moveTo(xFrac * s, -0.35 * s);
    ctx.lineTo(xFrac * s, 0.35 * s);
    ctx.stroke();
  }

  // Subtle crimson trim accent lining inner shoulders
  for (const side of [-1, 1]) {
    ctx.strokeStyle = CRIMSON_MID;
    ctx.lineWidth = Math.max(1.2, s * 0.004);
    ctx.beginPath();
    ctx.moveTo(-0.52 * s, side * 0.278 * s);
    ctx.lineTo(-0.24 * s, side * 0.318 * s);
    ctx.lineTo(0.05 * s, side * 0.318 * s);
    ctx.stroke();
  }

  ctx.restore();

  // Outer crisp gunmetal armor silhouette stroke
  tracePoly(ctx, hullPts, s);
  ctx.strokeStyle = BEVEL_RIM;
  ctx.lineWidth = Math.max(1.35, s * 0.0042);
  ctx.stroke();

  // Selective top-left specular bevel catchlight along port outer edge
  ctx.strokeStyle = BEVEL_SPEC;
  ctx.lineWidth = Math.max(0.85, s * 0.0024);
  ctx.beginPath();
  ctx.moveTo(-0.53 * s, -0.285 * s);
  ctx.lineTo(-0.25 * s, -0.332 * s);
  ctx.lineTo(0.06 * s, -0.332 * s);
  ctx.lineTo(0.18 * s, -0.305 * s);
  ctx.lineTo(0.32 * s, -0.326 * s);
  ctx.lineTo(0.54 * s, -0.292 * s);
  ctx.stroke();
}

function drawBroadsideTerraces(ctx: CanvasRenderingContext2D, s: number): void {
  for (const side of [-1, 1]) {
    const yc = side * 0.2625;
    const h = 0.036;

    // Dark recessed plasma weapon trench
    ctx.fillStyle = OBSIDIAN_ABYSS;
    ctx.strokeStyle = BEVEL_RIM;
    ctx.lineWidth = Math.max(0.85, s * 0.0026);
    tracePoly(
      ctx,
      [
        [-0.45, yc - h * 0.72],
        [0.445, yc - h * 0.72],
        [0.43, yc + h * 0.72],
        [-0.43, yc + h * 0.72],
      ],
      s,
    );
    ctx.fill();
    ctx.stroke();

    // Subtle inner trench AO shadow
    const ao = ctx.createLinearGradient(0, (yc - h * 0.72) * s, 0, (yc + h * 0.72) * s);
    ao.addColorStop(0, side < 0 ? "rgba(0, 0, 0, 0.72)" : "rgba(0, 0, 0, 0.16)");
    ao.addColorStop(1, side < 0 ? "rgba(0, 0, 0, 0.16)" : "rgba(0, 0, 0, 0.72)");
    ctx.fillStyle = ao;
    ctx.fillRect(-0.44 * s, (yc - h * 0.68) * s, 0.875 * s, h * 1.36 * s);

    // Matte-crimson armored outer lip bar
    ctx.strokeStyle = CRIMSON_RIM;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = Math.max(0.85, s * 0.0024);
    ctx.beginPath();
    ctx.moveTo(-0.43 * s, (yc + side * h * 0.74) * s);
    ctx.lineTo(0.43 * s, (yc + side * h * 0.74) * s);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Integrated dark gunmetal circular barbettes for all 8 plasma mounts (exact positions)
    for (let i = 0; i < 8; i++) {
      const tx = -0.4 + (i / 7) * 0.8;
      ctx.fillStyle = OBSIDIAN_MID;
      ctx.strokeStyle = BEVEL_RIM;
      ctx.lineWidth = Math.max(0.7, s * 0.0022);
      ctx.beginPath();
      ctx.arc(tx * s, yc * s, 0.02 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = OBSIDIAN_DEEP;
      ctx.strokeStyle = CRIMSON_BASE;
      ctx.lineWidth = Math.max(0.55, s * 0.0016);
      ctx.beginPath();
      ctx.arc(tx * s, yc * s, 0.011 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (i < 7) {
        const mx = tx + 0.8 / 14;
        ctx.strokeStyle = "rgba(85, 92, 107, 0.45)";
        ctx.lineWidth = Math.max(0.7, s * 0.002);
        ctx.beginPath();
        ctx.moveTo(mx * s, (yc - h * 0.65) * s);
        ctx.lineTo(mx * s, (yc + h * 0.65) * s);
        ctx.stroke();
      }
    }
  }
}

function drawDorsalArmorShrouds(ctx: CanvasRenderingContext2D, s: number): void {
  for (const side of [-1, 1]) {
    // 1. Mid-aft layered obsidian dorsal flank plate framing the reactor collar
    const aftDeck: readonly Point[] = [
      [-0.58, 0.145],
      [-0.39, 0.228],
      [-0.12, 0.228],
      [0.08, 0.145],
      [-0.18, 0.095],
      [-0.48, 0.095],
    ];
    tracePoly(ctx, mirrorY(aftDeck, side), s, side * 0.006);
    ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
    ctx.fill();

    const aftGrad = ctx.createLinearGradient(0, side * 0.09 * s, 0, side * 0.23 * s);
    aftGrad.addColorStop(0, side < 0 ? OBSIDIAN_HIGH : OBSIDIAN_PLATE);
    aftGrad.addColorStop(1, OBSIDIAN_DEEP);
    tracePoly(ctx, mirrorY(aftDeck, side), s);
    ctx.fillStyle = aftGrad;
    ctx.fill();
    ctx.strokeStyle = BEVEL_RIM;
    ctx.lineWidth = Math.max(0.95, s * 0.003);
    ctx.stroke();

    // Matte-crimson chevron armor brace wrapping forward from reactor
    drawCrimsonTrim(
      ctx,
      [
        [-0.43, 0.092],
        [-0.22, 0.092],
        [-0.08, 0.125],
        [-0.16, 0.148],
        [-0.29, 0.118],
        [-0.45, 0.118],
      ],
      s,
      side,
    );

    // Recessed flank glowing cyan energy strip + angled crimson vent slits (matching concept!)
    tracePoly(
      ctx,
      mirrorY(
        [
          [-0.21, 0.162],
          [-0.01, 0.162],
          [-0.03, 0.188],
          [-0.23, 0.188],
        ],
        side,
      ),
      s,
    );
    ctx.fillStyle = OBSIDIAN_ABYSS;
    ctx.fill();
    ctx.strokeStyle = BEVEL_RIM;
    ctx.lineWidth = Math.max(0.7, s * 0.002);
    ctx.stroke();
    drawCyanSlit(ctx, -0.185, side * 0.175, -0.04, side * 0.175, s, 0.0055);

    // Crisp crimson louver vent slits aft of the cyan strip
    ctx.strokeStyle = CRIMSON_VENT;
    ctx.lineWidth = Math.max(0.95, s * 0.003);
    for (const xFrac of [-0.33, -0.305, -0.28, -0.255]) {
      ctx.beginPath();
      ctx.moveTo(xFrac * s, side * 0.155 * s);
      ctx.lineTo((xFrac - 0.014) * s, side * 0.188 * s);
      ctx.stroke();
    }

    // 2. Swept forward shoulder monolith shroud pinching toward the spinal channel
    const fwdShroud: readonly Point[] = [
      [0.02, 0.108],
      [0.24, 0.098],
      [0.45, 0.132],
      [0.535, 0.215],
      [0.29, 0.248],
      [0.18, 0.212],
      [0.02, 0.158],
    ];
    tracePoly(ctx, mirrorY(fwdShroud, side), s, side * 0.006);
    ctx.fillStyle = "rgba(0, 0, 0, 0.48)";
    ctx.fill();

    const fwdGrad = ctx.createLinearGradient(0.1 * s, side * 0.1 * s, 0.48 * s, side * 0.24 * s);
    fwdGrad.addColorStop(0, side < 0 ? OBSIDIAN_HIGH : OBSIDIAN_PLATE);
    fwdGrad.addColorStop(0.55, OBSIDIAN_MID);
    fwdGrad.addColorStop(1, OBSIDIAN_DEEP);
    tracePoly(ctx, mirrorY(fwdShroud, side), s);
    ctx.fillStyle = fwdGrad;
    ctx.fill();
    ctx.strokeStyle = BEVEL_RIM;
    ctx.lineWidth = Math.max(0.95, s * 0.003);
    ctx.stroke();

    // Matte-crimson armored outer bevel plate flowing seamlessly along shoulder contour
    drawCrimsonTrim(
      ctx,
      [
        [0.04, 0.11],
        [0.24, 0.1],
        [0.445, 0.132],
        [0.415, 0.16],
        [0.23, 0.13],
        [0.04, 0.135],
      ],
      s,
      side,
    );

    // Small crisp forward cyan accent slit tucked into shoulder seam
    drawCyanSlit(ctx, 0.18, side * 0.158, 0.245, side * 0.175, s, 0.0038);

    // Crisp crimson hairline rib running forward along shoulder shroud
    ctx.strokeStyle = CRIMSON_VENT;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = Math.max(0.75, s * 0.0022);
    ctx.beginPath();
    ctx.moveTo(0.28 * s, side * 0.145 * s);
    ctx.lineTo(0.45 * s, side * 0.192 * s);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Port top-left bevel catchlight along dorsal plates
    if (side < 0) {
      ctx.strokeStyle = BEVEL_SPEC;
      ctx.lineWidth = Math.max(0.75, s * 0.0022);
      ctx.beginPath();
      ctx.moveTo(-0.57 * s, -0.146 * s);
      ctx.lineTo(-0.39 * s, -0.226 * s);
      ctx.lineTo(-0.12 * s, -0.226 * s);
      ctx.moveTo(0.18 * s, -0.21 * s);
      ctx.lineTo(0.29 * s, -0.244 * s);
      ctx.lineTo(0.535 * s, -0.214 * s);
      ctx.stroke();
    }
  }
}

function drawPdHardpointPads(ctx: CanvasRenderingContext2D, s: number): void {
  // Subtle integrated dark gunmetal hexagonal sockets along exact ellipse (0.70*s, 0.325*s)
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const px = Math.cos(angle) * 0.7 * s;
    const py = Math.sin(angle) * 0.325 * s;
    const r = 0.0115 * s;

    // Skip drawing floating sockets in open jaw space
    if (Math.abs(py) < 0.09 * s && px > 0.58 * s) continue;

    ctx.fillStyle = OBSIDIAN_ABYSS;
    ctx.strokeStyle = "rgba(85, 92, 107, 0.65)";
    ctx.lineWidth = Math.max(0.6, s * 0.0018);
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = angle + (k / 6) * Math.PI * 2;
      const hx = px + Math.cos(a) * r;
      const hy = py + Math.sin(a) * r;
      if (k === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = OBSIDIAN_PLATE;
    ctx.beginPath();
    ctx.arc(px, py, r * 0.48, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawSpinalAccelerator(ctx: CanvasRenderingContext2D, s: number): void {
  // Deep recessed gunmetal accelerator channel running cleanly from reactor core to bow bay
  const xStart = -0.21;
  const xEnd = 0.625;
  const hw = 0.058;

  ctx.fillStyle = OBSIDIAN_ABYSS;
  ctx.strokeStyle = BEVEL_RIM;
  ctx.lineWidth = Math.max(1.05, s * 0.0034);
  tracePoly(
    ctx,
    [
      [xStart, -hw],
      [xEnd, -hw],
      [xEnd + 0.03, -hw * 0.85],
      [xEnd + 0.03, hw * 0.85],
      [xEnd, hw],
      [xStart, hw],
    ],
    s,
  );
  ctx.fill();
  ctx.stroke();

  // Inner metallic channel rails
  for (const side of [-1, 1]) {
    ctx.strokeStyle = OBSIDIAN_HIGH;
    ctx.lineWidth = Math.max(1.1, s * 0.0036);
    ctx.beginPath();
    ctx.moveTo(xStart * s, side * 0.044 * s);
    ctx.lineTo(xEnd * s, side * 0.044 * s);
    ctx.stroke();
  }

  // Segmented gunmetal accelerator coil teeth along both edges of the trench
  const coilCount = 15;
  for (let i = 0; i < coilCount; i++) {
    const cx = xStart + 0.032 + (i / (coilCount - 1)) * (xEnd - xStart - 0.068);
    const segW = 0.014;
    for (const side of [-1, 1]) {
      ctx.fillStyle = OBSIDIAN_PLATE;
      ctx.strokeStyle = "rgba(7, 8, 11, 0.85)";
      ctx.lineWidth = Math.max(0.55, s * 0.0016);
      ctx.fillRect((cx - segW) * s, side < 0 ? -0.052 * s : 0.02 * s, segW * 2 * s, 0.032 * s);
      ctx.strokeRect((cx - segW) * s, side < 0 ? -0.052 * s : 0.02 * s, segW * 2 * s, 0.032 * s);
    }
  }

  // Diffused cyan energy glow bed along the accelerator trench
  const bed = ctx.createLinearGradient(0, -0.034 * s, 0, 0.034 * s);
  bed.addColorStop(0, "rgba(12, 100, 120, 0)");
  bed.addColorStop(0.28, "rgba(22, 184, 216, 0.42)");
  bed.addColorStop(0.5, "rgba(56, 232, 255, 0.92)");
  bed.addColorStop(0.72, "rgba(22, 184, 216, 0.42)");
  bed.addColorStop(1, "rgba(12, 100, 120, 0)");
  ctx.fillStyle = bed;
  ctx.fillRect(xStart * s, -0.034 * s, (xEnd - xStart + 0.02) * s, 0.068 * s);

  // Hot focused cyan-white centerline beam
  ctx.fillStyle = CYAN_CORE;
  ctx.fillRect((xStart + 0.01) * s, -0.0065 * s, (xEnd - xStart) * s, 0.013 * s);

  // Bright evenly spaced glowing accelerator node bars across the beam
  for (let i = 0; i < coilCount; i++) {
    const cx = xStart + 0.032 + (i / (coilCount - 1)) * (xEnd - xStart - 0.068);
    ctx.fillStyle = CYAN_GLOW;
    ctx.fillRect((cx - 0.005) * s, -0.021 * s, 0.01 * s, 0.042 * s);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect((cx - 0.0025) * s, -0.013 * s, 0.005 * s, 0.026 * s);
  }

  // Forward emitter nozzle collar sealing accelerator into bow bay
  tracePoly(
    ctx,
    [
      [xEnd - 0.02, -0.048],
      [xEnd + 0.045, -0.034],
      [xEnd + 0.045, 0.034],
      [xEnd - 0.02, 0.048],
    ],
    s,
  );
  ctx.fillStyle = OBSIDIAN_PLATE;
  ctx.fill();
  ctx.strokeStyle = BEVEL_RIM;
  ctx.lineWidth = Math.max(0.85, s * 0.0026);
  ctx.stroke();

  ctx.strokeStyle = CYAN_GLOW;
  ctx.lineWidth = Math.max(0.95, s * 0.0028);
  ctx.beginPath();
  ctx.moveTo((xEnd + 0.042) * s, -0.022 * s);
  ctx.lineTo((xEnd + 0.042) * s, 0.022 * s);
  ctx.stroke();
}

function drawReactorCore(ctx: CanvasRenderingContext2D, s: number): void {
  const cx = -0.34;
  const rOuter = 0.145;

  // Heavy chamfered octagonal armored collar around hexagonal core
  const oct = (rx: number, ry: number): Point[] => [
    [cx + rx, -ry * 0.36],
    [cx + rx * 0.56, -ry],
    [cx - rx * 0.56, -ry],
    [cx - rx, -ry * 0.36],
    [cx - rx, ry * 0.36],
    [cx - rx * 0.56, ry],
    [cx + rx * 0.56, ry],
    [cx + rx, ry * 0.36],
  ];

  // Drop shadow under armored reactor collar
  tracePoly(ctx, oct(rOuter * 1.05, 0.118 * 1.05), s, 0.008 * s);
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.fill();

  // Outer obsidian armored collar
  const collarGrad = ctx.createLinearGradient(0, -0.12 * s, 0, 0.12 * s);
  collarGrad.addColorStop(0, OBSIDIAN_HIGH);
  collarGrad.addColorStop(0.5, OBSIDIAN_MID);
  collarGrad.addColorStop(1, OBSIDIAN_DEEP);
  tracePoly(ctx, oct(rOuter, 0.118), s);
  ctx.fillStyle = collarGrad;
  ctx.fill();
  ctx.strokeStyle = BEVEL_RIM;
  ctx.lineWidth = Math.max(1.2, s * 0.0038);
  ctx.stroke();

  // Matte-crimson armored cheeks framing aft and fore edges of the core housing
  for (const side of [-1, 1]) {
    drawCrimsonTrim(
      ctx,
      [
        [cx - 0.125, 0.055],
        [cx - 0.08, 0.112],
        [cx + 0.08, 0.112],
        [cx + 0.12, 0.06],
        [cx + 0.075, 0.085],
        [cx - 0.072, 0.085],
      ],
      s,
      side,
    );
  }

  // Heavy bolted gunmetal clamping lugs at the 4 diagonal corners of the reactor collar
  ctx.fillStyle = OBSIDIAN_HIGH;
  ctx.strokeStyle = BEVEL_RIM;
  ctx.lineWidth = Math.max(0.6, s * 0.0018);
  for (const side of [-1, 1]) {
    for (const dx of [-0.092, 0.092]) {
      ctx.fillRect((cx + dx - 0.011) * s, (side * 0.072 - 0.008) * s, 0.022 * s, 0.016 * s);
      ctx.strokeRect((cx + dx - 0.011) * s, (side * 0.072 - 0.008) * s, 0.022 * s, 0.016 * s);
    }
  }

  // Deep recessed circular/octagonal reactor well
  tracePoly(ctx, oct(0.095, 0.082), s);
  ctx.fillStyle = OBSIDIAN_ABYSS;
  ctx.fill();
  ctx.strokeStyle = CYAN_DEEP;
  ctx.lineWidth = Math.max(0.85, s * 0.0024);
  ctx.stroke();

  // Radial cyan collimator ticks inside reactor well
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.strokeStyle = i % 2 === 0 ? CYAN_GLOW : CYAN_DEEP;
    ctx.lineWidth = Math.max(0.75, s * 0.0022);
    ctx.beginPath();
    ctx.moveTo((cx + Math.cos(a) * 0.058) * s, Math.sin(a) * 0.058 * s);
    ctx.lineTo((cx + Math.cos(a) * 0.074) * s, Math.sin(a) * 0.074 * s);
    ctx.stroke();
  }

  // Soft outer cyan reactor aura
  const aura = ctx.createRadialGradient(cx * s, 0, 0.005 * s, cx * s, 0, 0.082 * s);
  aura.addColorStop(0, "rgba(220, 251, 255, 0.92)");
  aura.addColorStop(0.32, "rgba(56, 232, 255, 0.56)");
  aura.addColorStop(0.68, "rgba(22, 184, 216, 0.2)");
  aura.addColorStop(1, "rgba(7, 8, 11, 0)");
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(cx * s, 0, 0.082 * s, 0, Math.PI * 2);
  ctx.fill();

  // Crisp faceted hexagonal cyan reactor core
  const drawHex = (r: number) => {
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
      const hx = (cx + Math.cos(a) * r) * s;
      const hy = Math.sin(a) * r * s;
      if (k === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
  };

  drawHex(0.054);
  ctx.fillStyle = CYAN_DEEP;
  ctx.fill();
  ctx.strokeStyle = CYAN_CORE;
  ctx.lineWidth = Math.max(0.85, s * 0.0024);
  ctx.stroke();

  drawHex(0.04);
  ctx.fillStyle = CYAN_MID;
  ctx.fill();
  ctx.strokeStyle = CYAN_CORE;
  ctx.lineWidth = Math.max(0.65, s * 0.002);
  ctx.stroke();

  drawHex(0.024);
  ctx.fillStyle = CYAN_CORE;
  ctx.fill();

  drawHex(0.012);
  ctx.fillStyle = "#ffffff";
  ctx.fill();

  // Small cyan feed conduit bridge connecting reactor directly into accelerator channel
  drawCyanSlit(ctx, cx + 0.082, 0, -0.205, 0, s, 0.01);
}

function drawBowLanceBay(ctx: CanvasRenderingContext2D, s: number): void {
  // Deep recessed gunmetal spinal lance bay housing the 8 bow beam_laser hardpoints
  tracePoly(ctx, BOW_LANCE_BAY_PTS, s);
  ctx.fillStyle = OBSIDIAN_ABYSS;
  ctx.fill();
  ctx.strokeStyle = BEVEL_RIM;
  ctx.lineWidth = Math.max(0.95, s * 0.003);
  ctx.stroke();

  // Four tapered heavy spinal accelerator barrels inside recessed bays
  const barrelYs = [-0.088, -0.036, 0.036, 0.088];
  for (const by of barrelYs) {
    // Breach block housing
    ctx.fillStyle = OBSIDIAN_MID;
    ctx.strokeStyle = BEVEL_RIM;
    ctx.lineWidth = Math.max(0.65, s * 0.002);
    ctx.fillRect(0.642 * s, (by - 0.016) * s, 0.072 * s, 0.032 * s);
    ctx.strokeRect(0.642 * s, (by - 0.016) * s, 0.072 * s, 0.032 * s);

    // Dual railgun barrel shaft extending cleanly forward
    const barrelGrad = ctx.createLinearGradient(0, (by - 0.01) * s, 0, (by + 0.01) * s);
    barrelGrad.addColorStop(0, OBSIDIAN_HIGH);
    barrelGrad.addColorStop(0.5, OBSIDIAN_PLATE);
    barrelGrad.addColorStop(1, OBSIDIAN_DEEP);
    ctx.fillStyle = barrelGrad;
    ctx.fillRect(0.71 * s, (by - 0.01) * s, 0.125 * s, 0.02 * s);
    ctx.strokeRect(0.71 * s, (by - 0.01) * s, 0.125 * s, 0.02 * s);

    // Barrel jacket rib collars
    ctx.fillStyle = OBSIDIAN_HIGH;
    for (const bx of [0.73, 0.76, 0.79]) {
      ctx.fillRect(bx * s, (by - 0.0125) * s, 0.009 * s, 0.025 * s);
    }

    // Centerline bore slit glow (inner barrels cyan, outer subtle crimson)
    ctx.strokeStyle = Math.abs(by) < 0.06 ? CYAN_GLOW : CRIMSON_VENT;
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = Math.max(0.6, s * 0.0018);
    ctx.beginPath();
    ctx.moveTo(0.714 * s, by * s);
    ctx.lineTo(0.832 * s, by * s);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Central dark gunmetal structural spine divider behind bow gap
  tracePoly(
    ctx,
    [
      [0.625, -0.018],
      [0.755, -0.011],
      [0.805, 0],
      [0.755, 0.011],
      [0.625, 0.018],
    ],
    s,
  );
  ctx.fillStyle = OBSIDIAN_PLATE;
  ctx.fill();
  ctx.strokeStyle = BEVEL_RIM;
  ctx.lineWidth = Math.max(0.75, s * 0.0022);
  ctx.stroke();
}

function drawBowMandibles(ctx: CanvasRenderingContext2D, s: number): void {
  for (const side of [-1, 1]) {
    // Sleeker, sharper forked predator mandible seated flush against forward shoulder
    const mandible: readonly Point[] = [
      [0.435, 0.132],
      [0.57, 0.145],
      [0.918, 0.118],
      [0.935, 0.14],
      [0.725, 0.256],
      [0.535, 0.295],
      [0.445, 0.22],
    ];
    tracePoly(ctx, mirrorY(mandible, side), s, side * 0.007);
    ctx.fillStyle = "rgba(0, 0, 0, 0.54)";
    ctx.fill();

    // Main obsidian armored mandible blade
    const mGrad = ctx.createLinearGradient(0.45 * s, side * 0.26 * s, 0.92 * s, side * 0.12 * s);
    mGrad.addColorStop(0, side < 0 ? OBSIDIAN_HIGH : OBSIDIAN_PLATE);
    mGrad.addColorStop(0.55, OBSIDIAN_MID);
    mGrad.addColorStop(1, OBSIDIAN_DEEP);

    tracePoly(ctx, mirrorY(mandible, side), s);
    ctx.fillStyle = mGrad;
    ctx.fill();
    ctx.strokeStyle = BEVEL_RIM;
    ctx.lineWidth = Math.max(1.1, s * 0.0036);
    ctx.stroke();

    // Layered matte-crimson outer bevel cheek wrapping sharply to jaw tip
    drawCrimsonTrim(
      ctx,
      [
        [0.458, 0.222],
        [0.542, 0.287],
        [0.722, 0.25],
        [0.928, 0.14],
        [0.912, 0.123],
        [0.705, 0.226],
        [0.552, 0.258],
      ],
      s,
      side,
    );

    // Chiseled dark inner bevel ridge running toward jaw tip
    ctx.strokeStyle = side < 0 ? BEVEL_SPEC : "rgba(7, 8, 11, 0.68)";
    ctx.lineWidth = Math.max(0.8, s * 0.0022);
    ctx.beginPath();
    ctx.moveTo(0.455 * s, side * 0.168 * s);
    ctx.lineTo(0.695 * s, side * 0.182 * s);
    ctx.lineTo(0.918 * s, side * 0.13 * s);
    ctx.stroke();

    // Subtle recessed inner crimson energy slit framing the lance bay
    ctx.strokeStyle = CRIMSON_VENT;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = Math.max(0.85, s * 0.0025);
    ctx.beginPath();
    ctx.moveTo(0.48 * s, side * 0.15 * s);
    ctx.lineTo(0.595 * s, side * 0.146 * s);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Small structural cooling ticks cleanly seated on mandible flank
    ctx.strokeStyle = OBSIDIAN_ABYSS;
    ctx.lineWidth = Math.max(0.95, s * 0.0028);
    for (const xf of [0.49, 0.525, 0.56]) {
      ctx.beginPath();
      ctx.moveTo(xf * s, side * 0.238 * s);
      ctx.lineTo((xf - 0.012) * s, side * 0.264 * s);
      ctx.stroke();
    }
  }
}

function drawSternOverhangProngs(ctx: CanvasRenderingContext2D, s: number): void {
  // Twin angular armored cowls framing the central stern thruster (matching concept)
  for (const side of [-1, 1]) {
    const prong: readonly Point[] = [
      [-0.49, 0.07],
      [-0.64, 0.095],
      [-0.81, 0.068],
      [-0.785, 0.036],
      [-0.62, 0.052],
      [-0.49, 0.032],
    ];
    tracePoly(ctx, mirrorY(prong, side), s);
    ctx.fillStyle = side < 0 ? OBSIDIAN_HIGH : OBSIDIAN_MID;
    ctx.fill();
    ctx.strokeStyle = BEVEL_RIM;
    ctx.lineWidth = Math.max(0.9, s * 0.0028);
    ctx.stroke();

    drawCrimsonTrim(
      ctx,
      [
        [-0.51, 0.066],
        [-0.65, 0.09],
        [-0.805, 0.066],
        [-0.79, 0.05],
        [-0.64, 0.072],
        [-0.51, 0.05],
      ],
      s,
      side,
    );
  }
}

function drawMicroDetails(ctx: CanvasRenderingContext2D, s: number): void {
  // Aft radiator louver slits cleanly seated inside flat aft dorsal shoulder plate
  ctx.strokeStyle = CRIMSON_VENT;
  ctx.globalAlpha = 0.74;
  ctx.lineWidth = Math.max(0.9, s * 0.0026);
  for (const side of [-1, 1]) {
    for (const xf of [-0.465, -0.49, -0.515]) {
      ctx.beginPath();
      ctx.moveTo(xf * s, side * 0.128 * s);
      ctx.lineTo((xf - 0.012) * s, side * 0.154 * s);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // Subtle capital-scale armor rivets along dorsal flank seams
  ctx.fillStyle = "rgba(218, 224, 236, 0.24)";
  for (const side of [-1, 1]) {
    for (const xf of [-0.46, -0.34, -0.18, 0.06, 0.24, 0.38]) {
      ctx.beginPath();
      ctx.arc(xf * s, side * 0.214 * s, 0.0025 * s, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
