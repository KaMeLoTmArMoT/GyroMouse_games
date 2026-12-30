import type { ProjectileState, ShipState, TurretMountState, Vector2 } from "../types/combat";
import type { MapObstacle } from "./battleMaps";
import { fullCircle } from "./fireControl";
import { classifyRange, type RangePhase } from "./flightCycles";
import {
  clamp,
  normalizeAngle,
  vecAdd,
  vecDistance,
  vecDot,
  vecNormalize,
  vecScale,
  vecSub,
} from "./math2d";
import { navigationContext } from "./navigationContext";
import { obstacleCourseCorrection } from "./obstacleNavigation";
import {
  GRID_FLAG_CAPITAL,
  GRID_FLAG_CORVETTE,
  GRID_FLAG_ESCORT,
  GRID_FLAG_HAVEN_ACTIVE,
  GRID_FLAG_HEAVY_CAPITAL,
  GRID_FLAG_STRIKE_CRAFT,
  GRID_FLAG_TENDER,
} from "./separationSpatialGrid";
import {
  activeShieldRadius,
  capitalSeparationDistance,
  escortCapitalStandoff,
  isCapitalShip,
  isEscortShip,
  isHeavyCapitalShip,
  shieldEnvelopeRadius,
} from "./shieldGeometry";
import { sharesShieldHaven } from "./shieldHaven";
import type { RetreatThresholds, SkirmishFlightDoctrine, StandoffSettings } from "./shipDoctrines";

export interface FlightIntent {
  heading: number;
  velocity: Vector2;
  rangePhase: RangePhase;
  evadingOrdnance?: boolean;
}

export function limitVelocity(velocity: Vector2, max: number): Vector2 {
  const speed = vecDistance([0, 0], velocity);
  return speed > max ? vecScale(velocity, max / speed) : velocity;
}

const NO_SHIP_OBSTACLES: ShipState[] = [];

/** Apply solid-map tangents after retreat attraction and other steering blends. */
export function mapObstacleAvoidanceVelocity(
  ship: ShipState,
  velocity: Vector2,
  obstacles?: readonly MapObstacle[],
): Vector2 {
  if (!obstacles?.length) return velocity;
  const correction = obstacleCourseCorrection(
    ship,
    NO_SHIP_OBSTACLES,
    velocity[0],
    velocity[1],
    null,
    obstacles,
  );
  if (Math.abs(correction) <= 1e-6) return velocity;
  const course = Math.atan2(velocity[1], velocity[0]) + correction;
  const speed = Math.hypot(velocity[0], velocity[1]);
  return [Math.cos(course) * speed, Math.sin(course) * speed];
}

// Use the final heading after turning; approach drift is also bounded by forward speed.
export function clampLateralVelocity(
  ship: Pick<ShipState, "heading" | "maxSpeed">,
  velocity: Vector2,
  ratio: number,
  rangePhase: RangePhase = "engage",
): Vector2 {
  const forward: Vector2 = [Math.cos(ship.heading), Math.sin(ship.heading)];
  const right: Vector2 = [-forward[1], forward[0]];
  const forwardSpeed = vecDot(velocity, forward);
  const lateralLimit =
    rangePhase === "approach"
      ? Math.min(ship.maxSpeed * ratio, Math.abs(forwardSpeed) * Math.tan(Math.PI / 18))
      : ship.maxSpeed * ratio;
  return vecAdd(
    vecScale(forward, forwardSpeed),
    vecScale(right, clamp(vecDot(velocity, right), -lateralLimit, lateralLimit)),
  );
}

// Scalar form of havenHullClearance's rotated elliptical support bound.
function havenHullSupport(ship: ShipState, normalX: number, normalY: number): number {
  if (!isCapitalShip(ship)) return ship.size;
  const cos = Math.cos(-ship.heading);
  const sin = Math.sin(-ship.heading);
  const localX = normalX * cos - normalY * sin;
  const localY = normalX * sin + normalY * cos;
  return ship.size * Math.hypot(localX, localY * 0.75);
}

const SEP_MAX_STRIKE_NEIGHBORS = 24;
const SEP_MAX_CORVETTE_NEIGHBORS = 16;
const sepTopIndices = new Int32Array(SEP_MAX_STRIKE_NEIGHBORS);
const sepTopDistSq = new Float64Array(SEP_MAX_STRIKE_NEIGHBORS);

function recordTopNeighbor(
  index: number,
  distanceSquared: number,
  limit: number,
  state: { kept: number; maxDistSq: number; maxSlot: number },
): void {
  if (state.kept === limit && distanceSquared >= state.maxDistSq) return;
  const slot = state.kept < limit ? state.kept++ : state.maxSlot;
  sepTopIndices[slot] = index;
  sepTopDistSq[slot] = distanceSquared;
  if (state.kept === limit) {
    let bestMax = -1;
    let bestSlot = 0;
    for (let k = 0; k < limit; k++) {
      const d = sepTopDistSq[k];
      if (d >= bestMax) {
        bestMax = d;
        bestSlot = k;
      }
    }
    state.maxDistSq = bestMax;
    state.maxSlot = bestSlot;
  }
}

function sortTopNeighborIndices(kept: number): void {
  for (let i = 1; i < kept; i++) {
    const idx = sepTopIndices[i];
    let j = i - 1;
    while (j >= 0 && sepTopIndices[j] > idx) {
      sepTopIndices[j + 1] = sepTopIndices[j];
      j--;
    }
    sepTopIndices[j + 1] = idx;
  }
}

const STRIKE_WINGMATE_SEP_MARGIN = 16;
const STRIKE_WINGMATE_HULL_FLOOR = 11;

function isGiantShip(ship: ShipState): boolean {
  return (
    ship.hullClass === "dreadnought" ||
    ship.hullModel === "human_obereg_giant" ||
    ship.hullModel === "alien_monolith_giant"
  );
}

/** Progressive hull-width separation curve for same-faction strike craft. */
function strikeWingmateSeparationStrength(
  distance: number,
  closing: number,
  maxSpeed: number,
): number {
  const margin = STRIKE_WINGMATE_SEP_MARGIN + closing * 0.08;
  if (distance >= margin) return 0;
  if (distance <= STRIKE_WINGMATE_HULL_FLOOR) return maxSpeed * 2.2;
  const t = (margin - distance) / (margin - STRIKE_WINGMATE_HULL_FLOOR);
  return maxSpeed * 2.2 * t * t;
}

const escortSlideLatch = new WeakMap<ShipState, { peerId: string; sign: -1 | 1 }>();

/** Deterministic unit-tangent sign biased toward motion/heading, world-aligned on ties so opposing capitals never cancel. */
function escortSlideSign(
  ship: ShipState,
  peerId: string,
  vx: number,
  vy: number,
  heading: number,
  tangentX: number,
  tangentY: number,
): -1 | 1 {
  const existing = escortSlideLatch.get(ship);
  if (existing && existing.peerId === peerId) return existing.sign;
  let dot = vx * tangentX + vy * tangentY;
  if (Math.abs(dot) <= 1e-4) {
    dot = Math.cos(heading) * tangentX + Math.sin(heading) * tangentY;
  }
  let sign: -1 | 1;
  if (dot > 1e-4) {
    sign = 1;
  } else if (dot < -1e-4) {
    sign = -1;
  } else {
    const code = ship.id.length > 0 ? ship.id.charCodeAt(ship.id.length - 1) : 0;
    const preferPositive = (code & 1) === 0 ? 1 : -1;
    const axisComponent = Math.abs(tangentY) >= Math.abs(tangentX) ? tangentY : tangentX;
    sign = axisComponent * preferPositive >= 0 ? 1 : -1;
  }
  escortSlideLatch.set(ship, { peerId, sign });
  return sign;
}

export function calculateSeparation(
  ship: ShipState,
  ships: ShipState[],
  out?: Vector2,
): Vector2 {
  let resultX = 0;
  let resultY = 0;
  const capital = isCapitalShip(ship);
  const escort = isEscortShip(ship);
  const latchedEscort = escort ? escortSlideLatch.get(ship) : undefined;
  let latchedPeerOverlapped = false;
  const hullClass = ship.hullClass;
  const size = ship.size;
  const envelope = Math.max(size, shieldEnvelopeRadius(ship));
  const radius = activeShieldRadius(ship);
  const maxSpeed = ship.maxSpeed;
  const x = ship.pos[0];
  const y = ship.pos[1];
  const vx = ship.velocity[0];
  const vy = ship.velocity[1];
  const preparedGrid = navigationContext(ships)?.separationGrid;
  const grid = preparedGrid?.ships === ships ? preparedGrid : undefined;
  if (grid) {
    const shipIndex = grid.shipIndexByShip.get(ship) ?? -1;
    const shipCount = ships.length;
    const hullFlags = grid.hullFlags;
    const hasHeavyPeer =
      capital &&
      (ship.isAlive && shipIndex !== -1
        ? grid.aliveNonStrikeCraftCount > 1
        : grid.aliveNonStrikeCraftCount > 0);
    const shipTeam = ship.team;
    const isStrike = hullClass === "strike_craft";
    const isCorvette = hullClass === "corvette";
    const isTender = hullClass === "tender";
    const isHeavyCap = isHeavyCapitalShip(ship);
    const notCruiser = hullClass !== "cruiser";
    const shipHavenActive =
      !!ship.havenParentId &&
      !!ship.havenSlotId &&
      (ship.havenState === "approaching" ||
        ship.havenState === "tethered" ||
        ship.havenState === "releasing");
    const posX = grid.posX;
    const posY = grid.posY;
    const velX = grid.velX;
    const velY = grid.velY;
    const envRadius = grid.radius;
    const actRadius = grid.activeRadius;
    const shipSize = grid.shipSize;
    const teamCode = grid.teamCode;
    if (hasHeavyPeer) {
      grid.queryNonStrikeSeparation(ship);
    } else {
      grid.query(ship);
    }
    if (isStrike) {
      let kept = 0;
      let maxDistSq = -1;
      let maxSlot = 0;
      for (let index = grid.nextIndex(0); index < shipCount; index = grid.nextIndex(index + 1)) {
        const peer = ships[index];
        if (!peer.isAlive || index === shipIndex || (shipIndex === -1 && peer.id === ship.id))
          continue;
        const flags = hullFlags[index];
        const sameTeam = shipTeam === teamCode[index];
        const peerStrike = (flags & GRID_FLAG_STRIKE_CRAFT) !== 0;
        const nestedPeer =
          sameTeam &&
          (shipHavenActive || (flags & GRID_FLAG_HAVEN_ACTIVE) !== 0) &&
          sharesShieldHaven(ship, peer);
        if (sameTeam && !peerStrike && !nestedPeer) continue;
        const dx = x - posX[index];
        const dy = y - posY[index];
        const dvx = vx - velX[index];
        const dvy = vy - velY[index];
        const closingBound = Math.abs(dvx) + Math.abs(dvy);
        let marginBound: number;
        if (sameTeam && peerStrike && !nestedPeer) {
          marginBound = STRIKE_WINGMATE_SEP_MARGIN + closingBound * 0.08;
        } else {
          const peerEnv = Math.max(shipSize[index], envRadius[index]);
          const clearanceBound = envelope + peerEnv + 30;
          marginBound =
            clearanceBound + (closingBound * closingBound) / 440 + closingBound * 0.15 + 90;
        }
        const distanceSquared = dx * dx + dy * dy;
        if (distanceSquared >= marginBound * marginBound) continue;
        if (kept === SEP_MAX_STRIKE_NEIGHBORS && distanceSquared >= maxDistSq) continue;
        const slot = kept < SEP_MAX_STRIKE_NEIGHBORS ? kept++ : maxSlot;
        sepTopIndices[slot] = index;
        sepTopDistSq[slot] = distanceSquared;
        if (kept === SEP_MAX_STRIKE_NEIGHBORS) {
          let bestMax = -1;
          let bestSlot = 0;
          for (let k = 0; k < SEP_MAX_STRIKE_NEIGHBORS; k++) {
            const d = sepTopDistSq[k];
            if (d >= bestMax) {
              bestMax = d;
              bestSlot = k;
            }
          }
          maxDistSq = bestMax;
          maxSlot = bestSlot;
        }
      }
      // Preserve ascending source index addition order among the retained K neighbors.
      for (let i = 1; i < kept; i++) {
        const idx = sepTopIndices[i];
        let j = i - 1;
        while (j >= 0 && sepTopIndices[j] > idx) {
          sepTopIndices[j + 1] = sepTopIndices[j];
          j--;
        }
        sepTopIndices[j + 1] = idx;
      }
      for (let k = 0; k < kept; k++) {
        const index = sepTopIndices[k];
        const peer = ships[index];
        const dx = x - posX[index];
        const dy = y - posY[index];
        const dvx = vx - velX[index];
        const dvy = vy - velY[index];
        const distanceSquared = dx * dx + dy * dy;
        const distance = Math.sqrt(distanceSquared);
        const inverseDistance = 1 / distance;
        const awayX = distance > 1e-6 ? dx * inverseDistance : 0;
        const awayY = distance > 1e-6 ? dy * inverseDistance : ship.id < peer.id ? -1 : 1;
        const closing = Math.max(0, -(dvx * awayX + dvy * awayY));
        const sameTeam = shipTeam === teamCode[index];
        const peerStrike = (hullFlags[index] & GRID_FLAG_STRIKE_CRAFT) !== 0;
        const wingmate = peerStrike && sameTeam;
        const nested =
          sameTeam &&
          (shipHavenActive || (hullFlags[index] & GRID_FLAG_HAVEN_ACTIVE) !== 0) &&
          sharesShieldHaven(ship, peer);
        if (nested) {
          const normalX = distance > 1e-6 ? dx / distance : awayX;
          const normalY = distance > 1e-6 ? dy / distance : awayY;
          const clearance =
            havenHullSupport(ship, normalX, normalY) + havenHullSupport(peer, normalX, normalY);
          if (distance < clearance) {
            const strength = maxSpeed * 2 * (1 - distance / clearance);
            resultX += awayX * strength;
            resultY += awayY * strength;
          }
        } else if (wingmate) {
          const strength = strikeWingmateSeparationStrength(distance, closing, maxSpeed);
          if (strength > 0) {
            resultX += awayX * strength;
            resultY += awayY * strength;
          }
        } else if (!sameTeam) {
          const clearance = radius + actRadius[index] + 30;
          const margin = clearance + (closing * closing) / 440 + closing * 0.15;
          if (distance < margin) {
            const strength = maxSpeed * 2 * (1 - distance / margin);
            resultX += awayX * strength;
            resultY += awayY * strength;
          }
        }
      }
      if (out) {
        out[0] = resultX;
        out[1] = resultY;
        return out;
      }
      return [resultX, resultY];
    }
    if (isCorvette) {
      const topState = { kept: 0, maxDistSq: -1, maxSlot: 0 };
      for (let index = grid.nextIndex(0); index < shipCount; index = grid.nextIndex(index + 1)) {
        const peer = ships[index];
        if (!peer.isAlive || index === shipIndex || (shipIndex === -1 && peer.id === ship.id))
          continue;
        const flags = hullFlags[index];
        const dx = x - posX[index];
        const dy = y - posY[index];
        const dvx = vx - velX[index];
        const dvy = vy - velY[index];
        const closingBound = Math.abs(dvx) + Math.abs(dvy);
        const peerCapital = (flags & GRID_FLAG_CAPITAL) !== 0;
        const peerSize = shipSize[index];
        const escortClearance = peerCapital ? Math.max(220, size + peerSize + 90) : 0;
        const peerEnv = Math.max(peerSize, envRadius[index]);
        const clearanceBound = Math.max(escortClearance, envelope + peerEnv + 30);
        const softPad = shipTeam === teamCode[index] && (flags & GRID_FLAG_CORVETTE) !== 0 ? 130 : 90;
        const marginBound =
          clearanceBound + (closingBound * closingBound) / 440 + closingBound * 0.15 + softPad;
        const distanceSquared = dx * dx + dy * dy;
        if (distanceSquared >= marginBound * marginBound) continue;
        recordTopNeighbor(index, distanceSquared, SEP_MAX_CORVETTE_NEIGHBORS, topState);
      }
      sortTopNeighborIndices(topState.kept);
      for (let k = 0; k < topState.kept; k++) {
        const index = sepTopIndices[k];
        const peer = ships[index];
        const flags = hullFlags[index];
        const dx = x - posX[index];
        const dy = y - posY[index];
        const dvx = vx - velX[index];
        const dvy = vy - velY[index];
        const distanceSquared = dx * dx + dy * dy;
        const distance = Math.sqrt(distanceSquared);
        const inverseDistance = 1 / distance;
        const awayX = distance > 1e-6 ? dx * inverseDistance : 0;
        const awayY = distance > 1e-6 ? dy * inverseDistance : ship.id < peer.id ? -1 : 1;
        const closing = Math.max(0, -(dvx * awayX + dvy * awayY));
        const sameTeam = shipTeam === teamCode[index];
        const peerCapital = (flags & GRID_FLAG_CAPITAL) !== 0;
        const nested =
          sameTeam &&
          (shipHavenActive || (flags & GRID_FLAG_HAVEN_ACTIVE) !== 0) &&
          sharesShieldHaven(ship, peer);
        const escortStandoff = nested ? 0 : peerCapital ? Math.max(220, size + shipSize[index] + 90) : 0;
        let clearance: number;
        if (nested) {
          const normalX = distance > 1e-6 ? dx / distance : awayX;
          const normalY = distance > 1e-6 ? dy / distance : awayY;
          clearance =
            havenHullSupport(ship, normalX, normalY) + havenHullSupport(peer, normalX, normalY);
        } else {
          clearance = Math.max(escortStandoff, radius + actRadius[index] + 30);
        }
        const margin = nested ? clearance : clearance + (closing * closing) / 440 + closing * 0.15;
        if (escortStandoff > 0) {
          const escortMargin = margin + 90;
          if (distance < escortMargin) {
            const ramp = Math.min(1, (escortMargin - distance) / 90);
            const strength = maxSpeed * 2 * ramp;
            resultX += awayX * strength;
            resultY += awayY * strength;
            if (sameTeam && peerCapital) {
              if (latchedEscort && latchedEscort.peerId === peer.id) {
                latchedPeerOverlapped = true;
              }
              const tangentX = -awayY;
              const tangentY = awayX;
              const sign = escortSlideSign(ship, peer.id, vx, vy, ship.heading, tangentX, tangentY);
              const slide = maxSpeed * 0.65 * ramp;
              resultX += tangentX * sign * slide;
              resultY += tangentY * sign * slide;
            }
          }
          continue;
        }
        if (distance < margin) {
          const strength = maxSpeed * 2 * (1 - distance / margin);
          resultX += awayX * strength;
          resultY += awayY * strength;
        }
        if (!nested && sameTeam && (flags & GRID_FLAG_CORVETTE) !== 0) {
          const softMargin = margin + 40;
          if (distance < softMargin) {
            const slide = maxSpeed * 0.35 * (1 - distance / softMargin);
            resultX += -awayY * slide;
            resultY += awayX * slide;
          }
        }
      }
      if (latchedEscort && !latchedPeerOverlapped && escortSlideLatch.get(ship) === latchedEscort) {
        escortSlideLatch.delete(ship);
      }
      if (out) {
        out[0] = resultX;
        out[1] = resultY;
        return out;
      }
      return [resultX, resultY];
    }
    for (let index = grid.nextIndex(0); index < shipCount; index = grid.nextIndex(index + 1)) {
      const peer = ships[index];
      if (!peer.isAlive || index === shipIndex || (shipIndex === -1 && peer.id === ship.id))
        continue;
      const flags = hullFlags[index];
      const peerStrike = (flags & GRID_FLAG_STRIKE_CRAFT) !== 0;
      if (hasHeavyPeer && peerStrike) continue;
      const weight = capital && notCruiser && (flags & GRID_FLAG_CORVETTE) !== 0 ? 0.05 : 1;
      const dx = x - posX[index];
      const dy = y - posY[index];
      const dvx = vx - velX[index];
      const dvy = vy - velY[index];
      const closingBound = Math.abs(dvx) + Math.abs(dvy);
      const peerCapital = (flags & GRID_FLAG_CAPITAL) !== 0;
      const peerSize = shipSize[index];
      const sameTeam = shipTeam === teamCode[index];
      const capitalClearance =
        capital && peerCapital ? (size + peerSize) * (sameTeam ? 1.8 : 2.5) + 30 : 0;
      const tenderShadow =
        sameTeam &&
        ((isTender && (flags & GRID_FLAG_HEAVY_CAPITAL) !== 0) ||
          ((flags & GRID_FLAG_TENDER) !== 0 && isHeavyCap));
      const escortClearance =
        (capital || escort) &&
        !tenderShadow &&
        ((escort && peerCapital) || (capital && (flags & GRID_FLAG_ESCORT) !== 0))
          ? Math.max(220, size + peerSize + 90)
          : 0;
      const peerEnv = Math.max(peerSize, envRadius[index]);
      const clearanceBound = Math.max(capitalClearance, escortClearance, envelope + peerEnv + 30);
      const marginBound =
        clearanceBound + (closingBound * closingBound) / 440 + closingBound * 0.15 + 90;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared >= marginBound * marginBound) continue;
      const distance = Math.sqrt(distanceSquared);
      const inverseDistance = 1 / distance;
      const awayX = distance > 1e-6 ? dx * inverseDistance : 0;
      const awayY = distance > 1e-6 ? dy * inverseDistance : ship.id < ships[index].id ? -1 : 1;
      const closing = Math.max(0, -(dvx * awayX + dvy * awayY));
      const wingmate = isStrike && peerStrike && sameTeam;
      const nested =
        sameTeam &&
        (shipHavenActive || (flags & GRID_FLAG_HAVEN_ACTIVE) !== 0) &&
        sharesShieldHaven(ship, ships[index]);
      const escortStandoff = nested ? 0 : escortClearance;
      let clearance: number;
      if (nested) {
        const normalX = distance > 1e-6 ? dx / distance : awayX;
        const normalY = distance > 1e-6 ? dy / distance : awayY;
        clearance =
          havenHullSupport(ship, normalX, normalY) +
          havenHullSupport(ships[index], normalX, normalY);
      } else {
        clearance = Math.max(
          capitalClearance,
          escortStandoff,
          radius + actRadius[index] + (wingmate ? 8 : 30),
        );
      }
      const margin = nested ? clearance : clearance + (closing * closing) / 440 + closing * 0.15;
      if (escortStandoff > 0) {
        const escortMargin = margin + 90;
        if (distance < escortMargin) {
          const ramp = Math.min(1, (escortMargin - distance) / 90);
          const friendlyEscortOnCapital = escort && sameTeam && peerCapital;
          const penBoost =
            friendlyEscortOnCapital && distance < clearance
              ? 1 + (1 - distance / Math.max(1e-6, clearance))
              : 1;
          const strength = weight * maxSpeed * 2 * ramp * penBoost;
          resultX += awayX * strength;
          resultY += awayY * strength;
          if (friendlyEscortOnCapital) {
            const peerId = ships[index].id;
            if (latchedEscort && latchedEscort.peerId === peerId) {
              latchedPeerOverlapped = true;
            }
            const tangentX = -awayY;
            const tangentY = awayX;
            const sign = escortSlideSign(ship, peerId, vx, vy, ship.heading, tangentX, tangentY);
            const slide = maxSpeed * 0.6 * ramp;
            resultX += tangentX * sign * slide;
            resultY += tangentY * sign * slide;
          }
        }
        continue;
      }
      if (distance < margin) {
        const strength = weight * maxSpeed * 2 * (1 - distance / margin);
        resultX += awayX * strength;
        resultY += awayY * strength;
      }
    }
    if (latchedEscort && !latchedPeerOverlapped && escortSlideLatch.get(ship) === latchedEscort) {
      escortSlideLatch.delete(ship);
    }
    if (out) {
      out[0] = resultX;
      out[1] = resultY;
      return out;
    }
    return [resultX, resultY];
  }
  const hasHeavyPeer =
    capital &&
    ships.some((peer) => peer.isAlive && peer.id !== ship.id && peer.hullClass !== "strike_craft");
  if (hullClass === "strike_craft") {
    let kept = 0;
    let maxDistSq = -1;
    let maxSlot = 0;
    for (let index = 0; index < ships.length; index++) {
      const peer = ships[index];
      if (!peer.isAlive || peer.id === ship.id) continue;
      const sameTeam = ship.team === peer.team;
      const peerStrike = peer.hullClass === "strike_craft";
      const nestedPeer = sameTeam && sharesShieldHaven(ship, peer);
      if (sameTeam && !peerStrike && !nestedPeer) continue;
      const dx = x - peer.pos[0];
      const dy = y - peer.pos[1];
      const dvx = vx - peer.velocity[0];
      const dvy = vy - peer.velocity[1];
      const closingBound = Math.abs(dvx) + Math.abs(dvy);
      let marginBound: number;
      if (sameTeam && peerStrike && !nestedPeer) {
        marginBound = STRIKE_WINGMATE_SEP_MARGIN + closingBound * 0.08;
      } else {
        const clearanceBound = envelope + Math.max(peer.size, shieldEnvelopeRadius(peer)) + 30;
        marginBound =
          clearanceBound + (closingBound * closingBound) / 440 + closingBound * 0.15 + 90;
      }
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared >= marginBound * marginBound) continue;
      if (kept === SEP_MAX_STRIKE_NEIGHBORS && distanceSquared >= maxDistSq) continue;
      const slot = kept < SEP_MAX_STRIKE_NEIGHBORS ? kept++ : maxSlot;
      sepTopIndices[slot] = index;
      sepTopDistSq[slot] = distanceSquared;
      if (kept === SEP_MAX_STRIKE_NEIGHBORS) {
        let bestMax = -1;
        let bestSlot = 0;
        for (let k = 0; k < SEP_MAX_STRIKE_NEIGHBORS; k++) {
          const d = sepTopDistSq[k];
          if (d >= bestMax) {
            bestMax = d;
            bestSlot = k;
          }
        }
        maxDistSq = bestMax;
        maxSlot = bestSlot;
      }
    }
    for (let i = 1; i < kept; i++) {
      const idx = sepTopIndices[i];
      let j = i - 1;
      while (j >= 0 && sepTopIndices[j] > idx) {
        sepTopIndices[j + 1] = sepTopIndices[j];
        j--;
      }
      sepTopIndices[j + 1] = idx;
    }
    for (let k = 0; k < kept; k++) {
      const peer = ships[sepTopIndices[k]];
      const dx = x - peer.pos[0];
      const dy = y - peer.pos[1];
      const dvx = vx - peer.velocity[0];
      const dvy = vy - peer.velocity[1];
      const distanceSquared = dx * dx + dy * dy;
      const distance = Math.sqrt(distanceSquared);
      const inverseDistance = 1 / distance;
      const awayX = distance > 1e-6 ? dx * inverseDistance : 0;
      const awayY = distance > 1e-6 ? dy * inverseDistance : ship.id < peer.id ? -1 : 1;
      const closing = Math.max(0, -(dvx * awayX + dvy * awayY));
      const sameTeam = ship.team === peer.team;
      const wingmate = peer.hullClass === "strike_craft" && sameTeam;
      const nested = sameTeam && sharesShieldHaven(ship, peer);
      if (nested) {
        const normalX = distance > 1e-6 ? dx / distance : awayX;
        const normalY = distance > 1e-6 ? dy / distance : awayY;
        const clearance =
          havenHullSupport(ship, normalX, normalY) + havenHullSupport(peer, normalX, normalY);
        if (distance < clearance) {
          const strength = maxSpeed * 2 * (1 - distance / clearance);
          resultX += awayX * strength;
          resultY += awayY * strength;
        }
      } else if (wingmate) {
        const strength = strikeWingmateSeparationStrength(distance, closing, maxSpeed);
        if (strength > 0) {
          resultX += awayX * strength;
          resultY += awayY * strength;
        }
      } else if (!sameTeam) {
        const clearance = radius + activeShieldRadius(peer) + 30;
        const margin = clearance + (closing * closing) / 440 + closing * 0.15;
        if (distance < margin) {
          const strength = maxSpeed * 2 * (1 - distance / margin);
          resultX += awayX * strength;
          resultY += awayY * strength;
        }
      }
    }
    if (out) {
      out[0] = resultX;
      out[1] = resultY;
      return out;
    }
    return [resultX, resultY];
  }
  if (hullClass === "corvette") {
    const topState = { kept: 0, maxDistSq: -1, maxSlot: 0 };
    for (let index = 0; index < ships.length; index++) {
      const peer = ships[index];
      if (!peer.isAlive || peer.id === ship.id) continue;
      const dx = x - peer.pos[0];
      const dy = y - peer.pos[1];
      const dvx = vx - peer.velocity[0];
      const dvy = vy - peer.velocity[1];
      const closingBound = Math.abs(dvx) + Math.abs(dvy);
      const escortClearance = escortCapitalStandoff(ship, peer);
      const clearanceBound = Math.max(
        escortClearance,
        envelope + Math.max(peer.size, shieldEnvelopeRadius(peer)) + 30,
      );
      const softPad = ship.team === peer.team && peer.hullClass === "corvette" ? 130 : 90;
      const marginBound =
        clearanceBound + (closingBound * closingBound) / 440 + closingBound * 0.15 + softPad;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared >= marginBound * marginBound) continue;
      recordTopNeighbor(index, distanceSquared, SEP_MAX_CORVETTE_NEIGHBORS, topState);
    }
    sortTopNeighborIndices(topState.kept);
    for (let k = 0; k < topState.kept; k++) {
      const peer = ships[sepTopIndices[k]];
      const dx = x - peer.pos[0];
      const dy = y - peer.pos[1];
      const dvx = vx - peer.velocity[0];
      const dvy = vy - peer.velocity[1];
      const distanceSquared = dx * dx + dy * dy;
      const distance = Math.sqrt(distanceSquared);
      const inverseDistance = 1 / distance;
      const awayX = distance > 1e-6 ? dx * inverseDistance : 0;
      const awayY = distance > 1e-6 ? dy * inverseDistance : ship.id < peer.id ? -1 : 1;
      const closing = Math.max(0, -(dvx * awayX + dvy * awayY));
      const nested = sharesShieldHaven(ship, peer);
      const escortStandoff = nested ? 0 : escortCapitalStandoff(ship, peer);
      let clearance: number;
      if (nested) {
        const normalX = distance > 1e-6 ? dx / distance : awayX;
        const normalY = distance > 1e-6 ? dy / distance : awayY;
        clearance =
          havenHullSupport(ship, normalX, normalY) + havenHullSupport(peer, normalX, normalY);
      } else {
        clearance = Math.max(escortStandoff, radius + activeShieldRadius(peer) + 30);
      }
      const margin = nested ? clearance : clearance + (closing * closing) / 440 + closing * 0.15;
      if (escortStandoff > 0) {
        const escortMargin = margin + 90;
        if (distance < escortMargin) {
          const ramp = Math.min(1, (escortMargin - distance) / 90);
          const strength = maxSpeed * 2 * ramp;
          resultX += awayX * strength;
          resultY += awayY * strength;
          if (ship.team === peer.team && isCapitalShip(peer)) {
            if (latchedEscort && latchedEscort.peerId === peer.id) {
              latchedPeerOverlapped = true;
            }
            const tangentX = -awayY;
            const tangentY = awayX;
            const sign = escortSlideSign(ship, peer.id, vx, vy, ship.heading, tangentX, tangentY);
            const slide = maxSpeed * 0.65 * ramp;
            resultX += tangentX * sign * slide;
            resultY += tangentY * sign * slide;
          }
        }
        continue;
      }
      if (distance < margin) {
        const strength = maxSpeed * 2 * (1 - distance / margin);
        resultX += awayX * strength;
        resultY += awayY * strength;
      }
      if (!nested && ship.team === peer.team && peer.hullClass === "corvette") {
        const softMargin = margin + 40;
        if (distance < softMargin) {
          const slide = maxSpeed * 0.35 * (1 - distance / softMargin);
          resultX += -awayY * slide;
          resultY += awayX * slide;
        }
      }
    }
    if (latchedEscort && !latchedPeerOverlapped && escortSlideLatch.get(ship) === latchedEscort) {
      escortSlideLatch.delete(ship);
    }
    if (out) {
      out[0] = resultX;
      out[1] = resultY;
      return out;
    }
    return [resultX, resultY];
  }
  for (let index = 0; index < ships.length; index++) {
    const peer = ships[index];
    if (!peer.isAlive || peer.id === ship.id) continue;
    if (hasHeavyPeer && peer.hullClass === "strike_craft") continue;
    const weight = capital && hullClass !== "cruiser" && peer.hullClass === "corvette" ? 0.05 : 1;
    const dx = x - peer.pos[0];
    const dy = y - peer.pos[1];
    const dvx = vx - peer.velocity[0];
    const dvy = vy - peer.velocity[1];
    const closingBound = Math.abs(dvx) + Math.abs(dvy);
    const capitalClearance = capital ? capitalSeparationDistance(ship, peer) : 0;
    // Friendly tenders can approach a heavy capital's rear shield shadow without
    // the escort buffer ejecting them; real shield/hull clearance still applies.
    const tenderShadow =
      ship.team === peer.team &&
      ((hullClass === "tender" && isHeavyCapitalShip(peer)) ||
        (peer.hullClass === "tender" && isHeavyCapitalShip(ship)));
    const escortClearance =
      (capital || escort) && !tenderShadow ? escortCapitalStandoff(ship, peer) : 0;
    const clearanceBound = Math.max(
      capitalClearance,
      escortClearance,
      envelope + Math.max(peer.size, shieldEnvelopeRadius(peer)) + 30,
    );
    const marginBound =
      clearanceBound + (closingBound * closingBound) / 440 + closingBound * 0.15 + 90;
    const distanceSquared = dx * dx + dy * dy;
    if (distanceSquared >= marginBound * marginBound) continue;
    const distance = Math.sqrt(distanceSquared);
    const inverseDistance = 1 / distance;
    const awayX = distance > 1e-6 ? dx * inverseDistance : 0;
    const awayY = distance > 1e-6 ? dy * inverseDistance : ship.id < peer.id ? -1 : 1;
    const closing = Math.max(0, -(dvx * awayX + dvy * awayY));
    const wingmate = false;
    const nested = sharesShieldHaven(ship, peer);
    const escortStandoff = nested ? 0 : escortClearance;
    let clearance: number;
    if (nested) {
      // Haven support uses vecNormalize's division, not separation's reciprocal multiply.
      const normalX = distance > 1e-6 ? dx / distance : awayX;
      const normalY = distance > 1e-6 ? dy / distance : awayY;
      clearance =
        havenHullSupport(ship, normalX, normalY) + havenHullSupport(peer, normalX, normalY);
    } else {
      clearance = Math.max(
        capitalClearance,
        escortStandoff,
        radius + activeShieldRadius(peer) + (wingmate ? 8 : 30),
      );
    }
    const margin = nested ? clearance : clearance + (closing * closing) / 440 + closing * 0.15;
    if (escortStandoff > 0) {
      // Start braking outside the buffer; full outward thrust at its edge prevents
      // station attraction or an attack orbit from settling inside physical clearance.
      const escortMargin = margin + 90;
      if (distance < escortMargin) {
        const ramp = Math.min(1, (escortMargin - distance) / 90);
        const friendlyEscortOnCapital = escort && ship.team === peer.team && isCapitalShip(peer);
        const penBoost =
          friendlyEscortOnCapital && distance < clearance
            ? 1 + (1 - distance / Math.max(1e-6, clearance))
            : 1;
        const strength = weight * maxSpeed * 2 * ramp * penBoost;
        resultX += awayX * strength;
        resultY += awayY * strength;
        if (friendlyEscortOnCapital) {
          if (latchedEscort && latchedEscort.peerId === peer.id) {
            latchedPeerOverlapped = true;
          }
          const tangentX = -awayY;
          const tangentY = awayX;
          const sign = escortSlideSign(ship, peer.id, vx, vy, ship.heading, tangentX, tangentY);
          const slide = maxSpeed * 0.6 * ramp;
          resultX += tangentX * sign * slide;
          resultY += tangentY * sign * slide;
        }
      }
      continue;
    }
    if (distance < margin) {
      const strength = weight * maxSpeed * 2 * (1 - distance / margin);
      resultX += awayX * strength;
      resultY += awayY * strength;
    }
  }
  if (latchedEscort && !latchedPeerOverlapped && escortSlideLatch.get(ship) === latchedEscort) {
    escortSlideLatch.delete(ship);
  }
  if (out) {
    out[0] = resultX;
    out[1] = resultY;
    return out;
  }
  return [resultX, resultY];
}

function relativeVelocity(
  ship: ShipState,
  target: ShipState,
  radial: number,
  lateral: number,
  direction?: Vector2,
  dx = target.pos[0] - ship.pos[0],
  dy = target.pos[1] - ship.pos[1],
  distance = Math.sqrt(dx * dx + dy * dy),
): Vector2 {
  const nx = direction ? direction[0] : distance < 1e-6 ? 0 : dx / distance;
  const ny = direction ? direction[1] : distance < 1e-6 ? 0 : dy / distance;
  return [nx * radial + -ny * lateral, ny * radial + nx * lateral];
}

export function StandoffApproachBlock(
  ship: ShipState,
  target: ShipState,
  desiredDistance: number,
  lateralBias: number,
  settings: StandoffSettings & {
    standoffThreshold: number;
    aimBearing: number;
    reverseScale?: number;
    radialBias?: number;
    direction?: Vector2;
    dx?: number;
    dy?: number;
    distance?: number;
  },
): FlightIntent & { closing: boolean; radialSpeed: number } {
  const dx = settings.dx ?? target.pos[0] - ship.pos[0];
  const dy = settings.dy ?? target.pos[1] - ship.pos[1];
  const distance = settings.distance ?? Math.sqrt(dx * dx + dy * dy);
  const error = distance - desiredDistance;
  let radial = clamp(
    settings.radialGain * Math.sign(error) * Math.max(0, Math.abs(error) - settings.deadband),
    -ship.maxSpeed * settings.reverseSpeedRatio,
    ship.maxSpeed * settings.forwardSpeedRatio,
  );
  if (radial < 0) radial *= settings.reverseScale ?? 1;
  radial += settings.radialBias ?? 0;
  const rangePhase = classifyRange(distance, settings.standoffThreshold);
  const closing = rangePhase === "approach";
  return {
    rangePhase,
    heading: normalizeAngle(closing ? Math.atan2(dy, dx) : settings.aimBearing),
    velocity: relativeVelocity(
      ship,
      target,
      radial,
      lateralBias,
      settings.direction,
      dx,
      dy,
      distance,
    ),
    closing,
    radialSpeed: radial,
  };
}

export function BroadsideWeaveBlock(
  ship: ShipState,
  target: ShipState,
  arcOffset: number,
  side: number,
  weavingDistance: number,
  motion: {
    bearing: number;
    radialSpeed: number;
    lateralBias: number;
    dx?: number;
    dy?: number;
    distance?: number;
  },
): FlightIntent {
  const dx = motion.dx ?? target.pos[0] - ship.pos[0];
  const dy = motion.dy ?? target.pos[1] - ship.pos[1];
  const distance = motion.distance ?? Math.sqrt(dx * dx + dy * dy);
  const weaving = distance <= weavingDistance;
  const lateral = (weaving ? ship.maxSpeed * 0.3 * side : 0) + motion.lateralBias;
  return {
    rangePhase: classifyRange(distance, weavingDistance),
    heading: normalizeAngle(motion.bearing - (weaving ? side * arcOffset : 0)),
    velocity: relativeVelocity(
      ship,
      target,
      motion.radialSpeed,
      lateral,
      undefined,
      dx,
      dy,
      distance,
    ),
  };
}

export interface SalvoReloadState {
  reloadRatio: number;
  reloadDuration: number;
  lastShot: number;
  salvoComplete: boolean;
}

export function salvoReload(
  mounts: TurretMountState[],
  lastSalvoShot = -Infinity,
): SalvoReloadState {
  const reload = mounts.length ? Math.min(...mounts.map((t) => t.cooldownTimer)) : 0;
  const reloadDuration = Math.max(1, ...mounts.map((t) => t.weapon.cooldown));
  return {
    reloadRatio: reload / reloadDuration,
    reloadDuration,
    lastShot: Math.max(...mounts.map((t) => t.lastFiredTime ?? -Infinity)),
    salvoComplete:
      reload > 0 && mounts.every((t) => (t.lastFiredTime ?? -Infinity) > lastSalvoShot),
  };
}

export function HitAndRunSkirmishBlock(
  ship: ShipState,
  target: ShipState,
  breakoffAngle: number,
  breakoffSpeed: number,
  settings: {
    doctrine: SkirmishFlightDoctrine;
    engagementRange: number;
    ships?: ShipState[];
    safeRadius?: number;
  },
): FlightIntent {
  const { doctrine, engagementRange, safeRadius } = settings;
  const effectiveDesiredDistance =
    safeRadius !== undefined
      ? Math.min(doctrine.desiredDistance, safeRadius * 0.75)
      : doctrine.desiredDistance;
  const effectiveEngagementRange =
    safeRadius !== undefined ? Math.min(engagementRange, safeRadius * 0.75) : engagementRange;
  if (settings.ships) {
    target = imminentSkirmishThreat(ship, settings.ships, target) ?? target;
  }
  const dx = target.pos[0] - ship.pos[0];
  const dy = target.pos[1] - ship.pos[1];
  const distance = Math.sqrt(dx * dx + dy * dy);
  const rangePhase = classifyRange(distance, effectiveEngagementRange);
  const bearing = Math.atan2(dy, dx);
  let side = ship.skirmishCycle?.side ?? 1;
  if (settings.ships) {
    const fleetSide = skirmishFleetSide(ship, settings.ships, bearing);
    if (Math.abs(fleetSide) >= 100) side = Math.sign(fleetSide);
  }
  if (rangePhase === "approach" || ship.skirmishCycle?.phase !== "breakoff")
    return StandoffApproachBlock(
      ship,
      target,
      effectiveDesiredDistance,
      rangePhase === "approach" ? 0 : side * ship.maxSpeed * doctrine.lateralSpeedRatio,
      {
        ...doctrine.approach,
        standoffThreshold: effectiveEngagementRange,
        aimBearing: bearing,
        dx,
        dy,
        distance,
      },
    );
  const heading = normalizeAngle(bearing + side * breakoffAngle);
  return {
    rangePhase,
    heading,
    velocity: [Math.cos(heading) * breakoffSpeed, Math.sin(heading) * breakoffSpeed],
  };
}

// Rank by time to contact, including our intended approach through a stationary front line.
export function imminentSkirmishThreat(
  ship: ShipState,
  ships: ShipState[],
  target?: ShipState,
): ShipState | null {
  const shipX = ship.pos[0];
  const shipY = ship.pos[1];
  const shipVx = ship.velocity[0];
  const shipVy = ship.velocity[1];
  let approachX = shipVx;
  let approachY = shipVy;
  if (target) {
    const tdx = target.pos[0] - shipX;
    const tdy = target.pos[1] - shipY;
    const tlen = Math.sqrt(tdx * tdx + tdy * tdy);
    if (tlen >= 1e-6) {
      approachX = (tdx / tlen) * ship.maxSpeed;
      approachY = (tdy / tlen) * ship.maxSpeed;
    } else {
      approachX = 0;
      approachY = 0;
    }
  }
  const candidates = navigationContext(ships)?.teamEnemyCapitals.get(ship.team) ?? ships;
  let threat: ShipState | null = null;
  let soonest = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const enemy = candidates[i];
    if (
      !enemy.isAlive ||
      enemy.isDocked ||
      enemy.isDebris ||
      enemy.team === ship.team ||
      (enemy.hullClass !== "battleship" &&
        enemy.hullClass !== "dreadnought" &&
        enemy.hullClass !== "cruiser")
    )
      continue;
    const dx = enemy.pos[0] - shipX;
    const dy = enemy.pos[1] - shipY;
    const distSq = dx * dx + dy * dy;
    if (distSq >= 750 * 750) continue;
    const distance = Math.sqrt(distSq);
    const towardX = distance < 1e-6 ? 0 : dx / distance;
    const towardY = distance < 1e-6 ? 0 : dy / distance;
    const evx = enemy.velocity[0];
    const evy = enemy.velocity[1];
    const closing = Math.max(
      (shipVx - evx) * towardX + (shipVy - evy) * towardY,
      (approachX - evx) * towardX + (approachY - evy) * towardY,
    );
    if (closing <= 0) continue;
    const arrival = distance / closing;
    if (arrival < soonest || (arrival === soonest && enemy.id < (threat?.id ?? ""))) {
      threat = enemy;
      soonest = arrival;
    }
  }
  return threat;
}

export function emergencySkirmishBreakout(
  ship: ShipState,
  ships: ShipState[],
  arenaRadius: number,
): FlightIntent | null {
  if (vecDistance([0, 0], ship.pos) <= arenaRadius * 0.85) return null;
  let hostiles = 0;
  let friendlies = 1;
  let pressed = false;
  let away: Vector2 = [0, 0];
  for (const peer of ships) {
    if (peer.id === ship.id || !peer.isAlive || peer.isDocked || peer.isDebris) continue;
    const distance = vecDistance(ship.pos, peer.pos);
    if (distance >= 750) continue;
    if (peer.team === ship.team) {
      friendlies++;
      continue;
    }
    hostiles++;
    pressed ||=
      peer.hullClass === "battleship" ||
      peer.hullClass === "dreadnought" ||
      peer.hullClass === "cruiser";
    away = vecAdd(away, vecScale(vecNormalize(vecSub(ship.pos, peer.pos)), 1 - distance / 750));
  }
  if (!pressed && hostiles <= friendlies) return null;
  const inward = vecScale(vecNormalize(ship.pos), -1);
  // Keep an inward component even when hostile lines lie between us and the center.
  const direction = vecNormalize(vecAdd(inward, vecScale(vecNormalize(away), 0.65)));
  return {
    heading: Math.atan2(direction[1], direction[0]),
    velocity: vecScale(direction, ship.maxSpeed),
    rangePhase: "engage",
  };
}

export function formationVelocity(ship: ShipState, anchor: ShipState, station: Vector2): Vector2 {
  return vecAdd(anchor.velocity, vecScale(vecSub(station, ship.pos), 0.6));
}

// Choose the fleet-facing evasive side without changing radial thrust or speed.
export function skirmishFleetVelocity(
  ship: ShipState,
  desired: Vector2,
  ships: ShipState[],
  bearing = ship.heading,
): Vector2 {
  const nx = -Math.sin(bearing);
  const ny = Math.cos(bearing);
  const lateral = desired[0] * nx + desired[1] * ny;
  const fleetSide = skirmishFleetSide(ship, ships, bearing);
  if (lateral * fleetSide >= 0 || Math.abs(fleetSide) < 100) return desired;
  return [desired[0] - 2 * lateral * nx, desired[1] - 2 * lateral * ny];
}

function skirmishFleetSide(ship: ShipState, ships: ShipState[], bearing: number): number {
  const nav = navigationContext(ships);
  const candidates = nav ? nav.capitalsByTeam.get(ship.team) : ships;
  if (!candidates || candidates.length === 0) return 0;
  let x = 0;
  let y = 0;
  let count = 0;
  for (let i = 0; i < candidates.length; i++) {
    const peer = candidates[i];
    if (
      peer.id === ship.id ||
      !peer.isAlive ||
      peer.isDocked ||
      peer.isDebris ||
      peer.team !== ship.team ||
      (!nav && !isCapitalShip(peer))
    )
      continue;
    x += peer.pos[0];
    y += peer.pos[1];
    count++;
  }
  if (!count) return 0;
  const nx = -Math.sin(bearing);
  const ny = Math.cos(bearing);
  return (x / count - ship.pos[0]) * nx + (y / count - ship.pos[1]) * ny;
}

export function LowHealthRetreatBlock(
  ship: ShipState,
  anchor: ShipState,
  station: Vector2,
  thresholds: RetreatThresholds,
): Vector2 | null {
  const hullRatio = ship.hullCurrent / Math.max(1, ship.hullMax);
  const shieldRatio = ship.shieldCurrent / Math.max(1, ship.shieldMax);
  if (
    (thresholds.hullRatio !== undefined && hullRatio <= thresholds.hullRatio) ||
    (thresholds.shieldRatio !== undefined && shieldRatio <= thresholds.shieldRatio)
  )
    return formationVelocity(ship, anchor, station);
  return null;
}

const beamEscapeScratch: [number, number] = [0, 0];

// Instant beams can fire again while a capital turns, so include a buffer beyond both arc and range.
function computeBeamEscape(
  ship: ShipState,
  shipEnvelope: number,
  enemy: ShipState,
  turret: TurretMountState,
  relX: number,
  relY: number,
  relDistSq: number,
  futX: number,
  futY: number,
  futDistSq: number,
  range: number,
  rangeSq: number,
): boolean {
  const minArc = turret.baseArc[0];
  const maxArc = turret.baseArc[1];
  const center = (minArc + maxArc) / 2;
  const halfArc = (maxArc - minArc) / 2;
  const turnBuffer = 0.12 + Math.min(0.3, enemy.turnRate * 0.4);
  const isFull = fullCircle(turret);
  let bestX = 0;
  let bestY = 0;
  let bestDepth = -Infinity;
  let found = false;
  for (let p = 0; p < 2; p++) {
    const px = p === 0 ? relX : futX;
    const py = p === 0 ? relY : futY;
    const distSq = p === 0 ? relDistSq : futDistSq;
    if (distSq > rangeSq) continue;
    const distance = Math.sqrt(distSq);
    if (distance > range) continue;
    const bearing = Math.atan2(py, px);
    const angle = normalizeAngle(bearing - enemy.heading - center);
    const margin = turnBuffer + Math.asin(clamp(shipEnvelope / Math.max(1, distance), 0, 1));
    const angularDepth = halfArc + margin - Math.abs(angle);
    if (!isFull && angularDepth < 0) continue;
    const radialDepth = range - distance;
    const depth = isFull ? radialDepth : Math.min(radialDepth, distance * angularDepth);
    if (depth <= bestDepth) continue;
    bestDepth = depth;
    const invDist = distance > 1e-6 ? 1 / distance : 0;
    const outX = distance > 1e-6 ? px * invDist : 1;
    const outY = distance > 1e-6 ? py * invDist : 0;
    const side = Math.sign(angle) || ((Number(ship.id.split("_").at(-1)) || 0) % 2 ? -1 : 1);
    const useOutward = isFull || radialDepth <= distance * angularDepth;
    const dirX = useOutward ? outX : -outY * side;
    const dirY = useOutward ? outY : outX * side;
    const speed = ship.maxSpeed * 0.25;
    bestX = dirX * speed;
    bestY = dirY * speed;
    found = true;
  }
  if (!found || bestX * bestX + bestY * bestY <= 0) return false;
  beamEscapeScratch[0] = bestX;
  beamEscapeScratch[1] = bestY;
  return true;
}

// Corvettes and frigates dodge across a torpedo's course to break the seeker cone;
// giants and cruisers hold their firing arc and armor discipline.
function torpedoEscape(
  ship: ShipState,
  projectiles: ProjectileState[],
  side: number,
  velocity: Vector2,
  time: number,
  projectileGrid?: ReturnType<typeof navigationContext> extends infer T
    ? T extends { projectileGrid: infer G }
      ? G
      : never
    : never,
): Vector2 {
  if (isGiantShip(ship) || ship.hullClass === "cruiser") return velocity;
  const skirmisher = ship.hullClass === "missile_frigate";
  const retained = skirmisher && (ship.escapeUntil ?? 0) > time;
  let closestArrival = Infinity;
  let velX = velocity[0];
  let velY = velocity[1];
  let escaping = false;
  const escapeRadius = activeShieldRadius(ship) + 25;
  const escapeRadiusSquared = escapeRadius ** 2;
  let useGrid = false;
  if (projectileGrid && !retained && projectiles.length > 0) {
    projectileGrid.ensureBuilt(projectiles);
    if (projectileGrid.missileCount === 0) return velocity;
    const maxHorizon = skirmisher ? 2 : 1.5;
    if (
      !projectileGrid.queryMissiles(
        ship.pos[0],
        ship.pos[1],
        escapeRadius + (Math.abs(ship.velocity[0]) + projectileGrid.missileMaxVelX) * maxHorizon,
        escapeRadius + (Math.abs(ship.velocity[1]) + projectileGrid.missileMaxVelY) * maxHorizon,
      )
    ) {
      return velocity;
    }
    useGrid = true;
  }
  for (
    let index = useGrid ? projectileGrid!.nextIndex(0) : 0;
    index < projectiles.length;
    index = useGrid ? projectileGrid!.nextIndex(index + 1) : index + 1
  ) {
    const missile = projectiles[index];
    if (
      missile.ownerTeam === ship.team ||
      missile.weaponType !== "missile" ||
      missile.hp <= 0 ||
      missile.lifetime <= 0
    )
      continue;
    const relX = ship.pos[0] - missile.pos[0];
    const relY = ship.pos[1] - missile.pos[1];
    const closX = ship.velocity[0] - missile.velocity[0];
    const closY = ship.velocity[1] - missile.velocity[1];
    const arrival = -(relX * closX + relY * closY) / Math.max(1, closX * closX + closY * closY);
    if (arrival <= 0 || arrival > Math.min(skirmisher ? 2 : 1.5, missile.lifetime)) continue;
    const closestX = relX + closX * arrival;
    const closestY = relY + closY * arrival;
    if (!retained && closestX * closestX + closestY * closestY > escapeRadiusSquared) continue;
    const speed = Math.sqrt(
      missile.velocity[0] * missile.velocity[0] + missile.velocity[1] * missile.velocity[1],
    );
    const lateralX = -(speed < 1e-6 ? 0 : missile.velocity[1] / speed);
    const lateralY = speed < 1e-6 ? 0 : missile.velocity[0] / speed;
    const escapeSign = retained
      ? (ship.escapeSide ?? side)
      : Math.sign(relX * lateralX + relY * lateralY) || side;
    if (skirmisher) {
      if (arrival < closestArrival) {
        closestArrival = arrival;
        escaping = true;
        const strength = escapeSign * ship.maxSpeed;
        velX = lateralX * strength;
        velY = lateralY * strength;
        // Finish the jink instead of cancelling as soon as lateral thrust predicts a miss.
        if (!retained) {
          ship.escapeSide = escapeSign;
          ship.escapeUntil = time + Math.min(arrival, 0.75);
        }
      }
    } else {
      escaping = true;
      const strength = escapeSign * ship.maxSpeed * 2;
      velX += lateralX * strength;
      velY += lateralY * strength;
    }
  }
  // Callers use tuple identity to distinguish an active escape from the normal course.
  return escaping ? [velX, velY] : velocity;
}

// Predict the finite gimbal corridor before firing, and also avoid shells already in flight.
export function OrdnanceAvoidanceBlock(
  ship: ShipState,
  projectiles: ProjectileState[],
  ships: ShipState[],
  time: number,
  mode: "corridor" | "torpedo" = "corridor",
  velocity: Vector2 = [0, 0],
): Vector2 {
  const nav = navigationContext(ships);
  if (mode === "torpedo")
    return torpedoEscape(
      ship,
      projectiles,
      ship.skirmishCycle?.side ?? ship.broadsideSide ?? 1,
      velocity,
      time,
      nav?.projectileGrid,
    );
  let avoidanceX = 0;
  let avoidanceY = 0;
  let beamAvoidanceX = 0;
  let beamAvoidanceY = 0;
  let closestBeamSq = Infinity;
  const beamVulnerable = ship.hullClass === "corvette" || ship.hullClass === "strike_craft";
  const strikeCraft = ship.hullClass === "strike_craft";
  const shipEnvelope = shieldEnvelopeRadius(ship);
  const shipX = ship.pos[0];
  const shipY = ship.pos[1];
  const shipVx = ship.velocity[0];
  const shipVy = ship.velocity[1];
  const indexedTurrets = nav?.spinalOrBeamTurretsByTeam.get(ship.team);
  if (indexedTurrets) {
    for (let i = 0; i < indexedTurrets.length; i++) {
      const entry = indexedTurrets[i];
      if (!entry.isSpinal && !beamVulnerable) continue;
      const enemy = entry.enemy;
      if (!enemy.isAlive || enemy.team === ship.team) continue;
      const turret = entry.turret;
      if (beamVulnerable && entry.isBeam) {
        const relX = shipX - entry.muzzleX;
        const relY = shipY - entry.muzzleY;
        const relDistSq = relX * relX + relY * relY;
        if (relDistSq < closestBeamSq) {
          const range = entry.range + shipEnvelope + 80;
          const rangeSq = range * range;
          const futX = relX + (shipVx - enemy.velocity[0]) * 0.7;
          const futY = relY + (shipVy - enemy.velocity[1]) * 0.7;
          const futDistSq = futX * futX + futY * futY;
          if (
            (relDistSq <= rangeSq || futDistSq <= rangeSq) &&
            computeBeamEscape(
              ship,
              shipEnvelope,
              enemy,
              turret,
              relX,
              relY,
              relDistSq,
              futX,
              futY,
              futDistSq,
              range,
              rangeSq,
            )
          ) {
            closestBeamSq = relDistSq;
            beamAvoidanceX = beamEscapeScratch[0];
            beamAvoidanceY = beamEscapeScratch[1];
          }
        }
      }
      if (!entry.isSpinal) continue;
      const forwardX = entry.forwardX;
      const forwardY = entry.forwardY;
      const lateralX = -forwardY;
      const lateralY = forwardX;
      const relX = shipX - entry.muzzleX;
      const relY = shipY - entry.muzzleY;
      const x = relX * forwardX + relY * forwardY;
      if (x <= 0 || turret.weapon.projectileSpeed <= 0) continue;
      const arrival = Math.max(0, turret.cooldownTimer) + x / turret.weapon.projectileSpeed;
      if (!Number.isFinite(arrival) || arrival > 1.5) continue;
      const predictionTime = clamp(arrival, 0.2, 1.5);
      const predictedX = relX + (shipVx - enemy.velocity[0]) * predictionTime;
      const predictedY = relY + (shipVy - enemy.velocity[1]) * predictionTime;
      const futureX = predictedX * forwardX + predictedY * forwardY;
      const y = relX * lateralX + relY * lateralY;
      const futureY = predictedX * lateralX + predictedY * lateralY;
      const lateralDistance = y * futureY < 0 ? 0 : Math.min(Math.abs(y), Math.abs(futureY));
      const width = shipEnvelope + 35 + Math.max(x, futureX) * entry.tanArc;
      if (
        Math.max(x, futureX) <= 0 ||
        Math.min(x, futureX) > entry.range + ship.size ||
        lateralDistance > width + 50
      )
        continue;
      if ((ship.escapeUntil ?? 0) <= time) {
        ship.escapeSide =
          Math.abs(y) > 5
            ? Math.sign(y)
            : (Number(ship.id.split("_").at(-1)) || 0) % 2 === 0
              ? 1
              : -1;
        ship.escapeUntil = time + 1;
      }
      const strength = (ship.escapeSide ?? 1) * ship.maxSpeed * 2;
      avoidanceX += lateralX * strength;
      avoidanceY += lateralY * strength;
    }
  } else {
    const enemies = nav?.teamEnemies.get(ship.team) ?? ships;
    for (const enemy of enemies) {
      if (!enemy.isAlive || enemy.team === ship.team) continue;
      const forwardX = Math.cos(enemy.heading);
      const forwardY = Math.sin(enemy.heading);
      for (const turret of enemy.turrets) {
        const isBeam =
          beamVulnerable &&
          (enemy.hullClass === "cruiser" || enemy.hullClass === "battleship") &&
          turret.weapon.weaponType === "beam_laser";
        if (!isBeam && !turret.isSpinalGimbal) continue;
        const muzzleX = enemy.pos[0] + (turret.offset[0] * forwardX - turret.offset[1] * forwardY);
        const muzzleY = enemy.pos[1] + (turret.offset[0] * forwardY + turret.offset[1] * forwardX);
        const relX = shipX - muzzleX;
        const relY = shipY - muzzleY;
        if (isBeam) {
          const relDistSq = relX * relX + relY * relY;
          if (relDistSq < closestBeamSq) {
            const range = turret.weapon.range + shipEnvelope + 80;
            const rangeSq = range * range;
            const futX = relX + (shipVx - enemy.velocity[0]) * 0.7;
            const futY = relY + (shipVy - enemy.velocity[1]) * 0.7;
            const futDistSq = futX * futX + futY * futY;
            if (
              (relDistSq <= rangeSq || futDistSq <= rangeSq) &&
              computeBeamEscape(
                ship,
                shipEnvelope,
                enemy,
                turret,
                relX,
                relY,
                relDistSq,
                futX,
                futY,
                futDistSq,
                range,
                rangeSq,
              )
            ) {
              closestBeamSq = relDistSq;
              beamAvoidanceX = beamEscapeScratch[0];
              beamAvoidanceY = beamEscapeScratch[1];
            }
          }
        }
        if (!turret.isSpinalGimbal) continue;
        const lateralX = -forwardY;
        const lateralY = forwardX;
        const x = relX * forwardX + relY * forwardY;
        if (x <= 0 || turret.weapon.projectileSpeed <= 0) continue;
        const arrival = Math.max(0, turret.cooldownTimer) + x / turret.weapon.projectileSpeed;
        if (!Number.isFinite(arrival) || arrival > 1.5) continue;
        const predictionTime = clamp(arrival, 0.2, 1.5);
        const predictedX = relX + (shipVx - enemy.velocity[0]) * predictionTime;
        const predictedY = relY + (shipVy - enemy.velocity[1]) * predictionTime;
        const futureX = predictedX * forwardX + predictedY * forwardY;
        const y = relX * lateralX + relY * lateralY;
        const futureY = predictedX * lateralX + predictedY * lateralY;
        const lateralDistance = y * futureY < 0 ? 0 : Math.min(Math.abs(y), Math.abs(futureY));
        const width =
          shipEnvelope +
          35 +
          Math.max(x, futureX) *
            Math.tan(Math.max(Math.abs(turret.baseArc[0]), Math.abs(turret.baseArc[1])) + 0.05);
        if (
          Math.max(x, futureX) <= 0 ||
          Math.min(x, futureX) > turret.weapon.range + ship.size ||
          lateralDistance > width + 50
        )
          continue;
        if ((ship.escapeUntil ?? 0) <= time) {
          ship.escapeSide =
            Math.abs(y) > 5
              ? Math.sign(y)
              : (Number(ship.id.split("_").at(-1)) || 0) % 2 === 0
                ? 1
                : -1;
          ship.escapeUntil = time + 1;
        }
        const strength = (ship.escapeSide ?? 1) * ship.maxSpeed * 2;
        avoidanceX += lateralX * strength;
        avoidanceY += lateralY * strength;
      }
    }
  }
  const escapeRadius = ship.size + 45;
  const escapeRadiusSquared = escapeRadius ** 2;
  const projectileGrid = nav?.projectileGrid;
  let useGrid = false;
  let runProjectileScan = projectiles.length > 0;
  if (projectileGrid && runProjectileScan) {
    projectileGrid.ensureBuilt(projectiles);
    const shipAbsVx = Math.abs(ship.velocity[0]);
    const shipAbsVy = Math.abs(ship.velocity[1]);
    if (strikeCraft) {
      runProjectileScan = projectileGrid.queryRailgunsAndMissiles(
        ship.pos[0],
        ship.pos[1],
        escapeRadius + (shipAbsVx + projectileGrid.railgunMaxVelX) * 1.5,
        escapeRadius + (shipAbsVy + projectileGrid.railgunMaxVelY) * 1.5,
        escapeRadius + (shipAbsVx + projectileGrid.missileMaxVelX) * 1.5,
        escapeRadius + (shipAbsVy + projectileGrid.missileMaxVelY) * 1.5,
      );
    } else {
      runProjectileScan = projectileGrid.queryRailguns(
        ship.pos[0],
        ship.pos[1],
        escapeRadius + (shipAbsVx + projectileGrid.railgunMaxVelX) * 1.5,
        escapeRadius + (shipAbsVy + projectileGrid.railgunMaxVelY) * 1.5,
      );
    }
    useGrid = true;
  }
  if (runProjectileScan) {
    for (
      let index = useGrid ? projectileGrid!.nextIndex(0) : 0;
      index < projectiles.length;
      index = useGrid ? projectileGrid!.nextIndex(index + 1) : index + 1
    ) {
      const p = projectiles[index];
      if (
        p.ownerTeam === ship.team ||
        (p.weaponType !== "railgun" && !(strikeCraft && p.weaponType === "missile")) ||
        p.hp <= 0 ||
        p.lifetime <= 0
      )
        continue;
      const relX = ship.pos[0] - p.pos[0];
      const relY = ship.pos[1] - p.pos[1];
      const vx = ship.velocity[0] - p.velocity[0];
      const vy = ship.velocity[1] - p.velocity[1];
      const horizon = Math.min(1.5, p.lifetime);
      // Bound the swept approach per axis; distant fast incoming shots remain eligible.
      if (
        Math.abs(relX) > escapeRadius + Math.abs(vx) * horizon ||
        Math.abs(relY) > escapeRadius + Math.abs(vy) * horizon
      )
        continue;
      const t = clamp(-(relX * vx + relY * vy) / Math.max(1, vx * vx + vy * vy), 0, horizon);
      const closestX = relX + vx * t;
      const closestY = relY + vy * t;
      if (closestX * closestX + closestY * closestY > escapeRadiusSquared) continue;
      const speed = Math.sqrt(p.velocity[0] * p.velocity[0] + p.velocity[1] * p.velocity[1]);
      const lateralX = -(speed < 1e-6 ? 0 : p.velocity[1] / speed);
      const lateralY = speed < 1e-6 ? 0 : p.velocity[0] / speed;
      const side = Math.sign(relX * lateralX + relY * lateralY) || ship.escapeSide || 1;
      const strength = side * ship.maxSpeed * 2;
      avoidanceX += lateralX * strength;
      avoidanceY += lateralY * strength;
    }
  }
  return [velocity[0] + (avoidanceX + beamAvoidanceX), velocity[1] + (avoidanceY + beamAvoidanceY)];
}
