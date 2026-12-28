import type { ShipState, Vector2 } from "../types/combat";
import { ARENA_RADIUS } from "./arenaBoundary";
import { sharesCarrierCorridor } from "./carrierHangar";
import { noteShieldCollapse } from "./damageModel";
import { vecAdd, vecDistance, vecDot, vecScale, vecSub } from "./math2d";
import {
  activeShieldRadius,
  isCapitalShip,
  shieldEnvelopeRadius,
  shieldRepulsorRadius,
} from "./shieldGeometry";
import { havenHullClearance, sharesShieldHaven } from "./shieldHaven";
import { HULL_PROFILES } from "./shipProfiles";
import type { ClientCombatSimulation } from "./simulation";
import { SPATIAL_CELL_SIZE } from "./spatialGridConstants";
import { WasmHotLoops } from "./wasmHotLoops";

const MAX_REPULSOR_STEP = 4;
// Two soft-displacement budgets plus rounding slack; this only widens candidate discovery.
const COLLISION_SCAN_MARGIN = 2 * MAX_REPULSOR_STEP + 1e-6;
const GRID_LAYER_NON_STRIKE = 0;
const GRID_LAYER_STRIKE_0 = 1;
const GRID_LAYER_STRIKE_1 = 2;
const GRID_META_LAYER_MASK = 3;
const GRID_META_SPECIAL = 4;
const GRID_META_TEAM1 = 8;

function isHavenActive(ship: ShipState): boolean {
  return (
    ship.havenState === "tethered" ||
    (Boolean(ship.havenParentId && ship.havenSlotId) &&
      (ship.havenState === "approaching" || ship.havenState === "releasing"))
  );
}

function shipMass(hull: ShipState["hullClass"]): number {
  switch (hull) {
    case "carrier":
      return 150;
    case "dreadnought":
      return 160;
    case "battleship":
      return 130;
    case "cruiser":
      return 30;
    case "missile_frigate":
    case "ew_frigate":
      return 15;
    case "tender":
      return 20;
    case "corvette":
      return 8;
    case "scout":
      return 3;
    default:
      return 1;
  }
}

/** Fragments retain their parent density; 2D collider area determines their remaining mass. */
export function wreckMassFactor(wreck: ShipState): number {
  return shipMass(wreck.hullClass) * (wreck.size / HULL_PROFILES[wreck.hullClass].size) ** 2;
}

export function wreckImpactDamage(wreck: ShipState, relativeSpeed: number): number {
  return 0.5 * wreckMassFactor(wreck) * relativeSpeed ** 1.5;
}

export class CollisionContactSolver {
  private readonly hotLoops = new WasmHotLoops();
  private contacts = new Set<number>();
  private nextContacts = new Set<number>();
  private readonly idsScratch: number[] = [];
  private readonly envelopesScratch: number[] = [];
  private repulsorStepsScratch = new Float64Array(256);
  private readonly cruisersScratch: ShipState[] = [];
  private readonly contactIds = new WeakMap<ShipState, number>();
  private nextContactId = 0;
  private gridWidth = 0;
  private gridOrigin = ARENA_RADIUS;
  private nonStrikeHeads = new Int32Array(0);
  private strikeHeadsTeam0 = new Int32Array(0);
  private strikeHeadsTeam1 = new Int32Array(0);
  private gridPrev = new Int32Array(256);
  private gridNext = new Int32Array(256);
  private gridCellOf = new Int32Array(256);
  private gridMeta = new Uint8Array(256);
  private gridCandidates = new Uint32Array(8);
  private gridWordCount = 0;
  private maxNonStrikeEnvelope = 0;
  private maxStrikeEnvelopeTeam0 = 0;
  private maxStrikeEnvelopeTeam1 = 0;
  private readonly context: Pick<
    ClientCombatSimulation,
    "shieldHaven" | "observer" | "onWeaponImpact"
  >;
  private readonly destroyShip: (ship: ShipState, attackerTeam?: number) => void;

  constructor(
    context: Pick<ClientCombatSimulation, "shieldHaven" | "observer" | "onWeaponImpact">,
    destroyShip: (ship: ShipState, attackerTeam?: number) => void,
  ) {
    this.context = context;
    this.destroyShip = destroyShip;
  }

  clear(): void {
    this.contacts.clear();
    this.nextContacts.clear();
    this.repulsorStepsScratch.fill(0);
  }

  resolveShipCollisions(
    aliveShips: ShipState[],
    dt: number,
    tetheredPass: boolean,
    repulsorSteps?: Map<string, number>,
    reuseRepulsorSteps = false,
  ): void {
    const shipCount = aliveShips.length;
    if (tetheredPass) {
      let hasTethered = false;
      for (let i = 0; i < shipCount; i++) {
        if (aliveShips[i].havenState === "tethered") {
          hasTethered = true;
          break;
        }
      }
      if (!hasTethered) return;
    }
    const contacts = this.nextContacts;
    contacts.clear();
    if (tetheredPass) {
      for (const pair of this.contacts) contacts.add(pair);
    }
    if (shipCount > this.repulsorStepsScratch.length) {
      this.repulsorStepsScratch = new Float64Array(
        Math.max(shipCount, this.repulsorStepsScratch.length * 2),
      );
    }
    const stepArr = this.repulsorStepsScratch;
    if (repulsorSteps) {
      for (let i = 0; i < shipCount; i++) {
        stepArr[i] = repulsorSteps.get(aliveShips[i].id) ?? 0;
      }
    } else if (!reuseRepulsorSteps) {
      stepArr.fill(0, 0, shipCount);
    }
    const ids = this.idsScratch;
    ids.length = shipCount;
    const envelopes = this.envelopesScratch;
    envelopes.length = shipCount;
    for (let i = 0; i < shipCount; i++) {
      const ship = aliveShips[i];
      let id = this.contactIds.get(ship);
      if (id === undefined) {
        id = this.nextContactId++;
        this.contactIds.set(ship, id);
      }
      ids[i] = id;
      // Conservative bounds include shield pressure, contact hysteresis and telemetry.
      envelopes[i] =
        Math.max(isCapitalShip(ship) ? 210 : 0, ship.size, shieldEnvelopeRadius(ship)) + 25;
    }
    const hotLoops = this.hotLoops;
    hotLoops.ensureCapacity(shipCount);
    const positions = hotLoops.collisionShips;
    const tethers = hotLoops.tetherFlags;
    let tetheredCount = 0;
    for (let i = 0; i < shipCount; i++) {
      const ship = aliveShips[i];
      positions[i * 3] = ship.pos[0];
      positions[i * 3 + 1] = ship.pos[1];
      positions[i * 3 + 2] = envelopes[i];
      const isTethered = ship.havenState === "tethered" ? 1 : 0;
      tethers[i] = isTethered;
      tetheredCount += isTethered;
    }
    const useGrid = shipCount >= 256;
    if (useGrid) this.rebuildCollisionGrid(aliveShips, shipCount, positions);
    const { observer, shieldHaven } = this.context;
    let tethersDirty = false;
    for (let i = 0; i < shipCount; i++) {
      // Scan live rows, not a stale whole-pass snapshot. Each ship's total soft
      // displacement is <= 4; hull corrections and lease changes refresh the suffix.
      let pairCount = useGrid
        ? this.collectCollisionRowPairs(
            shipCount,
            positions,
            tethers,
            hotLoops.collisionPairs,
            tetheredPass,
            COLLISION_SCAN_MARGIN,
            i,
            i + 1,
          )
        : hotLoops.collectCollisionPairsWasm(
            shipCount,
            tetheredPass,
            COLLISION_SCAN_MARGIN,
            i,
            i + 1,
          );
      let cursor = 0;
      let nextColumn = i + 1;
      let refresh = false;
      while (true) {
        if (refresh) {
          if (tethersDirty) {
            // Damage can release guests other than the two ships in this pair.
            tetheredCount = 0;
            for (let k = 0; k < shipCount; k++) {
              const isTethered = aliveShips[k].havenState === "tethered" ? 1 : 0;
              tethers[k] = isTethered;
              tetheredCount += isTethered;
            }
            tethersDirty = false;
          }
          pairCount = useGrid
            ? this.collectCollisionRowPairs(
                shipCount,
                positions,
                tethers,
                hotLoops.collisionPairs,
                tetheredPass,
                COLLISION_SCAN_MARGIN,
                i,
                nextColumn,
              )
            : hotLoops.collectCollisionPairsWasm(
                shipCount,
                tetheredPass,
                COLLISION_SCAN_MARGIN,
                i,
                i + 1,
                nextColumn,
              );
          cursor = 0;
          refresh = false;
        }
        if (cursor >= pairCount) break;
        const j = hotLoops.collisionPairs[cursor++ * 2 + 1];
        nextColumn = j + 1;
        const a = aliveShips[i];
        const b = aliveShips[j];
        if (!a.isAlive || !b.isAlive) continue;
        const dx = a.pos[0] - b.pos[0];
        const dy = a.pos[1] - b.pos[1];
        const envelope = envelopes[i] + envelopes[j];
        if (dx * dx + dy * dy > envelope * envelope) continue;
        if (sharesCarrierCorridor(a, b)) continue;
        const tetherA = a.havenState === "tethered";
        const tetherB = b.havenState === "tethered";
        if ((tetherA || tetherB) !== tetheredPass) continue;
        const d = Math.sqrt(dx * dx + dy * dy);
        const debrisContact = a.isDebris || b.isDebris;
        if (observer && !debrisContact && a.team !== b.team) observer.onProximity(a, b, d);
        const minBubbleDist = activeShieldRadius(a) + activeShieldRadius(b);
        const nested = sharesShieldHaven(a, b);
        if (
          !debrisContact &&
          !nested &&
          a.team === b.team &&
          (a.hullClass === "strike_craft" || b.hullClass === "strike_craft")
        ) {
          continue;
        }
        const hullClearance = nested ? havenHullClearance(a, b) : a.size + b.size;
        const repulsorZone = debrisContact
          ? hullClearance
          : nested
            ? hullClearance
            : shieldRepulsorRadius(a) + shieldRepulsorRadius(b) + 20;
        const low = Math.min(ids[i], ids[j]);
        const high = Math.max(ids[i], ids[j]);
        const pair = (high * (high + 1)) / 2 + low;
        if (d < repulsorZone + 5 && this.contacts.has(pair)) contacts.add(pair);
        if (d >= repulsorZone) continue;
        const nx = d > 0.001 ? dx / d : 0;
        const ny = d > 0.001 ? dy / d : a.id < b.id ? -1 : 1;
        const massA = a.isDebris ? wreckMassFactor(a) : shipMass(a.hullClass);
        const massB = b.isDebris ? wreckMassFactor(b) : shipMass(b.hullClass);
        const totalMass = massA + massB;
        // Tethers are kinematic for unrelated contacts; hull penetration breaks attachment.
        if (nested) {
          if (tetherA && (tetherB || a.havenParentId === b.id)) {
            shieldHaven.release(a.id);
            if (tethers[i] && a.havenState !== "tethered") {
              tethers[i] = 0;
              tetheredCount--;
            }
          }
          if (tetherB && (tetherA || b.havenParentId === a.id)) {
            shieldHaven.release(b.id);
            if (tethers[j] && b.havenState !== "tethered") {
              tethers[j] = 0;
              tetheredCount--;
            }
          }
        }
        const fixedA =
          a.havenState === "tethered" ||
          (nested && b.havenParentId === a.id) ||
          (!a.isDebris && isCapitalShip(a) && b.hullClass === "strike_craft" && !b.isDebris);
        const fixedB =
          b.havenState === "tethered" ||
          (nested && a.havenParentId === b.id) ||
          (!b.isDebris && isCapitalShip(b) && a.hullClass === "strike_craft" && !a.isDebris);
        const pushRatioA = fixedA ? 0 : fixedB ? 1 : massB / totalMass;
        const pushRatioB = fixedB ? 0 : fixedA ? 1 : massA / totalMass;
        // Cancel only closing normal velocity so hulls slide tangentially.
        const closingSpeed = (a.velocity[0] - b.velocity[0]) * nx + (a.velocity[1] - b.velocity[1]) * ny;
        if (
          debrisContact &&
          a.isDebris !== b.isDebris &&
          closingSpeed < 0 &&
          !this.contacts.has(pair)
        ) {
          const wreck = a.isDebris ? a : b;
          const vessel = a.isDebris ? b : a;
          if (isCapitalShip(wreck)) {
            const relSpeed = Math.hypot(
              a.velocity[0] - b.velocity[0],
              a.velocity[1] - b.velocity[1],
            );
            this.applyWreckImpact(vessel, wreck, wreckImpactDamage(wreck, relSpeed));
            if (tetheredCount > 0 && (vessel.shieldCurrent <= 0 || vessel.hullCurrent <= 0)) {
              tethersDirty = true;
            }
            contacts.add(pair);
          }
        }
        if (closingSpeed < 0) {
          const scaleA = closingSpeed * pushRatioA;
          const scaleB = closingSpeed * pushRatioB;
          let avx = a.velocity[0] - nx * scaleA;
          let avy = a.velocity[1] - ny * scaleA;
          let bvx = b.velocity[0] + nx * scaleB;
          let bvy = b.velocity[1] + ny * scaleB;
          if (pushRatioA > 0 && a.isAlive && !a.isDebris) {
            const maxA = a.maxSpeed * (a.hullClass === "tender" ? 1.35 : 1);
            const speedA = Math.sqrt(avx * avx + avy * avy);
            if (speedA > maxA) {
              const s = maxA / speedA;
              avx *= s;
              avy *= s;
            }
          }
          if (pushRatioB > 0 && b.isAlive && !b.isDebris) {
            const maxB = b.maxSpeed * (b.hullClass === "tender" ? 1.35 : 1);
            const speedB = Math.sqrt(bvx * bvx + bvy * bvy);
            if (speedB > maxB) {
              const s = maxB / speedB;
              bvx *= s;
              bvy *= s;
            }
          }
          a.velocity = [avx, avy];
          b.velocity = [bvx, bvy];
        }
        // Immediate hull exclusion; soft pressure shares one per-ship budget each tick.
        const hullCorrection = Math.max(0, hullClearance - d);
        refresh =
          hullCorrection > 0 ||
          nested ||
          debrisContact ||
          (d <= minBubbleDist && a.team !== b.team);
        const softCorrection = Math.min(
          Math.max(0, repulsorZone - d - hullCorrection),
          pushRatioA > 0 ? Math.max(0, MAX_REPULSOR_STEP - stepArr[i]) / pushRatioA : Infinity,
          pushRatioB > 0 ? Math.max(0, MAX_REPULSOR_STEP - stepArr[j]) / pushRatioB : Infinity,
        );
        stepArr[i] += softCorrection * pushRatioA;
        stepArr[j] += softCorrection * pushRatioB;
        if (repulsorSteps) {
          repulsorSteps.set(a.id, stepArr[i]);
          repulsorSteps.set(b.id, stepArr[j]);
        }
        const correction = hullCorrection + softCorrection;
        const pushA = correction * pushRatioA;
        const pushB = correction * pushRatioB;
        a.pos = [a.pos[0] + nx * pushA, a.pos[1] + ny * pushA];
        b.pos = [b.pos[0] - nx * pushB, b.pos[1] - ny * pushB];
        positions[i * 3] = a.pos[0];
        positions[i * 3 + 1] = a.pos[1];
        positions[j * 3] = b.pos[0];
        positions[j * 3 + 1] = b.pos[1];
        if (useGrid) {
          this.updateCollisionGridShip(i, a.pos[0], a.pos[1]);
          this.updateCollisionGridShip(j, b.pos[0], b.pos[1]);
        }
        if (debrisContact || d > minBubbleDist || a.team === b.team) continue;
        const beforeA = observer ? [a.shieldCurrent, a.armorCurrent, a.hullCurrent] : null;
        const beforeB = observer ? [b.shieldCurrent, b.armorCurrent, b.hullCurrent] : null;
        const ramDamage =
          (this.contacts.has(pair) ? 0 : Math.max(0, -closingSpeed) * 0.25) + 5 * dt;
        contacts.add(pair);
        if (a.shieldCurrent > 0) {
          const before = a.shieldCurrent;
          a.shieldCurrent = Math.max(0, before - ramDamage);
          noteShieldCollapse(a, before);
        } else a.hullCurrent = Math.max(0, a.hullCurrent - ramDamage * 1.5);
        if (b.shieldCurrent > 0) {
          const before = b.shieldCurrent;
          b.shieldCurrent = Math.max(0, before - ramDamage);
          noteShieldCollapse(b, before);
        } else b.hullCurrent = Math.max(0, b.hullCurrent - ramDamage * 1.5);
        if (
          a.hullClass === "strike_craft" &&
          (b.hullClass === "battleship" || b.hullClass === "cruiser")
        )
          a.hullCurrent = 0;
        else if (
          b.hullClass === "strike_craft" &&
          (a.hullClass === "battleship" || a.hullClass === "cruiser")
        )
          b.hullCurrent = 0;
        if (observer && beforeA && beforeB) {
          observer.onDamage(a, b.id, undefined, "ram", beforeA);
          observer.onDamage(b, a.id, undefined, "ram", beforeB);
        }
        if (a.hullCurrent <= 0) {
          this.destroyShip(a, b.team);
          if (tetheredCount > 0) tethersDirty = true;
        }
        if (b.hullCurrent <= 0) {
          this.destroyShip(b, a.team);
          if (tetheredCount > 0) tethersDirty = true;
        }
      }
    }
    this.nextContacts = this.contacts;
    this.contacts = contacts;
  }

  private gridCell(position: number): number {
    return Math.max(
      0,
      Math.min(this.gridWidth - 1, Math.floor((position + this.gridOrigin) / SPATIAL_CELL_SIZE)),
    );
  }

  private getLayerHeads(layer: number): Int32Array {
    return layer === GRID_LAYER_NON_STRIKE
      ? this.nonStrikeHeads
      : layer === GRID_LAYER_STRIKE_0
        ? this.strikeHeadsTeam0
        : this.strikeHeadsTeam1;
  }

  private rebuildCollisionGrid(
    aliveShips: ShipState[],
    count: number,
    positions: Float64Array,
  ): void {
    const width = Math.max(1, Math.ceil((2 * ARENA_RADIUS) / SPATIAL_CELL_SIZE));
    if (width !== this.gridWidth) {
      this.gridWidth = width;
      const cellCount = width * width;
      this.nonStrikeHeads = new Int32Array(cellCount);
      this.strikeHeadsTeam0 = new Int32Array(cellCount);
      this.strikeHeadsTeam1 = new Int32Array(cellCount);
    }
    this.gridOrigin = ARENA_RADIUS;
    if (count > this.gridNext.length) {
      const capacity = Math.max(count, this.gridNext.length * 2);
      this.gridPrev = new Int32Array(capacity);
      this.gridNext = new Int32Array(capacity);
      this.gridCellOf = new Int32Array(capacity);
      this.gridMeta = new Uint8Array(capacity);
      this.gridCandidates = new Uint32Array(Math.ceil(capacity / 32));
    }
    this.gridWordCount = Math.ceil(count / 32);
    this.nonStrikeHeads.fill(-1);
    this.strikeHeadsTeam0.fill(-1);
    this.strikeHeadsTeam1.fill(-1);
    this.maxNonStrikeEnvelope = 0;
    this.maxStrikeEnvelopeTeam0 = 0;
    this.maxStrikeEnvelopeTeam1 = 0;
    for (let k = 0; k < count; k++) {
      const ship = aliveShips[k];
      const team = ship.team;
      const special = Boolean(ship.isDebris) || isHavenActive(ship) || (team !== 0 && team !== 1);
      const env = positions[k * 3 + 2];
      let heads: Int32Array;
      let meta: number;
      if (!special && ship.hullClass === "strike_craft") {
        if (team === 0) {
          heads = this.strikeHeadsTeam0;
          meta = GRID_LAYER_STRIKE_0;
          if (env > this.maxStrikeEnvelopeTeam0) this.maxStrikeEnvelopeTeam0 = env;
        } else {
          heads = this.strikeHeadsTeam1;
          meta = GRID_LAYER_STRIKE_1 | GRID_META_TEAM1;
          if (env > this.maxStrikeEnvelopeTeam1) this.maxStrikeEnvelopeTeam1 = env;
        }
      } else {
        heads = this.nonStrikeHeads;
        meta =
          GRID_LAYER_NON_STRIKE |
          (special ? GRID_META_SPECIAL : 0) |
          (team === 1 ? GRID_META_TEAM1 : 0);
        if (env > this.maxNonStrikeEnvelope) this.maxNonStrikeEnvelope = env;
      }
      this.gridMeta[k] = meta;
      const cell = this.gridCell(positions[k * 3 + 1]) * width + this.gridCell(positions[k * 3]);
      const head = heads[cell];
      this.gridPrev[k] = -1;
      this.gridNext[k] = head;
      if (head !== -1) this.gridPrev[head] = k;
      heads[cell] = k;
      this.gridCellOf[k] = cell;
    }
  }

  private updateCollisionGridShip(k: number, x: number, y: number): void {
    const newCell = this.gridCell(y) * this.gridWidth + this.gridCell(x);
    const oldCell = this.gridCellOf[k];
    if (newCell === oldCell) return;
    const heads = this.getLayerHeads(this.gridMeta[k] & GRID_META_LAYER_MASK);
    const prev = this.gridPrev[k];
    const next = this.gridNext[k];
    if (prev !== -1) this.gridNext[prev] = next;
    else heads[oldCell] = next;
    if (next !== -1) this.gridPrev[next] = prev;
    const head = heads[newCell];
    this.gridPrev[k] = -1;
    this.gridNext[k] = head;
    if (head !== -1) this.gridPrev[head] = k;
    heads[newCell] = k;
    this.gridCellOf[k] = newCell;
  }

  private scanGridLayer(
    heads: Int32Array,
    rowX: number,
    rowY: number,
    queryRadius: number,
    minJ: number,
    skipNonSpecialTeam: number,
  ): boolean {
    const pad = Math.max(1, queryRadius) * Number.EPSILON * 8;
    const minX = this.gridCell(rowX - queryRadius - pad);
    const maxX = this.gridCell(rowX + queryRadius + pad);
    const minY = this.gridCell(rowY - queryRadius - pad);
    const maxY = this.gridCell(rowY + queryRadius + pad);
    const width = this.gridWidth;
    const next = this.gridNext;
    const candidates = this.gridCandidates;
    let any = false;
    if (skipNonSpecialTeam === -1) {
      for (let y = minY; y <= maxY; y++) {
        const rowOffset = y * width;
        for (let x = minX; x <= maxX; x++) {
          let idx = heads[rowOffset + x];
          while (idx !== -1) {
            if (idx >= minJ) {
              candidates[idx >>> 5] |= 1 << (idx & 31);
              any = true;
            }
            idx = next[idx];
          }
        }
      }
      return any;
    }
    const meta = this.gridMeta;
    const skipMeta = skipNonSpecialTeam === 1 ? GRID_META_TEAM1 : 0;
    for (let y = minY; y <= maxY; y++) {
      const rowOffset = y * width;
      for (let x = minX; x <= maxX; x++) {
        let idx = heads[rowOffset + x];
        while (idx !== -1) {
          if (idx >= minJ) {
            if ((meta[idx] & (GRID_META_SPECIAL | GRID_META_TEAM1)) !== skipMeta) {
              candidates[idx >>> 5] |= 1 << (idx & 31);
              any = true;
            }
          }
          idx = next[idx];
        }
      }
    }
    return any;
  }

  private collectCollisionRowPairs(
    count: number,
    positions: Float64Array,
    tetherFlags: Int32Array,
    collisionPairs: Int32Array,
    tetheredPass: boolean,
    margin: number,
    row: number,
    firstColumn: number,
  ): number {
    const minJ = Math.max(row + 1, firstColumn);
    if (minJ >= count) return 0;
    const rowX = positions[row * 3];
    const rowY = positions[row * 3 + 1];
    const rowEnv = positions[row * 3 + 2];
    const rowMeta = this.gridMeta[row];
    const rowLayer = rowMeta & GRID_META_LAYER_MASK;
    const rowTether = tetherFlags[row];
    const startWord = minJ >>> 5;
    this.gridCandidates.fill(0, startWord, this.gridWordCount);
    let any = false;
    if (this.maxNonStrikeEnvelope > 0) {
      const skipTeam =
        rowLayer === GRID_LAYER_STRIKE_0 ? 0 : rowLayer === GRID_LAYER_STRIKE_1 ? 1 : -1;
      if (
        this.scanGridLayer(
          this.nonStrikeHeads,
          rowX,
          rowY,
          rowEnv + this.maxNonStrikeEnvelope + margin,
          minJ,
          skipTeam,
        )
      ) {
        any = true;
      }
    }
    if (!tetheredPass || rowTether !== 0) {
      if (
        this.maxStrikeEnvelopeTeam0 > 0 &&
        rowLayer !== GRID_LAYER_STRIKE_0 &&
        (rowLayer === GRID_LAYER_STRIKE_1 ||
          (rowMeta & (GRID_META_SPECIAL | GRID_META_TEAM1)) !== 0)
      ) {
        if (
          this.scanGridLayer(
            this.strikeHeadsTeam0,
            rowX,
            rowY,
            rowEnv + this.maxStrikeEnvelopeTeam0 + margin,
            minJ,
            -1,
          )
        ) {
          any = true;
        }
      }
      if (
        this.maxStrikeEnvelopeTeam1 > 0 &&
        rowLayer !== GRID_LAYER_STRIKE_1 &&
        (rowLayer === GRID_LAYER_STRIKE_0 ||
          (rowMeta & (GRID_META_SPECIAL | GRID_META_TEAM1)) !== GRID_META_TEAM1)
      ) {
        if (
          this.scanGridLayer(
            this.strikeHeadsTeam1,
            rowX,
            rowY,
            rowEnv + this.maxStrikeEnvelopeTeam1 + margin,
            minJ,
            -1,
          )
        ) {
          any = true;
        }
      }
    }
    if (!any) return 0;
    let pairs = 0;
    let word = startWord;
    let bits = this.gridCandidates[word] & (-1 << (minJ & 31));
    while (word < this.gridWordCount) {
      while (bits !== 0) {
        const lsb = bits & -bits;
        const j = word * 32 + 31 - Math.clz32(lsb);
        bits ^= lsb;
        if (Boolean(rowTether || tetherFlags[j]) !== tetheredPass) continue;
        const dx = rowX - positions[j * 3];
        const dy = rowY - positions[j * 3 + 1];
        const radius = rowEnv + positions[j * 3 + 2] + margin;
        if (dx * dx + dy * dy > radius * radius) continue;
        collisionPairs[pairs * 2] = row;
        collisionPairs[pairs * 2 + 1] = j;
        pairs++;
      }
      bits = this.gridCandidates[++word];
    }
    return pairs;
  }

  private applyWreckImpact(ship: ShipState, wreck: ShipState, damage: number): void {
    const { observer, shieldHaven, onWeaponImpact } = this.context;
    const before = [ship.shieldCurrent, ship.armorCurrent, ship.hullCurrent];
    const shieldDamage = Math.min(ship.shieldCurrent, damage);
    ship.shieldCurrent -= shieldDamage;
    noteShieldCollapse(ship, before[0]);
    const armorDamage = Math.min(ship.armorCurrent, damage - shieldDamage);
    ship.armorCurrent -= armorDamage;
    ship.hullCurrent = Math.max(0, ship.hullCurrent - (damage - shieldDamage - armorDamage));
    ship.shieldDelayTimer =
      ship.shieldRechargeDelay ?? HULL_PROFILES[ship.hullClass].shieldRechargeDelay;
    wreck.hullCurrent = Math.max(0, wreck.hullCurrent - damage);
    observer?.onDamage(ship, wreck.id, undefined, "ram", before);
    onWeaponImpact?.(
      ship,
      wreck.pos,
      shieldDamage > 0,
      armorDamage > 0,
      ship.hullCurrent < before[2],
    );
    if (ship.shieldCurrent <= 0) shieldHaven.releaseGuests(ship.id);
    if (wreck.hullCurrent <= 0) this.destroyShip(wreck);
    if (ship.hullCurrent <= 0) this.destroyShip(ship);
  }

  resolveCruiserClearance(aliveShips: ShipState[]): void {
    const cruisers = this.cruisersScratch;
    cruisers.length = 0;
    for (let i = 0; i < aliveShips.length; i++) {
      const ship = aliveShips[i];
      if (ship.isAlive && !ship.isDebris && ship.hullClass === "cruiser") {
        cruisers.push(ship);
      }
    }
    cruisers.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    // Revisit crowded chains because resolving one pair can compress a previous pair.
    for (let pass = 0; pass < Math.max(32, cruisers.length * 8); pass++) {
      let corrected = false;
      for (let i = 0; i < cruisers.length; i++) {
        for (let j = i + 1; j < cruisers.length; j++) {
          const a = cruisers[i];
          const b = cruisers[j];
          if (a.team !== b.team) continue;
          const clearance = a.size + b.size;
          const distance = vecDistance(a.pos, b.pos);
          if (distance >= clearance) continue;
          const normal: Vector2 =
            distance > 1e-6 ? vecScale(vecSub(a.pos, b.pos), 1 / distance) : [-1, 0];
          const correction = vecScale(normal, (clearance - distance + 1e-6) * 0.5);
          a.pos = vecAdd(a.pos, correction);
          b.pos = vecSub(b.pos, correction);
          const closingSpeed = Math.min(0, vecDot(vecSub(a.velocity, b.velocity), normal));
          a.velocity = vecSub(a.velocity, vecScale(normal, closingSpeed * 0.5));
          b.velocity = vecAdd(b.velocity, vecScale(normal, closingSpeed * 0.5));
          corrected = true;
        }
      }
      if (!corrected) break;
    }
  }
}
