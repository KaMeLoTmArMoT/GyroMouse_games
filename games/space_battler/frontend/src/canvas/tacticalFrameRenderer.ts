// Frame rendering pipeline and simulation event bindings for TacticalCanvas.

import type { MapObstacle } from "../engine/battleMaps";
import { spaceAudio } from "../engine/audioEngine";
import { activeArenaRadius } from "../engine/flightControl";
import {
  baseShieldEnvelopeRadius,
  HARMONIC_SURFACE_GAP,
} from "../engine/harmonicShieldSystem";
import { EW_JAM_RADIUS } from "../engine/navigationContext";
import type { PendingWarpWave } from "../engine/reworkPresets";
import { shieldEnvelopeRadius } from "../engine/shieldGeometry";
import type { ClientCombatSimulation } from "../engine/simulation";
import {
  INTEL_GHOST,
  INTEL_SPOTTED,
  INTEL_UNSEEN,
  isProjectileVisibleInIntel,
  SENSOR_PROFILES,
  shipIntelStatus,
} from "../engine/teamIntel";
import type { IntelView, ShipState, Vector2 } from "../types/combat";
import type { VisualEffectsManager, WarpGateEffect } from "./effects";
import { renderPostHullEffects, renderPreHullEffects } from "./effectsRenderer";
import { renderHavenSlots, renderHavenTethers } from "./havenRenderer";
import { renderMapObstacles } from "./obstacleRenderer";
import { renderProjectileGuidance, renderProjectileThreats } from "./projectileRenderer";
import { type RangeLegendKey, renderShip } from "./shipRenderer";
import type { TacticalPresentationState } from "./simulationPresenter";
import {
  pitchVerticalScale,
  screenToWorldPoint,
  type TacticalCamera,
} from "./tacticalCamera";
import {
  drawCommandOverlays,
  drawEchelonIndicators,
  drawRadiationInterference,
  drawRadiationWarning,
  drawTacticalGrid,
  drawTacticalTrajectory,
  type SelectedCommandGroup,
} from "./tacticalOverlays";
import { discVisible, unpitchedStrokeContext, worldViewport } from "./viewport";

type DepthItem =
  | { kind: "obstacle"; y: number; obstacle: MapObstacle }
  | { kind: "ship"; y: number; ship: ShipState; ghost: boolean };

const depthItemsScratch: DepthItem[] = [];
const ingressGateMapScratch = new Map<string | undefined, WarpGateEffect>();
const visibleShipsScratch: ShipState[] = [];
const ghostShipScratch = {} as ShipState;

function isPosVisibleForAudio(
  pos: readonly [number, number],
  ships: readonly ShipState[],
  intelView: IntelView,
  fogOfWarEnabled: boolean,
  ownerTeam?: number,
): boolean {
  if (!fogOfWarEnabled || intelView === "god") return true;
  const viewerTeam = intelView === "blue" ? 0 : 1;
  if (ownerTeam === viewerTeam) return true;
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s.isAlive || s.isDocked) continue;
    const status = shipIntelStatus(s, intelView, fogOfWarEnabled);
    if (status === INTEL_UNSEEN) continue;
    const dx = s.pos[0] - pos[0];
    const dy = s.pos[1] - pos[1];
    const r = s.team === viewerTeam ? 1100 : s.size * 2.5 + 40;
    if (dx * dx + dy * dy <= r * r) return true;
  }
  return false;
}

export function bindSimulationEvents(
  sim: ClientCombatSimulation,
  effects: VisualEffectsManager,
  intelView: IntelView = "god",
  fogOfWarEnabled = false,
): () => void {
  sim.onBeamFire = (from, to, color, width, ownerTeam, channeled) => {
    if (!channeled) effects.addBeam(from, to, color, width, ownerTeam, 0.16);
    if (
      isPosVisibleForAudio(from, sim.ships, intelView, fogOfWarEnabled, ownerTeam) ||
      isPosVisibleForAudio(to, sim.ships, intelView, fogOfWarEnabled)
    ) {
      spaceAudio.playWeapon("beam_laser", from);
    }
  };
  sim.onFlakBurst = (pos, radius, ownerTeam) => {
    effects.addFlakBurst(pos, radius, ownerTeam);
  };
  sim.onProjectileFire = (type, pos) => {
    if (type !== "missile" && isPosVisibleForAudio(pos, sim.ships, intelView, fogOfWarEnabled)) {
      spaceAudio.playWeapon(type, pos);
    }
  };
  sim.onAudioEvent = (event) => {
    // Fleet ingress is queued before the canvas mounts and plays with its visual effect.
    if (
      event.type !== "warp_ingress" &&
      isPosVisibleForAudio(event.pos, sim.ships, intelView, fogOfWarEnabled, event.team)
    ) {
      spaceAudio.playCombatEvent(event.type, event.pos);
    }
  };
  sim.onShieldHit = (pos, intensity) => {
    if (isPosVisibleForAudio(pos, sim.ships, intelView, fogOfWarEnabled)) {
      spaceAudio.playShieldHit(intensity, pos);
    }
  };
  sim.onWeaponImpact = (ship, origin, shield, armor, hull) => {
    if (shipIntelStatus(ship, intelView, fogOfWarEnabled) === INTEL_UNSEEN) return;
    const angle = Math.atan2(origin[1] - ship.pos[1], origin[0] - ship.pos[0]);
    if (shield) effects.addShieldImpact(ship.id, ship.pos, shieldEnvelopeRadius(ship), angle);
    if (armor || hull) {
      const pos: Vector2 = [
        ship.pos[0] + Math.cos(angle) * ship.size * 0.5,
        ship.pos[1] + Math.sin(angle) * ship.size * 0.5,
      ];
      effects.addDamageDecal(ship, angle);
      if (armor) effects.addImpactSparks(pos, angle);
      if (hull) effects.addHullImpact(pos, angle);
    }
  };
  sim.onShipDestroyed = (ship) => {
    if (shipIntelStatus(ship, intelView, fogOfWarEnabled) === INTEL_UNSEEN) return;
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

function drawPendingWarpWaves(
  ctx: CanvasRenderingContext2D,
  waves: readonly PendingWarpWave[] | undefined,
  timeElapsed: number,
  verticalScale: number,
  zoom: number,
): void {
  if (!waves || waves.length === 0) return;
  const invZoom = 1 / Math.max(0.05, zoom);
  const overlay = unpitchedStrokeContext(ctx, verticalScale);
  for (let i = 0; i < waves.length; i++) {
    const wave = waves[i];
    const color = wave.team === 0 ? "#38bdf8" : "#f87171";
    const imminent = wave.timeRemainingS <= 10;
    const far = wave.timeRemainingS > 15;
    const pulse = imminent ? 0.5 + 0.5 * Math.sin(timeElapsed * 5.0) : 0;
    const ringAlpha = far ? 0.22 : imminent ? 0.45 + 0.35 * pulse : 0.36;
    const labelAlpha = far ? 0.48 : imminent ? 0.78 + 0.22 * pulse : 0.68;

    overlay.save();
    overlay.strokeStyle = color;
    overlay.globalAlpha = ringAlpha;
    overlay.lineWidth = (imminent ? 2.0 : 1.35) * invZoom;
    overlay.setLineDash([12 * invZoom, 8 * invZoom]);
    overlay.beginPath();
    overlay.arc(wave.x, wave.y, wave.radius, 0, Math.PI * 2);
    overlay.stroke();
    overlay.restore();

    ctx.save();
    ctx.translate(wave.x, wave.y);
    ctx.scale(invZoom, invZoom / verticalScale);
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.globalAlpha = labelAlpha;
    ctx.fillText(`WARP ${wave.timeRemainingS.toFixed(1)}s · +${wave.count}`, 0, 0);
    ctx.restore();
  }
}

export function renderTacticalFrame(
  canvas: HTMLCanvasElement,
  sim: TacticalPresentationState,
  effects: VisualEffectsManager,
  camera: TacticalCamera,
  selectedShipId: string | null | undefined,
  selectedProjectileId: string | null | undefined,
  intelView: IntelView = "god",
  fogOfWarEnabled = false,
  hoveredLegendKey: RangeLegendKey | null = null,
  selectedCommandGroup: SelectedCommandGroup | null = null,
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

  const safeRadius = activeArenaRadius(sim.timeElapsed);
  drawTacticalGrid(ctx, sim.timeElapsed, camera.pitchDeg, safeRadius);
  drawPendingWarpWaves(ctx, sim.pendingWarpWaves, sim.timeElapsed, verticalScale, camera.zoom);
  const selectedSpottedShip = selectedShipId
    ? sim.ships.find(
        (ship) =>
          ship.id === selectedShipId &&
          ship.isAlive &&
          !ship.isDocked &&
          !ship.isDebris &&
          shipIntelStatus(ship, intelView, fogOfWarEnabled) === INTEL_SPOTTED,
      )
    : undefined;
  if (selectedSpottedShip) {
    const profile = SENSOR_PROFILES[selectedSpottedShip.hullClass];
    const halfAngle = Math.acos(profile.opticsCosHalfAngle);
    const startAngle = selectedSpottedShip.heading - halfAngle;
    const endAngle = selectedSpottedShip.heading + halfAngle;

    ctx.save();
    // Radar omnidirectional detection circle
    ctx.strokeStyle = "#2dd4bf";
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(selectedSpottedShip.pos[0], selectedSpottedShip.pos[1], profile.radarRadius, 0, Math.PI * 2);
    ctx.stroke();

    // Optics directional sight cone
    ctx.beginPath();
    ctx.moveTo(selectedSpottedShip.pos[0], selectedSpottedShip.pos[1]);
    ctx.arc(
      selectedSpottedShip.pos[0],
      selectedSpottedShip.pos[1],
      profile.opticsRadius,
      startAngle,
      endAngle,
    );
    ctx.closePath();
    ctx.fillStyle = "#38bdf8";
    ctx.globalAlpha = 0.045;
    ctx.fill();
    ctx.setLineDash([]);
    ctx.strokeStyle = "#7dd3fc";
    ctx.globalAlpha = 0.18;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();

    if (selectedSpottedShip.hullClass === "tender") {
      ctx.save();
      ctx.strokeStyle = selectedSpottedShip.team === 0 ? "#22d3ee" : "#f43f5e";
      ctx.globalAlpha = 0.2;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.arc(
        ...selectedSpottedShip.pos,
        baseShieldEnvelopeRadius(selectedSpottedShip) + HARMONIC_SURFACE_GAP,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      ctx.restore();
    }
  }

  visibleShipsScratch.length = 0;
  for (let i = 0; i < sim.ships.length; i++) {
    const ship = sim.ships[i];
    if (ship.isDocked) continue;
    if (shipIntelStatus(ship, intelView, fogOfWarEnabled) === INTEL_SPOTTED) {
      visibleShipsScratch.push(ship);
      if (ship.isAlive && !ship.isDebris && ship.hullClass === "ew_frigate") {
        const isSelected = selectedShipId === ship.id;
        ctx.save();
        ctx.strokeStyle = ship.team === 0 ? "#818cf8" : "#a78bfa";
        ctx.globalAlpha = isSelected ? 0.34 : 0.14;
        ctx.lineWidth = isSelected ? 1.8 : 1.1;
        ctx.setLineDash([10, 8]);
        ctx.beginPath();
        ctx.arc(ship.pos[0], ship.pos[1], EW_JAM_RADIUS, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  const wings = sim.getFighterWingVisuals();
  drawEchelonIndicators(
    ctx,
    wings,
    visibleShipsScratch,
    verticalScale,
    intelView,
    fogOfWarEnabled,
  );
  const activeCommands = sim.getActiveTeamCommands?.();
  if (activeCommands && activeCommands.length > 0) {
    drawCommandOverlays(
      ctx,
      activeCommands,
      visibleShipsScratch,
      verticalScale,
      camera.zoom,
      intelView,
      fogOfWarEnabled,
      selectedCommandGroup,
    );
  }

  renderPreHullEffects(
    ctx,
    effects,
    viewport,
    sim.projectiles,
    sim.timeElapsed,
    sim.ships,
    intelView,
    fogOfWarEnabled,
  );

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
  for (let i = 0; i < sim.ships.length; i++) {
    const ship = sim.ships[i];
    if (ship.isDocked) continue;
    const status = shipIntelStatus(ship, intelView, fogOfWarEnabled);
    if (status === INTEL_UNSEEN) continue;
    const ghost = status === INTEL_GHOST;
    const y = ghost && ship.ghostPos ? ship.ghostPos[1] : ship.pos[1];
    depthItemsScratch.push({ kind: "ship", y, ship, ghost });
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
    const ghost = item.ghost;
    const renderShipTarget = ghost
      ? Object.assign(ghostShipScratch, ship, {
          pos: ship.ghostPos ?? ship.pos,
          heading: ship.ghostHeading ?? ship.heading,
        })
      : ship;
    if (
      (ghost || ship.id !== selectedShipId) &&
      !discVisible(
        viewport,
        renderShipTarget.pos,
        Math.max(ship.size * 2, shieldEnvelopeRadius(ship) / verticalScale),
      )
    )
      continue;
    const gate = ghost ? undefined : ingressGateMapScratch.get(ship.id);
    ctx.save();
    if (ghost) {
      ctx.globalAlpha *= 0.5;
    } else if (gate) {
      const progress = Math.min(1, (gate.maxDuration - gate.remainingDuration) / 0.5);
      const eased = progress * progress * (3 - 2 * progress);
      const offset = (1 - eased) * ship.size;
      if (progress < 1) {
        const halfH = Math.max(ship.size * 3, shieldEnvelopeRadius(ship) * 2.5);
        const halfW = halfH * 2;
        ctx.translate(gate.pos[0], gate.pos[1]);
        ctx.rotate(gate.heading);
        ctx.beginPath();
        ctx.rect(0, -halfH, halfW, halfH * 2);
        ctx.clip();
        ctx.rotate(-gate.heading);
        ctx.translate(-gate.pos[0], -gate.pos[1]);
      }
      ctx.translate(-Math.cos(gate.heading) * offset, -Math.sin(gate.heading) * offset);
      ctx.globalAlpha = eased;
    }
    renderShip(
      ctx,
      renderShipTarget,
      !ghost && ship.id === selectedShipId,
      ghost ? [] : effects.impactDecals.get(ship),
      sim.timeElapsed,
      pitchRad,
      cameraScale,
      camera.zoom,
      ghost,
      undefined,
      !ghost && ship.id === selectedShipId ? hoveredLegendKey : null,
    );
    if (!ghost && ship.isAlive && Math.hypot(...ship.pos) > safeRadius) {
      drawRadiationWarning(ctx, ship, sim.timeElapsed, verticalScale);
    }
    ctx.restore();
  }

  if (selectedShipId) {
    const selectedShip = sim.ships.find(
      (s) =>
        s.id === selectedShipId &&
        s.isAlive &&
        !s.isDocked &&
        shipIntelStatus(s, intelView, fogOfWarEnabled) === INTEL_SPOTTED,
    );
    if (selectedShip) {
      if (!selectedShip.isDebris) {
        renderHavenSlots(ctx, selectedShip, visibleShipsScratch, sim.shieldHaven, sim.timeElapsed);
      }
      drawTacticalTrajectory(ctx, selectedShip, sim, wings, verticalScale, camera.zoom);
    }
  }

  const selectedProjectile = sim.projectiles.find((p) => p.id === selectedProjectileId);
  if (
    selectedProjectile &&
    isProjectileVisibleInIntel(selectedProjectile, sim.ships, intelView, fogOfWarEnabled)
  ) {
    const target = sim.ships.find((s) => s.id === selectedProjectile.targetId && s.isAlive);
    const overlay = unpitchedStrokeContext(ctx, verticalScale);
    renderProjectileGuidance(overlay, selectedProjectile, target, camera.zoom);
    renderProjectileThreats(overlay, selectedProjectile, sim.ships, camera.zoom);
  }

  renderPostHullEffects(ctx, effects, viewport, sim.ships, camera.zoom, intelView, fogOfWarEnabled);

  const [minX, minY] = screenToWorldPoint(0, 0, width, height, camera);
  const [maxX, maxY] = screenToWorldPoint(width, height, width, height, camera);
  drawRadiationInterference(ctx, { minX, maxX, minY, maxY }, camera.zoom, sim.timeElapsed, safeRadius);
  ctx.restore();
}
