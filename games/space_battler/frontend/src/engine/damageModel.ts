import type { ArmorSectorIndex, ShipState, SubsystemKey, SubsystemState } from "../types/combat";
import { clamp } from "./math2d";

export const DEFAULT_NOSE_THRESHOLD = 0.7;
export const DEFAULT_STERN_THRESHOLD = -0.7;
export const DEFAULT_MID_THRESHOLD = 0.25;

export const SUBSYSTEM_KEYS: readonly SubsystemKey[] = [
  "reactor",
  "crew",
  "mainEngines",
  "thrusters",
  "shieldDeflectors",
] as const;

export const REPAIR_CAP_LOSS_PER_DAMAGE_RATIO = 0.3;
export const CREW_MIN_REPAIR_EFFICIENCY = 0.1;
export const MAX_CREW_COOLDOWN_MULTIPLIER = 2.2;
export const MAX_REACTOR_COOLDOWN_MULTIPLIER = 2.5;
export const REACTOR_DETONATION_CHANCE = 0.2;
export const OVERPEN_CRIT_CHANCE_SCALE = 0.45;
export const OVERPEN_CRIT_DAMAGE_SCALE = 1.5;

export const ARMOR_SECTOR_COUNT_8 = 8;
export const RATIO_PACK_COUNT = 13;

export interface OverpenCritResult {
  overpen: number;
  critChance: number;
  critMultiplier: number;
}

/**
 * Resolves a local-space hit coordinate into one of 8 armor sectors without atan2:
 *   0: Nose         (nx > noseThreshold)
 *   1: Port Fore    (0.25 < nx <= noseThreshold, localY < 0)
 *   2: Port Mid     (-0.25 <= nx <= 0.25, localY < 0)
 *   3: Port Aft     (sternThreshold <= nx < -0.25, localY < 0)
 *   4: Stern        (nx < sternThreshold)
 *   5: Starboard Aft
 *   6: Starboard Mid
 *   7: Starboard Fore
 */
export function resolveArmorSector(
  localX: number,
  localY: number,
  halfLength: number,
  noseThreshold = DEFAULT_NOSE_THRESHOLD,
  sternThreshold = DEFAULT_STERN_THRESHOLD,
): ArmorSectorIndex {
  const nx = halfLength > 0 ? clamp(localX / halfLength, -1, 1) : 0;
  if (nx > noseThreshold) return 0;
  if (nx < sternThreshold) return 4;
  if (localY < 0) {
    if (nx > DEFAULT_MID_THRESHOLD) return 1;
    if (nx >= -DEFAULT_MID_THRESHOLD) return 2;
    return 3;
  }
  if (nx > DEFAULT_MID_THRESHOLD) return 7;
  if (nx >= -DEFAULT_MID_THRESHOLD) return 6;
  return 5;
}

function createSubsystems(): Record<SubsystemKey, SubsystemState> {
  return {
    reactor: { health: 1, repairCap: 1 },
    crew: { health: 1, repairCap: 1 },
    mainEngines: { health: 1, repairCap: 1 },
    thrusters: { health: 1, repairCap: 1 },
    shieldDeflectors: { health: 1, repairCap: 1 },
  };
}

export function initShipDamageModel(
  ship: ShipState,
  armorSectorCount: 1 | 8,
  noseThreshold = DEFAULT_NOSE_THRESHOLD,
  sternThreshold = DEFAULT_STERN_THRESHOLD,
  sectorWeights?: readonly number[],
): void {
  ship.armorSectorCount = armorSectorCount;
  ship.noseThreshold = noseThreshold;
  ship.sternThreshold = sternThreshold;
  ship.subsystems = createSubsystems();
  ship.reactorDetonated = false;

  if (armorSectorCount !== 8) {
    ship.armorSectors = undefined;
    ship.armorSectorsMax = undefined;
    return;
  }

  let totalWeight = 0;
  for (let i = 0; i < ARMOR_SECTOR_COUNT_8; i++) {
    const w = sectorWeights?.[i] ?? 1;
    totalWeight += w > 0 ? w : 1;
  }
  const currentRatio = ship.armorMax > 0 ? clamp(ship.armorCurrent / ship.armorMax, 0, 1) : 0;
  const maxSectors: [number, number, number, number, number, number, number, number] = [
    0, 0, 0, 0, 0, 0, 0, 0,
  ];
  const curSectors: [number, number, number, number, number, number, number, number] = [
    0, 0, 0, 0, 0, 0, 0, 0,
  ];
  for (let i = 0; i < ARMOR_SECTOR_COUNT_8; i++) {
    const w = sectorWeights?.[i] ?? 1;
    const normalized = (w > 0 ? w : 1) / totalWeight;
    const maxVal = ship.armorMax * normalized;
    maxSectors[i] = maxVal;
    curSectors[i] = maxVal * currentRatio;
  }
  ship.armorSectorsMax = maxSectors;
  ship.armorSectors = curSectors;
}

export function computeOverpenAndCrit(
  penetration: number,
  effectiveArmor: number,
  baseCritChance = 0,
): OverpenCritResult {
  const overpen = clamp((penetration - effectiveArmor) / Math.max(penetration, 1), 0, 1);
  return {
    overpen,
    critChance: baseCritChance + overpen * OVERPEN_CRIT_CHANCE_SCALE,
    critMultiplier: 1 + overpen * OVERPEN_CRIT_DAMAGE_SCALE,
  };
}

export function applySubsystemDamage(
  ship: ShipState,
  key: SubsystemKey,
  damageRatio: number,
): void {
  if (!ship.subsystems || damageRatio <= 0) return;
  const sub = ship.subsystems[key];
  sub.health = Math.max(0, sub.health - damageRatio);
  sub.repairCap = Math.max(0, sub.repairCap - damageRatio * REPAIR_CAP_LOSS_PER_DAMAGE_RATIO);
}

/**
 * Repairs ONLY the 5 subsystems up to each subsystem's dynamic repairCap.
 * Never repairs armor or hull. Min 10% base rate while crew > 0; stops at 0.
 */
export function tickCrewRepair(ship: ShipState, dt: number, baseRate: number): void {
  if (!ship.subsystems || dt <= 0 || baseRate <= 0) return;
  const crewHealth = ship.subsystems.crew.health;
  if (crewHealth <= 0) return;
  const efficiency = Math.max(CREW_MIN_REPAIR_EFFICIENCY, crewHealth);
  const repairAmount = baseRate * efficiency * dt;
  for (let i = 0; i < SUBSYSTEM_KEYS.length; i++) {
    const sub = ship.subsystems[SUBSYSTEM_KEYS[i]];
    if (sub.health < sub.repairCap) {
      sub.health = Math.min(sub.repairCap, sub.health + repairAmount);
    }
  }
}

export function getCrewCooldownMultiplier(ship: ShipState): number {
  if (!ship.subsystems) return 1;
  const health = clamp(ship.subsystems.crew.health, 0, 1);
  return 1 + (1 - health) * (MAX_CREW_COOLDOWN_MULTIPLIER - 1);
}

export function getReactorCooldownMultiplier(ship: ShipState): number {
  if (!ship.subsystems) return 1;
  const health = clamp(ship.subsystems.reactor.health, 0, 1);
  return 1 + (1 - health) * (MAX_REACTOR_COOLDOWN_MULTIPLIER - 1);
}

/**
 * Checks for catastrophic reactor detonation when reactor == 0 and a deep
 * railgun/AP hit strikes Port Mid (2) or Starboard Mid (6).
 */
export function checkReactorDetonation(
  ship: ShipState,
  isDeepPenWeapon: boolean,
  sectorIndex: ArmorSectorIndex,
  rngValue: number,
): boolean {
  if (!ship.subsystems || ship.reactorDetonated) return false;
  if (ship.subsystems.reactor.health > 0) return false;
  if (!isDeepPenWeapon) return false;
  if (sectorIndex !== 2 && sectorIndex !== 6) return false;
  if (rngValue < REACTOR_DETONATION_CHANCE) {
    ship.reactorDetonated = true;
    return true;
  }
  return false;
}

function toRatioByte(ratio: number): number {
  return Math.round(clamp(ratio, 0, 1) * 255) & 0xff;
}

/**
 * Packs 8 sector armor ratios + 5 subsystem ratios as Uint8 (0..255) into
 * 4 consecutive Uint32 words starting at wordOffset (16 bytes/ship).
 */
export function packShipRatios(
  ship: ShipState,
  targetUint32: Uint32Array,
  wordOffset: number,
): void {
  const sectors = ship.armorSectors;
  const maxSectors = ship.armorSectorsMax;
  let b0: number;
  let b1: number;
  let b2: number;
  let b3: number;
  let b4: number;
  let b5: number;
  let b6: number;
  let b7: number;

  if (ship.armorSectorCount === 8 && sectors && maxSectors) {
    b0 = toRatioByte(maxSectors[0] > 0 ? sectors[0] / maxSectors[0] : 0);
    b1 = toRatioByte(maxSectors[1] > 0 ? sectors[1] / maxSectors[1] : 0);
    b2 = toRatioByte(maxSectors[2] > 0 ? sectors[2] / maxSectors[2] : 0);
    b3 = toRatioByte(maxSectors[3] > 0 ? sectors[3] / maxSectors[3] : 0);
    b4 = toRatioByte(maxSectors[4] > 0 ? sectors[4] / maxSectors[4] : 0);
    b5 = toRatioByte(maxSectors[5] > 0 ? sectors[5] / maxSectors[5] : 0);
    b6 = toRatioByte(maxSectors[6] > 0 ? sectors[6] / maxSectors[6] : 0);
    b7 = toRatioByte(maxSectors[7] > 0 ? sectors[7] / maxSectors[7] : 0);
  } else {
    const agg = toRatioByte(ship.armorMax > 0 ? ship.armorCurrent / ship.armorMax : 0);
    b0 = agg;
    b1 = agg;
    b2 = agg;
    b3 = agg;
    b4 = agg;
    b5 = agg;
    b6 = agg;
    b7 = agg;
  }

  targetUint32[wordOffset] = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
  targetUint32[wordOffset + 1] = (b4 | (b5 << 8) | (b6 << 16) | (b7 << 24)) >>> 0;

  const subs = ship.subsystems;
  if (subs) {
    const s0 = toRatioByte(subs.reactor.health);
    const s1 = toRatioByte(subs.crew.health);
    const s2 = toRatioByte(subs.mainEngines.health);
    const s3 = toRatioByte(subs.thrusters.health);
    const s4 = toRatioByte(subs.shieldDeflectors.health);
    targetUint32[wordOffset + 2] = (s0 | (s1 << 8) | (s2 << 16) | (s3 << 24)) >>> 0;
    targetUint32[wordOffset + 3] = s4 >>> 0;
  } else {
    targetUint32[wordOffset + 2] = 0xffffffff;
    targetUint32[wordOffset + 3] = 0xff;
  }
}

/**
 * Unpacks 8 sector armor ratios (indices 0..7) + 5 subsystem ratios (indices 8..12)
 * from 4 consecutive Uint32 words starting at wordOffset into out13 (0..1).
 */
export function unpackShipRatios(
  sourceUint32: Uint32Array,
  wordOffset: number,
  out13: Float32Array | number[],
): void {
  const w0 = sourceUint32[wordOffset];
  const w1 = sourceUint32[wordOffset + 1];
  const w2 = sourceUint32[wordOffset + 2];
  const w3 = sourceUint32[wordOffset + 3];
  const inv255 = 1 / 255;

  out13[0] = (w0 & 0xff) * inv255;
  out13[1] = ((w0 >>> 8) & 0xff) * inv255;
  out13[2] = ((w0 >>> 16) & 0xff) * inv255;
  out13[3] = ((w0 >>> 24) & 0xff) * inv255;
  out13[4] = (w1 & 0xff) * inv255;
  out13[5] = ((w1 >>> 8) & 0xff) * inv255;
  out13[6] = ((w1 >>> 16) & 0xff) * inv255;
  out13[7] = ((w1 >>> 24) & 0xff) * inv255;
  out13[8] = (w2 & 0xff) * inv255;
  out13[9] = ((w2 >>> 8) & 0xff) * inv255;
  out13[10] = ((w2 >>> 16) & 0xff) * inv255;
  out13[11] = ((w2 >>> 24) & 0xff) * inv255;
  out13[12] = (w3 & 0xff) * inv255;
}

export const SHIELD_COLLAPSE_CAPITAL_S = 6;
export const SHIELD_COLLAPSE_CORVETTE_S = 3;
export const SHIELD_COLLAPSE_SMALL_S = 2;

/** Base shield-offline window after a collapse, keyed on hull class. */
export function shieldCollapseDuration(ship: ShipState): number {
  if (ship.hullClass === "scout" || ship.hullClass === "strike_craft")
    return SHIELD_COLLAPSE_SMALL_S;
  if (ship.hullClass === "corvette") return SHIELD_COLLAPSE_CORVETTE_S;
  return SHIELD_COLLAPSE_CAPITAL_S;
}

/** Starts the offline window when shields went from >0 to <=0. Damaged deflectors lengthen it. */
export function noteShieldCollapse(ship: ShipState, shieldBefore: number): void {
  if (shieldBefore <= 0 || ship.shieldCurrent > 0) return;
  ship.shieldCurrent = 0;
  const health = ship.subsystems ? clamp(ship.subsystems.shieldDeflectors.health, 0, 1) : 1;
  ship.shieldOfflineTimer = shieldCollapseDuration(ship) * (1 + (1 - health));
}

/** Shields may regenerate only with a live reactor and no active collapse window. */
export function canRegenShield(ship: ShipState): boolean {
  if ((ship.shieldOfflineTimer ?? 0) > 0) return false;
  return !ship.subsystems || ship.subsystems.reactor.health > 0;
}
