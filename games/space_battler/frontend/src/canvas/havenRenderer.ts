import { isCapitalShip } from "../engine/shieldGeometry";
import {
  SHIELD_HAVEN_SLOTS,
  type ShieldHavenSlotId,
  type ShieldHavenSystem,
  shieldHavenSlotPosition,
} from "../engine/shieldHaven";
import type { ShipState } from "../types/combat";
import { drawGlowLine, drawRadialGlow } from "./glowSprites";

function isIncoming(guest: ShipState): boolean {
  return guest.isAlive && (guest.havenState === "seeking" || guest.havenState === "approaching");
}

function renderGuidance(
  ctx: CanvasRenderingContext2D,
  guest: ShipState,
  parent: ShipState,
  slot: ShieldHavenSlotId,
  time: number,
  color: string,
): void {
  const [x, y] = shieldHavenSlotPosition(parent, slot);
  const alpha = 0.65 + 0.15 * Math.sin(time * 4);
  ctx.save();
  ctx.setLineDash([7, 5]);
  ctx.lineDashOffset = -time * 12;
  ctx.strokeStyle = color;
  // Wide low-alpha holographic halo pass (zero shadowBlur)
  ctx.globalAlpha = alpha * 0.24;
  ctx.lineWidth = 4.6;
  ctx.beginPath();
  ctx.moveTo(guest.pos[0], guest.pos[1]);
  ctx.lineTo(x, y);
  ctx.stroke();
  // Crisp inner guidance core
  ctx.globalAlpha = alpha;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = alpha * 0.85;
  drawRadialGlow(ctx, x, y, 7, color, "#ffffff");
  ctx.restore();
}

export function renderHavenTethers(
  ctx: CanvasRenderingContext2D,
  ships: readonly ShipState[],
  time: number,
  selectedShipId?: string | null,
): void {
  const byId = new Map(ships.map((ship) => [ship.id, ship]));
  for (const guest of ships) {
    if (isIncoming(guest) && guest.havenParentId && guest.havenSlotId) {
      const parent = byId.get(guest.havenParentId);
      if (
        parent?.isAlive &&
        isCapitalShip(parent) &&
        (selectedShipId === guest.id || selectedShipId === parent.id) &&
        Object.hasOwn(SHIELD_HAVEN_SLOTS, guest.havenSlotId)
      ) {
        renderGuidance(ctx, guest, parent, guest.havenSlotId as ShieldHavenSlotId, time, "#67e8f9");
      }
    }
    if (!guest.isAlive || guest.havenState !== "tethered" || !guest.havenParentId) continue;
    const parent = byId.get(guest.havenParentId);
    if (!parent?.isAlive) continue;

    const color = guest.team === 0 ? "#67e8f9" : "#fb7185";
    const pulseCore = guest.team === 0 ? "#e0f2fe" : "#fef08a";
    const dx = guest.pos[0] - parent.pos[0];
    const dy = guest.pos[1] - parent.pos[1];
    const alpha = 0.5 + 0.12 * Math.sin(time * 4);
    ctx.save();
    // Soft wide sprite glow along the tether axis
    ctx.globalAlpha = alpha * 0.35;
    drawGlowLine(ctx, parent.pos, guest.pos, color, 4.5);
    // Layered dashed energy conduit (outer soft + crisp inner)
    ctx.strokeStyle = color;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -time * 4;
    ctx.globalAlpha = alpha * 0.3;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(parent.pos[0], parent.pos[1]);
    ctx.lineTo(guest.pos[0], guest.pos[1]);
    ctx.stroke();
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.setLineDash([]);
    // Animated energy packets with zero-blur sprite halos
    ctx.globalAlpha = Math.min(1, alpha + 0.3);
    for (let i = 0; i < 3; i++) {
      const progress = (time * 0.5 + i / 3) % 1;
      const px = parent.pos[0] + dx * progress;
      const py = parent.pos[1] + dy * progress;
      drawRadialGlow(ctx, px, py, 5, color, pulseCore);
    }
    ctx.restore();
  }
}

export function renderHavenSlots(
  ctx: CanvasRenderingContext2D,
  parent: ShipState,
  ships: readonly ShipState[],
  haven: Pick<ShieldHavenSystem, "getLease">,
  time: number,
): void {
  if (!parent.isAlive || !isCapitalShip(parent)) return;
  const occupied = new Set<ShieldHavenSlotId>();
  const incoming = new Map<ShieldHavenSlotId, ShipState>();
  for (const guest of ships) {
    const lease = haven.getLease(guest.id);
    if (lease?.parentId !== parent.id) continue;
    occupied.add(lease.slotId);
    if (isIncoming(guest)) incoming.set(lease.slotId, guest);
  }
  for (const [slot, guest] of incoming) {
    renderGuidance(ctx, guest, parent, slot, time, "#fbbf24");
  }
  const baseColor = parent.team === 0 ? "#67e8f9" : "#fb7185";
  ctx.save();
  ctx.strokeStyle = baseColor;
  for (const slot of Object.keys(SHIELD_HAVEN_SLOTS) as ShieldHavenSlotId[]) {
    const [x, y] = shieldHavenSlotPosition(parent, slot);
    const active = occupied.has(slot);
    if (active) {
      // Soft radial sprite halo replaces shadowBlur = 8
      ctx.globalAlpha = 0.55;
      drawRadialGlow(ctx, x, y, 12, baseColor, "#e0f2fe");
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.92;
      ctx.lineWidth = 1.3;
      ctx.stroke();
    } else {
      ctx.globalAlpha = 0.3;
      ctx.lineWidth = 1.1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (incoming.has(slot)) {
      const pulse = 0.7 + 0.2 * Math.sin(time * 4);
      const r = 10 + Math.sin(time * 4);
      ctx.save();
      ctx.strokeStyle = "#fbbf24";
      ctx.setLineDash([3, 3]);
      ctx.lineDashOffset = -time * 6;
      ctx.globalAlpha = pulse * 0.28;
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = pulse;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
}
