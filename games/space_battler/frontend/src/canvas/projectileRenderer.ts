// Projectile and munitions renderer (plasma bolts, railgun kinetics, torpedoes) with high visibility

import { mountPosition } from "../engine/fireControl";
import type { ProjectileState, ShipState } from "../types/combat";
import type { LaserBeamEffect } from "./effects";
import {
  drawGlowLine,
  drawRadialGlow,
  projectileCompositeSprite,
  projectileStreakSprite,
} from "./glowSprites";

export function renderBeam(
  ctx: CanvasRenderingContext2D,
  beam: LaserBeamEffect,
  time: number,
): void {
  const alpha = beam.remainingDuration / beam.maxDuration;
  const shimmer = 0.85 + 0.15 * Math.sin(time * 24);
  ctx.save();
  ctx.globalAlpha = alpha * shimmer;
  ctx.strokeStyle = beam.harmonic
    ? beam.ownerTeam === 0
      ? "#38bdf8"
      : "#c084fc"
    : beam.ownerTeam === 0
      ? "#0284c7"
      : "#991b1b";
  // Canvas shadows are screen-space; compensate for the camera scale.
  const zoom = Math.hypot(ctx.getTransform().a, ctx.getTransform().b);
  drawGlowLine(ctx, beam.from, beam.to, beam.color, beam.width * 2 + 12 / zoom);
  ctx.lineWidth = beam.width * 4;
  ctx.beginPath();
  ctx.moveTo(...beam.from);
  ctx.lineTo(...beam.to);
  ctx.stroke();
  ctx.strokeStyle = beam.color;
  ctx.lineWidth = beam.width;
  ctx.stroke();
  if (beam.harmonic) {
    ctx.fillStyle = beam.ownerTeam === 0 ? "#a5f3fc" : "#e9d5ff";
    for (let i = 0; i < 3; i++) {
      const phase = (time * 0.8 + i / 3) % 1;
      const x = beam.from[0] + (beam.to[0] - beam.from[0]) * phase;
      const y = beam.from[1] + (beam.to[1] - beam.from[1]) * phase;
      ctx.beginPath();
      ctx.arc(x, y, beam.width * 1.15, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const radius = 8 + 2 * Math.sin(time * 31);
  drawRadialGlow(ctx, beam.to[0], beam.to[1], radius, beam.color, "#ffffff");
  ctx.restore();
}

/**
 * Compute an effective world-space dimension that respects a crisp minimum screen-space pixel size
 * when zoomed far out, without inflating projectiles up close.
 */
function sizedWorld(worldDim: number, minScreenPx: number, invZoom: number): number {
  const minWorld = minScreenPx * invZoom;
  return worldDim > minWorld ? worldDim : minWorld;
}

const projectileSeedCache = new WeakMap<ProjectileState, number>();

/** Deterministic per-projectile hash in [0, 1) cached per ProjectileState instance. */
export function projectileSeed(p: ProjectileState): number {
  const cached = projectileSeedCache.get(p);
  if (cached !== undefined) return cached;
  const id = p.id;
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const seed = (h >>> 0) / 4294967296;
  projectileSeedCache.set(p, seed);
  return seed;
}

function drawPlasmaBolt(
  ctx: CanvasRenderingContext2D,
  composite: HTMLCanvasElement | null,
  ox: number,
  oy: number,
  len: number,
  wid: number,
  isBlue: boolean,
  isHeavy: boolean,
): void {
  const headX = ox + len * 0.36;
  if (composite) {
    const haloLen = len * (isHeavy ? 1.38 : 1.45);
    const haloH = wid * (isHeavy ? 2.55 : 3.0);
    ctx.drawImage(composite, headX - haloLen * 0.88, oy - haloH * 0.5, haloLen, haloH);
    return;
  }

  const tailX = ox - len * 0.64;
  // Crisp tapered bolt core (headless fallback when offscreen canvas is unavailable)
  ctx.fillStyle = isBlue ? "#7dd3fc" : "#fca5a5";
  ctx.beginPath();
  ctx.moveTo(headX, oy);
  ctx.lineTo(headX - len * 0.24, oy - wid * 0.5);
  ctx.lineTo(tailX, oy);
  ctx.lineTo(headX - len * 0.24, oy + wid * 0.5);
  ctx.closePath();
  ctx.fill();

  // White-hot inner tip
  ctx.fillStyle = isBlue ? "#ffffff" : "#fff1f2";
  ctx.beginPath();
  ctx.moveTo(ox + len * 0.36 * 0.94, oy);
  ctx.lineTo(headX - len * 0.2, oy - wid * 0.25);
  ctx.lineTo(headX - len * 0.56, oy);
  ctx.lineTo(headX - len * 0.2, oy + wid * 0.25);
  ctx.closePath();
  ctx.fill();
}

function drawRailTracer(
  ctx: CanvasRenderingContext2D,
  composite: HTMLCanvasElement | null,
  ox: number,
  oy: number,
  len: number,
  wid: number,
  isBlue: boolean,
): void {
  const headX = ox + len * 0.24;
  if (composite) {
    const wakeLen = len * 1.15;
    const wakeH = wid * 4.2;
    ctx.drawImage(composite, headX - wakeLen * 0.9, oy - wakeH * 0.5, wakeLen, wakeH);
    return;
  }

  const tailX = ox - len * 0.76;
  // Tapered razor-sharp ionized wake (headless fallback)
  ctx.fillStyle = isBlue ? "rgba(56, 189, 248, 0.58)" : "rgba(249, 115, 22, 0.62)";
  ctx.beginPath();
  ctx.moveTo(headX + wid * 0.2, oy);
  ctx.lineTo(headX - wid * 0.5, oy - wid * 0.42);
  ctx.lineTo(tailX, oy);
  ctx.lineTo(headX - wid * 0.5, oy + wid * 0.42);
  ctx.closePath();
  ctx.fill();

  // Inner bright core wake streak
  ctx.fillStyle = isBlue ? "rgba(186, 230, 253, 0.72)" : "rgba(254, 215, 170, 0.72)";
  ctx.beginPath();
  ctx.moveTo(headX + wid * 0.2, oy);
  ctx.lineTo(headX - len * 0.14, oy - wid * 0.22);
  ctx.lineTo(ox - len * 0.76 * 0.68, oy);
  ctx.lineTo(headX - len * 0.14, oy + wid * 0.22);
  ctx.closePath();
  ctx.fill();

  // Solid high-velocity kinetic slug core
  const slugTail = headX - len * 0.28;
  ctx.fillStyle = isBlue ? "#f1f5f9" : "#fed7aa";
  ctx.beginPath();
  ctx.moveTo(headX + wid * 0.45, oy);
  ctx.lineTo(headX - wid * 0.35, oy - wid * 0.42);
  ctx.lineTo(slugTail, oy - wid * 0.24);
  ctx.lineTo(slugTail - wid * 0.8, oy);
  ctx.lineTo(slugTail, oy + wid * 0.24);
  ctx.lineTo(headX - wid * 0.35, oy + wid * 0.42);
  ctx.closePath();
  ctx.fill();

  // White-hot leading ridge
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(headX + wid * 0.35, oy);
  ctx.lineTo(headX - len * 0.08, oy - wid * 0.18);
  ctx.lineTo(headX - len * 0.22, oy);
  ctx.lineTo(headX - len * 0.08, oy + wid * 0.18);
  ctx.closePath();
  ctx.fill();
}

function drawPdTracer(
  ctx: CanvasRenderingContext2D,
  composite: HTMLCanvasElement | null,
  ox: number,
  oy: number,
  len: number,
  wid: number,
  isBlue: boolean,
  isFlak: boolean,
): void {
  const headX = ox + len * 0.34;
  if (composite) {
    const glowLen = len * 1.26;
    const glowH = wid * (isFlak ? 2.9 : 2.6);
    ctx.drawImage(composite, headX - glowLen * 0.88, oy - glowH * 0.5, glowLen, glowH);
    return;
  }

  const tailX = ox - len * 0.66;
  // Tapered sharp needle tracer body (headless fallback)
  ctx.fillStyle = isBlue ? "#fb923c" : "#f43f5e";
  ctx.beginPath();
  ctx.moveTo(headX + wid * 0.2, oy);
  ctx.lineTo(headX - wid * 0.35, oy - wid * 0.48);
  ctx.lineTo(tailX, oy);
  ctx.lineTo(headX - wid * 0.35, oy + wid * 0.48);
  ctx.closePath();
  ctx.fill();

  // Crisp incandescent tip
  ctx.fillStyle = isBlue ? "#fef08a" : "#ffe4e6";
  ctx.beginPath();
  ctx.arc(headX, oy, wid * 0.46, 0, Math.PI * 2);
  ctx.fill();
}

export function renderProjectile(
  ctx: CanvasRenderingContext2D,
  p: ProjectileState,
  plumeAlpha = 1,
  zoom?: number,
  baseTransform?: DOMMatrix | null,
  scale = 1,
): void {
  const [x, y] = p.pos;
  const isBlue = p.ownerTeam === 0;
  const effectiveZoom =
    zoom !== undefined
      ? zoom
      : baseTransform
        ? Math.hypot(baseTransform.a, baseTransform.b)
        : Math.hypot(ctx.getTransform().a, ctx.getTransform().b);
  const invZoom = 1 / Math.max(0.02, effectiveZoom);
  const seed = projectileSeed(p);
  const side = seed < 0.5 ? -1 : 1;

  if (baseTransform) {
    const vx = p.velocity[0];
    const vy = p.velocity[1];
    const speed = Math.hypot(vx, vy);
    const c0 = (speed > 1e-6 ? vx / speed : 1) * scale;
    const s0 = (speed > 1e-6 ? vy / speed : 0) * scale;
    const { a, b, c, d, e, f } = baseTransform;
    ctx.setTransform(
      a * c0 + c * s0,
      b * c0 + d * s0,
      c * c0 - a * s0,
      d * c0 - b * s0,
      a * x + c * y + e,
      b * x + d * y + f,
    );
  } else {
    const angle = Math.atan2(p.velocity[1], p.velocity[0]);
    ctx.save();
    ctx.translate(x, y);
    if (scale !== 1) ctx.scale(scale, scale);
    ctx.rotate(angle);
  }

  switch (p.weaponType) {
    case "plasma": {
      // Distinguish tiny strike-craft plasma darts (Mosquito dmg=20) from heavy capital batteries (dmg=130).
      const isHeavy = p.damage >= 60;
      const len = isHeavy ? sizedWorld(18.5, 9.0, invZoom) : sizedWorld(2.2, 4.2, invZoom);
      const wid = isHeavy ? sizedWorld(2.7, 2.2, invZoom) : sizedWorld(0.65, 1.5, invZoom);
      const sprite = projectileCompositeSprite(
        isHeavy
          ? isBlue
            ? "plasma_heavy_blue"
            : "plasma_heavy_red"
          : isBlue
            ? "plasma_light_blue"
            : "plasma_light_red",
      );

      if (isHeavy) {
        // Twin staggered capital plasma micro-salvo (zero extra sim state).
        const lag = len * (0.34 + 0.14 * seed);
        const lat = wid * (0.95 + 0.25 * seed);
        const prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = prevAlpha * 0.82;
        drawPlasmaBolt(ctx, sprite, -lag, -side * lat, len * 0.82, wid * 0.8, isBlue, true);
        ctx.globalAlpha = prevAlpha;
        drawPlasmaBolt(ctx, sprite, 0, side * lat * 0.45, len, wid, isBlue, true);
      } else {
        // Keep mosquito / strike-craft plasma strictly tiny and single.
        drawPlasmaBolt(ctx, sprite, 0, 0, len, wid, isBlue, false);
      }
      break;
    }

    case "railgun": {
      // Scale clearly between secondary railguns and giant main-caliber broadside railguns (dmg=260).
      const isMainCaliber = p.damage >= 180;
      const len = isMainCaliber ? sizedWorld(48.0, 14.0, invZoom) : sizedWorld(25.0, 9.0, invZoom);
      const wid = isMainCaliber ? sizedWorld(2.5, 2.2, invZoom) : sizedWorld(1.45, 1.5, invZoom);
      const sprite = projectileCompositeSprite(isBlue ? "rail_blue" : "rail_red");
      const prevAlpha = ctx.globalAlpha;

      if (isMainCaliber) {
        // Bold triple hyper-velocity broadside streak cluster (dominant slug + 2 staggered flankers).
        const lagA = len * (0.2 + 0.08 * seed);
        const lagB = len * (0.36 + 0.1 * (1 - seed));
        const lat = wid * (1.75 + 0.35 * seed);
        ctx.globalAlpha = prevAlpha * 0.72;
        drawRailTracer(ctx, sprite, -lagB, side * lat * 1.05, len * 0.66, wid * 0.62, isBlue);
        ctx.globalAlpha = prevAlpha * 0.84;
        drawRailTracer(ctx, sprite, -lagA, -side * lat, len * 0.78, wid * 0.72, isBlue);
        ctx.globalAlpha = prevAlpha;
        drawRailTracer(ctx, sprite, 0, 0, len, wid, isBlue);
      } else {
        // Twin staggered kinetic railgun tracers.
        const lag = len * (0.26 + 0.1 * seed);
        const lat = wid * (1.35 + 0.3 * seed);
        ctx.globalAlpha = prevAlpha * 0.78;
        drawRailTracer(ctx, sprite, -lag, -side * lat, len * 0.74, wid * 0.7, isBlue);
        ctx.globalAlpha = prevAlpha;
        drawRailTracer(ctx, sprite, 0, side * lat * 0.35, len, wid, isBlue);
      }
      break;
    }

    case "point_defense": {
      const isFlak = Boolean(p.isFlakBurst || p.weapon?.flak);
      const len = isFlak ? sizedWorld(10.0, 5.2, invZoom) : sizedWorld(6.8, 4.2, invZoom);
      const wid = isFlak ? sizedWorld(1.35, 1.4, invZoom) : sizedWorld(0.75, 1.1, invZoom);
      const sprite = projectileCompositeSprite(
        isFlak ? (isBlue ? "flak_blue" : "flak_red") : isBlue ? "pd_blue" : "pd_red",
      );
      const prevAlpha = ctx.globalAlpha;

      if (isFlak) {
        // Triple staggered flak tracer micro-burst.
        const lagA = len * (0.48 + 0.18 * seed);
        const lagB = len * (0.86 + 0.22 * (1 - seed));
        const lat = wid * (1.6 + 0.5 * seed);
        ctx.globalAlpha = prevAlpha * 0.7;
        drawPdTracer(ctx, sprite, -lagB, side * lat * 1.15, len * 0.72, wid * 0.75, isBlue, true);
        ctx.globalAlpha = prevAlpha * 0.85;
        drawPdTracer(ctx, sprite, -lagA, -side * lat, len * 0.84, wid * 0.85, isBlue, true);
        ctx.globalAlpha = prevAlpha;
        drawPdTracer(ctx, sprite, 0, 0, len, wid, isBlue, true);
      } else {
        // Twin staggered PD / autocannon tracer pair.
        const lag = len * (0.58 + 0.22 * seed);
        const lat = wid * (1.15 + 0.35 * seed);
        ctx.globalAlpha = prevAlpha * 0.78;
        drawPdTracer(ctx, sprite, -lag, -side * lat, len * 0.82, wid * 0.85, isBlue, false);
        ctx.globalAlpha = prevAlpha;
        drawPdTracer(ctx, sprite, 0, side * lat * 0.3, len, wid, isBlue, false);
      }
      break;
    }

    case "missile": {
      // Proportional sleek torpedo/missile (bomber size=11 -> hull ~11.5 long × ~3.6 wide).
      const len = sizedWorld(11.5, 8.0, invZoom);
      const wid = sizedWorld(3.6, 2.8, invZoom);
      const halfL = len * 0.5;
      const halfW = wid * 0.5;

      // Tapered propellant exhaust plume (pre-baked sprite, zero shadowBlur).
      const plumeSprite = projectileStreakSprite(isBlue ? "plume_blue" : "plume_red");
      const plumeLen = len * 0.95;
      const plumeH = wid * 1.45;
      if (plumeSprite && plumeAlpha > 0.02) {
        const prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = prevAlpha * plumeAlpha;
        ctx.drawImage(plumeSprite, -halfL - plumeLen + 0.6, -plumeH * 0.5, plumeLen, plumeH);
        ctx.globalAlpha = prevAlpha;
      }

      const hullSprite = projectileCompositeSprite(isBlue ? "missile_blue" : "missile_red");
      if (hullSprite) {
        ctx.drawImage(hullSprite, -len * 0.58, -wid * 0.95, len * 1.14, wid * 1.9);
      } else {
        // Stabilizer fins (behind body collar)
        ctx.fillStyle = isBlue ? "#475569" : "#4c0519";
        ctx.strokeStyle = isBlue ? "#94a3b8" : "#be123c";
        ctx.lineWidth = Math.max(0.25, 0.55 * invZoom);
        ctx.beginPath();
        if (isBlue) {
          // Swept angular Terran fins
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
          // Curved organic alien vanes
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

        // Main armored torpedo fuselage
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
        ctx.lineWidth = Math.max(0.28, 0.6 * invZoom);
        ctx.stroke();

        // Nosecone warhead cap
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

        // Structural body bands & specular dorsal highlight
        ctx.strokeStyle = isBlue ? "#475569" : "#4c0519";
        ctx.lineWidth = Math.max(0.35, 0.7 * invZoom);
        ctx.beginPath();
        ctx.moveTo(halfL * 0.32, -halfW * 0.84);
        ctx.lineTo(halfL * 0.32, halfW * 0.84);
        ctx.moveTo(-halfL * 0.28, -halfW * 0.86);
        ctx.lineTo(-halfL * 0.28, halfW * 0.86);
        ctx.stroke();

        // Accent warhead stripe (team color)
        ctx.fillStyle = isBlue ? "#0ea5e9" : "#f43f5e";
        ctx.fillRect(halfL * 0.08, -halfW * 0.82, halfL * 0.18, wid * 0.82);
      }

      // Glowing propellant nozzle core
      if (plumeAlpha > 0.02) {
        ctx.fillStyle = isBlue ? "#e0f2fe" : "#fef08a";
        ctx.beginPath();
        ctx.arc(-halfL * 0.94, 0, halfW * 0.42, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    default: {
      const r = sizedWorld(1.5, 1.5, invZoom);
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (!baseTransform) {
    ctx.restore();
  }
}

export function renderProjectileGuidance(
  ctx: CanvasRenderingContext2D,
  projectile: ProjectileState,
  target: ShipState | undefined,
  zoom: number,
): void {
  const [x, y] = projectile.pos;
  const angle = Math.atan2(projectile.velocity[1], projectile.velocity[0]);
  const unit = 1 / zoom;
  const color = projectile.ownerTeam === 0 ? "#67e8f9" : "#fca5a5";

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5 * unit;
  ctx.beginPath();
  ctx.moveTo(x, y - 18 * unit);
  ctx.lineTo(x + 18 * unit, y);
  ctx.lineTo(x, y + 18 * unit);
  ctx.lineTo(x - 18 * unit, y);
  ctx.closePath();
  ctx.stroke();

  if (target) {
    ctx.setLineDash([5 * unit, 5 * unit]);
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(...target.pos);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(target.pos[0], target.pos[1], 7 * unit, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.globalAlpha = 0.45;
  const radius = 65 * unit;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.arc(x, y, radius, angle - Math.PI / 3, angle + Math.PI / 3);
  ctx.closePath();
  ctx.stroke();

  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
  ctx.stroke();
  ctx.restore();
}

export function renderProjectileThreats(
  ctx: CanvasRenderingContext2D,
  projectile: ProjectileState,
  ships: ShipState[],
  zoom: number,
): void {
  const mounts = ships.flatMap((ship) =>
    ship.isAlive && ship.team !== projectile.ownerTeam
      ? ship.turrets
          .filter(
            (turret) =>
              turret.currentTargetKind === "missile" && turret.currentTargetId === projectile.id,
          )
          .map((turret) => mountPosition(ship, turret))
      : [],
  );
  if (mounts.length === 0) return;

  const unit = 1 / zoom;
  const [x, y] = projectile.pos;
  ctx.save();
  ctx.strokeStyle = "rgba(248, 113, 113, 0.55)";
  ctx.lineWidth = unit;
  ctx.setLineDash([4 * unit, 5 * unit]);
  ctx.beginPath();
  for (const mount of mounts) {
    ctx.moveTo(...mount);
    ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 1.5 * unit;
  ctx.beginPath();
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      ctx.moveTo(x + sx * 15 * unit, y + sy * 22 * unit);
      ctx.lineTo(x + sx * 22 * unit, y + sy * 22 * unit);
      ctx.lineTo(x + sx * 22 * unit, y + sy * 15 * unit);
    }
  }
  ctx.stroke();
  ctx.restore();
}
