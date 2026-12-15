import type { ShipState } from "../types/combat";
import { navigationContext } from "./navigationContext";
import { flakThreatRadius } from "./shipProfiles";

export function isCombatAlive(ship: ShipState): boolean {
  return ship.isAlive && !ship.isDocked && !ship.isDebris;
}

export function isActiveWreck(ship: ShipState): boolean {
  return Boolean(ship.isAlive && ship.isDebris);
}

export function hostileFlakThreats(ship: ShipState, ships: ShipState[]): ShipState[] {
  const threats: ShipState[] = [];
  const context = navigationContext(ships);
  const corvettes = context ? context.corvettes : ships;
  for (const enemy of corvettes) {
    if (enemy.hullClass !== "corvette" || !isCombatAlive(enemy) || enemy.team === ship.team)
      continue;
    const radius = flakThreatRadius(enemy);
    if (radius <= 0) continue;
    const dx = enemy.pos[0] - ship.pos[0];
    const dy = enemy.pos[1] - ship.pos[1];
    if (dx * dx + dy * dy <= radius * radius) threats.push(enemy);
  }
  return threats;
}

/** Only committed, healthy attackers lend courage; recovery craft do not count. */
export function swarmFlakFear(ship: ShipState, corvette: ShipState, ships: ShipState[]): number {
  if (
    ship.fighterPhase !== "attack" ||
    ship.carrierRecovering ||
    ship.recoveryStarted !== undefined
  )
    return 1;
  const context = navigationContext(ships);
  const cached = context?.getFlakFear(corvette, ship.team);
  if (cached !== undefined) return cached;
  let attackers = 0;
  const radius = flakThreatRadius(corvette);
  const radiusSquared = radius * radius;
  const grid = context?.separationGrid.ships === ships ? context.separationGrid : undefined;
  grid?.query(corvette, radius);
  for (
    let index = grid ? grid.nextIndex(0) : 0;
    index < ships.length;
    index = grid ? grid.nextIndex(index + 1) : index + 1
  ) {
    const peer = ships[index];
    if (
      !isCombatAlive(peer) ||
      peer.team !== ship.team ||
      peer.hullClass !== "strike_craft" ||
      peer.fighterPhase !== "attack" ||
      peer.carrierRecovering ||
      peer.recoveryStarted !== undefined
    )
      continue;
    const dx = peer.pos[0] - corvette.pos[0];
    const dy = peer.pos[1] - corvette.pos[1];
    if (peer.navigationTargetId === corvette.id || dx * dx + dy * dy <= radiusSquared) attackers++;
  }
  const fear = attackers >= 4 ? Math.max(0.2, (0.5 * 4) / attackers) : 1;
  context?.setFlakFear(corvette, ship.team, fear);
  return fear;
}
