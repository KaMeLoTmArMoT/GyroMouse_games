// Tactical grid, echelon indicators, radiation interference/warnings, and trajectory overlays.

import { ARENA_HARD_PULL_RADIUS, ARENA_RADIUS } from "../engine/flightControl";
import { isCapitalShip, shieldEnvelopeRadius } from "../engine/shieldGeometry";
import { type FighterWingVisual, WING_WAVE_DELAY } from "../engine/simulation";
import type { CommandOverlayEntry } from "../engine/simulationPresentationMetadata";
import type { IntelView, ShipState } from "../types/combat";
import { radiationTileCanvas } from "./glowSprites";
import type { TacticalPresentationState } from "./simulationPresenter";
import { pitchVerticalScale } from "./tacticalCamera";
import { strokeWithoutPitch, type Viewport } from "./viewport";

function echelonLabel(wing: FighterWingVisual): string {
  const timing =
    wing.wave === 1 ? "Lead" : `Wave +${((wing.wave - 1) * WING_WAVE_DELAY).toFixed(1)}s`;
  return `Echelon ${wing.wave} (${timing})`;
}

function counterPitch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  verticalScale: number,
): void {
  ctx.translate(x, y);
  ctx.scale(1, 1 / verticalScale);
  ctx.translate(-x, -y);
}

interface GroupCentroidScratch {
  x: number;
  y: number;
  count: number;
}

export interface SelectedCommandGroup {
  team: number;
  groupId: number;
}

export function commandWaypointLabel(cmd: CommandOverlayEntry): "FLANK" | "MOVE" {
  return cmd.directive === "flank" ? "FLANK" : "MOVE";
}

/**
 * Screen-space hit test for visible command waypoint and retreat circles.
 * Returns the nearest matching (team, groupId) within `hitRadiusPx`, or null.
 */
export function hitTestCommandCircle(
  worldX: number,
  worldY: number,
  commands: readonly CommandOverlayEntry[],
  zoom: number,
  intelView: IntelView = "god",
  fogOfWarEnabled = false,
  hitRadiusPx = 16,
  verticalScale = 1,
): SelectedCommandGroup | null {
  if (commands.length === 0 || zoom <= 0) return null;
  const viewerTeam = intelView === "blue" ? 0 : intelView === "red" ? 1 : -1;
  const yScale = Math.max(0.01, verticalScale);
  let best: SelectedCommandGroup | null = null;
  let bestDist = hitRadiusPx;

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i];
    if (fogOfWarEnabled && viewerTeam !== -1 && cmd.team !== viewerTeam) continue;

    if (cmd.retreatPoint) {
      const dist = Math.hypot(
        (worldX - cmd.retreatPoint[0]) * zoom,
        (worldY - cmd.retreatPoint[1]) * zoom * yScale,
      );
      if (dist <= bestDist) {
        bestDist = dist;
        best = { team: cmd.team, groupId: cmd.groupId };
      }
    }

    if (cmd.waypoint && !samePoint2D(cmd.waypoint, cmd.retreatPoint)) {
      const dist = Math.hypot(
        (worldX - cmd.waypoint[0]) * zoom,
        (worldY - cmd.waypoint[1]) * zoom * yScale,
      );
      if (dist <= bestDist) {
        bestDist = dist;
        best = { team: cmd.team, groupId: cmd.groupId };
      }
    }
  }

  return best;
}

const commandCentroidScratch = new Map<number, GroupCentroidScratch>();
const commandShipByIdScratch = new Map<string, ShipState>();
const selectedGroupShipsScratch: ShipState[] = [];

function samePoint2D(
  a: readonly [number, number] | null,
  b: readonly [number, number] | null,
): boolean {
  if (!a || !b) return false;
  return Math.abs(a[0] - b[0]) < 1 && Math.abs(a[1] - b[1]) < 1;
}

function drawFocusArrow(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  targetSize: number,
  verticalScale: number,
  arrowLen: number,
  arrowHalfW: number,
  dashed: boolean,
): number {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const dist = Math.hypot(dx, dy);
  if (dist <= 1) return 0;

  const ux = dx / dist;
  const uy = dy / dist;
  const inset = Math.min(targetSize + 8, dist * 0.35);
  const tx = toX - ux * inset;
  const ty = toY - uy * inset;

  ctx.setLineDash(dashed ? [8 * (arrowLen / 8), 6 * (arrowLen / 8)] : []);
  ctx.beginPath();
  ctx.moveTo(fromX, fromY);
  ctx.lineTo(tx, ty);
  strokeWithoutPitch(ctx, verticalScale);

  ctx.setLineDash([]);
  const px = -uy;
  const py = ux;
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(tx - ux * arrowLen + px * arrowHalfW, ty - uy * arrowLen + py * arrowHalfW);
  ctx.lineTo(tx - ux * arrowLen - px * arrowHalfW, ty - uy * arrowLen - py * arrowHalfW);
  ctx.closePath();
  ctx.fill();
  return dist;
}

const OVERLAY_LABEL_MARGIN_X = 32;
const OVERLAY_LABEL_MARGIN_Y = 16;

function clampOverlayLabelWorldPos(
  ctx: CanvasRenderingContext2D,
  worldX: number,
  worldY: number,
  canvasWidth?: number,
  canvasHeight?: number,
): [number, number] {
  if (typeof ctx.getTransform !== "function") return [worldX, worldY];
  const canvas = ctx.canvas as { width?: number; height?: number; clientWidth?: number; clientHeight?: number } | undefined;
  const backingW = canvasWidth ?? canvas?.width ?? 0;
  const backingH = canvasHeight ?? canvas?.height ?? 0;
  if (backingW <= 0 || backingH <= 0) return [worldX, worldY];

  const m = ctx.getTransform();
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) <= 1e-9) return [worldX, worldY];

  const dprX =
    canvasWidth !== undefined
      ? 1
      : canvas && canvas.clientWidth && canvas.clientWidth > 0
        ? backingW / canvas.clientWidth
        : 1;
  const dprY =
    canvasHeight !== undefined
      ? 1
      : canvas && canvas.clientHeight && canvas.clientHeight > 0
        ? backingH / canvas.clientHeight
        : 1;
  const marginX = Math.min(OVERLAY_LABEL_MARGIN_X * dprX, backingW * 0.5);
  const marginY = Math.min(OVERLAY_LABEL_MARGIN_Y * dprY, backingH * 0.5);

  const sx = m.a * worldX + m.c * worldY + m.e;
  const sy = m.b * worldX + m.d * worldY + m.f;
  const csx = Math.min(backingW - marginX, Math.max(marginX, sx));
  const csy = Math.min(backingH - marginY, Math.max(marginY, sy));
  if (csx === sx && csy === sy) return [worldX, worldY];

  const dx = csx - m.e;
  const dy = csy - m.f;
  return [(m.d * dx - m.c * dy) / det, (-m.b * dx + m.a * dy) / det];
}

/**
 * Total War-style tactical command overlay for live Commander AI / TeamCommandLayer orders.
 * Renders semi-transparent focus-fire arrows and dashed waypoint / retreat routes.
 * When a command group is selected, highlights every member ship and draws lines from each ship.
 */
export function drawCommandOverlays(
  ctx: CanvasRenderingContext2D,
  commands: readonly CommandOverlayEntry[],
  ships: readonly ShipState[],
  verticalScale: number,
  zoom: number,
  intelView: IntelView = "god",
  fogOfWarEnabled = false,
  selectedGroup: SelectedCommandGroup | null = null,
  canvasWidth?: number,
  canvasHeight?: number,
): void {
  if (commands.length === 0 || ships.length === 0) return;

  const viewerTeam = intelView === "blue" ? 0 : intelView === "red" ? 1 : -1;
  commandCentroidScratch.clear();
  commandShipByIdScratch.clear();
  selectedGroupShipsScratch.length = 0;

  for (let i = 0; i < ships.length; i++) {
    const ship = ships[i];
    if (!ship.isAlive || ship.isDocked || ship.isDebris) continue;
    commandShipByIdScratch.set(ship.id, ship);
    const key = ship.team * 65536 + ship.groupId;
    let bucket = commandCentroidScratch.get(key);
    if (!bucket) {
      bucket = { x: 0, y: 0, count: 0 };
      commandCentroidScratch.set(key, bucket);
    }
    bucket.x += ship.pos[0];
    bucket.y += ship.pos[1];
    bucket.count++;
    if (
      selectedGroup &&
      ship.team === selectedGroup.team &&
      ship.groupId === selectedGroup.groupId
    ) {
      selectedGroupShipsScratch.push(ship);
    }
  }

  const scale = Math.min(3.5, Math.max(0.75, 1 / Math.max(0.2, zoom)));
  const arrowLen = 9.5 * scale;
  const arrowHalfW = 5.2 * scale;
  const markerRadius = 4 * scale;
  const hasSelection = selectedGroup !== null;
  const labelFont = `${Math.round(9 * scale)}px monospace`;

  ctx.save();
  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i];
    if (fogOfWarEnabled && viewerTeam !== -1 && cmd.team !== viewerTeam) continue;

    const bucket = commandCentroidScratch.get(cmd.team * 65536 + cmd.groupId);
    if (!bucket || bucket.count === 0) continue;
    const isSelected =
      selectedGroup !== null &&
      cmd.team === selectedGroup.team &&
      cmd.groupId === selectedGroup.groupId;
    const cx = bucket.x / bucket.count;
    const cy = bucket.y / bucket.count;
    const teamColor = cmd.team === 0 ? "#38bdf8" : "#f87171";
    const dimFactor = hasSelection && !isSelected ? 0.5 : 1;

    // 0. Selected group member highlight rings
    if (isSelected && selectedGroupShipsScratch.length > 0) {
      ctx.save();
      ctx.strokeStyle = teamColor;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.8 * scale;
      ctx.setLineDash([]);
      for (let m = 0; m < selectedGroupShipsScratch.length; m++) {
        const member = selectedGroupShipsScratch[m];
        ctx.beginPath();
        ctx.arc(member.pos[0], member.pos[1], member.size * 1.45 + 3 * scale, 0, Math.PI * 2);
        strokeWithoutPitch(ctx, verticalScale);
      }
      ctx.restore();
    }

    // 1. Retreat route (amber/orange dashed line + ring marker + label)
    if (cmd.retreatPoint) {
      const [rx, ry] = cmd.retreatPoint;
      ctx.save();
      ctx.strokeStyle = "#fbbf24";
      ctx.fillStyle = "#fbbf24";
      ctx.globalAlpha = (isSelected ? 0.82 : 0.5) * dimFactor;
      ctx.lineWidth = (isSelected ? 1.8 : 1.5) * scale;
      ctx.setLineDash([5 * scale, 5 * scale]);
      if (isSelected && selectedGroupShipsScratch.length > 0) {
        for (let m = 0; m < selectedGroupShipsScratch.length; m++) {
          const member = selectedGroupShipsScratch[m];
          ctx.beginPath();
          ctx.moveTo(member.pos[0], member.pos[1]);
          ctx.lineTo(rx, ry);
          strokeWithoutPitch(ctx, verticalScale);
        }
      } else {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(rx, ry);
        strokeWithoutPitch(ctx, verticalScale);
      }

      ctx.setLineDash([]);
      if (isSelected) {
        ctx.beginPath();
        ctx.arc(rx, ry, markerRadius * 1.85, 0, Math.PI * 2);
        strokeWithoutPitch(ctx, verticalScale);
      }
      ctx.beginPath();
      ctx.arc(rx, ry, markerRadius * 1.15, 0, Math.PI * 2);
      strokeWithoutPitch(ctx, verticalScale);
      ctx.beginPath();
      ctx.arc(rx, ry, markerRadius * 0.45, 0, Math.PI * 2);
      ctx.fill();

      const [labelX, labelY] = clampOverlayLabelWorldPos(
        ctx,
        rx,
        ry - markerRadius * 1.8 - 4 * scale,
        canvasWidth,
        canvasHeight,
      );
      counterPitch(ctx, labelX, labelY, verticalScale);
      ctx.globalAlpha = (isSelected ? 0.95 : 0.72) * dimFactor;
      ctx.font = labelFont;
      ctx.textAlign = "center";
      ctx.fillText("RETREAT", labelX, labelY);
      ctx.restore();
    }

    // 2. Waypoint route (team-colored dashed line + small circle marker + label; skip if same as retreatPoint)
    if (cmd.waypoint && !samePoint2D(cmd.waypoint, cmd.retreatPoint)) {
      const [wx, wy] = cmd.waypoint;
      const wpLabel = commandWaypointLabel(cmd);
      ctx.save();
      ctx.strokeStyle = teamColor;
      ctx.fillStyle = teamColor;
      ctx.globalAlpha = (isSelected ? 0.78 : 0.36) * dimFactor;
      ctx.lineWidth = (isSelected ? 1.65 : 1.35) * scale;
      ctx.setLineDash([7 * scale, 6 * scale]);
      if (isSelected && selectedGroupShipsScratch.length > 0) {
        for (let m = 0; m < selectedGroupShipsScratch.length; m++) {
          const member = selectedGroupShipsScratch[m];
          ctx.beginPath();
          ctx.moveTo(member.pos[0], member.pos[1]);
          ctx.lineTo(wx, wy);
          strokeWithoutPitch(ctx, verticalScale);
        }
      } else {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(wx, wy);
        strokeWithoutPitch(ctx, verticalScale);
      }

      ctx.setLineDash([]);
      if (isSelected) {
        ctx.beginPath();
        ctx.arc(wx, wy, markerRadius * 1.75, 0, Math.PI * 2);
        strokeWithoutPitch(ctx, verticalScale);
      }
      ctx.beginPath();
      ctx.arc(wx, wy, markerRadius, 0, Math.PI * 2);
      strokeWithoutPitch(ctx, verticalScale);

      const [labelX, labelY] = clampOverlayLabelWorldPos(
        ctx,
        wx,
        wy - markerRadius * 1.7 - 4 * scale,
        canvasWidth,
        canvasHeight,
      );
      counterPitch(ctx, labelX, labelY, verticalScale);
      ctx.globalAlpha = (isSelected ? 0.95 : 0.65) * dimFactor;
      ctx.font = labelFont;
      ctx.textAlign = "center";
      ctx.fillText(wpLabel, labelX, labelY);
      ctx.restore();
    }

    // 3. Focus-fire arrow (team-colored line + arrowhead; dashed + subtle label for anti_screen / strike_craft)
    if (cmd.focusTargetId) {
      const target = commandShipByIdScratch.get(cmd.focusTargetId);
      if (target) {
        const isPriorityScreen =
          cmd.directive === "anti_screen" || cmd.priority === "strike_craft";
        const hasOtherLabel =
          Boolean(cmd.retreatPoint) ||
          (Boolean(cmd.waypoint) && !samePoint2D(cmd.waypoint, cmd.retreatPoint)) ||
          isPriorityScreen;

        ctx.save();
        ctx.strokeStyle = teamColor;
        ctx.fillStyle = teamColor;
        ctx.globalAlpha = (isSelected ? 0.85 : 0.65) * dimFactor;
        ctx.lineWidth = (isSelected ? 2.2 : 2.0) * scale;

        if (isSelected && selectedGroupShipsScratch.length > 0) {
          for (let m = 0; m < selectedGroupShipsScratch.length; m++) {
            const member = selectedGroupShipsScratch[m];
            drawFocusArrow(
              ctx,
              member.pos[0],
              member.pos[1],
              target.pos[0],
              target.pos[1],
              target.size,
              verticalScale,
              arrowLen,
              arrowHalfW,
              isPriorityScreen,
            );
          }
        } else {
          const dist = drawFocusArrow(
            ctx,
            cx,
            cy,
            target.pos[0],
            target.pos[1],
            target.size,
            verticalScale,
            arrowLen,
            arrowHalfW,
            isPriorityScreen,
          );
          if (isPriorityScreen && dist > 60 * scale) {
            const ux = (target.pos[0] - cx) / dist;
            const uy = (target.pos[1] - cy) / dist;
            const inset = Math.min(target.size + 8, dist * 0.35);
            const tx = target.pos[0] - ux * inset;
            const ty = target.pos[1] - uy * inset;
            const mx = (cx + tx) * 0.5;
            const my = (cy + ty) * 0.5;
            const label = cmd.directive === "anti_screen" ? "ANTI-SCREEN" : "STRIKE";
            const [labelX, labelY] = clampOverlayLabelWorldPos(
              ctx,
              mx,
              my - 6 * scale,
              canvasWidth,
              canvasHeight,
            );
            counterPitch(ctx, labelX, labelY, verticalScale);
            ctx.globalAlpha = 0.55 * dimFactor;
            ctx.font = labelFont;
            ctx.textAlign = "center";
            ctx.fillText(label, labelX, labelY);
          }
        }

        if (!hasOtherLabel) {
          const ringRadius = target.size + 6 * scale;
          ctx.setLineDash([]);
          ctx.globalAlpha = (isSelected ? 0.85 : 0.65) * dimFactor;
          ctx.lineWidth = (isSelected ? 1.8 : 1.5) * scale;
          ctx.beginPath();
          ctx.arc(target.pos[0], target.pos[1], ringRadius, 0, Math.PI * 2);
          strokeWithoutPitch(ctx, verticalScale);

          const [labelX, labelY] = clampOverlayLabelWorldPos(
            ctx,
            target.pos[0],
            target.pos[1] - ringRadius - 4 * scale,
            canvasWidth,
            canvasHeight,
          );
          counterPitch(ctx, labelX, labelY, verticalScale);
          ctx.globalAlpha = (isSelected ? 0.92 : 0.72) * dimFactor;
          ctx.font = labelFont;
          ctx.textAlign = "center";
          ctx.fillText("FOCUS", labelX, labelY);
        }
        ctx.restore();
      }
    }
  }
  ctx.restore();

  commandCentroidScratch.clear();
  commandShipByIdScratch.clear();
  selectedGroupShipsScratch.length = 0;
}

export function drawEchelonIndicators(
  ctx: CanvasRenderingContext2D,
  wings: FighterWingVisual[],
  ships: ShipState[],
  verticalScale: number,
  intelView: IntelView = "god",
  fogOfWarEnabled = false,
): void {
  const viewerTeam = intelView === "blue" ? 0 : intelView === "red" ? 1 : -1;
  for (const wing of wings) {
    if (fogOfWarEnabled && viewerTeam !== -1 && wing.team !== viewerTeam) continue;
    const members = ships.filter(
      (ship) => ship.isAlive && !ship.isDocked && wing.members.includes(ship.id),
    );
    if (members.length === 0) continue;
    const x = members.reduce((sum, ship) => sum + ship.pos[0], 0) / members.length;
    const y = members.reduce((sum, ship) => sum + ship.pos[1], 0) / members.length;
    const heading =
      wing.heading + (wing.phase === "egress" || wing.phase === "rejoin" ? Math.PI : 0);
    const color =
      wing.phase === "attack" ? "#fbbf24" : wing.phase === "egress" ? "#a5f3fc" : "#94a3b8";
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(heading);
    ctx.globalAlpha = 0.65;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const offset of [35, 45]) {
      ctx.moveTo(offset - 7, -8);
      ctx.lineTo(offset, 0);
      ctx.lineTo(offset - 7, 8);
    }
    ctx.stroke();
    ctx.restore();
    ctx.save();
    counterPitch(ctx, x, y - 25, verticalScale);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.8;
    ctx.font = "10px monospace";
    ctx.textAlign = "center";
    ctx.fillText(
      `${wing.team === 0 ? "BLUE" : "RED"} G${wing.groupId} E${wing.wave} ${wing.phase.toUpperCase()}`,
      x,
      y - 25,
    );
    ctx.restore();
  }
}

export function drawRadiationInterference(
  ctx: CanvasRenderingContext2D,
  viewport: Viewport,
  zoom: number,
  time: number,
  safeRadius = ARENA_RADIUS,
): void {
  const furthestX = Math.max(Math.abs(viewport.minX), Math.abs(viewport.maxX));
  const furthestY = Math.max(Math.abs(viewport.minY), Math.abs(viewport.maxY));
  if (Math.hypot(furthestX, furthestY) <= safeRadius) return;

  const width = viewport.maxX - viewport.minX;
  const height = viewport.maxY - viewport.minY;
  const tile = radiationTileCanvas();

  ctx.save();
  ctx.beginPath();
  ctx.rect(viewport.minX, viewport.minY, width, height);
  ctx.moveTo(safeRadius, 0);
  ctx.arc(0, 0, safeRadius, 0, Math.PI * 2);
  ctx.clip("evenodd");

  // Subtle green-amber ionizing haze across the hazard exterior
  const hardRadius = safeRadius + Math.max(1, ARENA_HARD_PULL_RADIUS - ARENA_RADIUS);
  ctx.fillStyle = "rgba(16, 48, 36, 0.22)";
  ctx.fillRect(viewport.minX, viewport.minY, width, height);

  if (tile) {
    const pattern = ctx.createPattern(tile, "repeat");
    if (pattern) {
      const tileScale = Math.max(0.5, Math.min(2.5, 1 / Math.max(0.4, zoom)));
      const stepA = 256 * tileScale;
      const offsetAX = (((time * 28) % stepA) + stepA) % stepA;
      const offsetAY = (((time * 13) % stepA) + stepA) % stepA;
      const offsetBX = (((-time * 19 + 97) % stepA) + stepA) % stepA;
      const offsetBY = (((time * 23 + 61) % stepA) + stepA) % stepA;
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.1);

      ctx.save();
      ctx.globalAlpha = 0.55 + 0.2 * pulse;
      ctx.translate(offsetAX, offsetAY);
      ctx.scale(tileScale, tileScale);
      ctx.fillStyle = pattern;
      ctx.fillRect(
        (viewport.minX - offsetAX) / tileScale,
        (viewport.minY - offsetAY) / tileScale,
        width / tileScale,
        height / tileScale,
      );
      ctx.restore();

      // Secondary counter-drifting layer for organic shimmer without per-pixel Math.sin
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.2 * (1 - pulse);
      ctx.translate(offsetBX, offsetBY);
      ctx.scale(tileScale, tileScale);
      ctx.fillStyle = pattern;
      ctx.fillRect(
        (viewport.minX - offsetBX) / tileScale,
        (viewport.minY - offsetBY) / tileScale,
        width / tileScale,
        height / tileScale,
      );
      ctx.restore();
    }
  }

  // Crisp pulsing inner hazard boundary arc
  const edgePulse = 0.35 + 0.2 * Math.sin(time * 2.8);
  ctx.strokeStyle = `rgba(134, 239, 172, ${edgePulse})`;
  ctx.lineWidth = Math.max(1.5, 2.5 / zoom);
  ctx.beginPath();
  ctx.arc(0, 0, safeRadius + 1 / zoom, 0, Math.PI * 2);
  ctx.stroke();

  if (Math.hypot(furthestX, furthestY) > hardRadius) {
    ctx.strokeStyle = `rgba(250, 204, 21, ${0.22 + 0.14 * Math.sin(time * 3.4)})`;
    ctx.lineWidth = Math.max(1.2, 2 / zoom);
    ctx.setLineDash([12 / zoom, 10 / zoom]);
    ctx.beginPath();
    ctx.arc(0, 0, hardRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}

export function drawTacticalGrid(
  ctx: CanvasRenderingContext2D,
  time: number,
  pitchDeg: number,
  safeRadius = ARENA_RADIUS,
): void {
  const gridSize = 100;
  const radius = ARENA_RADIUS;
  const tilt = Math.cos((pitchDeg * Math.PI) / 180);
  const verticalScale = pitchVerticalScale(pitchDeg);

  ctx.save();

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.clip();
  if (tilt > 0.01) {
    const fade = ctx.createLinearGradient(0, -radius, 0, radius);
    fade.addColorStop(0, "rgba(30, 56, 75, 0.08)");
    fade.addColorStop(0.55, "rgba(30, 56, 75, 0.2)");
    fade.addColorStop(1, "rgba(30, 56, 75, 0.32)");
    ctx.strokeStyle = fade;
  } else {
    ctx.strokeStyle = "rgba(30, 41, 59, 0.4)";
  }
  ctx.lineWidth = 1;

  ctx.beginPath();
  for (let x = -radius; x <= radius; x += gridSize) {
    ctx.moveTo(x, -radius);
    ctx.lineTo(x, radius);
  }
  for (let y = -radius; y <= radius; y += gridSize) {
    ctx.moveTo(-radius, y);
    ctx.lineTo(radius, y);
  }
  ctx.stroke();
  ctx.restore();

  // A diffuse field suggests the buffer without stacking projected rings.
  const innerGlowRadius = Math.max(0, radius - 100);
  const outerGlowRadius = ARENA_HARD_PULL_RADIUS + 180;
  const glowSpan = outerGlowRadius - innerGlowRadius;
  const boundaryStop = (radius - innerGlowRadius) / glowSpan;
  const hazardStop = (ARENA_HARD_PULL_RADIUS - innerGlowRadius) / glowSpan;
  const glow = ctx.createRadialGradient(0, 0, innerGlowRadius, 0, 0, outerGlowRadius);
  glow.addColorStop(0, "rgba(103, 232, 249, 0)");
  glow.addColorStop(boundaryStop, "rgba(103, 232, 249, 0.1)");
  glow.addColorStop(hazardStop, "rgba(251, 191, 36, 0.05)");
  glow.addColorStop(1, "rgba(251, 191, 36, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, outerGlowRadius, 0, Math.PI * 2);
  ctx.fill();

  const shimmer = 0.2 + 0.05 * Math.sin(time * 0.7);
  ctx.strokeStyle = `rgba(103, 232, 249, ${shimmer * (1 - tilt * 0.45)})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.stroke();
  {
    ctx.save();
    ctx.fillStyle = "rgba(103, 232, 249, 0.6)";
    ctx.font = "10px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const shieldLabel = "CONTAINMENT SHIELD BOUNDARY • 100% ATTENUATION";
    const label = (text: string, y: number) => {
      ctx.save();
      ctx.translate(0, y);
      ctx.scale(1, 1 / verticalScale);
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    label(shieldLabel, -radius + 18 / verticalScale);
    label(shieldLabel, radius - 18 / verticalScale);
    ctx.fillStyle = "rgba(251, 191, 36, 0.55)";
    const bufferLabel = "IONIZING BUFFER ZONE • PARTIAL DAMPENING";
    const bufferCenter = (radius + ARENA_HARD_PULL_RADIUS) / 2;
    label(bufferLabel, -bufferCenter);
    label(bufferLabel, bufferCenter);
    label("☢ DEEP COSMIC RADIATION HAZARD", -ARENA_HARD_PULL_RADIUS - 20 / verticalScale);
    label("☢ DEEP COSMIC RADIATION HAZARD", ARENA_HARD_PULL_RADIUS + 20 / verticalScale);
    ctx.restore();
  }

  if (safeRadius < radius) {
    const pulse = 0.55 + 0.25 * Math.sin(time * 3.5);
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.moveTo(safeRadius, 0);
    ctx.arc(0, 0, safeRadius, 0, Math.PI * 2, true);
    ctx.fillStyle = "rgba(239, 68, 68, 0.06)";
    ctx.fill("evenodd");

    const innerGlow = Math.max(0, safeRadius - 80);
    const outerGlow = safeRadius + 80;
    const ringGlow = ctx.createRadialGradient(0, 0, innerGlow, 0, 0, outerGlow);
    ringGlow.addColorStop(0, "rgba(245, 158, 11, 0)");
    ringGlow.addColorStop(0.5, `rgba(245, 158, 11, ${0.14 * pulse})`);
    ringGlow.addColorStop(1, "rgba(239, 68, 68, 0)");
    ctx.fillStyle = ringGlow;
    ctx.beginPath();
    ctx.arc(0, 0, outerGlow, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = `rgba(245, 158, 11, ${pulse * (1 - tilt * 0.35)})`;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([14, 8]);
    ctx.beginPath();
    ctx.arc(0, 0, safeRadius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = `rgba(251, 191, 36, ${0.65 + 0.2 * pulse})`;
    ctx.font = "10px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const shrinkLabel = `☢ COLLAPSING CONTAINMENT • R=${Math.round(safeRadius)}`;
    for (const y of [-safeRadius + 16 / verticalScale, safeRadius - 16 / verticalScale]) {
      ctx.save();
      ctx.translate(0, y);
      ctx.scale(1, 1 / verticalScale);
      ctx.fillText(shrinkLabel, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  ctx.restore();
}

export function drawRadiationWarning(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  time: number,
  verticalScale: number,
): void {
  const radius = Math.max(ship.size * 1.5, shieldEnvelopeRadius(ship)) + 7;
  const pulse = 0.4 + 0.2 * Math.sin(time * 4);
  ctx.save();
  ctx.strokeStyle = `rgba(202, 204, 42, ${pulse})`;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.arc(ship.pos[0], ship.pos[1], radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = `rgba(250, 204, 21, ${pulse + 0.25})`;
  ctx.font = "10px monospace";
  ctx.textAlign = "center";
  counterPitch(ctx, ship.pos[0], ship.pos[1] - radius - 5, verticalScale);
  ctx.fillText("☢ RAD", ship.pos[0], ship.pos[1] - radius - 5);
  ctx.restore();
}

export function drawTacticalTrajectory(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  sim: TacticalPresentationState,
  wings: FighterWingVisual[],
  verticalScale: number,
  zoom: number,
): void {
  if (ship.isDebris) {
    const label = "KINETIC DEBRIS • DRIFTING";
    const x = ship.pos[0];
    const y = ship.pos[1] + ship.size + 18;
    ctx.save();
    counterPitch(ctx, x, y, verticalScale);
    ctx.font = "10px monospace";
    const width = ctx.measureText(label).width + 16;
    ctx.fillStyle = "rgba(10, 15, 26, 0.85)";
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x - width / 2, y - 4, width, 18, 4);
    else ctx.rect(x - width / 2, y - 4, width, 18);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = "#94a3b8";
    ctx.fillText(label, x, y + 9);
    ctx.restore();
    return;
  }
  const isBlue = ship.team === 0;
  const primaryColor = isBlue ? "#38bdf8" : "#f87171";
  const speed = Math.hypot(ship.velocity[0], ship.velocity[1]);
  const auxiliaries =
    ship.hullClass === "carrier"
      ? sim.ships.filter(
          (s) =>
            s.isAlive &&
            s.flagshipId === ship.id &&
            (s.hullClass === "strike_craft" || s.hullClass === "corvette"),
        )
      : [];
  if (ship.hullClass === "carrier") {
    ctx.save();
    ctx.strokeStyle = primaryColor;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    for (const craft of auxiliaries) {
      if (craft.isDocked || !(craft.carrierRecovering || craft.fighterPhase === "recover"))
        continue;
      ctx.moveTo(...craft.pos);
      ctx.lineTo(...ship.pos);
    }
    strokeWithoutPitch(ctx, verticalScale);
    ctx.restore();
  }

  // 1. Target Lock & Engagement Line
  const targetId =
    ship.navigationTargetId ??
    ship.maneuverTargetId ??
    ship.dogfightTargetId ??
    ship.turrets.find((t) => t.currentTargetId)?.currentTargetId ??
    null;
  const target = targetId
    ? sim.ships.find((s) => s.id === targetId && s.isAlive && s.team !== ship.team)
    : null;

  if (target) {
    const dist = Math.hypot(target.pos[0] - ship.pos[0], target.pos[1] - ship.pos[1]);
    ctx.save();
    ctx.strokeStyle = "rgba(239, 68, 68, 0.4)";
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(ship.pos[0], ship.pos[1]);
    ctx.lineTo(target.pos[0], target.pos[1]);
    strokeWithoutPitch(ctx, verticalScale);

    // Target Corner Brackets
    const br = Math.max(shieldEnvelopeRadius(target), 20);
    const bLen = Math.min(br * 0.4, 10);
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([]);
    const [tx, ty] = target.pos;
    counterPitch(ctx, tx, ty, verticalScale);

    ctx.beginPath();
    ctx.moveTo(tx - br, ty - br + bLen);
    ctx.lineTo(tx - br, ty - br);
    ctx.lineTo(tx - br + bLen, ty - br);
    ctx.moveTo(tx + br - bLen, ty - br);
    ctx.lineTo(tx + br, ty - br);
    ctx.lineTo(tx + br, ty - br + bLen);
    ctx.moveTo(tx - br, ty + br - bLen);
    ctx.lineTo(tx - br, ty + br);
    ctx.lineTo(tx - br + bLen, ty + br);
    ctx.moveTo(tx + br - bLen, ty + br);
    ctx.lineTo(tx + br, ty + br);
    ctx.lineTo(tx + br, ty + br - bLen);
    ctx.stroke();

    ctx.fillStyle = "rgba(239, 68, 68, 0.9)";
    ctx.font = "10px monospace";
    ctx.textAlign = "center";
    ctx.fillText(`LOCK: ${target.name} (${Math.round(dist)}u)`, tx, ty - br - 5);
    ctx.restore();
  }

  // 2. Extrapolated Billiards-Style Trajectory Course Vector
  if (speed > 3) {
    const horizon = isCapitalShip(ship) ? 8 : 2.5;
    const predX = ship.pos[0] + ship.velocity[0] * horizon;
    const predY = ship.pos[1] + ship.velocity[1] * horizon;

    ctx.save();
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(ship.pos[0], ship.pos[1]);
    ctx.lineTo(predX, predY);
    strokeWithoutPitch(ctx, verticalScale);

    // End Waypoint Marker (Circle + Reticle)
    counterPitch(ctx, predX, predY, verticalScale);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(predX, predY, 8, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = primaryColor;
    ctx.beginPath();
    ctx.arc(predX, predY, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(predX - 12, predY);
    ctx.lineTo(predX - 8, predY);
    ctx.moveTo(predX + 8, predY);
    ctx.lineTo(predX + 12, predY);
    ctx.moveTo(predX, predY - 12);
    ctx.lineTo(predX, predY - 8);
    ctx.moveTo(predX, predY + 8);
    ctx.lineTo(predX, predY + 12);
    ctx.stroke();

    ctx.font = "9px monospace";
    ctx.textAlign = "left";
    ctx.fillStyle = primaryColor;
    ctx.fillText(`+${horizon}s`, predX + 14, predY + 3);
    ctx.restore();
  }

  // 3. Tactical Intent & State HUD Pill
  let intent = "COMBAT PATROL";
  if (ship.hullClass === "strike_craft") {
    switch (ship.fighterPhase) {
      case "attack":
        intent = "STRIKE RUN";
        break;
      case "egress":
        intent = "EGRESS / REPOSITION";
        break;
      case "staging":
        intent = "STAGING FORMATION";
        break;
      case "rejoin":
        intent = "REJOINING SQUAD";
        break;
      case "recover":
        intent = "RECOVERING / RETREAT";
        break;
      default:
        intent = ship.dogfightTargetId ? "DOGFIGHT INTERCEPT" : "WING CRUISE";
    }
  } else if (ship.hullClass === "battleship" || ship.hullClass === "cruiser") {
    if (ship.escapeUntil && ship.escapeUntil > sim.timeElapsed) {
      intent = "EVADING SPINAL FIRE";
    } else if (ship.capitalManeuver === "broadside_hold") {
      intent = "BROADSIDE COMBAT";
    } else if (ship.capitalManeuver === "bow_acquire") {
      intent = "BOW PURSUIT";
    } else if (target) {
      intent = "ENGAGING CAPITAL";
    } else {
      intent = "LINE OF BATTLE";
    }
  } else if (ship.hullClass === "corvette") {
    intent = target ? "SCREEN & FLAK FIRE" : "ESCORT FORMATION";
  }

  const barsHeight = 3 * Math.max(2.5, 1.5 / zoom) + 2 * Math.max(1, 1 / zoom);
  const pillY =
    ship.pos[1] + Math.max(ship.size + 18, ship.size * 1.55 + 5 + (barsHeight + 8) / verticalScale);
  const pillX = ship.pos[0];
  const tier = sim.crewVeterancy?.[ship.team] ?? "pilot";
  const line1 = `SPD: ${Math.round(speed)} u/s • ${tier.toUpperCase()} • ${intent}`;
  const line2 = target
    ? `TGT: ${target.name} [${Math.round(Math.hypot(target.pos[0] - ship.pos[0], target.pos[1] - ship.pos[1]))}u]`
    : null;
  const sideTarget = ship.navigationTargetId
    ? sim.ships.find(
        (candidate) =>
          candidate.isAlive &&
          candidate.team !== ship.team &&
          candidate.id !== ship.navigationTargetId &&
          candidate.id !== targetId &&
          ship.turrets.some(
            (turret) =>
              turret.currentTargetKind !== "missile" && turret.currentTargetId === candidate.id,
          ),
      )
    : undefined;
  const sideLine = sideTarget
    ? `SIDE TGT: ${sideTarget.name} (${Math.round(Math.hypot(sideTarget.pos[0] - ship.pos[0], sideTarget.pos[1] - ship.pos[1]))}u)`
    : null;
  const relatedWings = wings.filter((wing) => {
    if (!wing.members.some((id) => sim.ships.some((member) => member.id === id && member.isAlive)))
      return false;
    if (ship.hullClass === "strike_craft") return wing.members.includes(ship.id);
    if (ship.hullClass === "cruiser" || ship.hullClass === "battleship") {
      return wing.team === ship.team || wing.targetId === ship.id;
    }
    return false;
  });
  const wingLines = relatedWings.map((wing) => {
    const affiliation =
      ship.hullClass === "strike_craft"
        ? ""
        : `${wing.team === ship.team ? "FRIENDLY" : "INCOMING"} G${wing.groupId} • `;
    return `${affiliation}${echelonLabel(wing)} • ${wing.phase.toUpperCase()}`;
  });
  if (ship.hullClass === "carrier") {
    const repairing = auxiliaries.filter(
      (craft) => craft.isDocked && craft.hangarTurnaroundUntil !== undefined,
    ).length;
    const ready = auxiliaries.filter(
      (craft) => craft.isDocked && craft.hangarTurnaroundUntil === undefined,
    ).length;
    const airborne = auxiliaries.filter((craft) => !craft.isDocked).length;
    wingLines.push(`HANGAR: ${repairing} in repair • ${ready} ready • ${airborne} airborne`);
    const fabrication = sim.getCarrierFabrication(ship);
    wingLines.push(
      fabrication.currentWings >= fabrication.maxWings
        ? "FAB: FULL"
        : `FAB: +2 in ${Math.ceil(fabrication.timerRemaining)}s`,
    );
  }
  if (ship.hullClass === "strike_craft" && wingLines.length === 0)
    wingLines.push("ECHELON PENDING");

  ctx.save();
  counterPitch(ctx, pillX, pillY, verticalScale);
  ctx.font = "10px monospace";
  const w1 = ctx.measureText(line1).width;
  const w2 = line2 ? ctx.measureText(line2).width : 0;
  const boxW =
    Math.max(
      w1,
      w2,
      sideLine ? ctx.measureText(sideLine).width : 0,
      ...wingLines.map((line) => ctx.measureText(line).width),
    ) + 16;
  const boxH = 18 + (line2 ? 13 : 0) + (sideLine ? 13 : 0) + wingLines.length * 13;

  ctx.fillStyle = "rgba(10, 15, 26, 0.85)";
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = 1;

  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(pillX - boxW / 2, pillY - 4, boxW, boxH, 4);
  } else {
    ctx.rect(pillX - boxW / 2, pillY - 4, boxW, boxH);
  }
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.fillStyle = primaryColor;
  ctx.fillText(line1, pillX, pillY + 9);
  if (line2) {
    ctx.fillStyle = "rgba(244, 114, 182, 0.9)";
    ctx.fillText(line2, pillX, pillY + 22);
  }
  if (sideLine) {
    ctx.fillStyle = "#c4b5fd";
    ctx.fillText(sideLine, pillX, pillY + 22 + (line2 ? 13 : 0));
  }
  ctx.fillStyle = "#fbbf24";
  wingLines.forEach((line, index) => {
    ctx.fillText(line, pillX, pillY + 22 + (line2 ? 13 : 0) + (sideLine ? 13 : 0) + index * 13);
  });
  ctx.restore();
}
