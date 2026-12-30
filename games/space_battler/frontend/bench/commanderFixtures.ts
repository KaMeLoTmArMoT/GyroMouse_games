// Deterministic Stage A fixtures for commander evaluation.
// Symmetric fixtures mirror team 0's roster by 180-degree rotation about the arena center
// (preserving port/starboard chirality) and rewrite ship IDs into balanced mirrored-pair blocks.
// Asymmetric fixtures pair ships of the same hull across teams where possible and assign balanced
// IDs with alternating team primacy. IDs preserve the trailing numeric slot parsed by formation,
// carrier, and herding code.
import { storeCarrierAuxiliaries } from "../src/engine/carrierHangar";
import { assembleReworkPreset } from "../src/engine/reworkPresets";
import {
  createAlienNoseSniperGiant,
  createCorvette,
  createCruiser,
  createFrigate,
  createHumanBroadsideGiant,
  createMosquito,
  createTorpedoBomber,
} from "../src/engine/reworkProfiles";
import type { ShipState, Vector2 } from "../src/types/combat";

export type CommanderFixtureId =
  | "capital_5v5"
  | "capital_5v5_alien"
  | "capital_7v7_same"
  | "mixed_10v10_same"
  | "mixed_12v12_same"
  | "cross_human_vs_alien"
  | "mixed_line"
  | "mirror_fleet"
  | "asym_capital_vs_swarm";

export interface CommanderFixtureInfo {
  id: CommanderFixtureId;
  symmetric: boolean;
  description: string;
}

export const COMMANDER_FIXTURES: readonly CommanderFixtureInfo[] = [
  {
    id: "capital_5v5",
    symmetric: true,
    description: "5 capitals per side (2 human dreadnoughts + 3 cruisers), mirrored same-vs-same",
  },
  {
    id: "capital_5v5_alien",
    symmetric: true,
    description: "5 capitals per side (2 alien dreadnoughts + 3 cruisers), mirrored same-vs-same",
  },
  {
    id: "capital_7v7_same",
    symmetric: true,
    description: "7 ships per side same-vs-same (1 dreadnought + 2 cruisers + 2 frigates + 2 corvettes)",
  },
  {
    id: "mixed_10v10_same",
    symmetric: true,
    description: "10 ships per side same-vs-same (1 dreadnought + 2 cruisers + 3 frigates + 4 corvettes), larger coordination test",
  },
  {
    id: "mixed_12v12_same",
    symmetric: true,
    description: "12 ships per side same-vs-same (1 dreadnought + 2 cruisers + 3 frigates + 4 corvettes + 2 bombers), large coordination test",
  },
  {
    id: "cross_human_vs_alien",
    symmetric: false,
    description: "Cross-composition control: 5 human capitals vs 5 alien capitals (not a fairness test)",
  },
  {
    id: "mixed_line",
    symmetric: true,
    description: "Mirrored line group: dreadnought, cruiser, 2 frigates, 3 corvettes per side",
  },
  {
    id: "mirror_fleet",
    symmetric: true,
    description: "65v65 mirrored fleet_vs_fleet (team 0 roster rotated 180° for team 1)",
  },
  {
    id: "asym_capital_vs_swarm",
    symmetric: false,
    description: "Capital group (8 ships) vs screen/strike swarm (28 ships), asymmetric and mixed",
  },
];

export function isCommanderFixtureId(value: string): value is CommanderFixtureId {
  return COMMANDER_FIXTURES.some((fixture) => fixture.id === value);
}

function createRng(seed: number): () => number {
  let state = (seed >>> 0) ^ 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rotatedHeading(heading: number): number {
  const twoPi = Math.PI * 2;
  const rotated = (heading + Math.PI) % twoPi;
  return rotated < 0 ? rotated + twoPi : rotated;
}

function resetTransientBattleFields(ship: ShipState): void {
  ship.velocity = [0, 0];
  delete ship.angularVelocity;
  delete ship.navigationTargetId;
  delete ship.maneuverTargetId;
  delete ship.dogfightTargetId;
  delete ship.broadsideCycle;
  delete ship.skirmishCycle;
  delete ship.capitalManeuver;
  delete ship.broadsideSide;
  delete ship.lastManeuverShot;
  delete ship.wingIndex;
  delete ship.wingSlot;
  delete ship.fighterPhase;
  delete ship.fighterLaneAngle;
  delete ship.fighterLaneIndex;
  delete ship.fighterPhaseTimer;
  delete ship.lastMissionShotTime;
  delete ship.warpBoostUntil;
  delete ship.warpBoostActive;
  delete ship.egressBoostUntil;
  delete ship.egressBoostCooldownUntil;
  delete ship.escapeSide;
  delete ship.escapeUntil;
  delete ship.evasionUntil;
  delete ship.shipSlot;
  delete ship.isDocked;
  delete ship.hangarLaunchAt;
  delete ship.hangarTurnaroundUntil;
  delete ship.carrierRecovering;
}

function trailingSlot(id: string): number {
  const last = id.split("_").at(-1);
  const value = Number(last);
  return last !== "" && Number.isFinite(value) ? Math.trunc(value) : 0;
}

type OptionalPair = [ShipState, ShipState | undefined];

function assignBalancedIds(pairs: readonly OptionalPair[], seed: number): void {
  const oldIds = new Map<ShipState, string>();
  for (const [a, b] of pairs) {
    oldIds.set(a, a.id);
    if (b) oldIds.set(b, b.id);
  }

  const rng = createRng(seed);
  const order = pairs.map((_, index) => index);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }

  const newIdByShip = new Map<ShipState, string>();
  let rank = 0;
  let nextFirstSide: 0 | 1 = rng() < 0.5 ? 0 : 1;
  for (const pairIndex of order) {
    const [a, b] = pairs[pairIndex];
    if (!b) {
      const slot = trailingSlot(oldIds.get(a)!);
      newIdByShip.set(a, `p${String(rank).padStart(5, "0")}_${slot}`);
      rank++;
      continue;
    }
    // Alternate which team receives the lower ID within each pair to avoid systematic side bias.
    const firstSide = nextFirstSide;
    nextFirstSide = nextFirstSide === 0 ? 1 : 0;
    const pair: [ShipState, ShipState] = [a, b];
    for (const side of [firstSide, firstSide === 0 ? 1 : 0] as const) {
      const ship = pair[side];
      const slot = trailingSlot(oldIds.get(ship)!);
      newIdByShip.set(ship, `p${String(rank).padStart(5, "0")}_${slot}`);
      rank++;
    }
  }

  const idMap = new Map<string, string>();
  for (const [ship, oldId] of oldIds) idMap.set(oldId, newIdByShip.get(ship)!);
  for (const [ship, oldId] of oldIds) {
    const newId = newIdByShip.get(ship)!;
    ship.id = newId;
    if (ship.flagshipId) {
      const mapped = idMap.get(ship.flagshipId);
      if (!mapped) throw new Error(`Unmapped flagshipId ${ship.flagshipId} on ${oldId}`);
      ship.flagshipId = mapped;
    }
    ship.turrets = ship.turrets.map((turret, index) => ({
      ...turret,
      id: turret.id.startsWith(oldId)
        ? `${newId}${turret.id.slice(oldId.length)}`
        : `${newId}_t${index}`,
    }));
  }
}

function mirrorTeamZeroRoster(team0Ships: readonly ShipState[], seed: number): ShipState[] {
  if (team0Ships.length === 0) throw new Error("Mirror roster has no team 0 ships");
  const result: ShipState[] = [];
  const pairs: Array<[ShipState, ShipState]> = [];
  const cloneBySourceId = new Map<string, ShipState>();

  for (const source of team0Ships) {
    const copy = structuredClone(source);
    resetTransientBattleFields(copy);
    result.push(copy);

    const clone = structuredClone(source);
    clone.id = `${source.id}~mirror`;
    clone.name = `${clone.name} (Mirror)`;
    clone.team = 1;
    clone.pos = [-clone.pos[0], -clone.pos[1]];
    clone.heading = rotatedHeading(clone.heading);
    resetTransientBattleFields(clone);
    clone.turrets = clone.turrets.map((turret, index) => ({
      ...turret,
      id: turret.id.startsWith(source.id)
        ? `${clone.id}${turret.id.slice(source.id.length)}`
        : `${clone.id}_t${index}`,
      currentTargetId: null,
      currentTargetKind: undefined,
      sideTargetId: undefined,
      lastFiredTime: undefined,
      cooldownTimer: 0,
    }));
    result.push(clone);
    pairs.push([copy, clone]);
    cloneBySourceId.set(source.id, clone);
  }

  for (const [copy, clone] of pairs) {
    if (copy.flagshipId) {
      const targetClone = cloneBySourceId.get(copy.flagshipId);
      if (!targetClone) throw new Error(`Unmapped mirror flagship ${copy.flagshipId}`);
      clone.flagshipId = targetClone.id;
    } else {
      delete clone.flagshipId;
    }
  }

  assignBalancedIds(pairs, seed);
  if (result.some((ship) => ship.hullClass === "carrier")) {
    storeCarrierAuxiliaries(result);
  }
  return result;
}

function balanceAsymmetricShips(ships: ShipState[], seed: number): void {
  const byHull = new Map<string, { team0: ShipState[]; team1: ShipState[] }>();
  for (const ship of [...ships].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (ship.team !== 0 && ship.team !== 1) continue;
    let bucket = byHull.get(ship.hullClass);
    if (!bucket) {
      bucket = { team0: [], team1: [] };
      byHull.set(ship.hullClass, bucket);
    }
    if (ship.team === 0) bucket.team0.push(ship);
    else bucket.team1.push(ship);
  }
  const pairs: OptionalPair[] = [];
  for (const hull of [...byHull.keys()].sort()) {
    const { team0, team1 } = byHull.get(hull)!;
    const paired = Math.min(team0.length, team1.length);
    for (let i = 0; i < paired; i++) pairs.push([team0[i], team1[i]]);
    for (let i = paired; i < team0.length; i++) pairs.push([team0[i], undefined]);
    for (let i = paired; i < team1.length; i++) pairs.push([team1[i], undefined]);
  }
  assignBalancedIds(pairs, seed);
}

function buildCapital5v5(seed: number): ShipState[] {
  const roster: ShipState[] = [
    createHumanBroadsideGiant(0, [-2200, -520], 0, "human_giant_0"),
    createHumanBroadsideGiant(0, [-2200, 520], 0, "human_giant_1"),
    createCruiser(0, [-2850, -900], 0, "cruiser_0_0"),
    createCruiser(0, [-2850, 0], 0, "cruiser_0_1"),
    createCruiser(0, [-2850, 900], 0, "cruiser_0_2"),
  ];
  return mirrorTeamZeroRoster(roster, seed);
}

function buildCapital5v5Alien(seed: number): ShipState[] {
  const roster: ShipState[] = [
    createAlienNoseSniperGiant(0, [-2200, -520], 0, "alien_giant_0"),
    createAlienNoseSniperGiant(0, [-2200, 520], 0, "alien_giant_1"),
    createCruiser(0, [-2850, -900], 0, "cruiser_0_0"),
    createCruiser(0, [-2850, 0], 0, "cruiser_0_1"),
    createCruiser(0, [-2850, 900], 0, "cruiser_0_2"),
  ];
  return mirrorTeamZeroRoster(roster, seed);
}

function buildCapital7v7Same(seed: number): ShipState[] {
  const roster: ShipState[] = [
    createHumanBroadsideGiant(0, [-2200, 0], 0, "human_giant_0"),
    createCruiser(0, [-2850, -700], 0, "cruiser_0_0"),
    createCruiser(0, [-2850, 700], 0, "cruiser_0_1"),
    createFrigate(0, [-3300, -450], 0, "frigate_0_0"),
    createFrigate(0, [-3300, 450], 0, "frigate_0_1"),
    createCorvette(0, [-3650, -450], 0, "corvette_0_0"),
    createCorvette(0, [-3650, 450], 0, "corvette_0_1"),
  ];
  return mirrorTeamZeroRoster(roster, seed);
}

function buildMixed10v10Same(seed: number): ShipState[] {
  const roster: ShipState[] = [
    createHumanBroadsideGiant(0, [-2100, 0], 0, "human_giant_0"),
    createCruiser(0, [-2700, -850], 0, "cruiser_0_0"),
    createCruiser(0, [-2700, 850], 0, "cruiser_0_1"),
    createFrigate(0, [-3200, -900], 0, "frigate_0_0"),
    createFrigate(0, [-3200, 0], 0, "frigate_0_1"),
    createFrigate(0, [-3200, 900], 0, "frigate_0_2"),
    createCorvette(0, [-3650, -900], 0, "corvette_0_0"),
    createCorvette(0, [-3650, -300], 0, "corvette_0_1"),
    createCorvette(0, [-3650, 300], 0, "corvette_0_2"),
    createCorvette(0, [-3650, 900], 0, "corvette_0_3"),
  ];
  return mirrorTeamZeroRoster(roster, seed);
}

function buildMixed12v12Same(seed: number): ShipState[] {
  const roster: ShipState[] = [
    createHumanBroadsideGiant(0, [-2100, 0], 0, "human_giant_0"),
    createCruiser(0, [-2700, -850], 0, "cruiser_0_0"),
    createCruiser(0, [-2700, 850], 0, "cruiser_0_1"),
    createFrigate(0, [-3200, -900], 0, "frigate_0_0"),
    createFrigate(0, [-3200, 0], 0, "frigate_0_1"),
    createFrigate(0, [-3200, 900], 0, "frigate_0_2"),
    createCorvette(0, [-3650, -900], 0, "corvette_0_0"),
    createCorvette(0, [-3650, -300], 0, "corvette_0_1"),
    createCorvette(0, [-3650, 300], 0, "corvette_0_2"),
    createCorvette(0, [-3650, 900], 0, "corvette_0_3"),
    createTorpedoBomber(0, [-4200, -450], 0, "bomber_0_0"),
    createTorpedoBomber(0, [-4200, 450], 0, "bomber_0_1"),
  ];
  return mirrorTeamZeroRoster(roster, seed);
}

function buildCrossHumanVsAlien(seed: number): ShipState[] {
  const ships: ShipState[] = [
    createHumanBroadsideGiant(0, [-2200, -520], 0, "human_giant_0"),
    createHumanBroadsideGiant(0, [-2200, 520], 0, "human_giant_1"),
    createCruiser(0, [-2850, -900], 0, "cruiser_0_0"),
    createCruiser(0, [-2850, 0], 0, "cruiser_0_1"),
    createCruiser(0, [-2850, 900], 0, "cruiser_0_2"),
    createAlienNoseSniperGiant(1, [2200, -520], Math.PI, "alien_giant_0"),
    createAlienNoseSniperGiant(1, [2200, 520], Math.PI, "alien_giant_1"),
    createCruiser(1, [2850, -900], Math.PI, "cruiser_1_0"),
    createCruiser(1, [2850, 0], Math.PI, "cruiser_1_1"),
    createCruiser(1, [2850, 900], Math.PI, "cruiser_1_2"),
  ];
  balanceAsymmetricShips(ships, seed);
  return ships;
}

function buildAsymCapitalVsSwarm(seed: number): ShipState[] {
  const rng = createRng(seed);
  const ships: ShipState[] = [
    createHumanBroadsideGiant(0, [-2200, 0], 0, "human_giant_0"),
    createCruiser(0, [-2650, -700], 0, "cruiser_0_0"),
    createCruiser(0, [-2650, 700], 0, "cruiser_0_1"),
    createFrigate(0, [-3100, -450], 0, "frigate_0_0"),
    createFrigate(0, [-3100, 450], 0, "frigate_0_1"),
    createCorvette(0, [-3400, -700], 0, "corvette_0_0"),
    createCorvette(0, [-3400, 0], 0, "corvette_0_1"),
    createCorvette(0, [-3400, 700], 0, "corvette_0_2"),
  ];

  for (let i = 0; i < 6; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    ships.push(createCorvette(1, [1800 + col * 160, (row - 1) * 220], Math.PI, `corvette_1_${i}`));
  }
  for (let i = 0; i < 4; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    ships.push(createFrigate(1, [2250 + col * 210, (row - 0.5) * 560], Math.PI, `frigate_1_${i}`));
  }

  const center: Vector2 = [2200, 0];
  const mosquitoPhase = rng() * Math.PI * 2;
  for (let i = 0; i < 12; i++) {
    const angle = mosquitoPhase + (i / 12) * Math.PI * 2;
    const pos: Vector2 = [center[0] + Math.cos(angle) * 1100, center[1] + Math.sin(angle) * 1100];
    const heading = Math.atan2(-pos[1], -pos[0]);
    ships.push(createMosquito(1, pos, heading, `mosquito_1_${i}`, i % 2 === 0));
  }
  const bomberPhase = rng() * Math.PI * 2;
  for (let i = 0; i < 6; i++) {
    const angle = bomberPhase + (i / 6) * Math.PI * 2;
    const pos: Vector2 = [center[0] + Math.cos(angle) * 1650, center[1] + Math.sin(angle) * 1650];
    const heading = Math.atan2(-pos[1], -pos[0]);
    ships.push(createTorpedoBomber(1, pos, heading, `bomber_1_${i}`));
  }

  balanceAsymmetricShips(ships, seed);
  return ships;
}

export function buildCommanderFixture(id: CommanderFixtureId, seed: number): ShipState[] {
  switch (id) {
    case "capital_5v5":
      return buildCapital5v5(seed);
    case "capital_5v5_alien":
      return buildCapital5v5Alien(seed);
    case "capital_7v7_same":
      return buildCapital7v7Same(seed);
    case "mixed_10v10_same":
      return buildMixed10v10Same(seed);
    case "mixed_12v12_same":
      return buildMixed12v12Same(seed);
    case "cross_human_vs_alien":
      return buildCrossHumanVsAlien(seed);
    case "mixed_line": {
      const assembled = assembleReworkPreset("fleet_line_battle", seed);
      return mirrorTeamZeroRoster(
        assembled.filter((ship) => ship.team === 0),
        seed,
      );
    }
    case "mirror_fleet": {
      const assembled = assembleReworkPreset("fleet_vs_fleet", seed);
      return mirrorTeamZeroRoster(
        assembled.filter((ship) => ship.team === 0),
        seed,
      );
    }
    case "asym_capital_vs_swarm":
      return buildAsymCapitalVsSwarm(seed);
  }
}

/** Side-swap orientation: toggles team labels and swaps mirror-pair IDs so tie-break bias follows the swap. */
export function swapFixtureTeams(ships: ShipState[]): ShipState[] {
  // Swap team labels.
  for (const ship of ships) {
    if (ship.team === 0) ship.team = 1;
    else if (ship.team === 1) ship.team = 0;
  }
  // Swap IDs within mirrored position pairs to keep ID-based tie breaks symmetric.
  const byPos = new Map<string, ShipState[]>();
  for (const ship of ships) {
    const key = [ship.pos[0].toFixed(3), ship.pos[1].toFixed(3)].join(":");
    const list = byPos.get(key) ?? [];
    list.push(ship);
    byPos.set(key, list);
  }
  const used = new Set<string>();
  const swaps: Array<[ShipState, ShipState]> = [];
  for (const ship of ships) {
    if (used.has(ship.id)) continue;
    const mirrorKey = [(-ship.pos[0]).toFixed(3), (-ship.pos[1]).toFixed(3)].join(":");
    const candidates = (byPos.get(mirrorKey) ?? []).filter((c) => c !== ship && !used.has(c.id));
    if (candidates.length === 1) {
      swaps.push([ship, candidates[0]]);
      used.add(ship.id);
      used.add(candidates[0].id);
    }
  }
  const oldIdByShip = new Map<ShipState, string>();
  for (const ship of ships) oldIdByShip.set(ship, ship.id);
  const idMap = new Map<string, string>();
  for (const [a, b] of swaps) {
    const oldA = a.id;
    const oldB = b.id;
    a.id = oldB;
    b.id = oldA;
    idMap.set(oldA, oldB);
    idMap.set(oldB, oldA);
    if (a.hullClass === b.hullClass) {
      const tmpName = a.name;
      a.name = b.name;
      b.name = tmpName;
    }
  }
  // Remap flagship references and turret IDs (preserving mount suffixes) to match new ship IDs.
  for (const ship of ships) {
    const oldId = oldIdByShip.get(ship)!;
    if (ship.flagshipId) {
      ship.flagshipId = idMap.get(ship.flagshipId) ?? ship.flagshipId;
    }
    ship.turrets = ship.turrets.map((turret, index) => ({
      ...turret,
      id: turret.id.startsWith(oldId)
        ? `${ship.id}${turret.id.slice(oldId.length)}`
        : `${ship.id}_t${index}`,
    }));
  }
  return ships;
}

export function auditSymmetricFleet(ships: readonly ShipState[]): {
  ok: boolean;
  detail: string;
} {
  const ids = new Set<string>();
  let duplicateId = "";
  const counts: Record<string, Record<string, number>> = { "0": {}, "1": {} };
  for (const ship of ships) {
    if (ids.has(ship.id)) duplicateId = ship.id;
    ids.add(ship.id);
    if (ship.team === 0 || ship.team === 1) {
      const bucket = counts[ship.team];
      bucket[ship.hullClass] = (bucket[ship.hullClass] ?? 0) + 1;
    }
  }
  const hulls = new Set([...Object.keys(counts["0"]), ...Object.keys(counts["1"])]);
  const diffs: string[] = [];
  for (const hull of [...hulls].sort()) {
    const a = counts["0"][hull] ?? 0;
    const b = counts["1"][hull] ?? 0;
    if (a !== b) diffs.push(`${hull}:${a}/${b}`);
  }
  const total0 = Object.values(counts["0"]).reduce((sum, n) => sum + n, 0);
  const total1 = Object.values(counts["1"]).reduce((sum, n) => sum + n, 0);
  const ok = !duplicateId && diffs.length === 0 && total0 > 0 && total0 === total1;
  return {
    ok,
    detail: ok
      ? `${total0}v${total1} identical composition, unique ids`
      : `${duplicateId ? `duplicate id ${duplicateId}; ` : ""}${diffs.length ? `hull diff ${diffs.join(",")}; ` : ""}${total0}v${total1}`,
  };
}
