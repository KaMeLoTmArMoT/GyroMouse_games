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
  strikeCount = 0;
  nonStrikeCount = 0;
  private width = 0;
  private origin = 0;
  private strikeHeads = new Int32Array(0);
  private nonStrikeHeads = new Int32Array(0);
  private cellTeam0Count = new Uint16Array(0);
  private cellTeam1Count = new Uint16Array(0);
  private strikeCellEnvelope = new Float64Array(0);
  private strikeCellVelocityX = new Float64Array(0);
  private strikeCellVelocityY = new Float64Array(0);
  private strikeCellMinVelocityX = new Float64Array(0);
  private strikeCellMinVelocityY = new Float64Array(0);
  private nonStrikeCellEnvelope = new Float64Array(0);
  private nonStrikeCellVelocityX = new Float64Array(0);
  private nonStrikeCellVelocityY = new Float64Array(0);
  private nonStrikeCellMinVelocityX = new Float64Array(0);
  private nonStrikeCellMinVelocityY = new Float64Array(0);
  private next = new Int32Array(256);
  private candidates = new Uint32Array(8);
  private wordCount = 0;
  private maxSize = 0;
  private maxEnvelope = 0;
  private maxVelocityX = 0;
  private maxVelocityY = 0;
  private maxStrikeEnvelope = 0;
  private maxStrikeVelocityX = 0;
  private maxStrikeVelocityY = 0;
  private maxNonStrikeSize = 0;
  private maxNonStrikeEnvelope = 0;
  private maxNonStrikeVelocityX = 0;
  private maxNonStrikeVelocityY = 0;
  private maxObstacleVelocityX = 0;
  private maxObstacleVelocityY = 0;

  rebuild(ships: ShipState[]): void {
    this.ships = ships;
    const width = Math.max(1, Math.ceil((2 * ARENA_RADIUS) / SPATIAL_CELL_SIZE));
    if (width !== this.width) {
      this.width = width;
      const cellCount = width * width;
      this.strikeHeads = new Int32Array(cellCount);
      this.nonStrikeHeads = new Int32Array(cellCount);
      this.cellTeam0Count = new Uint16Array(cellCount);
      this.cellTeam1Count = new Uint16Array(cellCount);
      this.strikeCellEnvelope = new Float64Array(cellCount);
      this.strikeCellVelocityX = new Float64Array(cellCount);
      this.strikeCellVelocityY = new Float64Array(cellCount);
      this.strikeCellMinVelocityX = new Float64Array(cellCount);
      this.strikeCellMinVelocityY = new Float64Array(cellCount);
      this.nonStrikeCellEnvelope = new Float64Array(cellCount);
      this.nonStrikeCellVelocityX = new Float64Array(cellCount);
      this.nonStrikeCellVelocityY = new Float64Array(cellCount);
      this.nonStrikeCellMinVelocityX = new Float64Array(cellCount);
      this.nonStrikeCellMinVelocityY = new Float64Array(cellCount);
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
    this.strikeCount = 0;
    this.nonStrikeCount = 0;
    this.wordCount = Math.ceil(ships.length / 32);
    this.strikeHeads.fill(-1);
    this.nonStrikeHeads.fill(-1);
    this.cellTeam0Count.fill(0);
    this.cellTeam1Count.fill(0);
    this.strikeCellEnvelope.fill(0);
    this.strikeCellVelocityX.fill(-Infinity);
    this.strikeCellVelocityY.fill(-Infinity);
    this.strikeCellMinVelocityX.fill(Infinity);
    this.strikeCellMinVelocityY.fill(Infinity);
    this.nonStrikeCellEnvelope.fill(0);
    this.nonStrikeCellVelocityX.fill(-Infinity);
    this.nonStrikeCellVelocityY.fill(-Infinity);
    this.nonStrikeCellMinVelocityX.fill(Infinity);
    this.nonStrikeCellMinVelocityY.fill(Infinity);
    this.maxSize = 0;
    this.maxEnvelope = 0;
    this.maxVelocityX = 0;
    this.maxVelocityY = 0;
    this.maxStrikeEnvelope = 0;
    this.maxStrikeVelocityX = 0;
    this.maxStrikeVelocityY = 0;
    this.maxNonStrikeSize = 0;
    this.maxNonStrikeEnvelope = 0;
    this.maxNonStrikeVelocityX = 0;
    this.maxNonStrikeVelocityY = 0;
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
      const absVx = Math.abs(vx);
      const absVy = Math.abs(vy);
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
      if (isStrike) {
        this.strikeCount++;
        this.next[index] = this.strikeHeads[cell];
        this.strikeHeads[cell] = index;
        if (envelope > this.strikeCellEnvelope[cell]) this.strikeCellEnvelope[cell] = envelope;
        if (vx > this.strikeCellVelocityX[cell]) this.strikeCellVelocityX[cell] = vx;
        if (vy > this.strikeCellVelocityY[cell]) this.strikeCellVelocityY[cell] = vy;
        if (vx < this.strikeCellMinVelocityX[cell]) this.strikeCellMinVelocityX[cell] = vx;
        if (vy < this.strikeCellMinVelocityY[cell]) this.strikeCellMinVelocityY[cell] = vy;
        if (envelope > this.maxStrikeEnvelope) this.maxStrikeEnvelope = envelope;
        if (absVx > this.maxStrikeVelocityX) this.maxStrikeVelocityX = absVx;
        if (absVy > this.maxStrikeVelocityY) this.maxStrikeVelocityY = absVy;
      } else {
        this.nonStrikeCount++;
        this.next[index] = this.nonStrikeHeads[cell];
        this.nonStrikeHeads[cell] = index;
        if (envelope > this.nonStrikeCellEnvelope[cell]) {
          this.nonStrikeCellEnvelope[cell] = envelope;
        }
        if (vx > this.nonStrikeCellVelocityX[cell]) this.nonStrikeCellVelocityX[cell] = vx;
        if (vy > this.nonStrikeCellVelocityY[cell]) this.nonStrikeCellVelocityY[cell] = vy;
        if (vx < this.nonStrikeCellMinVelocityX[cell]) this.nonStrikeCellMinVelocityX[cell] = vx;
        if (vy < this.nonStrikeCellMinVelocityY[cell]) this.nonStrikeCellMinVelocityY[cell] = vy;
        if (ship.size > this.maxNonStrikeSize) this.maxNonStrikeSize = ship.size;
        if (envelope > this.maxNonStrikeEnvelope) this.maxNonStrikeEnvelope = envelope;
        if (absVx > this.maxNonStrikeVelocityX) this.maxNonStrikeVelocityX = absVx;
        if (absVy > this.maxNonStrikeVelocityY) this.maxNonStrikeVelocityY = absVy;
      }
      if (ship.size > this.maxSize) this.maxSize = ship.size;
      if (envelope > this.maxEnvelope) this.maxEnvelope = envelope;
      if (absVx > this.maxVelocityX) this.maxVelocityX = absVx;
      if (absVy > this.maxVelocityY) this.maxVelocityY = absVy;
      if (capital || ship.size >= 30) {
        if (absVx > this.maxObstacleVelocityX) this.maxObstacleVelocityX = absVx;
        if (absVy > this.maxObstacleVelocityY) this.maxObstacleVelocityY = absVy;
      }
    }
  }

  private markLayerSeparation(
    posX: number,
    posY: number,
    velX: number,
    velY: number,
    envelope: number,
    baseClearance: number,
    pad: number,
    maxLayerEnvelope: number,
    maxLayerVelX: number,
    maxLayerVelY: number,
    heads: Int32Array,
    cellEnvelope: Float64Array,
    cellVelX: Float64Array,
    cellVelY: Float64Array,
    cellMinVelX: Float64Array,
    cellMinVelY: Float64Array,
  ): void {
    const clearance = Math.max(baseClearance, envelope + maxLayerEnvelope + 30);
    const closing = Math.abs(velX) + maxLayerVelX + Math.abs(velY) + maxLayerVelY;
    const radius = clearance + (closing * closing) / 440 + closing * 0.15 + pad;
    // Round outward so a cell-edge rounding difference cannot omit a narrowphase peer.
    const padding = Math.max(1, radius) * Number.EPSILON * 8;
    const minX = this.cell(posX - radius - padding);
    const maxX = this.cell(posX + radius + padding);
    const minY = this.cell(posY - radius - padding);
    const maxY = this.cell(posY + radius + padding);
    const width = this.width;
    const origin = this.origin;
    const next = this.next;
    const candidates = this.candidates;
    for (let y = minY; y <= maxY; y++) {
      const row = y * width;
      const dy = Math.max(
        0,
        y === 0 ? 0 : y * SPATIAL_CELL_SIZE - origin - posY,
        y === width - 1 ? 0 : posY - ((y + 1) * SPATIAL_CELL_SIZE - origin),
      );
      const dySq = dy * dy;
      for (let x = minX; x <= maxX; x++) {
        const cell = row + x;
        const head = heads[cell];
        if (head === -1) continue;
        const cellClosing =
          Math.max(Math.abs(velX - cellMinVelX[cell]), Math.abs(velX - cellVelX[cell])) +
          Math.max(Math.abs(velY - cellMinVelY[cell]), Math.abs(velY - cellVelY[cell]));
        const cellClearance = Math.max(baseClearance, envelope + cellEnvelope[cell] + 30);
        const cellRadius =
          cellClearance + (cellClosing * cellClosing) / 440 + cellClosing * 0.15 + pad;
        const paddedRadius = cellRadius + Math.max(1, cellRadius) * Number.EPSILON * 8;
        // Edge buckets extend to infinity because insertion clamps arena overflow.
        const dx = Math.max(
          0,
          x === 0 ? 0 : x * SPATIAL_CELL_SIZE - origin - posX,
          x === width - 1 ? 0 : posX - ((x + 1) * SPATIAL_CELL_SIZE - origin),
        );
        if (dx * dx + dySq > paddedRadius * paddedRadius) continue;
        for (let index = head; index !== -1; index = next[index]) {
          candidates[index >>> 5] |= 1 << (index & 31);
        }
      }
    }
  }

  private markLayerRadius(posX: number, posY: number, radius: number, heads: Int32Array): void {
    const padding = Math.max(1, radius) * Number.EPSILON * 8;
    const paddedRadius = radius + padding;
    const paddedRadiusSq = paddedRadius * paddedRadius;
    const minX = this.cell(posX - paddedRadius);
    const maxX = this.cell(posX + paddedRadius);
    const minY = this.cell(posY - paddedRadius);
    const maxY = this.cell(posY + paddedRadius);
    const width = this.width;
    const origin = this.origin;
    const next = this.next;
    const candidates = this.candidates;
    for (let y = minY; y <= maxY; y++) {
      const row = y * width;
      const dy = Math.max(
        0,
        y === 0 ? 0 : y * SPATIAL_CELL_SIZE - origin - posY,
        y === width - 1 ? 0 : posY - ((y + 1) * SPATIAL_CELL_SIZE - origin),
      );
      const dySq = dy * dy;
      for (let x = minX; x <= maxX; x++) {
        const head = heads[row + x];
        if (head === -1) continue;
        const dx = Math.max(
          0,
          x === 0 ? 0 : x * SPATIAL_CELL_SIZE - origin - posX,
          x === width - 1 ? 0 : posX - ((x + 1) * SPATIAL_CELL_SIZE - origin),
        );
        if (dx * dx + dySq > paddedRadiusSq) continue;
        for (let index = head; index !== -1; index = next[index]) {
          candidates[index >>> 5] |= 1 << (index & 31);
        }
      }
    }
  }

  query(ship: ShipState, neighborhoodRadius?: number): void {
    this.candidates.fill(0, 0, this.wordCount);
    const posX = ship.pos[0];
    const posY = ship.pos[1];
    if (neighborhoodRadius !== undefined) {
      if (this.strikeCount > 0) {
        this.markLayerRadius(posX, posY, neighborhoodRadius, this.strikeHeads);
      }
      if (this.nonStrikeCount > 0) {
        this.markLayerRadius(posX, posY, neighborhoodRadius, this.nonStrikeHeads);
      }
      return;
    }
    const envelope = Math.max(ship.size, shieldEnvelopeRadius(ship));
    const velX = ship.velocity[0];
    const velY = ship.velocity[1];
    const isStrike = ship.hullClass === "strike_craft";
    // Strike craft have neither capital-pair nor escort clearance against any hull.
    if (this.strikeCount > 0) {
      this.markLayerSeparation(
        posX,
        posY,
        velX,
        velY,
        envelope,
        0,
        90,
        this.maxStrikeEnvelope,
        this.maxStrikeVelocityX,
        this.maxStrikeVelocityY,
        this.strikeHeads,
        this.strikeCellEnvelope,
        this.strikeCellVelocityX,
        this.strikeCellVelocityY,
        this.strikeCellMinVelocityX,
        this.strikeCellMinVelocityY,
      );
    }
    if (this.nonStrikeCount > 0) {
      const nonStrikeBaseClearance = isStrike
        ? 0
        : Math.max(420, 220, ship.size + this.maxNonStrikeSize + 90);
      const nonStrikePad = ship.hullClass === "corvette" ? 130 : 90;
      this.markLayerSeparation(
        posX,
        posY,
        velX,
        velY,
        envelope,
        nonStrikeBaseClearance,
        nonStrikePad,
        this.maxNonStrikeEnvelope,
        this.maxNonStrikeVelocityX,
        this.maxNonStrikeVelocityY,
        this.nonStrikeHeads,
        this.nonStrikeCellEnvelope,
        this.nonStrikeCellVelocityX,
        this.nonStrikeCellVelocityY,
        this.nonStrikeCellMinVelocityX,
        this.nonStrikeCellMinVelocityY,
      );
    }
  }

  /** Query only non-strike craft using tight non-strike separation bounds (e.g. capitals with heavy peers). */
  queryNonStrikeSeparation(ship: ShipState): void {
    this.candidates.fill(0, 0, this.wordCount);
    if (this.nonStrikeCount === 0) return;
    const envelope = Math.max(ship.size, shieldEnvelopeRadius(ship));
    const nonStrikeBaseClearance =
      ship.hullClass === "strike_craft"
        ? 0
        : Math.max(420, 220, ship.size + this.maxNonStrikeSize + 90);
    const nonStrikePad = ship.hullClass === "corvette" ? 130 : 90;
    this.markLayerSeparation(
      ship.pos[0],
      ship.pos[1],
      ship.velocity[0],
      ship.velocity[1],
      envelope,
      nonStrikeBaseClearance,
      nonStrikePad,
      this.maxNonStrikeEnvelope,
      this.maxNonStrikeVelocityX,
      this.maxNonStrikeVelocityY,
      this.nonStrikeHeads,
      this.nonStrikeCellEnvelope,
      this.nonStrikeCellVelocityX,
      this.nonStrikeCellVelocityY,
      this.nonStrikeCellMinVelocityX,
      this.nonStrikeCellMinVelocityY,
    );
  }

  /** Query only strike craft in cells overlapping the circle (posX, posY, radius). */
  queryStrike(posX: number, posY: number, radius: number): void {
    this.candidates.fill(0, 0, this.wordCount);
    if (this.strikeCount > 0) {
      this.markLayerRadius(posX, posY, radius, this.strikeHeads);
    }
  }

  /** Query only non-strike craft in cells overlapping the circle (posX, posY, radius). */
  queryNonStrike(posX: number, posY: number, radius: number): void {
    this.candidates.fill(0, 0, this.wordCount);
    if (this.nonStrikeCount > 0) {
      this.markLayerRadius(posX, posY, radius, this.nonStrikeHeads);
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
    const width = this.width;
    const next = this.next;
    const candidates = this.candidates;
    for (let y = minY; y <= maxY; y++) {
      const row = y * width;
      for (let x = minX; x <= maxX; x++) {
        const cell = row + x;
        for (let index = this.strikeHeads[cell]; index !== -1; index = next[index]) {
          candidates[index >>> 5] |= 1 << (index & 31);
        }
        for (let index = this.nonStrikeHeads[cell]; index !== -1; index = next[index]) {
          candidates[index >>> 5] |= 1 << (index & 31);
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
