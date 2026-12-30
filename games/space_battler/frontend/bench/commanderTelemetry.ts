// Deterministic tactical telemetry for commander benchmark diagnosis.
// Mutates nothing in the simulation: it only observes damage/overkill events and samples
// commands/groups after each fixed step.
import type { CombatObserver } from "../src/engine/combatTelemetry";
import type { CommanderDecision } from "../src/engine/commanderPlanner";
import type { ClientCombatSimulation } from "../src/engine/simulation";
import type { ShipState, WeaponType } from "../src/types/combat";

const OUT_OF_COMBAT_WINDOW_S = 2.5;

export interface GroupBattleTelemetry {
  team: number;
  groupId: number;
  initialShips: number;
  losses: number;
  lossTimesS: number[];
  firstContactS: number | null;
  damageDealt: number;
  damageTaken: number;
  hullDamageDealt: number;
  focusDamage: number;
  focusDamageShare: number;
  overkillHullDamage: number;
  focusOverkillHullDamage: number;
  focusSwitches: number;
  /** Per-ship seconds spent >2.5s without dealing/taking damage after team first contact, summed across alive ships. */
  outOfCombatS: number;
  /** Per-ship seconds alive after team first contact, summed across alive ships. */
  aliveAfterContactS: number;
  outOfCombatShare: number;
  formS: number;
}

export interface TeamBattleTelemetry {
  team: number;
  firstContactS: number | null;
  damageDealt: number;
  damageTaken: number;
  focusDamage: number;
  focusDamageShare: number;
  hullDamageDealt: number;
  overkillHullDamage: number;
  overkillShare: number;
  focusOverkillHullDamage: number;
  focusSwitches: number;
  /** Per-ship seconds spent >2.5s without dealing/taking damage after team first contact, summed across alive ships. */
  outOfCombatS: number;
  /** Per-ship seconds alive after team first contact, summed across alive ships. */
  aliveAfterContactS: number;
  outOfCombatShare: number;
  formS: number;
  directiveChanges: number;
  directiveDurationsS: Record<string, number>;
  groups: GroupBattleTelemetry[];
}

export interface CommanderBattleTelemetryReport {
  teams: [TeamBattleTelemetry, TeamBattleTelemetry];
}

interface GroupState {
  team: 0 | 1;
  groupId: number;
  initialShips: number;
  losses: number;
  lossTimesS: number[];
  firstContactS: number | null;
  damageDealt: number;
  damageTaken: number;
  hullDamageDealt: number;
  focusDamage: number;
  overkillHullDamage: number;
  focusOverkillHullDamage: number;
  focusSwitches: number;
  currentFocusId: string | null;
  currentTaskState: string | undefined;
  outOfCombatS: number;
  aliveAfterContactS: number;
  formS: number;
  alive: number;
}

interface TeamState {
  team: 0 | 1;
  firstContactS: number | null;
  currentDirective: string | undefined;
  directiveChanges: number;
  directiveDurationsS: Map<string, number>;
  seenDecisionSequence: number;
  groups: Map<number, GroupState>;
}

function isTeam(value: number): value is 0 | 1 {
  return value === 0 || value === 1;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  const result = Math.round(value * factor) / factor;
  return Object.is(result, -0) ? 0 : result;
}

function sharePct(part: number, whole: number): number {
  return whole > 0 ? round((part / whole) * 100, 2) : 0;
}

function createTeamState(team: 0 | 1): TeamState {
  return {
    team,
    firstContactS: null,
    currentDirective: undefined,
    directiveChanges: 0,
    directiveDurationsS: new Map(),
    seenDecisionSequence: 0,
    groups: new Map(),
  };
}

function createGroupState(team: 0 | 1, groupId: number): GroupState {
  return {
    team,
    groupId,
    initialShips: 0,
    losses: 0,
    lossTimesS: [],
    firstContactS: null,
    damageDealt: 0,
    damageTaken: 0,
    hullDamageDealt: 0,
    focusDamage: 0,
    overkillHullDamage: 0,
    focusOverkillHullDamage: 0,
    focusSwitches: 0,
    currentFocusId: null,
    currentTaskState: undefined,
    outOfCombatS: 0,
    aliveAfterContactS: 0,
    formS: 0,
    alive: 0,
  };
}

export class CommanderBattleTelemetry implements CombatObserver {
  private readonly sim: ClientCombatSimulation;
  private readonly teams: [TeamState, TeamState] = [createTeamState(0), createTeamState(1)];
  private readonly deadRecorded = new Set<string>();
  private readonly shipLastCombatTimeS = new Map<string, number>();

  constructor(sim: ClientCombatSimulation) {
    this.sim = sim;
    for (const ship of sim.ships) {
      if (!isTeam(ship.team) || ship.isDebris) continue;
      const group = this.ensureGroup(ship.team, ship.groupId);
      group.initialShips++;
    }
  }

  private ensureGroup(team: 0 | 1, groupId: number): GroupState {
    const groups = this.teams[team].groups;
    let group = groups.get(groupId);
    if (!group) {
      group = createGroupState(team, groupId);
      groups.set(groupId, group);
    }
    return group;
  }

  beginTick(sim: ClientCombatSimulation): void {
    for (const teamState of this.teams) {
      for (const group of teamState.groups.values()) {
        const active = sim.getActiveTeamCommand(teamState.team, group.groupId);
        const focus = active?.focusTargetId ?? null;
        // Count target-to-target switches and focus->null clears (initial null->target is not a switch).
        if (group.currentFocusId !== null && group.currentFocusId !== focus) {
          group.focusSwitches++;
        }
        group.currentFocusId = focus;
        group.currentTaskState = active?.taskState;
      }
    }
  }

  endTick(
    sim: ClientCombatSimulation,
    planner: { readonly decisions: readonly CommanderDecision[] } | undefined,
    dt: number,
    plannerTeams: readonly (0 | 1)[] = [0, 1],
  ): void {
    if (planner) this.recordDecisions(planner.decisions, plannerTeams);
    for (const teamState of this.teams) {
      if (teamState.currentDirective) {
        teamState.directiveDurationsS.set(
          teamState.currentDirective,
          (teamState.directiveDurationsS.get(teamState.currentDirective) ?? 0) + dt,
        );
      }
      for (const group of teamState.groups.values()) group.alive = 0;
    }

    const now = sim.timeElapsed;
    for (const ship of sim.ships) {
      if (!isTeam(ship.team) || ship.isDebris) continue;
      const group = this.ensureGroup(ship.team, ship.groupId);
      if (ship.isAlive) {
        group.alive++;
        const firstContactS = this.teams[ship.team].firstContactS;
        if (firstContactS !== null) {
          group.aliveAfterContactS += dt;
          const lastCombatS = this.shipLastCombatTimeS.get(ship.id) ?? Number.NEGATIVE_INFINITY;
          const reference = Math.max(lastCombatS, firstContactS);
          if (now - reference > OUT_OF_COMBAT_WINDOW_S) group.outOfCombatS += dt;
        }
      } else if (!this.deadRecorded.has(ship.id)) {
        this.deadRecorded.add(ship.id);
        group.losses++;
        group.lossTimesS.push(round(sim.timeElapsed, 2));
      }
    }

    for (const teamState of this.teams) {
      for (const group of teamState.groups.values()) {
        if (group.alive <= 0 || teamState.firstContactS === null) continue;
        if (group.currentTaskState === "form") group.formS += dt;
      }
    }
  }

  private recordDecisions(
    decisions: readonly CommanderDecision[],
    plannerTeams: readonly (0 | 1)[],
  ): void {
    for (const decision of decisions) {
      if (!isTeam(decision.team) || !plannerTeams.includes(decision.team)) continue;
      const teamState = this.teams[decision.team];
      if (decision.sequence <= teamState.seenDecisionSequence) continue;
      teamState.seenDecisionSequence = decision.sequence;
      if (teamState.currentDirective !== decision.directive) {
        teamState.currentDirective = decision.directive;
        teamState.directiveChanges++;
      }
    }
  }

  onShot(): void {}
  onShieldRegen(): void {}
  onMountDecision(): void {}
  onProximity(): void {}
  onTick(): void {}

  onDamage(
    target: Readonly<ShipState>,
    sourceId: string | undefined,
    _mountId: string | undefined,
    _weapon: WeaponType | "ram" | "radiation",
    before: readonly number[],
  ): void {
    if (!sourceId || !isTeam(target.team)) return;
    const attacker = this.sim.getShipById(sourceId);
    if (!attacker || !isTeam(attacker.team) || attacker.team === target.team) return;
    const shield = Math.max(0, before[0] - target.shieldCurrent);
    const armor = Math.max(0, before[1] - target.armorCurrent);
    const hull = Math.max(0, before[2] - target.hullCurrent);
    const applied = shield + armor + hull;
    if (applied <= 0) return;

    const time = this.sim.timeElapsed;
    const attackerGroup = this.ensureGroup(attacker.team, attacker.groupId);
    const targetGroup = this.ensureGroup(target.team, target.groupId);
    for (const teamState of [this.teams[attacker.team], this.teams[target.team]]) {
      if (teamState.firstContactS === null) teamState.firstContactS = time;
    }
    if (attackerGroup.firstContactS === null) attackerGroup.firstContactS = time;
    if (targetGroup.firstContactS === null) targetGroup.firstContactS = time;
    this.shipLastCombatTimeS.set(attacker.id, time);
    this.shipLastCombatTimeS.set(target.id, time);

    attackerGroup.damageDealt += applied;
    attackerGroup.hullDamageDealt += hull;
    targetGroup.damageTaken += applied;
    // Limitation: CombatObserver.onDamage does not carry launch-time projectile focus metadata,
    // so focusDamage is attributed against attackerGroup.currentFocusId at impact time.
    if (attackerGroup.currentFocusId === target.id) attackerGroup.focusDamage += applied;
  }

  onOverkill(
    target: Readonly<ShipState>,
    sourceId: string | undefined,
    excessHullDamage: number,
  ): void {
    if (!sourceId || !(excessHullDamage > 0) || !isTeam(target.team)) return;
    const attacker = this.sim.getShipById(sourceId);
    if (!attacker || !isTeam(attacker.team) || attacker.team === target.team) return;
    const group = this.ensureGroup(attacker.team, attacker.groupId);
    group.overkillHullDamage += excessHullDamage;
    // Limitation: attributed against group.currentFocusId at impact time (same as focusDamage).
    if (group.currentFocusId === target.id) group.focusOverkillHullDamage += excessHullDamage;
  }

  report(): CommanderBattleTelemetryReport {
    const buildTeam = (teamState: TeamState): TeamBattleTelemetry => {
      const groups = [...teamState.groups.values()]
        .sort((a, b) => a.groupId - b.groupId)
        .map((group): GroupBattleTelemetry => {
          const aliveAfterContactS = round(group.aliveAfterContactS, 2);
          const outOfCombatS = round(group.outOfCombatS, 2);
          return {
            team: group.team,
            groupId: group.groupId,
            initialShips: group.initialShips,
            losses: group.losses,
            lossTimesS: [...group.lossTimesS],
            firstContactS: group.firstContactS === null ? null : round(group.firstContactS, 2),
            damageDealt: Math.round(group.damageDealt),
            damageTaken: Math.round(group.damageTaken),
            hullDamageDealt: Math.round(group.hullDamageDealt),
            focusDamage: Math.round(group.focusDamage),
            focusDamageShare: sharePct(group.focusDamage, group.damageDealt),
            overkillHullDamage: Math.round(group.overkillHullDamage),
            focusOverkillHullDamage: Math.round(group.focusOverkillHullDamage),
            focusSwitches: group.focusSwitches,
            outOfCombatS,
            aliveAfterContactS,
            outOfCombatShare: sharePct(outOfCombatS, aliveAfterContactS),
            formS: round(group.formS, 2),
          };
        });

      const sum = (getter: (group: GroupBattleTelemetry) => number): number =>
        groups.reduce((total, group) => total + getter(group), 0);
      const damageDealt = sum((group) => group.damageDealt);
      const focusDamage = sum((group) => group.focusDamage);
      const hullDamageDealt = sum((group) => group.hullDamageDealt);
      const overkillHullDamage = sum((group) => group.overkillHullDamage);
      const outOfCombatS = round(
        sum((group) => group.outOfCombatS),
        2,
      );
      const aliveAfterContactS = round(
        sum((group) => group.aliveAfterContactS),
        2,
      );
      const directiveDurationsS: Record<string, number> = {};
      for (const directive of [...teamState.directiveDurationsS.keys()].sort()) {
        directiveDurationsS[directive] = round(
          teamState.directiveDurationsS.get(directive) ?? 0,
          2,
        );
      }
      return {
        team: teamState.team,
        firstContactS: teamState.firstContactS === null ? null : round(teamState.firstContactS, 2),
        damageDealt,
        damageTaken: sum((group) => group.damageTaken),
        focusDamage,
        focusDamageShare: sharePct(focusDamage, damageDealt),
        hullDamageDealt,
        overkillHullDamage,
        overkillShare: sharePct(overkillHullDamage, hullDamageDealt + overkillHullDamage),
        focusOverkillHullDamage: sum((group) => group.focusOverkillHullDamage),
        focusSwitches: sum((group) => group.focusSwitches),
        outOfCombatS,
        aliveAfterContactS,
        outOfCombatShare: sharePct(outOfCombatS, aliveAfterContactS),
        formS: round(
          sum((group) => group.formS),
          2,
        ),
        directiveChanges: teamState.directiveChanges,
        directiveDurationsS,
        groups,
      };
    };
    return { teams: [buildTeam(this.teams[0]), buildTeam(this.teams[1])] };
  }
}
