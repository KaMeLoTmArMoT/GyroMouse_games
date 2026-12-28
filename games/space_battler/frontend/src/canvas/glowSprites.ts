// Pre-baked radial glow and projectile sprites to avoid per-frame createRadialGradient and shadowBlur.

const sprites = new Map<string, HTMLCanvasElement>();
const size = 64;
const shieldSprites = new Map<number, HTMLCanvasElement>();
const plasmaSprites: { blue?: HTMLCanvasElement; red?: HTMLCanvasElement } = {};
const streakSprites = new Map<string, HTMLCanvasElement>();
const compositeProjectileSprites = new Map<string, HTMLCanvasElement>();
let explosionCoreCached: HTMLCanvasElement | null | undefined;
let shieldImpactCached: HTMLCanvasElement | null | undefined;
let radiationTileCached: HTMLCanvasElement | null | undefined;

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

export type ProjectileStreakVariant =
  | "plasma_blue"
  | "plasma_red"
  | "rail_blue"
  | "rail_red"
  | "plume_blue"
  | "plume_red"
  | "flak_blue"
  | "flak_red";

/**
 * Pre-baked horizontal streak/plume sprites oriented pointing +X (tail at x=0, hot head at right).
 * Reused across all projectiles with zero shadowBlur and zero per-frame gradient allocations.
 */
export function projectileStreakSprite(variant: ProjectileStreakVariant): HTMLCanvasElement | null {
  const cached = streakSprites.get(variant);
  if (cached) return cached;

  const w = 64;
  const h = 24;
  const cy = h / 2;

  const canvas = createSpriteCanvas(w, h, (ctx) => {
    const isBlue = variant.endsWith("_blue");
    const kind = variant.slice(0, variant.lastIndexOf("_"));

    if (kind === "plume") {
      // Tapered exhaust cone attached to nozzle at x=62, fading left to x=0.
      const grad = ctx.createLinearGradient(62, cy, 0, cy);
      if (isBlue) {
        grad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
        grad.addColorStop(0.18, "rgba(165, 243, 252, 0.85)");
        grad.addColorStop(0.5, "rgba(14, 165, 233, 0.36)");
        grad.addColorStop(1, "rgba(14, 165, 233, 0)");
      } else {
        grad.addColorStop(0, "rgba(255, 250, 220, 0.95)");
        grad.addColorStop(0.2, "rgba(251, 146, 60, 0.82)");
        grad.addColorStop(0.52, "rgba(220, 38, 38, 0.38)");
        grad.addColorStop(1, "rgba(168, 85, 247, 0)");
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(62, cy - 3.6);
      ctx.quadraticCurveTo(34, cy - 7.5, 0, cy - 0.6);
      ctx.lineTo(0, cy + 0.6);
      ctx.quadraticCurveTo(34, cy + 7.5, 62, cy + 3.6);
      ctx.closePath();
      ctx.fill();

      // Inner bright core needle
      const inner = ctx.createLinearGradient(62, cy, 18, cy);
      inner.addColorStop(0, "rgba(255, 255, 255, 1)");
      inner.addColorStop(0.45, isBlue ? "rgba(186, 230, 253, 0.7)" : "rgba(254, 215, 170, 0.75)");
      inner.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.moveTo(62, cy - 1.6);
      ctx.lineTo(18, cy);
      ctx.lineTo(62, cy + 1.6);
      ctx.closePath();
      ctx.fill();
      return;
    }

    if (kind === "rail") {
      // Wide ionized wake stretching behind a bright kinetic nose flare at x=54.
      const wake = ctx.createLinearGradient(58, cy, 0, cy);
      if (isBlue) {
        wake.addColorStop(0, "rgba(255, 255, 255, 0.92)");
        wake.addColorStop(0.14, "rgba(186, 230, 253, 0.78)");
        wake.addColorStop(0.45, "rgba(56, 189, 248, 0.34)");
        wake.addColorStop(1, "rgba(14, 165, 233, 0)");
      } else {
        wake.addColorStop(0, "rgba(255, 251, 235, 0.95)");
        wake.addColorStop(0.14, "rgba(253, 186, 116, 0.8)");
        wake.addColorStop(0.45, "rgba(239, 68, 68, 0.36)");
        wake.addColorStop(1, "rgba(234, 88, 12, 0)");
      }
      ctx.fillStyle = wake;
      ctx.beginPath();
      ctx.moveTo(60, cy);
      ctx.quadraticCurveTo(50, cy - 10, 0, cy - 1.2);
      ctx.lineTo(0, cy + 1.2);
      ctx.quadraticCurveTo(50, cy + 10, 60, cy);
      ctx.closePath();
      ctx.fill();

      // Forward radial flare around slug tip
      const flare = ctx.createRadialGradient(53, cy, 0, 53, cy, 10);
      flare.addColorStop(0, "rgba(255, 255, 255, 0.95)");
      flare.addColorStop(0.35, isBlue ? "rgba(125, 211, 252, 0.55)" : "rgba(251, 146, 60, 0.55)");
      flare.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = flare;
      ctx.fillRect(42, cy - 11, 22, 22);
      return;
    }

    if (kind === "flak") {
      const grad = ctx.createLinearGradient(58, cy, 2, cy);
      if (isBlue) {
        grad.addColorStop(0, "rgba(255, 251, 235, 0.95)");
        grad.addColorStop(0.22, "rgba(253, 224, 71, 0.78)");
        grad.addColorStop(0.55, "rgba(249, 115, 22, 0.36)");
        grad.addColorStop(1, "rgba(234, 88, 12, 0)");
      } else {
        grad.addColorStop(0, "rgba(255, 241, 242, 0.95)");
        grad.addColorStop(0.22, "rgba(251, 113, 133, 0.78)");
        grad.addColorStop(0.55, "rgba(220, 38, 38, 0.36)");
        grad.addColorStop(1, "rgba(153, 27, 27, 0)");
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(60, cy);
      ctx.quadraticCurveTo(46, cy - 7, 2, cy - 0.8);
      ctx.lineTo(2, cy + 0.8);
      ctx.quadraticCurveTo(46, cy + 7, 60, cy);
      ctx.closePath();
      ctx.fill();
      return;
    }

    // Default: "plasma" elongated dart halo
    const grad = ctx.createLinearGradient(60, cy, 0, cy);
    if (isBlue) {
      grad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
      grad.addColorStop(0.22, "rgba(125, 211, 252, 0.82)");
      grad.addColorStop(0.55, "rgba(14, 165, 233, 0.35)");
      grad.addColorStop(1, "rgba(14, 165, 233, 0)");
    } else {
      grad.addColorStop(0, "rgba(255, 241, 242, 0.95)");
      grad.addColorStop(0.2, "rgba(252, 165, 165, 0.82)");
      grad.addColorStop(0.52, "rgba(220, 38, 38, 0.4)");
      grad.addColorStop(1, "rgba(168, 85, 247, 0)");
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(62, cy);
    ctx.quadraticCurveTo(48, cy - 10, 0, cy - 0.8);
    ctx.lineTo(0, cy + 0.8);
    ctx.quadraticCurveTo(48, cy + 10, 62, cy);
    ctx.closePath();
    ctx.fill();

    const tip = ctx.createRadialGradient(50, cy, 0, 50, cy, 7.5);
    tip.addColorStop(0, "rgba(255, 255, 255, 0.98)");
    tip.addColorStop(0.45, isBlue ? "rgba(186, 230, 253, 0.6)" : "rgba(254, 202, 202, 0.6)");
    tip.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = tip;
    ctx.fillRect(41, cy - 8, 18, 16);
  });

  if (canvas) streakSprites.set(variant, canvas);
  return canvas;
}

export type ProjectileCompositeVariant =
  | "plasma_heavy_blue"
  | "plasma_heavy_red"
  | "plasma_light_blue"
  | "plasma_light_red"
  | "rail_blue"
  | "rail_red"
  | "flak_blue"
  | "flak_red"
  | "pd_blue"
  | "pd_red"
  | "missile_blue"
  | "missile_red";

/**
 * Pre-baked composite projectile sprites (halo + crisp vector core, or complete missile hull)
 * oriented pointing +X. Collapses multi-pass vector tracers into a single drawImage per bolt.
 */
export function projectileCompositeSprite(
  variant: ProjectileCompositeVariant,
): HTMLCanvasElement | null {
  const cached = compositeProjectileSprites.get(variant);
  if (cached) return cached;

  const isBlue = variant.endsWith("_blue");
  let canvas: HTMLCanvasElement | null = null;

  if (variant.startsWith("plasma_")) {
    const isHeavy = variant.startsWith("plasma_heavy_");
    const w = 128;
    const h = 48;
    const haloLenF = isHeavy ? 1.38 : 1.45;
    const haloHF = isHeavy ? 2.55 : 3.0;
    const minX = 0.36 - 0.88 * haloLenF;
    const sx = (x: number): number => ((x - minX) / haloLenF) * w;
    const sy = (y: number): number => (y / haloHF + 0.5) * h;
    const halo = projectileStreakSprite(isBlue ? "plasma_blue" : "plasma_red");

    canvas = createSpriteCanvas(w, h, (ctx) => {
      if (halo) ctx.drawImage(halo, 0, 0, w, h);

      ctx.fillStyle = isBlue ? "#7dd3fc" : "#fca5a5";
      ctx.beginPath();
      ctx.moveTo(sx(0.36), sy(0));
      ctx.lineTo(sx(0.12), sy(-0.5));
      ctx.lineTo(sx(-0.64), sy(0));
      ctx.lineTo(sx(0.12), sy(0.5));
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = isBlue ? "#ffffff" : "#fff1f2";
      ctx.beginPath();
      ctx.moveTo(sx(0.36 * 0.94), sy(0));
      ctx.lineTo(sx(0.16), sy(-0.25));
      ctx.lineTo(sx(-0.2), sy(0));
      ctx.lineTo(sx(0.16), sy(0.25));
      ctx.closePath();
      ctx.fill();
    });
  } else if (variant.startsWith("rail_")) {
    const w = 160;
    const h = 40;
    const len = 18;
    const wid = 1;
    const headX = len * 0.24;
    const tailX = -len * 0.76;
    const wakeLen = len * 1.15;
    const wakeH = wid * 4.2;
    const minX = headX - wakeLen * 0.9;
    const sx = (x: number): number => ((x - minX) / wakeLen) * w;
    const sy = (y: number): number => (y / wakeH + 0.5) * h;
    const wake = projectileStreakSprite(isBlue ? "rail_blue" : "rail_red");

    canvas = createSpriteCanvas(w, h, (ctx) => {
      if (wake) ctx.drawImage(wake, 0, 0, w, h);

      ctx.fillStyle = isBlue ? "rgba(56, 189, 248, 0.58)" : "rgba(249, 115, 22, 0.62)";
      ctx.beginPath();
      ctx.moveTo(sx(headX + wid * 0.2), sy(0));
      ctx.lineTo(sx(headX - wid * 0.5), sy(-wid * 0.42));
      ctx.lineTo(sx(tailX), sy(0));
      ctx.lineTo(sx(headX - wid * 0.5), sy(wid * 0.42));
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = isBlue ? "rgba(186, 230, 253, 0.72)" : "rgba(254, 215, 170, 0.72)";
      ctx.beginPath();
      ctx.moveTo(sx(headX + wid * 0.2), sy(0));
      ctx.lineTo(sx(headX - len * 0.14), sy(-wid * 0.22));
      ctx.lineTo(sx(-len * 0.76 * 0.68), sy(0));
      ctx.lineTo(sx(headX - len * 0.14), sy(wid * 0.22));
      ctx.closePath();
      ctx.fill();

      const slugTail = headX - len * 0.28;
      ctx.fillStyle = isBlue ? "#f1f5f9" : "#fed7aa";
      ctx.beginPath();
      ctx.moveTo(sx(headX + wid * 0.45), sy(0));
      ctx.lineTo(sx(headX - wid * 0.35), sy(-wid * 0.42));
      ctx.lineTo(sx(slugTail), sy(-wid * 0.24));
      ctx.lineTo(sx(slugTail - wid * 0.8), sy(0));
      ctx.lineTo(sx(slugTail), sy(wid * 0.24));
      ctx.lineTo(sx(headX - wid * 0.35), sy(wid * 0.42));
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(sx(headX + wid * 0.35), sy(0));
      ctx.lineTo(sx(headX - len * 0.08), sy(-wid * 0.18));
      ctx.lineTo(sx(headX - len * 0.22), sy(0));
      ctx.lineTo(sx(headX - len * 0.08), sy(wid * 0.18));
      ctx.closePath();
      ctx.fill();
    });
  } else if (variant.startsWith("flak_") || variant.startsWith("pd_")) {
    const isFlak = variant.startsWith("flak_");
    const w = 96;
    const h = 32;
    const len = isFlak ? 10.0 : 6.8;
    const wid = isFlak ? 1.35 : 0.75;
    const headX = len * 0.34;
    const tailX = -len * 0.66;
    const glowLen = len * 1.26;
    const glowH = wid * (isFlak ? 2.9 : 2.6);
    const minX = headX - glowLen * 0.88;
    const sx = (x: number): number => ((x - minX) / glowLen) * w;
    const sy = (y: number): number => (y / glowH + 0.5) * h;
    const glow = projectileStreakSprite(isBlue ? "flak_blue" : "flak_red");

    canvas = createSpriteCanvas(w, h, (ctx) => {
      if (glow) ctx.drawImage(glow, 0, 0, w, h);

      ctx.fillStyle = isBlue ? "#fb923c" : "#f43f5e";
      ctx.beginPath();
      ctx.moveTo(sx(headX + wid * 0.2), sy(0));
      ctx.lineTo(sx(headX - wid * 0.35), sy(-wid * 0.48));
      ctx.lineTo(sx(tailX), sy(0));
      ctx.lineTo(sx(headX - wid * 0.35), sy(wid * 0.48));
      ctx.closePath();
      ctx.fill();

      ctx.save();
      ctx.translate(sx(headX), sy(0));
      ctx.scale(w / glowLen, h / glowH);
      ctx.fillStyle = isBlue ? "#fef08a" : "#ffe4e6";
      ctx.beginPath();
      ctx.arc(0, 0, wid * 0.46, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  } else {
    // Complete missile hull sprite (fins + fuselage + nosecone + structural bands + team stripe).
    const w = 96;
    const h = 64;
    const len = 11.5;
    const wid = 3.6;
    const halfL = len * 0.5;
    const halfW = wid * 0.5;
    const scaleX = w / (len * 1.14);
    const scaleY = h / (wid * 1.9);

    canvas = createSpriteCanvas(w, h, (ctx) => {
      ctx.translate(len * 0.58 * scaleX, wid * 0.95 * scaleY);
      ctx.scale(scaleX, scaleY);

      ctx.fillStyle = isBlue ? "#475569" : "#4c0519";
      ctx.strokeStyle = isBlue ? "#94a3b8" : "#be123c";
      ctx.lineWidth = 0.35;
      ctx.beginPath();
      if (isBlue) {
        ctx.moveTo(-halfL * 0.35, -halfW * 0.8);
        ctx.lineTo(-halfL * 0.95, -halfW * 1.62);
        ctx.lineTo(-halfL * 1.02, -halfW * 1.25);
        ctx.lineTo(-halfL * 0.86, -halfW * 0.72);
        ctx.closePath();
        ctx.moveTo(-halfL * 0.35, halfW * 0.8);
        ctx.lineTo(-halfL * 0.95, halfW * 1.62);
        ctx.lineTo(-halfL * 1.02, halfW * 1.25);
        ctx.lineTo(-halfL * 0.86, halfW * 0.72);
        ctx.closePath();
      } else {
        ctx.moveTo(-halfL * 0.15, -halfW * 0.8);
        ctx.quadraticCurveTo(-halfL * 0.7, -halfW * 1.7, -halfL * 1.04, -halfW * 1.28);
        ctx.lineTo(-halfL * 0.84, -halfW * 0.72);
        ctx.closePath();
        ctx.moveTo(-halfL * 0.15, halfW * 0.8);
        ctx.quadraticCurveTo(-halfL * 0.7, halfW * 1.7, -halfL * 1.04, halfW * 1.28);
        ctx.lineTo(-halfL * 0.84, halfW * 0.72);
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      if (isBlue) {
        ctx.moveTo(-halfL * 0.96, -halfW * 0.68);
        ctx.lineTo(-halfL * 0.78, -halfW * 0.88);
        ctx.lineTo(halfL * 0.34, -halfW * 0.88);
        ctx.lineTo(halfL * 0.76, -halfW * 0.52);
        ctx.lineTo(halfL, 0);
        ctx.lineTo(halfL * 0.76, halfW * 0.52);
        ctx.lineTo(halfL * 0.34, halfW * 0.88);
        ctx.lineTo(-halfL * 0.78, halfW * 0.88);
        ctx.lineTo(-halfL * 0.96, halfW * 0.68);
      } else {
        ctx.moveTo(-halfL * 0.96, 0);
        ctx.quadraticCurveTo(-halfL * 0.5, -halfW * 1.12, halfL * 0.3, -halfW * 0.86);
        ctx.quadraticCurveTo(halfL * 0.78, -halfW * 0.62, halfL, 0);
        ctx.quadraticCurveTo(halfL * 0.78, halfW * 0.62, halfL * 0.3, halfW * 0.86);
        ctx.quadraticCurveTo(-halfL * 0.5, halfW * 1.12, -halfL * 0.96, 0);
      }
      ctx.closePath();
      ctx.fillStyle = isBlue ? "#cbd5e1" : "#881337";
      ctx.fill();
      ctx.strokeStyle = isBlue ? "#334155" : "#fb7185";
      ctx.lineWidth = 0.38;
      ctx.stroke();

      ctx.beginPath();
      if (isBlue) {
        ctx.moveTo(halfL * 0.34, -halfW * 0.82);
        ctx.lineTo(halfL * 0.76, -halfW * 0.5);
        ctx.lineTo(halfL, 0);
        ctx.lineTo(halfL * 0.76, halfW * 0.5);
        ctx.lineTo(halfL * 0.34, halfW * 0.82);
      } else {
        ctx.moveTo(halfL * 0.32, -halfW * 0.8);
        ctx.quadraticCurveTo(halfL * 0.78, -halfW * 0.58, halfL, 0);
        ctx.quadraticCurveTo(halfL * 0.78, halfW * 0.58, halfL * 0.32, halfW * 0.8);
      }
      ctx.closePath();
      ctx.fillStyle = isBlue ? "#f8fafc" : "#fb923c";
      ctx.fill();

      ctx.strokeStyle = isBlue ? "#475569" : "#4c0519";
      ctx.lineWidth = 0.42;
      ctx.beginPath();
      ctx.moveTo(halfL * 0.32, -halfW * 0.84);
      ctx.lineTo(halfL * 0.32, halfW * 0.84);
      ctx.moveTo(-halfL * 0.28, -halfW * 0.86);
      ctx.lineTo(-halfL * 0.28, halfW * 0.86);
      ctx.stroke();

      ctx.fillStyle = isBlue ? "#0ea5e9" : "#f43f5e";
      ctx.fillRect(halfL * 0.08, -halfW * 0.82, halfL * 0.18, wid * 0.82);
    });
  }

  if (canvas) compositeProjectileSprites.set(variant, canvas);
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
    glow.addColorStop(0, "rgba(255, 255, 255, 0.98)");
    glow.addColorStop(0.2, "rgba(186, 245, 255, 0.88)");
    glow.addColorStop(0.45, "rgba(56, 189, 248, 0.42)");
    glow.addColorStop(0.75, "rgba(14, 165, 233, 0.12)");
    glow.addColorStop(1, "rgba(56, 189, 248, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 64, 64);
  });
  return shieldImpactCached;
}

/**
 * Seamless tileable 256×256 radiation interference grain & micro scanline texture.
 * Generated once lazily to avoid per-frame pseudo-random fillRect loops.
 */
export function radiationTileCanvas(): HTMLCanvasElement | null {
  if (radiationTileCached !== undefined) return radiationTileCached;
  const tileSize = 256;
  radiationTileCached = createSpriteCanvas(tileSize, tileSize, (ctx) => {
    // Deterministic LCG seeded for reproducible organic static grain
    let seed = 0x5a3c9f1d;
    const rand = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // Very faint horizontal interference scanlines every 4px
    ctx.fillStyle = "rgba(167, 243, 208, 0.045)";
    for (let y = 0; y < tileSize; y += 4) {
      if (rand() < 0.55) {
        ctx.fillRect(0, y, tileSize, 1);
      }
    }

    // Sparse crisp horizontal sensor streak specks (pale green-cyan)
    for (let i = 0; i < 640; i++) {
      const x = Math.floor(rand() * tileSize);
      const y = Math.floor(rand() * tileSize);
      const w = 1 + Math.floor(rand() * 4);
      const alpha = 0.06 + rand() * 0.22;
      ctx.fillStyle =
        rand() < 0.14 ? `rgba(250, 204, 21, ${alpha * 0.9})` : `rgba(197, 255, 218, ${alpha})`;
      ctx.fillRect(x, y, w, 1);
      // Wrap across tile boundary for seamless tiling
      if (x + w > tileSize) {
        ctx.fillRect(0, y, x + w - tileSize, 1);
      }
    }

    // Tiny bright ionized pixel pinpoints
    for (let i = 0; i < 140; i++) {
      const x = Math.floor(rand() * tileSize);
      const y = Math.floor(rand() * tileSize);
      ctx.fillStyle = `rgba(220, 252, 231, ${0.14 + rand() * 0.22})`;
      ctx.fillRect(x, y, 1, 1);
    }
  });
  return radiationTileCached;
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
