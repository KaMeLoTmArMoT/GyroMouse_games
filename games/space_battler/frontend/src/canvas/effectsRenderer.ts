// Batched world-space rendering for particles, explosions, flak bursts, debris, and shield impacts.

import { shieldEnvelopeRadius } from "../engine/shieldGeometry";
import {
  INTEL_GHOST,
  INTEL_SPOTTED,
  INTEL_UNSEEN,
  isProjectileVisibleInIntel,
  shipIntelStatus,
} from "../engine/teamIntel";
import type { IntelView, ProjectileState, ShipState } from "../types/combat";
import type { LaserBeamEffect, ParticleEffect, VisualEffectsManager } from "./effects";
import {
  drawGlowLine,
  drawRadialGlow,
  explosionCoreSprite,
  shieldImpactGlowSprite,
} from "./glowSprites";
import { renderBeam, renderProjectile } from "./projectileRenderer";
import { discVisible, segmentVisible, type Viewport } from "./viewport";

const ALPHA_BUCKETS = 8;
const batchBuckets = new Map<string, ParticleEffect[]>();
const batchBucketPool: ParticleEffect[][] = [];
const shipByIdScratch = new Map<string, ShipState>();
const BEAM_UNSEEN_RAY_LENGTH = 250;
const ENEMY_EFFECT_REVEAL_RADIUS_SQ = 1100 * 1100;
const clippedBeamScratch: LaserBeamEffect = {
  id: "",
  from: [0, 0],
  to: [0, 0],
  color: "",
  width: 1,
  ownerTeam: 0,
  remainingDuration: 0,
  maxDuration: 0,
};

function nearAnyFriendlyShip(
  pos: readonly [number, number],
  ships: readonly ShipState[],
  viewerTeam: number,
  radiusSq: number,
): boolean {
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s.isAlive || s.isDocked || s.team !== viewerTeam) continue;
    const dx = s.pos[0] - pos[0];
    const dy = s.pos[1] - pos[1];
    if (dx * dx + dy * dy <= radiusSq) return true;
  }
  return false;
}

function resolveBeamForIntel(
  beam: LaserBeamEffect,
  ships: readonly ShipState[],
  intelView: IntelView,
  fogOfWarEnabled: boolean,
): LaserBeamEffect | null {
  if (!fogOfWarEnabled || intelView === "god") return beam;
  const viewerTeam = intelView === "blue" ? 0 : 1;
  if (beam.ownerTeam === viewerTeam) return beam;

  let shooter: ShipState | null = null;
  let bestDistSq = Infinity;
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s.isAlive || s.isDocked || s.team !== beam.ownerTeam) continue;
    const dx = s.pos[0] - beam.from[0];
    const dy = s.pos[1] - beam.from[1];
    const dSq = dx * dx + dy * dy;
    const maxR = s.size * 2.5 + 30;
    if (dSq <= maxR * maxR && dSq < bestDistSq) {
      bestDistSq = dSq;
      shooter = s;
    }
  }

  const shooterStatus = shooter
    ? shipIntelStatus(shooter, intelView, fogOfWarEnabled)
    : INTEL_UNSEEN;
  if (shooterStatus === INTEL_SPOTTED) return beam;

  if (shooterStatus === INTEL_GHOST && shooter?.ghostPos) {
    Object.assign(clippedBeamScratch, beam);
    clippedBeamScratch.from = [shooter.ghostPos[0], shooter.ghostPos[1]];
    clippedBeamScratch.to = beam.to;
    return clippedBeamScratch;
  }

  // Shooter is unseen: check if target endpoint is near a visible ship.
  let targetVisible = false;
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s.isAlive || s.isDocked) continue;
    if (shipIntelStatus(s, intelView, fogOfWarEnabled) === INTEL_UNSEEN) continue;
    const dx = s.pos[0] - beam.to[0];
    const dy = s.pos[1] - beam.to[1];
    const maxR = s.size * 2 + 40;
    if (dx * dx + dy * dy <= maxR * maxR) {
      targetVisible = true;
      break;
    }
  }
  if (!targetVisible) return null;

  const dx = beam.from[0] - beam.to[0];
  const dy = beam.from[1] - beam.to[1];
  const len = Math.hypot(dx, dy);
  Object.assign(clippedBeamScratch, beam);
  if (len > BEAM_UNSEEN_RAY_LENGTH) {
    const scale = BEAM_UNSEEN_RAY_LENGTH / len;
    clippedBeamScratch.from = [beam.to[0] + dx * scale, beam.to[1] + dy * scale];
  } else {
    clippedBeamScratch.from = beam.from;
  }
  clippedBeamScratch.to = beam.to;
  return clippedBeamScratch;
}

function renderParticleBatch(
  ctx: CanvasRenderingContext2D,
  particles: readonly ParticleEffect[],
  viewport: Viewport,
  alphaScale = 1,
): void {
  if (particles.length === 0) return;

  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (!discVisible(viewport, p.pos, p.radius)) continue;
    const bucket = Math.max(
      1,
      Math.min(ALPHA_BUCKETS, Math.round((p.remainingDuration / p.maxDuration) * ALPHA_BUCKETS)),
    );
    const key = `${p.color}|${bucket}`;
    let list = batchBuckets.get(key);
    if (!list) {
      list = batchBucketPool.pop() ?? [];
      batchBuckets.set(key, list);
    }
    list.push(p);
  }

  if (batchBuckets.size === 0) return;
  ctx.save();
  for (const [key, list] of batchBuckets) {
    const sep = key.lastIndexOf("|");
    const color = key.slice(0, sep);
    const bucket = Number(key.slice(sep + 1));
    ctx.globalAlpha = (bucket / ALPHA_BUCKETS) * alphaScale;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      ctx.moveTo(p.pos[0] + p.radius, p.pos[1]);
      ctx.arc(p.pos[0], p.pos[1], p.radius, 0, Math.PI * 2);
    }
    ctx.fill();
    list.length = 0;
    batchBucketPool.push(list);
  }
  ctx.restore();
  batchBuckets.clear();
}

function renderEngineParticleBatch(
  ctx: CanvasRenderingContext2D,
  particles: readonly ParticleEffect[],
  viewport: Viewport,
): void {
  if (particles.length === 0) return;

  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    const cullR = p.streakLength ? Math.max(p.radius, p.streakLength) + 2 : p.radius;
    if (!discVisible(viewport, p.pos, cullR)) continue;
    const bucket = Math.max(
      1,
      Math.min(ALPHA_BUCKETS, Math.round((p.remainingDuration / p.maxDuration) * ALPHA_BUCKETS)),
    );
    const key = `${p.color}|${bucket}`;
    let list = batchBuckets.get(key);
    if (!list) {
      list = batchBucketPool.pop() ?? [];
      batchBuckets.set(key, list);
    }
    list.push(p);
  }

  if (batchBuckets.size === 0) return;
  ctx.save();
  for (const [key, list] of batchBuckets) {
    const sep = key.lastIndexOf("|");
    const color = key.slice(0, sep);
    const bucket = Number(key.slice(sep + 1));
    ctx.globalAlpha = bucket / ALPHA_BUCKETS;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const streak = p.streakLength ?? 0;
      if (streak > 0) {
        let ux = 0;
        let uy = 0;
        if (p.axisX !== undefined && p.axisY !== undefined) {
          // axisX/axisY point aft (nozzle exit direction); flip so head stays at nozzle and tail trails aft.
          ux = -p.axisX;
          uy = -p.axisY;
        } else {
          const vx = p.velocity[0];
          const vy = p.velocity[1];
          const speed = Math.hypot(vx, vy);
          if (speed > 1) {
            const inv = 1 / speed;
            ux = vx * inv;
            uy = vy * inv;
          }
        }
        if (ux !== 0 || uy !== 0) {
          const nx = -uy;
          const ny = ux;
          const life = Math.max(0.08, p.remainingDuration / p.maxDuration);
          const w = p.radius * (0.35 + 0.65 * life);
          const head = w * 0.9;
          const tail = streak * (0.35 + 0.65 * life);
          const px = p.pos[0];
          const py = p.pos[1];
          ctx.moveTo(px + ux * head, py + uy * head);
          ctx.lineTo(px + nx * w, py + ny * w);
          ctx.lineTo(px - ux * tail, py - uy * tail);
          ctx.lineTo(px - nx * w, py - ny * w);
          ctx.closePath();
          continue;
        }
      }
      ctx.moveTo(p.pos[0] + p.radius, p.pos[1]);
      ctx.arc(p.pos[0], p.pos[1], p.radius, 0, Math.PI * 2);
    }
    ctx.fill();
    list.length = 0;
    batchBucketPool.push(list);
  }
  ctx.restore();
  batchBuckets.clear();
}

function renderSparkBatch(
  ctx: CanvasRenderingContext2D,
  sparks: readonly ParticleEffect[],
  viewport: Viewport,
): void {
  if (sparks.length === 0) return;

  for (let i = 0; i < sparks.length; i++) {
    const p = sparks[i];
    const endX = p.pos[0] - p.velocity[0] * 0.055 - p.velocity[1] * 0.01;
    const endY = p.pos[1] - p.velocity[1] * 0.055 + p.velocity[0] * 0.01;
    if (!segmentVisible(viewport, p.pos, [endX, endY], 2)) continue;
    const bucket = Math.max(
      1,
      Math.min(ALPHA_BUCKETS, Math.round((p.remainingDuration / p.maxDuration) * ALPHA_BUCKETS)),
    );
    const key = `${p.color}|${bucket}`;
    let list = batchBuckets.get(key);
    if (!list) {
      list = batchBucketPool.pop() ?? [];
      batchBuckets.set(key, list);
    }
    list.push(p);
  }

  if (batchBuckets.size === 0) return;
  ctx.save();
  ctx.lineWidth = 1.5;
  for (const [key, list] of batchBuckets) {
    const sep = key.lastIndexOf("|");
    const color = key.slice(0, sep);
    const bucket = Number(key.slice(sep + 1));
    ctx.globalAlpha = bucket / ALPHA_BUCKETS;
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      ctx.moveTo(p.pos[0], p.pos[1]);
      ctx.lineTo(p.pos[0] - p.velocity[0] * 0.035, p.pos[1] - p.velocity[1] * 0.035);
      ctx.lineTo(
        p.pos[0] - p.velocity[0] * 0.055 - p.velocity[1] * 0.01,
        p.pos[1] - p.velocity[1] * 0.055 + p.velocity[0] * 0.01,
      );
    }
    ctx.stroke();
    list.length = 0;
    batchBucketPool.push(list);
  }
  ctx.restore();
  batchBuckets.clear();
}

function renderWarpGateFlares(
  ctx: CanvasRenderingContext2D,
  effects: VisualEffectsManager,
  viewport: Viewport,
): void {
  const gates = effects.warpGates;
  if (gates.length === 0) return;
  ctx.save();
  for (let i = 0; i < gates.length; i++) {
    const gate = gates[i];
    const elapsed = gate.maxDuration - gate.remainingDuration;
    if (elapsed <= 0 || gate.remainingDuration <= 0) continue;
    const maxPulseR = gate.radius * 1.85;
    if (!discVisible(viewport, gate.pos, maxPulseR + 8)) continue;

    const isBlue = gate.team === 0;
    const glowColor = isBlue ? "rgba(56, 189, 248, 0.75)" : "rgba(192, 132, 252, 0.75)";
    const ringColor = isBlue ? "rgba(125, 211, 252, 1)" : "rgba(233, 213, 255, 1)";
    const opening = Math.min(1, elapsed / 0.2);
    const closing = Math.min(1, gate.remainingDuration / 0.3);
    const [gx, gy] = gate.pos;

    // Brief dramatic core bloom that peaks during the ship emergence window (~0.48s).
    const emergence =
      elapsed >= 0.38
        ? Math.max(0, 1 - Math.abs(elapsed - 0.52) / 0.26)
        : 0.35 * opening;
    if (emergence > 0.02) {
      const coreR = gate.radius * (0.55 + 0.75 * emergence) * Math.max(0.35, closing);
      ctx.globalAlpha = Math.min(1, emergence * 0.92 * Math.max(0.25, closing));
      drawRadialGlow(ctx, gx, gy, coreR, glowColor, "#ffffff");
    }

    // Crisp concentric emergence pulse ring expanding outward as reinforcements pop in.
    if (elapsed >= 0.4) {
      const pulseT = Math.min(1, (elapsed - 0.4) / 0.38);
      const pulseAlpha = (1 - pulseT) * (1 - pulseT * 0.35);
      const pulseR = gate.radius * (0.45 + 1.35 * pulseT);
      ctx.globalAlpha = pulseAlpha * 0.85;
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = Math.max(1.2, gate.radius * 0.055 * (1 - pulseT * 0.55));
      ctx.beginPath();
      ctx.arc(gx, gy, pulseR, 0, Math.PI * 2);
      ctx.stroke();

      // Secondary inner crisp echo ring for depth without shadowBlur.
      if (pulseT > 0.08) {
        const innerR = gate.radius * (0.28 + 0.9 * pulseT);
        ctx.globalAlpha = pulseAlpha * 0.58;
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = Math.max(0.9, gate.radius * 0.025 * (1 - pulseT * 0.5));
        ctx.beginPath();
        ctx.arc(gx, gy, innerR, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      // Subtle pre-emergence convergence ring so incoming wave location reads cleanly.
      const gatherT = Math.min(1, elapsed / 0.4);
      const gatherR = gate.radius * (1.25 - 0.45 * gatherT);
      ctx.globalAlpha = gatherT * 0.4;
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = Math.max(1, gate.radius * 0.026);
      ctx.beginPath();
      ctx.arc(gx, gy, gatherR, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function renderPreHullEffects(
  ctx: CanvasRenderingContext2D,
  effects: VisualEffectsManager,
  viewport: Viewport,
  projectiles: readonly ProjectileState[],
  timeElapsed: number,
  ships: readonly ShipState[] = [],
  intelView: IntelView = "god",
  fogOfWarEnabled = false,
): void {
  effects.render(ctx);
  renderWarpGateFlares(ctx, effects, viewport);

  for (let i = 0; i < effects.beams.length; i++) {
    const resolved = resolveBeamForIntel(effects.beams[i], ships, intelView, fogOfWarEnabled);
    if (!resolved) continue;
    if (!segmentVisible(viewport, resolved.from, resolved.to, resolved.width * 4 + 40)) continue;
    renderBeam(ctx, resolved, timeElapsed);
  }

  const coreSprite = explosionCoreSprite();
  if (effects.shipExplosionCores.length > 0) {
    ctx.save();
    for (let i = 0; i < effects.shipExplosionCores.length; i++) {
      const core = effects.shipExplosionCores[i];
      if (core.delay > 0) continue;
      const progress = 1 - core.remainingDuration / core.maxDuration;
      const radius = core.maxRadius * (0.15 + 0.85 * progress);
      if (!discVisible(viewport, core.pos, radius)) continue;
      const alpha = 1 - progress;
      if (coreSprite) {
        ctx.globalAlpha = alpha;
        ctx.drawImage(
          coreSprite,
          core.pos[0] - radius,
          core.pos[1] - radius,
          radius * 2,
          radius * 2,
        );
      } else {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = "rgba(251, 146, 60, 0.85)";
        ctx.beginPath();
        ctx.arc(core.pos[0], core.pos[1], radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  for (let i = 0; i < effects.shipShockwaves.length; i++) {
    const wave = effects.shipShockwaves[i];
    const alpha = Math.max(0, wave.remainingDuration / wave.maxDuration);
    const progress = 1 - alpha;
    const radius = wave.maxRadius * progress;
    if (!discVisible(viewport, wave.pos, radius + wave.maxRadius * 0.04)) continue;
    const baseWidth = Math.max(1.2, wave.maxRadius * 0.028 * alpha);
    // Soft outer amber heat band
    ctx.strokeStyle = `rgba(255, 130, 40, ${alpha * 0.35})`;
    ctx.lineWidth = baseWidth * 2.4;
    ctx.beginPath();
    ctx.arc(wave.pos[0], wave.pos[1], radius, 0, Math.PI * 2);
    ctx.stroke();
    // Crisp hot inner pressure rim
    ctx.strokeStyle = `rgba(255, 224, 150, ${alpha * 0.92})`;
    ctx.lineWidth = baseWidth * 0.85;
    ctx.beginPath();
    ctx.arc(wave.pos[0], wave.pos[1], radius * 0.96, 0, Math.PI * 2);
    ctx.stroke();
    // Secondary trailing shock echo
    if (progress > 0.14) {
      ctx.strokeStyle = `rgba(251, 146, 60, ${alpha * 0.42})`;
      ctx.lineWidth = Math.max(0.8, baseWidth * 0.45);
      ctx.beginPath();
      ctx.arc(wave.pos[0], wave.pos[1], radius * 0.72, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  renderParticleBatch(ctx, effects.particles, viewport, 1);
  renderParticleBatch(ctx, effects.smokeParticles, viewport, 0.7);

  for (let i = 0; i < effects.debrisShards.length; i++) {
    const shard = effects.debrisShards[i];
    if (!discVisible(viewport, shard.pos, shard.size * 2)) continue;
    ctx.save();
    ctx.translate(shard.pos[0], shard.pos[1]);
    ctx.rotate(shard.angle);
    ctx.globalAlpha = shard.remainingDuration / shard.maxDuration;
    ctx.fillStyle = shard.color;
    ctx.strokeStyle = shard.accentColor;
    ctx.lineWidth = Math.max(0.5, shard.size * 0.12);
    ctx.beginPath();
    ctx.moveTo(shard.points[0][0] * shard.size, shard.points[0][1] * shard.size);
    for (let j = 1; j < shard.points.length; j++) {
      ctx.lineTo(shard.points[j][0] * shard.size, shard.points[j][1] * shard.size);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  renderEngineParticleBatch(ctx, effects.engineParticles, viewport);

  const viewerTeam = intelView === "blue" ? 0 : 1;
  const filterIntel = fogOfWarEnabled && intelView !== "god";

  for (let i = 0; i < effects.flakBursts.length; i++) {
    const burst = effects.flakBursts[i];
    if (
      filterIntel &&
      burst.ownerTeam !== viewerTeam &&
      !nearAnyFriendlyShip(burst.pos, ships, viewerTeam, ENEMY_EFFECT_REVEAL_RADIUS_SQ)
    ) {
      continue;
    }
    if (!discVisible(viewport, burst.pos, burst.radius + 6)) continue;
    const alpha = Math.max(0, burst.remainingDuration / burst.maxDuration);
    const isBlue = burst.ownerTeam === 0;

    // Outer blast ring
    ctx.strokeStyle = isBlue
      ? `rgba(251, 146, 60, ${0.85 * alpha})`
      : `rgba(239, 68, 68, ${0.85 * alpha})`;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(burst.pos[0], burst.pos[1], burst.radius, 0, Math.PI * 2);
    ctx.stroke();

    // Inner bright pressure ring
    ctx.strokeStyle = isBlue
      ? `rgba(254, 240, 138, ${0.65 * alpha})`
      : `rgba(251, 113, 133, ${0.65 * alpha})`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(burst.pos[0], burst.pos[1], burst.radius * 0.62, 0, Math.PI * 2);
    ctx.stroke();

    // Crisp radial shrapnel ticks
    ctx.strokeStyle = isBlue
      ? `rgba(255, 247, 205, ${0.72 * alpha})`
      : `rgba(253, 164, 175, ${0.72 * alpha})`;
    ctx.lineWidth = 1.1;
    const innerR = burst.radius * 0.45;
    const outerR = burst.radius * 1.14;
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2 + (burst.pos[0] * 0.03 + burst.pos[1] * 0.02);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      ctx.moveTo(burst.pos[0] + ca * innerR, burst.pos[1] + sa * innerR);
      ctx.lineTo(burst.pos[0] + ca * outerR, burst.pos[1] + sa * outerR);
    }
    ctx.stroke();
  }

  const rawTransform = typeof ctx.getTransform === "function" ? ctx.getTransform() : null;
  const zoom = rawTransform ? Math.hypot(rawTransform.a, rawTransform.b) : 1;
  const baseTransform =
    rawTransform &&
    typeof ctx.setTransform === "function" &&
    Number.isFinite(rawTransform.a) &&
    Number.isFinite(rawTransform.b) &&
    Number.isFinite(rawTransform.c) &&
    Number.isFinite(rawTransform.d) &&
    Number.isFinite(rawTransform.e) &&
    Number.isFinite(rawTransform.f)
      ? rawTransform
      : null;

  if (projectiles.length > 0 || effects.expiredProjectiles.length > 0) {
    ctx.save();
    const baseAlpha = ctx.globalAlpha;
    for (let i = 0; i < projectiles.length; i++) {
      const proj = projectiles[i];
      if (filterIntel && !isProjectileVisibleInIntel(proj, ships, intelView, fogOfWarEnabled)) {
        continue;
      }
      const cullR = proj.weaponType === "railgun" ? 68 : 30;
      if (!discVisible(viewport, proj.pos, cullR)) continue;
      renderProjectile(ctx, proj, 1, zoom, baseTransform);
    }
    for (let i = 0; i < effects.expiredProjectiles.length; i++) {
      const effect = effects.expiredProjectiles[i];
      if (
        filterIntel &&
        !isProjectileVisibleInIntel(effect.projectile, ships, intelView, fogOfWarEnabled)
      ) {
        continue;
      }
      const cullR = effect.projectile.weaponType === "railgun" ? 68 : 30;
      if (!discVisible(viewport, effect.projectile.pos, cullR)) continue;
      const alpha = effect.remainingDuration / effect.maxDuration;
      ctx.globalAlpha = baseAlpha * alpha;
      const scale = effect.projectile.weaponType !== "missile" ? alpha : 1;
      renderProjectile(ctx, effect.projectile, alpha * 0.4, zoom, baseTransform, scale);
    }
    ctx.restore();
  }
}

export function renderPostHullEffects(
  ctx: CanvasRenderingContext2D,
  effects: VisualEffectsManager,
  viewport: Viewport,
  ships: readonly ShipState[],
  zoom: number,
  intelView: IntelView = "god",
  fogOfWarEnabled = false,
): void {
  const viewerTeam = intelView === "blue" ? 0 : 1;
  const filterIntel = fogOfWarEnabled && intelView !== "god";
  if (effects.shieldImpacts.length > 0) {
    shipByIdScratch.clear();
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (s.isAlive) shipByIdScratch.set(s.id, s);
    }
    const impactSprite = shieldImpactGlowSprite();
    ctx.save();
    for (let i = 0; i < effects.shieldImpacts.length; i++) {
      const impact = effects.shieldImpacts[i];
      const ship = shipByIdScratch.get(impact.shipId);
      if (filterIntel) {
        if (ship) {
          if (shipIntelStatus(ship, intelView, fogOfWarEnabled) === INTEL_UNSEEN) continue;
        } else if (
          !nearAnyFriendlyShip(impact.pos, ships, viewerTeam, ENEMY_EFFECT_REVEAL_RADIUS_SQ)
        ) {
          continue;
        }
      }
      const [x, y] = ship?.pos ?? impact.pos;
      const radius = ship ? shieldEnvelopeRadius(ship) : impact.shipRadius;
      if (!discVisible(viewport, [x, y], radius * 1.6 + 24)) continue;
      const alpha = Math.max(0, Math.min(1, impact.remainingDuration / 0.35));
      const progress = 1 - alpha;
      const px = x + Math.cos(impact.impactAngle) * radius;
      const py = y + Math.sin(impact.impactAngle) * radius;
      const arcHalf = 0.38 + progress * 0.24;

      // 1. Wide soft Fresnel envelope flare along the shield curve
      ctx.globalAlpha = alpha * 0.32;
      ctx.strokeStyle = "#0ea5e9";
      ctx.lineWidth = 4 + 12 / zoom;
      ctx.beginPath();
      ctx.arc(x, y, radius, impact.impactAngle - arcHalf, impact.impactAngle + arcHalf);
      ctx.stroke();

      // 2. Crisp bright cyan/white leading arc rim
      ctx.globalAlpha = alpha * 0.95;
      ctx.strokeStyle = "#a5f3fc";
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(
        x,
        y,
        radius,
        impact.impactAngle - arcHalf * 0.78,
        impact.impactAngle + arcHalf * 0.78,
      );
      ctx.stroke();

      // 3. Localized radial energy bloom at impact point
      drawGlowLine(ctx, [px, py], [px, py], "#38bdf8", Math.max(10, radius * 0.34));

      // 4. Dual concentric expanding ripple rings
      const outerRippleR = 4 + progress * Math.max(22, radius * 0.56);
      ctx.globalAlpha = alpha * 0.85;
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2 * (0.4 + 0.6 * alpha);
      ctx.beginPath();
      ctx.arc(px, py, outerRippleR, 0, Math.PI * 2);
      ctx.stroke();

      const innerRippleR = 2 + progress * Math.max(13, radius * 0.32);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = "#e0f2fe";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(px, py, innerRippleR, 0, Math.PI * 2);
      ctx.stroke();

      // 5. Crisp 6-segment hex energy flash around impact core
      if (alpha > 0.25) {
        const hexR = Math.max(5, radius * 0.14) * (0.8 + progress * 0.9);
        ctx.globalAlpha = (alpha - 0.2) * 0.75;
        ctx.strokeStyle = "#cffafe";
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = impact.impactAngle + (k / 6) * Math.PI * 2;
          const hx = px + Math.cos(a) * hexR;
          const hy = py + Math.sin(a) * hexR;
          if (k === 0) ctx.moveTo(hx, hy);
          else ctx.lineTo(hx, hy);
        }
        ctx.closePath();
        ctx.stroke();
      }

      // 6. Hot white-cyan core sprite flash
      const glowRadius = Math.max(5, radius * 0.24) * (0.6 + 0.55 * alpha);
      ctx.globalAlpha = Math.min(1, alpha * 1.15);
      if (impactSprite) {
        ctx.drawImage(
          impactSprite,
          px - glowRadius,
          py - glowRadius,
          glowRadius * 2,
          glowRadius * 2,
        );
      } else {
        ctx.fillStyle = "#e0f2fe";
        ctx.beginPath();
        ctx.arc(px, py, glowRadius * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    shipByIdScratch.clear();
  }

  renderSparkBatch(ctx, effects.sparkParticles, viewport);
}
