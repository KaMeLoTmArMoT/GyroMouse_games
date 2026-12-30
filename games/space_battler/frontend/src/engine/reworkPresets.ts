import type { ShipState } from "../types/combat";
import { activeArenaRadius, ARENA_RADIUS } from "./arenaBoundary";
import { storeCarrierAuxiliaries } from "./carrierHangar";
import { shieldEnvelopeRadius } from "./shieldGeometry";
import {
  createAlienNoseSniperGiant,
  createCarrier,
  createCorvette,
  createCruiser,
  createFrigate,
  createHumanBroadsideGiant,
  createMosquito,
  createTender,
  createTorpedoBomber,
} from "./reworkProfiles";

export const REWORK_PRESETS = [
  "giant_vs_giant",
  "giant_vs_100_mosquitoes",
  "giant_vs_200_mosquitoes",
  "giant_vs_20_bombers",
  "giant_vs_mixed_strike",
  "alien_vs_100_mosquitoes",
  "alien_vs_200_mosquitoes",
  "alien_vs_20_bombers",
  "alien_vs_mixed_strike",
  "cruiser_vs_cruiser",
  "cruisers_vs_frigates",
  "fleet_line_battle",
  "frigate_vs_frigate",
  "frigates_vs_corvettes",
  "giant_frigate_vs_giant_frigate",
  "corvette_vs_corvette",
  "corvettes_vs_80_mosquitoes",
  "corvettes_vs_16_bombers",
  "giant_escort_vs_mixed_strike",
  "mosquito_vs_mosquito",
  "mosquito_warp_waves",
  "bomber_vs_bomber",
  "mixed_strike_vs_mixed_strike",
  "fleet_vs_fleet",
  "carrier_vs_carrier",
  "giant_tender_vs_mixed_strike",
  "capital_warp_waves",
  "dreadnought_armada_vs_carrier_swarm",
  "alien_siege_vs_human_relief_waves",
  "twin_carrier_taskforce_vs_mosquito_tempest",
  "drill_cruiser_frigate_2_3",
] as const;

export type ReworkPresetId = (typeof REWORK_PRESETS)[number];

export interface PendingWarpWave {
  x: number;
  y: number;
  radius: number;
  timeRemainingS: number;
  team: 0 | 1;
  count: number;
  label: string;
}

export interface ReworkReinforcements {
  intervalS: number;
  waves: number;
  perSide: number;
  teams?: ReadonlyArray<0 | 1>;
  spawn: (wave: number, team: 0 | 1, seed: number, arenaRadius?: number) => ShipState[];
  previewZone?: (
    wave: number,
    team: 0 | 1,
    seed: number,
    arenaRadius?: number,
  ) => { x: number; y: number; radius: number };
}

export interface ReworkPreset {
  id: ReworkPresetId;
  reinforcements?: ReworkReinforcements;
}

const REPULSOR_ZONE = 20;

function minClearDist(a: ShipState, b: ShipState, pad = 20): number {
  return shieldEnvelopeRadius(a) + shieldEnvelopeRadius(b) + REPULSOR_ZONE + pad;
}

function spawnMosquitoRings(
  ships: ShipState[],
  team: number,
  count: number,
  rings: readonly number[],
  jitter: number,
  rng: () => number,
): void {
  let spawned = 0;
  for (let r = 0; r < rings.length && spawned < count; r++) {
    const ringCount = rings[r];
    const baseRadius = 1500 + r * 420;
    const phaseOffset = rng() * Math.PI * 2;
    for (let i = 0; i < ringCount && spawned < count; i++) {
      const angle = phaseOffset + (i / ringCount) * Math.PI * 2 + (rng() - 0.5) * jitter;
      const radius = baseRadius + (rng() - 0.5) * 140;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      const heading = Math.atan2(-y, -x);
      const piloted = i % 2 === 0;
      ships.push(createMosquito(team, [x, y], heading, `mosquito_${spawned}`, piloted));
      spawned++;
    }
  }
}

function spawnBomberArc(
  ships: ShipState[],
  team: number,
  count: number,
  originX: number,
  rng: () => number,
): void {
  const arcSpan = Math.PI * 0.72;
  const baseRadius = 2400;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const angle = -arcSpan * 0.5 + t * arcSpan + (rng() - 0.5) * 0.04;
    const radius = baseRadius + (rng() - 0.5) * 180;
    const x = originX + Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    const heading = Math.atan2(-y, originX - x);
    ships.push(createTorpedoBomber(team, [x, y], heading, `bomber_${i}`));
  }
}

function spawnMixedStrike(
  ships: ShipState[],
  team: number,
  mosquitoes: number,
  bombers: number,
  rng: () => number,
): void {
  const mosqRings = 3;
  let spawnedM = 0;
  for (let r = 0; r < mosqRings && spawnedM < mosquitoes; r++) {
    const remaining = mosquitoes - spawnedM;
    const ringsLeft = mosqRings - r;
    const ringCount = Math.ceil(remaining / ringsLeft);
    const baseRadius = 1520 + r * 260;
    const phaseOffset = rng() * Math.PI * 2;
    for (let i = 0; i < ringCount && spawnedM < mosquitoes; i++) {
      const angle = phaseOffset + (i / ringCount) * Math.PI * 2 + (rng() - 0.5) * 0.08;
      const radius = baseRadius + (rng() - 0.5) * 100;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      const heading = Math.atan2(-y, -x);
      const piloted = spawnedM % 2 === 0;
      ships.push(createMosquito(team, [x, y], heading, `mosquito_${spawnedM}`, piloted));
      spawnedM++;
    }
  }

  const bomberPhase = rng() * Math.PI * 2;
  for (let i = 0; i < bombers; i++) {
    const angle = bomberPhase + (i / bombers) * Math.PI * 2 + (rng() - 0.5) * 0.06;
    const radius = 2300 + (rng() - 0.5) * 320;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    const heading = Math.atan2(-y, -x);
    ships.push(createTorpedoBomber(team, [x, y], heading, `bomber_${i}`));
  }
}

function spawnMirroredGrid(
  ships: ShipState[],
  countPerTeam: number,
  cols: number,
  centerOffsetX: number,
  colSpacing: number,
  rowSpacing: number,
  jitter: number,
  rng: () => number,
  createShip: (team: number, pos: [number, number], heading: number, index: number) => ShipState,
  groups = 1,
): void {
  if (groups <= 1) {
    const rows = Math.ceil(countPerTeam / cols);
    for (let i = 0; i < countPerTeam; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const dx = col * colSpacing + (rng() - 0.5) * jitter;
      const dy = (row - (rows - 1) * 0.5) * rowSpacing + (rng() - 0.5) * jitter;
      ships.push(createShip(0, [-(centerOffsetX + dx), dy], 0, i));
      ships.push(createShip(1, [centerOffsetX + dx, dy], Math.PI, i));
    }
    return;
  }

  const groupCount = Math.min(groups, countPerTeam);
  const baseSize = Math.floor(countPerTeam / groupCount);
  const remainder = countPerTeam % groupCount;
  const groupSizes: number[] = [];
  const groupRows: number[] = [];
  for (let g = 0; g < groupCount; g++) {
    const size = baseSize + (g < remainder ? 1 : 0);
    groupSizes.push(size);
    groupRows.push(Math.ceil(size / cols));
  }

  const groupGap = rowSpacing * 2.5;
  let totalHeight = 0;
  for (let g = 0; g < groupCount; g++) {
    totalHeight += Math.max(0, groupRows[g] - 1) * rowSpacing;
    if (g > 0) totalHeight += groupGap;
  }

  let cursorY = -totalHeight * 0.5;
  let index = 0;
  for (let g = 0; g < groupCount; g++) {
    const size = groupSizes[g];
    const rows = groupRows[g];
    for (let local = 0; local < size; local++, index++) {
      const col = local % cols;
      const row = Math.floor(local / cols);
      const dx = col * colSpacing + (rng() - 0.5) * jitter;
      const dy = cursorY + row * rowSpacing + (rng() - 0.5) * jitter;
      ships.push(createShip(0, [-(centerOffsetX + dx), dy], 0, index));
      ships.push(createShip(1, [centerOffsetX + dx, dy], Math.PI, index));
    }
    cursorY += Math.max(0, rows - 1) * rowSpacing + groupGap;
  }
}

/** Small deterministic Mulberry32 PRNG returning values in [0, 1). */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(seed: number, wave: number, team: number): number {
  let h = seed >>> 0;
  h = Math.imul(h ^ (wave >>> 0), 0x9e3779b1) >>> 0;
  h = Math.imul(h ^ (team >>> 0), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}

const MOSQUITO_WARP_WAVES_PER_SIDE = 100;
const MOSQUITO_WARP_WAVES_COUNT = 4;
const MOSQUITO_WARP_WAVES_INTERVAL_S = 60;

function waveZoneFromPositions(
  positions: ReadonlyArray<{ x: number; y: number }>,
  minRadius: number,
  pad: number,
  arenaRadius?: number,
): { x: number; y: number; radius: number } {
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < positions.length; i++) {
    sx += positions[i].x;
    sy += positions[i].y;
  }
  let cx = sx / positions.length;
  let cy = sy / positions.length;
  let maxDistSq = 0;
  for (let i = 0; i < positions.length; i++) {
    const dx = positions[i].x - cx;
    const dy = positions[i].y - cy;
    const dSq = dx * dx + dy * dy;
    if (dSq > maxDistSq) maxDistSq = dSq;
  }
  let radius = Math.max(minRadius, Math.sqrt(maxDistSq) + pad);
  if (arenaRadius !== undefined) {
    if (radius >= arenaRadius) {
      radius = arenaRadius;
      cx = 0;
      cy = 0;
    } else {
      const dist = Math.hypot(cx, cy);
      const maxCenter = arenaRadius - radius;
      if (dist > maxCenter && dist > 0) {
        const scale = maxCenter / dist;
        cx *= scale;
        cy *= scale;
      }
    }
  }
  return { x: cx, y: cy, radius };
}

function computeMosquitoEdgeWavePositions(
  wave: number,
  team: 0 | 1,
  seed: number,
  arenaRadius: number = ARENA_RADIUS,
): Array<{ x: number; y: number; heading: number }> {
  const rng = createRng(hashSeed(seed, wave, team));
  const baseAngle = team === 0 ? Math.PI : 0;
  const maxRadius = Math.max(400, arenaRadius - 220);
  const positions: Array<{ x: number; y: number; heading: number }> = [];
  for (let i = 0; i < MOSQUITO_WARP_WAVES_PER_SIDE; i++) {
    const angle = baseAngle + (rng() - 0.5) * 0.55;
    const radius = Math.max(200, maxRadius - rng() * 180);
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    const heading = Math.atan2(-y, -x);
    positions.push({ x, y, heading });
  }
  return positions;
}

function spawnMosquitoEdgeWave(
  wave: number,
  team: 0 | 1,
  seed: number,
  arenaRadius: number = ARENA_RADIUS,
): ShipState[] {
  const positions = computeMosquitoEdgeWavePositions(wave, team, seed, arenaRadius);
  const ships: ShipState[] = [];
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i];
    ships.push(createMosquito(team, [p.x, p.y], p.heading, `w${wave}_t${team}_${i}`, i % 2 === 0));
  }
  return ships;
}

const CAPITAL_WARP_WAVES_PER_SIDE = 2;
const CAPITAL_WARP_WAVES_COUNT = 3;
const CAPITAL_WARP_WAVES_INTERVAL_S = 45;

function computeCapitalEdgeWavePositions(
  wave: number,
  team: 0 | 1,
  seed: number,
  arenaRadius: number = ARENA_RADIUS,
): Array<{ x: number; y: number; heading: number }> {
  const rng = createRng(hashSeed(seed, wave, team));
  const baseAngle = team === 0 ? Math.PI : 0;
  const radius = Math.max(400, arenaRadius - 520);
  const spread = 0.22;
  const positions: Array<{ x: number; y: number; heading: number }> = [];
  for (let i = 0; i < CAPITAL_WARP_WAVES_PER_SIDE; i++) {
    const angle = baseAngle + (i === 0 ? -spread : spread) + (rng() - 0.5) * 0.06;
    const r = radius - rng() * 140;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    const heading = Math.atan2(-y, -x);
    positions.push({ x, y, heading });
  }
  return positions;
}

function spawnCapitalEdgeWave(
  wave: number,
  team: 0 | 1,
  seed: number,
  arenaRadius: number = ARENA_RADIUS,
): ShipState[] {
  const positions = computeCapitalEdgeWavePositions(wave, team, seed, arenaRadius);
  const ships: ShipState[] = [];
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i];
    const id = `cw${wave}_t${team}_${i}`;
    ships.push(i === 0 ? createCruiser(team, [p.x, p.y], p.heading, id) : createFrigate(team, [p.x, p.y], p.heading, id));
  }
  return ships;
}

const HUMAN_RELIEF_WAVE_CRUISERS = 2;
const HUMAN_RELIEF_WAVE_FRIGATES = 2;
const HUMAN_RELIEF_WAVE_MOSQ = 20;
const HUMAN_RELIEF_WAVE_BOMBERS = 6;
const HUMAN_RELIEF_WAVE_PER_SIDE =
  HUMAN_RELIEF_WAVE_CRUISERS +
  HUMAN_RELIEF_WAVE_FRIGATES +
  HUMAN_RELIEF_WAVE_MOSQ +
  HUMAN_RELIEF_WAVE_BOMBERS;
const HUMAN_RELIEF_WAVES_COUNT = 3;
const HUMAN_RELIEF_WAVES_INTERVAL_S = 45;

function computeHumanReliefWavePositions(
  wave: number,
  team: 0 | 1,
  seed: number,
  arenaRadius: number = ARENA_RADIUS,
): Array<{
  x: number;
  y: number;
  heading: number;
  kind: "cruiser" | "frigate" | "mosquito" | "bomber";
}> {
  const rng = createRng(hashSeed(seed, wave, team));
  const baseAngle = Math.PI;
  const capRadius = Math.max(600, arenaRadius - 520);
  const mosqRadius = Math.max(600, arenaRadius - 280);
  const bomberRadius = Math.max(600, arenaRadius - 200);
  const positions: Array<{
    x: number;
    y: number;
    heading: number;
    kind: "cruiser" | "frigate" | "mosquito" | "bomber";
  }> = [];
  const capCount = HUMAN_RELIEF_WAVE_CRUISERS + HUMAN_RELIEF_WAVE_FRIGATES;
  for (let i = 0; i < capCount; i++) {
    const t = capCount === 1 ? 0 : i / (capCount - 1) - 0.5;
    const angle = baseAngle + t * 0.42 + (rng() - 0.5) * 0.03;
    const r = capRadius - rng() * 100;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    const kind = i < HUMAN_RELIEF_WAVE_CRUISERS ? "cruiser" : "frigate";
    positions.push({ x, y, heading: Math.atan2(-y, -x), kind });
  }
  for (let i = 0; i < HUMAN_RELIEF_WAVE_MOSQ; i++) {
    const angle = baseAngle + (rng() - 0.5) * 0.44;
    const r = mosqRadius - rng() * 180;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    positions.push({ x, y, heading: Math.atan2(-y, -x), kind: "mosquito" });
  }
  for (let i = 0; i < HUMAN_RELIEF_WAVE_BOMBERS; i++) {
    const t = i / (HUMAN_RELIEF_WAVE_BOMBERS - 1) - 0.5;
    const angle = baseAngle + t * 0.54 + (rng() - 0.5) * 0.04;
    const r = bomberRadius - rng() * 140;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    positions.push({ x, y, heading: Math.atan2(-y, -x), kind: "bomber" });
  }
  return positions;
}

function spawnHumanReliefWave(
  wave: number,
  team: 0 | 1,
  seed: number,
  arenaRadius: number = ARENA_RADIUS,
): ShipState[] {
  const positions = computeHumanReliefWavePositions(wave, team, seed, arenaRadius);
  return positions.map((p, i) => {
    const id = `hrw${wave}_t${team}_${p.kind}_${i}`;
    if (p.kind === "cruiser") return createCruiser(team, [p.x, p.y], p.heading, id);
    if (p.kind === "frigate") return createFrigate(team, [p.x, p.y], p.heading, id);
    if (p.kind === "bomber") return createTorpedoBomber(team, [p.x, p.y], p.heading, id);
    return createMosquito(team, [p.x, p.y], p.heading, id, i % 2 === 0);
  });
}

const TEMPEST_WAVE_PER_SIDE = 40;
const TEMPEST_WAVES_COUNT = 2;
const TEMPEST_WAVES_INTERVAL_S = 60;

function computeTempestMosqWavePositions(
  wave: number,
  team: 0 | 1,
  seed: number,
  arenaRadius: number = ARENA_RADIUS,
): Array<{ x: number; y: number; heading: number }> {
  const rng = createRng(hashSeed(seed, wave, team));
  const baseAngle = 0;
  const maxRadius = Math.max(600, arenaRadius - 260);
  const positions: Array<{ x: number; y: number; heading: number }> = [];
  for (let i = 0; i < TEMPEST_WAVE_PER_SIDE; i++) {
    const angle = baseAngle + (rng() - 0.5) * 0.85;
    const r = maxRadius - rng() * 240;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    positions.push({ x, y, heading: Math.atan2(-y, -x) });
  }
  return positions;
}

function spawnTempestMosqWave(
  wave: number,
  team: 0 | 1,
  seed: number,
  arenaRadius: number = ARENA_RADIUS,
): ShipState[] {
  const positions = computeTempestMosqWavePositions(wave, team, seed, arenaRadius);
  return positions.map((p, i) =>
    createMosquito(team, [p.x, p.y], p.heading, `tw${wave}_t${team}_${i}`, i % 2 === 0),
  );
}

const REWORK_PRESET_CONFIGS: Partial<Record<ReworkPresetId, ReworkPreset>> = {
  mosquito_warp_waves: {
    id: "mosquito_warp_waves",
    reinforcements: {
      intervalS: MOSQUITO_WARP_WAVES_INTERVAL_S,
      waves: MOSQUITO_WARP_WAVES_COUNT,
      perSide: MOSQUITO_WARP_WAVES_PER_SIDE,
      spawn: spawnMosquitoEdgeWave,
      previewZone: (wave, team, seed, arenaRadius) =>
        waveZoneFromPositions(
          computeMosquitoEdgeWavePositions(wave, team, seed, arenaRadius),
          260,
          80,
          arenaRadius,
        ),
    },
  },
  capital_warp_waves: {
    id: "capital_warp_waves",
    reinforcements: {
      intervalS: CAPITAL_WARP_WAVES_INTERVAL_S,
      waves: CAPITAL_WARP_WAVES_COUNT,
      perSide: CAPITAL_WARP_WAVES_PER_SIDE,
      spawn: spawnCapitalEdgeWave,
      previewZone: (wave, team, seed, arenaRadius) =>
        waveZoneFromPositions(
          computeCapitalEdgeWavePositions(wave, team, seed, arenaRadius),
          280,
          180,
          arenaRadius,
        ),
    },
  },
  alien_siege_vs_human_relief_waves: {
    id: "alien_siege_vs_human_relief_waves",
    reinforcements: {
      intervalS: HUMAN_RELIEF_WAVES_INTERVAL_S,
      waves: HUMAN_RELIEF_WAVES_COUNT,
      perSide: HUMAN_RELIEF_WAVE_PER_SIDE,
      teams: [0],
      spawn: spawnHumanReliefWave,
      previewZone: (wave, team, seed, arenaRadius) =>
        waveZoneFromPositions(
          computeHumanReliefWavePositions(wave, team, seed, arenaRadius),
          320,
          140,
          arenaRadius,
        ),
    },
  },
  twin_carrier_taskforce_vs_mosquito_tempest: {
    id: "twin_carrier_taskforce_vs_mosquito_tempest",
    reinforcements: {
      intervalS: TEMPEST_WAVES_INTERVAL_S,
      waves: TEMPEST_WAVES_COUNT,
      perSide: TEMPEST_WAVE_PER_SIDE,
      teams: [1],
      spawn: spawnTempestMosqWave,
      previewZone: (wave, team, seed, arenaRadius) =>
        waveZoneFromPositions(
          computeTempestMosqWavePositions(wave, team, seed, arenaRadius),
          300,
          120,
          arenaRadius,
        ),
    },
  },
};

export function getReworkPreset(id: ReworkPresetId): ReworkPreset {
  return REWORK_PRESET_CONFIGS[id] ?? { id };
}

export function getPendingReinforcementWaves(
  preset: ReworkPreset | undefined,
  seed: number,
  currentTimeS: number,
): PendingWarpWave[] {
  const reinforcements = preset?.reinforcements;
  if (!reinforcements?.previewZone) return [];
  for (let wave = 1; wave <= reinforcements.waves; wave++) {
    const waveTimeS = wave * reinforcements.intervalS;
    if (waveTimeS > currentTimeS) {
      const timeRemainingS = waveTimeS - currentTimeS;
      const arenaRadius = activeArenaRadius(waveTimeS);
      const result: PendingWarpWave[] = [];
      const teams = reinforcements.teams ?? ([0, 1] as const);
      for (const team of teams) {
        const zone = reinforcements.previewZone(wave, team, seed, arenaRadius);
        result.push({
          x: zone.x,
          y: zone.y,
          radius: zone.radius,
          timeRemainingS,
          team,
          count: reinforcements.perSide,
          label: `W${wave}`,
        });
      }
      return result;
    }
  }
  return [];
}

export function reinforcementsDue(
  preset: ReworkPreset | undefined,
  seed: number,
  prevTimeS: number,
  nextTimeS: number,
): ShipState[] {
  const reinforcements = preset?.reinforcements;
  if (!reinforcements || nextTimeS <= prevTimeS) return [];
  const spawned: ShipState[] = [];
  for (let wave = 1; wave <= reinforcements.waves; wave++) {
    const t = wave * reinforcements.intervalS;
    if (prevTimeS < t && nextTimeS >= t) {
      const arenaRadius = activeArenaRadius(t);
      const teams = reinforcements.teams ?? ([0, 1] as const);
      const waveShips = teams.flatMap((team) =>
        reinforcements.spawn(wave, team, seed, arenaRadius),
      );
      for (const ship of waveShips) {
        ship.warpBoostUntil = t + 20;
      }
      spawned.push(...waveShips);
    }
  }
  return spawned;
}

function placeVerticalLine(ships: ShipState[], x: number, pad = 60, centerY = 0): void {
  if (ships.length === 0) return;
  const ys: number[] = [0];
  for (let i = 1; i < ships.length; i++) {
    ys.push(ys[i - 1] + minClearDist(ships[i - 1], ships[i], pad));
  }
  const mid = (ys[0] + ys[ys.length - 1]) * 0.5;
  for (let i = 0; i < ships.length; i++) {
    ships[i].pos = [x, centerY + ys[i] - mid];
  }
}

function columnClearance(colA: readonly ShipState[], colB: readonly ShipState[], pad = 40): number {
  let maxClear = 0;
  for (const a of colA) {
    for (const b of colB) {
      const d = minClearDist(a, b, pad);
      if (d > maxClear) maxClear = d;
    }
  }
  return maxClear;
}

function spawnTeamGrid(
  ships: ShipState[],
  team: 0 | 1,
  count: number,
  cols: number,
  startX: number,
  dirX: -1 | 1,
  colSpacing: number,
  rowSpacing: number,
  jitter: number,
  rng: () => number,
  createShip: (team: number, pos: [number, number], heading: number, index: number) => ShipState,
  centerY = 0,
): void {
  const heading = team === 0 ? 0 : Math.PI;
  const rows = Math.ceil(count / cols);
  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = startX + dirX * col * colSpacing + (rng() - 0.5) * jitter;
    const y = centerY + (row - (rows - 1) * 0.5) * rowSpacing + (rng() - 0.5) * jitter;
    ships.push(createShip(team, [x, y], heading, i));
  }
}

function spawnCarrierWing(ships: ShipState[], carrier: ShipState, team: 0 | 1): void {
  for (let i = 0; i < 12; i++) {
    const m = createMosquito(
      team,
      [carrier.pos[0], carrier.pos[1]],
      carrier.heading,
      `${carrier.id}_mosq_${i}`,
      i % 2 === 0,
    );
    m.flagshipId = carrier.id;
    ships.push(m);
  }
  for (let i = 0; i < 4; i++) {
    const b = createTorpedoBomber(
      team,
      [carrier.pos[0], carrier.pos[1]],
      carrier.heading,
      `${carrier.id}_bomber_${12 + i}`,
    );
    b.flagshipId = carrier.id;
    ships.push(b);
  }
}

export function assembleReworkPreset(preset: ReworkPresetId, seed = 42): ShipState[] {
  const rng = createRng(seed);

  switch (preset) {
    case "giant_vs_giant": {
      return [
        createHumanBroadsideGiant(0, [-2340, 0], Math.PI / 3, "human_giant_0"),
        createAlienNoseSniperGiant(1, [2340, 0], Math.PI, "alien_giant_0"),
      ];
    }

    case "giant_vs_100_mosquitoes": {
      const ships: ShipState[] = [createHumanBroadsideGiant(0, [0, 0], 0, "human_giant_0")];
      const count = 100;
      const rings = [20, 30, 50];
      let spawned = 0;

      for (let r = 0; r < rings.length && spawned < count; r++) {
        const ringCount = rings[r];
        const baseRadius = 1500 + r * 420;
        const phaseOffset = rng() * Math.PI * 2;
        for (let i = 0; i < ringCount && spawned < count; i++) {
          const angle = phaseOffset + (i / ringCount) * Math.PI * 2 + (rng() - 0.5) * 0.08;
          const radius = baseRadius + (rng() - 0.5) * 140;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          const heading = Math.atan2(-y, -x);
          const piloted = i % 2 === 0;
          ships.push(createMosquito(1, [x, y], heading, `mosquito_${spawned}`, piloted));
          spawned++;
        }
      }

      return ships;
    }

    case "giant_vs_200_mosquitoes": {
      const ships: ShipState[] = [createHumanBroadsideGiant(0, [0, 0], 0, "human_giant_0")];
      const count = 200;
      const rings = [25, 40, 60, 75];
      let spawned = 0;

      for (let r = 0; r < rings.length && spawned < count; r++) {
        const ringCount = rings[r];
        const baseRadius = 1500 + r * 420;
        const phaseOffset = rng() * Math.PI * 2;
        for (let i = 0; i < ringCount && spawned < count; i++) {
          const angle = phaseOffset + (i / ringCount) * Math.PI * 2 + (rng() - 0.5) * 0.06;
          const radius = baseRadius + (rng() - 0.5) * 140;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          const heading = Math.atan2(-y, -x);
          const piloted = i % 2 === 0;
          ships.push(createMosquito(1, [x, y], heading, `mosquito_${spawned}`, piloted));
          spawned++;
        }
      }

      return ships;
    }

    case "giant_vs_20_bombers": {
      const ships: ShipState[] = [createHumanBroadsideGiant(0, [-1400, 0], 0, "human_giant_0")];
      const count = 18;
      const arcSpan = Math.PI * 0.72;
      const baseRadius = 2400;

      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const angle = -arcSpan * 0.5 + t * arcSpan + (rng() - 0.5) * 0.04;
        const radius = baseRadius + (rng() - 0.5) * 180;
        const x = -1400 + Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        const heading = Math.atan2(-y, -1400 - x);
        ships.push(createTorpedoBomber(1, [x, y], heading, `bomber_${i}`));
      }

      return ships;
    }

    case "giant_vs_mixed_strike": {
      const ships: ShipState[] = [createHumanBroadsideGiant(0, [0, 0], 0, "human_giant_0")];
      const mosquitoes = 90;
      const bombers = 16;

      // Mosquitoes on inner/flanking rings (~1500–2100u).
      const mosqRings = 3;
      let spawnedM = 0;
      for (let r = 0; r < mosqRings && spawnedM < mosquitoes; r++) {
        const remaining = mosquitoes - spawnedM;
        const ringsLeft = mosqRings - r;
        const ringCount = Math.ceil(remaining / ringsLeft);
        const baseRadius = 1520 + r * 260;
        const phaseOffset = rng() * Math.PI * 2;
        for (let i = 0; i < ringCount && spawnedM < mosquitoes; i++) {
          const angle = phaseOffset + (i / ringCount) * Math.PI * 2 + (rng() - 0.5) * 0.08;
          const radius = baseRadius + (rng() - 0.5) * 100;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          const heading = Math.atan2(-y, -x);
          const piloted = spawnedM % 2 === 0;
          ships.push(createMosquito(1, [x, y], heading, `mosquito_${spawnedM}`, piloted));
          spawnedM++;
        }
      }

      // Torpedo bombers on outer standoff ring (~2140–2460u).
      const bomberPhase = rng() * Math.PI * 2;
      for (let i = 0; i < bombers; i++) {
        const angle = bomberPhase + (i / bombers) * Math.PI * 2 + (rng() - 0.5) * 0.06;
        const radius = 2300 + (rng() - 0.5) * 320;
        const x = Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        const heading = Math.atan2(-y, -x);
        ships.push(createTorpedoBomber(1, [x, y], heading, `bomber_${i}`));
      }

      return ships;
    }

    case "alien_vs_100_mosquitoes": {
      const ships: ShipState[] = [createAlienNoseSniperGiant(0, [0, 0], 0, "alien_giant_0")];
      spawnMosquitoRings(ships, 1, 100, [20, 30, 50], 0.08, rng);
      return ships;
    }

    case "alien_vs_200_mosquitoes": {
      const ships: ShipState[] = [createAlienNoseSniperGiant(0, [0, 0], 0, "alien_giant_0")];
      spawnMosquitoRings(ships, 1, 200, [25, 40, 60, 75], 0.06, rng);
      return ships;
    }

    case "alien_vs_20_bombers": {
      const ships: ShipState[] = [createAlienNoseSniperGiant(0, [-1400, 0], 0, "alien_giant_0")];
      spawnBomberArc(ships, 1, 31, -1400, rng);
      return ships;
    }

    case "alien_vs_mixed_strike": {
      const ships: ShipState[] = [createAlienNoseSniperGiant(0, [0, 0], 0, "alien_giant_0")];
      spawnMixedStrike(ships, 1, 90, 22, rng);
      return ships;
    }

    case "cruiser_vs_cruiser": {
      return [
        createCruiser(0, [-1900, -340], 0, "cruiser_0_0"),
        createCruiser(0, [-1900, 340], 0, "cruiser_0_1"),
        createCruiser(1, [1900, -340], Math.PI, "cruiser_1_0"),
        createCruiser(1, [1900, 340], Math.PI, "cruiser_1_1"),
      ];
    }

    case "cruisers_vs_frigates": {
      const ships: ShipState[] = [
        createCruiser(0, [-1850, -320], 0, "cruiser_0_0"),
        createCruiser(0, [-1850, 320], 0, "cruiser_0_1"),
      ];
      for (let i = 0; i < 5; i++) {
        const y = (i - 2) * 280;
        ships.push(createFrigate(1, [1850 + (i % 2) * 220, y], Math.PI, `frigate_1_${i}`));
      }
      return ships;
    }

    case "fleet_line_battle": {
      const anchorX = 2400;
      const t0Giant = createHumanBroadsideGiant(0, [-anchorX, 0], 0, "human_giant_0");
      const t0Cruiser = createCruiser(0, [-anchorX, 0], 0, "cruiser_0_0");
      const t0Frigate0 = createFrigate(0, [-anchorX, 0], 0, "frigate_0_0");
      const t0Frigate1 = createFrigate(0, [-anchorX, 0], 0, "frigate_0_1");
      const t0Corv0 = createCorvette(0, [-anchorX, 0], 0, "corvette_0_0");
      const t0Corv1 = createCorvette(0, [-anchorX, 0], 0, "corvette_0_1");
      const t0Corv2 = createCorvette(0, [-anchorX, 0], 0, "corvette_0_2");

      const t1Giant = createAlienNoseSniperGiant(1, [anchorX, 0], Math.PI, "alien_giant_0");
      const t1Cruiser = createCruiser(1, [anchorX, 0], Math.PI, "cruiser_1_0");
      const t1Frigate0 = createFrigate(1, [anchorX, 0], Math.PI, "frigate_1_0");
      const t1Frigate1 = createFrigate(1, [anchorX, 0], Math.PI, "frigate_1_1");
      const t1Corv0 = createCorvette(1, [anchorX, 0], Math.PI, "corvette_1_0");
      const t1Corv1 = createCorvette(1, [anchorX, 0], Math.PI, "corvette_1_1");
      const t1Corv2 = createCorvette(1, [anchorX, 0], Math.PI, "corvette_1_2");

      const clear = (a0: ShipState, b0: ShipState, a1: ShipState, b1: ShipState): number =>
        Math.max(minClearDist(a0, b0), minClearDist(a1, b1));

      // Shared mirrored offsets relative to the Giant anchor (team 0 faces +x, team 1 faces -x).
      const corvBackX = clear(t0Giant, t0Corv2, t1Giant, t1Corv2);
      const corvFlankY = clear(t0Giant, t0Corv0, t1Giant, t1Corv0);
      const cruiserY = -Math.max(
        clear(t0Giant, t0Cruiser, t1Giant, t1Cruiser),
        corvFlankY + clear(t0Corv0, t0Cruiser, t1Corv0, t1Cruiser),
      );
      const frigate0Y = Math.max(
        clear(t0Giant, t0Frigate0, t1Giant, t1Frigate0),
        corvFlankY + clear(t0Corv1, t0Frigate0, t1Corv1, t1Frigate0),
      );
      const frigate1Y = cruiserY - clear(t0Cruiser, t0Frigate1, t1Cruiser, t1Frigate1);

      const placeTeam = (
        sign: -1 | 1,
        giant: ShipState,
        cruiser: ShipState,
        frigate0: ShipState,
        frigate1: ShipState,
        corv0: ShipState,
        corv1: ShipState,
        corv2: ShipState,
      ): ShipState[] => {
        const ax = sign * anchorX;
        giant.pos = [ax, 0];
        cruiser.pos = [ax + sign * 150, cruiserY];
        frigate0.pos = [ax + sign * 220, frigate0Y];
        frigate1.pos = [ax + sign * 280, frigate1Y];
        corv0.pos = [ax + sign * 120, -corvFlankY];
        corv1.pos = [ax + sign * 120, corvFlankY];
        corv2.pos = [ax + sign * corvBackX, 0];
        return [giant, cruiser, frigate0, frigate1, corv0, corv1, corv2];
      };

      return [
        ...placeTeam(-1, t0Giant, t0Cruiser, t0Frigate0, t0Frigate1, t0Corv0, t0Corv1, t0Corv2),
        ...placeTeam(1, t1Giant, t1Cruiser, t1Frigate0, t1Frigate1, t1Corv0, t1Corv1, t1Corv2),
      ];
    }

    case "frigate_vs_frigate": {
      const ships: ShipState[] = [];
      spawnMirroredGrid(ships, 4, 2, 1650, 280, 360, 24, rng, (team, pos, heading, i) =>
        createFrigate(team, pos, heading, `frigate_${team}_${i}`),
      );
      return ships;
    }

    case "frigates_vs_corvettes": {
      const ships: ShipState[] = [
        createFrigate(0, [-1500, -180], 0, "frigate_0_0"),
        createFrigate(0, [-1500, 180], 0, "frigate_0_1"),
      ];
      for (let i = 0; i < 6; i++) {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const x = 1400 + col * 180 + (rng() - 0.5) * 20;
        const y = (row - 1.0) * 220 + (rng() - 0.5) * 20;
        ships.push(createCorvette(1, [x, y], Math.PI, `corvette_1_${i}`));
      }
      return ships;
    }

    case "giant_frigate_vs_giant_frigate": {
      return [
        createHumanBroadsideGiant(0, [-2400, 0], 0, "human_giant_0"),
        createFrigate(0, [-2480, -680], 0, "frigate_0_0"),
        createFrigate(0, [-2480, 680], 0, "frigate_0_1"),
        createAlienNoseSniperGiant(1, [2400, 0], Math.PI, "alien_giant_0"),
        createFrigate(1, [2480, -680], Math.PI, "frigate_1_0"),
        createFrigate(1, [2480, 680], Math.PI, "frigate_1_1"),
      ];
    }

    case "corvette_vs_corvette": {
      const ships: ShipState[] = [];
      spawnMirroredGrid(ships, 6, 2, 1100, 180, 220, 20, rng, (team, pos, heading, i) =>
        createCorvette(team, pos, heading, `corvette_${team}_${i}`),
      );
      return ships;
    }

    case "corvettes_vs_80_mosquitoes": {
      const ships: ShipState[] = [];
      const ringRadius = 240;
      for (let i = 0; i < 6; i++) {
        const angle = (i * Math.PI) / 3;
        ships.push(
          createCorvette(
            0,
            [Math.cos(angle) * ringRadius, Math.sin(angle) * ringRadius],
            angle,
            `corvette_0_${i}`,
          ),
        );
      }
      spawnMosquitoRings(ships, 1, 80, [18, 28, 34], 0.08, rng);
      return ships;
    }

    case "corvettes_vs_16_bombers": {
      const ships: ShipState[] = [
        createCorvette(0, [-1400, -330], 0, "corvette_0_0"),
        createCorvette(0, [-1400, -110], 0, "corvette_0_1"),
        createCorvette(0, [-1400, 110], 0, "corvette_0_2"),
        createCorvette(0, [-1400, 330], 0, "corvette_0_3"),
      ];
      spawnBomberArc(ships, 1, 16, -1400, rng);
      return ships;
    }

    case "giant_escort_vs_mixed_strike": {
      const giant = createHumanBroadsideGiant(0, [0, 0], 0, "human_giant_0");
      const corv0 = createCorvette(0, [0, 0], 0, "corvette_0_0");
      const corv1 = createCorvette(0, [0, 0], -Math.PI / 2, "corvette_0_1");
      const corv2 = createCorvette(0, [0, 0], Math.PI / 2, "corvette_0_2");
      const r0 = minClearDist(giant, corv0);
      const r1 = minClearDist(giant, corv1);
      const r2 = minClearDist(giant, corv2);
      const flankAngle = Math.atan2(480, -320);
      corv0.pos = [r0, 0];
      corv1.pos = [r1 * Math.cos(-flankAngle), r1 * Math.sin(-flankAngle)];
      corv2.pos = [r2 * Math.cos(flankAngle), r2 * Math.sin(flankAngle)];
      corv0.flagshipId = giant.id;
      corv1.flagshipId = giant.id;
      corv2.flagshipId = giant.id;
      const ships: ShipState[] = [giant, corv0, corv1, corv2];
      spawnMixedStrike(ships, 1, 130, 36, rng);
      return ships;
    }

    case "mosquito_vs_mosquito": {
      const ships: ShipState[] = [];
      spawnMirroredGrid(ships, 50, 5, 1000, 120, 110, 24, rng, (team, pos, heading, i) =>
        createMosquito(team, pos, heading, `mosquito_${team}_${i}`, i % 2 === 0),
      );
      return ships;
    }

    case "mosquito_warp_waves": {
      const ships: ShipState[] = [];
      spawnMirroredGrid(ships, 300, 15, 1400, 120, 110, 24, rng, (team, pos, heading, i) =>
        createMosquito(team, pos, heading, `mosquito_${team}_${i}`, i % 2 === 0),
      );
      return ships;
    }

    case "bomber_vs_bomber": {
      const ships: ShipState[] = [];
      spawnMirroredGrid(ships, 20, 2, 1400, 140, 180, 30, rng, (team, pos, heading, i) =>
        createTorpedoBomber(team, pos, heading, `bomber_${team}_${i}`),
      );
      return ships;
    }

    case "mixed_strike_vs_mixed_strike": {
      const ships: ShipState[] = [];
      spawnMirroredGrid(ships, 50, 5, 1000, 120, 110, 24, rng, (team, pos, heading, i) =>
        createMosquito(team, pos, heading, `mosquito_${team}_${i}`, i % 2 === 0),
      );
      spawnMirroredGrid(ships, 14, 2, 1750, 150, 180, 28, rng, (team, pos, heading, i) =>
        createTorpedoBomber(team, pos, heading, `bomber_${team}_${i}`),
      );
      return ships;
    }

    case "fleet_vs_fleet": {
      const ships: ShipState[] = [
        createHumanBroadsideGiant(0, [-2400, 0], 0, "human_giant_0"),
        createAlienNoseSniperGiant(1, [2400, 0], Math.PI, "alien_giant_0"),
      ];
      spawnMirroredGrid(
        ships,
        50,
        5,
        1350,
        120,
        110,
        24,
        rng,
        (team, pos, heading, i) =>
          createMosquito(team, pos, heading, `mosquito_${team}_${i}`, i % 2 === 0),
        3,
      );
      spawnMirroredGrid(
        ships,
        14,
        2,
        1950,
        120,
        160,
        24,
        rng,
        (team, pos, heading, i) => createTorpedoBomber(team, pos, heading, `bomber_${team}_${i}`),
        3,
      );
      return ships;
    }

    case "carrier_vs_carrier": {
      const ships: ShipState[] = [];
      const humanCarrier = createCarrier(0, [-2200, 0], 0, "carrier_0_0");
      const alienCarrier = createCarrier(1, [2200, 0], Math.PI, "carrier_1_0");
      ships.push(humanCarrier, alienCarrier);

      spawnCarrierWing(ships, humanCarrier, 0);
      spawnCarrierWing(ships, alienCarrier, 1);
      storeCarrierAuxiliaries(ships);
      return ships;
    }

    case "giant_tender_vs_mixed_strike": {
      const giant = createHumanBroadsideGiant(0, [0, 0], 0, "human_giant_0");
      const tender = createTender(0, [0, 0], 0, "tender_0_0");
      tender.pos = [-minClearDist(giant, tender), 0];
      const ships: ShipState[] = [giant, tender];
      spawnMixedStrike(ships, 1, 90, 20, rng);
      return ships;
    }

    case "capital_warp_waves": {
      const anchorX = 2400;
      const t0Giant = createHumanBroadsideGiant(0, [-anchorX, 0], 0, "human_giant_0");
      const t0Cruiser = createCruiser(0, [-anchorX, 0], 0, "cruiser_0_0");
      const t0Carrier = createCarrier(0, [-anchorX, 0], 0, "carrier_0_0");

      const t1Giant = createAlienNoseSniperGiant(1, [anchorX, 0], Math.PI, "alien_giant_0");
      const t1Cruiser = createCruiser(1, [anchorX, 0], Math.PI, "cruiser_1_0");
      const t1Carrier = createCarrier(1, [anchorX, 0], Math.PI, "carrier_1_0");

      const clear = (a0: ShipState, b0: ShipState, a1: ShipState, b1: ShipState): number =>
        Math.max(minClearDist(a0, b0), minClearDist(a1, b1));

      const cruiserY = -clear(t0Giant, t0Cruiser, t1Giant, t1Cruiser);
      const carrierY = clear(t0Giant, t0Carrier, t1Giant, t1Carrier);

      t0Cruiser.pos = [-anchorX - 150, cruiserY];
      t0Carrier.pos = [-anchorX - 200, carrierY];
      t1Cruiser.pos = [anchorX + 150, cruiserY];
      t1Carrier.pos = [anchorX + 200, carrierY];

      const ships: ShipState[] = [t0Giant, t0Cruiser, t0Carrier, t1Giant, t1Cruiser, t1Carrier];
      spawnCarrierWing(ships, t0Carrier, 0);
      spawnCarrierWing(ships, t1Carrier, 1);
      storeCarrierAuxiliaries(ships);
      return ships;
    }

    case "dreadnought_armada_vs_carrier_swarm": {
      const ships: ShipState[] = [];

      // Team 0 (Blue Fortress Line): 3G + 1T + 1Car(12M+4B) + 4Cr + 6F + 8C + 130M + 36B
      const bGiants = [0, 1, 2].map((i) => createHumanBroadsideGiant(0, [0, 0], 0, `human_giant_${i}`));
      const bSupport = [
        createTender(0, [0, 0], 0, "tender_0_0"),
        createCarrier(0, [0, 0], 0, "carrier_0_0"),
      ];
      const bCruisers = [0, 1, 2, 3].map((i) => createCruiser(0, [0, 0], 0, `cruiser_0_${i}`));
      const bFrigates = [0, 1, 2, 3, 4, 5].map((i) => createFrigate(0, [0, 0], 0, `frigate_0_${i}`));
      const bCorvettes = Array.from({ length: 8 }, (_, i) =>
        createCorvette(0, [0, 0], 0, `corvette_0_${i}`),
      );
      const bGiantX = -3200;
      const bSupportX = bGiantX - columnClearance(bGiants, bSupport, 50);
      const bCruiserX = bGiantX + columnClearance(bGiants, bCruisers, 50);
      const bFrigateX = bCruiserX + columnClearance(bCruisers, bFrigates, 40);
      const bCorvetteX = bFrigateX + columnClearance(bFrigates, bCorvettes, 30);
      placeVerticalLine(bGiants, bGiantX, 120);
      placeVerticalLine(bSupport, bSupportX, 120);
      placeVerticalLine(bCruisers, bCruiserX, 80);
      placeVerticalLine(bFrigates, bFrigateX, 60);
      placeVerticalLine(bCorvettes, bCorvetteX, 40);
      ships.push(...bGiants, ...bSupport, ...bCruisers, ...bFrigates, ...bCorvettes);
      spawnCarrierWing(ships, bSupport[1], 0);
      spawnTeamGrid(ships, 0, 130, 8, bCorvetteX + 180, -1, 95, 105, 24, rng, (team, pos, heading, i) =>
        createMosquito(team, pos, heading, `mosquito_${team}_${i}`, i % 2 === 0),
      );
      spawnTeamGrid(ships, 0, 36, 3, bSupportX - 640, -1, 140, 140, 24, rng, (team, pos, heading, i) =>
        createTorpedoBomber(team, pos, heading, `bomber_${team}_${i}`),
      );

      // Team 1 (Red Carrier Swarm): 1G + 3Car(each 12M+4B) + 2Cr + 4F + 6C + 156M + 40B
      const rGiant = createAlienNoseSniperGiant(1, [0, 0], Math.PI, "alien_giant_0");
      const rCarriers = [0, 1, 2].map((i) => createCarrier(1, [0, 0], Math.PI, `carrier_1_${i}`));
      const rCruisers = [0, 1].map((i) => createCruiser(1, [0, 0], Math.PI, `cruiser_1_${i}`));
      const rFrigates = [0, 1, 2, 3].map((i) => createFrigate(1, [0, 0], Math.PI, `frigate_1_${i}`));
      const rCorvettes = Array.from({ length: 6 }, (_, i) =>
        createCorvette(1, [0, 0], Math.PI, `corvette_1_${i}`),
      );
      const rGiantX = 3200;
      const rCarrierX = rGiantX + columnClearance([rGiant], rCarriers, 50);
      const rCruiserX = rGiantX - columnClearance([rGiant], rCruisers, 50);
      const rFrigateX = rCruiserX - columnClearance(rCruisers, rFrigates, 40);
      const rCorvetteX = rFrigateX - columnClearance(rFrigates, rCorvettes, 30);
      rGiant.pos = [rGiantX, 0];
      placeVerticalLine(rCarriers, rCarrierX, 120);
      placeVerticalLine(rCruisers, rCruiserX, 160);
      placeVerticalLine(rFrigates, rFrigateX, 80);
      placeVerticalLine(rCorvettes, rCorvetteX, 50);
      ships.push(rGiant, ...rCarriers, ...rCruisers, ...rFrigates, ...rCorvettes);
      for (const carrier of rCarriers) {
        spawnCarrierWing(ships, carrier, 1);
      }
      spawnTeamGrid(ships, 1, 156, 8, rCorvetteX - 180, 1, 95, 100, 24, rng, (team, pos, heading, i) =>
        createMosquito(team, pos, heading, `mosquito_${team}_${i}`, i % 2 === 0),
      );
      spawnTeamGrid(ships, 1, 40, 4, rCarrierX + 640, 1, 140, 140, 24, rng, (team, pos, heading, i) =>
        createTorpedoBomber(team, pos, heading, `bomber_${team}_${i}`),
      );

      storeCarrierAuxiliaries(ships);
      return ships;
    }

    case "alien_siege_vs_human_relief_waves": {
      const ships: ShipState[] = [];

      // Team 0 (Blue Battered Defender): 2G + 1T + 2Car(each 12M+4B) + 3Cr + 6F + 8C + 100M + 26B
      const bGiants = [0, 1].map((i) => createHumanBroadsideGiant(0, [0, 0], 0, `human_giant_${i}`));
      const bSupport = [
        createCarrier(0, [0, 0], 0, "carrier_0_0"),
        createTender(0, [0, 0], 0, "tender_0_0"),
        createCarrier(0, [0, 0], 0, "carrier_0_1"),
      ];
      const bCruisers = [0, 1, 2].map((i) => createCruiser(0, [0, 0], 0, `cruiser_0_${i}`));
      const bFrigates = Array.from({ length: 6 }, (_, i) =>
        createFrigate(0, [0, 0], 0, `frigate_0_${i}`),
      );
      const bCorvettes = Array.from({ length: 8 }, (_, i) =>
        createCorvette(0, [0, 0], 0, `corvette_0_${i}`),
      );
      const bGiantX = -3200;
      const bSupportX = bGiantX - columnClearance(bGiants, bSupport, 50);
      const bCruiserX = bGiantX + columnClearance(bGiants, bCruisers, 50);
      const bFrigateX = bCruiserX + columnClearance(bCruisers, bFrigates, 40);
      const bCorvetteX = bFrigateX + columnClearance(bFrigates, bCorvettes, 30);
      placeVerticalLine(bGiants, bGiantX, 140);
      placeVerticalLine(bSupport, bSupportX, 120);
      placeVerticalLine(bCruisers, bCruiserX, 90);
      placeVerticalLine(bFrigates, bFrigateX, 60);
      placeVerticalLine(bCorvettes, bCorvetteX, 40);
      ships.push(...bGiants, ...bSupport, ...bCruisers, ...bFrigates, ...bCorvettes);
      spawnCarrierWing(ships, bSupport[0], 0);
      spawnCarrierWing(ships, bSupport[2], 0);
      spawnTeamGrid(ships, 0, 100, 8, bCorvetteX + 180, -1, 95, 105, 24, rng, (team, pos, heading, i) =>
        createMosquito(team, pos, heading, `mosquito_${team}_${i}`, i % 2 === 0),
      );
      spawnTeamGrid(ships, 0, 26, 2, bSupportX - 640, -1, 150, 140, 24, rng, (team, pos, heading, i) =>
        createTorpedoBomber(team, pos, heading, `bomber_${team}_${i}`),
      );

      // Team 1 (Red Relentless Siege): 3G + 2Car(each 12M+4B) + 4Cr + 6F + 4C + 148M + 40B
      const rGiants = [0, 1, 2].map((i) => createAlienNoseSniperGiant(1, [0, 0], Math.PI, `alien_giant_${i}`));
      const rCarriers = [0, 1].map((i) => createCarrier(1, [0, 0], Math.PI, `carrier_1_${i}`));
      const rCruisers = Array.from({ length: 4 }, (_, i) =>
        createCruiser(1, [0, 0], Math.PI, `cruiser_1_${i}`),
      );
      const rFrigates = Array.from({ length: 6 }, (_, i) =>
        createFrigate(1, [0, 0], Math.PI, `frigate_1_${i}`),
      );
      const rCorvettes = Array.from({ length: 4 }, (_, i) =>
        createCorvette(1, [0, 0], Math.PI, `corvette_1_${i}`),
      );
      const rGiantX = 3200;
      const rCarrierX = rGiantX + columnClearance(rGiants, rCarriers, 50);
      const rCruiserX = rGiantX - columnClearance(rGiants, rCruisers, 50);
      const rFrigateX = rCruiserX - columnClearance(rCruisers, rFrigates, 40);
      const rCorvetteX = rFrigateX - columnClearance(rFrigates, rCorvettes, 30);
      placeVerticalLine(rGiants, rGiantX, 120);
      placeVerticalLine(rCarriers, rCarrierX, 140);
      placeVerticalLine(rCruisers, rCruiserX, 80);
      placeVerticalLine(rFrigates, rFrigateX, 60);
      placeVerticalLine(rCorvettes, rCorvetteX, 70);
      ships.push(...rGiants, ...rCarriers, ...rCruisers, ...rFrigates, ...rCorvettes);
      for (const carrier of rCarriers) {
        spawnCarrierWing(ships, carrier, 1);
      }
      spawnTeamGrid(ships, 1, 148, 8, rCorvetteX - 180, 1, 95, 100, 24, rng, (team, pos, heading, i) =>
        createMosquito(team, pos, heading, `mosquito_${team}_${i}`, i % 2 === 0),
      );
      spawnTeamGrid(ships, 1, 40, 4, rCarrierX + 640, 1, 140, 140, 24, rng, (team, pos, heading, i) =>
        createTorpedoBomber(team, pos, heading, `bomber_${team}_${i}`),
      );

      storeCarrierAuxiliaries(ships);
      return ships;
    }

    case "twin_carrier_taskforce_vs_mosquito_tempest": {
      const ships: ShipState[] = [];

      // Team 0 (Blue Task Force): 2G + 2Car(each 12M+4B) + 3Cr + 6F + 10C + 80M + 23B
      const bGiants = [0, 1].map((i) => createHumanBroadsideGiant(0, [0, 0], 0, `human_giant_${i}`));
      const bCarriers = [0, 1].map((i) => createCarrier(0, [0, 0], 0, `carrier_0_${i}`));
      const bCruisers = [0, 1, 2].map((i) => createCruiser(0, [0, 0], 0, `cruiser_0_${i}`));
      const bFrigates = Array.from({ length: 6 }, (_, i) =>
        createFrigate(0, [0, 0], 0, `frigate_0_${i}`),
      );
      const bCorvettes = Array.from({ length: 10 }, (_, i) =>
        createCorvette(0, [0, 0], 0, `corvette_0_${i}`),
      );
      const bGiantX = -3200;
      const bCarrierX = bGiantX - columnClearance(bGiants, bCarriers, 50);
      const bCruiserX = bGiantX + columnClearance(bGiants, bCruisers, 50);
      const bFrigateX = bCruiserX + columnClearance(bCruisers, bFrigates, 40);
      const bCorvetteX = bFrigateX + columnClearance(bFrigates, bCorvettes, 30);
      placeVerticalLine(bGiants, bGiantX, 140);
      placeVerticalLine(bCarriers, bCarrierX, 640);
      placeVerticalLine(bCruisers, bCruiserX, 90);
      placeVerticalLine(bFrigates, bFrigateX, 60);
      placeVerticalLine(bCorvettes, bCorvetteX, 40);
      ships.push(...bGiants, ...bCarriers, ...bCruisers, ...bFrigates, ...bCorvettes);
      for (const carrier of bCarriers) {
        spawnCarrierWing(ships, carrier, 0);
      }
      spawnTeamGrid(ships, 0, 80, 6, bCorvetteX + 180, -1, 95, 105, 24, rng, (team, pos, heading, i) =>
        createMosquito(team, pos, heading, `mosquito_${team}_${i}`, i % 2 === 0),
      );
      spawnTeamGrid(ships, 0, 23, 2, bCarrierX - 640, -1, 150, 140, 24, rng, (team, pos, heading, i) =>
        createTorpedoBomber(team, pos, heading, `bomber_${team}_${i}`),
      );

      // Team 1 (Red Alpha-Strike Tempest): 1G + 2Car(each 12M+4B) + 2Cr + 2F + 231M + 48B
      const rGiant = createAlienNoseSniperGiant(1, [0, 0], Math.PI, "alien_giant_0");
      const rCarriers = [0, 1].map((i) => createCarrier(1, [0, 0], Math.PI, `carrier_1_${i}`));
      const rCruisers = [0, 1].map((i) => createCruiser(1, [0, 0], Math.PI, `cruiser_1_${i}`));
      const rFrigates = [0, 1].map((i) => createFrigate(1, [0, 0], Math.PI, `frigate_1_${i}`));
      const rGiantX = 3200;
      const rCarrierX = rGiantX + columnClearance([rGiant], rCarriers, 50);
      const rCruiserX = rGiantX - columnClearance([rGiant], rCruisers, 50);
      const rFrigateX = rCruiserX - columnClearance(rCruisers, rFrigates, 40);
      rGiant.pos = [rGiantX, 0];
      placeVerticalLine(rCarriers, rCarrierX, 640);
      placeVerticalLine(rCruisers, rCruiserX, 160);
      placeVerticalLine(rFrigates, rFrigateX, 120);
      ships.push(rGiant, ...rCarriers, ...rCruisers, ...rFrigates);
      for (const carrier of rCarriers) {
        spawnCarrierWing(ships, carrier, 1);
      }

      // Red Mosquito Tempest: 3 concentric East/flanking arcs sweeping across ±110°
      const arcSpan = Math.PI * 1.15;
      const rings = [55, 76, 100];
      let spawnedM = 0;
      for (let r = 0; r < rings.length && spawnedM < 231; r++) {
        const ringCount = rings[r];
        const baseRadius = 1900 + r * 420;
        for (let i = 0; i < ringCount && spawnedM < 231; i++) {
          const t = ringCount === 1 ? 0.5 : i / (ringCount - 1);
          const angle = -arcSpan * 0.5 + t * arcSpan + (rng() - 0.5) * 0.04;
          const radius = baseRadius + (rng() - 0.5) * 140;
          const x = 400 + Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          const heading = Math.atan2(-y, -2400 - x);
          ships.push(createMosquito(1, [x, y], heading, `mosquito_1_${spawnedM}`, spawnedM % 2 === 0));
          spawnedM++;
        }
      }

      spawnTeamGrid(ships, 1, 48, 4, rCarrierX + 640, 1, 140, 130, 24, rng, (team, pos, heading, i) =>
        createTorpedoBomber(team, pos, heading, `bomber_${team}_${i}`),
      );

      storeCarrierAuxiliaries(ships);
      return ships;
    }

    case "drill_cruiser_frigate_2_3": {
      const bCruisers = [0, 1].map((i) => createCruiser(0, [0, 0], 0, `cruiser_0_${i}`));
      const bFrigates = [0, 1, 2].map((i) => createFrigate(0, [0, 0], 0, `frigate_0_${i}`));
      const rCruisers = [0, 1].map((i) => createCruiser(1, [0, 0], Math.PI, `cruiser_1_${i}`));
      const rFrigates = [0, 1, 2].map((i) => createFrigate(1, [0, 0], Math.PI, `frigate_1_${i}`));

      const frontX = 1450;
      const rearOffset = Math.max(
        columnClearance(bCruisers, bFrigates, 60),
        columnClearance(rCruisers, rFrigates, 60),
      );
      placeVerticalLine(bCruisers, -frontX, 80);
      placeVerticalLine(bFrigates, -(frontX + rearOffset), 60);
      placeVerticalLine(rCruisers, frontX, 80);
      placeVerticalLine(rFrigates, frontX + rearOffset, 60);

      return [...bCruisers, ...bFrigates, ...rCruisers, ...rFrigates];
    }
  }
}

/** 4 Giants (2 Human + 2 Alien = 224 turrets) + 250 mosquitoes (250 turrets) = 474 turrets. */
export function assembleReworkStressScenario(seed = 42): ShipState[] {
  const rng = createRng(seed);
  const ships: ShipState[] = [
    createHumanBroadsideGiant(0, [-2400, -700], 0, "stress_human_0"),
    createHumanBroadsideGiant(0, [-2400, 700], 0, "stress_human_1"),
    createAlienNoseSniperGiant(1, [2400, -700], Math.PI, "stress_alien_0"),
    createAlienNoseSniperGiant(1, [2400, 700], Math.PI, "stress_alien_1"),
  ];

  const perTeam = 125;
  for (let team = 0; team < 2; team++) {
    const centerX = team === 0 ? -1500 : 1500;
    const facingDir = team === 0 ? 1 : -1;
    for (let i = 0; i < perTeam; i++) {
      const col = i % 5;
      const row = Math.floor(i / 5);
      const x = centerX + facingDir * (col * 160 + (rng() - 0.5) * 60);
      const y = (row - 12) * 180 + (rng() - 0.5) * 60;
      const heading = team === 0 ? 0 : Math.PI;
      const piloted = i % 2 === 0;
      ships.push(createMosquito(team, [x, y], heading, `stress_mosq_${team}_${i}`, piloted));
    }
  }

  return ships;
}
