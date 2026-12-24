// High-detail Canvas 2D hull renderer for the Human Broadside Giant ("Obereg").
// Local coordinates: +X bow-right, -X stern-left, center (0, 0), reference size = 400.
// Hitbox envelope: rx = 0.82 * size (328 u), ry = 0.42 * size (168 u).
// Hardpoints: 16 port + 16 stbd railguns at y = ±120, x = -225..+225;
//             32 flak PD around ellipse (290, 145).

function parseHex(hex: string): [number, number, number] {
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

function rgba(rgb: [number, number, number], alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  const c = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * c),
    Math.round(a[1] + (b[1] - a[1]) * c),
    Math.round(a[2] + (b[2] - a[2]) * c),
  ];
}

interface Palette {
  primary: [number, number, number];
  dark: [number, number, number];
  accent: [number, number, number];
  armorHi: string;
  armorMid: string;
  armorLo: string;
  armorDeep: string;
  plateLight: string;
  plateDark: string;
  abyss: string;
  seam: string;
  bevelHi: string;
  bevelLo: string;
  glowBright: string;
  stripe: string;
  rivet: string;
}

function buildPalette(primaryColor: string, darkColor: string, accentColor: string): Palette {
  const primary = parseHex(primaryColor);
  const dark = parseHex(darkColor);
  const accent = parseHex(accentColor);
  const gunmetal: [number, number, number] = [66, 79, 96];
  const slateHi: [number, number, number] = [142, 158, 178];
  const white: [number, number, number] = [240, 248, 255];
  const black: [number, number, number] = [3, 6, 12];

  const baseArmor = mixRgb(dark, gunmetal, 0.54);

  return {
    primary,
    dark,
    accent,
    armorHi: rgba(mixRgb(baseArmor, slateHi, 0.64), 1),
    armorMid: rgba(baseArmor, 1),
    armorLo: rgba(mixRgb(dark, black, 0.28), 1),
    armorDeep: rgba(mixRgb(dark, black, 0.52), 1),
    plateLight: rgba(mixRgb(baseArmor, slateHi, 0.24), 0.34),
    plateDark: rgba(mixRgb(dark, black, 0.42), 0.36),
    abyss: rgba(mixRgb(dark, black, 0.8), 1),
    seam: rgba(black, 0.72),
    bevelHi: rgba(mixRgb(slateHi, white, 0.48), 0.44),
    bevelLo: rgba(black, 0.76),
    glowBright: rgba(mixRgb(primary, white, 0.8), 1),
    stripe: rgba(mixRgb(accent, primary, 0.35), 0.82),
    rivet: rgba(mixRgb(slateHi, white, 0.5), 0.32),
  };
}

/**
 * Faceted industrial dreadnought outer silhouette.
 * Stays cleanly inside hitbox ellipse (328, 168) while solidly seating all 32 railguns
 * and all 32 PD turrets on ellipse (290, 145).
 */
function traceOuterHull(ctx: CanvasRenderingContext2D, u: number): void {
  ctx.beginPath();
  // Armored chiseled ramming prow (flattened nose with crisp corners)
  ctx.moveTo(324 * u, -28 * u);
  ctx.lineTo(316 * u, -52 * u);
  // Angular forward glacis flanking the emitter bay
  ctx.lineTo(298 * u, -78 * u);
  ctx.lineTo(270 * u, -108 * u);
  ctx.lineTo(242 * u, -135 * u);
  // Chamfered forward shoulder into wide broadside belt
  ctx.lineTo(192 * u, -153 * u);
  ctx.lineTo(128 * u, -162 * u);
  ctx.lineTo(-128 * u, -162 * u);
  ctx.lineTo(-192 * u, -153 * u);
  // Extra shoulder width behind cornermost railguns
  ctx.lineTo(-242 * u, -136 * u);
  ctx.lineTo(-278 * u, -108 * u);
  // Flared flat armored stern engine transom
  ctx.lineTo(-300 * u, -94 * u);
  ctx.lineTo(-310 * u, -68 * u);
  ctx.lineTo(-310 * u, 68 * u);
  ctx.lineTo(-300 * u, 94 * u);
  ctx.lineTo(-278 * u, 108 * u);
  ctx.lineTo(-242 * u, 136 * u);
  ctx.lineTo(-192 * u, 153 * u);
  ctx.lineTo(-128 * u, 162 * u);
  ctx.lineTo(128 * u, 162 * u);
  ctx.lineTo(192 * u, 153 * u);
  ctx.lineTo(242 * u, 135 * u);
  ctx.lineTo(270 * u, 108 * u);
  ctx.lineTo(298 * u, 78 * u);
  ctx.lineTo(316 * u, 52 * u);
  ctx.lineTo(324 * u, 28 * u);
  ctx.closePath();
}

function traceMidCarapace(ctx: CanvasRenderingContext2D, u: number): void {
  ctx.beginPath();
  ctx.moveTo(274 * u, -24 * u);
  ctx.lineTo(254 * u, -52 * u);
  ctx.lineTo(216 * u, -80 * u);
  ctx.lineTo(166 * u, -94 * u);
  ctx.lineTo(-172 * u, -94 * u);
  ctx.lineTo(-224 * u, -78 * u);
  ctx.lineTo(-258 * u, -52 * u);
  ctx.lineTo(-266 * u, -28 * u);
  ctx.lineTo(-266 * u, 28 * u);
  ctx.lineTo(-258 * u, 52 * u);
  ctx.lineTo(-224 * u, 78 * u);
  ctx.lineTo(-172 * u, 94 * u);
  ctx.lineTo(166 * u, 94 * u);
  ctx.lineTo(216 * u, 80 * u);
  ctx.lineTo(254 * u, 52 * u);
  ctx.lineTo(274 * u, 24 * u);
  ctx.closePath();
}

function traceUpperDeck(ctx: CanvasRenderingContext2D, u: number): void {
  ctx.beginPath();
  ctx.moveTo(210 * u, -18 * u);
  ctx.lineTo(186 * u, -44 * u);
  ctx.lineTo(136 * u, -58 * u);
  ctx.lineTo(-144 * u, -58 * u);
  ctx.lineTo(-194 * u, -44 * u);
  ctx.lineTo(-212 * u, -24 * u);
  ctx.lineTo(-212 * u, 24 * u);
  ctx.lineTo(-194 * u, 44 * u);
  ctx.lineTo(-144 * u, 58 * u);
  ctx.lineTo(136 * u, 58 * u);
  ctx.lineTo(186 * u, 44 * u);
  ctx.lineTo(210 * u, 18 * u);
  ctx.closePath();
}

function drawDropShadow(
  ctx: CanvasRenderingContext2D,
  traceFn: (c: CanvasRenderingContext2D, u: number) => void,
  u: number,
  offsetY: number,
  blur: number,
  alpha: number,
): void {
  ctx.save();
  ctx.translate(0, offsetY * u);
  ctx.shadowColor = `rgba(2, 5, 12, ${alpha})`;
  ctx.shadowBlur = blur * u;
  traceFn(ctx, u);
  ctx.fillStyle = `rgba(2, 5, 12, ${alpha * 0.42})`;
  ctx.fill();
  ctx.restore();
}

/**
 * Soft additive volumetric ion exhaust plumes extending from stern engine cowlings.
 */
function drawExhaustPlumes(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const bellYs = [-56, -20, 20, 56];
  const bellHalfH = [12, 13.5, 13.5, 12];
  const exitX = -309 * u;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";

  for (let i = 0; i < bellYs.length; i++) {
    const cy = bellYs[i] * u;
    const hh = bellHalfH[i] * u;
    const inner = i === 1 || i === 2;
    const len = (inner ? 84 : 62) * u;

    // Wide soft outer ion bloom (no crisp edge)
    const bloom = ctx.createRadialGradient(exitX - 4 * u, cy, 1 * u, exitX - 18 * u, cy, len * 0.72);
    bloom.addColorStop(0, rgba(pal.primary, 0.36));
    bloom.addColorStop(0.45, rgba(pal.accent, 0.14));
    bloom.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = bloom;
    ctx.beginPath();
    ctx.arc(exitX - 18 * u, cy, len * 0.72, 0, Math.PI * 2);
    ctx.fill();

    // Narrow tapered hot core jet
    const jet = ctx.createLinearGradient(exitX, cy, exitX - len, cy);
    jet.addColorStop(0, rgba(mixRgb(pal.primary, [255, 255, 255], 0.85), 0.92));
    jet.addColorStop(0.18, rgba(pal.primary, 0.65));
    jet.addColorStop(0.55, rgba(pal.accent, 0.22));
    jet.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = jet;
    ctx.beginPath();
    ctx.moveTo(exitX + 2 * u, cy - hh * 0.72);
    ctx.quadraticCurveTo(exitX - len * 0.38, cy - hh * 0.32, exitX - len, cy);
    ctx.quadraticCurveTo(exitX - len * 0.38, cy + hh * 0.32, exitX + 2 * u, cy + hh * 0.72);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Recessed stern engine cowlings tucked cleanly UNDER an armored PD bastion overhang deck.
 */
function drawSternEngineBay(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const bellYs = [-56, -20, 20, 56];
  const bellHalfH = [12, 13.5, 13.5, 12];

  // Recessed nozzle exits right at the stern face (x = -300..-310)
  ctx.fillStyle = pal.abyss;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.7, 1.3 * u);
  ctx.fillRect(-310 * u, -72 * u, 16 * u, 144 * u);
  ctx.strokeRect(-310 * u, -72 * u, 16 * u, 144 * u);

  for (let i = 0; i < bellYs.length; i++) {
    const cy = bellYs[i] * u;
    const hh = bellHalfH[i] * u;

    // Nozzle shroud exit ring
    const core = ctx.createLinearGradient(-310 * u, cy, -296 * u, cy);
    core.addColorStop(0, pal.glowBright);
    core.addColorStop(0.55, rgba(pal.primary, 0.75));
    core.addColorStop(1, rgba(pal.accent, 0));
    ctx.fillStyle = core;
    ctx.fillRect(-310 * u, cy - hh * 0.72, 13 * u, hh * 1.44);

    // Thrust vectoring vanes
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.6, 1.0 * u);
    ctx.beginPath();
    ctx.moveTo(-310 * u, cy - hh * 0.25);
    ctx.lineTo(-298 * u, cy - hh * 0.25);
    ctx.moveTo(-310 * u, cy + hh * 0.25);
    ctx.lineTo(-298 * u, cy + hh * 0.25);
    ctx.stroke();
  }

  // Horizontal armored divider ribs between the 4 thruster chutes
  for (const dy of [-38, 0, 38]) {
    const grad = ctx.createLinearGradient(0, (dy - 4) * u, 0, (dy + 4) * u);
    grad.addColorStop(0, pal.armorHi);
    grad.addColorStop(1, pal.abyss);
    ctx.fillStyle = grad;
    ctx.fillRect(-310 * u, (dy - 3.5) * u, 15 * u, 7 * u);
  }

  // Solid armored stern overhang hood deck covering x = -264..-296 (seats aft PD turrets cleanly!)
  const hoodGrad = ctx.createLinearGradient(0, -82 * u, 0, 82 * u);
  hoodGrad.addColorStop(0, pal.armorHi);
  hoodGrad.addColorStop(0.42, pal.armorMid);
  hoodGrad.addColorStop(1, pal.armorDeep);
  ctx.fillStyle = hoodGrad;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.8, 1.4 * u);
  ctx.beginPath();
  ctx.moveTo(-262 * u, -80 * u);
  ctx.lineTo(-291 * u, -72 * u);
  ctx.lineTo(-297 * u, -62 * u);
  ctx.lineTo(-297 * u, 62 * u);
  ctx.lineTo(-291 * u, 72 * u);
  ctx.lineTo(-262 * u, 80 * u);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Molded overhang panel seams aligned with thruster bulkheads
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.5, 0.9 * u);
  for (const sy of [-38, 0, 38]) {
    ctx.beginPath();
    ctx.moveTo(-266 * u, sy * u);
    ctx.lineTo(-295 * u, sy * u);
    ctx.stroke();
  }

  // Crisp top-lit aft lip highlight along overhang edge
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.7, 1.2 * u);
  ctx.beginPath();
  ctx.moveTo(-291 * u, -71 * u);
  ctx.lineTo(-296 * u, -61 * u);
  ctx.lineTo(-296 * u, 61 * u);
  ctx.lineTo(-291 * u, 71 * u);
  ctx.stroke();

  // Lateral stern heat-sink radiator vents
  for (const side of [-1, 1]) {
    ctx.fillStyle = pal.abyss;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.6, 1.0 * u);
    ctx.beginPath();
    ctx.moveTo(-244 * u, side * 66 * u);
    ctx.lineTo(-290 * u, side * 78 * u);
    ctx.lineTo(-290 * u, side * 95 * u);
    ctx.lineTo(-244 * u, side * 86 * u);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = rgba(pal.primary, 0.34);
    ctx.lineWidth = Math.max(0.5, 0.9 * u);
    for (let k = 0; k < 5; k++) {
      const lx = (-251 - k * 8.2) * u;
      ctx.beginPath();
      ctx.moveTo(lx, side * 70 * u);
      ctx.lineTo(lx - 2.5 * u, side * 91 * u);
      ctx.stroke();
    }
  }
}

function drawOuterDeckArmorPlates(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  ctx.save();
  traceOuterHull(ctx, u);
  ctx.clip();

  // Large architectural armor plate tonal zoning (subtle, not noisy barcode)
  ctx.fillStyle = pal.plateDark;
  ctx.fillRect(-310 * u, -165 * u, 95 * u, 330 * u);
  ctx.fillRect(215 * u, -165 * u, 110 * u, 330 * u);

  ctx.fillStyle = pal.plateLight;
  ctx.fillRect(-105 * u, -165 * u, 210 * u, 330 * u);

  // Structural armor belt seams
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.15 * u);
  for (const sx of [-238, -165, -90, -15, 60, 135, 210]) {
    ctx.beginPath();
    ctx.moveTo(sx * u, -164 * u);
    ctx.lineTo(sx * u, 164 * u);
    ctx.stroke();
  }

  // Diagonal forward glacis armor fold seams converging on bow prow
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.2 * u);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(210 * u, side * 98 * u);
    ctx.lineTo(318 * u, side * 34 * u);
    ctx.moveTo(240 * u, side * 134 * u);
    ctx.lineTo(298 * u, side * 78 * u);
    ctx.stroke();
  }

  // Subtle shoulder faction accent trim
  ctx.strokeStyle = pal.stripe;
  ctx.lineWidth = Math.max(0.9, 2.0 * u);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(222 * u, side * 102 * u);
    ctx.lineTo(250 * u, side * 102 * u);
    ctx.lineTo(268 * u, side * 80 * u);
    ctx.stroke();
  }

  // Directional top-edge bevel highlight along upper hull silhouette
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.9, 2.4 * u);
  ctx.beginPath();
  ctx.moveTo(-300 * u, -94 * u);
  ctx.lineTo(-278 * u, -108 * u);
  ctx.lineTo(-242 * u, -136 * u);
  ctx.lineTo(-192 * u, -153 * u);
  ctx.lineTo(-128 * u, -162 * u);
  ctx.lineTo(128 * u, -162 * u);
  ctx.lineTo(192 * u, -153 * u);
  ctx.lineTo(242 * u, -135 * u);
  ctx.lineTo(270 * u, -108 * u);
  ctx.lineTo(298 * u, -78 * u);
  ctx.lineTo(316 * u, -52 * u);
  ctx.lineTo(324 * u, -28 * u);
  ctx.stroke();

  ctx.restore();
}

function drawBroadsideGunwales(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  for (const side of [-1, 1]) {
    const stripCy = side * 120 * u;
    const stripH = 27.5 * u;
    const x0 = -240 * u;
    const x1 = 240 * u;

    // Deep recessed armored broadside trench
    const trenchGrad = ctx.createLinearGradient(0, stripCy - stripH / 2, 0, stripCy + stripH / 2);
    if (side < 0) {
      trenchGrad.addColorStop(0, pal.abyss);
      trenchGrad.addColorStop(0.45, pal.armorDeep);
      trenchGrad.addColorStop(1, pal.armorMid);
    } else {
      trenchGrad.addColorStop(0, pal.armorMid);
      trenchGrad.addColorStop(0.45, pal.armorDeep);
      trenchGrad.addColorStop(1, pal.abyss);
    }

    ctx.fillStyle = trenchGrad;
    ctx.beginPath();
    ctx.moveTo(x0 + 8 * u, stripCy - stripH / 2);
    ctx.lineTo(x1 - 8 * u, stripCy - stripH / 2);
    ctx.lineTo(x1, stripCy - stripH / 2 + 6 * u);
    ctx.lineTo(x1, stripCy + stripH / 2 - 6 * u);
    ctx.lineTo(x1 - 8 * u, stripCy + stripH / 2);
    ctx.lineTo(x0 + 8 * u, stripCy + stripH / 2);
    ctx.lineTo(x0, stripCy + stripH / 2 - 6 * u);
    ctx.lineTo(x0, stripCy - stripH / 2 + 6 * u);
    ctx.closePath();
    ctx.fill();

    // Beveled armored trench lip
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.9, 1.8 * u);
    ctx.stroke();

    // Inboard power bus capacitor rail
    const busY = side * (120 - 11.5) * u;
    ctx.strokeStyle = rgba(pal.accent, 0.78);
    ctx.lineWidth = Math.max(0.7, 1.6 * u);
    ctx.beginPath();
    ctx.moveTo(-228 * u, busY);
    ctx.lineTo(228 * u, busY);
    ctx.stroke();

    // 16 individual armored recoil pads aligned to exact railgun coordinates
    for (let i = 0; i < 16; i++) {
      const gx = (-225 + (i / 15) * 450) * u;
      if (i > 0) {
        const divX = gx - 15 * u;
        ctx.strokeStyle = rgba(pal.primary, 0.16);
        ctx.lineWidth = Math.max(0.5, 0.9 * u);
        ctx.beginPath();
        ctx.moveTo(divX, stripCy - 10 * u);
        ctx.lineTo(divX, stripCy + 10 * u);
        ctx.stroke();

        // Tiny recessed power indicator pip between pairs of railguns
        if (i % 2 === 1) {
          ctx.fillStyle = rgba(pal.primary, 0.55);
          ctx.fillRect(divX - 1.2 * u, busY - 1.2 * u, 2.4 * u, 2.4 * u);
        }
      }
      ctx.fillStyle = pal.armorLo;
      ctx.strokeStyle = pal.bevelHi;
      ctx.lineWidth = Math.max(0.5, 0.85 * u);
      ctx.beginPath();
      ctx.arc(gx, stripCy, 8.6 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
}

function drawPdHardpointCollars(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  for (let i = 0; i < 32; i++) {
    const angle = (i / 32) * Math.PI * 2;
    const px = Math.cos(angle) * 290 * u;
    const py = Math.sin(angle) * 145 * u;

    ctx.fillStyle = pal.abyss;
    ctx.strokeStyle = pal.bevelHi;
    ctx.lineWidth = Math.max(0.4, 0.8 * u);
    ctx.beginPath();
    ctx.arc(px, py, 5.4 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function drawMidCarapaceDetails(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  ctx.save();
  traceMidCarapace(ctx, u);
  ctx.clip();

  // Architectural large armor plate panels (no noisy barcode!)
  ctx.fillStyle = pal.plateDark;
  ctx.fillRect(-266 * u, -96 * u, 92 * u, 192 * u);
  ctx.fillRect(174 * u, -96 * u, 102 * u, 192 * u);

  // Subtle recessed armor expansion seams
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.15 * u);
  for (const sx of [-174, -84, 6, 96, 174]) {
    ctx.beginPath();
    ctx.moveTo(sx * u, -96 * u);
    ctx.lineTo(sx * u, 96 * u);
    ctx.stroke();
  }

  // Twin longitudinal power conduit trenches flanking upper deck
  for (const side of [-1, 1]) {
    ctx.fillStyle = pal.abyss;
    ctx.fillRect(-194 * u, (side * 76 - 5.5) * u, 388 * u, 11 * u);
    ctx.strokeStyle = rgba(pal.accent, 0.48);
    ctx.lineWidth = Math.max(0.6, 1.15 * u);
    ctx.beginPath();
    ctx.moveTo(-188 * u, side * 76 * u);
    ctx.lineTo(188 * u, side * 76 * u);
    ctx.stroke();

    // Recessed forward ammo elevator / service hatches
    for (const hx of [-128, 116]) {
      ctx.fillStyle = pal.armorLo;
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = Math.max(0.6, 1.0 * u);
      ctx.fillRect(hx * u, (side * 76 - 7.5) * u, 32 * u, 15 * u);
      ctx.strokeRect(hx * u, (side * 76 - 7.5) * u, 32 * u, 15 * u);
      ctx.strokeStyle = pal.bevelHi;
      ctx.lineWidth = Math.max(0.4, 0.7 * u);
      ctx.beginPath();
      ctx.moveTo((hx + 2) * u, (side * 76 - 5.5) * u);
      ctx.lineTo((hx + 30) * u, (side * 76 - 5.5) * u);
      ctx.stroke();
    }

    // Subtle deck rivets at seam corners
    ctx.fillStyle = pal.rivet;
    for (const rx of [-166, -76, 14, 104, 166]) {
      ctx.fillRect(rx * u, (side * 65) * u, 1.6 * u, 1.6 * u);
      ctx.fillRect(rx * u, (side * 87) * u, 1.6 * u, 1.6 * u);
    }
  }

  // Crisp upper directional bevel edge inside carapace
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.8, 1.8 * u);
  ctx.beginPath();
  ctx.moveTo(-258 * u, -52 * u);
  ctx.lineTo(-224 * u, -78 * u);
  ctx.lineTo(-172 * u, -94 * u);
  ctx.lineTo(166 * u, -94 * u);
  ctx.lineTo(216 * u, -80 * u);
  ctx.lineTo(254 * u, -52 * u);
  ctx.stroke();

  ctx.restore();
}

function drawUpperDeckDetails(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  ctx.save();
  traceUpperDeck(ctx, u);
  ctx.clip();

  // Subtle recessed armor plate seams
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.5, 1.0 * u);
  for (const rx of [-144, -84, -24, 36, 96, 148]) {
    ctx.beginPath();
    ctx.moveTo(rx * u, -60 * u);
    ctx.lineTo(rx * u, 60 * u);
    ctx.stroke();
  }

  // Intentional twin forward deck identification wing stripes flanking spine
  ctx.fillStyle = pal.stripe;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(146 * u, side * 30 * u);
    ctx.lineTo(164 * u, side * 30 * u);
    ctx.lineTo(156 * u, side * 42 * u);
    ctx.lineTo(138 * u, side * 42 * u);
    ctx.closePath();
    ctx.fill();
  }

  // Twin aft reactor cooling bays with recessed louver grates & inner thermal glow
  for (const side of [-1, 1]) {
    const by = side * 34 * u;
    ctx.fillStyle = pal.abyss;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.6, 1.1 * u);
    ctx.fillRect(-176 * u, by - 11.5 * u, 94 * u, 23 * u);
    ctx.strokeRect(-176 * u, by - 11.5 * u, 94 * u, 23 * u);

    ctx.fillStyle = rgba(pal.primary, 0.18);
    ctx.fillRect(-174 * u, by - 8.5 * u, 90 * u, 17 * u);

    ctx.strokeStyle = rgba(pal.primary, 0.48);
    ctx.lineWidth = Math.max(0.5, 0.95 * u);
    for (let x = -168; x <= -90; x += 8.5) {
      ctx.beginPath();
      ctx.moveTo(x * u, by - 8.5 * u);
      ctx.lineTo(x * u, by + 8.5 * u);
      ctx.stroke();
    }

    // Tiny mid-deck blast access hatch
    ctx.fillStyle = pal.armorLo;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.5, 0.9 * u);
    ctx.fillRect(-52 * u, by - 7 * u, 22 * u, 14 * u);
    ctx.strokeRect(-52 * u, by - 7 * u, 22 * u, 14 * u);
  }

  // Subtle top bevel gleam along upper deck
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.7, 1.6 * u);
  ctx.beginPath();
  ctx.moveTo(-194 * u, -44 * u);
  ctx.lineTo(-144 * u, -58 * u);
  ctx.lineTo(136 * u, -58 * u);
  ctx.lineTo(186 * u, -44 * u);
  ctx.stroke();

  ctx.restore();
}

function drawBridgeAndSpine(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  // Drop shadow under central dorsal spine
  ctx.save();
  ctx.fillStyle = "rgba(2, 5, 12, 0.52)";
  ctx.beginPath();
  ctx.moveTo(-206 * u, -17 * u);
  ctx.lineTo(188 * u, -21 * u);
  ctx.lineTo(222 * u, 3 * u);
  ctx.lineTo(188 * u, 27 * u);
  ctx.lineTo(-206 * u, 23 * u);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Armored dorsal spine keel
  const spineGrad = ctx.createLinearGradient(0, -24 * u, 0, 24 * u);
  spineGrad.addColorStop(0, pal.armorHi);
  spineGrad.addColorStop(0.45, pal.armorMid);
  spineGrad.addColorStop(1, pal.armorLo);
  ctx.fillStyle = spineGrad;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.8, 1.4 * u);
  ctx.beginPath();
  ctx.moveTo(-206 * u, -18 * u);
  ctx.lineTo(186 * u, -22 * u);
  ctx.lineTo(218 * u, 0);
  ctx.lineTo(186 * u, 22 * u);
  ctx.lineTo(-206 * u, 18 * u);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Transverse spine armor seams
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.5, 0.9 * u);
  for (const sx of [-168, -124, -80, -36, 144, 174]) {
    ctx.beginPath();
    ctx.moveTo(sx * u, -19 * u);
    ctx.lineTo(sx * u, 19 * u);
    ctx.stroke();
  }

  // Spine centerline power conduit running from reactor deck to bow emitter
  ctx.strokeStyle = rgba(pal.primary, 0.62);
  ctx.lineWidth = Math.max(0.6, 1.2 * u);
  ctx.beginPath();
  ctx.moveTo(-194 * u, 0);
  ctx.lineTo(234 * u, 0);
  ctx.stroke();

  // Crisp forward spine tactical chevron marking
  ctx.strokeStyle = pal.stripe;
  ctx.lineWidth = Math.max(1.0, 2.4 * u);
  ctx.beginPath();
  ctx.moveTo(186 * u, -12 * u);
  ctx.lineTo(202 * u, 0);
  ctx.lineTo(186 * u, 12 * u);
  ctx.stroke();

  // Bridge citadel shadow base
  ctx.fillStyle = "rgba(2, 5, 12, 0.6)";
  ctx.beginPath();
  ctx.moveTo(20 * u, -26 * u);
  ctx.lineTo(94 * u, -30 * u);
  ctx.lineTo(126 * u, -18 * u);
  ctx.lineTo(126 * u, 24 * u);
  ctx.lineTo(94 * u, 36 * u);
  ctx.lineTo(20 * u, 32 * u);
  ctx.lineTo(6 * u, 18 * u);
  ctx.lineTo(6 * u, -12 * u);
  ctx.closePath();
  ctx.fill();

  // Tier 1: Bridge armored base plinth
  const bGrad = ctx.createLinearGradient(0, -32 * u, 0, 32 * u);
  bGrad.addColorStop(0, pal.armorHi);
  bGrad.addColorStop(0.5, pal.armorMid);
  bGrad.addColorStop(1, pal.abyss);
  ctx.fillStyle = bGrad;
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.7, 1.2 * u);
  ctx.beginPath();
  ctx.moveTo(18 * u, -28 * u);
  ctx.lineTo(92 * u, -30 * u);
  ctx.lineTo(122 * u, -16 * u);
  ctx.lineTo(122 * u, 16 * u);
  ctx.lineTo(92 * u, 30 * u);
  ctx.lineTo(18 * u, 28 * u);
  ctx.lineTo(4 * u, 14 * u);
  ctx.lineTo(4 * u, -14 * u);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Tier 2: Armored command conning block
  const cGrad = ctx.createLinearGradient(0, -18 * u, 0, 18 * u);
  cGrad.addColorStop(0, pal.armorHi);
  cGrad.addColorStop(0.55, pal.armorMid);
  cGrad.addColorStop(1, pal.armorLo);
  ctx.fillStyle = cGrad;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.0 * u);
  ctx.beginPath();
  ctx.moveTo(46 * u, -17 * u);
  ctx.lineTo(94 * u, -15 * u);
  ctx.lineTo(106 * u, -7 * u);
  ctx.lineTo(106 * u, 7 * u);
  ctx.lineTo(94 * u, 15 * u);
  ctx.lineTo(46 * u, 17 * u);
  ctx.lineTo(36 * u, 9 * u);
  ctx.lineTo(36 * u, -9 * u);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Crisp top chamfer highlight on conning tower
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.5, 1.0 * u);
  ctx.beginPath();
  ctx.moveTo(36 * u, -9 * u);
  ctx.lineTo(46 * u, -17 * u);
  ctx.lineTo(94 * u, -15 * u);
  ctx.lineTo(106 * u, -7 * u);
  ctx.stroke();

  // Recessed armored viewport visor band
  ctx.fillStyle = pal.abyss;
  ctx.fillRect(88 * u, -10.5 * u, 10 * u, 21 * u);

  // Tiny crisp lit bridge viewport slits
  ctx.fillStyle = pal.glowBright;
  for (const vy of [-7.5, -2.5, 2.5, 7.5]) {
    ctx.fillRect(91 * u, (vy - 1.0) * u, 5.5 * u, 2.0 * u);
  }

  // Dorsal comms mast & twin sensor stubs
  ctx.fillStyle = pal.armorHi;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.5, 0.8 * u);
  ctx.beginPath();
  ctx.arc(62 * u, 0, 4.6 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = pal.glowBright;
  ctx.beginPath();
  ctx.arc(62 * u, 0, 1.5 * u, 0, Math.PI * 2);
  ctx.fill();

  for (const sy of [-12, 12]) {
    ctx.fillStyle = pal.armorHi;
    ctx.fillRect(48 * u, (sy - 1.2) * u, 12 * u, 2.4 * u);
  }

  // Subtle aft bridge plinth cooling vents
  ctx.fillStyle = pal.abyss;
  for (const vy of [-13, 13]) {
    ctx.fillRect(19 * u, (vy - 3.5) * u, 11 * u, 7 * u);
  }
  ctx.strokeStyle = rgba(pal.primary, 0.35);
  ctx.lineWidth = Math.max(0.4, 0.75 * u);
  for (const vy of [-13, 13]) {
    for (const vx of [22, 25, 28]) {
      ctx.beginPath();
      ctx.moveTo(vx * u, (vy - 2.5) * u);
      ctx.lineTo(vx * u, (vy + 2.5) * u);
      ctx.stroke();
    }
  }
}

function drawBowShieldEmitter(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const cx = 248 * u;

  // Armored prow bumper detail & recessed forward rangefinder slits ahead of emitter
  ctx.fillStyle = pal.abyss;
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.6, 1.0 * u);
  ctx.fillRect(306 * u, -24 * u, 10 * u, 48 * u);
  ctx.strokeRect(306 * u, -24 * u, 10 * u, 48 * u);

  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.6, 1.1 * u);
  ctx.beginPath();
  ctx.moveTo(322 * u, -26 * u);
  ctx.lineTo(322 * u, 26 * u);
  ctx.stroke();

  ctx.fillStyle = rgba(pal.primary, 0.65);
  for (const py of [-14, 14]) {
    ctx.fillRect(309 * u, (py - 4) * u, 3.2 * u, 8 * u);
  }

  // Flanking armored emitter cheek/mandible guards
  for (const side of [-1, 1]) {
    ctx.fillStyle = pal.armorMid;
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = Math.max(0.7, 1.2 * u);
    ctx.beginPath();
    ctx.moveTo(214 * u, side * 25 * u);
    ctx.lineTo(278 * u, side * 34 * u);
    ctx.lineTo(300 * u, side * 18 * u);
    ctx.lineTo(268 * u, side * 16 * u);
    ctx.lineTo(222 * u, side * 12 * u);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Subtle cheek bevel highlight
    ctx.strokeStyle = pal.bevelHi;
    ctx.lineWidth = Math.max(0.5, 0.9 * u);
    ctx.beginPath();
    ctx.moveTo(214 * u, side * 25 * u);
    ctx.lineTo(278 * u, side * 34 * u);
    ctx.stroke();
  }

  // Machined emitter socket cavity
  ctx.fillStyle = pal.abyss;
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.8, 1.4 * u);
  ctx.beginPath();
  ctx.arc(cx, 0, 24 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Soft additive volumetric shield emitter glow
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const halo = ctx.createRadialGradient(cx, 0, 2 * u, cx, 0, 34 * u);
  halo.addColorStop(0, rgba(mixRgb(pal.primary, [255, 255, 255], 0.9), 0.92));
  halo.addColorStop(0.28, rgba(pal.primary, 0.58));
  halo.addColorStop(0.62, rgba(pal.accent, 0.18));
  halo.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, 0, 34 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 6 machined field-coil clamping segments
  ctx.strokeStyle = pal.armorHi;
  ctx.lineWidth = Math.max(1.2, 3.0 * u);
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * Math.PI * 2 + 0.16;
    const a1 = ((i + 1) / 6) * Math.PI * 2 - 0.16;
    ctx.beginPath();
    ctx.arc(cx, 0, 18.5 * u, a0, a1);
    ctx.stroke();
  }

  // Bright core emitter aperture
  ctx.fillStyle = pal.glowBright;
  ctx.strokeStyle = rgba(pal.primary, 0.92);
  ctx.lineWidth = Math.max(0.6, 1.1 * u);
  ctx.beginPath();
  ctx.arc(cx, 0, 7.2 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawRunningLights(ctx: CanvasRenderingContext2D, u: number, pal: Palette): void {
  const lights: Array<[number, number, string, number]> = [
    [298, -72, "rgba(248, 113, 113, 0.94)", 2.1],
    [298, 72, "rgba(52, 211, 153, 0.94)", 2.1],
    [-296, -86, "rgba(248, 113, 113, 0.8)", 1.7],
    [-296, 86, "rgba(52, 211, 153, 0.8)", 1.7],
    [192, -148, rgba(pal.primary, 0.85), 1.6],
    [192, 148, rgba(pal.primary, 0.85), 1.6],
    [-192, -148, rgba(pal.primary, 0.78), 1.5],
    [-192, 148, rgba(pal.primary, 0.78), 1.5],
  ];
  for (const [lx, ly, col, r] of lights) {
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

  // 1. Soft additive ion exhaust plumes behind the stern transom
  drawExhaustPlumes(ctx, u, pal);

  // 2. Faceted outer armored hull with 3D top-to-bottom lighting gradient
  const hullGrad = ctx.createLinearGradient(0, -164 * u, 0, 164 * u);
  hullGrad.addColorStop(0, pal.armorHi);
  hullGrad.addColorStop(0.22, pal.armorMid);
  hullGrad.addColorStop(0.55, pal.armorLo);
  hullGrad.addColorStop(1, pal.abyss);

  traceOuterHull(ctx, u);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = pal.bevelLo;
  ctx.lineWidth = Math.max(1.2, 2.6 * u);
  ctx.stroke();

  // Outer deck plating & seams
  drawOuterDeckArmorPlates(ctx, u, pal);

  // 3. Recessed stern engine bay tucked beneath armored PD bastion overhang hood
  drawSternEngineBay(ctx, u, pal);

  // 4. Broadside recessed gunwale strips & individual PD mounting collars
  drawBroadsideGunwales(ctx, u, pal);
  drawPdHardpointCollars(ctx, u, pal);

  // 5. Stepped mid carapace with drop shadow & architectural panels
  drawDropShadow(ctx, traceMidCarapace, u, 4.5, 10, 0.56);
  const midGrad = ctx.createLinearGradient(0, -96 * u, 0, 96 * u);
  midGrad.addColorStop(0, pal.armorHi);
  midGrad.addColorStop(0.32, pal.armorMid);
  midGrad.addColorStop(0.78, pal.armorLo);
  midGrad.addColorStop(1, pal.abyss);
  traceMidCarapace(ctx, u);
  ctx.fillStyle = midGrad;
  ctx.fill();
  drawMidCarapaceDetails(ctx, u, pal);
  traceMidCarapace(ctx, u);
  ctx.strokeStyle = rgba(pal.primary, 0.48);
  ctx.lineWidth = Math.max(0.8, 1.5 * u);
  ctx.stroke();

  // 6. Raised upper armored citadel deck with drop shadow & cooling louvers
  drawDropShadow(ctx, traceUpperDeck, u, 3.5, 8, 0.52);
  const upGrad = ctx.createLinearGradient(0, -60 * u, 0, 60 * u);
  upGrad.addColorStop(0, pal.armorHi);
  upGrad.addColorStop(0.45, pal.armorMid);
  upGrad.addColorStop(1, pal.armorLo);
  traceUpperDeck(ctx, u);
  ctx.fillStyle = upGrad;
  ctx.fill();
  drawUpperDeckDetails(ctx, u, pal);
  traceUpperDeck(ctx, u);
  ctx.strokeStyle = pal.bevelHi;
  ctx.lineWidth = Math.max(0.7, 1.3 * u);
  ctx.stroke();

  // 7. Armored dorsal spine & tiered bridge citadel
  drawBridgeAndSpine(ctx, u, pal);

  // 8. Bow shield emitter housing with flanking cheek armor
  drawBowShieldEmitter(ctx, u, pal);

  // 9. Subtle navigation/running lights
  drawRunningLights(ctx, u, pal);

  ctx.restore();
}
