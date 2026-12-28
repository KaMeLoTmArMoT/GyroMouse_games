import { rotatePoint } from "../engine/math2d";
import type { ShipState, TurretMountState } from "../types/combat";
import { drawRadialGlow } from "./glowSprites";
import { isLightHull } from "./lightHullDepth";
import { isPreviewLightHull } from "./previewDepth";

interface TurretFireFx {
  /** Normalized barrel kick-back in [0, 1]. */
  recoil: number;
  /** Normalized muzzle flash intensity in [0, 1]. */
  flash: number;
}

const NO_FIRE_FX: TurretFireFx = { recoil: 0, flash: 0 };

function getTurretFireFx(turret: TurretMountState, renderTime?: number): TurretFireFx {
  if (renderTime === undefined || turret.lastFiredTime === undefined) return NO_FIRE_FX;
  const elapsed = renderTime - turret.lastFiredTime;
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > 0.45) return NO_FIRE_FX;

  let recoilDuration = 0.2;
  let flashDuration = 0.12;
  switch (turret.weapon.weaponType) {
    case "railgun":
      recoilDuration = 0.38;
      flashDuration = 0.17;
      break;
    case "plasma":
      recoilDuration = 0.26;
      flashDuration = 0.14;
      break;
    case "point_defense":
      recoilDuration = turret.weapon.flak ? 0.24 : 0.14;
      flashDuration = turret.weapon.flak ? 0.12 : 0.085;
      break;
    case "missile":
      recoilDuration = 0.16;
      flashDuration = 0.18;
      break;
    case "beam_laser":
      recoilDuration = 0;
      flashDuration = 0.16;
      break;
  }

  const recoilT = recoilDuration > 0 ? elapsed / recoilDuration : 1;
  const recoil = recoilT < 1 ? (1 - recoilT) * (1 - recoilT) : 0;
  const flashT = flashDuration > 0 ? elapsed / flashDuration : 1;
  const flash = flashT < 1 ? (1 - flashT) ** 1.55 : 0;
  return { recoil, flash };
}

function getRecoilOffset(
  turret: TurretMountState,
  r: number,
  length: number,
  recoil: number,
): number {
  if (recoil <= 0) return 0;
  const maxTravel = Math.max(0.4, length - r * 0.85);
  let kickFraction = 0.22;
  switch (turret.weapon.weaponType) {
    case "railgun":
      kickFraction = 0.36;
      break;
    case "plasma":
      kickFraction = 0.26;
      break;
    case "point_defense":
      kickFraction = turret.weapon.flak ? 0.28 : 0.22;
      break;
    case "missile":
      kickFraction = 0.09;
      break;
    case "beam_laser":
      return 0;
  }
  return Math.min(maxTravel * 0.65, length * kickFraction) * recoil;
}

function drawMuzzleFlashJet(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  flash: number,
  jetLen: number,
  jetHalfW: number,
  glowRadius: number,
  glowColor: string,
  coreColor: string,
  sideVents: boolean,
): void {
  const prevAlpha = ctx.globalAlpha;
  const scale = 0.38 + 0.62 * flash;

  // Soft pre-baked radial halo (zero shadowBlur).
  ctx.globalAlpha = prevAlpha * Math.min(1, flash * 0.85);
  drawRadialGlow(ctx, x + r * 0.25, y, glowRadius * (0.55 + 0.45 * flash), glowColor, coreColor);

  // Primary forward muzzle jet.
  ctx.globalAlpha = prevAlpha * flash;
  ctx.fillStyle = glowColor;
  ctx.beginPath();
  ctx.moveTo(x - r * 0.08, y - jetHalfW * 0.55);
  ctx.lineTo(x + jetLen * scale, y);
  ctx.lineTo(x - r * 0.08, y + jetHalfW * 0.55);
  ctx.closePath();
  ctx.fill();

  // Muzzle-brake side vent flares for heavy kinetic / flak turrets.
  if (sideVents) {
    const ventLen = jetLen * 0.52 * scale;
    const ventW = jetHalfW * 0.42;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x - r * 0.24, y + side * ventW * 0.35);
      ctx.lineTo(x - r * 0.58, y + side * ventLen);
      ctx.lineTo(x + r * 0.04, y + side * ventW * 0.45);
      ctx.closePath();
      ctx.fill();
    }
  }

  // White-hot inner core spike.
  ctx.fillStyle = coreColor;
  ctx.beginPath();
  ctx.moveTo(x - r * 0.04, y - jetHalfW * 0.28);
  ctx.lineTo(x + jetLen * 0.62 * scale, y);
  ctx.lineTo(x - r * 0.04, y + jetHalfW * 0.28);
  ctx.closePath();
  ctx.fill();

  ctx.globalAlpha = prevAlpha;
}

function drawTurretMuzzleFlash(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  turret: TurretMountState,
  length: number,
  r: number,
  flash: number,
  recoilOffset: number,
): void {
  if (flash <= 0.01) return;
  const alien = ship.team !== 0;
  const effectiveR = turret.isSpinalGimbal ? r * 0.78 : r;
  const muzzleX = length - recoilOffset;

  switch (turret.weapon.weaponType) {
    case "railgun": {
      drawMuzzleFlashJet(
        ctx,
        muzzleX + effectiveR * 0.14,
        0,
        effectiveR,
        flash,
        effectiveR * 3.1 + length * 0.45,
        effectiveR * 0.85,
        effectiveR * 2.1,
        alien ? "#f43f5e" : "#38bdf8",
        alien ? "#ffe4e6" : "#f0f9ff",
        true,
      );
      break;
    }
    case "point_defense": {
      const flak = !!turret.weapon.flak;
      for (const side of [-1, 1]) {
        const y = side * effectiveR * (flak ? 0.44 : 0.34);
        drawMuzzleFlashJet(
          ctx,
          muzzleX + effectiveR * 0.08,
          y,
          effectiveR,
          flash,
          effectiveR * (flak ? 2.25 : 1.55) + length * 0.22,
          effectiveR * (flak ? 0.62 : 0.38),
          effectiveR * (flak ? 1.45 : 0.95),
          alien ? (flak ? "#f43f5e" : "#fb7185") : flak ? "#fb923c" : "#facc15",
          alien ? "#ffe4e6" : "#fef9c3",
          flak,
        );
      }
      break;
    }
    case "plasma": {
      drawMuzzleFlashJet(
        ctx,
        muzzleX + effectiveR * 0.1,
        0,
        effectiveR,
        flash,
        effectiveR * 2.0 + length * 0.28,
        effectiveR * 0.78,
        effectiveR * 1.65,
        alien ? "#f43f5e" : "#0ea5e9",
        alien ? "#fecdd3" : "#e0f2fe",
        false,
      );
      break;
    }
    case "beam_laser": {
      const prevAlpha = ctx.globalAlpha;
      ctx.globalAlpha = prevAlpha * Math.min(1, flash * 0.9);
      drawRadialGlow(
        ctx,
        length,
        0,
        effectiveR * (1.2 + 0.75 * flash),
        alien ? "#f43f5e" : "#38bdf8",
        "#ffffff",
      );
      ctx.globalAlpha = prevAlpha;
      break;
    }
    case "missile": {
      const heavy = effectiveR > 3.8;
      const ys = heavy ? [-effectiveR * 0.32, effectiveR * 0.32] : [0];
      const prevAlpha = ctx.globalAlpha;
      ctx.globalAlpha = prevAlpha * Math.min(1, flash * 0.65);
      for (const y of ys) {
        drawRadialGlow(
          ctx,
          length * 0.96,
          y,
          effectiveR * (heavy ? 1.15 : 1.0),
          alien ? "#fb923c" : "#94a3b8",
          alien ? "#fef08a" : "#f1f5f9",
        );
      }
      ctx.globalAlpha = prevAlpha;
      break;
    }
  }
}

const lightTurretSprites = new Map<string, OffscreenCanvas>();
const barbetteSprites = new Map<string, OffscreenCanvas>();

function drawBarbette(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  r: number,
  height: number,
): void {
  const radius = r * 1.05;
  ctx.fillStyle = "rgba(2, 6, 23, 0.3)";
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.12, 0, Math.PI * 2);
  ctx.fill();

  const flank = ctx.createLinearGradient(-radius, 0, radius, 0);
  flank.addColorStop(0, ship.team === 0 ? "#7099af" : "#bc7079");
  flank.addColorStop(0.5, ship.team === 0 ? "#36566b" : "#793642");
  flank.addColorStop(1, ship.team === 0 ? "#172c3c" : "#40121c");
  ctx.fillStyle = flank;
  ctx.strokeStyle = ship.team === 0 ? "#0b1b2b" : "#300810";
  ctx.lineWidth = Math.max(0.4, r * 0.12);
  ctx.beginPath();
  ctx.moveTo(-radius, -height);
  ctx.lineTo(-radius, 0);
  ctx.ellipse(0, 0, radius, radius, 0, Math.PI, 0, true);
  ctx.lineTo(radius, -height);
  ctx.ellipse(0, -height, radius, radius, 0, 0, Math.PI);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  const top = ctx.createLinearGradient(0, -height - radius, 0, -height + radius);
  top.addColorStop(0, ship.team === 0 ? "#7699aa" : "#b66c76");
  top.addColorStop(1, ship.team === 0 ? "#29465a" : "#632733");
  ctx.fillStyle = top;
  ctx.strokeStyle = ship.team === 0 ? "#63879c" : "#a35c69";
  ctx.beginPath();
  ctx.arc(0, -height, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = ship.team === 0 ? "#e0f2fe" : "#ffe4e6";
  ctx.lineWidth = Math.max(0.4, r * 0.13);
  ctx.beginPath();
  ctx.arc(0, -height, radius * 0.9, Math.PI * 1.08, Math.PI * 1.86);
  ctx.stroke();
}

function renderBarbette(ctx: CanvasRenderingContext2D, ship: ShipState, r: number): void {
  if (typeof OffscreenCanvas !== "undefined") {
    const transform = ctx.getTransform();
    const scale = Math.max(
      Math.hypot(transform.a, transform.b),
      Math.hypot(transform.c, transform.d),
    );
    const resolution = Math.max(3, 2 ** Math.ceil(Math.log2(scale)));
    const key = JSON.stringify([ship.team, r, resolution]);
    let sprite = barbetteSprites.get(key);
    if (!sprite) {
      const pixels = Math.ceil((r * 3 + 2) * 2 * resolution);
      const canvas = new OffscreenCanvas(pixels, pixels);
      const offscreen = canvas.getContext("2d");
      if (offscreen) {
        offscreen.translate(pixels / 2, pixels / 2);
        offscreen.scale(resolution, resolution);
        drawBarbette(offscreen as unknown as CanvasRenderingContext2D, ship, r, r * 0.7);
        sprite = canvas;
        const oldest = barbetteSprites.keys().next().value;
        if (barbetteSprites.size >= 64 && oldest !== undefined) barbetteSprites.delete(oldest);
        barbetteSprites.set(key, sprite);
      }
    }
    if (sprite) {
      const width = sprite.width / resolution;
      ctx.drawImage(sprite, -width / 2, -width / 2, width, width);
      return;
    }
  }
  drawBarbette(ctx, ship, r, r * 0.7);
}

export function renderTurret(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  turret: TurretMountState,
  primaryColor: string,
  previewDepth?: number,
  renderTime?: number,
): void {
  // Small craft rework hulls already integrate their weapons cleanly into the procedural chassis.
  if (ship.hullModel === "mosquito" || ship.hullModel === "torpedo_bomber") return;

  const [x, y] = rotatePoint(turret.offset, ship.heading);
  const r = turret.baseRadius ?? 4;
  const length = turret.barrelLength ?? 10;
  const lightShip = isLightHull(ship);
  const fireFx = getTurretFireFx(turret, renderTime);
  const recoilOffset = getRecoilOffset(turret, r, length, fireFx.recoil);

  ctx.save();
  ctx.translate(x, y);
  if (previewDepth !== undefined) {
    const collarHeight = r * (isPreviewLightHull(ship) ? 0.25 : 0.35) * previewDepth;
    drawBarbette(ctx, ship, r, collarHeight);
    ctx.translate(0, -collarHeight);
  } else if (lightShip) {
    renderBarbette(ctx, ship, r);
    ctx.translate(0, -r * 0.7);
  }
  ctx.rotate(ship.heading + turret.currentLocalAngle);

  if (previewDepth !== undefined && isPreviewLightHull(ship)) {
    drawPreviewCupola(ctx, ship, turret, primaryColor, previewDepth, recoilOffset);
    drawTurretMuzzleFlash(ctx, ship, turret, length, r, fireFx.flash, recoilOffset);
    ctx.restore();
    return;
  }

  if (lightShip && fireFx.recoil <= 0.005 && typeof OffscreenCanvas !== "undefined") {
    const transform = ctx.getTransform();
    const scale = Math.max(
      Math.hypot(transform.a, transform.b),
      Math.hypot(transform.c, transform.d),
    );
    const resolution = Math.max(3, 2 ** Math.ceil(Math.log2(scale)));
    const key = JSON.stringify([
      ship.team,
      primaryColor,
      r,
      length,
      turret.weapon.weaponType,
      !!turret.weapon.flak,
      turret.weapon.damage > 10,
      resolution,
    ]);
    let sprite = lightTurretSprites.get(key);
    if (!sprite) {
      const extent = Math.max(length + r * 2, r * 3) + 2;
      const pixels = Math.ceil(extent * 2 * resolution);
      const canvas = new OffscreenCanvas(pixels, pixels);
      const offscreen = canvas.getContext("2d");
      if (offscreen) {
        offscreen.translate(pixels / 2, pixels / 2);
        offscreen.scale(resolution, resolution);
        drawTurretBody(
          offscreen as unknown as CanvasRenderingContext2D,
          ship,
          turret,
          primaryColor,
        );
        sprite = canvas;
        const oldest = lightTurretSprites.keys().next().value;
        if (lightTurretSprites.size >= 64 && oldest !== undefined)
          lightTurretSprites.delete(oldest);
        lightTurretSprites.set(key, sprite);
      }
    }
    if (sprite) {
      const width = sprite.width / resolution;
      ctx.drawImage(sprite, -width / 2, -width / 2, width, width);
      drawTurretMuzzleFlash(ctx, ship, turret, length, r, fireFx.flash, recoilOffset);
      ctx.restore();
      return;
    }
  }

  drawTurretBody(ctx, ship, turret, primaryColor, recoilOffset);
  drawTurretMuzzleFlash(ctx, ship, turret, length, r, fireFx.flash, recoilOffset);
  ctx.restore();
}

/** Sweep a low, tapered armor housing upwards independently of turret bearing. */
function drawPreviewCupola(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  turret: TurretMountState,
  primaryColor: string,
  depth: number,
  recoilOffset = 0,
): void {
  const r = turret.baseRadius ?? 4;
  const length = turret.barrelLength ?? 10;
  const missile = turret.weapon.weaponType === "missile";
  const [ux, uy] = rotatePoint([0, -r * 0.1 * depth], -(ship.heading + turret.currentLocalAngle));
  for (let i = 0; i <= 10; i++) {
    const fraction = i / 10;
    ctx.save();
    ctx.translate(ux * fraction, uy * fraction);
    ctx.scale(1 - fraction * 0.1, 1 - fraction * 0.1);
    const armor = ctx.createLinearGradient(0, -r, 0, r);
    armor.addColorStop(0, ship.team === 0 ? "#7597a7" : "#ba7780");
    armor.addColorStop(0.5, ship.team === 0 ? "#36576a" : "#793541");
    armor.addColorStop(1, ship.team === 0 ? "#152c3b" : "#42131d");
    ctx.fillStyle = armor;
    ctx.beginPath();
    ctx.moveTo(-r, -r * 0.6);
    ctx.lineTo(-r * 0.65, -r);
    ctx.lineTo(missile ? length * 0.75 : r * 0.7, -r);
    ctx.lineTo(missile ? length : r * 1.05, -r * 0.55);
    ctx.lineTo(missile ? length : r * 1.05, r * 0.55);
    ctx.lineTo(missile ? length * 0.75 : r * 0.7, r);
    ctx.lineTo(-r * 0.65, r);
    ctx.lineTo(-r, r * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.translate(ux, uy);
  ctx.scale(0.9, 0.9);
  drawTurretBody(ctx, ship, turret, primaryColor, recoilOffset);
}

function traceChamferedHousing(
  ctx: CanvasRenderingContext2D,
  rearX: number,
  frontX: number,
  halfY: number,
  chamfer: number,
  alien: boolean,
): void {
  ctx.beginPath();
  if (alien) {
    // Sleek angular obsidian-crimson carapace (swept rear, sharp prow shoulders).
    ctx.moveTo(rearX * 1.08, -halfY * 0.42);
    ctx.lineTo(rearX * 0.42, -halfY);
    ctx.lineTo(frontX * 0.55, -halfY * 0.88);
    ctx.lineTo(frontX, -halfY * 0.34);
    ctx.lineTo(frontX * 1.06, 0);
    ctx.lineTo(frontX, halfY * 0.34);
    ctx.lineTo(frontX * 0.55, halfY * 0.88);
    ctx.lineTo(rearX * 0.42, halfY);
    ctx.lineTo(rearX * 1.08, halfY * 0.42);
    ctx.lineTo(rearX * 0.78, 0);
  } else {
    // Brutalist chamfered octagonal gunmetal turret house.
    ctx.moveTo(rearX, -halfY + chamfer);
    ctx.lineTo(rearX + chamfer, -halfY);
    ctx.lineTo(frontX - chamfer, -halfY);
    ctx.lineTo(frontX, -halfY + chamfer);
    ctx.lineTo(frontX, halfY - chamfer);
    ctx.lineTo(frontX - chamfer, halfY);
    ctx.lineTo(rearX + chamfer, halfY);
    ctx.lineTo(rearX, halfY - chamfer);
  }
  ctx.closePath();
}

function drawArmorPlateAndEdge(
  ctx: CanvasRenderingContext2D,
  alien: boolean,
  r: number,
  length: number,
  primaryColor: string,
): void {
  drawCupolaBevel(ctx, alien, r, length);
  // Crisp outer rim stroke for high-zoom readability without shadowBlur.
  ctx.strokeStyle = alien ? "#b91c3a" : "#64748b";
  ctx.lineWidth = Math.max(0.55, r * 0.11);
  ctx.stroke();

  // Inner deck armor plate / carapace facet.
  ctx.fillStyle = alien ? "rgba(48, 12, 22, 0.9)" : "rgba(42, 56, 74, 0.88)";
  ctx.strokeStyle = alien ? "rgba(251, 113, 133, 0.55)" : "rgba(148, 163, 184, 0.45)";
  ctx.lineWidth = Math.max(0.35, r * 0.065);
  traceChamferedHousing(ctx, -r * 0.68, r * 0.56, r * 0.56, r * 0.18, alien);
  ctx.fill();
  ctx.stroke();

  // Subtle top specular highlight strip along upper shoulder.
  ctx.strokeStyle = alien ? "rgba(254, 205, 211, 0.5)" : "rgba(224, 242, 254, 0.48)";
  ctx.lineWidth = Math.max(0.35, r * 0.06);
  ctx.beginPath();
  if (alien) {
    ctx.moveTo(-r * 0.35, -r * 0.52);
    ctx.lineTo(r * 0.42, -r * 0.44);
  } else {
    ctx.moveTo(-r * 0.45, -r * 0.5);
    ctx.lineTo(r * 0.38, -r * 0.5);
  }
  ctx.stroke();

  // Rear vent / power seam indicator.
  ctx.fillStyle = alien ? "#ef4444" : primaryColor;
  ctx.globalAlpha = alien ? 0.72 : 0.45;
  ctx.fillRect(-r * 0.8, -r * 0.18, r * 0.18, r * 0.36);
  ctx.globalAlpha = 1;
}

function drawEngineeredBarrel(
  ctx: CanvasRenderingContext2D,
  r: number,
  x0: number,
  length: number,
  y: number,
  thickness: number,
  alien: boolean,
  recess: string,
  metal: string,
  accent: string,
  recoilOffset = 0,
): void {
  const half = thickness * 0.5;
  const barrelLen = Math.max(r * 0.3, length - x0);
  const sleeveLen = barrelLen * 0.38;
  const muzzleTip = length - recoilOffset;
  const shaftStart = Math.max(x0 - r * 0.08, x0 + r * 0.12 - recoilOffset * 0.65);
  const shaftLen = Math.max(r * 0.2, muzzleTip - shaftStart);

  // Armored trunnion / recoil collar anchored at housing exit.
  ctx.fillStyle = alien ? "#270d14" : "#1e293b";
  ctx.strokeStyle = metal;
  ctx.lineWidth = Math.max(0.35, r * 0.06);
  ctx.fillRect(x0 - r * 0.16, y - half * 1.48, r * 0.32, thickness * 1.48 * 2);
  ctx.strokeRect(x0 - r * 0.16, y - half * 1.48, r * 0.32, thickness * 1.48 * 2);

  // Recoil sleeve compresses slightly during kick-back.
  ctx.fillStyle = alien ? "#38121c" : "#334155";
  ctx.fillRect(
    x0 + r * 0.12,
    y - half * 1.18,
    Math.max(r * 0.16, sleeveLen - recoilOffset * 0.35),
    thickness * 1.18 * 2,
  );

  // Main barrel shaft.
  ctx.fillStyle = alien ? "#1c090f" : "#475569";
  ctx.strokeStyle = recess;
  ctx.lineWidth = Math.max(0.35, r * 0.055);
  ctx.fillRect(shaftStart, y - half, shaftLen, thickness);
  ctx.strokeRect(shaftStart, y - half, shaftLen, thickness);

  // Upper machined highlight along barrel.
  ctx.strokeStyle = alien ? "rgba(253, 164, 175, 0.55)" : "rgba(226, 232, 240, 0.58)";
  ctx.lineWidth = Math.max(0.3, thickness * 0.22);
  ctx.beginPath();
  ctx.moveTo(shaftStart + r * 0.04, y - half * 0.55);
  ctx.lineTo(muzzleTip - r * 0.24, y - half * 0.55);
  ctx.stroke();

  // Muzzle brake / alien emitter crown.
  const brakeW = Math.max(r * 0.32, thickness * 1.1);
  const brakeH = thickness * 1.55;
  ctx.fillStyle = recess;
  ctx.strokeStyle = alien ? "#fb7185" : metal;
  ctx.lineWidth = Math.max(0.35, r * 0.06);
  ctx.fillRect(muzzleTip - brakeW * 0.8, y - brakeH * 0.5, brakeW, brakeH);
  ctx.strokeRect(muzzleTip - brakeW * 0.8, y - brakeH * 0.5, brakeW, brakeH);

  // Brake vent slot / energy slit.
  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(0.35, r * 0.075);
  ctx.beginPath();
  ctx.moveTo(muzzleTip - brakeW * 0.3, y - brakeH * 0.36);
  ctx.lineTo(muzzleTip - brakeW * 0.3, y + brakeH * 0.36);
  ctx.stroke();

  drawMuzzle(ctx, muzzleTip + brakeW * 0.2, y, r, half * 0.72, recess, alien ? "#fb7185" : metal);
}

function drawTurretBody(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  turret: TurretMountState,
  primaryColor: string,
  recoilOffset = 0,
): void {
  const base = turret.baseRadius ?? 4;
  const r = turret.isSpinalGimbal ? base * 0.78 : base;
  const length = turret.barrelLength ?? 10;
  const alien = ship.team !== 0;
  const armor = alien ? "#17090e" : "#1c2736";
  const recess = alien ? "#0b0306" : "#0b1220";
  const metal = alien ? "#fda4af" : "#94a3b8";
  const lens = alien ? "#f43f5e" : "#38bdf8";

  ctx.fillStyle = armor;
  ctx.strokeStyle = primaryColor;
  ctx.lineWidth = Math.max(0.55, r * 0.11);

  switch (turret.weapon.weaponType) {
    case "point_defense": {
      const flak = !!turret.weapon.flak;
      const halfY = r * (flak ? 0.96 : 0.86);
      traceChamferedHousing(ctx, -r * 0.95, r * 0.95, halfY, r * 0.34, alien);
      ctx.fill();
      drawArmorPlateAndEdge(ctx, alien, r, length, primaryColor);
      for (const side of [-1, 1]) {
        const y = side * r * (flak ? 0.44 : 0.34);
        const thick = Math.max(0.65, r * (flak ? 0.38 : 0.26));
        drawEngineeredBarrel(
          ctx,
          r,
          r * 0.62,
          length,
          y,
          thick,
          alien,
          recess,
          metal,
          flak ? "#f59e0b" : lens,
          recoilOffset,
        );
      }
      // Compact optic / tracking sensor blister.
      ctx.fillStyle = lens;
      ctx.beginPath();
      ctx.arc(-r * 0.28, -r * 0.62, Math.max(0.45, r * 0.16), 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "beam_laser": {
      const heavy = r > 3.8 && turret.weapon.damage > 10;
      traceChamferedHousing(ctx, -r * 1.02, r * 0.96, r * 0.94, r * 0.34, alien);
      ctx.fill();
      drawArmorPlateAndEdge(ctx, alien, r, length, primaryColor);
      // Cooling fins along sides of heavy emitter housings.
      if (heavy) {
        ctx.strokeStyle = alien ? "#fb7185" : metal;
        ctx.lineWidth = Math.max(0.45, r * 0.085);
        for (const side of [-1, 1]) {
          for (const rib of [-0.52, -0.22, 0.08]) {
            ctx.beginPath();
            ctx.moveTo(r * rib, side * r * 0.64);
            ctx.lineTo(r * rib, side * r * 1.02);
            ctx.stroke();
          }
        }
      }
      const width = r * (heavy ? 0.56 : 0.34);
      drawEngineeredBarrel(ctx, r, r * 0.58, length, 0, width, alien, recess, metal, lens);
      // Recessed focusing channel + glowing aperture lens.
      ctx.fillStyle = lens;
      ctx.fillRect(r * 0.72, -width * 0.16, Math.max(0.5, length - r * 0.92), width * 0.32);
      ctx.beginPath();
      ctx.arc(length, 0, r * (heavy ? 0.24 : 0.28), 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "railgun": {
      traceChamferedHousing(ctx, -r * 1.18, r * 1.08, r * 0.98, r * 0.38, alien);
      ctx.fill();
      drawArmorPlateAndEdge(ctx, alien, r, length, primaryColor);
      // Recessed side capacitor banks with high-contrast coils.
      for (const side of [-1, 1]) {
        ctx.fillStyle = recess;
        ctx.fillRect(-r * 0.84, side * r * 0.66 - r * 0.12, r * 1.24, r * 0.24);
        ctx.strokeStyle = alien ? "#fb7185" : "#facc15";
        ctx.lineWidth = Math.max(0.35, r * 0.075);
        for (const rib of [-0.56, -0.22, 0.12]) {
          ctx.beginPath();
          ctx.moveTo(r * rib, side * r * 0.54);
          ctx.lineTo(r * rib, side * r * 0.78);
          ctx.stroke();
        }
        const y = side * r * 0.34;
        drawEngineeredBarrel(
          ctx,
          r,
          r * 0.64,
          length,
          y,
          Math.max(0.85, r * 0.24),
          alien,
          recess,
          metal,
          alien ? "#f43f5e" : "#facc15",
          recoilOffset,
        );
      }
      // Accelerator gap glowing guide strip between the twin rails.
      ctx.fillStyle = alien ? "rgba(244, 63, 94, 0.55)" : "rgba(56, 189, 248, 0.45)";
      ctx.fillRect(r * 0.72, -r * 0.09, Math.max(0.8, length - recoilOffset - r * 0.82), r * 0.18);
      break;
    }
    case "missile": {
      const heavy = r > 3.8;
      traceChamferedHousing(ctx, -r * 1.0, length * 0.94, r * 0.82, r * 0.26, alien);
      ctx.fill();
      drawArmorPlateAndEdge(ctx, alien, r, length, primaryColor);
      ctx.strokeStyle = metal;
      ctx.lineWidth = Math.max(0.55, r * (heavy ? 0.16 : 0.12));
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(-r * 0.72, side * r * 0.5);
        ctx.lineTo(length * 0.82, side * r * 0.5);
        ctx.stroke();
        if (heavy) {
          ctx.fillStyle = recess;
          ctx.fillRect(length * 0.7, side * r * 0.32 - r * 0.18, length * 0.24, r * 0.36);
        }
      }
      if (!heavy) {
        ctx.fillStyle = recess;
        ctx.fillRect(length * 0.7, -r * 0.28, length * 0.24, r * 0.56);
      }
      for (const y of heavy ? [-r * 0.32, r * 0.32] : [0]) {
        drawMuzzle(ctx, length * 0.94, y, r, r * (heavy ? 0.18 : 0.26), recess, metal);
      }
      break;
    }
    case "plasma": {
      traceChamferedHousing(ctx, -r * 1.02, r * 0.96, r * 0.94, r * 0.34, alien);
      ctx.fill();
      drawArmorPlateAndEdge(ctx, alien, r, length, primaryColor);
      const thick = Math.max(0.9, r * 0.54);
      drawEngineeredBarrel(
        ctx,
        r,
        r * 0.58,
        length,
        0,
        thick,
        alien,
        recess,
        metal,
        lens,
        recoilOffset,
      );
      // Shrouded plasma chamber glow.
      ctx.fillStyle = lens;
      ctx.fillRect(
        r * 0.74,
        -thick * 0.18,
        Math.max(0.5, length - recoilOffset - r * 1.1),
        thick * 0.36,
      );
      ctx.beginPath();
      ctx.arc(length - recoilOffset, 0, r * 0.24, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }
}

/** Shade the existing housing path before adding barrels and fittings. */
function drawCupolaBevel(
  ctx: CanvasRenderingContext2D,
  alien: boolean,
  r: number,
  length: number,
): void {
  ctx.save();
  ctx.clip();
  const bevel = ctx.createLinearGradient(0, -r, 0, r);
  if (alien) {
    bevel.addColorStop(0, "rgba(251, 113, 133, 0.52)");
    bevel.addColorStop(0.24, "rgba(136, 19, 55, 0.42)");
    bevel.addColorStop(0.55, "rgba(10, 4, 8, 0.15)");
    bevel.addColorStop(1, "rgba(0, 0, 0, 0.72)");
  } else {
    bevel.addColorStop(0, "rgba(203, 213, 225, 0.56)");
    bevel.addColorStop(0.24, "rgba(71, 85, 105, 0.38)");
    bevel.addColorStop(0.55, "rgba(15, 23, 42, 0.1)");
    bevel.addColorStop(1, "rgba(2, 6, 23, 0.68)");
  }
  ctx.fillStyle = bevel;
  ctx.fillRect(-r * 1.35, -r * 1.2, length + r * 2.7, r * 2.4);
  ctx.restore();
}

function drawMuzzle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  radius: number,
  recess: string,
  metal: string,
): void {
  ctx.fillStyle = recess;
  ctx.strokeStyle = metal;
  ctx.lineWidth = Math.max(0.3, r * 0.1);
  ctx.beginPath();
  ctx.ellipse(x, y, r * 0.17, radius, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}
