import type { ShipState } from "../types/combat";
import { ARENA_RADIUS } from "./arenaBoundary";
import { isCapitalShip, shieldEnvelopeRadius } from "./shieldGeometry";
import { flakThreatRadius } from "./shipProfiles";
import { SPATIAL_CELL_SIZE } from "./spatialGridConstants";

export const GRID_FLAG_ALIVE = 1 << 0;
export const GRID_FLAG_CAPITAL = 1 << 1;
export const GRID_FLAG_STRIKE_CRAFT = 1 << 2;
export const GRID_FLAG_CORVETTE = 1 << 3;
export const GRID_FLAG_TENDER = 1 << 4;
export const GRID_FLAG_HEAVY_CAPITAL = 1 << 5;
export const GRID_FLAG_ESCORT = 1 << 6;
export const GRID_FLAG_HAVEN_ACTIVE = 1 << 7;

/** Battle-local scratch storage. Rebuild once per movement snapshot, query without allocating. */
export class SeparationSpatialGrid {
  ships: ShipState[] | undefined;
  posX = new Float64Array(256);
  posY = new Float64Array(256);
  velX = new Float64Array(256);
  velY = new Float64Array(256);
  radius = new Float64Array(256);
  activeRadius = new Float64Array(256);
  shipSize = new Float64Array(256);
  flakRadius = new Float64Array(256);
  teamCode = new Uint8Array(256);
  hullFlags = new Uint8Array(256);
  readonly shipIndexByShip = new Map<ShipState, number>();
  aliveNonStrikeCraftCount = 0;
  hasExtraTeams = false;
  private width = 0;
  private origin = 0;
  private heads = new Int32Array(0);
  private cellTeam0Count = new Uint16Array(0);
  private cellTeam1Count = new Uint16Array(0);
  private cellEnvelope = new Float64Array(0);
  private cellVelocityX = new Float64Array(0);
  private cellVelocityY = new Float64Array(0);
  private cellMinVelocityX = new Float64Array(0);
  private cellMinVelocityY = new Float64Array(0);
  private next = new Int32Array(256);
  private candidates = new Uint32Array(8);
  private wordCount = 0;
  private maxSize = 0;
  private maxEnvelope = 0;
  private maxVelocityX = 0;
  private maxVelocityY = 0;
  private maxObstacleVelocityX = 0;
  private maxObstacleVelocityY = 0;

  rebuild(ships: ShipState[]): void {
    this.ships = ships;
    const width = Math.max(1, Math.ceil((2 * ARENA_RADIUS) / SPATIAL_CELL_SIZE));
    if (width !== this.width) {
      this.width = width;
      this.heads = new Int32Array(width * width);
      this.cellTeam0Count = new Uint16Array(width * width);
      this.cellTeam1Count = new Uint16Array(width * width);
      this.cellEnvelope = new Float64Array(width * width);
      this.cellVelocityX = new Float64Array(width * width);
      this.cellVelocityY = new Float64Array(width * width);
      this.cellMinVelocityX = new Float64Array(width * width);
      this.cellMinVelocityY = new Float64Array(width * width);
    }
    this.origin = ARENA_RADIUS;
    if (ships.length > this.next.length) {
      const capacity = Math.max(ships.length, this.next.length * 2);
      this.next = new Int32Array(capacity);
      this.candidates = new Uint32Array(Math.ceil(capacity / 32));
      this.posX = new Float64Array(capacity);
      this.posY = new Float64Array(capacity);
      this.velX = new Float64Array(capacity);
      this.velY = new Float64Array(capacity);
      this.radius = new Float64Array(capacity);
      this.activeRadius = new Float64Array(capacity);
      this.shipSize = new Float64Array(capacity);
      this.flakRadius = new Float64Array(capacity);
      this.teamCode = new Uint8Array(capacity);
      this.hullFlags = new Uint8Array(capacity);
    }
    this.shipIndexByShip.clear();
    this.aliveNonStrikeCraftCount = 0;
    this.hasExtraTeams = false;
    this.wordCount = Math.ceil(ships.length / 32);
    this.heads.fill(-1);
    this.cellTeam0Count.fill(0);
    this.cellTeam1Count.fill(0);
    this.cellEnvelope.fill(0);
    this.cellVelocityX.fill(-Infinity);
    this.cellVelocityY.fill(-Infinity);
    this.cellMinVelocityX.fill(Infinity);
    this.cellMinVelocityY.fill(Infinity);
    this.maxSize = 0;
    this.maxEnvelope = 0;
    this.maxVelocityX = 0;
    this.maxVelocityY = 0;
    this.maxObstacleVelocityX = 0;
    this.maxObstacleVelocityY = 0;
    // Include docked, debris and dead entries: separation's eligibility remains live.
    for (let index = 0; index < ships.length; index++) {
      const ship = ships[index];
      this.shipIndexByShip.set(ship, index);
      const px = ship.pos[0];
      const py = ship.pos[1];
      const vx = ship.velocity[0];
      const vy = ship.velocity[1];
      const shieldRadius = shieldEnvelopeRadius(ship);
      const envelope = Math.max(ship.size, shieldRadius);
      const hull = ship.hullClass;
      const capital = isCapitalShip(ship);
      const isStrike = hull === "strike_craft";
      const isCorvette = hull === "corvette";
      const isTender = hull === "tender";
      const isEscort = isCorvette || hull === "missile_frigate" || isTender;
      const isHeavyCapital = capital && hull !== "cruiser";
      const havenActive =
        !!ship.havenParentId &&
        !!ship.havenSlotId &&
        (ship.havenState === "approaching" ||
          ship.havenState === "tethered" ||
          ship.havenState === "releasing");
      if (ship.isAlive && !isStrike) this.aliveNonStrikeCraftCount++;
      this.posX[index] = px;
      this.posY[index] = py;
      this.velX[index] = vx;
      this.velY[index] = vy;
      this.radius[index] = shieldRadius;
      this.activeRadius[index] = ship.shieldCurrent > 0 ? shieldRadius : ship.size;
      this.shipSize[index] = ship.size;
      this.flakRadius[index] = flakThreatRadius(ship);
      this.teamCode[index] = ship.team;
      this.hullFlags[index] =
        (ship.isAlive ? GRID_FLAG_ALIVE : 0) |
        (capital ? GRID_FLAG_CAPITAL : 0) |
        (isStrike ? GRID_FLAG_STRIKE_CRAFT : 0) |
        (isCorvette ? GRID_FLAG_CORVETTE : 0) |
        (isTender ? GRID_FLAG_TENDER : 0) |
        (isHeavyCapital ? GRID_FLAG_HEAVY_CAPITAL : 0) |
        (isEscort ? GRID_FLAG_ESCORT : 0) |
        (havenActive ? GRID_FLAG_HAVEN_ACTIVE : 0);
      const cell = this.cell(py) * width + this.cell(px);
      if (ship.isAlive && !ship.isDocked && !ship.isDebris) {
        if (ship.team === 0) this.cellTeam0Count[cell]++;
        else if (ship.team === 1) this.cellTeam1Count[cell]++;
        else this.hasExtraTeams = true;
      }
      this.next[index] = this.heads[cell];
      this.heads[cell] = index;
      this.cellEnvelope[cell] = Math.max(this.cellEnvelope[cell], envelope);
      this.cellVelocityX[cell] = Math.max(this.cellVelocityX[cell], vx);
      this.cellVelocityY[cell] = Math.max(this.cellVelocityY[cell], vy);
      this.cellMinVelocityX[cell] = Math.min(this.cellMinVelocityX[cell], vx);
      this.cellMinVelocityY[cell] = Math.min(this.cellMinVelocityY[cell], vy);
      this.maxSize = Math.max(this.maxSize, ship.size);
      this.maxEnvelope = Math.max(this.maxEnvelope, envelope);
      this.maxVelocityX = Math.max(this.maxVelocityX, Math.abs(vx));
      this.maxVelocityY = Math.max(this.maxVelocityY, Math.abs(vy));
      if (capital || ship.size >= 30) {
        this.maxObstacleVelocityX = Math.max(this.maxObstacleVelocityX, Math.abs(vx));
        this.maxObstacleVelocityY = Math.max(this.maxObstacleVelocityY, Math.abs(vy));
      }
    }
  }

  query(ship: ShipState, neighborhoodRadius?: number): void {
    const envelope = Math.max(ship.size, shieldEnvelopeRadius(ship));
    // Upper bounds of the existing pairwise capital/escort/envelope clearance and
    // L1 closing-speed early-out, including the escort's additional braking buffer.
    const clearance =
      neighborhoodRadius !== undefined
        ? 0
        : ship.hullClass === "strike_craft"
          ? envelope + this.maxEnvelope + 30
          : Math.max(420, 220, ship.size + this.maxSize + 90, envelope + this.maxEnvelope + 30);
    const closing =
      Math.abs(ship.velocity[0]) +
      this.maxVelocityX +
      Math.abs(ship.velocity[1]) +
      this.maxVelocityY;
    const radius =
      neighborhoodRadius ?? clearance + (closing * closing) / 440 + closing * 0.15 + 90;
    // Round outward so a cell-edge rounding difference cannot omit a narrowphase peer.
    const padding = Math.max(1, radius) * Number.EPSILON * 8;
    const minX = this.cell(ship.pos[0] - radius - padding);
    const maxX = this.cell(ship.pos[0] + radius + padding);
    const minY = this.cell(ship.pos[1] - radius - padding);
    const maxY = this.cell(ship.pos[1] + radius + padding);
    this.candidates.fill(0, 0, this.wordCount);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const cell = y * this.width + x;
        if (this.heads[cell] === -1) continue;
        if (neighborhoodRadius !== undefined || ship.hullClass === "strike_craft") {
          // Fighters have neither capital-pair nor escort clearance. Bound their
          // narrowphase with this cell's envelopes and momentum, not distant capitals.
          const cellClosing =
            Math.max(
              Math.abs(ship.velocity[0] - this.cellMinVelocityX[cell]),
              Math.abs(ship.velocity[0] - this.cellVelocityX[cell]),
            ) +
            Math.max(
              Math.abs(ship.velocity[1] - this.cellMinVelocityY[cell]),
              Math.abs(ship.velocity[1] - this.cellVelocityY[cell]),
            );
          const cellRadius =
            neighborhoodRadius ??
            envelope +
              this.cellEnvelope[cell] +
              30 +
              (cellClosing * cellClosing) / 440 +
              cellClosing * 0.15 +
              90;
          const paddedRadius = cellRadius + Math.max(1, cellRadius) * Number.EPSILON * 8;
          // Edge buckets extend to infinity because insertion clamps arena overflow.
          const dx = Math.max(
            0,
            x === 0 ? 0 : x * SPATIAL_CELL_SIZE - this.origin - ship.pos[0],
            x === this.width - 1 ? 0 : ship.pos[0] - ((x + 1) * SPATIAL_CELL_SIZE - this.origin),
          );
          const dy = Math.max(
            0,
            y === 0 ? 0 : y * SPATIAL_CELL_SIZE - this.origin - ship.pos[1],
            y === this.width - 1 ? 0 : ship.pos[1] - ((y + 1) * SPATIAL_CELL_SIZE - this.origin),
          );
          if (dx * dx + dy * dy > paddedRadius * paddedRadius) continue;
        }
        for (let index = this.heads[cell]; index !== -1; index = this.next[index]) {
          this.candidates[index >>> 5] |= 1 << (index & 31);
        }
      }
    }
  }

  /** Query all ships in cells overlapping the circle (posX, posY, radius). */
  queryCoords(posX: number, posY: number, radius: number): void {
    const padding = Math.max(1, radius) * Number.EPSILON * 8;
    const minX = this.cell(posX - radius - padding);
    const maxX = this.cell(posX + radius + padding);
    const minY = this.cell(posY - radius - padding);
    const maxY = this.cell(posY + radius + padding);
    this.candidates.fill(0, 0, this.wordCount);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const cell = y * this.width + x;
        for (let index = this.heads[cell]; index !== -1; index = this.next[index]) {
          this.candidates[index >>> 5] |= 1 << (index & 31);
        }
      }
    }
  }

  /** Ascending source indices preserve the full scan's exact floating-point addition order. */
  nextIndex(start: number): number {
    let word = start >>> 5;
    let bits = this.candidates[word] & (-1 << (start & 31));
    while (word < this.wordCount) {
      if (bits !== 0) return word * 32 + 31 - Math.clz32(bits & -bits);
      bits = this.candidates[++word];
    }
    return this.ships?.length ?? 0;
  }

  maxObstacleBound(): number {
    return this.maxEnvelope;
  }

  maxSpeedBound(): number {
    return Math.hypot(this.maxVelocityX, this.maxVelocityY);
  }

  /** Speed bound for hulls eligible as ship-avoidance obstacles (capitals or size >= 30). */
  maxObstacleSpeedBound(): number {
    return Math.hypot(this.maxObstacleVelocityX, this.maxObstacleVelocityY);
  }

  /** O(1) 3x3 cell-neighborhood team counts for alive, undocked, non-debris hulls. */
  sum3x3TeamCounts(posX: number, posY: number, out: Int32Array): void {
    const cx = this.cell(posX);
    const cy = this.cell(posY);
    const minX = cx > 0 ? cx - 1 : 0;
    const maxX = cx < this.width - 1 ? cx + 1 : this.width - 1;
    const minY = cy > 0 ? cy - 1 : 0;
    const maxY = cy < this.width - 1 ? cy + 1 : this.width - 1;
    let t0 = 0;
    let t1 = 0;
    for (let y = minY; y <= maxY; y++) {
      const row = y * this.width;
      for (let x = minX; x <= maxX; x++) {
        const cell = row + x;
        t0 += this.cellTeam0Count[cell];
        t1 += this.cellTeam1Count[cell];
      }
    }
    out[0] = t0;
    out[1] = t1;
  }

  private cell(position: number): number {
    // Clamping both insertion and query is monotonic, hence conservative even for
    // hulls far outside the arena: overflow shares the corresponding edge bucket.
    return Math.max(
      0,
      Math.min(this.width - 1, Math.floor((position + this.origin) / SPATIAL_CELL_SIZE)),
    );
  }
}
