import type { ShipState } from "../types/combat";

interface SpriteMipEntry {
  base: OffscreenCanvas;
  mipHalf?: OffscreenCanvas;
  mipQuarter?: OffscreenCanvas;
}

/** A cache instance owns one resolution and one static hull drawing implementation. */
export class ShipSpriteCache {
  private sprites = new Map<ShipState["hullClass"], Map<ShipState["team"], SpriteMipEntry>>();
  private readonly size: number;
  private readonly drawHull: (
    ctx: OffscreenCanvasRenderingContext2D,
    hullClass: ShipState["hullClass"],
    team: ShipState["team"],
    size: number,
  ) => void;

  constructor(
    size: number,
    drawHull: (
      ctx: OffscreenCanvasRenderingContext2D,
      hullClass: ShipState["hullClass"],
      team: ShipState["team"],
      size: number,
    ) => void,
  ) {
    this.size = size;
    this.drawHull = drawHull;
  }

  private getOrCreateEntry(
    hullClass: ShipState["hullClass"],
    team: ShipState["team"],
  ): SpriteMipEntry | null {
    const cached = this.sprites.get(hullClass)?.get(team);
    if (cached) return cached;
    if (typeof OffscreenCanvas === "undefined") return null;

    const canvas = new OffscreenCanvas(this.size, this.size);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    this.drawHull(ctx, hullClass, team, this.size);
    let teams = this.sprites.get(hullClass);
    if (!teams) {
      teams = new Map();
      this.sprites.set(hullClass, teams);
    }
    const entry: SpriteMipEntry = { base: canvas };
    teams.set(team, entry);
    return entry;
  }

  private createDownsampledMip(source: OffscreenCanvas): OffscreenCanvas | null {
    if (typeof OffscreenCanvas === "undefined") return null;
    const width = Math.max(1, Math.round(source.width * 0.5));
    const height = Math.max(1, Math.round(source.height * 0.5));
    const mip = new OffscreenCanvas(width, height);
    const ctx = mip.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, width, height);
    return mip;
  }

  /** Returns null when offscreen rendering is unavailable; callers can use vector rendering. */
  get(hullClass: ShipState["hullClass"], team: ShipState["team"]): OffscreenCanvas | null {
    return this.getOrCreateEntry(hullClass, team)?.base ?? null;
  }

  /** Returns a lazily generated 0.5x or 0.25x step-down mipmap for zoomed-out rendering. */
  getMip(
    hullClass: ShipState["hullClass"],
    team: ShipState["team"],
    level: "half" | "quarter",
  ): OffscreenCanvas | null {
    const entry = this.getOrCreateEntry(hullClass, team);
    if (!entry) return null;
    if (!entry.mipHalf) {
      entry.mipHalf = this.createDownsampledMip(entry.base) ?? undefined;
    }
    if (level === "half") {
      return entry.mipHalf ?? entry.base;
    }
    if (!entry.mipQuarter && entry.mipHalf) {
      entry.mipQuarter = this.createDownsampledMip(entry.mipHalf) ?? undefined;
    }
    return entry.mipQuarter ?? entry.mipHalf ?? entry.base;
  }

  clear(): void {
    this.sprites.clear();
  }
}
