import type { ShipState, TurretMountState, Vector2 } from "../types/combat";
import { compareById, vecDistanceSqCoords } from "./math2d";
import { MediumSquadState } from "./mediumSquadSystem";
import { ProjectileSpatialGrid } from "./projectileSpatialGrid";
import { SeparationSpatialGrid } from "./separationSpatialGrid";
import { isCapitalShip, shieldEnvelopeRadius } from "./shieldGeometry";
import { flakThreatRadius, HULL_PROFILES } from "./shipProfiles";

export { CORVETTE_FLAK_THREAT_RADIUS } from "./shipProfiles";

export function shipPhaseHash(id: string): number {
  let seed = 2166136261;
  for (let i = 0; i < id.length; i++) seed = Math.imul(seed ^ id.charCodeAt(i), 16777619);
  seed = Math.imul(seed ^ (seed >>> 16), 0x85ebca6b);
  seed = Math.imul(seed ^ (seed >>> 13), 0xc2b2ae35);
  return (seed ^ (seed >>> 16)) >>> 0;
}

const contexts = new WeakMap<ShipState[], NavigationContext>();

export interface TeamDensity {
  get(team: number): number | undefined;
}

class TacticalDensityMap implements TeamDensity {
  constructor(
    private readonly team0: number,
    private readonly team1: number,
    private readonly extra?: Map<number, number>,
  ) {}

  get(team: number): number | undefined {
    if (team === 0) return this.team0 || undefined;
    if (team === 1) return this.team1 || undefined;
    return this.extra?.get(team);
  }
}

export interface WreckCluster {
  center: Vector2;
  velocity: Vector2;
  baseRadius: number;
}

const WRECK_CLUSTER_HORIZON = 2.5;

export function clusterWrecks(
  wrecks: readonly ShipState[],
  heavy: boolean,
  shipSize: number,
): WreckCluster[] {
  const clusters: WreckCluster[] = [];
  if (!heavy) {
    for (const wreck of wrecks) {
      clusters.push({
        center: [wreck.pos[0], wreck.pos[1]],
        velocity: [wreck.velocity[0], wreck.velocity[1]],
        baseRadius: wreck.size,
      });
    }
    return clusters;
  }
  const pending = new Set(wrecks);
  const thresholdOffset = shipSize * 2 + 15;
  for (const wreck of wrecks) {
    if (!pending.delete(wreck)) continue;
    const group = [wreck];
    for (let i = 0; i < group.length; i++) {
      const member = group[i];
      const mx = member.pos[0];
      const my = member.pos[1];
      const mpx = mx + member.velocity[0] * WRECK_CLUSTER_HORIZON;
      const mpy = my + member.velocity[1] * WRECK_CLUSTER_HORIZON;
      for (const peer of pending) {
        const now = Math.hypot(mx - peer.pos[0], my - peer.pos[1]);
        const projected = Math.hypot(
          mpx - (peer.pos[0] + peer.velocity[0] * WRECK_CLUSTER_HORIZON),
          mpy - (peer.pos[1] + peer.velocity[1] * WRECK_CLUSTER_HORIZON),
        );
        if (Math.min(now, projected) > member.size + peer.size + thresholdOffset) continue;
        pending.delete(peer);
        group.push(peer);
      }
    }
    let sumX = 0;
    let sumY = 0;
    let sumVx = 0;
    let sumVy = 0;
    for (const member of group) {
      sumX += member.pos[0];
      sumY += member.pos[1];
      sumVx += member.velocity[0];
      sumVy += member.velocity[1];
    }
    const invLen = 1 / group.length;
    const cx = sumX * invLen;
    const cy = sumY * invLen;
    const vx = sumVx * invLen;
    const vy = sumVy * invLen;
    const pcx = cx + vx * WRECK_CLUSTER_HORIZON;
    const pcy = cy + vy * WRECK_CLUSTER_HORIZON;
    let baseRadius = 0;
    for (const member of group) {
      const now = Math.hypot(member.pos[0] - cx, member.pos[1] - cy);
      const projected = Math.hypot(
        member.pos[0] + member.velocity[0] * WRECK_CLUSTER_HORIZON - pcx,
        member.pos[1] + member.velocity[1] * WRECK_CLUSTER_HORIZON - pcy,
      );
      baseRadius = Math.max(baseRadius, member.size + Math.max(now, projected));
    }
    clusters.push({
      center: [cx, cy],
      velocity: [vx, vy],
      baseRadius,
    });
  }
  return clusters;
}

interface CachedNeighborhood {
  tick: number;
  posX: number;
  posY: number;
  fleetSignature: number;
  anchor: ShipState | undefined;
  safe: boolean;
  density: TeamDensity;
  isolated: boolean;
}

export interface CachedTargetDecision {
  tick: number;
  fleetSignature: number;
  orderPriority: string;
  orderStance: string;
  target: ShipState | null;
}

export interface CachedSupportDecision {
  tick: number;
  fleetSignature: number;
  rescueTick: number;
  rescueTarget: ShipState | undefined;
  anchor: ShipState | undefined;
  threat: ShipState | undefined;
  routeRisk: number;
  hasRescueTarget: boolean;
  rescueTargetId: string | undefined;
}

export interface CachedEscortDecision {
  tick: number;
  fleetSignature: number;
  anchor: ShipState | undefined;
  standoff: number;
  flakChecked: boolean;
  flakCapital: ShipState | undefined;
  flakThreat: ShipState | undefined;
  flakStandoff: number;
}

export interface CachedCapitalIntentDecision {
  tick: number;
  fleetSignature: number;
  target: ShipState;
  orderPriority: string;
  orderStance: string;
  damagedWeight: number;
  gun: TurretMountState | undefined;
  radius: number;
  standoffThreshold: number;
  hasHostileDreadnought: boolean;
  hasNonFighterEnemy: boolean;
}

export interface CachedSafeRally {
  tick: number;
  fleetSignature: number;
  target: ShipState;
  heading: number;
  standoff: number;
  memberCount: number;
  distance: number;
}

export interface TeamCentroid {
  enemySumX: number;
  enemySumY: number;
  enemyCount: number;
  hasHostileDreadnought: boolean;
  hasNonFighterEnemy: boolean;
  enemyCombatSumX: number;
  enemyCombatSumY: number;
  enemyCombatCount: number;
  capitalSumX: number;
  capitalSumY: number;
  capitalVx: number;
  capitalVy: number;
  capitalCount: number;
  weaveCount: number;
  skirmishLeaders: Map<ShipState["hullClass"], ShipState>;
}

/** Battle-local cadence and exact membership invalidation, including same-count replacements. */
export class NavigationNeighborhoodCache {
  readonly separationGrid = new SeparationSpatialGrid();
  readonly projectileGrid = new ProjectileSpatialGrid();
  readonly neighborhoods = new WeakMap<ShipState, CachedNeighborhood>();
  readonly nonFighterTargets = new WeakMap<ShipState, CachedTargetDecision>();
  readonly supportDecisions = new WeakMap<ShipState, CachedSupportDecision>();
  readonly escortDecisions = new WeakMap<ShipState, CachedEscortDecision>();
  readonly capitalIntentDecisions = new WeakMap<ShipState, CachedCapitalIntentDecision>();
  readonly safeRallyCache = new Map<string, CachedSafeRally>();
  readonly mediumSquads = new MediumSquadState();
  reusableContext?: NavigationContext;
  tick = 0;
  fleetSignature = 0;
  private members: Array<{
    ship: ShipState;
    team: number;
    hullClass: ShipState["hullClass"];
    flagshipId: ShipState["flagshipId"];
    havenRadiusMultiplier: ShipState["havenRadiusMultiplier"];
  }> = [];

  advance(ships: ShipState[]): void {
    this.tick++;
    const unchanged =
      ships.length === this.members.length &&
      ships.every((ship, index) => {
        const previous = this.members[index];
        return (
          previous.ship === ship &&
          previous.team === ship.team &&
          previous.hullClass === ship.hullClass &&
          previous.flagshipId === ship.flagshipId &&
          previous.havenRadiusMultiplier === ship.havenRadiusMultiplier
        );
      });
    if (unchanged) return;
    this.fleetSignature++;
    this.members = ships.map((ship) => ({
      ship,
      team: ship.team,
      hullClass: ship.hullClass,
      flagshipId: ship.flagshipId,
      havenRadiusMultiplier: ship.havenRadiusMultiplier,
    }));
  }
}

type AssignmentCounts = Map<number, Map<number, Map<string, number>>>;
type WingCenters = Map<number, Map<string, { pos: Vector2; count: number }>>;

export const EW_JAM_RADIUS = 600;
export const EW_JAM_RADIUS_SQ = EW_JAM_RADIUS * EW_JAM_RADIUS;

export function isJammedByEnemyEw(
  x: number,
  y: number,
  team: number,
  navContext?: NavigationContext,
): boolean {
  if (!navContext || navContext.ewCount === 0) return false;
  const enemyTeam: 0 | 1 | null = team === 0 ? 1 : team === 1 ? 0 : null;
  if (enemyTeam === null) return false;
  const jammers = navContext.ewByTeam[enemyTeam];
  for (let i = 0; i < jammers.length; i++) {
    const j = jammers[i];
    const dx = x - j.pos[0];
    const dy = y - j.pos[1];
    if (dx * dx + dy * dy <= EW_JAM_RADIUS_SQ) return true;
  }
  return false;
}

export function isInAlliedEwAura(ship: ShipState, navContext?: NavigationContext): boolean {
  if (!navContext || navContext.ewCount === 0) return false;
  if (ship.team !== 0 && ship.team !== 1) return false;
  const jammers = navContext.ewByTeam[ship.team];
  for (let i = 0; i < jammers.length; i++) {
    const j = jammers[i];
    const dx = ship.pos[0] - j.pos[0];
    const dy = ship.pos[1] - j.pos[1];
    if (dx * dx + dy * dy <= EW_JAM_RADIUS_SQ) return true;
  }
  return false;
}

export interface SpinalOrBeamTurretEntry {
  enemy: ShipState;
  turret: TurretMountState;
  isSpinal: boolean;
  isBeam: boolean;
  forwardX: number;
  forwardY: number;
  muzzleX: number;
  muzzleY: number;
  tanArc: number;
  range: number;
}

interface CachedShipTurretProfile {
  turretsRef: ShipState["turrets"];
  turretCount: number;
  hullClass: ShipState["hullClass"];
  spinalOrBeamEntries: readonly SpinalOrBeamTurretEntry[];
  hasPointDefense: boolean;
  maxPdRange: number;
}

const EMPTY_SPINAL_OR_BEAM_ENTRIES: readonly SpinalOrBeamTurretEntry[] = [];
const shipTurretProfileCache = new WeakMap<ShipState, CachedShipTurretProfile>();

export function getShipMaxPdRange(ship: ShipState): number {
  const turrets = ship.turrets;
  const cached = shipTurretProfileCache.get(ship);
  if (
    cached &&
    cached.turretsRef === turrets &&
    cached.turretCount === turrets.length &&
    cached.hullClass === ship.hullClass
  ) {
    return cached.maxPdRange;
  }
  let maxPdRange = 0;
  for (let t = 0; t < turrets.length; t++) {
    const turret = turrets[t];
    if (turret.weapon.weaponType === "point_defense") {
      const range = turret.weapon.range + 80;
      if (range > maxPdRange) maxPdRange = range;
    }
  }
  return maxPdRange;
}

export class NavigationContext {
  readonly ewByTeam: readonly [ShipState[], ShipState[]] = [[], []];
  ewCount = 0;
  readonly byId = new Map<string, ShipState>();
  readonly teams = new Map<number, ShipState[]>();
  readonly teamEnemies = new Map<number, ShipState[]>();
  readonly spinalOrBeamEnemiesByTeam = new Map<number, ShipState[]>();
  readonly spinalOrBeamTurretsByTeam = new Map<number, SpinalOrBeamTurretEntry[]>();
  readonly pointDefenseEnemiesByTeam = new Map<number, ShipState[]>();
  readonly teamEnemyCapitals = new Map<number, ShipState[]>();
  readonly enemyStrikeCountByTeam = new Map<number, number>();
  readonly spatialScaleCache = new Map<ShipState, number>();
  readonly pursuitLimitCache = new Map<ShipState, number>();
  readonly aliveCapitals: ShipState[] = [];
  readonly capitalsByTeam = new Map<number, ShipState[]>();
  readonly hulls = new Map<ShipState["hullClass"], ShipState[]>();
  readonly corvettes: ShipState[] = [];
  readonly corvettesByTeam: readonly [ShipState[], ShipState[]] = [[], []];
  hasExtraTeamCorvettes = false;
  readonly flakRadiusSq = new Map<ShipState, number>();
  readonly largeObstacles: ShipState[] = [];
  readonly anchors = new Map<ShipState, ShipState | undefined>();
  readonly anchorsByTeam = new Map<number, ShipState[]>();
  readonly havenOccupancyByTeam = new Map<number, Map<string, number>>();
  readonly safe = new Map<ShipState, boolean>();
  readonly isolated = new Map<ShipState, boolean>();
  readonly localDensity = new Map<ShipState, TeamDensity>();
  readonly packs = new Map<ShipState, ShipState[]>();
  readonly capitalAssignments = new Map<number, Map<string, number>>();
  readonly navigationAssignments: AssignmentCounts = new Map();
  readonly dogfightAssignments: AssignmentCounts = new Map();
  wingCenters: WingCenters | undefined;
  activeWrecks!: ShipState[];
  separationGrid!: SeparationSpatialGrid;
  projectileGrid!: ProjectileSpatialGrid;
  mediumSquads!: MediumSquadState;
  tick!: number;
  tickEpoch = 0;
  fleetSignature!: number;
  hasCapitals = false;
  hasCapitalObstacles = false;
  maxNonCapitalObstacleSize = 0;
  cache!: NavigationNeighborhoodCache;
  persistentCache!: boolean;
  private readonly nonFighterTeams = new Set<number>();
  private readonly wreckClusters = new Map<number, WreckCluster[]>();
  private readonly activeWrecksScratch: ShipState[] = [];
  private readonly activeShipsScratch: ShipState[] = [];
  private readonly spinalOrBeamScratch: ShipState[] = [];
  private readonly spinalOrBeamTurretsScratch: SpinalOrBeamTurretEntry[] = [];
  private readonly spinalOrBeamTurretArrayPool: SpinalOrBeamTurretEntry[][] = [];
  private readonly strikeByTeamScratch = new Map<number, number>();
  private readonly pointDefenseScratch: ShipState[] = [];
  private readonly shipOrderScratch = new Map<ShipState, number>();
  private readonly capitalsScratch: ShipState[] = [];
  private readonly capitalSetScratch = new Set<ShipState>();
  private readonly flakScratch: ShipState[] = [];
  private readonly flakFearByTeam = new Map<number, Map<ShipState, number>>();
  private readonly arrayPool: ShipState[][] = [];
  private readonly stringNumberMapPool: Map<string, number>[] = [];
  private readonly groupMapPool: Map<number, Map<string, number>>[] = [];
  private readonly teamCentroids = new Map<number, TeamCentroid>();
  private readonly teamCentroidPool: TeamCentroid[] = [];

  constructor(
    ships: ShipState[],
    cache?: NavigationNeighborhoodCache,
    activeWrecks?: ShipState[],
  ) {
    this.reset(ships, cache, activeWrecks);
  }

  private clearShipArrayMap(map: Map<unknown, ShipState[]>): void {
    for (const arr of map.values()) {
      arr.length = 0;
      this.arrayPool.push(arr);
    }
    map.clear();
  }

  private clearStringNumberMapMap(map: Map<number, Map<string, number>>): void {
    for (const inner of map.values()) {
      inner.clear();
      this.stringNumberMapPool.push(inner);
    }
    map.clear();
  }

  private clearAssignmentCounts(counts: AssignmentCounts): void {
    for (const groups of counts.values()) {
      for (const targets of groups.values()) {
        targets.clear();
        this.stringNumberMapPool.push(targets);
      }
      groups.clear();
      this.groupMapPool.push(groups);
    }
    counts.clear();
  }

  reset(
    ships: ShipState[],
    cache?: NavigationNeighborhoodCache,
    activeWrecks?: ShipState[],
  ): void {
    this.tickEpoch++;
    this.byId.clear();
    this.clearShipArrayMap(this.teams);
    this.clearShipArrayMap(this.teamEnemies);
    this.clearShipArrayMap(this.spinalOrBeamEnemiesByTeam);
    for (const arr of this.spinalOrBeamTurretsByTeam.values()) {
      arr.length = 0;
      this.spinalOrBeamTurretArrayPool.push(arr);
    }
    this.spinalOrBeamTurretsByTeam.clear();
    this.spinalOrBeamTurretsScratch.length = 0;
    this.enemyStrikeCountByTeam.clear();
    this.spatialScaleCache.clear();
    this.pursuitLimitCache.clear();
    this.strikeByTeamScratch.clear();
    this.clearShipArrayMap(this.pointDefenseEnemiesByTeam);
    this.clearShipArrayMap(this.teamEnemyCapitals);
    this.aliveCapitals.length = 0;
    this.ewByTeam[0].length = 0;
    this.ewByTeam[1].length = 0;
    this.ewCount = 0;
    this.clearShipArrayMap(this.capitalsByTeam);
    this.clearShipArrayMap(this.hulls);
    for (const inner of this.flakFearByTeam.values()) inner.clear();
    this.corvettes.length = 0;
    this.corvettesByTeam[0].length = 0;
    this.corvettesByTeam[1].length = 0;
    this.hasExtraTeamCorvettes = false;
    this.flakRadiusSq.clear();
    this.largeObstacles.length = 0;
    this.anchors.clear();
    this.clearShipArrayMap(this.anchorsByTeam);
    this.clearStringNumberMapMap(this.havenOccupancyByTeam);
    this.safe.clear();
    this.isolated.clear();
    this.localDensity.clear();
    this.packs.clear();
    this.clearStringNumberMapMap(this.capitalAssignments);
    this.clearAssignmentCounts(this.navigationAssignments);
    this.clearAssignmentCounts(this.dogfightAssignments);
    this.wingCenters = undefined;
    this.wreckClusters.clear();
    for (const centroid of this.teamCentroids.values()) {
      centroid.skirmishLeaders.clear();
      this.teamCentroidPool.push(centroid);
    }
    this.teamCentroids.clear();

    this.persistentCache = cache !== undefined;
    this.hasCapitals = false;
    this.hasCapitalObstacles = false;
    this.maxNonCapitalObstacleSize = 0;
    this.nonFighterTeams.clear();
    const resolvedCache = cache ?? new NavigationNeighborhoodCache();
    this.cache = resolvedCache;
    this.separationGrid = resolvedCache.separationGrid;
    this.separationGrid.rebuild(ships);
    this.projectileGrid = resolvedCache.projectileGrid;
    this.projectileGrid.clear();
    this.mediumSquads = resolvedCache.mediumSquads.update(ships);
    if (activeWrecks) {
      this.activeWrecks = activeWrecks;
      for (let i = 0; i < activeWrecks.length; i++) {
        const wreck = activeWrecks[i];
        if (!wreck.isDocked && (wreck.isAlive || wreck.isDebris)) {
          if (isCapitalShip(wreck)) this.hasCapitalObstacles = true;
          else if (wreck.size > this.maxNonCapitalObstacleSize) {
            this.maxNonCapitalObstacleSize = wreck.size;
          }
        }
      }
    } else {
      this.activeWrecksScratch.length = 0;
      this.activeWrecks = this.activeWrecksScratch;
    }
    const activeShips = this.activeShipsScratch;
    activeShips.length = 0;
    let totalActiveStrikeCraft = 0;
    const strikeByTeam = this.strikeByTeamScratch;
    for (const ship of ships) {
      this.byId.set(ship.id, ship);
      if (!ship.isDocked && (ship.isAlive || ship.isDebris)) {
        const capObstacle = isCapitalShip(ship);
        if (capObstacle) this.hasCapitalObstacles = true;
        else if (ship.size > this.maxNonCapitalObstacleSize) {
          this.maxNonCapitalObstacleSize = ship.size;
        }
        if (capObstacle || ship.size >= 30) {
          this.largeObstacles.push(ship);
        }
      }
      if (!ship.isAlive) continue;
      const capital = isCapitalShip(ship);
      if (capital) {
        this.hasCapitals = true;
        this.aliveCapitals.push(ship);
      }
      if (ship.isDebris && !activeWrecks) this.activeWrecks.push(ship);
      if (!ship.isDebris) {
        if (
          ship.hullClass === "ew_frigate" &&
          !ship.isDocked &&
          (ship.team === 0 || ship.team === 1)
        ) {
          this.ewByTeam[ship.team].push(ship);
          this.ewCount++;
        }
        if (ship.hullClass === "corvette") {
          this.corvettes.push(ship);
          if (ship.team === 0 || ship.team === 1) {
            this.corvettesByTeam[ship.team].push(ship);
          } else {
            this.hasExtraTeamCorvettes = true;
          }
          const radius = flakThreatRadius(ship);
          this.flakRadiusSq.set(ship, radius > 0 ? radius * radius : 0);
        }
        if (isCapitalShip(ship) || ship.hullClass === "corvette") {
          let anchors = this.anchorsByTeam.get(ship.team);
          if (!anchors) {
            anchors = this.arrayPool.pop() ?? [];
            this.anchorsByTeam.set(ship.team, anchors);
          }
          anchors.push(ship);
        }
        if (ship.safeHavenId !== undefined && ship.safeHavenId !== null) {
          let occupancy = this.havenOccupancyByTeam.get(ship.team);
          if (!occupancy) {
            occupancy = this.stringNumberMapPool.pop() ?? new Map<string, number>();
            this.havenOccupancyByTeam.set(ship.team, occupancy);
          }
          occupancy.set(ship.safeHavenId, (occupancy.get(ship.safeHavenId) ?? 0) + 1);
        }
      }
      this.adjust(this.dogfightAssignments, ship, ship.dogfightTargetId, 1);
      if (ship.isDocked || ship.isDebris) continue;
      if (capital) {
        let teamCapitals = this.capitalsByTeam.get(ship.team);
        if (!teamCapitals) {
          teamCapitals = this.arrayPool.pop() ?? [];
          this.capitalsByTeam.set(ship.team, teamCapitals);
        }
        teamCapitals.push(ship);
      }
      if (ship.hullClass !== "strike_craft") this.nonFighterTeams.add(ship.team);
      else {
        totalActiveStrikeCraft++;
        strikeByTeam.set(ship.team, (strikeByTeam.get(ship.team) ?? 0) + 1);
      }
      activeShips.push(ship);
      let team = this.teams.get(ship.team);
      if (!team) {
        team = this.arrayPool.pop() ?? [];
        this.teams.set(ship.team, team);
      }
      team.push(ship);
      let hull = this.hulls.get(ship.hullClass);
      if (!hull) {
        hull = this.arrayPool.pop() ?? [];
        this.hulls.set(ship.hullClass, hull);
      }
      hull.push(ship);
      this.adjust(this.navigationAssignments, ship, ship.navigationTargetId, 1);
    }
    resolvedCache.advance(activeShips);
    this.tick = resolvedCache.tick;
    this.fleetSignature = resolvedCache.fleetSignature;
    const shipOrder = this.shipOrderScratch;
    shipOrder.clear();
    for (let i = 0; i < activeShips.length; i++) shipOrder.set(activeShips[i], i);
    // Pre-sort friendly team/anchor lists by deterministic ASCII ID once per tick.
    // Preserve source order on teamEnemies/teamEnemyCapitals for equal-score priority ties.
    // Eligibility remains live: a hull can dock or die after this context is prepared.
    for (const team of this.teams.values()) {
      team.sort(compareById);
    }
    for (const anchors of this.anchorsByTeam.values()) {
      anchors.sort(compareById);
    }
    const spinalOrBeamShips = this.spinalOrBeamScratch;
    spinalOrBeamShips.length = 0;
    const spinalOrBeamTurrets = this.spinalOrBeamTurretsScratch;
    const pointDefenseShips = this.pointDefenseScratch;
    pointDefenseShips.length = 0;
    for (let i = 0; i < ships.length; i++) {
      const ship = ships[i];
      if (!ship.isAlive) continue;
      const turrets = ship.turrets;
      let profile = shipTurretProfileCache.get(ship);
      if (
        !profile ||
        profile.turretsRef !== turrets ||
        profile.turretCount !== turrets.length ||
        profile.hullClass !== ship.hullClass
      ) {
        const isBeamHull = ship.hullClass === "cruiser" || ship.hullClass === "battleship";
        let entries: SpinalOrBeamTurretEntry[] | null = null;
        let hasPointDefense = false;
        let maxPdRange = 0;
        for (let t = 0; t < turrets.length; t++) {
          const turret = turrets[t];
          const isSpinal = Boolean(turret.isSpinalGimbal);
          const isBeam = isBeamHull && turret.weapon.weaponType === "beam_laser";
          if (isSpinal || isBeam) {
            if (!entries) entries = [];
            entries.push({
              enemy: ship,
              turret,
              isSpinal,
              isBeam,
              forwardX: 1,
              forwardY: 0,
              muzzleX: 0,
              muzzleY: 0,
              tanArc: isSpinal
                ? Math.tan(Math.max(Math.abs(turret.baseArc[0]), Math.abs(turret.baseArc[1])) + 0.05)
                : 0,
              range: turret.weapon.range,
            });
          }
          if (turret.weapon.weaponType === "point_defense") {
            hasPointDefense = true;
            const range = turret.weapon.range + 80;
            if (range > maxPdRange) maxPdRange = range;
          }
        }
        profile = {
          turretsRef: turrets,
          turretCount: turrets.length,
          hullClass: ship.hullClass,
          spinalOrBeamEntries: entries ?? EMPTY_SPINAL_OR_BEAM_ENTRIES,
          hasPointDefense,
          maxPdRange,
        };
        shipTurretProfileCache.set(ship, profile);
      }
      const entries = profile.spinalOrBeamEntries;
      if (entries.length > 0) {
        spinalOrBeamShips.push(ship);
        const forwardX = Math.cos(ship.heading);
        const forwardY = Math.sin(ship.heading);
        const sx = ship.pos[0];
        const sy = ship.pos[1];
        for (let e = 0; e < entries.length; e++) {
          const entry = entries[e];
          entry.forwardX = forwardX;
          entry.forwardY = forwardY;
          const ox = entry.turret.offset[0];
          const oy = entry.turret.offset[1];
          entry.muzzleX = sx + (ox * forwardX - oy * forwardY);
          entry.muzzleY = sy + (ox * forwardY + oy * forwardX);
          spinalOrBeamTurrets.push(entry);
        }
      }
      if (profile.hasPointDefense) {
        pointDefenseShips.push(ship);
      }
    }
    for (const team of this.teams.keys()) {
      const enemies = this.arrayPool.pop() ?? [];
      for (let i = 0; i < ships.length; i++) {
        if (ships[i].team !== team) enemies.push(ships[i]);
      }
      this.teamEnemies.set(team, enemies);

      const spinalOrBeamEnemies = this.arrayPool.pop() ?? [];
      for (let i = 0; i < spinalOrBeamShips.length; i++) {
        if (spinalOrBeamShips[i].team !== team) spinalOrBeamEnemies.push(spinalOrBeamShips[i]);
      }
      this.spinalOrBeamEnemiesByTeam.set(team, spinalOrBeamEnemies);

      const spinalTurretsForTeam = this.spinalOrBeamTurretArrayPool.pop() ?? [];
      for (let i = 0; i < spinalOrBeamTurrets.length; i++) {
        if (spinalOrBeamTurrets[i].enemy.team !== team)
          spinalTurretsForTeam.push(spinalOrBeamTurrets[i]);
      }
      this.spinalOrBeamTurretsByTeam.set(team, spinalTurretsForTeam);

      const pdEnemies = this.arrayPool.pop() ?? [];
      for (let i = 0; i < pointDefenseShips.length; i++) {
        if (pointDefenseShips[i].team !== team) pdEnemies.push(pointDefenseShips[i]);
      }
      this.pointDefenseEnemiesByTeam.set(team, pdEnemies);

      const enemyCapitals = this.arrayPool.pop() ?? [];
      for (let i = 0; i < activeShips.length; i++) {
        const s = activeShips[i];
        if (s.team !== team && isCapitalShip(s)) enemyCapitals.push(s);
      }
      this.teamEnemyCapitals.set(team, enemyCapitals);
      this.enemyStrikeCountByTeam.set(team, totalActiveStrikeCraft - (strikeByTeam.get(team) ?? 0));
    }
    const capitals = this.capitalsScratch;
    const capitalSet = this.capitalSetScratch;
    const flak = this.flakScratch;
    for (const team of this.teams.values()) {
      capitals.length = 0;
      capitalSet.clear();
      flak.length = 0;
      for (let i = 0; i < team.length; i++) {
        const s = team[i];
        if (isCapitalShip(s)) {
          capitals.push(s);
          capitalSet.add(s);
        }
        if (s.hullClass === "corvette") {
          flak.push(s);
        }
      }
      for (const ship of team) {
        const cached = resolvedCache.neighborhoods.get(ship);
        const dx = ship.pos[0] - (cached?.posX ?? 0);
        const dy = ship.pos[1] - (cached?.posY ?? 0);
        if (
          cached &&
          cached.fleetSignature === resolvedCache.fleetSignature &&
          (!cached.anchor || capitalSet.has(cached.anchor)) &&
          resolvedCache.tick - cached.tick < 6 &&
          (shipOrder.get(ship) ?? 0) % 6 !== resolvedCache.tick % 6 &&
          dx * dx + dy * dy <= (ships.length > 48 ? 16384 : 324)
        ) {
          this.anchors.set(ship, cached.anchor);
          this.safe.set(ship, cached.safe);
          this.localDensity.set(ship, cached.density);
          this.isolated.set(ship, cached.isolated);
          continue;
        }
        let anchor: ShipState | undefined;
        let bestDistance = Infinity;
        for (const capital of capitals) {
          if (capital.id === ship.id) continue;
          const distance = distanceSquared(ship, capital);
          if (capital.id === ship.flagshipId) {
            anchor = capital;
            break;
          }
          if (
            distance < bestDistance ||
            (distance === bestDistance && anchor && capital.id < anchor.id)
          ) {
            anchor = capital;
            bestDistance = distance;
          }
        }
        this.anchors.set(ship, anchor);
        let threats = 0;
        for (const peer of flak) {
          const radiusSq = this.flakRadiusSq.get(peer) ?? 0;
          if (radiusSq > 0 && distanceSquared(ship, peer) <= radiusSq && ++threats >= 2) break;
        }
        this.safe.set(ship, threats < 2);
        const density = countTacticalDensity(ship, ships, this.separationGrid);
        const iso = (density.get(ship.team) ?? 0) <= 2;
        this.localDensity.set(ship, density);
        this.isolated.set(ship, iso);
        resolvedCache.neighborhoods.set(ship, {
          tick: resolvedCache.tick,
          posX: ship.pos[0],
          posY: ship.pos[1],
          fleetSignature: resolvedCache.fleetSignature,
          anchor,
          safe: threats < 2,
          density,
          isolated: iso,
        });
      }
    }
  }

  hasNonFighterEnemy(team: number): boolean {
    const count = this.nonFighterTeams.size;
    if (count === 0) return false;
    if (count > 1) return true;
    return !this.nonFighterTeams.has(team);
  }

  getFlakFear(corvette: ShipState, team: number): number | undefined {
    return this.flakFearByTeam.get(team)?.get(corvette);
  }

  setFlakFear(corvette: ShipState, team: number, fear: number): void {
    let byCorvette = this.flakFearByTeam.get(team);
    if (!byCorvette) {
      byCorvette = new Map<ShipState, number>();
      this.flakFearByTeam.set(team, byCorvette);
    }
    byCorvette.set(corvette, fear);
  }

  /** Snapshot once per wing update, including the legacy dispersal's docked/debris members. */
  updateWingCenters(ships: ShipState[]): WingCenters {
    const teams: WingCenters = new Map();
    for (const ship of ships) {
      if (!ship.isAlive || ship.hullClass !== "strike_craft") continue;
      const wings = teams.get(ship.team) ?? new Map<string, { pos: Vector2; count: number }>();
      const key = `${ship.groupId}:${ship.wingIndex ?? "unassigned"}`;
      const wing = wings.get(key) ?? { pos: [0, 0] as Vector2, count: 0 };
      wing.pos[0] += ship.pos[0];
      wing.pos[1] += ship.pos[1];
      wing.count++;
      wings.set(key, wing);
      teams.set(ship.team, wings);
    }
    for (const wings of teams.values()) {
      for (const wing of wings.values()) {
        const scale = 1 / wing.count;
        wing.pos[0] *= scale;
        wing.pos[1] *= scale;
      }
    }
    this.wingCenters = teams;
    return teams;
  }

  setSafeHaven(ship: ShipState, targetId: string | null): void {
    if (ship.safeHavenId === targetId) return;
    let occupancy = this.havenOccupancyByTeam.get(ship.team);
    if (!occupancy) {
      occupancy = this.stringNumberMapPool.pop() ?? new Map<string, number>();
      this.havenOccupancyByTeam.set(ship.team, occupancy);
    }
    if (ship.safeHavenId !== undefined && ship.safeHavenId !== null)
      occupancy.set(ship.safeHavenId, (occupancy.get(ship.safeHavenId) ?? 0) - 1);
    if (targetId !== null) occupancy.set(targetId, (occupancy.get(targetId) ?? 0) + 1);
    ship.safeHavenId = targetId;
  }

  adjust(
    counts: AssignmentCounts,
    ship: ShipState,
    targetId: string | undefined,
    delta: number,
  ): void {
    if (!targetId) return;
    let groups = counts.get(ship.team);
    if (!groups) {
      groups = this.groupMapPool.pop() ?? new Map<number, Map<string, number>>();
      counts.set(ship.team, groups);
    }
    let targets = groups.get(ship.groupId);
    if (!targets) {
      targets = this.stringNumberMapPool.pop() ?? new Map<string, number>();
      groups.set(ship.groupId, targets);
    }
    targets.set(targetId, (targets.get(targetId) ?? 0) + delta);
    if (
      counts === this.navigationAssignments &&
      (ship.hullClass === "dreadnought" || ship.hullClass === "battleship")
    ) {
      let team = this.capitalAssignments.get(ship.team);
      if (!team) {
        team = this.stringNumberMapPool.pop() ?? new Map<string, number>();
        this.capitalAssignments.set(ship.team, team);
      }
      team.set(targetId, (team.get(targetId) ?? 0) + delta);
    }
  }

  count(
    counts: AssignmentCounts,
    ship: ShipState,
    targetId: string,
    ownId: string | undefined,
  ): number {
    return (
      (counts.get(ship.team)?.get(ship.groupId)?.get(targetId) ?? 0) - Number(ownId === targetId)
    );
  }

  getWreckClusters(heavy: boolean, shipSize: number): readonly WreckCluster[] {
    const key = heavy ? shipSize : -1;
    let cached = this.wreckClusters.get(key);
    if (!cached) {
      cached = clusterWrecks(this.activeWrecks, heavy, shipSize);
      this.wreckClusters.set(key, cached);
    }
    return cached;
  }

  getTeamCentroid(team: number): TeamCentroid {
    let centroid = this.teamCentroids.get(team);
    if (centroid) return centroid;
    centroid = this.teamCentroidPool.pop() ?? {
      enemySumX: 0,
      enemySumY: 0,
      enemyCount: 0,
      hasHostileDreadnought: false,
      hasNonFighterEnemy: false,
      enemyCombatSumX: 0,
      enemyCombatSumY: 0,
      enemyCombatCount: 0,
      capitalSumX: 0,
      capitalSumY: 0,
      capitalVx: 0,
      capitalVy: 0,
      capitalCount: 0,
      weaveCount: 0,
      skirmishLeaders: new Map<ShipState["hullClass"], ShipState>(),
    };
    centroid.enemySumX = 0;
    centroid.enemySumY = 0;
    centroid.enemyCount = 0;
    centroid.hasHostileDreadnought = false;
    centroid.hasNonFighterEnemy = false;
    centroid.enemyCombatSumX = 0;
    centroid.enemyCombatSumY = 0;
    centroid.enemyCombatCount = 0;
    centroid.capitalSumX = 0;
    centroid.capitalSumY = 0;
    centroid.capitalVx = 0;
    centroid.capitalVy = 0;
    centroid.capitalCount = 0;
    centroid.weaveCount = 0;
    centroid.skirmishLeaders.clear();

    const enemies = this.teamEnemies.get(team);
    if (enemies) {
      for (let i = 0; i < enemies.length; i++) {
        const peer = enemies[i];
        if (!peer.isAlive) continue;
        centroid.enemySumX += peer.pos[0];
        centroid.enemySumY += peer.pos[1];
        centroid.enemyCount++;
        centroid.hasHostileDreadnought ||= peer.hullClass === "dreadnought";
        centroid.hasNonFighterEnemy ||=
          !peer.isDocked && !peer.isDebris && peer.hullClass !== "strike_craft";
        if (!peer.isDocked && !peer.isDebris && peer.team !== team) {
          centroid.enemyCombatSumX += peer.pos[0];
          centroid.enemyCombatSumY += peer.pos[1];
          centroid.enemyCombatCount++;
        }
      }
    }

    const allies = this.teams.get(team);
    if (allies) {
      for (let i = 0; i < allies.length; i++) {
        const peer = allies[i];
        if (!peer.isAlive) continue;
        if (peer.hullClass === "missile_frigate" && !centroid.skirmishLeaders.has(peer.hullClass)) {
          centroid.skirmishLeaders.set(peer.hullClass, peer);
        }
        if (peer.hullClass === "dreadnought" || peer.hullClass === "battleship") {
          centroid.weaveCount++;
        }
        if (
          !peer.isDocked &&
          !peer.isDebris &&
          peer.team === team &&
          (peer.hullClass === "battleship" ||
            peer.hullClass === "dreadnought" ||
            peer.hullClass === "cruiser")
        ) {
          centroid.capitalSumX += peer.pos[0];
          centroid.capitalSumY += peer.pos[1];
          centroid.capitalVx += peer.velocity[0];
          centroid.capitalVy += peer.velocity[1];
          centroid.capitalCount++;
        }
      }
    }
    this.teamCentroids.set(team, centroid);
    return centroid;
  }
}

export function distanceSquared(a: ShipState, b: ShipState): number {
  return vecDistanceSqCoords(a.pos[0], a.pos[1], b.pos[0], b.pos[1]);
}

// Stock doctrine horizons are calibration points, not caps on refitted/scaled hulls.
const SUPPORT_HORIZONS: Record<ShipState["hullClass"], number> = {
  strike_craft: 400,
  scout: 400,
  corvette: 400,
  missile_frigate: 500,
  ew_frigate: 600,
  cruiser: 500,
  battleship: 600,
  dreadnought: 600,
  carrier: 600,
  tender: 600,
};

interface StockHullScale {
  stockEnvelope: number;
  stockRange: number;
}

const STOCK_HULL_SCALES = new Map<ShipState["hullClass"], StockHullScale>();

function getStockHullScale(hullClass: ShipState["hullClass"]): StockHullScale {
  let entry = STOCK_HULL_SCALES.get(hullClass);
  if (!entry) {
    const profile = HULL_PROFILES[hullClass];
    let stockRange = -Infinity;
    for (let i = 0; i < profile.turrets.length; i++) {
      const r = profile.turrets[i].weapon.range;
      if (r > stockRange) stockRange = r;
    }
    entry = {
      stockEnvelope: shieldEnvelopeRadius({ hullClass, size: profile.size }),
      stockRange,
    };
    STOCK_HULL_SCALES.set(hullClass, entry);
  }
  return entry;
}

/** Blend physical coverage and weapon reach; either can change independently. */
export function navigationSpatialScale(ship: ShipState, ctx?: NavigationContext): number {
  if (ctx) {
    const cached = ctx.spatialScaleCache.get(ship);
    if (cached !== undefined) return cached;
  }
  const { stockEnvelope, stockRange } = getStockHullScale(ship.hullClass);
  const envelopeScale = shieldEnvelopeRadius(ship) / stockEnvelope;
  let weaponRange = -Infinity;
  const turrets = ship.turrets;
  for (let i = 0; i < turrets.length; i++) {
    const r = turrets[i].weapon.range;
    if (r > weaponRange) weaponRange = r;
  }
  const weaponScale = turrets.length ? weaponRange / stockRange : envelopeScale;
  const scale = (envelopeScale + weaponScale) / 2;
  if (ctx) ctx.spatialScaleCache.set(ship, scale);
  return scale;
}

export function tacticalSupportRadius(ship: ShipState, ctx?: NavigationContext): number {
  return SUPPORT_HORIZONS[ship.hullClass] * navigationSpatialScale(ship, ctx);
}

/** Preserve the stock theater while reserving more pursuit reach for faster hulls. */
export function antiKitePursuitLimit(ship: ShipState, ctx?: NavigationContext): number {
  if (ctx) {
    const cached = ctx.pursuitLimitCache.get(ship);
    if (cached !== undefined) return cached;
  }
  const speedScale = ship.maxSpeed / HULL_PROFILES[ship.hullClass].speed;
  const baseLimit = ship.hullClass === "missile_frigate" ? 1450 : 900;
  const limit = baseLimit * (navigationSpatialScale(ship, ctx) * 0.75 + speedScale * 0.25);
  if (ctx) ctx.pursuitLimitCache.set(ship, limit);
  return limit;
}

/** Includes the vessel itself; inactive hulls provide neither support nor pressure. */
export function tacticalDensity(ship: ShipState, ships: ShipState[]): TeamDensity {
  const ctx = navigationContext(ships);
  const cached = ctx?.localDensity.get(ship);
  if (cached) return cached;
  const grid = ctx?.separationGrid.ships === ships ? ctx.separationGrid : undefined;
  return countTacticalDensity(ship, ships, grid);
}

const teamCountScratch = new Int32Array(2);

function countTacticalDensity(
  ship: ShipState,
  ships: ShipState[],
  grid?: SeparationSpatialGrid,
): TeamDensity {
  if (grid && ships.length > 48 && !grid.hasExtraTeams) {
    grid.sum3x3TeamCounts(ship.pos[0], ship.pos[1], teamCountScratch);
    return new TacticalDensityMap(teamCountScratch[0], teamCountScratch[1], undefined);
  }
  const radius = tacticalSupportRadius(ship);
  const radiusSquared = radius ** 2;
  let team0 = 0;
  let team1 = 0;
  let extra: Map<number, number> | undefined;
  grid?.query(ship, radius);
  for (
    let index = grid ? grid.nextIndex(0) : 0;
    index < ships.length;
    index = grid ? grid.nextIndex(index + 1) : index + 1
  ) {
    const peer = ships[index];
    if (!peer.isAlive || peer.isDocked || peer.isDebris) continue;
    const dx = ship.pos[0] - peer.pos[0];
    const dy = ship.pos[1] - peer.pos[1];
    if (Math.abs(dx) > radius || Math.abs(dy) > radius) continue;
    if (dx * dx + dy * dy > radiusSquared) continue;
    if (peer.team === 0) team0++;
    else if (peer.team === 1) team1++;
    else {
      extra ??= new Map<number, number>();
      extra.set(peer.team, (extra.get(peer.team) ?? 0) + 1);
    }
  }
  return new TacticalDensityMap(team0, team1, extra);
}

/** Supply the battle's cache for cadence reuse; standalone snapshots remain fresh. */
export function prepareNavigationContext(
  ships: ShipState[],
  cache?: NavigationNeighborhoodCache,
  activeWrecks?: ShipState[],
  sourceShips?: ShipState[],
): NavigationContext {
  let context: NavigationContext;
  if (cache) {
    if (!cache.reusableContext) {
      cache.reusableContext = new NavigationContext(ships, cache, activeWrecks);
    } else {
      cache.reusableContext.reset(ships, cache, activeWrecks);
    }
    context = cache.reusableContext;
  } else {
    context = new NavigationContext(ships, undefined, activeWrecks);
  }
  contexts.set(ships, context);
  if (sourceShips) contexts.set(sourceShips, context);
  return context;
}

export function navigationContext(ships: ShipState[]): NavigationContext | undefined {
  return contexts.get(ships);
}
