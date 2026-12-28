import type { ProjectileState } from "../types/combat";
import { ARENA_RADIUS } from "./arenaBoundary";
import { SPATIAL_CELL_SIZE } from "./spatialGridConstants";

/** Reusable flat-TypedArray spatial index for active railgun/missile projectiles. */
export class ProjectileSpatialGrid {
  projectiles: ProjectileState[] | undefined;
  private built = false;
  private width = 0;
  private origin = 0;
  private railgunHeads = new Int32Array(0);
  private missileHeads = new Int32Array(0);
  private next = new Int32Array(256);
  private candidates = new Uint32Array(8);
  private wordCount = 0;
  activeCount = 0;
  railgunCount = 0;
  missileCount = 0;
  maxVelX = 0;
  maxVelY = 0;
  railgunMaxVelX = 0;
  railgunMaxVelY = 0;
  missileMaxVelX = 0;
  missileMaxVelY = 0;

  clear(): void {
    this.projectiles = undefined;
    this.built = false;
    this.activeCount = 0;
    this.railgunCount = 0;
    this.missileCount = 0;
    this.maxVelX = 0;
    this.maxVelY = 0;
    this.railgunMaxVelX = 0;
    this.railgunMaxVelY = 0;
    this.missileMaxVelX = 0;
    this.missileMaxVelY = 0;
  }

  ensureBuilt(projectiles: ProjectileState[]): void {
    if (this.built && this.projectiles === projectiles) return;
    this.built = true;
    this.projectiles = projectiles;
    const width = Math.max(1, Math.ceil((2 * ARENA_RADIUS) / SPATIAL_CELL_SIZE));
    if (width !== this.width) {
      this.width = width;
      this.railgunHeads = new Int32Array(width * width);
      this.missileHeads = new Int32Array(width * width);
    }
    this.origin = ARENA_RADIUS;
    if (projectiles.length > this.next.length) {
      const capacity = Math.max(projectiles.length, this.next.length * 2);
      this.next = new Int32Array(capacity);
      this.candidates = new Uint32Array(Math.ceil(capacity / 32));
    }
    this.wordCount = Math.ceil(projectiles.length / 32);
    this.railgunHeads.fill(-1);
    this.missileHeads.fill(-1);
    this.activeCount = 0;
    this.railgunCount = 0;
    this.missileCount = 0;
    this.maxVelX = 0;
    this.maxVelY = 0;
    this.railgunMaxVelX = 0;
    this.railgunMaxVelY = 0;
    this.missileMaxVelX = 0;
    this.missileMaxVelY = 0;

    for (let index = 0; index < projectiles.length; index++) {
      const p = projectiles[index];
      if (p.hp <= 0 || p.lifetime <= 0) continue;
      const isRailgun = p.weaponType === "railgun";
      if (!isRailgun && p.weaponType !== "missile") continue;
      const cell = this.cell(p.pos[1]) * width + this.cell(p.pos[0]);
      const avx = Math.abs(p.velocity[0]);
      const avy = Math.abs(p.velocity[1]);
      if (isRailgun) {
        this.next[index] = this.railgunHeads[cell];
        this.railgunHeads[cell] = index;
        this.railgunCount++;
        if (avx > this.railgunMaxVelX) this.railgunMaxVelX = avx;
        if (avy > this.railgunMaxVelY) this.railgunMaxVelY = avy;
      } else {
        this.next[index] = this.missileHeads[cell];
        this.missileHeads[cell] = index;
        this.missileCount++;
        if (avx > this.missileMaxVelX) this.missileMaxVelX = avx;
        if (avy > this.missileMaxVelY) this.missileMaxVelY = avy;
      }
      this.activeCount++;
      if (avx > this.maxVelX) this.maxVelX = avx;
      if (avy > this.maxVelY) this.maxVelY = avy;
    }
  }

  private markHeadsInBounds(
    heads: Int32Array,
    posX: number,
    posY: number,
    radiusX: number,
    radiusY: number,
  ): boolean {
    const padX = Math.max(1, radiusX) * Number.EPSILON * 8;
    const padY = Math.max(1, radiusY) * Number.EPSILON * 8;
    const minX = this.cell(posX - radiusX - padX);
    const maxX = this.cell(posX + radiusX + padX);
    const minY = this.cell(posY - radiusY - padY);
    const maxY = this.cell(posY + radiusY + padY);
    let any = false;
    for (let y = minY; y <= maxY; y++) {
      const rowOffset = y * this.width;
      for (let x = minX; x <= maxX; x++) {
        let index = heads[rowOffset + x];
        while (index !== -1) {
          this.candidates[index >>> 5] |= 1 << (index & 31);
          any = true;
          index = this.next[index];
        }
      }
    }
    return any;
  }

  queryBounds(posX: number, posY: number, radiusX: number, radiusY: number): boolean {
    if (this.activeCount === 0) return false;
    this.candidates.fill(0, 0, this.wordCount);
    let any = false;
    if (this.railgunCount > 0) {
      any = this.markHeadsInBounds(this.railgunHeads, posX, posY, radiusX, radiusY);
    }
    if (this.missileCount > 0) {
      any = this.markHeadsInBounds(this.missileHeads, posX, posY, radiusX, radiusY) || any;
    }
    return any;
  }

  queryMissiles(posX: number, posY: number, radiusX: number, radiusY: number): boolean {
    if (this.missileCount === 0) return false;
    this.candidates.fill(0, 0, this.wordCount);
    return this.markHeadsInBounds(this.missileHeads, posX, posY, radiusX, radiusY);
  }

  queryRailguns(posX: number, posY: number, radiusX: number, radiusY: number): boolean {
    if (this.railgunCount === 0) return false;
    this.candidates.fill(0, 0, this.wordCount);
    return this.markHeadsInBounds(this.railgunHeads, posX, posY, radiusX, radiusY);
  }

  queryRailgunsAndMissiles(
    posX: number,
    posY: number,
    railgunRadiusX: number,
    railgunRadiusY: number,
    missileRadiusX: number,
    missileRadiusY: number,
  ): boolean {
    if (this.activeCount === 0) return false;
    this.candidates.fill(0, 0, this.wordCount);
    let any = false;
    if (this.railgunCount > 0) {
      any = this.markHeadsInBounds(this.railgunHeads, posX, posY, railgunRadiusX, railgunRadiusY);
    }
    if (this.missileCount > 0) {
      any =
        this.markHeadsInBounds(this.missileHeads, posX, posY, missileRadiusX, missileRadiusY) ||
        any;
    }
    return any;
  }

  /** Ascending source indices preserve exact floating-point addition order. */
  nextIndex(start: number): number {
    let word = start >>> 5;
    if (word >= this.wordCount) return this.projectiles?.length ?? 0;
    let bits = this.candidates[word] & (-1 << (start & 31));
    while (word < this.wordCount) {
      if (bits !== 0) return word * 32 + 31 - Math.clz32(bits & -bits);
      bits = this.candidates[++word];
    }
    return this.projectiles?.length ?? 0;
  }

  private cell(position: number): number {
    return Math.max(
      0,
      Math.min(this.width - 1, Math.floor((position + this.origin) / SPATIAL_CELL_SIZE)),
    );
  }
}
