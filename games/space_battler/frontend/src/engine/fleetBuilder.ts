// Assembly builder for translating abstract compositions into concrete positioned ShipStates

import type { HullClass, ShipState, Vector2 } from "../types/combat";
import { ARENA_RADIUS, DEFAULT_ARENA_RADIUS } from "./arenaBoundary";
import type { MapObstacle } from "./battleMaps";
import { storeCarrierAuxiliaries } from "./carrierHangar";
import { clamp } from "./math2d";
import { shieldEnvelopeRadius } from "./shieldGeometry";
import { HULL_PROFILES, instantiateTurrets } from "./shipProfiles";

export interface FleetSlot {
  id: string;
  hullClass: HullClass;
  groupId: number;
  wingSize?: 0 | 8 | 16;
  escortCount?: 0 | 1 | 2;
  carrierAnchorId?: string;
}

export function fleetSlotCost(slot: FleetSlot): number {
  return (
    HULL_PROFILES[slot.hullClass].cost +
    (slot.hullClass === "carrier" ? (slot.wingSize ?? 0) * 120 + (slot.escortCount ?? 0) * 350 : 0)
  );
}

/** Re-form survivors without replacing ship identities or repairing persistent hull damage. */
export function redeployFleetRemnants(
  ships: ShipState[],
  mapObstacles: readonly MapObstacle[] = [],
): void {
  for (const team of [0, 1]) {
    const survivors = ships.filter((ship) => ship.team === team);
    const baseX = Math.round(1100 * (ARENA_RADIUS / DEFAULT_ARENA_RADIUS));
    const formation = buildFleetFromSlots(
      survivors,
      team,
      team === 0 ? -baseX : baseX,
      team === 0 ? 0 : Math.PI,
      false,
      mapObstacles,
    );
    const remaining = [...survivors];
    const originalIds = new Map<string, string>();
    const carrierIds = new Set(
      survivors.filter((ship) => ship.hullClass === "carrier").map((ship) => ship.id),
    );
    const carrierAssignments = new Map(
      survivors
        .filter((ship) => ship.flagshipId && carrierIds.has(ship.flagshipId))
        .map((ship) => [ship.id, ship.flagshipId]),
    );
    for (const spawn of formation) {
      const index = remaining.findIndex(
        (ship) => ship.groupId === spawn.groupId && ship.hullClass === spawn.hullClass,
      );
      const [ship] = remaining.splice(index, 1);
      originalIds.set(spawn.id, ship.id);
      ship.pos = spawn.pos;
      ship.velocity = [0, 0];
      ship.heading = spawn.heading;
      ship.shieldCurrent = ship.shieldMax;
      ship.shieldDelayTimer = 0;
      ship.shieldOfflineTimer = 0;
      ship.flagshipId = spawn.flagshipId;
      // These describe the previous engagement, whose clock is about to reset.
      ship.fighterPhase = undefined;
      ship.wingIndex = undefined;
      ship.wingSlot = undefined;
      ship.safeHavenId = undefined;
      ship.safeHavenTimer = undefined;
      ship.lastSelectedSector = undefined;
      ship.dogfightTargetId = undefined;
      ship.lastThreatTime = undefined;
      ship.recoveryStarted = undefined;
      ship.nextRecoveryAt = undefined;
      ship.recoveredHull = undefined;
      ship.lastMissionShotTime = undefined;
      ship.capitalManeuver = undefined;
      ship.broadsideCycle = undefined;
      ship.skirmishCycle = undefined;
      ship.maneuverTargetId = undefined;
      ship.navigationTargetId = undefined;
      ship.broadsideSide = undefined;
      ship.lastManeuverShot = undefined;
      ship.escapeSide = undefined;
      ship.escapeUntil = undefined;
      ship.evasionUntil = undefined;
      for (const turret of ship.turrets) {
        turret.cooldownTimer = 0;
        turret.currentLocalAngle = clamp(0, ...turret.baseArc);
        turret.currentTargetId = null;
        turret.currentTargetKind = undefined;
        turret.lastFiredTime = undefined;
      }
    }
    for (const ship of survivors) {
      if (ship.flagshipId) ship.flagshipId = originalIds.get(ship.flagshipId);
      if (carrierAssignments.has(ship.id)) ship.flagshipId = carrierAssignments.get(ship.id);
    }
    storeCarrierAuxiliaries(survivors);
  }
}

// Blue fleet offsets; the opposing fleet mirrors these along the x axis.
export const GROUP_ANCHORS: Record<number, Vector2> = {
  1: [0, 0],
  2: [-250, 450],
  3: [-250, -450],
  4: [-350, 0],
  5: [250, 0],
  6: [-700, 0],
  7: [-700, 450],
  8: [-700, -450],
  9: [250, 450],
  10: [250, -450],
};

const MIN_HALF_PLANE_STANDOFF = 100;
const DYNAMIC_ARENA_SHIP_THRESHOLD = 150;
const DYNAMIC_ARENA_FOOTPRINT_THRESHOLD = 420_000;

function fleetMetrics(slots: FleetSlot[]): { count: number; footprint: number } {
  let count = 0;
  let footprint = 0;
  const addHull = (hullClass: HullClass, n: number) => {
    if (n <= 0) return;
    count += n;
    const radius = shieldEnvelopeRadius({ hullClass, size: HULL_PROFILES[hullClass].size }) + 12;
    footprint += n * radius * radius;
  };
  for (const slot of slots) {
    addHull(slot.hullClass, 1);
    if (slot.hullClass === "carrier") {
      addHull("strike_craft", slot.wingSize || 8);
      addHull("corvette", slot.escortCount ?? 0);
    }
  }
  return { count, footprint };
}

/** Keep default 1900 radius for standard fleets; scale up for massive engagements. */
export function computeDynamicArenaRadius(slotsA: FleetSlot[], slotsB: FleetSlot[]): number {
  const a = fleetMetrics(slotsA);
  const b = fleetMetrics(slotsB);
  const totalShips = a.count + b.count;
  const totalFootprint = a.footprint + b.footprint;
  if (
    totalShips <= DYNAMIC_ARENA_SHIP_THRESHOLD &&
    totalFootprint <= DYNAMIC_ARENA_FOOTPRINT_THRESHOLD
  ) {
    return DEFAULT_ARENA_RADIUS;
  }
  const countScale = Math.sqrt(totalShips / DYNAMIC_ARENA_SHIP_THRESHOLD);
  const massScale =
    totalFootprint > DYNAMIC_ARENA_FOOTPRINT_THRESHOLD
      ? 1 + (Math.sqrt(totalFootprint / DYNAMIC_ARENA_FOOTPRINT_THRESHOLD) - 1) * 1.6
      : 1;
  const scaled = DEFAULT_ARENA_RADIUS * Math.max(1, countScale, massScale);
  return Math.max(DEFAULT_ARENA_RADIUS, Math.ceil(scaled / 50) * 50);
}

export function buildFleetFromSlots(
  slots: FleetSlot[],
  team: number,
  baseX: number,
  heading: number,
  expandedSpacing = false,
  mapObstacles: readonly MapObstacle[] = [],
): ShipState[] {
  const groups = new Map<number, FleetSlot[]>();
  for (const slot of slots) {
    const group = groups.get(slot.groupId) ?? [];
    group.push(slot);
    groups.set(slot.groupId, group);
  }
  const counts = {
    carrier: 0,
    battleship: 0,
    dreadnought: 0,
    cruiser: 0,
    missile_frigate: 0,
    ew_frigate: 0,
    tender: 0,
    corvette: 0,
    scout: 0,
    strike_craft: 0,
  };
  const direction = team === 0 ? 1 : -1;
  const enforceHalfPlane = (team === 0 && baseX <= -400) || (team === 1 && baseX >= 400);
  const placed: ShipState[] = [];
  for (const [groupId, group] of [...groups].sort(([a], [b]) => a - b)) {
    const [anchorX, y] = GROUP_ANCHORS[groupId] ?? [0, 0];
    const x = anchorX * direction;
    const ships = buildGroup(group, team, heading, counts, expandedSpacing);
    if (ships.length === 0) continue;
    const minLocalX = Math.min(...ships.map((s) => s.pos[0]));
    const maxLocalX = Math.max(...ships.map((s) => s.pos[0]));
    const centerX = (minLocalX + maxLocalX) / 2;
    const centerY =
      (Math.min(...ships.map((s) => s.pos[1])) + Math.max(...ships.map((s) => s.pos[1]))) / 2;
    let offsetX = baseX + x - centerX;
    if (enforceHalfPlane) {
      offsetX =
        team === 0
          ? Math.min(offsetX, -MIN_HALF_PLANE_STANDOFF - maxLocalX)
          : Math.max(offsetX, MIN_HALF_PLANE_STANDOFF - minLocalX);
    }
    for (const ship of ships) {
      ship.pos[0] += offsetX;
      ship.pos[1] += y - centerY;
      const safeRadius = ARENA_RADIUS - shieldEnvelopeRadius(ship) - 25;
      const distance = Math.hypot(...ship.pos);
      if (distance > safeRadius) {
        ship.pos = [(ship.pos[0] * safeRadius) / distance, (ship.pos[1] * safeRadius) / distance];
      }
      if (enforceHalfPlane) {
        ship.pos[0] =
          team === 0
            ? Math.min(ship.pos[0], -MIN_HALF_PLANE_STANDOFF)
            : Math.max(ship.pos[0], MIN_HALF_PLANE_STANDOFF);
      }
      const [startX, startY] = ship.pos;
      const clear = () => {
        if (
          enforceHalfPlane &&
          (team === 0
            ? ship.pos[0] > -MIN_HALF_PLANE_STANDOFF
            : ship.pos[0] < MIN_HALF_PLANE_STANDOFF)
        ) {
          return false;
        }
        return (
          Math.hypot(...ship.pos) <= safeRadius &&
          mapObstacles.every(
            (obs) =>
              Math.hypot(ship.pos[0] - obs.pos[0], ship.pos[1] - obs.pos[1]) >
              shieldEnvelopeRadius(ship) + obs.radius + 30,
          ) &&
          placed.every(
            (other) =>
              Math.hypot(ship.pos[0] - other.pos[0], ship.pos[1] - other.pos[1]) >
              shieldEnvelopeRadius(ship) + shieldEnvelopeRadius(other) + 20,
          )
        );
      };
      for (let ring = 1; !clear(); ring++) {
        for (let step = 0; step < 16 && !clear(); step++) {
          const angle = (step * Math.PI) / 8;
          ship.pos = [
            startX + Math.cos(angle) * ring * 20 * (heading === 0 ? 1 : -1),
            startY + Math.sin(angle) * ring * 20,
          ];
        }
      }
      placed.push(ship);
    }
  }
  storeCarrierAuxiliaries(placed);
  return placed;
}

function buildGroup(
  slots: FleetSlot[],
  team: number,
  heading: number,
  counts: Record<HullClass, number>,
  expandedSpacing: boolean,
): ShipState[] {
  const ships: ShipState[] = [];
  const carriers = slots.filter((s) => s.hullClass === "carrier");
  const prefix = team === 0 ? "blue" : "red";
  const auxiliaries = carriers.flatMap((slot, index) => {
    const flagshipId = `${prefix}_car_${counts.carrier + index}`;
    return [
      ...Array.from(
        { length: slot.wingSize ?? 0 },
        (_, i): FleetSlot => ({
          id: `${slot.id}_wing_${i}`,
          hullClass: "strike_craft",
          groupId: slot.groupId,
          carrierAnchorId: flagshipId,
        }),
      ),
      ...Array.from(
        { length: slot.escortCount ?? 0 },
        (_, i): FleetSlot => ({
          id: `${slot.id}_escort_${i}`,
          hullClass: "corvette",
          groupId: slot.groupId,
          carrierAnchorId: flagshipId,
        }),
      ),
    ];
  });
  slots = [...slots, ...auxiliaries];
  const battleships = slots.filter((s) => s.hullClass === "battleship");
  const dreadnoughts = slots.filter((s) => s.hullClass === "dreadnought");
  const frigates = slots.filter((s) => s.hullClass === "missile_frigate");
  const ewFrigates = slots.filter((s) => s.hullClass === "ew_frigate");
  const tenders = slots.filter((s) => s.hullClass === "tender");
  const cruisers = slots.filter((s) => s.hullClass === "cruiser");
  const corvettes = slots.filter((s) => s.hullClass === "corvette");
  const scouts = slots.filter((s) => s.hullClass === "scout");
  const fighters = slots.filter((s) => s.hullClass === "strike_craft");
  const anchorIds = [
    ...carriers.map((_, i) => `${prefix}_car_${counts.carrier + i}`),
    ...dreadnoughts.map((_, i) => `${prefix}_dn_${counts.dreadnought + i}`),
    ...battleships.map((_, i) => `${prefix}_bb_${counts.battleship + i}`),
    ...cruisers.map((_, i) => `${prefix}_cr_${counts.cruiser + i}`),
  ];
  const forward = heading === 0 ? 1 : -1;
  const heavyCount = carriers.length + dreadnoughts.length + battleships.length;
  const heavyPosition = (index: number): Vector2 => {
    if (heavyCount < 3) return [0, (index - (heavyCount - 1) / 2) * 300];
    const rank = Math.ceil(index / 2);
    return [-forward * rank * (expandedSpacing ? 240 : 180), (index % 2 ? 1 : -1) * rank * 260];
  };
  const addShip = (slot: FleetSlot, idx: number, code: string, name: string, pos: Vector2) => {
    const profile = HULL_PROFILES[slot.hullClass];
    const id = `${prefix}_${code}_${counts[slot.hullClass] + idx}`;
    ships.push({
      id,
      name,
      team,
      groupId: slot.groupId,
      hullClass: slot.hullClass,
      pos,
      velocity: [0, 0],
      heading,
      angularVelocity: 0,
      havenParentId: null,
      havenSlotId: null,
      havenState: "none",
      havenGuestCount: 0,
      maxSpeed: profile.speed,
      turnRate: profile.turnRate,
      size: profile.size,
      shieldMax: profile.shieldMax,
      shieldCurrent: profile.shieldMax,
      shieldRegen: profile.shieldRegen,
      shieldDelayTimer: 0,
      shieldOfflineTimer: 0,
      shieldRechargeDelay: profile.shieldRechargeDelay,
      armorMax: profile.armorMax,
      armorCurrent: profile.armorMax,
      armorRating: profile.armorRating,
      hullMax: profile.hullMax,
      hullCurrent: profile.hullMax,
      cost: profile.cost,
      isAlive: true,
      ...(slot.carrierAnchorId ||
      slot.hullClass === "corvette" ||
      slot.hullClass === "tender" ||
      slot.hullClass === "ew_frigate"
        ? {
            flagshipId:
              slot.carrierAnchorId ??
              (anchorIds.length ? anchorIds[idx % anchorIds.length] : undefined),
          }
        : {}),
      turrets: instantiateTurrets(profile, id, idx),
    });
  };
  carriers.forEach((slot, idx) => {
    addShip(slot, idx, "car", `Oceanic CV-${counts.carrier + idx + 1}`, heavyPosition(idx));
  });
  // 1. Battleships (Center Core)
  battleships.forEach((slot, idx) => {
    addShip(
      slot,
      idx,
      "bb",
      `Leviathan BB-0${counts.battleship + idx + 1}`,
      heavyPosition(carriers.length + dreadnoughts.length + idx),
    );
  });
  // 2. Cruisers (Flanking lines)
  dreadnoughts.forEach((slot, idx) => {
    addShip(
      slot,
      idx,
      "dn",
      `Bastion DN-${counts.dreadnought + idx + 1}`,
      heavyPosition(carriers.length + idx),
    );
  });
  cruisers.forEach((slot, idx) => {
    addShip(slot, idx, "cr", `Vanguard CR-0${counts.cruiser + idx + 1}`, [
      forward * 60,
      (idx - (cruisers.length - 1) / 2) * 250,
    ]);
  });
  tenders.forEach((slot, idx) => {
    addShip(slot, idx, "td", `Оберіг TD-${counts.tender + idx + 1}`, [
      (heading === 0 ? -1 : 1) * 425,
      (idx - (tenders.length - 1) / 2) * 120,
    ]);
  });
  ewFrigates.forEach((slot, idx) => {
    addShip(slot, idx, "ew", `Aegis EW-${counts.ew_frigate + idx + 1}`, [
      (heading === 0 ? -1 : 1) * 340,
      (idx - (ewFrigates.length - 1) / 2) * 140,
    ]);
  });
  const escortPosition = (
    idx: number,
    count: number,
    offset: number,
    spacingX: number,
    spacingY: number,
  ): Vector2 => {
    const perAnchor = anchorIds.length > 0 ? Math.ceil(count / anchorIds.length) : count;
    if (anchorIds.length > 0 && perAnchor <= 4) {
      const anchor = ships.find((ship) => ship.id === anchorIds[idx % anchorIds.length]);
      const pair = Math.floor(idx / anchorIds.length);
      const side = pair % 2 === 0 ? 1 : -1;
      const rank = Math.floor(pair / 2);
      return [
        (anchor?.pos[0] ?? 0) - forward * (offset + rank * 100),
        (anchor?.pos[1] ?? 0) + side * (220 + rank * 90),
      ];
    }
    const rows = Math.ceil(Math.sqrt(count));
    const row = idx % rows;
    const col = Math.floor(idx / rows);
    const colCount = Math.min(rows, count - col * rows);
    return [-forward * (offset + col * spacingX), (row - (colCount - 1) / 2) * spacingY];
  };
  const corvetteGridMode =
    corvettes.length > 0 &&
    (anchorIds.length === 0 || Math.ceil(corvettes.length / anchorIds.length) > 4);
  const frigateOffset = corvetteGridMode
    ? 95 + Math.ceil(corvettes.length / Math.ceil(Math.sqrt(corvettes.length))) * 90 + 40
    : 180;
  frigates.forEach((slot, idx) => {
    addShip(
      slot,
      idx,
      "mf",
      `Quiver MF-${counts.missile_frigate + idx + 1}`,
      escortPosition(idx, frigates.length, frigateOffset, 120, 120),
    );
  });
  // 3. Corvette escort columns/grid; shield clearance is applied after assembly.
  corvettes.forEach((slot, idx) => {
    addShip(
      slot,
      idx,
      "cv",
      `Aegis CV-0${counts.corvette + idx + 1}`,
      escortPosition(idx, corvettes.length, 95, 90, 90),
    );
  });
  scouts.forEach((slot, idx) => {
    addShip(slot, idx, "sct", `Pathfinder SC-${counts.scout + idx + 1}`, [
      forward * 140,
      (idx - (scouts.length - 1) / 2) * 140,
    ]);
  });
  // Flights of eight form separate chevrons, arranged in staggered rows.
  const flightCount = Math.ceil(fighters.length / 8);
  const oddFlightCount = flightCount % 2 === 1;
  fighters.forEach((slot, idx) => {
    const flight = Math.floor(idx / 8);
    const member = idx % 8;
    const rank = Math.ceil(member / 2);
    const side = member % 2 ? 1 : -1;
    let col = flight % 2;
    let row = Math.floor(flight / 2) - (Math.ceil(flightCount / 2) - 1) / 2;
    if (oddFlightCount) {
      if (flight === flightCount - 1) {
        col = 0;
        row = 0;
      } else {
        col = Math.floor((flight % 4) / 2);
        row = (flight % 2 === 0 ? 1 : -1) * (Math.floor(flight / 4) + 1);
      }
    }
    addShip(slot, idx, "sc", `Raider F-${counts.strike_craft + idx + 1}`, [
      forward * ((expandedSpacing ? 440 : 350) + col * 300 - rank * 32),
      row * 520 + side * rank * 56,
    ]);
  });
  counts.battleship += battleships.length;
  counts.carrier += carriers.length;
  counts.dreadnought += dreadnoughts.length;
  counts.missile_frigate += frigates.length;
  counts.ew_frigate += ewFrigates.length;
  counts.tender += tenders.length;
  counts.cruiser += cruisers.length;
  counts.corvette += corvettes.length;
  counts.scout += scouts.length;
  counts.strike_craft += fighters.length;
  return ships;
}
