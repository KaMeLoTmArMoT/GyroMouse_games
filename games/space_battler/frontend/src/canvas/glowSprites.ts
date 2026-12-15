// Pre-baked radial glow and projectile sprites to avoid per-frame createRadialGradient and shadowBlur.

const sprites = new Map<string, HTMLCanvasElement>();
const size = 64;
const shieldSprites = new Map<number, HTMLCanvasElement>();
const plasmaSprites: { blue?: HTMLCanvasElement; red?: HTMLCanvasElement } = {};
let explosionCoreCached: HTMLCanvasElement | null | undefined;
let shieldImpactCached: HTMLCanvasElement | null | undefined;

function createSpriteCanvas(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  draw(ctx);
  return canvas;
}

/** Reuse a normalized shield gradient across radii and near-identical charge levels. */
export function shieldGlowSprite(strength: number): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const level = Math.round(Math.max(0, Math.min(1, strength)) * 64);
  const cached = shieldSprites.get(level);
  if (cached) return cached;
  const charge = level / 64;
  const canvas = createSpriteCanvas(128, 128, (ctx) => {
    ctx.beginPath();
    ctx.arc(64, 64, 64, 0, Math.PI * 2);
    ctx.clip();
    const glow = ctx.createRadialGradient(64, 64 - 64 * 0.12, 0, 64, 64, 64);
    glow.addColorStop(0, `rgba(125, 211, 252, ${0.025 + charge * 0.025})`);
    glow.addColorStop(0.68, `rgba(56, 189, 248, ${0.025 + charge * 0.035})`);
    glow.addColorStop(0.93, `rgba(103, 232, 249, ${0.09 + charge * 0.11})`);
    glow.addColorStop(1, `rgba(186, 245, 255, ${0.15 + charge * 0.2})`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 128, 128);
  });
  if (canvas) shieldSprites.set(level, canvas);
  return canvas;
}

export function glowSprite(color: string, coreColor?: string): HTMLCanvasElement | null {
  const key = coreColor ? `${coreColor}|${color}` : color;
  const cached = sprites.get(key);
  if (cached) return cached;
  const canvas = createSpriteCanvas(size, size, (ctx) => {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    if (coreColor) {
      gradient.addColorStop(0, coreColor);
      gradient.addColorStop(0.35, color);
    } else {
      gradient.addColorStop(0, color);
    }
    gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  });
  if (canvas) sprites.set(key, canvas);
  return canvas;
}

export function drawRadialGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  coreColor?: string,
): void {
  if (radius <= 0) return;
  const sprite = glowSprite(color, coreColor);
  if (sprite) {
    ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
    return;
  }
  ctx.fillStyle = coreColor ?? color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

export function plasmaBoltSprite(isBlue: boolean): HTMLCanvasElement | null {
  const cached = isBlue ? plasmaSprites.blue : plasmaSprites.red;
  if (cached) return cached;
  const canvas = createSpriteCanvas(32, 32, (ctx) => {
    const glow = ctx.createRadialGradient(16, 16, 2, 16, 16, 16);
    glow.addColorStop(0, isBlue ? "#e0f2fe" : "#fca5a5");
    glow.addColorStop(0.3, isBlue ? "#0ea5e9" : "#dc2626");
    if (!isBlue) glow.addColorStop(0.65, "#a855f7");
    glow.addColorStop(1, isBlue ? "rgba(14, 165, 233, 0)" : "rgba(168, 85, 247, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 32, 32);
  });
  if (canvas) {
    if (isBlue) plasmaSprites.blue = canvas;
    else plasmaSprites.red = canvas;
  }
  return canvas;
}

export function explosionCoreSprite(): HTMLCanvasElement | null {
  if (explosionCoreCached !== undefined) return explosionCoreCached;
  explosionCoreCached = createSpriteCanvas(128, 128, (ctx) => {
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, "rgba(255, 245, 180, 1)");
    gradient.addColorStop(0.35, "rgba(251, 146, 60, 0.85)");
    gradient.addColorStop(1, "rgba(154, 52, 18, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  });
  return explosionCoreCached;
}

export function shieldImpactGlowSprite(): HTMLCanvasElement | null {
  if (shieldImpactCached !== undefined) return shieldImpactCached;
  shieldImpactCached = createSpriteCanvas(64, 64, (ctx) => {
    const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    glow.addColorStop(0, "#ffffff");
    glow.addColorStop(0.35, "#a5f3fc");
    glow.addColorStop(1, "rgba(56, 189, 248, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 64, 64);
  });
  return shieldImpactCached;
}

export function drawGlowLine(
  ctx: CanvasRenderingContext2D,
  from: readonly number[],
  to: readonly number[],
  color: string,
  radius: number,
): void {
  const sprite = glowSprite(color);
  if (!sprite) return;
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  ctx.save();
  ctx.translate(from[0], from[1]);
  ctx.rotate(Math.atan2(to[1] - from[1], to[0] - from[0]));
  ctx.drawImage(sprite, 0, 0, 32, size, -radius, -radius, radius, radius * 2);
  if (length > 0) {
    ctx.drawImage(sprite, 31, 0, 2, size, 0, -radius, length, radius * 2);
  }
  ctx.drawImage(sprite, 32, 0, 32, size, length, -radius, radius, radius * 2);
  ctx.restore();
}
