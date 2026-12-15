import { performance } from "node:perf_hooks";
import { configureArena, DEFAULT_ARENA_RADIUS } from "../src/engine/arenaBoundary";
import type { BattleMapId } from "../src/engine/battleMaps";
import { sharesCarrierCorridor } from "../src/engine/carrierHangar";
import type { CombatObserver } from "../src/engine/combatTelemetry";
import {
  buildFleetFromSlots,
  computeDynamicArenaRadius,
  type FleetSlot,
} from "../src/engine/fleetBuilder";
import { HARMONIC_RANGE } from "../src/engine/harmonicShieldSystem";
import { sharesShieldHaven } from "../src/engine/shieldHaven";
import { HULL_PROFILES } from "../src/engine/shipProfiles";
import { ClientCombatSimulation } from "../src/engine/simulation";
import type { HullClass, ShipState, TurretMountState, WeaponType } from "../src/types/combat";

const FIXED_STEP = 1 / 60;
const TOTAL_TICKS = 7200;
const CHECKPOINTS = [600, 1800, 3600, 7200] as const;

interface FleetEntry {
  hullClass: HullClass;
  count: number;
  groupId: number;
  wingSize?: 0 | 8 | 16;
  escortCount?: 0 | 1 | 2;
}

interface DiagScenario {
  id: string;
  name: string;
  map: BattleMapId;
  intelEnabled: boolean;
  seed: number;
  fleet: FleetEntry[];
}

const SCENARIOS: DiagScenario[] = [
  {
    id: "S1",
    name: "Mixed Capital + Carrier + Shield (Fog=ON)",
    map: "empty_void",
    intelEnabled: true,
    seed: 101,
    fleet: [
      { hullClass: "dreadnought", count: 1, groupId: 1 },
      { hullClass: "battleship", count: 2, groupId: 1 },
      { hullClass: "carrier", count: 2, groupId: 2, wingSize: 16, escortCount: 2 },
      { hullClass: "tender", count: 2, groupId: 3 },
      { hullClass: "corvette", count: 6, groupId: 4 },
    ],
  },
  {
    id: "S2",
    name: "Missile/Torpedo + Obstacles (drifting_field)",
    map: "drifting_field",
    intelEnabled: false,
    seed: 202,
    fleet: [
      { hullClass: "missile_frigate", count: 12, groupId: 1 },
      { hullClass: "cruiser", count: 6, groupId: 2 },
      { hullClass: "corvette", count: 18, groupId: 3 },
    ],
  },
  {
    id: "S3",
    name: "Capital Brawl (Big vs Big)",
    map: "empty_void",
    intelEnabled: false,
    seed: 303,
    fleet: [
      { hullClass: "dreadnought", count: 2, groupId: 1 },
      { hullClass: "battleship", count: 3, groupId: 2 },
      { hullClass: "cruiser", count: 3, groupId: 3 },
    ],
  },
  {
    id: "S4",
    name: "Escort Swarm (60v60 corvette + 4v4 frigate)",
    map: "empty_void",
    intelEnabled: false,
    seed: 404,
    fleet: [
      { hullClass: "corvette", count: 60, groupId: 1 },
      { hullClass: "missile_frigate", count: 4, groupId: 2 },
    ],
  },
];

interface CheckpointSnapshot {
  tick: number;
  alive: boolean;
  pos: [number, number];
  speed: number;
  maxSpeed: number;
  targetId: string | undefined;
  mode: string;
  dmgDealt: number;
}

interface ShipDiag {
  id: string;
  team: number;
  hullClass: HullClass;
  dmgDealt: number;
  lastDmgTick: number;
  prevTargetId: string | undefined;
  switchTicks: number[];
  oscillatedSwitch: boolean;
  velHistory: Array<[number, number]>;
  reversalCount: number;
  reversalTicks: number[];
  maxReversalsInWindow: number;
  oscillatedReversal: boolean;
  lastReversalTick: number;
  lowSpeedStreak: number;
  maxLowSpeedStreak: number;
  zeroDmgStreak: number;
  maxZeroDmgStreak: number;
  unpairedStreak: number;
  maxUnpairedStreak: number;
  overlapTicks: number;
  obstacleTicks: number;
  snapshots: CheckpointSnapshot[];
}

function fleetCostCR(entries: FleetEntry[]): number {
  let total = 0;
  for (const e of entries) {
    total += HULL_PROFILES[e.hullClass].cost * e.count;
    if (e.hullClass === "carrier") {
      total += (e.wingSize ?? 0) * HULL_PROFILES.strike_craft.cost * e.count;
      total += (e.escortCount ?? 0) * HULL_PROFILES.corvette.cost * e.count;
    }
  }
  return total;
}

function buildSlots(scenarioId: string, team: number, entries: FleetEntry[]): FleetSlot[] {
  return entries.flatMap((entry, idx) =>
    Array.from({ length: entry.count }, (_, i) => ({
      id: `${scenarioId}_T${team}_${idx}_${i}`,
      hullClass: entry.hullClass,
      groupId: entry.groupId,
      wingSize: entry.wingSize,
      escortCount: entry.escortCount,
    })),
  );
}

function shipBehaviorMode(ship: ShipState): string {
  if (!ship.isAlive) return "dead";
  if (ship.isDocked) return "docked";
  if (ship.hullClass === "strike_craft") return ship.fighterPhase ?? "wing";
  if (ship.hullClass === "tender") return "tender";
  if (ship.capitalManeuver) {
    return ship.broadsideCycle?.phase
      ? `${ship.capitalManeuver}:${ship.broadsideCycle.phase}`
      : ship.capitalManeuver;
  }
  if (ship.skirmishCycle?.phase) return `skirmish:${ship.skirmishCycle.phase}`;
  if (ship.havenState && ship.havenState !== "none") return `haven:${ship.havenState}`;
  return "cruise";
}

function formatAliveByClass(ships: ShipState[], team: number): string {
  const counts = new Map<HullClass, number>();
  let docked = 0;
  for (const s of ships) {
    if (s.team !== team || !s.isAlive) continue;
    counts.set(s.hullClass, (counts.get(s.hullClass) ?? 0) + 1);
    if (s.isDocked) docked++;
  }
  if (counts.size === 0) return "none";
  const parts = [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([hc, n]) => `${hc}:${n}`);
  return docked > 0 ? `${parts.join(", ")} (${docked} docked)` : parts.join(", ");
}

function runScenario(spec: DiagScenario): void {
  const tStart = performance.now();
  const blueSlots = buildSlots(spec.id, 0, spec.fleet);
  const redSlots = buildSlots(spec.id, 1, spec.fleet);
  const arenaRadius = computeDynamicArenaRadius(blueSlots, redSlots);
  configureArena(arenaRadius);
  const spawnX = Math.round(1100 * (arenaRadius / DEFAULT_ARENA_RADIUS));

  const sim = new ClientCombatSimulation(spec.map, { intelEnabled: spec.intelEnabled });
  const initialShips = [
    ...buildFleetFromSlots(blueSlots, 0, -spawnX, 0),
    ...buildFleetFromSlots(redSlots, 1, spawnX, Math.PI),
  ];

  // Deterministic LCG y-perturbation matching engine/scenarios.ts
  let rng = spec.seed >>> 0;
  for (const s of initialShips) {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    s.pos[1] += (rng / 0x100000000 - 0.5) * 4;
    sim.addShip(s);
  }

  const diags = new Map<string, ShipDiag>();
  const ensureDiag = (s: ShipState): ShipDiag => {
    let d = diags.get(s.id);
    if (!d) {
      d = {
        id: s.id,
        team: s.team,
        hullClass: s.hullClass,
        dmgDealt: 0,
        lastDmgTick: 0,
        prevTargetId: undefined,
        switchTicks: [],
        oscillatedSwitch: false,
        velHistory: [],
        reversalCount: 0,
        reversalTicks: [],
        maxReversalsInWindow: 0,
        oscillatedReversal: false,
        lastReversalTick: -999,
        lowSpeedStreak: 0,
        maxLowSpeedStreak: 0,
        zeroDmgStreak: 0,
        maxZeroDmgStreak: 0,
        unpairedStreak: 0,
        maxUnpairedStreak: 0,
        overlapTicks: 0,
        obstacleTicks: 0,
        snapshots: [],
      };
      diags.set(s.id, d);
    }
    return d;
  };

  let missilesLaunched = 0;
  let missilesHit = 0;

  const observer: CombatObserver = {
    onShot(_time, _ship, mount: Readonly<TurretMountState>) {
      if (mount.weapon.weaponType === "missile") {
        missilesLaunched++;
      }
    },
    onDamage(
      _target: Readonly<ShipState>,
      sourceId: string | undefined,
      _mountId: string | undefined,
      weapon: WeaponType | "ram" | "radiation",
      before: readonly number[],
    ) {
      if (weapon === "missile") {
        missilesHit++;
      }
      if (sourceId) {
        const d = diags.get(sourceId);
        if (d) {
          const dealt =
            Math.max(0, before[0] - _target.shieldCurrent) +
            Math.max(0, before[1] - _target.armorCurrent) +
            Math.max(0, before[2] - _target.hullCurrent);
          if (dealt > 0) {
            d.dmgDealt += dealt;
            d.lastDmgTick = sim.tickCount;
          }
        }
      }
    },
    onShieldRegen() {},
    onMountDecision() {},
    onProximity() {},
    onTick() {},
  };
  sim.observer = observer;

  let overlapPairTicks = 0;
  let peakOverlapPairs = 0;
  let maxOverlapPen = 0;
  const overlapShips = new Set<string>();

  let obstaclePenTicks = 0;
  let peakObstaclePens = 0;
  let maxObstaclePen = 0;
  const obstaclePenShips = new Set<string>();

  const checkpointLines: string[] = [];
  const shipById = new Map<string, ShipState>();
  const activeShips: ShipState[] = [];
  const teamAliveNonDocked = [0, 0];
  const teamNonTenderAlive = [0, 0];

  for (let tick = 1; tick <= TOTAL_TICKS; tick++) {
    if (sim.winner === -1) break;
    sim.update(FIXED_STEP);

    shipById.clear();
    activeShips.length = 0;
    teamAliveNonDocked[0] = 0;
    teamAliveNonDocked[1] = 0;
    teamNonTenderAlive[0] = 0;
    teamNonTenderAlive[1] = 0;

    for (const s of sim.ships) {
      shipById.set(s.id, s);
      ensureDiag(s);
      if (s.isAlive && !s.isDocked) {
        activeShips.push(s);
        teamAliveNonDocked[s.team]++;
        if (s.hullClass !== "tender") teamNonTenderAlive[s.team]++;
      }
    }

    // 1. Pairwise ship overlap (excluding nested shield haven guests and carrier corridor)
    let tickOverlapPairs = 0;
    for (let i = 0; i < activeShips.length; i++) {
      const a = activeShips[i];
      for (let j = i + 1; j < activeShips.length; j++) {
        const b = activeShips[j];
        const threshold = (a.size + b.size) * 0.85;
        const dx = a.pos[0] - b.pos[0];
        if (dx > threshold || dx < -threshold) continue;
        const dy = a.pos[1] - b.pos[1];
        if (dy > threshold || dy < -threshold) continue;
        if (sharesShieldHaven(a, b) || sharesCarrierCorridor(a, b)) continue;
        const distSq = dx * dx + dy * dy;
        if (distSq < threshold * threshold) {
          const dist = Math.sqrt(distSq);
          const pen = 1 - dist / (a.size + b.size);
          if (pen > maxOverlapPen) maxOverlapPen = pen;
          tickOverlapPairs++;
          overlapPairTicks++;
          overlapShips.add(a.id);
          overlapShips.add(b.id);
          diags.get(a.id)!.overlapTicks++;
          diags.get(b.id)!.overlapTicks++;
        }
      }
    }
    if (tickOverlapPairs > peakOverlapPairs) peakOverlapPairs = tickOverlapPairs;

    // 2. Asteroid-hull penetrations
    let tickObsPens = 0;
    if (sim.mapObstacles.length > 0) {
      for (const s of activeShips) {
        for (const obs of sim.mapObstacles) {
          const threshold = obs.radius + s.size * 0.85;
          const dx = s.pos[0] - obs.pos[0];
          const dy = s.pos[1] - obs.pos[1];
          const distSq = dx * dx + dy * dy;
          if (distSq < threshold * threshold) {
            const dist = Math.sqrt(distSq);
            const pen = (obs.radius + s.size - dist) / Math.max(1, s.size);
            if (pen > maxObstaclePen) maxObstaclePen = pen;
            tickObsPens++;
            obstaclePenTicks++;
            obstaclePenShips.add(s.id);
            diags.get(s.id)!.obstacleTicks++;
          }
        }
      }
      if (tickObsPens > peakObstaclePens) peakObstaclePens = tickObsPens;
    }

    // 3. Per-ship oscillation, stalls, shield pairing
    for (const s of activeShips) {
      const d = diags.get(s.id)!;
      const speed = Math.hypot(s.velocity[0], s.velocity[1]);

      // Target switching oscillation (>8 switches in 120 ticks without prev target dying)
      const curTarget = s.navigationTargetId;
      if (d.prevTargetId && curTarget && d.prevTargetId !== curTarget) {
        const prevShip = shipById.get(d.prevTargetId);
        if (prevShip?.isAlive) {
          d.switchTicks.push(tick);
          while (d.switchTicks.length > 0 && tick - d.switchTicks[0] > 120) {
            d.switchTicks.shift();
          }
          if (d.switchTicks.length > 8) d.oscillatedSwitch = true;
        }
      }
      d.prevTargetId = curTarget;

      // Nearest enemy distance for close-dogfight exclusion
      let nearestEnemyDistSq = Infinity;
      for (const other of activeShips) {
        if (other.team === s.team) continue;
        const dx = other.pos[0] - s.pos[0];
        const dy = other.pos[1] - s.pos[1];
        const dSq = dx * dx + dy * dy;
        if (dSq < nearestEnemyDistSq) nearestEnemyDistSq = dSq;
      }
      const inCloseDogfight = nearestEnemyDistSq <= Math.pow(Math.max(250, s.size * 3), 2);

      // Rapid heading reversal: dot(v_t, v_{t-10}) < -0.5, >=4 reversals within 60 ticks at >0.15*maxSpeed outside 250u
      const minMoveSpeed = s.maxSpeed * 0.1;
      const revMinSpeed = s.maxSpeed * 0.15;
      d.velHistory.push([s.velocity[0], s.velocity[1]]);
      if (d.velHistory.length > 11) d.velHistory.shift();
      if (d.velHistory.length === 11 && !inCloseDogfight && speed > revMinSpeed) {
        const [vx0, vy0] = d.velHistory[0];
        const speed0 = Math.hypot(vx0, vy0);
        if (speed0 > revMinSpeed) {
          const dot = (s.velocity[0] * vx0 + s.velocity[1] * vy0) / (speed * speed0);
          if (dot < -0.5 && tick - d.lastReversalTick >= 10) {
            d.reversalCount++;
            d.lastReversalTick = tick;
            d.reversalTicks.push(tick);
            while (d.reversalTicks.length > 0 && tick - d.reversalTicks[0] > 60) {
              d.reversalTicks.shift();
            }
            if (d.reversalTicks.length > d.maxReversalsInWindow) {
              d.maxReversalsInWindow = d.reversalTicks.length;
            }
            if (d.reversalTicks.length >= 4) d.oscillatedReversal = true;
          }
        }
      }

      // Stalls / Idle (non-carrier, non-docked, while enemies remain alive)
      const enemiesAlive = teamAliveNonDocked[1 - s.team] > 0;
      if (s.hullClass !== "carrier" && enemiesAlive) {
        if (speed < minMoveSpeed) {
          d.lowSpeedStreak++;
          if (d.lowSpeedStreak > d.maxLowSpeedStreak) d.maxLowSpeedStreak = d.lowSpeedStreak;
        } else {
          d.lowSpeedStreak = 0;
        }

        if (d.lastDmgTick < tick - 1) {
          d.zeroDmgStreak++;
          if (d.zeroDmgStreak > d.maxZeroDmgStreak) d.maxZeroDmgStreak = d.zeroDmgStreak;
        } else {
          d.zeroDmgStreak = 0;
        }
      } else {
        d.lowSpeedStreak = 0;
        d.zeroDmgStreak = 0;
      }

      // Shield pairing for tender (shield_frigate)
      if (s.hullClass === "tender" && teamNonTenderAlive[s.team] > 0) {
        let hasAllyInShield = false;
        for (const ally of activeShips) {
          if (ally.team !== s.team || ally.id === s.id || ally.hullClass === "tender") continue;
          const dx = ally.pos[0] - s.pos[0];
          const dy = ally.pos[1] - s.pos[1];
          if (dx * dx + dy * dy <= HARMONIC_RANGE * HARMONIC_RANGE) {
            hasAllyInShield = true;
            break;
          }
        }
        if (!hasAllyInShield) {
          d.unpairedStreak++;
          if (d.unpairedStreak > d.maxUnpairedStreak) d.maxUnpairedStreak = d.unpairedStreak;
        } else {
          d.unpairedStreak = 0;
        }
      }
    }

    // Checkpoints
    if ((CHECKPOINTS as readonly number[]).includes(tick)) {
      for (const d of diags.values()) {
        const s = shipById.get(d.id);
        if (s && s.isAlive) {
          d.snapshots.push({
            tick,
            alive: true,
            pos: [Math.round(s.pos[0]), Math.round(s.pos[1])],
            speed: Math.round(Math.hypot(s.velocity[0], s.velocity[1])),
            maxSpeed: Math.round(s.maxSpeed),
            targetId: s.navigationTargetId,
            mode: shipBehaviorMode(s),
            dmgDealt: Math.round(d.dmgDealt),
          });
        } else {
          d.snapshots.push({
            tick,
            alive: false,
            pos: [0, 0],
            speed: 0,
            maxSpeed: 0,
            targetId: undefined,
            mode: "dead",
            dmgDealt: Math.round(d.dmgDealt),
          });
        }
      }

      const bDmg = Math.round(sim.stats[0].damageDealt);
      const rDmg = Math.round(sim.stats[1].damageDealt);
      const bKills = sim.stats[1].shipsLost;
      const rKills = sim.stats[0].shipsLost;
      const winStr =
        sim.winner === null ? "ongoing" : sim.winner === 0 ? "BLUE" : sim.winner === 1 ? "RED" : "DRAW";
      checkpointLines.push(
        `  @${(tick / 60).toFixed(0).padStart(3)}s | win=${winStr.padEnd(7)} | B[dmg=${bDmg}, kills=${bKills}] (${formatAliveByClass(sim.ships, 0)}) | R[dmg=${rDmg}, kills=${rKills}] (${formatAliveByClass(sim.ships, 1)})`,
      );
    }
  }

  // Summarize anomalies
  const allDiags = [...diags.values()];
  const switchOscillators = allDiags.filter((d) => d.oscillatedSwitch);
  const reversalOscillators = allDiags.filter((d) => d.oscillatedReversal);
  const lowSpeedStalls = allDiags.filter((d) => d.maxLowSpeedStreak > 300);
  const zeroDmgStalls = allDiags.filter((d) => d.maxZeroDmgStreak > 600);
  const unpairedTenders = allDiags.filter((d) => d.maxUnpairedStreak > 300);

  const missilesIntercepted = sim.stats[0].missilesIntercepted + sim.stats[1].missilesIntercepted;
  const missilesInFlight = sim.projectiles.filter(
    (p) => p.weaponType === "missile" && !p.isFlakBurst,
  ).length;
  const missilesExpired = Math.max(
    0,
    missilesLaunched - missilesHit - missilesIntercepted - missilesInFlight,
  );

  const elapsedMs = (performance.now() - tStart).toFixed(0);
  const crPerSide = fleetCostCR(spec.fleet);

  console.log(`\n=== ${spec.id}: ${spec.name} | ${crPerSide} CR/side | arenaR=${arenaRadius} | spawnX=${spawnX} | ${elapsedMs}ms ===`);
  for (const line of checkpointLines) console.log(line);

  console.log(
    `  Overlap: pairTicks=${overlapPairTicks}, peakPairs=${peakOverlapPairs}, ships=${overlapShips.size}, maxPen=${(maxOverlapPen * 100).toFixed(0)}%` +
      (sim.mapObstacles.length > 0
        ? ` | ObstaclePen: shipTicks=${obstaclePenTicks}, peak=${peakObstaclePens}, ships=${obstaclePenShips.size}, maxPen=${(maxObstaclePen * 100).toFixed(0)}%`
        : ""),
  );
  console.log(
    `  Oscillation: targetSwitch(>8/120t)=${switchOscillators.length}, headingRev(>=4/60t)=${reversalOscillators.length}` +
      ` | Stalls: lowSpeed(>300t)=${lowSpeedStalls.length}, zeroDmg(>600t)=${zeroDmgStalls.length}` +
      (allDiags.some((d) => d.hullClass === "tender")
        ? ` | TenderUnpaired(>300t)=${unpairedTenders.length}`
        : ""),
  );
  console.log(
    `  Missiles: launched=${missilesLaunched}, hit=${missilesHit}, intercepted=${missilesIntercepted}, expired=${missilesExpired}, inFlight=${missilesInFlight}`,
  );

  // Outlier scoring + 1 deterministic active ship
  const scoreOutlier = (d: ShipDiag): number =>
    d.overlapTicks * 2 +
    d.obstacleTicks * 4 +
    (d.oscillatedSwitch ? 400 : 0) +
    (d.oscillatedReversal ? 400 : 0) +
    (d.maxLowSpeedStreak > 300 ? d.maxLowSpeedStreak : 0) +
    (d.maxZeroDmgStreak > 600 ? d.maxZeroDmgStreak * 0.5 : 0) +
    (d.maxUnpairedStreak > 300 ? d.maxUnpairedStreak : 0);

  const outliers = allDiags
    .map((d) => ({ d, score: scoreOutlier(d) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((x) => x.d);

  const outlierIds = new Set(outliers.map((o) => o.id));
  const activePool = allDiags.filter(
    (d) => !outlierIds.has(d.id) && d.dmgDealt > 0 && d.snapshots.some((s) => s.alive),
  );
  const sampleActive =
    activePool.length > 0 ? activePool[spec.seed % activePool.length] : undefined;

  const samples = sampleActive ? [...outliers, sampleActive] : outliers;
  if (samples.length > 0) {
    console.log("  Sample Timelines:");
    for (const d of samples) {
      const tag = outlierIds.has(d.id)
        ? `OUTLIER(ov=${d.overlapTicks},obs=${d.obstacleTicks},rev=${d.maxReversalsInWindow},sw=${d.oscillatedSwitch ? 1 : 0},lowSpd=${d.maxLowSpeedStreak},zeroDmg=${d.maxZeroDmgStreak},unpair=${d.maxUnpairedStreak})`
        : "ACTIVE";
      const pts = d.snapshots
        .map((s) =>
          s.alive
            ? `${(s.tick / 60).toFixed(0)}s:(${s.pos[0]},${s.pos[1]}) v=${s.speed}/${s.maxSpeed} tgt=${s.targetId ?? "-"} [${s.mode}] dmg=${s.dmgDealt}`
            : `${(s.tick / 60).toFixed(0)}s:DEAD(dmg=${s.dmgDealt})`,
        )
        .join(" -> ");
      console.log(`    ${d.id} (${d.hullClass}) [${tag}]: ${pts}`);
    }
  }
}

for (const spec of SCENARIOS) {
  runScenario(spec);
}
