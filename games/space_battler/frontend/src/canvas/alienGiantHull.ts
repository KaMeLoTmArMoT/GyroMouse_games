// Dedicated high-detail procedural Canvas 2D hull for the Alien Monolith Nose Sniper Giant.
// Coordinate convention: +X bow-right, -X stern-left, center (0, 0).
// Tuned for size = 400 (ellipse rx ≈ 0.88 * s, ry ≈ 0.31..0.33 * s) and exact reworkProfiles hardpoints:
//   - 8 spinal beam_laser mounts at x = 0.775 * s (310), y = -0.14..+0.14 * s (-56..+56)
//   - 16 secondary plasma mounts at y = ±0.2625 * s (±105), x = -0.40..+0.40 * s (-160..+160)
//   - 24 PD laser mounts along ellipse (0.70 * s, 0.325 * s) = (280, 130)

const OBSIDIAN_ABYSS = "#04060b";
const OBSIDIAN_DEEP = "#090d17";
const OBSIDIAN_MID = "#111827";
const OBSIDIAN_PLATE = "#1b2438";
const OBSIDIAN_HIGH = "#29354f";
const GUNMETAL_RIM = "#3e4f70";
const CYAN_DEEP = "#0e7490";
const CYAN_GLOW = "#22d3ee";
const CYAN_BRIGHT = "#cffafe";

export function drawAlienMonolithGiant(
  ctx: CanvasRenderingContext2D,
  size: number,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  const s = size;

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  drawExhaustPlumes(ctx, s, primaryColor, accentColor);
  drawAftPylons(ctx, s, primaryColor, darkColor, accentColor);
  drawMainCarapace(ctx, s, primaryColor, darkColor, accentColor);
  drawBroadsideTerraces(ctx, s, primaryColor, darkColor, accentColor);
  drawMidArmorAndVents(ctx, s, primaryColor, darkColor, accentColor);
  drawPdHardpointPads(ctx, s, darkColor, accentColor);
  drawReactorCore(ctx, s, primaryColor, darkColor, accentColor);
  drawSpinalAccelerator(ctx, s, primaryColor, accentColor);
  drawBowMandibles(ctx, s, primaryColor, darkColor, accentColor);
  drawCenterSpineDivider(ctx, s, primaryColor, darkColor);
  drawMicroDetails(ctx, s, primaryColor, accentColor);

  ctx.restore();
}

function drawExhaustPlumes(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  accentColor: string,
): void {
  const drawPlume = (x0: number, y0: number, len: number, halfW: number, isMain: boolean) => {
    const outer = ctx.createLinearGradient(x0, y0, x0 - len, y0);
    outer.addColorStop(0, isMain ? "rgba(34, 211, 238, 0.58)" : "rgba(248, 113, 113, 0.4)");
    outer.addColorStop(0.32, isMain ? "rgba(220, 38, 38, 0.28)" : "rgba(14, 116, 144, 0.22)");
    outer.addColorStop(1, "rgba(220, 38, 38, 0)");

    ctx.fillStyle = outer;
    ctx.beginPath();
    ctx.moveTo(x0, y0 - halfW * 1.48);
    ctx.quadraticCurveTo(x0 - len * 0.48, y0 - halfW * 0.62, x0 - len, y0);
    ctx.quadraticCurveTo(x0 - len * 0.48, y0 + halfW * 0.62, x0, y0 + halfW * 1.48);
    ctx.closePath();
    ctx.fill();

    const core = ctx.createLinearGradient(x0, y0, x0 - len * 0.72, y0);
    core.addColorStop(0, "#ffffff");
    core.addColorStop(0.18, CYAN_BRIGHT);
    core.addColorStop(0.46, isMain ? CYAN_GLOW : primaryColor);
    core.addColorStop(0.78, accentColor);
    core.addColorStop(1, "rgba(220, 38, 38, 0)");

    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.moveTo(x0, y0 - halfW * 0.66);
    ctx.quadraticCurveTo(x0 - len * 0.3, y0 - halfW * 0.24, x0 - len * 0.72, y0);
    ctx.quadraticCurveTo(x0 - len * 0.3, y0 + halfW * 0.24, x0, y0 + halfW * 0.66);
    ctx.closePath();
    ctx.fill();
  };

  drawPlume(-s * 0.73, 0, s * 0.34, s * 0.088, true);
  drawPlume(-s * 0.73, -s * 0.17, s * 0.22, s * 0.032, false);
  drawPlume(-s * 0.73, s * 0.17, s * 0.22, s * 0.032, false);
}

function drawAftPylons(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  for (const side of [-1, 1]) {
    const baseGrad = ctx.createLinearGradient(
      -s * 0.2,
      side * s * 0.22,
      -s * 0.88,
      side * s * 0.44,
    );
    baseGrad.addColorStop(0, OBSIDIAN_HIGH);
    baseGrad.addColorStop(0.42, OBSIDIAN_MID);
    baseGrad.addColorStop(1, OBSIDIAN_ABYSS);

    ctx.fillStyle = baseGrad;
    ctx.strokeStyle = GUNMETAL_RIM;
    ctx.lineWidth = Math.max(1.2, s * 0.0045);
    ctx.beginPath();
    ctx.moveTo(-s * 0.18, side * s * 0.28);
    ctx.lineTo(-s * 0.56, side * s * 0.435);
    ctx.lineTo(-s * 0.88, side * s * 0.385);
    ctx.lineTo(-s * 0.81, side * s * 0.31);
    ctx.lineTo(-s * 0.86, side * s * 0.245);
    ctx.lineTo(-s * 0.68, side * s * 0.16);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Recessed stepped armor blade within pylon with drop shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
    ctx.beginPath();
    ctx.moveTo(-s * 0.31, side * s * 0.292);
    ctx.lineTo(-s * 0.57, side * s * 0.404);
    ctx.lineTo(-s * 0.82, side * s * 0.372);
    ctx.lineTo(-s * 0.72, side * s * 0.272);
    ctx.closePath();
    ctx.fill();

    const bladeGrad = ctx.createLinearGradient(-s * 0.3, side * s * 0.27, -s * 0.8, side * s * 0.4);
    bladeGrad.addColorStop(0, darkColor);
    bladeGrad.addColorStop(0.55, "#2b0c12");
    bladeGrad.addColorStop(1, OBSIDIAN_DEEP);
    ctx.fillStyle = bladeGrad;
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = Math.max(0.8, s * 0.0028);
    ctx.beginPath();
    ctx.moveTo(-s * 0.32, side * s * 0.285);
    ctx.lineTo(-s * 0.58, side * s * 0.395);
    ctx.lineTo(-s * 0.82, side * s * 0.365);
    ctx.lineTo(-s * 0.72, side * s * 0.265);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Armored louver vents across pylon root
    ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    ctx.lineWidth = Math.max(0.65, s * 0.002);
    for (const xFrac of [-0.46, -0.53, -0.6]) {
      ctx.beginPath();
      ctx.moveTo(s * xFrac, side * s * 0.34);
      ctx.lineTo(s * (xFrac - 0.03), side * s * 0.39);
      ctx.stroke();
    }

    // Twin sleek energy vents along the pylon sweep
    for (const [x1, y1, x2, y2, col] of [
      [-0.4, 0.315, -0.78, 0.37, CYAN_GLOW],
      [-0.48, 0.29, -0.73, 0.328, primaryColor],
    ] as const) {
      ctx.strokeStyle = col === CYAN_GLOW ? "rgba(34, 211, 238, 0.24)" : "rgba(248, 113, 113, 0.2)";
      ctx.lineWidth = Math.max(3, s * 0.011);
      ctx.beginPath();
      ctx.moveTo(s * x1, side * s * y1);
      ctx.lineTo(s * x2, side * s * y2);
      ctx.stroke();

      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(0.85, s * 0.003);
      ctx.beginPath();
      ctx.moveTo(s * x1, side * s * y1);
      ctx.lineTo(s * x2, side * s * y2);
      ctx.stroke();
    }

    // Top-left bevel catchlight on port pylon leading edge
    ctx.strokeStyle = side < 0 ? "rgba(226, 232, 240, 0.38)" : "rgba(148, 163, 184, 0.14)";
    ctx.lineWidth = Math.max(0.9, s * 0.003);
    ctx.beginPath();
    ctx.moveTo(-s * 0.2, side * s * 0.285);
    ctx.lineTo(-s * 0.56, side * s * 0.432);
    ctx.lineTo(-s * 0.875, side * s * 0.385);
    ctx.stroke();
  }
}

function drawMainCarapace(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  const traceHull = () => {
    ctx.beginPath();
    ctx.moveTo(s * 0.885, -s * 0.095);
    ctx.lineTo(s * 0.78, -s * 0.185);
    ctx.lineTo(s * 0.57, -s * 0.295);
    ctx.lineTo(s * 0.32, -s * 0.335);
    ctx.lineTo(-s * 0.24, -s * 0.345);
    ctx.lineTo(-s * 0.54, -s * 0.305);
    ctx.lineTo(-s * 0.76, -s * 0.215);
    ctx.lineTo(-s * 0.825, -s * 0.12);
    ctx.lineTo(-s * 0.725, -s * 0.088);
    ctx.lineTo(-s * 0.725, s * 0.088);
    ctx.lineTo(-s * 0.825, s * 0.12);
    ctx.lineTo(-s * 0.76, s * 0.215);
    ctx.lineTo(-s * 0.54, s * 0.305);
    ctx.lineTo(-s * 0.24, s * 0.345);
    ctx.lineTo(s * 0.32, s * 0.335);
    ctx.lineTo(s * 0.57, s * 0.295);
    ctx.lineTo(s * 0.78, s * 0.185);
    ctx.lineTo(s * 0.885, s * 0.095);
    ctx.lineTo(s * 0.815, 0);
    ctx.closePath();
  };

  // Directional metallic hull shading (port-lit / starboard-shadowed)
  const hullGrad = ctx.createLinearGradient(0, -s * 0.35, 0, s * 0.35);
  hullGrad.addColorStop(0, OBSIDIAN_HIGH);
  hullGrad.addColorStop(0.2, OBSIDIAN_PLATE);
  hullGrad.addColorStop(0.5, OBSIDIAN_MID);
  hullGrad.addColorStop(0.78, "#0f0912");
  hullGrad.addColorStop(1, OBSIDIAN_ABYSS);

  traceHull();
  ctx.fillStyle = hullGrad;
  ctx.fill();

  ctx.save();
  traceHull();
  ctx.clip();

  // Soft thermal crimson wash radiating from reactor & stern engine bay
  const aftHeat = ctx.createRadialGradient(-s * 0.34, 0, s * 0.03, -s * 0.34, 0, s * 0.58);
  aftHeat.addColorStop(0, darkColor);
  aftHeat.addColorStop(0.52, "rgba(69, 10, 10, 0.34)");
  aftHeat.addColorStop(1, "rgba(4, 6, 11, 0)");
  ctx.fillStyle = aftHeat;
  ctx.fillRect(-s, -s * 0.4, s * 2, s * 0.8);

  // Subtle beveled shadow band along starboard lower hull
  const shade = ctx.createLinearGradient(0, s * 0.14, 0, s * 0.36);
  shade.addColorStop(0, "rgba(0, 0, 0, 0)");
  shade.addColorStop(1, "rgba(0, 0, 0, 0.7)");
  ctx.fillStyle = shade;
  ctx.fillRect(-s, s * 0.14, s * 2, s * 0.24);

  // Crisp metallic sheen highlight along port upper bevel
  const light = ctx.createLinearGradient(0, -s * 0.35, 0, -s * 0.18);
  light.addColorStop(0, "rgba(226, 232, 240, 0.18)");
  light.addColorStop(1, "rgba(226, 232, 240, 0)");
  ctx.fillStyle = light;
  ctx.fillRect(-s, -s * 0.36, s * 2, s * 0.2);

  // Structural transverse bulkhead seams across carapace
  ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
  ctx.lineWidth = Math.max(0.8, s * 0.0025);
  for (const xFrac of [-0.52, -0.14, 0.18, 0.42]) {
    ctx.beginPath();
    ctx.moveTo(s * xFrac, -s * 0.36);
    ctx.lineTo(s * xFrac, s * 0.36);
    ctx.stroke();
  }

  // Forward soft cyan sheen radiating back from the spinal emitter bay
  const bowBounce = ctx.createRadialGradient(s * 0.76, 0, s * 0.02, s * 0.72, 0, s * 0.32);
  bowBounce.addColorStop(0, "rgba(34, 211, 238, 0.22)");
  bowBounce.addColorStop(1, "rgba(34, 211, 238, 0)");
  ctx.fillStyle = bowBounce;
  ctx.fillRect(s * 0.35, -s * 0.36, s * 0.6, s * 0.72);

  ctx.restore();

  // Outer gunmetal armored silhouette outline
  traceHull();
  ctx.strokeStyle = GUNMETAL_RIM;
  ctx.lineWidth = Math.max(1.5, s * 0.0055);
  ctx.stroke();

  // Selective glowing cyan prow edges
  for (const side of [-1, 1]) {
    ctx.strokeStyle = side < 0 ? CYAN_GLOW : CYAN_DEEP;
    ctx.globalAlpha = side < 0 ? 0.85 : 0.68;
    ctx.lineWidth = Math.max(1.1, s * 0.0038);
    ctx.beginPath();
    ctx.moveTo(s * 0.32, side * s * 0.335);
    ctx.lineTo(s * 0.57, side * s * 0.295);
    ctx.lineTo(s * 0.78, side * s * 0.185);
    ctx.lineTo(s * 0.885, side * s * 0.095);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Inner subtle crimson trim line inset along mid-hull flanks
  ctx.strokeStyle = accentColor;
  ctx.globalAlpha = 0.42;
  ctx.lineWidth = Math.max(0.8, s * 0.0028);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(-s * 0.52, side * s * 0.292);
    ctx.lineTo(-s * 0.24, side * s * 0.328);
    ctx.lineTo(s * 0.31, side * s * 0.32);
    ctx.lineTo(s * 0.53, side * s * 0.28);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Reinforced stern gun deck / exhaust cowl cleanly seating rear PD mount at (-0.70*s, 0)
  ctx.fillStyle = OBSIDIAN_ABYSS;
  ctx.strokeStyle = GUNMETAL_RIM;
  ctx.lineWidth = Math.max(1, s * 0.004);
  ctx.beginPath();
  ctx.moveTo(-s * 0.728, -s * 0.105);
  ctx.lineTo(-s * 0.625, -s * 0.13);
  ctx.lineTo(-s * 0.625, s * 0.13);
  ctx.lineTo(-s * 0.728, s * 0.105);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Thin raised stern gun-deck bridge pad behind the exhaust lip
  ctx.fillStyle = OBSIDIAN_PLATE;
  ctx.strokeStyle = "rgba(148, 163, 184, 0.32)";
  ctx.lineWidth = Math.max(0.7, s * 0.0022);
  ctx.beginPath();
  ctx.moveTo(-s * 0.72, -s * 0.032);
  ctx.lineTo(-s * 0.645, -s * 0.044);
  ctx.lineTo(-s * 0.645, s * 0.044);
  ctx.lineTo(-s * 0.72, s * 0.032);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Glowing crimson/cyan thruster nozzle lip + angled drive vane fins
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(0.95, s * 0.0032);
  ctx.beginPath();
  ctx.moveTo(-s * 0.724, -s * 0.09);
  ctx.lineTo(-s * 0.724, s * 0.09);
  ctx.stroke();

  ctx.strokeStyle = OBSIDIAN_ABYSS;
  ctx.lineWidth = Math.max(1.2, s * 0.0045);
  for (const yFrac of [-0.06, -0.025, 0.025, 0.06]) {
    ctx.beginPath();
    ctx.moveTo(-s * 0.72, s * yFrac);
    ctx.lineTo(-s * 0.755, s * (yFrac * 1.15));
    ctx.stroke();
  }
}

function drawBroadsideTerraces(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  for (const side of [-1, 1]) {
    const yc = side * s * 0.2625;
    const h = s * 0.04;

    // Recessed terrace bed with subtle inner ambient occlusion
    ctx.fillStyle = OBSIDIAN_ABYSS;
    ctx.strokeStyle = "#3a161c";
    ctx.lineWidth = Math.max(0.9, s * 0.0032);
    ctx.beginPath();
    ctx.moveTo(-s * 0.455, yc - h * 0.72);
    ctx.lineTo(s * 0.455, yc - h * 0.72);
    ctx.lineTo(s * 0.435, yc + h * 0.72);
    ctx.lineTo(-s * 0.435, yc + h * 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Soft top-wall AO shadow inside the weapon trench
    const ao = ctx.createLinearGradient(0, yc - h * 0.72, 0, yc + h * 0.72);
    ao.addColorStop(0, side < 0 ? "rgba(0, 0, 0, 0.75)" : "rgba(0, 0, 0, 0.2)");
    ao.addColorStop(1, side < 0 ? "rgba(0, 0, 0, 0.15)" : "rgba(0, 0, 0, 0.75)");
    ctx.fillStyle = ao;
    ctx.fillRect(-s * 0.445, yc - h * 0.7, s * 0.89, h * 1.4);

    // Accent strip along outer lip
    ctx.strokeStyle = accentColor;
    ctx.globalAlpha = 0.68;
    ctx.lineWidth = Math.max(0.8, s * 0.0025);
    ctx.beginPath();
    ctx.moveTo(-s * 0.44, yc + side * h * 0.72);
    ctx.lineTo(s * 0.44, yc + side * h * 0.72);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Circular armored turret barbettes for all 8 plasma guns on each side
    for (let i = 0; i < 8; i++) {
      const tx = -s * 0.4 + (i / 7) * s * 0.8;
      ctx.fillStyle = darkColor;
      ctx.strokeStyle = "rgba(248, 113, 113, 0.38)";
      ctx.lineWidth = Math.max(0.6, s * 0.0022);
      ctx.beginPath();
      ctx.arc(tx, yc, s * 0.022, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (i < 7) {
        const mx = tx + (s * 0.8) / 14;
        ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
        ctx.beginPath();
        ctx.moveTo(mx, yc - h * 0.68);
        ctx.lineTo(mx, yc + h * 0.68);
        ctx.stroke();
      }
    }

    // Subtle inner power rail
    ctx.strokeStyle = primaryColor;
    ctx.globalAlpha = 0.32;
    ctx.lineWidth = Math.max(0.7, s * 0.002);
    ctx.beginPath();
    ctx.moveTo(-s * 0.45, yc - side * h * 0.88);
    ctx.lineTo(s * 0.45, yc - side * h * 0.88);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

function drawMidArmorAndVents(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  for (const side of [-1, 1]) {
    // Grounded 2.5D cast shadow beneath raised dorsal armor deck
    ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
    ctx.beginPath();
    ctx.moveTo(-s * 0.56, side * s * 0.13 + s * 0.008);
    ctx.lineTo(-s * 0.18, side * s * 0.205 + s * 0.008);
    ctx.lineTo(s * 0.36, side * s * 0.205 + s * 0.008);
    ctx.lineTo(s * 0.5, side * s * 0.12 + s * 0.008);
    ctx.lineTo(s * 0.32, side * s * 0.082 + s * 0.008);
    ctx.lineTo(-s * 0.44, side * s * 0.088 + s * 0.008);
    ctx.closePath();
    ctx.fill();

    // Raised angular dorsal armor deck flanking the reactor & accelerator
    const plateGrad = ctx.createLinearGradient(0, side * s * 0.075, 0, side * s * 0.215);
    plateGrad.addColorStop(0, side < 0 ? "#273552" : "#161d2e");
    plateGrad.addColorStop(1, OBSIDIAN_DEEP);

    ctx.fillStyle = plateGrad;
    ctx.strokeStyle = GUNMETAL_RIM;
    ctx.lineWidth = Math.max(0.9, s * 0.0032);
    ctx.beginPath();
    ctx.moveTo(-s * 0.56, side * s * 0.13);
    ctx.lineTo(-s * 0.18, side * s * 0.205);
    ctx.lineTo(s * 0.36, side * s * 0.205);
    ctx.lineTo(s * 0.5, side * s * 0.12);
    ctx.lineTo(s * 0.32, side * s * 0.082);
    ctx.lineTo(-s * 0.44, side * s * 0.088);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Top-left bevel highlight seam along port armor deck
    if (side < 0) {
      ctx.strokeStyle = "rgba(226, 232, 240, 0.22)";
      ctx.lineWidth = Math.max(0.75, s * 0.0022);
      ctx.beginPath();
      ctx.moveTo(-s * 0.55, -s * 0.132);
      ctx.lineTo(-s * 0.18, -s * 0.202);
      ctx.lineTo(s * 0.35, -s * 0.202);
      ctx.stroke();
    }

    // Swept diagonal crimson carapace plating marking noseThreshold = 0.55 zone
    const prowGrad = ctx.createLinearGradient(s * 0.14, side * s * 0.095, s * 0.54, side * s * 0.21);
    prowGrad.addColorStop(0, "#471019");
    prowGrad.addColorStop(0.45, darkColor);
    prowGrad.addColorStop(1, "#18060a");
    ctx.fillStyle = prowGrad;
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = Math.max(0.85, s * 0.003);
    ctx.beginPath();
    ctx.moveTo(s * 0.14, side * s * 0.095);
    ctx.lineTo(s * 0.42, side * s * 0.108);
    ctx.lineTo(s * 0.545, side * s * 0.204);
    ctx.lineTo(s * 0.26, side * s * 0.208);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Panel seam & metallic sheen across reinforced crimson nose armor
    ctx.strokeStyle = "rgba(255, 205, 211, 0.22)";
    ctx.lineWidth = Math.max(0.7, s * 0.002);
    ctx.beginPath();
    ctx.moveTo(s * 0.22, side * s * 0.1);
    ctx.lineTo(s * 0.34, side * s * 0.206);
    ctx.moveTo(s * 0.33, side * s * 0.105);
    ctx.lineTo(s * 0.45, side * s * 0.205);
    ctx.stroke();

    // Crisp cooling louver vents (deep dark trenches + internal glow)
    for (const xFrac of [-0.45, -0.32, -0.19, -0.06, 0.07]) {
      const x1 = s * xFrac;
      const y1 = side * s * 0.108;
      const x2 = s * (xFrac - 0.075);
      const y2 = side * s * 0.192;

      ctx.strokeStyle = OBSIDIAN_ABYSS;
      ctx.lineWidth = Math.max(3, s * 0.0115);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.strokeStyle = xFrac >= -0.06 ? CYAN_GLOW : primaryColor;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = Math.max(0.85, s * 0.0028);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Power conduit bus feeding forward from reactor housing into spinal bay
    ctx.strokeStyle = CYAN_GLOW;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = Math.max(0.8, s * 0.0026);
    ctx.beginPath();
    ctx.moveTo(-s * 0.19, side * s * 0.088);
    ctx.lineTo(s * 0.12, side * s * 0.088);
    ctx.lineTo(s * 0.18, side * s * 0.108);
    ctx.lineTo(s * 0.54, side * s * 0.108);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

function drawPdHardpointPads(
  ctx: CanvasRenderingContext2D,
  s: number,
  darkColor: string,
  accentColor: string,
): void {
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const px = Math.cos(angle) * s * 0.7;
    const py = Math.sin(angle) * s * 0.325;
    const r = s * 0.015;

    ctx.fillStyle = OBSIDIAN_ABYSS;
    ctx.strokeStyle = i === 0 || i === 12 ? CYAN_GLOW : accentColor;
    ctx.globalAlpha = 0.74;
    ctx.lineWidth = Math.max(0.65, s * 0.0022);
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

    ctx.fillStyle = darkColor;
    ctx.beginPath();
    ctx.arc(px, py, r * 0.55, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawReactorCore(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  const cx = -s * 0.34;
  const rx = s * 0.148;
  const ry = s * 0.088;

  const traceHousing = (scale: number, dy = 0) => {
    const x = rx * scale;
    const y = ry * scale;
    ctx.beginPath();
    ctx.moveTo(cx + x, dy);
    ctx.lineTo(cx + x * 0.58, -y + dy);
    ctx.lineTo(cx - x * 0.62, -y + dy);
    ctx.lineTo(cx - x, dy);
    ctx.lineTo(cx - x * 0.62, y + dy);
    ctx.lineTo(cx + x * 0.58, y + dy);
    ctx.closePath();
  };

  // Subtle ambient shadow under reactor collar
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  traceHousing(1.04, s * 0.009);
  ctx.fill();

  ctx.fillStyle = OBSIDIAN_ABYSS;
  ctx.strokeStyle = GUNMETAL_RIM;
  ctx.lineWidth = Math.max(1.2, s * 0.0045);
  traceHousing(1);
  ctx.fill();
  ctx.stroke();

  // Inner clipped plasma glow
  ctx.save();
  traceHousing(0.86);
  ctx.clip();

  const glow = ctx.createRadialGradient(cx, 0, s * 0.004, cx, 0, rx * 0.85);
  glow.addColorStop(0, "#ffffff");
  glow.addColorStop(0.18, CYAN_BRIGHT);
  glow.addColorStop(0.4, CYAN_GLOW);
  glow.addColorStop(0.7, accentColor);
  glow.addColorStop(1, "rgba(69, 10, 10, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(cx - rx, -ry, rx * 2, ry * 2);

  // Angled armored containment ribs
  ctx.fillStyle = OBSIDIAN_DEEP;
  ctx.strokeStyle = darkColor;
  ctx.lineWidth = Math.max(0.6, s * 0.002);
  for (const xOff of [-0.072, -0.024, 0.024, 0.072]) {
    ctx.beginPath();
    ctx.moveTo(cx + s * xOff - s * 0.007, -ry * 0.9);
    ctx.lineTo(cx + s * xOff + s * 0.007, -ry * 0.9);
    ctx.lineTo(cx + s * xOff + s * 0.003, ry * 0.9);
    ctx.lineTo(cx + s * xOff - s * 0.011, ry * 0.9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Central horizontal armor spine bridge across reactor
  ctx.fillStyle = OBSIDIAN_PLATE;
  ctx.fillRect(cx - rx, -s * 0.009, rx * 2, s * 0.018);
  ctx.restore();

  traceHousing(0.92);
  ctx.strokeStyle = CYAN_GLOW;
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = Math.max(0.85, s * 0.0028);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Fine bright central core slit gleam
  ctx.strokeStyle = CYAN_BRIGHT;
  ctx.lineWidth = Math.max(1, s * 0.0035);
  ctx.beginPath();
  ctx.moveTo(cx - rx * 0.72, 0);
  ctx.lineTo(cx + rx * 0.88, 0);
  ctx.stroke();

  // Crimson corner rivets on reactor collar
  ctx.fillStyle = primaryColor;
  for (const side of [-1, 1]) {
    ctx.fillRect(cx - rx * 0.64, side * ry * 0.86 - s * 0.004, s * 0.008, s * 0.008);
    ctx.fillRect(cx + rx * 0.56, side * ry * 0.86 - s * 0.004, s * 0.008, s * 0.008);
  }
}

function drawSpinalAccelerator(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  accentColor: string,
): void {
  // Deep recessed accelerator channel running smoothly from reactor to bow emitter bay
  ctx.fillStyle = OBSIDIAN_ABYSS;
  ctx.strokeStyle = GUNMETAL_RIM;
  ctx.lineWidth = Math.max(1, s * 0.0038);
  ctx.beginPath();
  ctx.moveTo(-s * 0.19, -s * 0.05);
  ctx.lineTo(s * 0.63, -s * 0.068);
  ctx.lineTo(s * 0.71, -s * 0.168);
  ctx.lineTo(s * 0.83, -s * 0.162);
  ctx.lineTo(s * 0.83, s * 0.162);
  ctx.lineTo(s * 0.71, s * 0.168);
  ctx.lineTo(s * 0.63, s * 0.068);
  ctx.lineTo(-s * 0.19, s * 0.05);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Smooth diffused plasma field extending softly into the emitter bay (no abrupt cutoff!)
  const field = ctx.createLinearGradient(-s * 0.18, 0, s * 0.82, 0);
  field.addColorStop(0, "rgba(220, 38, 38, 0.36)");
  field.addColorStop(0.24, "rgba(34, 211, 238, 0.28)");
  field.addColorStop(0.72, "rgba(34, 211, 238, 0.64)");
  field.addColorStop(0.9, "rgba(207, 250, 254, 0.55)");
  field.addColorStop(1, "rgba(34, 211, 238, 0.08)");
  ctx.fillStyle = field;
  ctx.beginPath();
  ctx.moveTo(-s * 0.18, -s * 0.042);
  ctx.lineTo(s * 0.64, -s * 0.056);
  ctx.lineTo(s * 0.76, -s * 0.148);
  ctx.lineTo(s * 0.82, -s * 0.148);
  ctx.lineTo(s * 0.82, s * 0.148);
  ctx.lineTo(s * 0.76, s * 0.148);
  ctx.lineTo(s * 0.64, s * 0.056);
  ctx.lineTo(-s * 0.18, s * 0.042);
  ctx.closePath();
  ctx.fill();

  // Hot focused centerline filament
  const core = ctx.createLinearGradient(-s * 0.18, 0, s * 0.82, 0);
  core.addColorStop(0, accentColor);
  core.addColorStop(0.28, CYAN_GLOW);
  core.addColorStop(0.84, "#ffffff");
  core.addColorStop(1, "rgba(207, 250, 254, 0)");
  ctx.fillStyle = core;
  ctx.fillRect(-s * 0.18, -s * 0.009, s * 0.99, s * 0.018);

  // Soft focusing flare where the spinal accelerator widens into the 8-barrel bay
  const flare = ctx.createRadialGradient(s * 0.69, 0, s * 0.004, s * 0.69, 0, s * 0.095);
  flare.addColorStop(0, "rgba(255, 255, 255, 0.72)");
  flare.addColorStop(0.32, "rgba(34, 211, 238, 0.36)");
  flare.addColorStop(1, "rgba(34, 211, 238, 0)");
  ctx.fillStyle = flare;
  ctx.beginPath();
  ctx.arc(s * 0.69, 0, s * 0.095, 0, Math.PI * 2);
  ctx.fill();

  // Crisp metallic dual magnetic rails
  for (const side of [-1, 1]) {
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = Math.max(0.85, s * 0.0032);
    ctx.beginPath();
    ctx.moveTo(-s * 0.18, side * s * 0.043);
    ctx.lineTo(s * 0.63, side * s * 0.058);
    ctx.stroke();
  }

  // Sculpted chevron focusing coil arches with beveled specular top ticks
  for (const xFrac of [-0.09, 0.03, 0.15, 0.27, 0.39, 0.51, 0.62]) {
    const x = s * xFrac;
    const hw = s * (0.054 + (xFrac + 0.09) * 0.02);

    ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
    ctx.beginPath();
    ctx.moveTo(x - s * 0.01, -hw + s * 0.005);
    ctx.lineTo(x + s * 0.012, -hw + s * 0.005);
    ctx.lineTo(x + s * 0.022, s * 0.005);
    ctx.lineTo(x + s * 0.012, hw + s * 0.005);
    ctx.lineTo(x - s * 0.01, hw + s * 0.005);
    ctx.lineTo(x, s * 0.005);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = OBSIDIAN_PLATE;
    ctx.strokeStyle = xFrac >= 0.39 ? CYAN_GLOW : primaryColor;
    ctx.lineWidth = Math.max(0.7, s * 0.0024);
    ctx.beginPath();
    ctx.moveTo(x - s * 0.014, -hw);
    ctx.lineTo(x + s * 0.008, -hw);
    ctx.lineTo(x + s * 0.018, 0);
    ctx.lineTo(x + s * 0.008, hw);
    ctx.lineTo(x - s * 0.014, hw);
    ctx.lineTo(x - s * 0.004, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner specular bevel tick catching plasma glow from the channel
    ctx.strokeStyle = xFrac >= 0.39 ? CYAN_BRIGHT : "rgba(255, 205, 211, 0.65)";
    ctx.lineWidth = Math.max(0.6, s * 0.002);
    ctx.beginPath();
    ctx.moveTo(x + s * 0.005, -hw * 0.78);
    ctx.lineTo(x + s * 0.014, 0);
    ctx.lineTo(x + s * 0.005, hw * 0.78);
    ctx.stroke();
  }

  // Clean recessed slots & collimator fins for each of the 8 spinal turrets
  ctx.strokeStyle = GUNMETAL_RIM;
  ctx.lineWidth = Math.max(0.75, s * 0.0025);
  for (let i = 0; i < 8; i++) {
    const ty = -s * 0.14 + (i / 7) * s * 0.28;
    ctx.fillStyle = "rgba(207, 250, 254, 0.24)";
    ctx.fillRect(s * 0.71, ty - s * 0.009, s * 0.105, s * 0.018);
    if (i < 7 && i !== 3) {
      const my = ty + s * 0.02;
      ctx.beginPath();
      ctx.moveTo(s * 0.705, my);
      ctx.lineTo(s * 0.825, my);
      ctx.stroke();
    }
  }
}

function drawBowMandibles(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  darkColor: string,
  accentColor: string,
): void {
  for (const side of [-1, 1]) {
    // 2.5D cast shadow beneath elevated armored mandible
    ctx.fillStyle = "rgba(0, 0, 0, 0.48)";
    ctx.beginPath();
    ctx.moveTo(s * 0.425, side * s * 0.112 + s * 0.008);
    ctx.lineTo(s * 0.56, side * s * 0.155 + s * 0.008);
    ctx.lineTo(s * 0.7, side * s * 0.168 + s * 0.008);
    ctx.lineTo(s * 0.865, side * s * 0.148 + s * 0.008);
    ctx.lineTo(s * 0.895, side * s * 0.112 + s * 0.008);
    ctx.lineTo(s * 0.84, side * s * 0.175 + s * 0.008);
    ctx.lineTo(s * 0.66, side * s * 0.258 + s * 0.008);
    ctx.lineTo(s * 0.525, side * s * 0.285 + s * 0.008);
    ctx.lineTo(s * 0.495, side * s * 0.205 + s * 0.008);
    ctx.closePath();
    ctx.fill();

    const mGrad = ctx.createLinearGradient(s * 0.44, side * s * 0.25, s * 0.88, side * s * 0.12);
    mGrad.addColorStop(0, OBSIDIAN_PLATE);
    mGrad.addColorStop(0.45, darkColor);
    mGrad.addColorStop(1, OBSIDIAN_DEEP);

    // Flush root seam aligned cleanly with nose armor edge (0.42, ±0.108) -> (0.545, ±0.204)
    ctx.fillStyle = mGrad;
    ctx.strokeStyle = GUNMETAL_RIM;
    ctx.lineWidth = Math.max(1.1, s * 0.0042);
    ctx.beginPath();
    ctx.moveTo(s * 0.42, side * s * 0.108);
    ctx.lineTo(s * 0.56, side * s * 0.155);
    ctx.lineTo(s * 0.7, side * s * 0.168);
    ctx.lineTo(s * 0.865, side * s * 0.148);
    ctx.lineTo(s * 0.895, side * s * 0.112);
    ctx.lineTo(s * 0.84, side * s * 0.175);
    ctx.lineTo(s * 0.66, side * s * 0.258);
    ctx.lineTo(s * 0.525, side * s * 0.285);
    ctx.lineTo(s * 0.495, side * s * 0.204);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Glowing cyan inner emitter rail lining each jaw
    ctx.strokeStyle = CYAN_BRIGHT;
    ctx.lineWidth = Math.max(1.1, s * 0.0038);
    ctx.beginPath();
    ctx.moveTo(s * 0.68, side * s * 0.168);
    ctx.lineTo(s * 0.862, side * s * 0.148);
    ctx.lineTo(s * 0.892, side * s * 0.114);
    ctx.stroke();

    // Subtle crimson cheek bevel accent
    ctx.strokeStyle = accentColor;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = Math.max(0.85, s * 0.0028);
    ctx.beginPath();
    ctx.moveTo(s * 0.53, side * s * 0.268);
    ctx.lineTo(s * 0.66, side * s * 0.242);
    ctx.lineTo(s * 0.82, side * s * 0.172);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Catchlight on port mandible outer slope
    if (side < 0) {
      ctx.strokeStyle = "rgba(226, 232, 240, 0.34)";
      ctx.lineWidth = Math.max(0.8, s * 0.0025);
      ctx.beginPath();
      ctx.moveTo(s * 0.525, -s * 0.282);
      ctx.lineTo(s * 0.66, -s * 0.256);
      ctx.lineTo(s * 0.835, -s * 0.174);
      ctx.stroke();
    }

    // Recessed dark armored sensor eye-socket with pinpoint cyan-white optic
    ctx.fillStyle = OBSIDIAN_ABYSS;
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = Math.max(0.65, s * 0.002);
    ctx.beginPath();
    ctx.moveTo(s * 0.545, side * s * 0.176);
    ctx.lineTo(s * 0.635, side * s * 0.184);
    ctx.lineTo(s * 0.605, side * s * 0.2);
    ctx.lineTo(s * 0.54, side * s * 0.194);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = CYAN_BRIGHT;
    ctx.beginPath();
    ctx.arc(s * 0.59, side * s * 0.188, s * 0.0045, 0, Math.PI * 2);
    ctx.fill();

    // Chiseled ridge crease sweeping from sensor optic to the jaw tip
    ctx.strokeStyle = side < 0 ? "rgba(226, 232, 240, 0.24)" : "rgba(248, 113, 113, 0.22)";
    ctx.lineWidth = Math.max(0.65, s * 0.002);
    ctx.beginPath();
    ctx.moveTo(s * 0.635, side * s * 0.184);
    ctx.lineTo(s * 0.855, side * s * 0.154);
    ctx.stroke();
  }
}

function drawCenterSpineDivider(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  darkColor: string,
): void {
  // Sleek spearhead armored bridge strut at y = 0 framing forward center PD mount (0.70*s, 0)
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.beginPath();
  ctx.moveTo(s * 0.648, s * 0.004);
  ctx.lineTo(s * 0.72, -s * 0.012);
  ctx.lineTo(s * 0.835, s * 0.004);
  ctx.lineTo(s * 0.72, s * 0.02);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = darkColor;
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(0.75, s * 0.0025);
  ctx.beginPath();
  ctx.moveTo(s * 0.645, 0);
  ctx.lineTo(s * 0.72, -s * 0.016);
  ctx.lineTo(s * 0.832, -s * 0.005);
  ctx.lineTo(s * 0.832, s * 0.005);
  ctx.lineTo(s * 0.72, s * 0.016);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = CYAN_GLOW;
  ctx.lineWidth = Math.max(0.7, s * 0.0022);
  ctx.beginPath();
  ctx.moveTo(s * 0.725, 0);
  ctx.lineTo(s * 0.822, 0);
  ctx.stroke();
}

function drawMicroDetails(
  ctx: CanvasRenderingContext2D,
  s: number,
  primaryColor: string,
  accentColor: string,
): void {
  // Crisp structural aft chevron ribs leading away from the reactor toward the exhaust
  ctx.strokeStyle = primaryColor;
  ctx.globalAlpha = 0.52;
  ctx.lineWidth = Math.max(0.85, s * 0.003);
  for (const xFrac of [-0.52, -0.585, -0.65]) {
    ctx.beginPath();
    ctx.moveTo(s * xFrac, -s * 0.075);
    ctx.lineTo(s * (xFrac + 0.032), 0);
    ctx.lineTo(s * xFrac, s * 0.075);
    ctx.stroke();
  }

  // Forward micro alignment ticks along the mid-hull accent line
  ctx.strokeStyle = accentColor;
  ctx.globalAlpha = 0.62;
  ctx.lineWidth = Math.max(0.7, s * 0.0022);
  for (const side of [-1, 1]) {
    for (const xFrac of [0.22, 0.28, 0.34]) {
      ctx.beginPath();
      ctx.moveTo(s * xFrac, side * s * 0.215);
      ctx.lineTo(s * (xFrac - 0.02), side * s * 0.232);
      ctx.stroke();
    }
  }

  // Subtle capital-scale armor rivets along dorsal deck edges
  ctx.fillStyle = "rgba(226, 232, 240, 0.28)";
  ctx.globalAlpha = 1;
  for (const side of [-1, 1]) {
    for (const xFrac of [-0.42, -0.26, -0.1, 0.06, 0.22, 0.38]) {
      ctx.beginPath();
      ctx.arc(s * xFrac, side * s * 0.224, s * 0.0026, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
