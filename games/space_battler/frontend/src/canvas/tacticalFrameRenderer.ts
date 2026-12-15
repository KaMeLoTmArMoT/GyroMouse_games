// Frame rendering pipeline and simulation event bindings for TacticalCanvas.

import type { MapObstacle } from "../engine/battleMaps";
import { spaceAudio } from "../engine/audioEngine";
import { ARENA_RADIUS } from "../engine/flightControl";
import { HARMONIC_RANGE } from "../engine/harmonicShieldSystem";
import { shieldEnvelopeRadius } from "../engine/shieldGeometry";
import type { ClientCombatSimulation } from "../engine/simulation";
import type { ShipState } from "../types/combat";
import type { VisualEffectsManager, WarpGateEffect } from "./effects";
import { renderPostHullEffects, renderPreHullEffects } from "./effectsRenderer";
import { renderHavenSlots, renderHavenTethers } from "./havenRenderer";
import { renderMapObstacles } from "./obstacleRenderer";
import { renderProjectileGuidance, renderProjectileThreats } from "./projectileRenderer";
import { renderShip } from "./shipRenderer";
import type { TacticalPresentationState } from "./simulationPresenter";
import {
  pitchVerticalScale,
  screenToWorldPoint,
  type TacticalCamera,
} from "./tacticalCamera";
import {
  drawEchelonIndicators,
  drawRadiationInterference,
  drawRadiationWarning,
  drawTacticalGrid,
  drawTacticalTrajectory,
} from "./tacticalOverlays";
import { discVisible, unpitchedStrokeContext, worldViewport } from "./viewport";

type DepthItem =
  | { kind: "obstacle"; y: number; obstacle: MapObstacle }
  | { kind: "ship"; y: number; ship: ShipState };

const depthItemsScratch: DepthItem[] = [];
const ingressGateMapScratch = new Map<string | undefined, WarpGateEffect>();
const visibleShipsScratch: ShipState[] = [];

export function bindSimulationEvents(
  sim: ClientCombatSimulation,
  effects: VisualEffectsManager,
): () => void {
  sim.onBeamFire = (from, to, color, width, ownerTeam, channeled) => {
    if (!channeled) effects.addBeam(from, to, color, width, ownerTeam, 0.16);
    spaceAudio.playWeapon("beam_laser");
  };
  sim.onFlakBurst = (pos, radius, ownerTeam) => {
    effects.addFlakBurst(pos, radius, ownerTeam);
  };
  sim.onProjectileFire = (type) => {
    if (type !== "missile") spaceAudio.playWeapon(type);
  };
  sim.onAudioEvent = (event) => {
    // Fleet ingress is queued before the canvas mounts and plays with its visual effect.
    if (event.type !== "warp_ingress") spaceAudio.playCombatEvent(event.type);
  };
  sim.onShieldHit = (_pos, intensity) => spaceAudio.playShieldHit(intensity);
  sim.onWeaponImpact = (ship, origin, shield, armor, hull) => {
    const angle = Math.atan2(origin[1] - ship.pos[1], origin[0] - ship.pos[0]);
    if (shield) effects.addShieldImpact(ship.id, ship.pos, shieldEnvelopeRadius(ship), angle);
    if (armor || hull) {
      const pos: [number, number] = [
        ship.pos[0] + Math.cos(angle) * ship.size * 0.5,
        ship.pos[1] + Math.sin(angle) * ship.size * 0.5,
      ];
      effects.addDamageDecal(ship, angle);
      if (armor) effects.addImpactSparks(pos, angle);
      if (hull) effects.addHullImpact(pos, angle);
    }
  };
  sim.onShipDestroyed = (ship) => {
    effects.addShipExplosion(ship);
    spaceAudio.playExplosion(ship);
  };
  sim.onVictory = (winnerTeam) => spaceAudio.playVictory(winnerTeam);

  return () => {
    sim.onBeamFire = null;
    sim.onFlakBurst = null;
    sim.onProjectileFire = undefined;
    sim.onAudioEvent = undefined;
    sim.onShieldHit = undefined;
    sim.onWeaponImpact = undefined;
    sim.onShipDestroyed = undefined;
    sim.onVictory = undefined;
  };
}

export function renderTacticalFrame(
  canvas: HTMLCanvasElement,
  sim: TacticalPresentationState,
  effects: VisualEffectsManager,
  camera: TacticalCamera,
  selectedShipId: string | null | undefined,
  selectedProjectileId: string | null | undefined,
): void {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const pixelRatio = window.devicePixelRatio || 1;
  const backingWidth = Math.round(width * pixelRatio);
  const backingHeight = Math.round(height * pixelRatio);
  if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
    canvas.width = backingWidth;
    canvas.height = backingHeight;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx || width <= 0 || height <= 0) return;

  ctx.save();
  ctx.setTransform(backingWidth / width, 0, 0, backingHeight / height, 0, 0);
  ctx.clearRect(0, 0, width, height);

  ctx.fillStyle = "#05070f";
  ctx.fillRect(0, 0, width, height);

  const verticalScale = pitchVerticalScale(camera.pitchDeg);
  ctx.translate(width / 2 + camera.x, height / 2 + camera.y * verticalScale);
  ctx.scale(camera.zoom, camera.zoom * verticalScale);
  const viewport = worldViewport(width, height / verticalScale, camera);

  drawTacticalGrid(ctx, sim.timeElapsed, camera.pitchDeg);
  const selectedTender = sim.ships.find(
    (ship) =>
      ship.id === selectedShipId &&
      ship.isAlive &&
      !ship.isDebris &&
      ship.hullClass === "tender",
  );
  if (selectedTender) {
    ctx.save();
    ctx.strokeStyle = selectedTender.team === 0 ? "#22d3ee" : "#f43f5e";
    ctx.globalAlpha = 0.2;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.arc(...selectedTender.pos, HARMONIC_RANGE, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  const wings = sim.getFighterWingVisuals();
  drawEchelonIndicators(ctx, wings, sim.ships, verticalScale);

  renderPreHullEffects(ctx, effects, viewport, sim.projectiles, sim.timeElapsed);

  visibleShipsScratch.length = 0;
  for (let i = 0; i < sim.ships.length; i++) {
    if (!sim.ships[i].isDocked) visibleShipsScratch.push(sim.ships[i]);
  }
  renderHavenTethers(ctx, visibleShipsScratch, sim.timeElapsed, selectedShipId);

  ingressGateMapScratch.clear();
  for (let i = 0; i < effects.warpGates.length; i++) {
    ingressGateMapScratch.set(effects.warpGates[i].shipId, effects.warpGates[i]);
  }
  depthItemsScratch.length = 0;
  for (let i = 0; i < sim.mapObstacles.length; i++) {
    const obstacle = sim.mapObstacles[i];
    depthItemsScratch.push({ kind: "obstacle", y: obstacle.pos[1], obstacle });
  }
  for (let i = 0; i < visibleShipsScratch.length; i++) {
    const ship = visibleShipsScratch[i];
    depthItemsScratch.push({ kind: "ship", y: ship.pos[1], ship });
  }
  if (camera.pitchDeg < 89.5) {
    depthItemsScratch.sort((a, b) => a.y - b.y);
  }

  const cameraScale = Number(((backingWidth / width) * camera.zoom).toPrecision(6));
  const pitchRad = (camera.pitchDeg * Math.PI) / 180;
  for (let i = 0; i < depthItemsScratch.length; i++) {
    const item = depthItemsScratch[i];
    if (item.kind === "obstacle") {
      renderMapObstacles(ctx, [item.obstacle], viewport, pitchRad);
      continue;
    }
    const ship = item.ship;
    if (
      ship.id !== selectedShipId &&
      !discVisible(
        viewport,
        ship.pos,
        Math.max(ship.size * 2, shieldEnvelopeRadius(ship) / verticalScale),
      )
    )
      continue;
    const gate = ingressGateMapScratch.get(ship.id);
    ctx.save();
    if (gate) {
      const progress = Math.min(1, (gate.maxDuration - gate.remainingDuration) / 0.5);
      const eased = progress * progress * (3 - 2 * progress);
      const offset = (1 - eased) * ship.size;
      ctx.translate(-Math.cos(gate.heading) * offset, -Math.sin(gate.heading) * offset);
      ctx.globalAlpha = eased;
    }
    renderShip(
      ctx,
      ship,
      ship.id === selectedShipId,
      effects.impactDecals.get(ship),
      sim.timeElapsed,
      pitchRad,
      cameraScale,
      camera.zoom,
    );
    if (ship.isAlive && Math.hypot(...ship.pos) > ARENA_RADIUS) {
      drawRadiationWarning(ctx, ship, sim.timeElapsed, verticalScale);
    }
    ctx.restore();
  }

  if (selectedShipId) {
    const selectedShip = sim.ships.find(
      (s) => s.id === selectedShipId && s.isAlive && !s.isDocked,
    );
    if (selectedShip) {
      if (!selectedShip.isDebris) {
        renderHavenSlots(ctx, selectedShip, visibleShipsScratch, sim.shieldHaven, sim.timeElapsed);
      }
      drawTacticalTrajectory(ctx, selectedShip, sim, wings, verticalScale, camera.zoom);
    }
  }

  const selectedProjectile = sim.projectiles.find((p) => p.id === selectedProjectileId);
  if (selectedProjectile) {
    const target = sim.ships.find((s) => s.id === selectedProjectile.targetId && s.isAlive);
    const overlay = unpitchedStrokeContext(ctx, verticalScale);
    renderProjectileGuidance(overlay, selectedProjectile, target, camera.zoom);
    renderProjectileThreats(overlay, selectedProjectile, sim.ships, camera.zoom);
  }

  renderPostHullEffects(ctx, effects, viewport, sim.ships, camera.zoom);

  const [minX, minY] = screenToWorldPoint(0, 0, width, height, camera);
  const [maxX, maxY] = screenToWorldPoint(width, height, width, height, camera);
  drawRadiationInterference(ctx, { minX, maxX, minY, maxY }, camera.zoom, sim.timeElapsed);
  ctx.restore();
}
