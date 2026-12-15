import type { MapObstacle } from "../engine/battleMaps";
import { discVisible, type Viewport } from "./viewport";

const obstacleSprites = new Map<string, { canvas: OffscreenCanvas; width: number }>();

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

function traceAsteroid(ctx: CanvasRenderingContext2D, obstacle: MapObstacle): void {
  for (let i = 0; i < 13; i++) {
    const [x, y] = asteroidPoint(obstacle, i);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function asteroidPoint(obstacle: MapObstacle, index: number): [number, number] {
  const angle = (index * Math.PI * 2) / 13;
  const edge = obstacle.radius * (0.84 + (0.16 * ((index * 7 + obstacle.id.length) % 5)) / 4);
  return [Math.cos(angle) * edge, Math.sin(angle) * edge];
}

function drawAsteroidRim(
  ctx: CanvasRenderingContext2D,
  obstacle: MapObstacle,
  depth: number,
): void {
  // Join the visible lower contour to its offset copy in one solid, unscaled path.
  ctx.fillStyle = "#1b222b";
  ctx.beginPath();
  ctx.save();
  ctx.translate(0, depth);
  ctx.rotate(obstacle.rotation);
  traceAsteroid(ctx, obstacle);
  ctx.restore();
  const cos = Math.cos(obstacle.rotation);
  const sin = Math.sin(obstacle.rotation);
  for (let i = 0; i < 13; i++) {
    const [ax, ay] = asteroidPoint(obstacle, i);
    const [bx, by] = asteroidPoint(obstacle, (i + 1) % 13);
    const x1 = ax * cos - ay * sin;
    const y1 = ax * sin + ay * cos;
    const x2 = bx * cos - by * sin;
    const y2 = bx * sin + by * cos;
    if (x2 >= x1) continue;
    ctx.moveTo(x2, y2);
    ctx.lineTo(x1, y1);
    ctx.lineTo(x1, y1 + depth);
    ctx.lineTo(x2, y2 + depth);
    ctx.closePath();
  }
  ctx.fill();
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
    obstacle.kind === "asteroid" ? obstacle.id.length % 5 : 0,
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
    if (obstacleSprites.size >= 8 && oldest !== undefined) obstacleSprites.delete(oldest);
    obstacleSprites.set(key, sprite);
  }
  ctx.drawImage(sprite.canvas, -sprite.width / 2, -sprite.width / 2, sprite.width, sprite.width);
  return true;
}

function drawObstacle(ctx: CanvasRenderingContext2D, obstacle: MapObstacle): void {
  const r = obstacle.radius;
  if (obstacle.kind === "asteroid") {
    const gradient = ctx.createLinearGradient(-r, -r, r, r);
    gradient.addColorStop(0, "#6c7379");
    gradient.addColorStop(0.45, "#343b42");
    gradient.addColorStop(1, "#161c25");
    ctx.beginPath();
    traceAsteroid(ctx, obstacle);
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.strokeStyle = "#87929a";
    ctx.lineWidth = Math.max(1, r * 0.012);
    ctx.stroke();
    for (const [x, y, size] of [
      [-0.3, -0.2, 0.16],
      [0.3, 0.15, 0.11],
      [-0.12, 0.4, 0.08],
    ]) {
      ctx.beginPath();
      ctx.ellipse(x * r, y * r, size * r, size * r * 0.7, -0.3, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(10, 15, 23, 0.3)";
      ctx.fill();
      ctx.strokeStyle = "rgba(174, 186, 194, 0.2)";
      ctx.stroke();
    }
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

function drawOrbitalStation(ctx: CanvasRenderingContext2D, r: number): void {
  const lineBase = Math.max(1, r * 0.012);

  // Diagonal solar / thermal radiator wings
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate(Math.PI / 4 + (i * Math.PI) / 2);

    // Support spine strut
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = lineBase * 1.4;
    ctx.beginPath();
    ctx.moveTo(r * 0.34, 0);
    ctx.lineTo(r * 0.88, 0);
    ctx.stroke();

    // Twin photovoltaic / radiator panels
    const panelGrad = ctx.createLinearGradient(r * 0.44, -r * 0.14, r * 0.84, r * 0.14);
    panelGrad.addColorStop(0, "#172554");
    panelGrad.addColorStop(0.5, "#0f2942");
    panelGrad.addColorStop(1, "#091526");

    for (const side of [-1, 1]) {
      const py = side * r * 0.032;
      const ph = side * r * 0.12;
      ctx.fillStyle = panelGrad;
      ctx.fillRect(r * 0.45, side > 0 ? py : py + ph, r * 0.38, Math.abs(ph));
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = lineBase * 0.7;
      ctx.strokeRect(r * 0.45, side > 0 ? py : py + ph, r * 0.38, Math.abs(ph));

      // Fine cell grid lines
      ctx.strokeStyle = "rgba(56, 189, 248, 0.22)";
      ctx.lineWidth = lineBase * 0.45;
      ctx.beginPath();
      for (let g = 1; g <= 3; g++) {
        const gx = r * (0.45 + g * 0.095);
        ctx.moveTo(gx, py);
        ctx.lineTo(gx, py + ph);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Outer segmented structural docking ring
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
  ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2, true);
  const ringGrad = ctx.createLinearGradient(-r * 0.75, -r * 0.75, r * 0.75, r * 0.75);
  ringGrad.addColorStop(0, "#475569");
  ringGrad.addColorStop(0.5, "#263241");
  ringGrad.addColorStop(1, "#111827");
  ctx.fillStyle = ringGrad;
  ctx.fill();
  ctx.strokeStyle = "#64748b";
  ctx.lineWidth = lineBase * 0.9;
  ctx.stroke();

  // Ring panel seams
  ctx.strokeStyle = "rgba(15, 23, 42, 0.75)";
  ctx.lineWidth = lineBase * 0.8;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + Math.PI / 8;
    ctx.moveTo(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62);
    ctx.lineTo(Math.cos(a) * r * 0.72, Math.sin(a) * r * 0.72);
  }
  ctx.stroke();

  // Four primary radial trusses + docking bays
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 2);

    // Truss rails
    ctx.strokeStyle = "#64748b";
    ctx.lineWidth = lineBase * 1.1;
    ctx.beginPath();
    ctx.moveTo(r * 0.36, -r * 0.055);
    ctx.lineTo(r * 0.84, -r * 0.055);
    ctx.moveTo(r * 0.36, r * 0.055);
    ctx.lineTo(r * 0.84, r * 0.055);
    ctx.stroke();

    // Cross-bracing
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = lineBase * 0.7;
    ctx.beginPath();
    for (let t = 0.4; t < 0.8; t += 0.1) {
      ctx.moveTo(r * t, -r * 0.055);
      ctx.lineTo(r * (t + 0.1), r * 0.055);
      ctx.moveTo(r * t, r * 0.055);
      ctx.lineTo(r * (t + 0.1), -r * 0.055);
    }
    ctx.stroke();

    // Chamfered docking pylon & recessed bay
    ctx.beginPath();
    ctx.moveTo(r * 0.76, -r * 0.12);
    ctx.lineTo(r * 0.94, -r * 0.09);
    ctx.lineTo(r * 0.96, -r * 0.045);
    ctx.lineTo(r * 0.96, r * 0.045);
    ctx.lineTo(r * 0.94, r * 0.09);
    ctx.lineTo(r * 0.76, r * 0.12);
    ctx.closePath();
    ctx.fillStyle = "#334155";
    ctx.fill();
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = lineBase * 0.8;
    ctx.stroke();

    // Recessed docking slot
    ctx.fillStyle = "#090d16";
    ctx.fillRect(r * 0.84, -r * 0.045, r * 0.11, r * 0.09);
    ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
    ctx.lineWidth = lineBase * 0.6;
    ctx.strokeRect(r * 0.84, -r * 0.045, r * 0.11, r * 0.09);

    // Docking beacon & port/starboard nav lights
    ctx.beginPath();
    ctx.arc(r * 0.91, -r * 0.075, Math.max(1.5, r * 0.015), 0, Math.PI * 2);
    ctx.fillStyle = "#fbbf24";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(r * 0.91, r * 0.075, Math.max(1.5, r * 0.015), 0, Math.PI * 2);
    ctx.fillStyle = "#38bdf8";
    ctx.fill();

    ctx.restore();
  }

  // Central octagonal armored hub
  const hubGrad = ctx.createLinearGradient(-r * 0.44, -r * 0.44, r * 0.44, r * 0.44);
  hubGrad.addColorStop(0, "#52606d");
  hubGrad.addColorStop(0.45, "#273342");
  hubGrad.addColorStop(1, "#0f172a");
  traceRegularOctagon(ctx, r * 0.44, Math.PI / 8);
  ctx.fillStyle = hubGrad;
  ctx.fill();
  ctx.strokeStyle = "#7c8ea0";
  ctx.lineWidth = lineBase * 1.1;
  ctx.stroke();

  // Inner raised command deck
  traceRegularOctagon(ctx, r * 0.28, Math.PI / 8);
  ctx.fillStyle = "#1e293b";
  ctx.fill();
  ctx.strokeStyle = "#64748b";
  ctx.lineWidth = lineBase * 0.85;
  ctx.stroke();

  // Armor panel seam lines on hub
  ctx.strokeStyle = "rgba(15, 23, 42, 0.7)";
  ctx.lineWidth = lineBase * 0.7;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    ctx.moveTo(Math.cos(a) * r * 0.28, Math.sin(a) * r * 0.28);
    ctx.lineTo(Math.cos(a) * r * 0.44, Math.sin(a) * r * 0.44);
  }
  ctx.stroke();

  // Central reactor / sensor core
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.13, 0, Math.PI * 2);
  ctx.fillStyle = "#0b1320";
  ctx.fill();
  ctx.strokeStyle = "rgba(34, 211, 238, 0.55)";
  ctx.lineWidth = lineBase * 1.1;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.055, 0, Math.PI * 2);
  ctx.fillStyle = "#22d3ee";
  ctx.fill();
}
