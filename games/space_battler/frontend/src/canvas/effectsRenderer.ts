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
import { drawGlowLine, explosionCoreSprite, shieldImpactGlowSprite } from "./glowSprites";
import { renderBeam, renderProjectile } from "./projectileRenderer";
import { discVisible, segmentVisible, type Viewport } from "./viewport";

const ALPHA_BUCKETS = 8;
const batchBuckets = new Map<string, ParticleEffect[]>();
const batchBucketPool: ParticleEffect[][] = [];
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
        ctx.drawImage(coreSprite, core.pos[0] - radius, core.pos[1] - radius, radius * 2, radius * 2);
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
    const alpha = wave.remainingDuration / wave.maxDuration;
    const radius = wave.maxRadius * (1 - alpha);
    if (!discVisible(viewport, wave.pos, radius + wave.maxRadius * 0.025)) continue;
    ctx.strokeStyle = `rgba(255, 160, 55, ${alpha * 0.9})`;
    ctx.lineWidth = Math.max(1, wave.maxRadius * 0.025 * alpha);
    ctx.beginPath();
    ctx.arc(wave.pos[0], wave.pos[1], radius, 0, Math.PI * 2);
    ctx.stroke();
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

  renderParticleBatch(ctx, effects.engineParticles, viewport, 1);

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
    if (!discVisible(viewport, burst.pos, burst.radius + 3)) continue;
    const alpha = Math.max(0, burst.remainingDuration / burst.maxDuration);

    ctx.strokeStyle =
      burst.ownerTeam === 0
        ? `rgba(251, 146, 60, ${0.85 * alpha})`
        : `rgba(239, 68, 68, ${0.85 * alpha})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(burst.pos[0], burst.pos[1], burst.radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle =
      burst.ownerTeam === 0
        ? `rgba(250, 204, 21, ${0.5 * alpha})`
        : `rgba(244, 114, 182, ${0.5 * alpha})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(burst.pos[0], burst.pos[1], burst.radius * 0.65, 0, Math.PI * 2);
    ctx.stroke();
  }

  for (let i = 0; i < projectiles.length; i++) {
    const proj = projectiles[i];
    if (filterIntel && !isProjectileVisibleInIntel(proj, ships, intelView, fogOfWarEnabled)) {
      continue;
    }
    if (!discVisible(viewport, proj.pos, 30)) continue;
    renderProjectile(ctx, proj);
  }
  for (let i = 0; i < effects.expiredProjectiles.length; i++) {
    const effect = effects.expiredProjectiles[i];
    if (
      filterIntel &&
      !isProjectileVisibleInIntel(effect.projectile, ships, intelView, fogOfWarEnabled)
    ) {
      continue;
    }
    if (!discVisible(viewport, effect.projectile.pos, 30)) continue;
    const alpha = effect.remainingDuration / effect.maxDuration;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (effect.projectile.weaponType !== "missile") {
      const [x, y] = effect.projectile.pos;
      ctx.translate(x, y);
      ctx.scale(alpha, alpha);
      ctx.translate(-x, -y);
    }
    renderProjectile(ctx, effect.projectile, alpha * 0.4);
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
    const impactSprite = shieldImpactGlowSprite();
    ctx.save();
    for (let i = 0; i < effects.shieldImpacts.length; i++) {
      const impact = effects.shieldImpacts[i];
      const ship = ships.find((s) => s.id === impact.shipId && s.isAlive);
      if (filterIntel) {
        if (ship) {
          if (shipIntelStatus(ship, intelView, fogOfWarEnabled) === INTEL_UNSEEN) continue;
        } else if (!nearAnyFriendlyShip(impact.pos, ships, viewerTeam, ENEMY_EFFECT_REVEAL_RADIUS_SQ)) {
          continue;
        }
      }
      const [x, y] = ship?.pos ?? impact.pos;
      const radius = ship ? shieldEnvelopeRadius(ship) : impact.shipRadius;
      if (!discVisible(viewport, [x, y], radius * 1.5 + 20)) continue;
      const alpha = impact.remainingDuration / 0.35;
      const progress = 1 - alpha;
      const px = x + Math.cos(impact.impactAngle) * radius;
      const py = y + Math.sin(impact.impactAngle) * radius;
      ctx.globalAlpha = alpha * 0.35;
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 3 + 12 / zoom;
      ctx.beginPath();
      ctx.arc(x, y, radius, impact.impactAngle - 0.42, impact.impactAngle + 0.42);
      ctx.stroke();
      drawGlowLine(ctx, [px, py], [px, py], "#38bdf8", Math.max(8, radius * 0.3));
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = "#67e8f9";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, radius, impact.impactAngle - 0.42, impact.impactAngle + 0.42);
      ctx.stroke();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, 3 + progress * Math.max(18, radius * 0.5), 0, Math.PI * 2);
      ctx.stroke();
      const glowRadius = Math.max(4, radius * 0.2);
      if (impactSprite) {
        ctx.drawImage(impactSprite, px - glowRadius, py - glowRadius, glowRadius * 2, glowRadius * 2);
      } else {
        ctx.fillStyle = "#a5f3fc";
        ctx.beginPath();
        ctx.arc(px, py, glowRadius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  renderSparkBatch(ctx, effects.sparkParticles, viewport);
}
