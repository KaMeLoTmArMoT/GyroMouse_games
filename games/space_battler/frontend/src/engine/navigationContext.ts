import type { ShipState, Vector2 } from "../types/combat";
import { compareById, vecDistanceSqCoords } from "./math2d";
import { SeparationSpatialGrid } from "./separationSpatialGrid";
import { isCapitalShip, shieldEnvelopeRadius } from "./shieldGeometry";
import { flakThreatRadius, HULL_PROFILES } from "./shipProfiles";

export { CORVETTE_FLAK_THREAT_RADIUS } from "./shipProfiles";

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

/** Battle-local cadence and exact membership invalidation, including same-count replacements. */
export class NavigationNeighborhoodCache {
  readonly separationGrid = new SeparationSpatialGrid();
  readonly neighborhoods = new WeakMap<ShipState, CachedNeighborhood>();
  readonly nonFighterTargets = new WeakMap<ShipState, CachedTargetDecision>();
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

export class NavigationContext {
  readonly byId = new Map<string, ShipState>();
  readonly teams = new Map<number, ShipState[]>();
  readonly teamEnemies = new Map<number, ShipState[]>();
  readonly teamEnemyCapitals = new Map<number, ShipState[]>();
  readonly hulls = new Map<ShipState["hullClass"], ShipState[]>();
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
  readonly activeWrecks: ShipState[];
  readonly separationGrid: SeparationSpatialGrid;
  readonly tick: number;
  readonly fleetSignature: number;
  readonly cache: NavigationNeighborhoodCache;
  readonly persistentCache: boolean;
  private readonly wreckClusters = new Map<number, WreckCluster[]>();

  constructor(
    ships: ShipState[],
    cache?: NavigationNeighborhoodCache,
    activeWrecks?: ShipState[],
  ) {
    this.persistentCache = cache !== undefined;
    const resolvedCache = cache ?? new NavigationNeighborhoodCache();
    this.cache = resolvedCache;
    this.separationGrid = resolvedCache.separationGrid;
    this.separationGrid.rebuild(ships);
    this.activeWrecks = activeWrecks ?? [];
    const activeShips: ShipState[] = [];
    for (const ship of ships) {
      this.byId.set(ship.id, ship);
      if (!ship.isAlive) continue;
      if (ship.isDebris && !activeWrecks) this.activeWrecks.push(ship);
      if (!ship.isDebris) {
        if (isCapitalShip(ship) || ship.hullClass === "corvette") {
          const anchors = this.anchorsByTeam.get(ship.team) ?? [];
          anchors.push(ship);
          this.anchorsByTeam.set(ship.team, anchors);
        }
        if (ship.safeHavenId !== undefined && ship.safeHavenId !== null) {
          const occupancy = this.havenOccupancyByTeam.get(ship.team) ?? new Map<string, number>();
          occupancy.set(ship.safeHavenId, (occupancy.get(ship.safeHavenId) ?? 0) + 1);
          this.havenOccupancyByTeam.set(ship.team, occupancy);
        }
      }
      this.adjust(this.dogfightAssignments, ship, ship.dogfightTargetId, 1);
      if (ship.isDocked || ship.isDebris) continue;
      activeShips.push(ship);
      const team = this.teams.get(ship.team) ?? [];
      team.push(ship);
      this.teams.set(ship.team, team);
      const hull = this.hulls.get(ship.hullClass) ?? [];
      hull.push(ship);
      this.hulls.set(ship.hullClass, hull);
      this.adjust(this.navigationAssignments, ship, ship.navigationTargetId, 1);
    }
    resolvedCache.advance(activeShips);
    this.tick = resolvedCache.tick;
    this.fleetSignature = resolvedCache.fleetSignature;
    const shipOrder = new Map(activeShips.map((ship, index) => [ship, index]));
    // Pre-sort friendly team/anchor lists by deterministic ASCII ID once per tick.
    // Preserve source order on teamEnemies/teamEnemyCapitals for equal-score priority ties.
    // Eligibility remains live: a hull can dock or die after this context is prepared.
    for (const team of this.teams.values()) {
      team.sort(compareById);
    }
    for (const anchors of this.anchorsByTeam.values()) {
      anchors.sort(compareById);
    }
    for (const team of this.teams.keys()) {
      this.teamEnemies.set(
        team,
        ships.filter((ship) => ship.team !== team),
      );
      this.teamEnemyCapitals.set(
        team,
        activeShips.filter((ship) => ship.team !== team && isCapitalShip(ship)),
      );
    }
    for (const team of this.teams.values()) {
      const capitals = team.filter(isCapitalShip);
      const capitalSet = new Set(capitals);
      const flak = team.filter((ship) => ship.hullClass === "corvette");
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
          dx * dx + dy * dy <= 324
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
          const radius = flakThreatRadius(peer);
          if (radius > 0 && distanceSquared(ship, peer) <= radius ** 2 && ++threats >= 2) break;
        }
        this.safe.set(ship, threats < 2);
        const density = countTacticalDensity(ship, ships, this.separationGrid);
        this.localDensity.set(ship, density);
        this.isolated.set(ship, (density.get(ship.team) ?? 0) <= 2);
        resolvedCache.neighborhoods.set(ship, {
          tick: resolvedCache.tick,
          posX: ship.pos[0],
          posY: ship.pos[1],
          fleetSignature: resolvedCache.fleetSignature,
          anchor,
          safe: threats < 2,
          density,
          isolated: (density.get(ship.team) ?? 0) <= 2,
        });
      }
    }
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
    const occupancy = this.havenOccupancyByTeam.get(ship.team) ?? new Map<string, number>();
    if (ship.safeHavenId !== undefined && ship.safeHavenId !== null)
      occupancy.set(ship.safeHavenId, (occupancy.get(ship.safeHavenId) ?? 0) - 1);
    if (targetId !== null) occupancy.set(targetId, (occupancy.get(targetId) ?? 0) + 1);
    this.havenOccupancyByTeam.set(ship.team, occupancy);
    ship.safeHavenId = targetId;
  }

  adjust(
    counts: AssignmentCounts,
    ship: ShipState,
    targetId: string | undefined,
    delta: number,
  ): void {
    if (!targetId) return;
    const groups = counts.get(ship.team) ?? new Map<number, Map<string, number>>();
    const targets = groups.get(ship.groupId) ?? new Map<string, number>();
    targets.set(targetId, (targets.get(targetId) ?? 0) + delta);
    groups.set(ship.groupId, targets);
    counts.set(ship.team, groups);
    if (
      counts === this.navigationAssignments &&
      (ship.hullClass === "dreadnought" || ship.hullClass === "battleship")
    ) {
      const team = this.capitalAssignments.get(ship.team) ?? new Map<string, number>();
      team.set(targetId, (team.get(targetId) ?? 0) + delta);
      this.capitalAssignments.set(ship.team, team);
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
}

export function distanceSquared(a: ShipState, b: ShipState): number {
  return vecDistanceSqCoords(a.pos[0], a.pos[1], b.pos[0], b.pos[1]);
}

// Stock doctrine horizons are calibration points, not caps on refitted/scaled hulls.
const SUPPORT_HORIZONS: Record<ShipState["hullClass"], number> = {
  strike_craft: 400,
  corvette: 400,
  missile_frigate: 500,
  cruiser: 500,
  battleship: 600,
  dreadnought: 600,
  carrier: 600,
  tender: 600,
};

/** Blend physical coverage and weapon reach; either can change independently. */
export function navigationSpatialScale(ship: ShipState): number {
  const profile = HULL_PROFILES[ship.hullClass];
  const envelopeScale =
    shieldEnvelopeRadius(ship) /
    shieldEnvelopeRadius({ hullClass: ship.hullClass, size: profile.size });
  let stockRange = -Infinity;
  for (const turret of profile.turrets) stockRange = Math.max(stockRange, turret.weapon.range);
  let weaponRange = -Infinity;
  for (const turret of ship.turrets) weaponRange = Math.max(weaponRange, turret.weapon.range);
  const weaponScale = ship.turrets.length ? weaponRange / stockRange : envelopeScale;
  return (envelopeScale + weaponScale) / 2;
}

export function tacticalSupportRadius(ship: ShipState): number {
  return SUPPORT_HORIZONS[ship.hullClass] * navigationSpatialScale(ship);
}

/** Preserve the stock theater while reserving more pursuit reach for faster hulls. */
export function antiKitePursuitLimit(ship: ShipState): number {
  const speedScale = ship.maxSpeed / HULL_PROFILES[ship.hullClass].speed;
  return 900 * (navigationSpatialScale(ship) * 0.75 + speedScale * 0.25);
}

/** Includes the vessel itself; inactive hulls provide neither support nor pressure. */
export function tacticalDensity(ship: ShipState, ships: ShipState[]): TeamDensity {
  const ctx = navigationContext(ships);
  const cached = ctx?.localDensity.get(ship);
  if (cached) return cached;
  const grid = ctx?.separationGrid.ships === ships ? ctx.separationGrid : undefined;
  return countTacticalDensity(ship, ships, grid);
}

function countTacticalDensity(
  ship: ShipState,
  ships: ShipState[],
  grid?: SeparationSpatialGrid,
): TeamDensity {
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
  const context = new NavigationContext(ships, cache, activeWrecks);
  contexts.set(ships, context);
  if (sourceShips) contexts.set(sourceShips, context);
  return context;
}

export function navigationContext(ships: ShipState[]): NavigationContext | undefined {
  return contexts.get(ships);
}
