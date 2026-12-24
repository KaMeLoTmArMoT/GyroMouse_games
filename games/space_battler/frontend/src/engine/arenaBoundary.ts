import type { ShipState, Vector2 } from "../types/combat";
import { noteShieldCollapse } from "./damageModel";
import { inMountArc } from "./fireControl";
import { limitVelocity } from "./flightBehaviors";
import { clamp, normalizeAngle, vecAdd, vecDot, vecScale, vecSub } from "./math2d";
import { type NavigationContext, navigationContext } from "./navigationContext";
import { isCapitalShip, shieldEnvelopeRadius } from "./shieldGeometry";
import { HULL_PROFILES } from "./shipProfiles";

export const DEFAULT_ARENA_RADIUS = 7000;
export let ARENA_RADIUS = DEFAULT_ARENA_RADIUS;
// Legacy telemetry/configuration marker only: no force or speed clamp acts at this radius.
export let ARENA_HARD_PULL_RADIUS = DEFAULT_ARENA_RADIUS * (22 / 19);
export const RADIATION_SHIELD_DECAY = 0.1;
export const RADIATION_HULL_DPS = 30;
export const BATTLE_ROYALE_SHRINK_DELAY_S = 75;
const BATTLE_ROYALE_SHRINK_DURATION_S = 150;

export function configureArena(radius: number, hazardMarker = radius * (22 / 19)): void {
  ARENA_RADIUS = radius;
  ARENA_HARD_PULL_RADIUS = hazardMarker;
}

export function activeArenaRadius(timeElapsed: number): number {
  if (timeElapsed <= BATTLE_ROYALE_SHRINK_DELAY_S) return ARENA_RADIUS;
  const floor = Math.max(450, ARENA_RADIUS * 0.25);
  if (ARENA_RADIUS <= floor) return ARENA_RADIUS;
  const shrinkRate = (ARENA_RADIUS - floor) / BATTLE_ROYALE_SHRINK_DURATION_S;
  return Math.max(floor, ARENA_RADIUS - shrinkRate * (timeElapsed - BATTLE_ROYALE_SHRINK_DELAY_S));
}

function radiationIntensityXY(x: number, y: number, safeRadius = ARENA_RADIUS): number {
  if (x * x + y * y <= safeRadius * safeRadius) return 0;
  const excessDist = Math.hypot(x, y) - safeRadius;
  return excessDist > 0 ? 1 + (excessDist / (safeRadius * 0.15)) ** 2 : 0;
}

/** At 15% of arena radius beyond the edge, both rates double; depth has no hard cutoff. */
export function radiationIntensity(pos: Vector2, safeRadius = ARENA_RADIUS): number {
  return radiationIntensityXY(pos[0], pos[1], safeRadius);
}

/** Environmental exposure bypasses armor only after shields collapse, including mid-step. */
export function applyArenaRadiation(ship: ShipState, dt: number, safeRadius = ARENA_RADIUS): void {
  if (!ship.isAlive || ship.isDocked || ship.isDebris || dt <= 0) return;
  const intensity = radiationIntensity(ship.pos, safeRadius);
  if (intensity === 0) return;
  const shieldDps = ship.shieldMax * RADIATION_SHIELD_DECAY * intensity;
  const shieldedTime = shieldDps > 0 ? Math.min(dt, ship.shieldCurrent / shieldDps) : 0;
  const shieldBefore = ship.shieldCurrent;
  ship.shieldCurrent = Math.max(0, shieldBefore - shieldDps * dt);
  noteShieldCollapse(ship, shieldBefore);
  ship.hullCurrent = Math.max(
    0,
    ship.hullCurrent - RADIATION_HULL_DPS * intensity * (dt - shieldedTime),
  );
  ship.shieldDelayTimer =
    ship.shieldRechargeDelay ?? HULL_PROFILES[ship.hullClass].shieldRechargeDelay;
}

export function arenaAnticipation(distance: number, safeRadius = ARENA_RADIUS): number {
  const width = safeRadius * 0.25;
  const t = clamp((distance - (safeRadius - width)) / width, 0, 1);
  return t * t * (3 - 2 * t);
}

interface PrecomputedThreatTurret {
  mountX: number;
  mountY: number;
  rangeSq: number;
  shieldDps: number;
  hullDps: number;
  circular: boolean;
}

interface CachedEnemyThreat {
  enemy: ShipState;
  posX: number;
  posY: number;
  velX: number;
  velY: number;
  speed: number;
  enemyEnvelope: number;
  maxTurretReach: number;
  capital: boolean;
  turretCount: number;
  turrets: PrecomputedThreatTurret[];
}

interface ReturnThreat {
  cached: CachedEnemyThreat;
  reach: number;
  clearanceSq: number;
  pathDistSq: number;
}

interface TickThreatCache {
  epoch: number;
  byShip: Map<ShipState, CachedEnemyThreat>;
  entries: CachedEnemyThreat[];
}

const MAX_RETURN_THREATS = 16;

const RETURN_HEADING_OFFSETS = [Math.PI / 6, -Math.PI / 6, Math.PI / 3, -Math.PI / 3] as const;

const tickThreatCaches = new WeakMap<NavigationContext, TickThreatCache>();
const cachedThreatPool: CachedEnemyThreat[] = [];
const returnThreatPool: ReturnThreat[] = [];
const returnThreatsScratch: ReturnThreat[] = [];
const legThreatsScratch: ReturnThreat[] = [];
const legEndScratch: Vector2 = [0, 0];
const pointScratch: Vector2 = [0, 0];
const routeLegsScratch: Array<{
  start: Vector2;
  velocity: Vector2;
  duration: number;
  speed: number;
}> = [
  { start: [0, 0], velocity: [0, 0], duration: 0, speed: 0 },
  { start: [0, 0], velocity: [0, 0], duration: 0, speed: 0 },
  { start: [0, 0], velocity: [0, 0], duration: 0, speed: 0 },
  { start: [0, 0], velocity: [0, 0], duration: 0, speed: 0 },
];

function buildCachedEnemyThreat(enemy: ShipState): CachedEnemyThreat {
  const enemyEnvelope = shieldEnvelopeRadius(enemy);
  const capital = isCapitalShip(enemy);
  const turrets = enemy.turrets;
  let maxTurretReach = 0;
  for (let t = 0; t < turrets.length; t++) {
    const turret = turrets[t];
    const ox = turret.offset[0];
    const oy = turret.offset[1];
    const r = Math.hypot(ox, oy) + turret.weapon.range + (turret.weapon.flak?.blastRadius ?? 0);
    if (r > maxTurretReach) maxTurretReach = r;
  }
  const speed = Math.hypot(enemy.velocity[0], enemy.velocity[1]);
  const cosH = Math.cos(enemy.heading);
  const sinH = Math.sin(enemy.heading);
  let entry = cachedThreatPool.pop();
  if (entry) {
    entry.enemy = enemy;
    entry.posX = enemy.pos[0];
    entry.posY = enemy.pos[1];
    entry.velX = enemy.velocity[0];
    entry.velY = enemy.velocity[1];
    entry.speed = speed;
    entry.enemyEnvelope = enemyEnvelope;
    entry.maxTurretReach = maxTurretReach;
    entry.capital = capital;
    entry.turretCount = turrets.length;
  } else {
    entry = {
      enemy,
      posX: enemy.pos[0],
      posY: enemy.pos[1],
      velX: enemy.velocity[0],
      velY: enemy.velocity[1],
      speed,
      enemyEnvelope,
      maxTurretReach,
      capital,
      turretCount: turrets.length,
      turrets: [],
    };
  }
  for (let t = 0; t < turrets.length; t++) {
    const turret = turrets[t];
    const ox = turret.offset[0];
    const oy = turret.offset[1];
    const mountX = enemy.pos[0] + (ox * cosH - oy * sinH);
    const mountY = enemy.pos[1] + (ox * sinH + oy * cosH);
    const range = turret.weapon.range + (turret.weapon.flak?.blastRadius ?? 0);
    const dps = turret.weapon.damage / (turret.weapon.cooldown || 1);
    const circular = turret.baseArc[1] - turret.baseArc[0] >= Math.PI * 2 - 1e-6;
    const pre = entry.turrets[t];
    if (pre) {
      pre.mountX = mountX;
      pre.mountY = mountY;
      pre.rangeSq = range * range;
      pre.shieldDps = dps * turret.weapon.shieldMultiplier;
      pre.hullDps = dps * turret.weapon.hullMultiplier;
      pre.circular = circular;
    } else {
      entry.turrets.push({
        mountX,
        mountY,
        rangeSq: range * range,
        shieldDps: dps * turret.weapon.shieldMultiplier,
        hullDps: dps * turret.weapon.hullMultiplier,
        circular,
      });
    }
  }
  return entry;
}

function getTickThreatCache(navCtx: NavigationContext): TickThreatCache {
  let cache = tickThreatCaches.get(navCtx);
  if (!cache) {
    cache = { epoch: navCtx.tickEpoch, byShip: new Map(), entries: [] };
    tickThreatCaches.set(navCtx, cache);
  } else if (cache.epoch !== navCtx.tickEpoch) {
    cache.epoch = navCtx.tickEpoch;
    cache.byShip.clear();
    for (let i = 0; i < cache.entries.length; i++) {
      cachedThreatPool.push(cache.entries[i]);
    }
    cache.entries.length = 0;
  }
  return cache;
}

function getCachedThreat(
  enemy: ShipState,
  tickCache: TickThreatCache | undefined,
): CachedEnemyThreat {
  if (!tickCache) return buildCachedEnemyThreat(enemy);
  let cached = tickCache.byShip.get(enemy);
  if (!cached) {
    cached = buildCachedEnemyThreat(enemy);
    tickCache.byShip.set(enemy, cached);
    tickCache.entries.push(cached);
  }
  return cached;
}

function considerReturnThreat(
  returnThreats: ReturnThreat[],
  cached: CachedEnemyThreat,
  shipRadius: number,
  px: number,
  py: number,
  midX: number,
  midY: number,
  maxRouteLength: number,
  maxRouteTime: number,
): void {
  const clearance = cached.enemyEnvelope + shipRadius;
  const reach = cached.capital ? Math.max(clearance, cached.maxTurretReach) : cached.maxTurretReach;
  const cullBound = maxRouteLength + reach + cached.speed * maxRouteTime + 1;
  const edx = cached.posX - px;
  const edy = cached.posY - py;
  if (edx * edx + edy * edy > cullBound * cullBound) return;
  const clearanceSq = clearance * clearance;
  const pdx = cached.posX - midX;
  const pdy = cached.posY - midY;
  const pathDistSq = pdx * pdx + pdy * pdy;
  if (returnThreats.length < MAX_RETURN_THREATS) {
    let entry = returnThreatPool.pop();
    if (entry) {
      entry.cached = cached;
      entry.reach = reach;
      entry.clearanceSq = clearanceSq;
      entry.pathDistSq = pathDistSq;
    } else {
      entry = { cached, reach, clearanceSq, pathDistSq };
    }
    returnThreats.push(entry);
    return;
  }
  let worstIdx = 0;
  let worst = returnThreats[0];
  for (let i = 1; i < returnThreats.length; i++) {
    const cur = returnThreats[i];
    if (
      worst.cached.capital !== cur.cached.capital
        ? !cur.cached.capital
        : cur.pathDistSq > worst.pathDistSq
    ) {
      worst = cur;
      worstIdx = i;
    }
  }
  const better =
    cached.capital !== worst.cached.capital ? cached.capital : pathDistSq < worst.pathDistSq;
  if (better) {
    const slot = returnThreats[worstIdx];
    slot.cached = cached;
    slot.reach = reach;
    slot.clearanceSq = clearanceSq;
    slot.pathDistSq = pathDistSq;
  }
}

function activeShrinkRate(safeRadius: number): number {
  const floor = Math.max(450, ARENA_RADIUS * 0.25);
  if (ARENA_RADIUS <= floor || safeRadius >= ARENA_RADIUS || safeRadius <= floor) return 0;
  return (ARENA_RADIUS - floor) / BATTLE_ROYALE_SHRINK_DURATION_S;
}

/** Compare a skirting leg followed by an inward return, including turning exposure. */
function returnRouteCost(
  ship: ShipState,
  heading: number,
  threats: ReturnThreat[],
  maxCost = Infinity,
  safeRadius = ARENA_RADIUS,
) {
  const posX = ship.pos[0];
  const posY = ship.pos[1];
  const distance = Math.hypot(posX, posY);
  const inwardX = -posX / distance;
  const inwardY = -posY / distance;
  const dirX = Math.cos(heading);
  const dirY = Math.sin(heading);
  const shrinkRate = activeShrinkRate(safeRadius);
  const actualInwardSpeed = (dirX * inwardX + dirY * inwardY) * ship.maxSpeed;
  if (actualInwardSpeed <= shrinkRate + 1) {
    return { cost: Infinity, damage: Infinity, radiationDamage: Infinity };
  }
  const inwardSpeed = actualInwardSpeed - shrinkRate;
  const turnTime = Math.abs(normalizeAngle(heading - ship.heading)) / Math.max(ship.turnRate, 0.01);
  const travelTime = Math.max((distance - safeRadius + ship.size * 2) / inwardSpeed, 1);
  const travelDistance = ship.maxSpeed * travelTime;
  const endX = posX + dirX * travelDistance;
  const endY = posY + dirY * travelDistance;
  const endDistance = Math.hypot(endX, endY);
  const returnTime = Math.max(0, endDistance - safeRadius + ship.size * 2) / ship.maxSpeed;
  const returnScale = -1 / Math.max(endDistance, 1);
  const returnDirX = endX * returnScale;
  const returnDirY = endY * returnScale;
  const returnTurn =
    returnTime > 0
      ? Math.abs(normalizeAngle(Math.atan2(returnDirY, returnDirX) - heading)) /
        Math.max(ship.turnRate, 0.01)
      : 0;
  const duration = turnTime + travelTime + returnTurn + returnTime;
  const durationCost = duration * 0.01;
  const hull = Math.max(1, ship.hullCurrent);
  if (durationCost >= maxCost) return { cost: durationCost, damage: 0, radiationDamage: 0 };
  let shields = ship.shieldCurrent;
  let radiationShields = shields;
  let radiationDamage = 0;
  let damage = 0;
  let elapsed = 0;
  legEndScratch[0] = endX;
  legEndScratch[1] = endY;
  const legs = routeLegsScratch;
  legs[0].start = ship.pos;
  legs[0].velocity[0] = 0;
  legs[0].velocity[1] = 0;
  legs[0].duration = turnTime;
  legs[0].speed = 0;
  legs[1].start = ship.pos;
  legs[1].velocity[0] = dirX * ship.maxSpeed;
  legs[1].velocity[1] = dirY * ship.maxSpeed;
  legs[1].duration = travelTime;
  legs[1].speed = ship.maxSpeed;
  legs[2].start = legEndScratch;
  legs[2].velocity[0] = 0;
  legs[2].velocity[1] = 0;
  legs[2].duration = returnTurn;
  legs[2].speed = 0;
  legs[3].start = legEndScratch;
  legs[3].velocity[0] = returnDirX * ship.maxSpeed;
  legs[3].velocity[1] = returnDirY * ship.maxSpeed;
  legs[3].duration = returnTime;
  legs[3].speed = ship.maxSpeed;
  const radShieldCoeff = ship.shieldMax * RADIATION_SHIELD_DECAY;
  route: for (let legIndex = 0; legIndex < legs.length; legIndex++) {
    const leg = legs[legIndex];
    if (leg.duration <= 0) continue;
    const samples = 8;
    const step = leg.duration / samples;
    const halfTime = leg.duration * 0.5;
    const legStartX = leg.start[0];
    const legStartY = leg.start[1];
    const legVelX = leg.velocity[0];
    const legVelY = leg.velocity[1];
    const centerX = legStartX + legVelX * halfTime;
    const centerY = legStartY + legVelY * halfTime;
    const routeRadius = Math.hypot(legVelX, legVelY) * halfTime;
    const midTime = elapsed + halfTime;
    // Both swept segments fit in midpoint circles; include mount offsets and contact reach.
    const legThreats = legThreatsScratch;
    legThreats.length = 0;
    for (let i = 0; i < threats.length; i++) {
      const threat = threats[i];
      const { cached, reach } = threat;
      const bound = routeRadius + cached.speed * halfTime + reach;
      const cdx = centerX - (cached.posX + cached.velX * midTime);
      const cdy = centerY - (cached.posY + cached.velY * midTime);
      if (cdx * cdx + cdy * cdy <= bound * bound) {
        legThreats.push(threat);
      }
    }
    const legThreatCount = legThreats.length;
    for (let sample = 1; sample <= samples; sample++) {
      const localTime = step * (sample - 0.5);
      const time = elapsed + localTime;
      const sampleX = legStartX + legVelX * localTime;
      const sampleY = legStartY + legVelY * localTime;
      const intensity = radiationIntensityXY(sampleX, sampleY, safeRadius);
      if (intensity > 0) {
        const shieldDps = radShieldCoeff * intensity;
        const radHullStep = RADIATION_HULL_DPS * intensity;
        const radiationShieldedTime =
          shieldDps > 0 ? Math.min(step, radiationShields / shieldDps) : 0;
        radiationShields = Math.max(0, radiationShields - shieldDps * step);
        radiationDamage += radHullStep * (step - radiationShieldedTime);
        const shieldedTime = shieldDps > 0 ? Math.min(step, shields / shieldDps) : 0;
        shields = Math.max(0, shields - shieldDps * step);
        damage += radHullStep * (step - shieldedTime);
      }
      for (let ti = 0; ti < legThreatCount; ti++) {
        const { cached, clearanceSq } = legThreats[ti];
        const {
          enemy,
          posX: epx,
          posY: epy,
          velX: evx,
          velY: evy,
          capital,
          turretCount,
          turrets,
        } = cached;
        const driftX = evx * time;
        const driftY = evy * time;
        // Hull/shield contact can kill light craft outright, regardless of the current gun arc.
        if (capital) {
          const cdx = sampleX - (epx + driftX);
          const cdy = sampleY - (epy + driftY);
          if (cdx * cdx + cdy * cdy < clearanceSq) damage += ship.hullMax * step;
        }
        const pointX = sampleX - driftX;
        const pointY = sampleY - driftY;
        pointScratch[0] = pointX;
        pointScratch[1] = pointY;
        for (let t = 0; t < turretCount; t++) {
          const turret = turrets[t];
          if (turret.shieldDps + turret.hullDps === 0) continue;
          const mdx = pointX - turret.mountX;
          const mdy = pointY - turret.mountY;
          if (mdx * mdx + mdy * mdy > turret.rangeSq) continue;
          if (!turret.circular && !inMountArc(enemy, enemy.turrets[t], pointScratch)) continue;
          // Zero-cooldown defense lasers specify continuous DPS; flak uses its real cadence.
          const shieldDamage = turret.shieldDps * step;
          const absorbed = Math.min(shields, shieldDamage);
          shields -= absorbed;
          damage += turret.hullDps * step * (shieldDamage > 0 ? 1 - absorbed / shieldDamage : 1);
        }
      }
      // Costs only increase. Rejected alternatives need no complete damage/radiation totals.
      if (damage / hull + durationCost >= maxCost) break route;
    }
    elapsed += leg.duration;
  }
  // A small path-length cost keeps the direct route preferable when both routes are safe.
  return {
    cost: damage / hull + durationCost,
    damage,
    radiationDamage,
  };
}

/** Threat timestamps are simulation time, so the roll is stable within each five-second window. */
function desperateBreakthrough(ship: ShipState): boolean {
  let seed = 2166136261;
  for (const char of `${ship.id}:${Math.floor((ship.lastThreatTime ?? 0) / 5)}`)
    seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return (seed >>> 0) % 100 < 5;
}

function stableEdgeSide(ship: ShipState, tangent: Vector2): number {
  const velTangent = vecDot(ship.velocity, tangent);
  if (Math.abs(velTangent) > ship.maxSpeed * 0.05) return Math.sign(velTangent);
  const angularVel = ship.angularVelocity ?? 0;
  if (Math.abs(angularVel) > 1e-3) return Math.sign(angularVel);
  return 1;
}

/** Desired thrust only. Actual momentum is changed exclusively by ordinary ship thrusters. */
export function arenaVelocity(
  ship: ShipState,
  desired: Vector2,
  ships: ShipState[] = [],
  safeRadius = ARENA_RADIUS,
): Vector2 {
  const px = ship.pos[0];
  const py = ship.pos[1];
  const innerRadius = safeRadius * 0.75;
  if (ship.maxSpeed <= 0 || px * px + py * py <= innerRadius * innerRadius) return desired;
  const distance = Math.hypot(px, py);
  const anticipation = arenaAnticipation(distance, safeRadius);
  if (anticipation === 0) return desired;
  const outward = vecScale(ship.pos, 1 / distance);
  const radial = vecDot(desired, outward);
  const outwardMotion = Math.max(0, vecDot(ship.velocity, outward));
  if (distance <= safeRadius) {
    const shrinkRate = activeShrinkRate(safeRadius);
    if (shrinkRate === 0 && radial <= 0 && outwardMotion === 0) return desired;
    const inwardFloor = anticipation * anticipation * (ship.maxSpeed * 0.45 + shrinkRate);
    if (radial <= -inwardFloor && outwardMotion === 0) return desired;
    const tangent: Vector2 = [-outward[1], outward[0]];
    const side = stableEdgeSide(ship, tangent);
    const inwardPull = Math.max(0, inwardFloor + Math.min(0, radial));
    const outwardCancel = anticipation * (Math.max(0, radial) + outwardMotion * 0.5) + inwardPull;
    const tangentialSlide =
      side * anticipation * Math.max(0, radial) * 0.5 * (1 - anticipation * 0.5);
    return limitVelocity(
      vecAdd(vecSub(desired, vecScale(outward, outwardCancel)), vecScale(tangent, tangentialSlide)),
      ship.maxSpeed,
    );
  }
  const inwardHeading = Math.atan2(-py, -px);
  let heading = inwardHeading;
  const returnThreats = returnThreatsScratch;
  for (let i = 0; i < returnThreats.length; i++) returnThreatPool.push(returnThreats[i]);
  returnThreats.length = 0;
  const shipRadius = shieldEnvelopeRadius(ship);
  const maxTurn = Math.PI / Math.max(ship.turnRate, 0.01);
  const maxTravelTime = Math.max(
    (distance - safeRadius + ship.size * 2) / (ship.maxSpeed * 0.5),
    1,
  );
  const maxEndDist = distance + ship.maxSpeed * maxTravelTime;
  const maxReturnTime = Math.max(0, maxEndDist - safeRadius + ship.size * 2) / ship.maxSpeed;
  const maxRouteTime = maxTurn + maxTravelTime + maxTurn + maxReturnTime;
  const maxRouteLength = ship.maxSpeed * (maxTravelTime + maxReturnTime);
  const navCtx = navigationContext(ships);
  const enemies = navCtx?.teamEnemies.get(ship.team) ?? ships;
  const tickCache = navCtx ? getTickThreatCache(navCtx) : undefined;
  const grid = navCtx?.separationGrid.ships === ships ? navCtx.separationGrid : undefined;
  const halfDist = Math.max(0, distance - safeRadius + ship.size * 2) * 0.5;
  const midX = px - (px / distance) * halfDist;
  const midY = py - (py / distance) * halfDist;
  let hasLivingEnemy = false;
  if (grid && enemies.length > 32) {
    hasLivingEnemy = enemies.length > 0;
    const capitals = navCtx?.teamEnemyCapitals.get(ship.team);
    if (capitals) {
      for (let i = 0; i < capitals.length; i++) {
        const enemy = capitals[i];
        if (!enemy.isAlive || enemy.isDocked || enemy.isDebris || enemy.team === ship.team)
          continue;
        considerReturnThreat(
          returnThreats,
          getCachedThreat(enemy, tickCache),
          shipRadius,
          px,
          py,
          midX,
          midY,
          maxRouteLength,
          maxRouteTime,
        );
      }
    }
    grid.queryCoords(midX, midY, halfDist + 1000);
    for (let i = grid.nextIndex(0); i < ships.length; i = grid.nextIndex(i + 1)) {
      const enemy = ships[i];
      if (!enemy.isAlive || enemy.isDocked || enemy.isDebris || enemy.team === ship.team) continue;
      if (capitals && isCapitalShip(enemy)) continue;
      considerReturnThreat(
        returnThreats,
        getCachedThreat(enemy, tickCache),
        shipRadius,
        px,
        py,
        midX,
        midY,
        maxRouteLength,
        maxRouteTime,
      );
    }
  } else {
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (!enemy.isAlive || enemy.isDocked || enemy.isDebris || enemy.team === ship.team) continue;
      hasLivingEnemy = true;
      considerReturnThreat(
        returnThreats,
        getCachedThreat(enemy, tickCache),
        shipRadius,
        px,
        py,
        midX,
        midY,
        maxRouteLength,
        maxRouteTime,
      );
    }
  }
  if (!hasLivingEnemy)
    return [Math.cos(heading) * ship.maxSpeed, Math.sin(heading) * ship.maxSpeed];
  const direct = returnRouteCost(ship, heading, returnThreats, Infinity, safeRadius);
  let best = direct;
  for (let i = 0; i < RETURN_HEADING_OFFSETS.length; i++) {
    const candidate = inwardHeading + RETURN_HEADING_OFFSETS[i];
    const route = returnRouteCost(ship, candidate, returnThreats, best.cost, safeRadius);
    if (route.cost < best.cost) {
      heading = candidate;
      best = route;
    }
  }
  if (
    best.radiationDamage >= ship.hullCurrent * 0.95 ||
    (direct.damage >= ship.hullCurrent &&
      best.damage >= ship.hullCurrent &&
      desperateBreakthrough(ship))
  )
    heading = inwardHeading;
  return [Math.cos(heading) * ship.maxSpeed, Math.sin(heading) * ship.maxSpeed];
}
