// Procedural vector renderer for 2.5D ship hulls, Terran (sharp/industrial) vs Alien (curved/sleek), thruster flames, bridges, and turrets

import { rotatePoint } from "../engine/math2d";
import { shieldEnvelopeRadius } from "../engine/shieldGeometry";
import type { ShipState, TurretMountState, Vector2 } from "../types/combat";
import { traceHeavyHull } from "./capitalHullDepth";
import { damageState, engineNozzles, engineSpeed, hasFighterHazard } from "./effects";
import { drawRadialGlow, shieldGlowSprite } from "./glowSprites";
import { drawHullArmor } from "./hullArmor";
import { type DetailHullKey, drawHullDetailsFromSpec } from "./hullDetailSpecs";
import { traceLightHull } from "./lightHullDepth";
import { deckDetailCenter, drawPreviewDeckDetail, previewDeckDetails } from "./previewDeckDetails";
import {
  drawPreviewKeel,
  drawPreviewSuperstructure,
  drawPreviewTerrace,
  previewBridge,
  previewDepthFactor,
  previewKeelHeight,
  previewTerraceHeight,
} from "./previewDepth";
import { drawReworkHull } from "./reworkHullRenderer";
import { ShipSpriteCache } from "./shipSpriteCache";
import { renderTurret } from "./turretRenderer";

// Size and hardpoint layout are fixed configuration of each bounded cache instance.
// Rasterize at 3 pixels/world unit, above the battlefield's maximum 2.5x zoom.
const hullSprites = new Map<string, ShipSpriteCache>();

interface HullKeyCache {
  hullClass: ShipState["hullClass"];
  hullModel: ShipState["hullModel"];
  team: ShipState["team"];
  size: number;
  resolution: number;
  carrierScale: number;
  turretsRef: readonly TurretMountState[];
  turretNums: number[];
  turretTypes: string[];
  key: string;
}

const shipHullKeyCache = new WeakMap<ShipState, HullKeyCache>();

function getSingularCameraScale(ctx: CanvasRenderingContext2D): number {
  const transform = ctx.getTransform();
  // The largest singular value is independent of ship heading under pitch.
  const sum = transform.a ** 2 + transform.b ** 2 + transform.c ** 2 + transform.d ** 2;
  const determinant = transform.a * transform.d - transform.b * transform.c;
  return Number(
    Math.sqrt((sum + Math.sqrt(Math.max(0, sum ** 2 - 4 * determinant ** 2))) / 2).toPrecision(6),
  );
}

function getContextZoom(ctx: CanvasRenderingContext2D): number {
  const transform = ctx.getTransform();
  return Math.hypot(transform.a, transform.b);
}

function turretsMatchCache(
  turrets: readonly TurretMountState[],
  nums: number[],
  types: string[],
): boolean {
  if (turrets.length !== types.length) return false;
  for (let i = 0; i < turrets.length; i++) {
    const turret = turrets[i];
    const j = i * 3;
    if (
      turret.offset[0] !== nums[j] ||
      turret.offset[1] !== nums[j + 1] ||
      turret.baseRadius !== nums[j + 2] ||
      turret.weapon.weaponType !== types[i]
    ) {
      return false;
    }
  }
  return true;
}

function getHullCacheKey(ship: ShipState, resolution: number, cameraScale: number): string {
  const carrierScale = ship.hullClass === "carrier" ? cameraScale : 0;
  const cached = shipHullKeyCache.get(ship);
  if (
    cached &&
    cached.hullClass === ship.hullClass &&
    cached.hullModel === ship.hullModel &&
    cached.team === ship.team &&
    cached.size === ship.size &&
    cached.resolution === resolution &&
    cached.carrierScale === carrierScale &&
    cached.turretsRef === ship.turrets &&
    turretsMatchCache(ship.turrets, cached.turretNums, cached.turretTypes)
  ) {
    return cached.key;
  }

  const turretCount = ship.turrets.length;
  const turretNums = new Array<number>(turretCount * 3);
  const turretTypes = new Array<string>(turretCount);
  let turretSig = "";
  for (let i = 0; i < turretCount; i++) {
    const turret = ship.turrets[i];
    const j = i * 3;
    turretNums[j] = turret.offset[0];
    turretNums[j + 1] = turret.offset[1];
    turretNums[j + 2] = turret.baseRadius;
    turretTypes[i] = turret.weapon.weaponType;
    turretSig += `${turret.offset[0]},${turret.offset[1]},${turret.baseRadius},${turret.weapon.weaponType};`;
  }

  const key = `${ship.hullClass}|${ship.hullModel ?? ""}|${ship.team}|${ship.size}|${resolution}|${carrierScale}|${turretSig}`;
  shipHullKeyCache.set(ship, {
    hullClass: ship.hullClass,
    hullModel: ship.hullModel,
    team: ship.team,
    size: ship.size,
    resolution,
    carrierScale,
    turretsRef: ship.turrets,
    turretNums,
    turretTypes,
    key,
  });
  return key;
}

function drawCachedHull(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  cameraScaleOverride?: number,
  lowDetail = false,
): boolean {
  if (typeof OffscreenCanvas === "undefined") return false;
  const cameraScale = cameraScaleOverride ?? getSingularCameraScale(ctx);
  const resolution = Math.max(3, 2 ** Math.ceil(Math.log2(cameraScale)));
  const key = getHullCacheKey(ship, resolution, cameraScale);
  let deck = hullSprites.get(key);
  const extent = ship.size * 1.6 + 4;
  if (!deck) {
    const snapshot = {
      ...ship,
      turrets: ship.turrets.map((turret) => ({ ...turret, offset: [...turret.offset] as Vector2 })),
    };
    deck = new ShipSpriteCache(Math.ceil(extent * 2 * resolution), (offscreen, _, team, pixels) => {
      offscreen.translate(pixels / 2, pixels / 2);
      offscreen.scale(resolution, resolution);
      const hullContext = offscreen as unknown as CanvasRenderingContext2D;
      drawFactionHull(hullContext, snapshot, team === 0, undefined, true, resolution / cameraScale);
      if (!snapshot.hullModel) drawHullArmor(hullContext, snapshot);
    });
    const oldest = hullSprites.keys().next().value;
    if (hullSprites.size >= 32 && oldest !== undefined) hullSprites.delete(oldest);
    hullSprites.set(key, deck);
  }
  const sprite = deck.get(ship.hullClass, ship.team);
  if (!sprite) return false;
  const width = sprite.width / resolution;
  const effectiveScale = resolution * cameraScale;
  const drawSource =
    effectiveScale < 0.32
      ? (deck.getMip(ship.hullClass, ship.team, "quarter") ?? sprite)
      : effectiveScale < 0.65
        ? (deck.getMip(ship.hullClass, ship.team, "half") ?? sprite)
        : sprite;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(drawSource, -width / 2, -width / 2, width, width);
  ctx.restore();
  if (lowDetail) {
    return true;
  }
  drawAnimatedHullDetails(ctx, ship);
  return true;
}

function drawCarrierRecessLight(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  time: number,
  index: number,
  side: number,
): void {
  const s = ship.size;
  const pulse = 0.35 + 0.2 * Math.sin(time * 3 + index * 0.8);
  ctx.strokeStyle = `rgba(56, 189, 248, ${pulse + 0.25})`;
  ctx.fillStyle = `rgba(56, 189, 248, ${pulse * 0.35})`;
  ctx.lineWidth = s * 0.015;
  ctx.beginPath();
  ctx.ellipse(s * (-0.62 + index * 0.27), side * s * 0.51, s * 0.075, s * 0.05, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawCarrierRecessLights(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  time: number,
): void {
  ctx.save();
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) drawCarrierRecessLight(ctx, ship, time, i, side);
  }
  ctx.restore();
}

function drawAlienCommandEye(ctx: CanvasRenderingContext2D, ship: ShipState): void {
  const s = ship.size;
  ctx.fillStyle = "#ef4444";
  ctx.beginPath();
  ctx.arc(-s * 0.16, 0, s * (0.075 + 0.01 * Math.sin(performance.now() / 400)), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fde68a";
  ctx.beginPath();
  ctx.arc(-s * 0.16, 0, s * 0.025, 0, Math.PI * 2);
  ctx.fill();
}

function drawTerranDetailPlume(ctx: CanvasRenderingContext2D, ship: ShipState, side: number): void {
  const s = ship.size;
  const speed = Math.min(1, Math.hypot(...ship.velocity) / ship.maxSpeed);
  const corvette = ship.hullClass === "corvette";
  const y = side * s * 0.32;
  ctx.fillStyle = "rgba(56, 189, 248, 0.6)";
  ctx.beginPath();
  ctx.moveTo(-s * (corvette ? 0.68 : 0.61), corvette ? y - s * 0.06 : side * s * 0.29);
  ctx.lineTo(-s * (corvette ? 0.7 + speed * 0.35 : 0.68 + speed * 0.24), y);
  ctx.lineTo(-s * (corvette ? 0.68 : 0.61), corvette ? y + s * 0.06 : side * s * 0.35);
  ctx.closePath();
  ctx.fill();
}

function drawAnimatedHullDetails(ctx: CanvasRenderingContext2D, ship: ShipState): void {
  if (ship.hullModel) return;
  ctx.save();
  if (ship.team !== 0 && ship.hullClass === "battleship") drawAlienCommandEye(ctx, ship);
  if (ship.team === 0 && (ship.hullClass === "corvette" || ship.hullClass === "strike_craft")) {
    const s = ship.size;
    const corvette = ship.hullClass === "corvette";
    if (corvette) {
      // Match the vector detail layer's hull clip without rebuilding the static deck.
      ctx.beginPath();
      ctx.moveTo(s * 1.15, 0);
      for (const [x, y] of [
        [0.4, -0.45],
        [-0.5, -0.58],
        [-0.95, -0.32],
        [-0.75, 0],
        [-0.95, 0.32],
        [-0.5, 0.58],
        [0.4, 0.45],
      ])
        ctx.lineTo(s * x, s * y);
      ctx.closePath();
      ctx.clip();
    }
    for (const side of [-1, 1]) {
      drawTerranDetailPlume(ctx, ship, side);
      // The nozzle covers the root of the animated plume in the original painter order.
      if (corvette) {
        ctx.fillStyle = "#0284c7";
        ctx.beginPath();
        ctx.ellipse(-s * 0.61, side * s * 0.32, s * 0.14, s * 0.09, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#bae6fd";
        ctx.beginPath();
        ctx.ellipse(-s * 0.65, side * s * 0.32, s * 0.07, s * 0.04, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = "#0ea5e9";
        ctx.beginPath();
        ctx.arc(-s * 0.59, side * s * 0.32, s * 0.055, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

/** Draw the same hull and hardpoints as the battlefield, without combat HUD overlays. */
export function renderShipPreview(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  time = 0,
  elevation = Math.PI / 6,
  battlefield = false,
  cameraScale?: number,
  lowDetail = false,
): void {
  if (lowDetail && battlefield) {
    ctx.save();
    ctx.rotate(ship.heading);
    if (isWarpBoostActive(ship, time)) drawWarpBoostVfx(ctx, ship, time);
    if (drawCachedHull(ctx, ship, cameraScale, true)) {
      ctx.restore();
      return;
    }
    ctx.restore();
  }
  const isBlue = ship.team === 0;
  if (ship.hullModel) {
    ctx.save();
    ctx.rotate(ship.heading);
    if (isWarpBoostActive(ship, time)) drawWarpBoostVfx(ctx, ship, time);
    if (!(battlefield && drawCachedHull(ctx, ship, cameraScale))) {
      drawFactionHull(ctx, ship, isBlue, time);
    }
    ctx.restore();
    for (const turret of ship.turrets) {
      renderTurret(ctx, ship, turret, isBlue ? "#38bdf8" : "#f87171", undefined, time);
    }
    return;
  }
  const depth = previewDepthFactor(elevation);
  const contextScale = battlefield ? (cameraScale ?? getContextZoom(ctx)) : 0;
  const projectedKeel = battlefield
    ? previewKeelHeight(ship) * Math.cos(elevation) * contextScale
    : 0;
  ctx.save();
  ctx.rotate(ship.heading);
  drawEngineGlow(ctx, ship);
  if (isWarpBoostActive(ship, time)) drawWarpBoostVfx(ctx, ship, time);
  drawPreviewKeel(
    ctx,
    ship,
    depth,
    battlefield ? Math.max(4, Math.min(24, Math.ceil(projectedKeel * 2))) : 24,
  );
  if (battlefield && drawCachedHull(ctx, ship, cameraScale)) {
    if (!ship.hullModel && ship.hullClass === "tender") drawTenderLight(ctx, ship, time);
    if (!ship.hullModel && ship.hullClass === "carrier") drawCarrierRecessLights(ctx, ship, time);
  } else {
    drawFactionHull(ctx, ship, isBlue, time);
    drawHullArmor(ctx, ship);
  }
  ctx.restore();
  const sin = Math.sin(ship.heading);
  const cos = Math.cos(ship.heading);
  // Camera-space depth, rather than projected screen Y, keeps near objects in front.
  const elements: {
    depth: number;
    turret?: TurretMountState;
    detail?: ReturnType<typeof previewDeckDetails>[number];
  }[] = ship.turrets.map((turret) => ({
    depth:
      (turret.offset[0] * sin + turret.offset[1] * cos) * Math.cos(elevation) +
      (previewTerraceHeight(ship, turret) + turret.baseRadius * 0.35) * Math.sin(elevation),
    turret,
  }));
  const bridge = previewBridge(ship);
  elements.push({
    depth:
      (bridge.x * sin + bridge.y * cos) * Math.cos(elevation) + bridge.height * Math.sin(elevation),
  });
  for (const detail of previewDeckDetails(ship)) {
    const [x, y] = deckDetailCenter(detail, ship.size);
    elements.push({
      depth:
        (x * sin + y * cos) * Math.cos(elevation) + detail.height * ship.size * Math.sin(elevation),
      detail,
    });
  }
  elements.sort((a, b) => a.depth - b.depth);
  for (const element of elements) {
    if (element.turret) {
      ctx.save();
      ctx.rotate(ship.heading);
      drawPreviewTerrace(ctx, ship, element.turret, depth);
      ctx.restore();
      ctx.save();
      ctx.translate(0, -previewTerraceHeight(ship, element.turret) * depth);
      renderTurret(ctx, ship, element.turret, isBlue ? "#38bdf8" : "#f87171", depth, time);
      ctx.restore();
    } else if (element.detail) {
      ctx.save();
      ctx.rotate(ship.heading);
      drawPreviewDeckDetail(ctx, ship, element.detail, depth);
      ctx.restore();
    } else {
      ctx.save();
      ctx.rotate(ship.heading);
      // Keep light-hull roofs visible at exactly top-down, where depth is zero.
      drawPreviewSuperstructure(ctx, ship, Math.max(depth, 1e-9));
      ctx.restore();
    }
  }
}

const TACTICAL_ICON_PX = 5.5;
const ARMOR_ARC_PX = 90;
const ARMOR_SECTOR_STEP = Math.PI / 4;
const ARMOR_SECTOR_HALF_SPAN = Math.PI / 8 - 0.04;

export type TacticalIconShape = "dart" | "delta" | "corvette" | "frigate" | "cruiser" | "arrow";

/** Mosquito = narrow dart, torpedo bomber = wide delta with rear bar, corvette = twin-wing chevron, frigate = diamond-arrow, cruiser = heavy chevron/diamond, others = arrow. */
export function tacticalIconShape(hullModel: ShipState["hullModel"]): TacticalIconShape {
  if (hullModel === "mosquito") return "dart";
  if (hullModel === "torpedo_bomber") return "delta";
  if (hullModel === "corvette") return "corvette";
  if (hullModel === "frigate") return "frigate";
  if (hullModel === "cruiser") return "cruiser";
  return "arrow";
}

function renderTacticalIcon(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  primaryColor: string,
  cameraZoom: number,
): void {
  const safeZoom = Math.max(cameraZoom, 1e-4);
  const shape = tacticalIconShape(ship.hullModel);
  const minPx =
    shape === "cruiser"
      ? 15.5
      : shape === "frigate"
        ? 12.5
        : shape === "corvette"
          ? 9
          : shape === "delta"
            ? 7
            : 5;
  const r = Math.max(ship.size, minPx / safeZoom);
  const speed = Math.hypot(ship.velocity[0], ship.velocity[1]);

  ctx.save();
  ctx.translate(ship.pos[0], ship.pos[1]);
  ctx.rotate(ship.heading);

  if (speed > Math.max(5, ship.maxSpeed * 0.1)) {
    const trailLen = r * (0.75 + Math.min(1.6, 0.6 + speed / Math.max(ship.maxSpeed, 1)));
    ctx.strokeStyle = primaryColor;
    ctx.globalAlpha *= 0.55;
    ctx.lineWidth = Math.max(1, 1.2 / safeZoom);
    ctx.beginPath();
    ctx.moveTo(-r * 0.75, 0);
    ctx.lineTo(-trailLen, 0);
    ctx.stroke();
    ctx.globalAlpha /= 0.55;
  }

  ctx.fillStyle = primaryColor;
  ctx.beginPath();
  if (shape === "dart") {
    ctx.moveTo(r * 1.3, 0);
    ctx.lineTo(-r * 0.8, -r * 0.28);
    ctx.lineTo(-r * 0.4, 0);
    ctx.lineTo(-r * 0.8, r * 0.28);
  } else if (shape === "delta") {
    ctx.moveTo(r * 1.1, 0);
    ctx.lineTo(-r * 0.6, -r * 1.0);
    ctx.lineTo(-r * 0.3, 0);
    ctx.lineTo(-r * 0.6, r * 1.0);
  } else if (shape === "corvette") {
    ctx.moveTo(r * 1.15, 0);
    ctx.lineTo(r * 0.25, -r * 0.72);
    ctx.lineTo(-r * 0.65, -r * 0.82);
    ctx.lineTo(-r * 0.9, -r * 0.35);
    ctx.lineTo(-r * 0.55, 0);
    ctx.lineTo(-r * 0.9, r * 0.35);
    ctx.lineTo(-r * 0.65, r * 0.82);
    ctx.lineTo(r * 0.25, r * 0.72);
  } else if (shape === "frigate") {
    ctx.moveTo(r * 1.28, 0);
    ctx.lineTo(r * 0.12, -r * 0.74);
    ctx.lineTo(-r * 0.42, -r * 0.52);
    ctx.lineTo(-r * 0.88, -r * 0.66);
    ctx.lineTo(-r * 0.66, 0);
    ctx.lineTo(-r * 0.88, r * 0.66);
    ctx.lineTo(-r * 0.42, r * 0.52);
    ctx.lineTo(r * 0.12, r * 0.74);
  } else if (shape === "cruiser") {
    ctx.moveTo(r * 1.35, 0);
    ctx.lineTo(r * 0.35, -r * 0.55);
    ctx.lineTo(-r * 0.1, -r * 0.85);
    ctx.lineTo(-r * 0.65, -r * 0.6);
    ctx.lineTo(-r * 0.95, -r * 0.75);
    ctx.lineTo(-r * 0.68, 0);
    ctx.lineTo(-r * 0.95, r * 0.75);
    ctx.lineTo(-r * 0.65, r * 0.6);
    ctx.lineTo(-r * 0.1, r * 0.85);
    ctx.lineTo(r * 0.35, r * 0.55);
  } else {
    ctx.moveTo(r * 1.2, 0);
    ctx.lineTo(-r * 0.75, -r * 0.65);
    ctx.lineTo(-r * 0.75, r * 0.65);
  }
  ctx.closePath();
  ctx.fill();
  if (shape === "delta") ctx.fillRect(-r * 0.95, -r * 0.7, r * 0.2, r * 1.4);
  ctx.restore();
}

function armorSectorColor(ratio: number): string {
  if (ratio <= 0) return "rgba(100, 116, 139, 0.45)";
  if (ratio < 0.35) return "rgba(239, 68, 68, 0.85)";
  if (ratio < 0.7) return "rgba(245, 158, 11, 0.85)";
  return "rgba(16, 185, 129, 0.85)";
}

/** Draw 8 directional armor sectors (Nose, Port Fore/Mid/Aft, Stern, Starboard Aft/Mid/Fore). */
export function renderArmorSectorArc(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  radius: number,
  ratios: ArrayLike<number>,
): void {
  if (ratios.length !== 8) return;
  ctx.save();
  ctx.rotate(ship.heading);
  ctx.lineWidth = 3;
  ctx.lineCap = "butt";
  for (let i = 0; i < 8; i++) {
    const center = -i * ARMOR_SECTOR_STEP;
    ctx.strokeStyle = armorSectorColor(ratios[i]);
    ctx.beginPath();
    ctx.arc(0, 0, radius, center - ARMOR_SECTOR_HALF_SPAN, center + ARMOR_SECTOR_HALF_SPAN);
    ctx.stroke();
  }
  ctx.restore();
}

export type RangeLegendKey = "pd" | "rail" | "beam" | "plasma" | "torp" | "shield";

export function renderShip(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  selected = false,
  decals: Vector2[] = [],
  time = performance.now() / 1000,
  elevation = Math.PI / 2,
  cameraScale?: number,
  cameraZoom?: number,
  ghost = false,
  armorSectorRatios?: ArrayLike<number>,
  hoveredLegendKey: RangeLegendKey | null = null,
): void {
  if (!ship.isAlive) return;
  if (ship.isDebris) {
    ctx.save();
    ctx.translate(...ship.pos);
    ctx.rotate(ship.heading);
    ctx.globalAlpha *= Math.min(1, (ship.debrisLifetime ?? 0) / 3);
    ctx.fillStyle = "#292d35";
    ctx.strokeStyle = "#78716c";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < 7; i++) {
      const angle = (i * Math.PI * 2) / 7;
      const radius = ship.size * (i % 2 === 0 ? 1 : 0.65);
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-ship.size * 0.6, 0);
    ctx.lineTo(ship.size * 0.4, ship.size * 0.3);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const [x, y] = ship.pos;
  const isBlue = ship.team === 0; // Blue = Terran (Battlestar style), Red = Alien/Cylon (sleek curves)
  const primaryColor = isBlue ? "#38bdf8" : "#f87171"; // Sky-400 vs Red-400
  if (!selected && cameraZoom !== undefined && ship.size * cameraZoom < TACTICAL_ICON_PX) {
    renderTacticalIcon(ctx, ship, primaryColor, cameraZoom);
    return;
  }
  const lowDetail = !selected && cameraZoom !== undefined && ship.size * cameraZoom < 12;

  ctx.save();
  ctx.translate(x, y);

  // 1. Selection & Range / Fire Arc Overlay (When selected)
  if (selected) {
    const selRadius = Math.max(ship.size * 1.6, 32);
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, selRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw deduplicated weapon-category range zones (max 1 per category)
    drawGroupedTurretRangeZones(ctx, ship, elevation, hoveredLegendKey);
  }

  // Use the same detailed deck and turret painter at every camera elevation.
  renderShipPreview(ctx, ship, time, elevation, true, cameraScale, lowDetail);
  if (!ghost && !lowDetail) {
    ctx.save();
    ctx.rotate(ship.heading);
    if (hasFighterHazard(ship)) {
      drawCoolantTrail(ctx, ship, time);
      drawHazardBeacon(ctx, ship, time);
    }
    drawHullDamage(ctx, ship, decals);
    ctx.restore();
  }

  // 4. Render the authoritative shield envelope, including capital haven umbrellas.
  if (!ghost && ship.shieldCurrent > 0) {
    if (lowDetail) {
      const radius = shieldEnvelopeRadius(ship);
      const strength = ship.shieldCurrent / ship.shieldMax;
      const verticalScale = Math.sin(elevation);
      ctx.strokeStyle = `rgba(125, 211, 252, ${0.22 + strength * 0.35})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      if (verticalScale >= 0.999) {
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
      } else {
        ctx.ellipse(0, 0, radius, radius / verticalScale, 0, 0, Math.PI * 2);
      }
      ctx.stroke();
    } else {
      drawShieldSphere(
        ctx,
        shieldEnvelopeRadius(ship),
        ship.shieldCurrent / ship.shieldMax,
        elevation,
      );
    }
  }
  if (selected && !ghost && hoveredLegendKey === "shield") {
    const radius = shieldEnvelopeRadius(ship);
    const verticalScale = Math.sin(elevation);
    const projectedRadius = radius / verticalScale;
    ctx.save();
    ctx.beginPath();
    if (verticalScale >= 0.999) {
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
    } else {
      ctx.ellipse(0, 0, radius, projectedRadius, 0, 0, Math.PI * 2);
    }
    ctx.fillStyle = "rgba(103, 232, 249, 0.14)";
    ctx.fill();
    ctx.strokeStyle = "rgba(103, 232, 249, 0.95)";
    ctx.lineWidth = 3;
    if (ship.shieldCurrent <= 0) ctx.setLineDash([8, 6]);
    ctx.stroke();
    ctx.restore();
  }

  // 5. Optional 8-Sector Armor Arc Overlay
  const sectorRatios =
    armorSectorRatios ?? (ship as { armorSectorRatios?: ArrayLike<number> }).armorSectorRatios;
  if (
    !ghost &&
    sectorRatios &&
    sectorRatios.length === 8 &&
    (selected || (cameraZoom !== undefined && ship.size * cameraZoom >= ARMOR_ARC_PX))
  ) {
    renderArmorSectorArc(ctx, ship, Math.max(ship.size * 1.45, 28), sectorRatios);
  }

  // 6. Compact Status HUD Bar
  if (!ghost) {
    renderHealthHUD(ctx, ship, elevation, cameraScale, lowDetail);
  }

  ctx.restore();
}

function drawShieldSphere(
  ctx: CanvasRenderingContext2D,
  radius: number,
  strength: number,
  elevation: number,
): void {
  const verticalScale = Math.sin(elevation);
  const projectedRadius = radius / verticalScale;
  const sprite = shieldGlowSprite(strength);

  ctx.save();
  // Undo the camera's Y compression so the sphere remains circular on screen.
  if (sprite) {
    ctx.drawImage(sprite, -radius, -projectedRadius, radius * 2, projectedRadius * 2);
    ctx.beginPath();
    ctx.ellipse(0, 0, radius, projectedRadius, 0, 0, Math.PI * 2);
  } else {
    ctx.beginPath();
    ctx.ellipse(0, 0, radius, projectedRadius, 0, 0, Math.PI * 2);

    ctx.save();
    ctx.clip();
    ctx.scale(1, 1 / verticalScale);
    const glow = ctx.createRadialGradient(0, -radius * 0.12, 0, 0, 0, radius);
    glow.addColorStop(0, `rgba(125, 211, 252, ${0.025 + strength * 0.025})`);
    glow.addColorStop(0.68, `rgba(56, 189, 248, ${0.025 + strength * 0.035})`);
    glow.addColorStop(0.93, `rgba(103, 232, 249, ${0.09 + strength * 0.11})`);
    glow.addColorStop(1, `rgba(186, 245, 255, ${0.15 + strength * 0.2})`);
    ctx.fillStyle = glow;
    ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
    ctx.restore();
  }

  ctx.strokeStyle = `rgba(125, 211, 252, ${0.14 + strength * 0.3})`;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (verticalScale < 0.999) {
    ctx.strokeStyle = `rgba(103, 232, 249, ${(0.08 + strength * 0.1) * Math.cos(elevation)})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawCoolantTrail(ctx: CanvasRenderingContext2D, ship: ShipState, time: number): void {
  const [x, y] = engineNozzles(ship)[0];
  const s = ship.size;
  const startX = x * s;
  const startY = y * s;
  const length = Math.max(18, s * 2.4);
  const gradient = ctx.createLinearGradient(startX, startY, startX - length, startY);
  gradient.addColorStop(0, "rgba(235, 255, 255, 0.9)");
  gradient.addColorStop(0.35, "rgba(125, 211, 252, 0.7)");
  gradient.addColorStop(1, "rgba(56, 189, 248, 0)");
  ctx.save();
  ctx.strokeStyle = gradient;
  ctx.lineWidth = Math.max(1, s * 0.07);
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.quadraticCurveTo(
    startX - length * 0.5,
    startY + Math.sin(time * 8) * s * 0.12,
    startX - length,
    startY,
  );
  ctx.stroke();
  ctx.restore();
}

function drawHazardBeacon(ctx: CanvasRenderingContext2D, ship: ShipState, time: number): void {
  const flash = time % 0.4 < 0.12;
  const color = Math.floor(time / 0.4) % 2 === 0 ? "#ff3030" : "#fbbf24";
  ctx.save();
  if (flash) {
    drawRadialGlow(ctx, 0, 0, Math.max(4, ship.size * 0.38), color);
  }
  ctx.fillStyle = flash ? color : "#7f1d1d";
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(2, ship.size * 0.12), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHullDamage(ctx: CanvasRenderingContext2D, ship: ShipState, decals: Vector2[]): void {
  const { scarred, burning, critical } = damageState(ship);
  if (!scarred && !burning && !critical && decals.length === 0) return;
  const s = ship.size;
  const time = performance.now();
  ctx.save();
  const baseAlpha = ctx.globalAlpha;

  for (let i = 0; i < decals.length; i++) {
    const [x, y] = decals[i];
    const scale = 0.72 + ((i * 37) % 10) * 0.055;
    const aspect = 0.55 + ((i * 23) % 7) * 0.05;
    const angle = i * 1.15 + 0.4;
    const rx = Math.min(12, Math.max(3, s * 0.032)) * scale;
    const ry = rx * aspect;
    ctx.fillStyle = "rgba(12, 14, 18, 0.14)";
    ctx.beginPath();
    ctx.ellipse(x, y, rx * 1.35, ry * 1.35, angle, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(8, 10, 14, 0.24)";
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(4, 6, 9, 0.34)";
    ctx.beginPath();
    ctx.ellipse(x, y, rx * 0.5, ry * 0.5, angle, 0, Math.PI * 2);
    ctx.fill();
  }

  if (burning) {
    const anchors: Vector2[] =
      decals.length > 0
        ? decals.length <= 2
          ? decals
          : [decals[decals.length - 1], decals[Math.floor(decals.length / 2)]]
        : [
            [s * 0.18, -s * 0.14],
            [s * 0.22, s * 0.12],
          ];
    const glowR = Math.min(14, Math.max(3.5, s * 0.08));
    for (let i = 0; i < anchors.length; i++) {
      const [ax, ay] = anchors[i];
      const phase = time / (90 + i * 25) + ship.pos[0] + i * 2.1;
      const flicker = 0.65 + 0.35 * Math.sin(phase);
      ctx.globalAlpha = baseAlpha * flicker;
      drawRadialGlow(ctx, ax, ay, glowR * (0.85 + 0.2 * flicker), "#f97316");
      ctx.fillStyle = "rgba(251, 146, 60, 0.5)";
      ctx.beginPath();
      ctx.arc(ax, ay, Math.max(0.9, glowR * 0.22 * flicker), 0, Math.PI * 2);
      ctx.fill();
      const speckR = Math.max(0.6, glowR * 0.1);
      ctx.fillStyle = "#fde68a";
      ctx.beginPath();
      ctx.arc(
        ax + Math.cos(phase * 1.3) * glowR * 0.28,
        ay + Math.sin(phase * 1.7) * glowR * 0.28,
        speckR,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.fillStyle = "rgba(251, 191, 36, 0.85)";
      ctx.beginPath();
      ctx.arc(
        ax + Math.cos(phase * 0.9 + 2.4) * glowR * 0.42,
        ay + Math.sin(phase * 1.2 + 1.8) * glowR * 0.36,
        speckR * 0.75,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.globalAlpha = baseAlpha;
  }

  if (critical) {
    const coreX =
      ship.team === 0
        ? {
            strike_craft: 0.53,
            scout: 0.42,
            corvette: 0.5,
            cruiser: -0.53,
            battleship: -0.36,
            dreadnought: -0.15,
            missile_frigate: 0.55,
            ew_frigate: 0.45,
            tender: 0.5,
            carrier: -0.15,
          }[ship.hullClass]
        : {
            strike_craft: 0.57,
            scout: 0.4,
            corvette: 0.3,
            cruiser: 0.25,
            battleship: -0.16,
            dreadnought: -0.15,
            missile_frigate: 0.55,
            ew_frigate: 0.45,
            tender: 0.3,
            carrier: -0.15,
          }[ship.hullClass];
    ctx.globalAlpha = baseAlpha * (0.4 + 0.6 * (0.5 + 0.5 * Math.sin(time / 100)));
    drawRadialGlow(ctx, s * coreX, 0, Math.max(4, s * 0.22), "#ff2020");
    ctx.fillStyle = "#ff3030";
    ctx.beginPath();
    ctx.ellipse(s * coreX, 0, Math.max(2, s * 0.07), Math.max(2, s * 0.1), 0, 0, Math.PI * 2);
    ctx.fill();
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(s * coreX, side * s * 0.18, Math.max(1.5, s * 0.035), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function isWarpBoostActive(ship: ShipState, time: number): boolean {
  if (ship.warpBoostActive !== undefined) return ship.warpBoostActive;
  return ship.warpBoostUntil !== undefined && time < ship.warpBoostUntil;
}

function drawWarpBoostVfx(ctx: CanvasRenderingContext2D, ship: ShipState, time: number): void {
  const s = ship.size;
  const flicker = 0.88 + 0.12 * Math.sin(time * 28 + ship.pos[0] * 0.13);
  const isBlue = ship.team === 0;
  const outerColor = isBlue ? "rgba(56, 189, 248, 0.58)" : "rgba(251, 146, 60, 0.58)";
  const coreColor = isBlue ? "rgba(224, 242, 254, 0.92)" : "rgba(255, 237, 213, 0.92)";
  const streakColor = isBlue ? "rgba(125, 211, 252, 0.45)" : "rgba(253, 186, 116, 0.45)";
  const plumeLen = s * (1.2 + 0.25 * flicker);
  const halfW = s * 0.085;
  const coreLen = plumeLen * 0.62;
  const coreW = halfW * 0.46;

  ctx.save();
  ctx.fillStyle = outerColor;
  ctx.beginPath();
  for (const [x, y] of engineNozzles(ship)) {
    const nx = s * x;
    const ny = s * y;
    ctx.moveTo(nx, ny - halfW);
    ctx.lineTo(nx - plumeLen, ny);
    ctx.lineTo(nx, ny + halfW);
    ctx.closePath();
  }
  ctx.fill();

  ctx.fillStyle = coreColor;
  ctx.beginPath();
  for (const [x, y] of engineNozzles(ship)) {
    const nx = s * x;
    const ny = s * y;
    ctx.moveTo(nx, ny - coreW);
    ctx.lineTo(nx - coreLen, ny);
    ctx.lineTo(nx, ny + coreW);
    ctx.closePath();
  }
  ctx.fill();

  // Twin slipstream streaks + trailing chevron wake for zoomed-out readability.
  ctx.strokeStyle = streakColor;
  ctx.lineWidth = Math.max(1.2, s * 0.04);
  ctx.lineCap = "round";
  const streakBack = -s * (1.75 + 0.35 * flicker);
  const wakeTip = -s * (1.05 + 0.12 * flicker);
  const wakeTail = -s * (1.55 + 0.22 * flicker);
  ctx.beginPath();
  for (const side of [-1, 1]) {
    ctx.moveTo(s * 0.2, side * s * 0.46);
    ctx.lineTo(streakBack, side * s * 0.46);
    ctx.moveTo(wakeTip, side * s * 0.52);
    ctx.lineTo(wakeTail, side * s * 0.18);
  }
  ctx.stroke();
  ctx.restore();
}

function drawEngineGlow(ctx: CanvasRenderingContext2D, ship: ShipState): void {
  const speed = engineSpeed(ship);
  const flicker = 0.85 + 0.15 * Math.sin(performance.now() / 75 + ship.pos[0]);
  const radius = ship.size * (0.18 + speed * 0.2) * flicker;
  if (radius <= 0) return;
  ctx.save();
  ctx.globalAlpha *= (0.3 + speed * 0.7) * flicker;
  for (const [x, y] of engineNozzles(ship)) {
    if (ship.hullClass === "carrier") {
      const plume = ctx.createLinearGradient(
        ship.size * x,
        0,
        ship.size * (x - 0.65 - speed * 0.4),
        0,
      );
      plume.addColorStop(0, "rgba(186, 230, 253, 0.8)");
      plume.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = plume;
      ctx.beginPath();
      ctx.moveTo(ship.size * x, ship.size * (y - 0.07));
      ctx.quadraticCurveTo(
        ship.size * (x - 0.5),
        ship.size * (y - 0.12 * flicker),
        ship.size * (x - 0.65 - speed * 0.4),
        ship.size * y,
      );
      ctx.quadraticCurveTo(
        ship.size * (x - 0.5),
        ship.size * (y + 0.12 * flicker),
        ship.size * x,
        ship.size * (y + 0.07),
      );
      ctx.fill();
    }
    if (ship.hullClass === "missile_frigate") {
      ctx.fillStyle = ship.team === 0 ? "rgba(56, 189, 248, 0.7)" : "rgba(249, 115, 22, 0.7)";
      ctx.beginPath();
      ctx.moveTo(ship.size * x, ship.size * (y - 0.06));
      ctx.lineTo(ship.size * (x - 0.25 - speed * 0.35), ship.size * y);
      ctx.lineTo(ship.size * x, ship.size * (y + 0.06));
      ctx.closePath();
      ctx.fill();
    }
    const gx = ship.size * x - radius * 0.35;
    const gy = ship.size * y;
    drawRadialGlow(
      ctx,
      gx,
      gy,
      radius,
      ship.team === 0 ? "#0284c7" : "#dc2626",
      ship.team === 0 ? "#38bdf8" : "#f97316",
    );
  }
  ctx.restore();
}

/** Team-specific deck geometry; coordinates are local to the hull and face right. */
export function renderCarrierHull(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  primaryColor: string,
  secondaryColor: string,
  time = performance.now() / 1000,
  staticOnly = false,
  rasterScale = 1,
): void {
  const s = ship.size;
  const alien = ship.team !== 0;
  ctx.save();
  traceHeavyHull(ctx, ship);
  const armor = ctx.createLinearGradient(0, -s * 0.7, 0, s * 0.7);
  armor.addColorStop(0, secondaryColor);
  armor.addColorStop(0.4, alien ? "#71313d" : "#24435b");
  armor.addColorStop(0.6, secondaryColor);
  armor.addColorStop(1, "#020617");
  ctx.fillStyle = armor;
  ctx.fill();
  ctx.save();
  ctx.globalAlpha *= 0.25;
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(2, s * (0.04 + 0.02 * rasterScale));
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(1, s * 0.018);
  ctx.stroke();

  // Eight lateral tractor recesses, distinct from the central medium-ship deck.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const x = s * (-0.62 + i * 0.27);
      const y = side * s * 0.51;
      ctx.fillStyle = "#020b16";
      ctx.beginPath();
      ctx.ellipse(x, y, s * 0.1, s * 0.075, 0, 0, Math.PI * 2);
      ctx.fill();
      if (!staticOnly) drawCarrierRecessLight(ctx, ship, time, i, side);
    }
    // Two integrated aft engine pods.
    ctx.lineWidth = s * 0.015;
    ctx.fillStyle = alien ? "#3d1c2b" : "#12283c";
    ctx.strokeStyle = primaryColor;
    ctx.beginPath();
    ctx.ellipse(-s * 0.94, side * s * 0.3, s * 0.13, s * 0.07, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = "#020b16";
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = s * 0.018;
  ctx.beginPath();
  if (alien) {
    ctx.moveTo(s * 0.65, 0);
    ctx.bezierCurveTo(s * 0.3, -s * 0.22, -s * 0.45, -s * 0.22, -s * 0.6, 0);
    ctx.bezierCurveTo(-s * 0.45, s * 0.22, s * 0.3, s * 0.22, s * 0.65, 0);
  } else {
    ctx.rect(-s * 0.58, -s * 0.16, s * 1.08, s * 0.32);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Recessed landing strip and recovery beacons inside the armored hangar rim.
  ctx.fillStyle = alien ? "#32121b" : "#0b2636";
  ctx.fillRect(-s * 0.48, -s * 0.095, s * 0.78, s * 0.19);
  for (const side of [-1, 1]) {
    ctx.fillStyle = alien ? "#fb923c" : "#7dd3fc";
    for (const x of [-0.42, -0.25, -0.08, 0.09, 0.26])
      ctx.fillRect(s * x, side * s * 0.12 - s * 0.012, s * 0.045, s * 0.024);
  }
  ctx.strokeStyle = "rgba(125, 211, 252, 0.8)";
  ctx.lineWidth = s * 0.012;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(-s * 0.46, side * s * 0.1);
    ctx.lineTo(s * 0.28, side * s * 0.1);
    ctx.lineTo(s * 0.42, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-s * 0.75, side * s * 0.25);
    ctx.bezierCurveTo(-s * 0.2, side * s * 0.3, s * 0.55, side * s * 0.22, s * 0.94, 0);
    ctx.stroke();
  }
  ctx.restore();
}

function drawTenderHull(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  edge: string,
  dark: string,
  time = 0,
  staticOnly = false,
): void {
  const s = ship.size;
  const alien = ship.team === 1;
  ctx.save();
  ctx.fillStyle = dark;
  ctx.strokeStyle = edge;
  ctx.lineWidth = Math.max(1, s * 0.035);
  ctx.beginPath();
  if (alien) {
    ctx.moveTo(s * 0.92, 0);
    ctx.bezierCurveTo(s * 0.65, -s * 0.25, s * 0.1, -s * 0.68, -s * 0.58, -s * 0.52);
    ctx.bezierCurveTo(-s * 0.92, -s * 0.36, -s * 0.85, -s * 0.14, -s * 0.8, 0);
    ctx.bezierCurveTo(-s * 0.85, s * 0.14, -s * 0.92, s * 0.36, -s * 0.58, s * 0.52);
    ctx.bezierCurveTo(s * 0.1, s * 0.68, s * 0.65, s * 0.25, s * 0.92, 0);
  } else {
    ctx.moveTo(s * 1.04, 0);
    ctx.lineTo(s * 0.58, -s * 0.4);
    ctx.lineTo(s * 0.25, -s * 0.5);
    ctx.lineTo(s * 0.08, -s * 0.82);
    ctx.lineTo(-s * 0.55, -s * 0.82);
    ctx.lineTo(-s * 0.66, -s * 0.48);
    ctx.lineTo(-s * 0.82, -s * 0.34);
    ctx.lineTo(-s * 0.82, s * 0.34);
    ctx.lineTo(-s * 0.66, s * 0.48);
    ctx.lineTo(-s * 0.55, s * 0.82);
    ctx.lineTo(s * 0.08, s * 0.82);
    ctx.lineTo(s * 0.25, s * 0.5);
    ctx.lineTo(s * 0.58, s * 0.4);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  for (const side of [-1, 1]) {
    ctx.beginPath();
    if (alien) {
      // Curved resonance antennae remain within the 1.4x shield envelope.
      ctx.moveTo(-s * 0.5, side * s * 0.38);
      ctx.bezierCurveTo(
        -s * 0.25,
        side * s * 0.82,
        s * 0.55,
        side * s * 0.95,
        s * 0.85,
        side * s * 0.68,
      );
      ctx.bezierCurveTo(
        s * 0.5,
        side * s * 0.81,
        s * 0.05,
        side * s * 0.65,
        -s * 0.18,
        side * s * 0.38,
      );
    } else {
      ctx.moveTo(-s * 0.55, side * s * 0.75);
      ctx.lineTo(s * 0.03, side * s * 0.75);
      ctx.lineTo(s * 0.03, side * s * 0.57);
      ctx.lineTo(-s * 0.55, side * s * 0.57);
    }
    ctx.closePath();
    ctx.fillStyle = alien ? "#7f1d1d" : "#1e3a52";
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = alien ? "#fb7185" : "#7dd3fc";
    ctx.beginPath();
    ctx.arc(-s * 0.82, side * s * 0.25, s * 0.055, 0, Math.PI * 2);
    ctx.fill();
  }
  // Armored command citadel; the actual flak turret is drawn at its authoritative mount.
  ctx.fillStyle = alien ? "#581c2b" : "#334155";
  ctx.beginPath();
  if (alien) {
    ctx.ellipse(0, 0, s * 0.48, s * 0.3, 0, 0, Math.PI * 2);
  } else {
    ctx.moveTo(s * 0.42, 0);
    ctx.lineTo(s * 0.25, -s * 0.32);
    ctx.lineTo(-s * 0.3, -s * 0.32);
    ctx.lineTo(-s * 0.48, 0);
    ctx.lineTo(-s * 0.3, s * 0.32);
    ctx.lineTo(s * 0.25, s * 0.32);
    ctx.closePath();
  }
  ctx.fill();
  ctx.stroke();
  if (!staticOnly) drawTenderLight(ctx, ship, time);
  ctx.restore();
}

function drawTenderLight(ctx: CanvasRenderingContext2D, ship: ShipState, time: number): void {
  const s = ship.size;
  const alien = ship.team === 1;
  ctx.save();
  const pulse = 0.7 + 0.3 * Math.sin(time * 3);
  ctx.globalAlpha *= 0.65 + pulse * 0.35;
  drawRadialGlow(
    ctx,
    s * 0.57,
    0,
    s * (0.18 + pulse * 0.14),
    alien ? "#f43f5e" : "#22d3ee",
    alien ? "#fb7185" : "#67e8f9",
  );
  ctx.fillStyle = alien ? "#fb7185" : "#67e8f9";
  ctx.beginPath();
  ctx.arc(s * 0.57, 0, s * (0.09 + pulse * 0.02), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Static inset armor and bevels; called inside the light hull's clip. */
function drawLightHullDepth(ctx: CanvasRenderingContext2D, ship: ShipState): void {
  const s = ship.size;
  const alien = ship.team !== 0;
  const strike = ship.hullClass === "strike_craft";
  const corvette = ship.hullClass === "corvette";
  const light = ctx.createLinearGradient(0, -s * 0.6, 0, s * 0.6);
  light.addColorStop(0, alien ? "rgba(251, 113, 133, 0.32)" : "rgba(125, 211, 252, 0.32)");
  light.addColorStop(0.45, alien ? "rgba(127, 29, 29, 0.12)" : "rgba(51, 65, 85, 0.12)");
  light.addColorStop(1, "rgba(2, 6, 23, 0.55)");
  ctx.fillStyle = light;
  ctx.fillRect(-s * 1.3, -s, s * 2.6, s * 2);

  // A dark seam beneath a narrow highlight reads as a raised, chamfered deck.
  for (const side of [-1, 1]) {
    ctx.beginPath();
    if (alien && strike) {
      ctx.moveTo(-s * 0.48, side * s * 0.27);
      ctx.quadraticCurveTo(s * 0.12, side * s * 0.16, s * 0.72, side * s * 0.56);
    } else if (alien) {
      ctx.moveTo(-s * 0.67, side * s * (corvette ? 0.43 : 0.34));
      ctx.quadraticCurveTo(s * 0.15, side * s * (corvette ? 0.55 : 0.38), s * 0.98, 0);
    } else {
      ctx.moveTo(-s * (strike ? 0.57 : 0.75), side * s * (strike ? 0.39 : 0.32));
      ctx.lineTo(-s * 0.4, side * s * (strike ? 0.3 : corvette ? 0.47 : 0.37));
      ctx.lineTo(s * 0.37, side * s * (strike ? 0.12 : corvette ? 0.35 : 0.23));
      ctx.lineTo(s * (strike ? 0.88 : 1.02), 0);
    }
    ctx.strokeStyle = "rgba(2, 6, 23, 0.8)";
    ctx.lineWidth = Math.max(0.7, s * 0.055);
    ctx.stroke();
    ctx.strokeStyle = alien ? "rgba(254, 205, 211, 0.65)" : "rgba(186, 230, 253, 0.7)";
    ctx.lineWidth = Math.max(0.35, s * 0.014);
    ctx.stroke();
  }
}

function drawPreviewDeckLight(ctx: CanvasRenderingContext2D, ship: ShipState, time: number): void {
  const s = ship.size;
  ctx.save();
  const light = ctx.createLinearGradient(-s, -s * 0.6, s, s * 0.6);
  light.addColorStop(0, "rgba(186, 230, 253, 0.25)");
  light.addColorStop(0.45, "rgba(56, 189, 248, 0.06)");
  light.addColorStop(1, "rgba(2, 6, 23, 0.45)");
  ctx.fillStyle = light;
  ctx.fillRect(-s * 1.3, -s, s * 2.6, s * 2);
  ctx.strokeStyle = `rgba(186, 230, 253, ${0.2 + 0.12 * Math.sin(time * 1.5)})`;
  ctx.lineWidth = Math.max(0.6, s * 0.018);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(-s * 0.8, side * s * 0.31);
    ctx.lineTo(-s * 0.4, side * s * 0.26);
    ctx.lineTo(s * 0.35, side * s * 0.22);
    ctx.lineTo(s * 0.85, 0);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFactionHull(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  isBlue: boolean,
  previewTime?: number,
  staticOnly = false,
  rasterScale = 1,
): void {
  const primaryColor = isBlue ? "#38bdf8" : "#f87171";
  const hullDarkColor = isBlue ? "#0f172a" : "#450a0a";
  const accentColor = isBlue ? "#0284c7" : "#dc2626";

  if (ship.hullModel) {
    drawReworkHull(ctx, ship, ship.hullModel, primaryColor, hullDarkColor, accentColor);
    return;
  }

  if (ship.hullClass === "tender") {
    drawTenderHull(ctx, ship, primaryColor, hullDarkColor, previewTime, staticOnly);
    return;
  }
  if (ship.hullClass === "carrier") {
    renderCarrierHull(ctx, ship, primaryColor, hullDarkColor, previewTime, staticOnly, rasterScale);
    return;
  }
  if (
    ship.hullClass === "dreadnought" ||
    ship.hullClass === "missile_frigate" ||
    ship.hullClass === "ew_frigate" ||
    ship.hullClass === "scout"
  ) {
    drawNewHull(ctx, ship, !isBlue, previewTime);
    return;
  }

  const s = ship.size;
  const isLight = ship.hullClass === "strike_craft" || ship.hullClass === "corvette";
  ctx.fillStyle = hullDarkColor;
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  if (isLight) traceLightHull(ctx, ship);
  else traceHeavyHull(ctx, ship);
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.clip();
  if (isLight) {
    drawLightHullDepth(ctx, ship);
  } else if (isBlue && previewTime !== undefined) {
    drawPreviewDeckLight(ctx, ship, previewTime);
  }
  if (isBlue && ship.hullClass === "battleship") {
    ctx.fillStyle = "#0c4a6e";
    ctx.fillRect(-s * 1.18, -s * 0.35, s * 0.32, s * 0.32);
    ctx.fillRect(-s * 1.18, s * 0.03, s * 0.32, s * 0.32);
  }
  const detailStatic = isBlue && ship.hullClass === "strike_craft" ? true : staticOnly;
  drawHullDetailsFromSpec(
    ctx,
    ship,
    ship.hullClass as DetailHullKey,
    accentColor,
    detailStatic,
    drawTerranDetailPlume,
    drawAlienCommandEye,
  );
  ctx.restore();
  if (isBlue && ship.hullClass === "strike_craft" && !staticOnly) {
    drawAnimatedHullDetails(ctx, ship);
  }
}

function drawNewHull(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  alien: boolean,
  previewTime?: number,
): void {
  const s = ship.size;
  const dread = ship.hullClass === "dreadnought";
  const edge = alien ? "#f87171" : "#38bdf8";
  const accent = alien ? "#fb923c" : "#bae6fd";
  const dark = alien ? "#260606" : "#020617";
  const plate = alien ? "#7f1d1d" : "#334155";

  ctx.beginPath();
  if (dread) traceHeavyHull(ctx, ship);
  else {
    traceLightHull(ctx, ship);
  }
  ctx.closePath();
  const light = ctx.createLinearGradient(0, -s * 0.7, 0, s * 0.7);
  light.addColorStop(0, plate);
  light.addColorStop(0.45, alien ? "#450a0a" : "#1e293b");
  light.addColorStop(1, dark);
  ctx.fillStyle = light;
  ctx.strokeStyle = edge;
  ctx.lineWidth = Math.max(1, s * 0.025);
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.clip();
  const baseAlpha = ctx.globalAlpha;
  if (!dread) drawLightHullDepth(ctx, ship);
  // Layered armor ribs frame the weapon decks and catch rotating preview light.
  ctx.strokeStyle = previewTime === undefined ? edge : accent;
  ctx.globalAlpha =
    baseAlpha * (previewTime === undefined ? 0.55 : 0.55 + 0.2 * Math.sin(previewTime * 1.5));
  ctx.lineWidth = Math.max(0.7, s * 0.015);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * 0.95, 0);
    ctx.lineTo(s * 0.46, side * s * (dread ? 0.33 : 0.19));
    ctx.lineTo(-s * 0.65, side * s * (dread ? 0.49 : 0.34));
    ctx.stroke();
    for (const x of dread ? [-0.65, -0.4, -0.15, 0.1, 0.35, 0.6] : [-0.6, -0.3, 0]) {
      ctx.beginPath();
      ctx.moveTo(s * x, side * s * (dread ? 0.3 : 0.2));
      ctx.lineTo(s * (x - 0.1), side * s * (dread ? 0.53 : 0.37));
      ctx.stroke();
    }
  }
  ctx.globalAlpha = baseAlpha;
  if (dread) {
    // The recessed spinal rail is protected by sloped forward sponsons.
    ctx.fillStyle = dark;
    ctx.strokeStyle = edge;
    ctx.lineWidth = Math.max(0.7, s * 0.018);
    ctx.beginPath();
    ctx.moveTo(-s * 0.18, -s * 0.09);
    ctx.lineTo(s * 0.72, -s * 0.09);
    ctx.lineTo(s * 1.05, 0);
    ctx.lineTo(s * 0.72, s * 0.09);
    ctx.lineTo(-s * 0.18, s * 0.09);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    for (const side of [-1, 1]) {
      ctx.fillStyle = plate;
      ctx.beginPath();
      ctx.moveTo(s * 0.08, side * s * 0.14);
      ctx.lineTo(s * 0.7, side * s * 0.13);
      ctx.lineTo(s * 0.86, side * s * 0.25);
      ctx.lineTo(s * 0.2, side * s * 0.31);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    // Reinforced barbettes use the actual bow, broadside and aft mount positions.
    for (const turret of ship.turrets) {
      const [x, y] = turret.offset;
      ctx.fillStyle = dark;
      ctx.strokeStyle = edge;
      ctx.beginPath();
      ctx.ellipse(x, y, s * 0.18, s * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(x, y, s * 0.145, s * 0.125, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = dark;
    ctx.strokeStyle = edge;
    ctx.fillRect(-s * 0.19, -s * 0.17, s * 0.27, s * 0.34);
    ctx.strokeRect(-s * 0.19, -s * 0.17, s * 0.27, s * 0.34);
    ctx.fillStyle = plate;
    ctx.fillRect(-s * 0.14, -s * 0.11, s * 0.17, s * 0.22);
    ctx.fillStyle = accent;
    if (ship.hullClass === "ew_frigate") {
      // Dorsal EW parabolic dish + cross-dipole antenna array
      const ewGlow = alien ? "#c084fc" : "#818cf8";
      ctx.save();
      ctx.strokeStyle = ewGlow;
      ctx.fillStyle = dark;
      ctx.lineWidth = Math.max(0.8, s * 0.02);
      ctx.beginPath();
      ctx.arc(s * 0.1, 0, s * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(s * 0.1, 0, s * 0.11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s * 0.1 - s * 0.24, -s * 0.24);
      ctx.lineTo(s * 0.1 + s * 0.24, s * 0.24);
      ctx.moveTo(s * 0.1 - s * 0.24, s * 0.24);
      ctx.lineTo(s * 0.1 + s * 0.24, -s * 0.24);
      ctx.stroke();
      ctx.fillStyle = ewGlow;
      ctx.beginPath();
      ctx.arc(s * 0.1, 0, Math.max(1.5, s * 0.045), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillRect(s * 0.005, -s * 0.075, s * 0.025, s * 0.15);
  } else {
    ctx.strokeStyle = accent;
    ctx.beginPath();
    ctx.moveTo(s * 0.48, 0);
    ctx.lineTo(s * 0.25, 0);
    ctx.lineTo(s * 0.16, -s * 0.13);
    ctx.moveTo(s * 0.25, -s * 0.08);
    ctx.lineTo(s * 0.25, s * 0.08);
    ctx.stroke();
    ctx.fillStyle = accent;
    if (ship.hullClass === "ew_frigate") {
      // Dorsal EW parabolic dish + cross-dipole antenna array
      const ewGlow = alien ? "#c084fc" : "#818cf8";
      ctx.save();
      ctx.strokeStyle = ewGlow;
      ctx.fillStyle = dark;
      ctx.lineWidth = Math.max(0.8, s * 0.02);
      ctx.beginPath();
      ctx.arc(s * 0.1, 0, s * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(s * 0.1, 0, s * 0.11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s * 0.1 - s * 0.24, -s * 0.24);
      ctx.lineTo(s * 0.1 + s * 0.24, s * 0.24);
      ctx.moveTo(s * 0.1 - s * 0.24, s * 0.24);
      ctx.lineTo(s * 0.1 + s * 0.24, -s * 0.24);
      ctx.stroke();
      ctx.fillStyle = ewGlow;
      ctx.beginPath();
      ctx.arc(s * 0.1, 0, Math.max(1.5, s * 0.045), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(s * 0.16, -s * 0.13, Math.max(1, s * 0.035), 0, Math.PI * 2);
    ctx.fill();
  }
  for (const [x, y] of engineNozzles(ship)) {
    ctx.fillStyle = dark;
    ctx.strokeStyle = edge;
    ctx.beginPath();
    ctx.ellipse(s * x, s * y, s * 0.1, s * (dread ? 0.06 : 0.08), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = accent;
    if (ship.hullClass === "ew_frigate") {
      // Dorsal EW parabolic dish + cross-dipole antenna array
      const ewGlow = alien ? "#c084fc" : "#818cf8";
      ctx.save();
      ctx.strokeStyle = ewGlow;
      ctx.fillStyle = dark;
      ctx.lineWidth = Math.max(0.8, s * 0.02);
      ctx.beginPath();
      ctx.arc(s * 0.1, 0, s * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(s * 0.1, 0, s * 0.11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s * 0.1 - s * 0.24, -s * 0.24);
      ctx.lineTo(s * 0.1 + s * 0.24, s * 0.24);
      ctx.moveTo(s * 0.1 - s * 0.24, s * 0.24);
      ctx.lineTo(s * 0.1 + s * 0.24, -s * 0.24);
      ctx.stroke();
      ctx.fillStyle = ewGlow;
      ctx.beginPath();
      ctx.arc(s * 0.1, 0, Math.max(1.5, s * 0.045), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.ellipse(s * x, s * y, s * 0.045, s * 0.025, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

const WEAPON_CATEGORY_META: Record<
  TurretMountState["weapon"]["weaponType"],
  {
    legendKey: Exclude<RangeLegendKey, "shield">;
    fill: string;
    stroke: string;
    highlightFill: string;
    highlightStroke: string;
    labelColor: string;
    shortLabel: string;
    labelAngle: number;
  }
> = {
  point_defense: {
    legendKey: "pd",
    fill: "rgba(245, 158, 11, 0.022)",
    stroke: "rgba(245, 158, 11, 0.36)",
    highlightFill: "rgba(245, 158, 11, 0.14)",
    highlightStroke: "rgba(245, 158, 11, 0.95)",
    labelColor: "#f59e0b",
    shortLabel: "PD",
    labelAngle: -Math.PI * 0.25,
  },
  railgun: {
    legendKey: "rail",
    fill: "rgba(56, 189, 248, 0.024)",
    stroke: "rgba(56, 189, 248, 0.36)",
    highlightFill: "rgba(56, 189, 248, 0.14)",
    highlightStroke: "rgba(56, 189, 248, 0.95)",
    labelColor: "#38bdf8",
    shortLabel: "RAIL",
    labelAngle: -Math.PI * 0.4,
  },
  beam_laser: {
    legendKey: "beam",
    fill: "rgba(232, 121, 249, 0.026)",
    stroke: "rgba(232, 121, 249, 0.38)",
    highlightFill: "rgba(232, 121, 249, 0.15)",
    highlightStroke: "rgba(232, 121, 249, 0.95)",
    labelColor: "#e879f9",
    shortLabel: "BEAM",
    labelAngle: 0,
  },
  plasma: {
    legendKey: "plasma",
    fill: "rgba(52, 211, 153, 0.024)",
    stroke: "rgba(52, 211, 153, 0.36)",
    highlightFill: "rgba(52, 211, 153, 0.14)",
    highlightStroke: "rgba(52, 211, 153, 0.95)",
    labelColor: "#34d399",
    shortLabel: "PLASMA",
    labelAngle: Math.PI * 0.35,
  },
  missile: {
    legendKey: "torp",
    fill: "rgba(251, 113, 133, 0.028)",
    stroke: "rgba(251, 113, 133, 0.4)",
    highlightFill: "rgba(251, 113, 133, 0.15)",
    highlightStroke: "rgba(251, 113, 133, 0.95)",
    labelColor: "#fb7185",
    shortLabel: "TORP",
    labelAngle: -Math.PI * 0.65,
  },
};

function drawGroupedTurretRangeZones(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  elevation: number,
  hoveredLegendKey: RangeLegendKey | null = null,
): void {
  const groups = new Map<
    TurretMountState["weapon"]["weaponType"],
    {
      range: number;
      minArc: number;
      maxArc: number;
      sameArc: boolean;
      isFullCircle: boolean;
      isHeavy: boolean;
      anchorOffset: Vector2;
      count: number;
    }
  >();

  for (const turret of ship.turrets) {
    const type = turret.weapon.weaponType;
    const [minArc, maxArc] = turret.baseArc;
    const full = maxArc - minArc >= Math.PI * 1.98;
    const existing = groups.get(type);
    if (!existing) {
      groups.set(type, {
        range: turret.weapon.range,
        minArc,
        maxArc,
        sameArc: true,
        isFullCircle: full,
        isHeavy: Boolean(turret.isSpinalGimbal) || type === "missile",
        anchorOffset: turret.offset,
        count: 1,
      });
    } else {
      existing.range = Math.max(existing.range, turret.weapon.range);
      existing.isFullCircle = existing.isFullCircle || full;
      existing.isHeavy = existing.isHeavy || Boolean(turret.isSpinalGimbal);
      if (Math.abs(minArc - existing.minArc) > 0.05 || Math.abs(maxArc - existing.maxArc) > 0.05) {
        existing.sameArc = false;
      }
      existing.count += 1;
    }
  }

  const verticalScale = Math.sin(elevation);
  for (const [type, group] of groups) {
    const meta = WEAPON_CATEGORY_META[type];
    const useSector = !group.isFullCircle && group.sameArc;
    const [tx, ty] =
      useSector && group.count === 1 ? rotatePoint(group.anchorOffset, ship.heading) : [0, 0];
    const startAngle = ship.heading + group.minArc;
    const endAngle = ship.heading + group.maxArc;

    const isHighlighted = hoveredLegendKey !== null && meta.legendKey === hoveredLegendKey;
    const isDimmed = hoveredLegendKey !== null && !isHighlighted;

    ctx.save();
    ctx.translate(tx, ty);
    if (isDimmed) ctx.globalAlpha *= 0.25;
    ctx.fillStyle = isHighlighted ? meta.highlightFill : meta.fill;
    ctx.strokeStyle = isHighlighted ? meta.highlightStroke : meta.stroke;
    ctx.lineWidth = (group.isHeavy ? 1.3 : 1.05) * (isHighlighted ? 2.2 : 1);

    ctx.beginPath();
    if (useSector) {
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, group.range, startAngle, endAngle);
      ctx.closePath();
    } else {
      ctx.arc(0, 0, group.range, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.setLineDash([8, 6]);
    ctx.stroke();
    ctx.setLineDash([]);

    const midAngle = useSector ? (startAngle + endAngle) * 0.5 : ship.heading + meta.labelAngle;
    const labelDist = Math.max(40, group.range - 22);
    ctx.translate(Math.cos(midAngle) * labelDist, Math.sin(midAngle) * labelDist);
    ctx.scale(1, 1 / verticalScale);
    ctx.fillStyle = meta.labelColor;
    ctx.font = isHighlighted ? "bold 11px monospace" : "10px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${meta.shortLabel} ${group.range}u`, 0, 0);
    ctx.restore();
  }
}

function renderHealthHUD(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  elevation: number,
  cameraScale?: number,
  lowDetail = false,
): void {
  const zoom = cameraScale ?? getContextZoom(ctx);
  if (lowDetail) {
    if (ship.hullCurrent >= ship.hullMax) return;
    const barWidth = Math.max(ship.size * 1.8, 16);
    const barHeight = Math.max(2, 1.5 / zoom);
    const startX = -barWidth / 2;
    const startY = ship.size * 1.55 + 4;
    ctx.fillStyle = "rgba(15, 23, 42, 0.7)";
    ctx.fillRect(startX, startY, barWidth, barHeight);
    const hullPct = Math.max(0, ship.hullCurrent / ship.hullMax);
    ctx.fillStyle = "#10b981";
    ctx.fillRect(startX, startY, barWidth * hullPct, barHeight);
    return;
  }
  const barWidth = Math.max(ship.size * 1.8, 28);
  const barHeight = Math.max(2.5, 1.5 / zoom);
  const gap = Math.max(1, 1 / zoom);
  const startX = -barWidth / 2;
  ctx.save();
  ctx.translate(0, ship.size * 1.55 + 5);
  ctx.scale(1, 1 / Math.sin(elevation));
  const startY = 0;

  ctx.fillStyle = "rgba(15, 23, 42, 0.7)";
  ctx.fillRect(startX, startY, barWidth, barHeight * 3 + gap * 2);

  // 1. Shield Bar
  const shieldPct = Math.max(0, ship.shieldCurrent / ship.shieldMax);
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(startX, startY, barWidth * shieldPct, barHeight);

  // 2. Armor Bar
  const armorPct = Math.max(0, ship.armorCurrent / ship.armorMax);
  ctx.fillStyle = "#f59e0b";
  ctx.fillRect(startX, startY + barHeight + gap, barWidth * armorPct, barHeight);

  // 3. Hull Bar
  const hullPct = Math.max(0, ship.hullCurrent / ship.hullMax);
  ctx.fillStyle = "#10b981";
  ctx.fillRect(startX, startY + (barHeight + gap) * 2, barWidth * hullPct, barHeight);
  ctx.restore();
}
