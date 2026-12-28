import type { MapObstacle } from "../engine/battleMaps";
import {
  type AsteroidVariant,
  type AsteroidVec2,
  getAsteroidVariant,
  selectAsteroidVariantIndex,
  writeAsteroidHullVertex,
} from "./asteroidModels";
import { discVisible, type Viewport } from "./viewport";

const obstacleSprites = new Map<string, { canvas: OffscreenCanvas; width: number }>();
const _rimA: [number, number] = [0, 0];
const _rimB: [number, number] = [0, 0];
const MAX_CACHED_OBSTACLES = 24;

export function renderMapObstacles(
  ctx: CanvasRenderingContext2D,
  obstacles: readonly MapObstacle[],
  viewport: Viewport,
  elevation = Math.PI / 2,
): void {
  for (const obstacle of obstacles) {
    const depth =
      obstacle.kind === "asteroid"
        ? (obstacle.radius * 0.14 * Math.cos(elevation)) / Math.sin(elevation)
        : 0;
    if (!discVisible(viewport, obstacle.pos, obstacle.radius + depth + 3)) continue;
    ctx.save();
    ctx.translate(...obstacle.pos);
    if (depth > 0.001) drawAsteroidRim(ctx, obstacle, depth);
    ctx.rotate(obstacle.rotation);
    if (!drawCachedObstacle(ctx, obstacle)) {
      drawObstacle(ctx, obstacle);
    }
    ctx.restore();
  }
}

function tracePolygon(
  ctx: CanvasRenderingContext2D,
  points: readonly AsteroidVec2[],
  r: number,
): void {
  if (points.length === 0) return;
  ctx.moveTo(points[0][0] * r, points[0][1] * r);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i][0] * r, points[i][1] * r);
  }
  ctx.closePath();
}

function drawAsteroidRim(
  ctx: CanvasRenderingContext2D,
  obstacle: MapObstacle,
  depth: number,
): void {
  const variant = getAsteroidVariant(obstacle.variantIndex, obstacle.id, obstacle.radius);
  const hull = variant.hull;
  const r = obstacle.radius;
  const cos = Math.cos(obstacle.rotation);
  const sin = Math.sin(obstacle.rotation);

  // Join the visible lower contour to its offset copy in one solid, unscaled path.
  ctx.fillStyle = "#161d27";
  ctx.beginPath();
  ctx.save();
  ctx.translate(0, depth);
  ctx.rotate(obstacle.rotation);
  tracePolygon(ctx, hull, r);
  ctx.restore();
  for (let i = 0; i < hull.length; i++) {
    writeAsteroidHullVertex(variant, i, r, cos, sin, _rimA);
    writeAsteroidHullVertex(variant, (i + 1) % hull.length, r, cos, sin, _rimB);
    if (_rimB[0] >= _rimA[0]) continue;
    ctx.moveTo(_rimB[0], _rimB[1]);
    ctx.lineTo(_rimA[0], _rimA[1]);
    ctx.lineTo(_rimA[0], _rimA[1] + depth);
    ctx.lineTo(_rimB[0], _rimB[1] + depth);
    ctx.closePath();
  }
  ctx.fill();

  // Subtle rim edge line along extruded silhouette so the 2.5D thickness reads crisply.
  ctx.strokeStyle = "rgba(10, 14, 21, 0.72)";
  ctx.lineWidth = Math.max(1, r * 0.01);
  ctx.stroke();
}

function resolveVariantKey(obstacle: MapObstacle): number {
  if (obstacle.kind !== "asteroid") return 0;
  return obstacle.variantIndex ?? selectAsteroidVariantIndex(obstacle.id, obstacle.radius);
}

function drawCachedObstacle(ctx: CanvasRenderingContext2D, obstacle: MapObstacle): boolean {
  if (typeof OffscreenCanvas === "undefined") return false;
  const transform = ctx.getTransform();
  const sum = transform.a ** 2 + transform.b ** 2 + transform.c ** 2 + transform.d ** 2;
  const determinant = transform.a * transform.d - transform.b * transform.c;
  const scale = Number(
    Math.sqrt((sum + Math.sqrt(Math.max(0, sum ** 2 - 4 * determinant ** 2))) / 2).toPrecision(6),
  );
  const extent = obstacle.radius + 4;
  const resolution = Math.min(1536 / (extent * 2), Math.max(0.5, 2 ** Math.ceil(Math.log2(scale))));
  const key = JSON.stringify([
    obstacle.kind,
    obstacle.radius,
    resolveVariantKey(obstacle),
    resolution,
  ]);
  let sprite = obstacleSprites.get(key);
  if (!sprite) {
    const pixels = Math.ceil(extent * 2 * resolution);
    const canvas = new OffscreenCanvas(pixels, pixels);
    const offscreen = canvas.getContext("2d");
    if (!offscreen) return false;
    offscreen.translate(pixels / 2, pixels / 2);
    offscreen.scale(resolution, resolution);
    drawObstacle(offscreen as unknown as CanvasRenderingContext2D, obstacle);
    sprite = { canvas, width: pixels / resolution };
    const oldest = obstacleSprites.keys().next().value;
    if (obstacleSprites.size >= MAX_CACHED_OBSTACLES && oldest !== undefined) {
      obstacleSprites.delete(oldest);
    }
    obstacleSprites.set(key, sprite);
  }
  ctx.drawImage(sprite.canvas, -sprite.width / 2, -sprite.width / 2, sprite.width, sprite.width);
  return true;
}

function facetColor(shade: number): string {
  // Cool basalt slate palette: bright steel-grey top-left -> deep charcoal bottom-right.
  const t = Math.max(0, Math.min(1, (shade + 1) * 0.5));
  const r = Math.round(24 + t * 116);
  const g = Math.round(29 + t * 121);
  const b = Math.round(37 + t * 123);
  return `rgb(${r}, ${g}, ${b})`;
}

function drawRockSpeckles(ctx: CanvasRenderingContext2D, variantId: string, r: number): void {
  // Deterministic lightweight surface grain baked once into the OffscreenCanvas sprite.
  let seed = 2166136261;
  for (let i = 0; i < variantId.length; i++) {
    seed ^= variantId.charCodeAt(i);
    seed = Math.imul(seed, 16777619) >>> 0;
  }
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 42; i++) {
    const px = (next() * 1.8 - 0.9) * r;
    const py = (next() * 1.8 - 0.9) * r;
    const sz = (0.012 + next() * 0.032) * r;
    const bright = next() > 0.45;
    ctx.fillStyle = bright ? "rgba(194, 206, 218, 0.09)" : "rgba(10, 14, 20, 0.16)";
    ctx.fillRect(px, py, sz * (0.8 + next() * 0.8), sz * 0.7);
  }
}

function drawAsteroid(ctx: CanvasRenderingContext2D, variant: AsteroidVariant, r: number): void {
  const lineBase = Math.max(0.9, r * 0.011);

  ctx.save();
  // Base basalt silhouette & directional shadow gradient
  ctx.beginPath();
  tracePolygon(ctx, variant.hull, r);
  const baseGrad = ctx.createLinearGradient(-r, -r, r, r);
  baseGrad.addColorStop(0, "#75808b");
  baseGrad.addColorStop(0.48, "#363f49");
  baseGrad.addColorStop(1, "#141a23");
  ctx.fillStyle = baseGrad;
  ctx.fill();

  // Clip all interior rock detail strictly to the irregular silhouette
  ctx.clip();

  // Internal faceted basalt rock planes with subtle directional bevel seams
  ctx.lineJoin = "bevel";
  for (const facet of variant.facets) {
    ctx.beginPath();
    tracePolygon(ctx, facet.points, r);
    ctx.fillStyle = facetColor(facet.shade);
    ctx.fill();
    ctx.strokeStyle = facet.shade >= 0 ? "rgba(198, 210, 222, 0.16)" : "rgba(9, 13, 19, 0.42)";
    ctx.lineWidth = lineBase * 0.7;
    ctx.stroke();
  }

  // Broad directional lighting wash so adjacent planes unify into one cohesive boulder
  const washGrad = ctx.createLinearGradient(-r * 0.9, -r * 0.9, r * 0.9, r * 0.9);
  washGrad.addColorStop(0, "rgba(210, 222, 234, 0.14)");
  washGrad.addColorStop(0.48, "rgba(40, 48, 58, 0.0)");
  washGrad.addColorStop(1, "rgba(8, 12, 18, 0.28)");
  ctx.fillStyle = washGrad;
  ctx.fillRect(-r, -r, r * 2, r * 2);

  // Subtle deterministic basalt mineral grain speckles
  drawRockSpeckles(ctx, variant.id, r);

  // Deep dark crevices and subtle ochre/iron-oxide mineral veins
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const crack of variant.cracks) {
    if (crack.points.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(crack.points[0][0] * r, crack.points[0][1] * r);
    for (let i = 1; i < crack.points.length; i++) {
      ctx.lineTo(crack.points[i][0] * r, crack.points[i][1] * r);
    }
    if (crack.mineral) {
      ctx.strokeStyle = "rgba(10, 14, 20, 0.76)";
      ctx.lineWidth = Math.max(1.1, crack.width * r * 1.55);
      ctx.stroke();
      ctx.strokeStyle = "rgba(184, 126, 75, 0.68)";
      ctx.lineWidth = Math.max(0.75, crack.width * r * 0.75);
      ctx.stroke();
    } else {
      // Subtle chipped light edge offset behind deep crevice
      ctx.strokeStyle = "rgba(188, 200, 212, 0.12)";
      ctx.lineWidth = Math.max(1.0, crack.width * r * 1.35);
      ctx.stroke();
      ctx.strokeStyle = "rgba(9, 13, 19, 0.82)";
      ctx.lineWidth = Math.max(0.85, crack.width * r * 0.92);
      ctx.stroke();
    }
  }

  // Impact craters with soft recessed slate bowls, top-left shadow wall & lit bottom-right lip
  for (const crater of variant.craters) {
    const cx = crater.cx * r;
    const cy = crater.cy * r;
    const rx = crater.r * r;
    const ry = rx * crater.aspect;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(crater.angle);

    // Outer recessed rim shadow
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(22, 28, 37, 0.62)";
    ctx.fill();

    // Inner shifted sunlit floor on lower-right side
    ctx.beginPath();
    ctx.ellipse(rx * 0.16, ry * 0.16, rx * 0.72, ry * 0.72, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(88, 99, 112, 0.44)";
    ctx.fill();

    // Crisp top-left interior shadow crescent
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 0.92, ry * 0.92, 0, Math.PI * 0.82, Math.PI * 1.92);
    ctx.strokeStyle = "rgba(10, 14, 20, 0.72)";
    ctx.lineWidth = Math.max(1, rx * 0.16);
    ctx.stroke();

    // Bottom-right lit outer lip highlight
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 1.02, ry * 1.02, 0, -0.15, Math.PI * 0.95);
    ctx.strokeStyle = "rgba(186, 198, 210, 0.48)";
    ctx.lineWidth = Math.max(0.8, rx * 0.09);
    ctx.stroke();

    ctx.restore();
  }

  // Crisp top-left sunlit ridge edge bevel highlights
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const ridge of variant.ridges) {
    if (ridge.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(ridge[0][0] * r, ridge[0][1] * r);
    for (let i = 1; i < ridge.length; i++) {
      ctx.lineTo(ridge[i][0] * r, ridge[i][1] * r);
    }
    ctx.strokeStyle = "rgba(216, 226, 236, 0.46)";
    ctx.lineWidth = Math.max(0.9, r * 0.012);
    ctx.stroke();
  }

  ctx.restore();

  // Crisp directional outer silhouette border (bright top-left, dark bottom-right)
  ctx.beginPath();
  tracePolygon(ctx, variant.hull, r);
  const rimGrad = ctx.createLinearGradient(-r, -r, r, r);
  rimGrad.addColorStop(0, "#b6c3ce");
  rimGrad.addColorStop(0.5, "#505c6b");
  rimGrad.addColorStop(1, "#1e2631");
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = lineBase;
  ctx.lineJoin = "bevel";
  ctx.stroke();
}

function drawObstacle(ctx: CanvasRenderingContext2D, obstacle: MapObstacle): void {
  const r = obstacle.radius;
  if (obstacle.kind === "asteroid") {
    const variant = getAsteroidVariant(obstacle.variantIndex, obstacle.id, r);
    drawAsteroid(ctx, variant, r);
  } else {
    drawOrbitalStation(ctx, r);
  }
}

function traceRegularOctagon(ctx: CanvasRenderingContext2D, radius: number, offsetAngle = 0): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = offsetAngle + (i * Math.PI) / 4;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawStationHazardStrip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  lineBase: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.fillStyle = "#11161f";
  ctx.fill();
  ctx.clip();

  const step = Math.max(h * 1.1, lineBase * 2.4);
  ctx.fillStyle = "#d9922b";
  for (let sx = x - h; sx < x + w + h; sx += step) {
    ctx.beginPath();
    ctx.moveTo(sx, y + h);
    ctx.lineTo(sx + step * 0.45, y + h);
    ctx.lineTo(sx + step * 0.45 + h, y);
    ctx.lineTo(sx + h, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  ctx.strokeStyle = "rgba(10, 14, 20, 0.9)";
  ctx.lineWidth = lineBase * 0.5;
  ctx.strokeRect(x, y, w, h);
}

function drawStationCyanSlit(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
): void {
  // Layered translucent cyan glow (zero shadowBlur)
  ctx.fillStyle = "rgba(34, 211, 238, 0.14)";
  ctx.fillRect(cx - w * 0.72, cy - h * 1.5, w * 1.44, h * 3.0);
  ctx.fillStyle = "rgba(56, 189, 248, 0.34)";
  ctx.fillRect(cx - w * 0.58, cy - h * 0.9, w * 1.16, h * 1.8);
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(cx - w * 0.5, cy - h * 0.5, w, h);
  ctx.fillStyle = "#cffafe";
  ctx.fillRect(cx - w * 0.38, cy - h * 0.25, w * 0.76, h * 0.5);
}

function drawStationMicroDot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rad: number,
  color: string,
  halo: string,
): void {
  ctx.beginPath();
  ctx.arc(x, y, rad * 2.1, 0, Math.PI * 2);
  ctx.fillStyle = halo;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, rad, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawStationAura(ctx: CanvasRenderingContext2D, r: number, lineBase: number): void {
  // Soft translucent radial cyan/teal aura fading cleanly to 0 at r
  const glow = ctx.createRadialGradient(0, 0, r * 0.42, 0, 0, r * 0.99);
  glow.addColorStop(0, "rgba(34, 211, 238, 0.0)");
  glow.addColorStop(0.45, "rgba(45, 212, 191, 0.10)");
  glow.addColorStop(0.62, "rgba(56, 189, 248, 0.15)");
  glow.addColorStop(0.76, "rgba(45, 212, 191, 0.07)");
  glow.addColorStop(1, "rgba(34, 211, 238, 0.0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.99, 0, Math.PI * 2);
  ctx.fill();

  // Concentric segmented cyan/teal arcs in each quadrant (cleanly framed around the arms)
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 2);

    // Inner bright arc band
    ctx.strokeStyle = "rgba(45, 212, 191, 0.20)";
    ctx.lineWidth = lineBase * 2.8;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.735, 0.16, Math.PI / 2 - 0.16);
    ctx.stroke();

    ctx.strokeStyle = "rgba(94, 234, 212, 0.78)";
    ctx.lineWidth = lineBase * 1.15;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.735, 0.17, Math.PI / 2 - 0.17);
    ctx.stroke();

    // Outer stepped technical arc segments
    ctx.strokeStyle = "rgba(56, 189, 248, 0.56)";
    ctx.lineWidth = lineBase * 0.85;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.768, 0.34, Math.PI / 2 - 0.34);
    ctx.stroke();

    // Short outer flank arclets
    ctx.strokeStyle = "rgba(94, 234, 212, 0.48)";
    ctx.lineWidth = lineBase * 0.7;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.768, 0.16, 0.27);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.768, Math.PI / 2 - 0.27, Math.PI / 2 - 0.16);
    ctx.stroke();

    // Outer hair-thin bounding arc
    ctx.strokeStyle = "rgba(45, 212, 191, 0.28)";
    ctx.lineWidth = lineBase * 0.45;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.798, 0.28, Math.PI / 2 - 0.28);
    ctx.stroke();

    // Short radial technical tick marks
    ctx.strokeStyle = "rgba(103, 232, 249, 0.65)";
    ctx.lineWidth = lineBase * 0.65;
    const ticks = [0.22, 0.34, Math.PI / 4, Math.PI / 2 - 0.34, Math.PI / 2 - 0.22];
    ctx.beginPath();
    for (const a of ticks) {
      const r0 = a === Math.PI / 4 ? r * 0.715 : r * 0.735;
      const r1 = a === Math.PI / 4 ? r * 0.805 : r * 0.778;
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    }
    ctx.stroke();

    ctx.restore();
  }
}

function drawStationSupportRing(ctx: CanvasRenderingContext2D, r: number, lineBase: number): void {
  const outerR = r * 0.565;
  const innerR = r * 0.495;

  // Heavy dark gunmetal circular truss ring
  ctx.beginPath();
  ctx.arc(0, 0, outerR, 0, Math.PI * 2);
  ctx.arc(0, 0, innerR, 0, Math.PI * 2, true);
  const ringGrad = ctx.createLinearGradient(-outerR, -outerR, outerR, outerR);
  ringGrad.addColorStop(0, "#4f5b69");
  ringGrad.addColorStop(0.5, "#2b333f");
  ringGrad.addColorStop(1, "#141a22");
  ctx.fillStyle = ringGrad;
  ctx.fill();

  // Recessed interior truss track
  ctx.beginPath();
  ctx.arc(0, 0, outerR * 0.96, 0, Math.PI * 2);
  ctx.arc(0, 0, innerR * 1.045, 0, Math.PI * 2, true);
  ctx.fillStyle = "#161c25";
  ctx.fill();

  // Diagonal truss webbing inside the ring
  ctx.strokeStyle = "#485463";
  ctx.lineWidth = lineBase * 0.65;
  const segs = 24;
  ctx.beginPath();
  for (let i = 0; i < segs; i++) {
    const a0 = (i * Math.PI * 2) / segs;
    const a1 = ((i + 1) * Math.PI * 2) / segs;
    const ri = innerR * 1.03;
    const ro = outerR * 0.97;
    if (i % 2 === 0) {
      ctx.moveTo(Math.cos(a0) * ri, Math.sin(a0) * ri);
      ctx.lineTo(Math.cos(a1) * ro, Math.sin(a1) * ro);
    } else {
      ctx.moveTo(Math.cos(a0) * ro, Math.sin(a0) * ro);
      ctx.lineTo(Math.cos(a1) * ri, Math.sin(a1) * ri);
    }
  }
  ctx.stroke();

  // Outer & inner crisp ring bevel rims
  ctx.strokeStyle = "#6c7988";
  ctx.lineWidth = lineBase * 0.85;
  ctx.beginPath();
  ctx.arc(0, 0, outerR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "#0e131b";
  ctx.lineWidth = lineBase * 0.75;
  ctx.beginPath();
  ctx.arc(0, 0, innerR, 0, Math.PI * 2);
  ctx.stroke();
}

function drawStationDiagonalPylon(
  ctx: CanvasRenderingContext2D,
  r: number,
  lineBase: number,
): void {
  // Side buttress tie-struts anchoring the pylon to the hub & support ring
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(r * 0.34, side * r * 0.088);
    ctx.lineTo(r * 0.56, side * r * 0.056);
    ctx.lineTo(r * 0.56, side * r * 0.035);
    ctx.lineTo(r * 0.34, side * r * 0.055);
    ctx.closePath();
    ctx.fillStyle = "#313a46";
    ctx.fill();
    ctx.strokeStyle = "#11161e";
    ctx.lineWidth = lineBase * 0.6;
    ctx.stroke();
  }

  // Main angled brutalist pylon body
  const pylonGrad = ctx.createLinearGradient(r * 0.34, -r * 0.075, r * 0.76, r * 0.075);
  pylonGrad.addColorStop(0, "#4f5b68");
  pylonGrad.addColorStop(0.55, "#36404c");
  pylonGrad.addColorStop(1, "#232b35");

  ctx.beginPath();
  ctx.moveTo(r * 0.34, -r * 0.068);
  ctx.lineTo(r * 0.745, -r * 0.05);
  ctx.lineTo(r * 0.768, -r * 0.036);
  ctx.lineTo(r * 0.768, r * 0.036);
  ctx.lineTo(r * 0.745, r * 0.05);
  ctx.lineTo(r * 0.34, r * 0.068);
  ctx.closePath();
  ctx.fillStyle = pylonGrad;
  ctx.fill();
  ctx.strokeStyle = "#10151d";
  ctx.lineWidth = lineBase * 0.9;
  ctx.stroke();

  // Top center raised spine bevel
  ctx.beginPath();
  ctx.moveTo(r * 0.36, -r * 0.036);
  ctx.lineTo(r * 0.725, -r * 0.026);
  ctx.lineTo(r * 0.725, r * 0.026);
  ctx.lineTo(r * 0.36, r * 0.036);
  ctx.closePath();
  ctx.fillStyle = "#566371";
  ctx.fill();
  ctx.strokeStyle = "#1a212b";
  ctx.lineWidth = lineBase * 0.55;
  ctx.stroke();

  // Dark center seam line & recessed vent slots
  ctx.strokeStyle = "#181f28";
  ctx.lineWidth = lineBase * 0.7;
  ctx.beginPath();
  ctx.moveTo(r * 0.38, 0);
  ctx.lineTo(r * 0.72, 0);
  ctx.stroke();

  ctx.fillStyle = "#141922";
  ctx.fillRect(r * 0.44, -r * 0.015, r * 0.08, r * 0.03);
  ctx.fillRect(r * 0.56, -r * 0.013, r * 0.06, r * 0.026);

  // Subtle top bevel highlight along upper edge
  ctx.strokeStyle = "rgba(182, 196, 210, 0.35)";
  ctx.lineWidth = lineBase * 0.5;
  ctx.beginPath();
  ctx.moveTo(r * 0.35, -r * 0.062);
  ctx.lineTo(r * 0.74, -r * 0.045);
  ctx.stroke();

  // Flat chamfered emitter cap at the outer tip
  ctx.fillStyle = "#2b333e";
  ctx.fillRect(r * 0.722, -r * 0.056, r * 0.036, r * 0.112);
  ctx.strokeStyle = "#7a8898";
  ctx.lineWidth = lineBase * 0.65;
  ctx.strokeRect(r * 0.722, -r * 0.056, r * 0.036, r * 0.112);

  ctx.fillStyle = "#12171f";
  ctx.fillRect(r * 0.758, -r * 0.044, r * 0.015, r * 0.088);
}

function drawStationCardinalArm(ctx: CanvasRenderingContext2D, r: number, lineBase: number): void {
  // 1. Paired radiator vane fins (3 dark ribbed louvers per side, clear of support ring)
  const finXs = [0.562, 0.609, 0.656];
  for (const side of [-1, 1]) {
    for (const fx of finXs) {
      const x0 = r * fx;
      const w = r * 0.034;
      const yInner = side * r * 0.105;
      const yOuter = side * r * 0.212;
      const taper = r * 0.005;

      ctx.beginPath();
      ctx.moveTo(x0, yInner);
      ctx.lineTo(x0 + w, yInner);
      ctx.lineTo(x0 + w - taper, yOuter);
      ctx.lineTo(x0 + taper, yOuter);
      ctx.closePath();
      const finGrad = ctx.createLinearGradient(x0, yInner, x0 + w, yOuter);
      finGrad.addColorStop(0, "#46515e");
      finGrad.addColorStop(1, "#252d38");
      ctx.fillStyle = finGrad;
      ctx.fill();
      ctx.strokeStyle = "#0f141c";
      ctx.lineWidth = lineBase * 0.6;
      ctx.stroke();

      // Cooling louver ribs across the vane
      ctx.strokeStyle = "rgba(12, 16, 23, 0.72)";
      ctx.lineWidth = lineBase * 0.42;
      ctx.beginPath();
      for (let g = 1; g <= 4; g++) {
        const gy = yInner + (yOuter - yInner) * (g / 5);
        ctx.moveTo(x0 + taper * 0.4, gy);
        ctx.lineTo(x0 + w - taper * 0.4, gy);
      }
      ctx.stroke();

      // Subtle leading highlight rim
      ctx.strokeStyle = "rgba(165, 179, 194, 0.24)";
      ctx.lineWidth = lineBase * 0.4;
      ctx.beginPath();
      ctx.moveTo(x0 + taper, yOuter);
      ctx.lineTo(x0, yInner);
      ctx.stroke();
    }
  }

  // 2. Heavy brutalist arm backing & side armor rails
  const railGrad = ctx.createLinearGradient(r * 0.34, -r * 0.12, r * 0.92, r * 0.12);
  railGrad.addColorStop(0, "#515d6b");
  railGrad.addColorStop(0.5, "#36404c");
  railGrad.addColorStop(1, "#222a34");

  ctx.beginPath();
  ctx.moveTo(r * 0.33, -r * 0.124);
  ctx.lineTo(r * 0.71, -r * 0.114);
  ctx.lineTo(r * 0.71, r * 0.114);
  ctx.lineTo(r * 0.33, r * 0.124);
  ctx.closePath();
  ctx.fillStyle = railGrad;
  ctx.fill();
  ctx.strokeStyle = "#0e131b";
  ctx.lineWidth = lineBase * 0.95;
  ctx.stroke();

  // Inner armored collar cap connecting cleanly to the octagonal hub
  ctx.fillStyle = "#3f4a57";
  ctx.fillRect(r * 0.34, -r * 0.068, r * 0.075, r * 0.136);
  ctx.strokeStyle = "#121820";
  ctx.lineWidth = lineBase * 0.7;
  ctx.strokeRect(r * 0.34, -r * 0.068, r * 0.075, r * 0.136);
  // Subtle recessed hatch on collar
  ctx.fillStyle = "#262e39";
  ctx.fillRect(r * 0.358, -r * 0.044, r * 0.04, r * 0.088);

  // 3. Exposed central cross-braced X-truss lattice bay
  const bayX0 = r * 0.415;
  const bayX1 = r * 0.712;
  const bayHalfH = r * 0.046;
  ctx.fillStyle = "#0b0f16";
  ctx.fillRect(bayX0, -bayHalfH, bayX1 - bayX0, bayHalfH * 2);

  // Truss inner side channels
  ctx.strokeStyle = "#5c6978";
  ctx.lineWidth = lineBase * 1.1;
  ctx.beginPath();
  ctx.moveTo(bayX0, -bayHalfH);
  ctx.lineTo(bayX1, -bayHalfH);
  ctx.moveTo(bayX0, bayHalfH);
  ctx.lineTo(bayX1, bayHalfH);
  ctx.stroke();

  // 5 bays of crisp diagonal X-cross bracing + vertical bulkheads
  const bays = 5;
  const bayStep = (bayX1 - bayX0) / bays;
  ctx.strokeStyle = "#4b5766";
  ctx.lineWidth = lineBase * 0.85;
  ctx.beginPath();
  for (let b = 0; b < bays; b++) {
    const xA = bayX0 + b * bayStep;
    const xB = xA + bayStep;
    ctx.moveTo(xA, -bayHalfH);
    ctx.lineTo(xB, bayHalfH);
    ctx.moveTo(xA, bayHalfH);
    ctx.lineTo(xB, -bayHalfH);
    if (b > 0) {
      ctx.moveTo(xA, -bayHalfH);
      ctx.lineTo(xA, bayHalfH);
    }
  }
  ctx.stroke();

  // Thin lit steel top edges on the X-truss
  ctx.strokeStyle = "rgba(182, 198, 214, 0.28)";
  ctx.lineWidth = lineBase * 0.35;
  ctx.beginPath();
  for (let b = 0; b < bays; b++) {
    const xA = bayX0 + b * bayStep;
    const xB = xA + bayStep;
    ctx.moveTo(xA, -bayHalfH);
    ctx.lineTo(xB, bayHalfH);
  }
  ctx.stroke();

  // 4. Side rail armor seams, hazard chevron strips, and cyan docking marker lights
  for (const side of [-1, 1]) {
    // Raised bevel strip along each side rail
    const stripY = side > 0 ? r * 0.056 : -r * 0.098;
    ctx.fillStyle = side < 0 ? "#5a6776" : "#3a4552";
    ctx.fillRect(r * 0.42, stripY, r * 0.28, r * 0.042);
    ctx.strokeStyle = "#121821";
    ctx.lineWidth = lineBase * 0.5;
    ctx.strokeRect(r * 0.42, stripY, r * 0.28, r * 0.042);

    // Amber hazard chevron strip on mid-inner rail
    const hazY = side > 0 ? r * 0.068 : -r * 0.088;
    drawStationHazardStrip(ctx, r * 0.505, hazY, r * 0.075, r * 0.02, lineBase);

    // Tiny cyan docking bay marker light near outer end of truss bay
    drawStationMicroDot(
      ctx,
      r * 0.642,
      side * r * 0.078,
      Math.max(1.0, r * 0.0085),
      "#a5f3fc",
      "rgba(56, 189, 248, 0.28)",
    );

    // Tiny amber indicator light near inner end
    drawStationMicroDot(
      ctx,
      r * 0.455,
      side * r * 0.078,
      Math.max(0.8, r * 0.007),
      "#fbbf24",
      "rgba(251, 191, 36, 0.22)",
    );
  }

  // 5. Twin-barrel perimeter point-defense turrets mounted near outer tips
  for (const side of [-1, 1]) {
    const tx = r * 0.785;
    const ty = side * r * 0.142;

    // Pedestal mount bracket joining arm hull
    ctx.fillStyle = "#2b333e";
    ctx.fillRect(
      tx - r * 0.024,
      side > 0 ? r * 0.098 : ty,
      r * 0.048,
      Math.abs(ty - side * r * 0.098),
    );

    // Twin barrels pointing radially outward
    ctx.fillStyle = "#8a98a8";
    ctx.fillRect(tx + r * 0.014, ty - r * 0.012, r * 0.048, r * 0.007);
    ctx.fillRect(tx + r * 0.014, ty + r * 0.005, r * 0.048, r * 0.007);
    ctx.strokeStyle = "#10151d";
    ctx.lineWidth = lineBase * 0.35;
    ctx.strokeRect(tx + r * 0.014, ty - r * 0.012, r * 0.048, r * 0.007);
    ctx.strokeRect(tx + r * 0.014, ty + r * 0.005, r * 0.048, r * 0.007);

    // Armored turret cupola
    ctx.beginPath();
    ctx.arc(tx, ty, r * 0.024, 0, Math.PI * 2);
    ctx.fillStyle = "#4f5b69";
    ctx.fill();
    ctx.strokeStyle = "#11161e";
    ctx.lineWidth = lineBase * 0.65;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(tx - r * 0.004, ty - r * 0.004, r * 0.01, 0, Math.PI * 2);
    ctx.fillStyle = "#738292";
    ctx.fill();
  }

  // 6. Outer stepped docking pylon cap / nose block
  const capGrad = ctx.createLinearGradient(r * 0.71, -r * 0.125, r * 0.93, r * 0.125);
  capGrad.addColorStop(0, "#5c6876");
  capGrad.addColorStop(0.5, "#3e4855");
  capGrad.addColorStop(1, "#252e39");

  ctx.beginPath();
  ctx.moveTo(r * 0.708, -r * 0.118);
  ctx.lineTo(r * 0.875, -r * 0.114);
  ctx.lineTo(r * 0.918, -r * 0.088);
  ctx.lineTo(r * 0.928, -r * 0.056);
  ctx.lineTo(r * 0.928, r * 0.056);
  ctx.lineTo(r * 0.918, r * 0.088);
  ctx.lineTo(r * 0.875, r * 0.114);
  ctx.lineTo(r * 0.708, r * 0.118);
  ctx.closePath();
  ctx.fillStyle = capGrad;
  ctx.fill();
  ctx.strokeStyle = "#0e131b";
  ctx.lineWidth = lineBase * 0.95;
  ctx.stroke();

  // Layered center spine ridge plates on the outer nose block
  ctx.fillStyle = "#525e6d";
  ctx.fillRect(r * 0.735, -r * 0.068, r * 0.165, r * 0.136);
  ctx.strokeStyle = "#161d26";
  ctx.lineWidth = lineBase * 0.65;
  ctx.strokeRect(r * 0.735, -r * 0.068, r * 0.165, r * 0.136);

  ctx.fillStyle = "#627080";
  ctx.fillRect(r * 0.76, -r * 0.036, r * 0.132, r * 0.072);
  ctx.strokeStyle = "#1a222c";
  ctx.lineWidth = lineBase * 0.55;
  ctx.strokeRect(r * 0.76, -r * 0.036, r * 0.132, r * 0.072);

  // Subtle recessed dark longitudinal grooves on nose cap
  ctx.strokeStyle = "#151b24";
  ctx.lineWidth = lineBase * 0.6;
  ctx.beginPath();
  ctx.moveTo(r * 0.765, 0);
  ctx.lineTo(r * 0.924, 0);
  ctx.moveTo(r * 0.745, -r * 0.088);
  ctx.lineTo(r * 0.87, -r * 0.088);
  ctx.moveTo(r * 0.745, r * 0.088);
  ctx.lineTo(r * 0.87, r * 0.088);
  ctx.stroke();

  // Top-left bevel highlight on outer cap
  ctx.strokeStyle = "rgba(195, 208, 222, 0.34)";
  ctx.lineWidth = lineBase * 0.5;
  ctx.beginPath();
  ctx.moveTo(r * 0.712, -r * 0.112);
  ctx.lineTo(r * 0.872, -r * 0.108);
  ctx.lineTo(r * 0.912, -r * 0.084);
  ctx.stroke();

  // Tiny amber marker lights on outer tip
  drawStationMicroDot(
    ctx,
    r * 0.835,
    -r * 0.088,
    Math.max(0.8, r * 0.007),
    "#fbbf24",
    "rgba(251, 191, 36, 0.22)",
  );
  drawStationMicroDot(
    ctx,
    r * 0.835,
    r * 0.088,
    Math.max(0.8, r * 0.007),
    "#fbbf24",
    "rgba(251, 191, 36, 0.22)",
  );

  // 7. Twin antenna/sensor prongs at the very tip
  ctx.strokeStyle = "#8392a2";
  ctx.lineWidth = Math.max(1, lineBase * 0.85);
  ctx.beginPath();
  ctx.moveTo(r * 0.922, -r * 0.056);
  ctx.lineTo(r * 0.992, -r * 0.056);
  ctx.moveTo(r * 0.922, r * 0.056);
  ctx.lineTo(r * 0.992, r * 0.056);
  ctx.stroke();

  // Secondary thinner sensor needles
  ctx.strokeStyle = "#5b6878";
  ctx.lineWidth = Math.max(0.75, lineBase * 0.55);
  ctx.beginPath();
  ctx.moveTo(r * 0.924, -r * 0.022);
  ctx.lineTo(r * 0.958, -r * 0.022);
  ctx.moveTo(r * 0.924, r * 0.022);
  ctx.lineTo(r * 0.958, r * 0.022);
  ctx.stroke();
}

function drawStationHub(ctx: CanvasRenderingContext2D, r: number, lineBase: number): void {
  // 1. Outer heavy armored octagon
  const outerR = r * 0.39;
  const hubGrad = ctx.createLinearGradient(-outerR, -outerR, outerR, outerR);
  hubGrad.addColorStop(0, "#5e6a78");
  hubGrad.addColorStop(0.45, "#3b4552");
  hubGrad.addColorStop(1, "#1e2530");
  traceRegularOctagon(ctx, outerR, Math.PI / 8);
  ctx.fillStyle = hubGrad;
  ctx.fill();
  ctx.strokeStyle = "#0e131b";
  ctx.lineWidth = lineBase * 1.1;
  ctx.stroke();

  // Chamfered corner armor blocks at the 8 vertices + radial seam ribs
  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.rotate(Math.PI / 8 + (i * Math.PI) / 4);
    ctx.fillStyle = i < 4 ? "#424c59" : "#566371";
    ctx.fillRect(outerR * 0.8, -r * 0.044, outerR * 0.21, r * 0.088);
    ctx.strokeStyle = "#121821";
    ctx.lineWidth = lineBase * 0.65;
    ctx.strokeRect(outerR * 0.8, -r * 0.044, outerR * 0.21, r * 0.088);

    // Inner radial rib seam
    ctx.strokeStyle = "#151b24";
    ctx.lineWidth = lineBase * 0.7;
    ctx.beginPath();
    ctx.moveTo(r * 0.285, 0);
    ctx.lineTo(outerR * 0.8, 0);
    ctx.stroke();
    ctx.restore();
  }

  // Face details on the outer octagon: cyan slit vents (cardinal) & amber hazard strips (diagonal)
  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 4);
    if (i % 2 === 0) {
      // Cardinal cyan slit vent (neatly recessed inside face slot)
      ctx.fillStyle = "#11161f";
      ctx.fillRect(r * 0.294, -r * 0.056, r * 0.022, r * 0.112);
      drawStationCyanSlit(ctx, r * 0.305, 0, r * 0.015, r * 0.094);
    } else {
      // Diagonal amber hazard chevron strip
      ctx.rotate(Math.PI / 2);
      drawStationHazardStrip(ctx, -r * 0.068, -r * 0.322, r * 0.136, r * 0.022, lineBase);
    }
    ctx.restore();
  }

  // Top-left sunlit outer rim highlight
  ctx.strokeStyle = "rgba(198, 212, 224, 0.35)";
  ctx.lineWidth = lineBase * 0.65;
  ctx.beginPath();
  for (let i = 3; i <= 6; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    const x = Math.cos(a) * (outerR - lineBase * 0.5);
    const y = Math.sin(a) * (outerR - lineBase * 0.5);
    if (i === 3) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // 2. Dark recessed moat groove separating outer armor from mid deck
  traceRegularOctagon(ctx, r * 0.288, Math.PI / 8);
  ctx.fillStyle = "#11161f";
  ctx.fill();
  ctx.strokeStyle = "#5c6978";
  ctx.lineWidth = lineBase * 0.6;
  ctx.stroke();

  // 3. Stepped mid octagonal deck
  const midR = r * 0.268;
  const midGrad = ctx.createLinearGradient(-midR, -midR, midR, midR);
  midGrad.addColorStop(0, "#687584");
  midGrad.addColorStop(0.5, "#424c59");
  midGrad.addColorStop(1, "#262f3b");
  traceRegularOctagon(ctx, midR, Math.PI / 8);
  ctx.fillStyle = midGrad;
  ctx.fill();
  ctx.strokeStyle = "#11161e";
  ctx.lineWidth = lineBase * 0.85;
  ctx.stroke();

  // Radial panel wedges, cardinal vent hatches & diagonal amber micro-lights
  ctx.strokeStyle = "rgba(16, 22, 30, 0.78)";
  ctx.lineWidth = lineBase * 0.65;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    ctx.moveTo(Math.cos(a) * r * 0.165, Math.sin(a) * r * 0.165);
    ctx.lineTo(Math.cos(a) * midR, Math.sin(a) * midR);
  }
  ctx.stroke();

  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 4);
    if (i % 2 === 0) {
      // Subtle ribbed hatch plate on cardinal wedges
      ctx.fillStyle = "#313a46";
      ctx.fillRect(r * 0.185, -r * 0.032, r * 0.045, r * 0.064);
      ctx.strokeStyle = "#141a23";
      ctx.lineWidth = lineBase * 0.45;
      ctx.strokeRect(r * 0.185, -r * 0.032, r * 0.045, r * 0.064);
      ctx.beginPath();
      for (let g = 1; g <= 3; g++) {
        const gx = r * (0.185 + g * 0.0112);
        ctx.moveTo(gx, -r * 0.026);
        ctx.lineTo(gx, r * 0.026);
      }
      ctx.stroke();
    } else {
      // Crisp warm amber micro-lights on diagonal wedges
      drawStationMicroDot(
        ctx,
        r * 0.212,
        -r * 0.026,
        Math.max(0.9, r * 0.0075),
        "#fbbf24",
        "rgba(251, 191, 36, 0.24)",
      );
      drawStationMicroDot(
        ctx,
        r * 0.212,
        r * 0.026,
        Math.max(0.9, r * 0.0075),
        "#fbbf24",
        "rgba(251, 191, 36, 0.24)",
      );
    }
    ctx.restore();
  }

  // 4. Inner stepped collar moat
  traceRegularOctagon(ctx, r * 0.168, Math.PI / 8);
  ctx.fillStyle = "#1b222c";
  ctx.fill();
  ctx.strokeStyle = "#6b7888";
  ctx.lineWidth = lineBase * 0.65;
  ctx.stroke();

  // 5. Inner octagonal command crown (clean beveled basalt/gunmetal cap)
  const crownR = r * 0.132;
  const crownGrad = ctx.createLinearGradient(-crownR, -crownR, crownR, crownR);
  crownGrad.addColorStop(0, "#768392");
  crownGrad.addColorStop(0.48, "#4c5664");
  crownGrad.addColorStop(1, "#2f3844");
  traceRegularOctagon(ctx, crownR, Math.PI / 8);
  ctx.fillStyle = crownGrad;
  ctx.fill();
  ctx.strokeStyle = "#121821";
  ctx.lineWidth = lineBase * 0.85;
  ctx.stroke();

  // Recessed inner cap bevel face
  traceRegularOctagon(ctx, crownR * 0.72, Math.PI / 8);
  const topGrad = ctx.createLinearGradient(
    -crownR * 0.6,
    -crownR * 0.6,
    crownR * 0.6,
    crownR * 0.6,
  );
  topGrad.addColorStop(0, "#6d7a89");
  topGrad.addColorStop(1, "#414b58");
  ctx.fillStyle = topGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(18, 24, 33, 0.65)";
  ctx.lineWidth = lineBase * 0.5;
  ctx.stroke();

  // Subtle top-left crown specular rim
  ctx.strokeStyle = "rgba(210, 222, 234, 0.38)";
  ctx.lineWidth = lineBase * 0.55;
  ctx.beginPath();
  for (let i = 3; i <= 6; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    const x = Math.cos(a) * (crownR - lineBase * 0.45);
    const y = Math.sin(a) * (crownR - lineBase * 0.45);
    if (i === 3) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawOrbitalStation(ctx: CanvasRenderingContext2D, r: number): void {
  const lineBase = Math.max(0.85, r * 0.0085);

  // 1. Clean geometric cyan/teal energy aura ring (baked, zero shadowBlur)
  drawStationAura(ctx, r, lineBase);

  // 2. Outer structural support ring linking arms and diagonal pylons
  drawStationSupportRing(ctx, r, lineBase);

  // 3. Four diagonal shield projector pylons (45/135/225/315 deg)
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate(Math.PI / 4 + (i * Math.PI) / 2);
    drawStationDiagonalPylon(ctx, r, lineBase);
    ctx.restore();
  }

  // 4. Four cardinal radial docking/truss arms (0/90/180/270 deg)
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 2);
    drawStationCardinalArm(ctx, r, lineBase);
    ctx.restore();
  }

  // 5. Central tiered octagonal command hub
  drawStationHub(ctx, r, lineBase);
}
