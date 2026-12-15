import type { ShipState, Vector2 } from "../types/combat";
import { isCombatAlive } from "./flightThreats";
import { clamp, compareById } from "./math2d";

export type MediumSquadHull = "corvette" | "missile_frigate";

export const MEDIUM_SQUAD_MIN_BUCKET = 9;

const SQUAD_OFFSETS: Record<MediumSquadHull, readonly [number, number]> = {
  corvette: [-50, 75],
  missile_frigate: [-65, 95],
};

export interface MediumSquad {
  key: string;
  leader: ShipState;
  members: ShipState[];
}

export interface MediumSquadMember {
  squad: MediumSquad;
  leader: ShipState;
  slotIndex: number; // 0 = leader, 1.. = wingmen
}

export function isMediumSquadHull(hullClass: ShipState["hullClass"]): hullClass is MediumSquadHull {
  return hullClass === "corvette" || hullClass === "missile_frigate";
}

/**
 * Partitions `count >= 2` into balanced squad sizes in `[2, 4]` favoring `targetSize = 3`
 * (e.g. `9 -> [3,3,3]`, `10 -> [4,3,3]`, `11 -> [4,4,3]`, `12 -> [3,3,3,3]`).
 */
export function partitionMediumSquadSizes(count: number): number[] {
  if (count < 2) return count === 1 ? [1] : [];
  const squadCount =
    count <= 4 ? 1 : Math.max(Math.ceil(count / 4), Math.floor(count / 3));
  const baseSize = Math.floor(count / squadCount);
  const remainder = count % squadCount;
  const sizes: number[] = [];
  for (let i = 0; i < squadCount; i++) {
    sizes.push(baseSize + (i < remainder ? 1 : 0));
  }
  return sizes;
}

export function mediumSquadSlotOffset(hullClass: MediumSquadHull, slotIndex: number): Vector2 {
  if (slotIndex <= 0) return [0, 0];
  const [back, lateral] = SQUAD_OFFSETS[hullClass];
  const side = slotIndex % 2 === 1 ? -1 : 1;
  const rank = Math.ceil(slotIndex / 2);
  return [back * rank, lateral * side * rank];
}

export class MediumSquadState {
  private squads: MediumSquad[] = [];
  private readonly membership = new Map<ShipState, MediumSquadMember>();
  private readonly aliveEligibleScratch = new Set<ShipState>();
  private readonly bucketsScratch = new Map<string, ShipState[]>();
  private readonly bucketPool: ShipState[][] = [];
  private readonly unassignedScratch: ShipState[] = [];

  get(ship: ShipState): MediumSquadMember | undefined {
    return this.membership.get(ship);
  }

  getSquads(): readonly MediumSquad[] {
    return this.squads;
  }

  update(aliveShips: readonly ShipState[]): this {
    const aliveEligible = this.aliveEligibleScratch;
    aliveEligible.clear();
    for (const ship of aliveShips) {
      if (isCombatAlive(ship) && isMediumSquadHull(ship.hullClass)) {
        aliveEligible.add(ship);
      }
    }

    this.membership.clear();
    const survivingSquads: MediumSquad[] = [];
    for (const squad of this.squads) {
      // Only disband/regroup a squad when its leader dies (or leaves combat).
      if (!aliveEligible.has(squad.leader)) continue;
      let write = 0;
      for (let i = 0; i < squad.members.length; i++) {
        const member = squad.members[i];
        if (!aliveEligible.has(member)) continue;
        const expectedKey = `${member.team}:${member.groupId}:${member.hullClass}`;
        if (expectedKey !== squad.key) continue;
        squad.members[write++] = member;
      }
      squad.members.length = write;
      if (write === 0) continue;
      survivingSquads.push(squad);
      for (let i = 0; i < squad.members.length; i++) {
        this.membership.set(squad.members[i], {
          squad,
          leader: squad.leader,
          slotIndex: i,
        });
      }
    }
    this.squads = survivingSquads;

    const buckets = this.bucketsScratch;
    for (const bucket of buckets.values()) {
      bucket.length = 0;
      this.bucketPool.push(bucket);
    }
    buckets.clear();

    for (const ship of aliveEligible) {
      const key = `${ship.team}:${ship.groupId}:${ship.hullClass}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = this.bucketPool.pop() ?? [];
        buckets.set(key, bucket);
      }
      bucket.push(ship);
    }

    for (const [key, bucket] of buckets) {
      if (bucket.length < MEDIUM_SQUAD_MIN_BUCKET) continue;
      const unassigned = this.unassignedScratch;
      unassigned.length = 0;
      for (const ship of bucket) {
        if (!this.membership.has(ship)) unassigned.push(ship);
      }
      if (unassigned.length < 2) continue;
      unassigned.sort(compareById);
      const sizes = partitionMediumSquadSizes(unassigned.length);
      let cursor = 0;
      for (const size of sizes) {
        const members = unassigned.slice(cursor, cursor + size);
        cursor += size;
        const leader = members[0];
        const squad: MediumSquad = { key, leader, members };
        this.squads.push(squad);
        for (let i = 0; i < members.length; i++) {
          this.membership.set(members[i], {
            squad,
            leader,
            slotIndex: i,
          });
        }
      }
    }

    return this;
  }
}

export function blendMediumSquadVelocity(
  ship: ShipState,
  baseVelocity: Vector2,
  separationForce: Vector2,
  squads: MediumSquadState | undefined,
  byId?: ReadonlyMap<string, ShipState>,
): Vector2 {
  if (!squads || !isMediumSquadHull(ship.hullClass)) return baseVelocity;
  const member = squads.get(ship);
  if (!member || member.slotIndex === 0) return baseVelocity;
  const leader = member.leader;
  if (!isCombatAlive(leader)) return baseVelocity;
  if (byId && byId.get(leader.id) !== leader) return baseVelocity;

  const [localX, localY] = mediumSquadSlotOffset(ship.hullClass, member.slotIndex);
  const cosH = Math.cos(leader.heading);
  const sinH = Math.sin(leader.heading);
  const targetX = leader.pos[0] + localX * cosH - localY * sinH;
  const targetY = leader.pos[1] + localX * sinH + localY * cosH;
  const dx = targetX - ship.pos[0];
  const dy = targetY - ship.pos[1];
  const dist = Math.hypot(dx, dy);
  if (dist <= 15) return baseVelocity;

  const pullScale = clamp((dist - 15) / 140, 0, 1);
  const sepMag = Math.hypot(separationForce[0], separationForce[1]);
  const sepYield = 1 - clamp(sepMag / Math.max(1, ship.maxSpeed * 0.6), 0, 1);
  const blend = 0.35 * pullScale * sepYield;
  if (blend <= 1e-4) return baseVelocity;

  const formVx = (dx / dist) * ship.maxSpeed * pullScale;
  const formVy = (dy / dist) * ship.maxSpeed * pullScale;
  return [
    baseVelocity[0] * (1 - blend) + formVx * blend,
    baseVelocity[1] * (1 - blend) + formVy * blend,
  ];
}
