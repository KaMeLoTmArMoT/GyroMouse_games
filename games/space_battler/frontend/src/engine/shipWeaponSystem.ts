import type {
  ArmorSectorIndex,
  ProjectileState,
  ShipState,
  SubsystemKey,
  TurretMountState,
  Vector2,
  WeaponDefinition,
} from "../types/combat";
import type { BeamChannel, BeamLaserSystem } from "./beamLaserSystem";
import {
  applySubsystemDamage,
  checkReactorDetonation,
  computeOverpenAndCrit,
  getCrewCooldownMultiplier,
  getReactorCooldownMultiplier,
  noteShieldCollapse,
  resolveArmorSector,
  SUBSYSTEM_KEYS,
} from "./damageModel";
import type { FighterMissionSystem } from "./fighterMissionSystem";
import { inMountArc, mountPosition, slewTurret } from "./fireControl";
import {
  normalizeAngle,
  rotatePoint,
  vecDistance,
  vecNormalize,
  vecScale,
  vecSub,
} from "./math2d";
import { type ProjectileEngine, setBallisticMeta } from "./projectileEngine";
import { pointDefenseMode, projectileLifetime, projectileMaxHp } from "./shipProfiles";
import type { ClientCombatSimulation } from "./simulation";
import { MAX_WORKER_PROJECTILES } from "./simulationWorkerProtocol";

export const PROJECTILE_SOFT_CAP = MAX_WORKER_PROJECTILES - 64;

type WeaponContext = Pick<
  ClientCombatSimulation,
  | "timeElapsed"
  | "projectiles"
  | "observer"
  | "shieldHaven"
  | "stats"
  | "addCombatLog"
  | "onWeaponImpact"
  | "onShieldHit"
  | "onShipDestroyed"
  | "onBeamFire"
  | "onProjectileFire"
  | "spawnCapitalWrecks"
  | "intelEnabled"
  | "teamIntel"
  | "tickCount"
  | "getShipById"
>;

const FIXED_STEP = 1 / 60;

function sectorToSubsystem(sectorIndex: ArmorSectorIndex): SubsystemKey {
  switch (sectorIndex) {
    case 0:
      return "shieldDeflectors";
    case 1:
    case 7:
      return "crew";
    case 2:
    case 6:
      return "reactor";
    case 3:
    case 5:
      return "thrusters";
    case 4:
      return "mainEngines";
  }
}

export class ShipWeaponSystem {
  private projectileCounter = 0;
  private damageTotals = [0, 0];
  private shieldTotals = [0, 0];
  private readonly context: WeaponContext;
  private readonly missions: FighterMissionSystem;
  private readonly beams: BeamLaserSystem;
  private readonly projectiles: ProjectileEngine;
  private readonly onTorpedoLaunch: (
    ship: ShipState,
    turret: TurretMountState,
    pos: Vector2,
  ) => void;

  constructor(
    context: WeaponContext,
    missions: FighterMissionSystem,
    beams: BeamLaserSystem,
    projectiles: ProjectileEngine,
    onTorpedoLaunch: (ship: ShipState, turret: TurretMountState, pos: Vector2) => void,
  ) {
    this.context = context;
    this.missions = missions;
    this.beams = beams;
    this.projectiles = projectiles;
    this.onTorpedoLaunch = onTorpedoLaunch;
  }

  resetDamageTotals(): void {
    this.damageTotals = [0, 0];
    this.shieldTotals = [0, 0];
  }

  updateTurretAim(
    turret: TurretMountState,
    dt: number,
    ship: ShipState,
    targetPos: Vector2 | null,
    ewJammed = false,
    cosH?: number,
    sinH?: number,
  ): boolean {
    if (!targetPos) return false;
    const c = cosH ?? Math.cos(ship.heading);
    const s = sinH ?? Math.sin(ship.heading);
    const ox = turret.offset[0];
    const oy = turret.offset[1];
    const turretWorldX = ship.pos[0] + (ox * c - oy * s);
    const turretWorldY = ship.pos[1] + (ox * s + oy * c);
    const desiredWorldAngle = Math.atan2(targetPos[1] - turretWorldY, targetPos[0] - turretWorldX);
    const desiredLocal = normalizeAngle(desiredWorldAngle - ship.heading);
    slewTurret(turret, desiredLocal, ewJammed ? dt * 0.8 : dt);
    const isInArc = inMountArc(ship, turret, targetPos, c, s);
    const alignTolerance = turret.isSpinalGimbal ? 0.08 : 0.15;
    const isAligned =
      Math.abs(normalizeAngle(desiredLocal - turret.currentLocalAngle)) < alignTolerance;
    return isInArc && isAligned;
  }

  fireWeapon(
    ship: ShipState,
    turret: TurretMountState,
    targetPos: Vector2,
    targetShip: ShipState | null,
    targetMissile: ProjectileState | null = null,
    ewJammed = false,
  ): void {
    const context = this.context;
    const spawnPos = mountPosition(ship, turret);
    const isBeam = turret.weapon.projectileSpeed <= 0;
    const laserPD = pointDefenseMode(turret.weapon) === "laser";
    const beamTarget = targetShip ?? targetMissile;
    if (
      isBeam &&
      (!beamTarget ||
        (targetMissile && (targetMissile.hp <= 0 || targetMissile.lifetime <= 0)) ||
        vecDistance(spawnPos, beamTarget.pos) > turret.weapon.range ||
        !inMountArc(ship, turret, beamTarget.pos))
    )
      return;
    ship.warpBoostUntil = undefined;
    if ((!isBeam || turret.weapon.weaponType !== "beam_laser") && !laserPD) {
      const cdMult = ship.subsystems
        ? getCrewCooldownMultiplier(ship) * getReactorCooldownMultiplier(ship)
        : 1;
      turret.cooldownTimer = turret.weapon.cooldown * cdMult;
      turret.lastFiredTime = context.timeElapsed;
    }
    if (laserPD) turret.lastFiredTime = context.timeElapsed;
    context.observer?.onShot(context.timeElapsed, ship, turret);
    this.missions.onShot(ship, targetShip);
    // Other zero-speed weapons retain their existing instantaneous hitscan behavior.
    if (isBeam) {
      if (turret.weapon.weaponType === "beam_laser" && beamTarget) {
        this.beams.startBeam(ship, turret, beamTarget, targetShip ? "ship" : "missile");
        return;
      }
      if (context.intelEnabled) {
        context.teamIntel.onWeaponFired(context.tickCount, ship, turret.weapon);
      }
      if (targetShip) {
        const beamColor = ship.team === 0 ? "#38bdf8" : "#ef4444";
        this.applyDamage(
          targetShip,
          laserPD ? 110 * FIXED_STEP : turret.weapon.damage,
          turret.weapon,
          ship.team,
          ship.id,
          turret.id,
          spawnPos,
        );
        if (context.onBeamFire)
          context.onBeamFire(spawnPos, targetShip.pos, beamColor, 2.8, ship.team);
      } else if (targetMissile) {
        this.projectiles.damageProjectile(
          targetMissile,
          laserPD ? 110 * FIXED_STEP : turret.weapon.damage,
          ship.team,
          laserPD ? "laser PD" : "beam battery",
          ship,
        );
        context.onBeamFire?.(
          spawnPos,
          targetMissile.pos,
          ship.team === 0 ? "#38bdf8" : "#ef4444",
          2.8,
          ship.team,
        );
      }
      return;
    }
    this.projectileCounter += 1;
    if (context.intelEnabled) {
      context.teamIntel.onWeaponFired(context.tickCount, ship, turret.weapon);
    }
    const toTarget = vecNormalize(vecSub(targetPos, spawnPos));
    const tubeIndex = ship.turrets.indexOf(turret);
    const launchSpread =
      ship.hullClass === "missile_frigate" && turret.weapon.weaponType === "missile"
        ? (([5, -5, 30, -30][tubeIndex] ?? 0) * Math.PI) / 180
        : 0;
    const flakSpread = turret.weapon.flak
      ? Math.sin(this.projectileCounter * 12.9898) * (turret.weapon.flak.spread ?? 0.035)
      : 0;
    const ewSpread =
      ewJammed && ship.hullClass === "strike_craft"
        ? Math.sin(this.projectileCounter * 12.9898) * 0.08
        : 0;
    const velocity = vecScale(
      rotatePoint(toTarget, launchSpread + flakSpread + ewSpread),
      turret.weapon.projectileSpeed,
    );
    const lifetime = projectileLifetime(turret.weapon);
    const proj: ProjectileState = {
      id: `proj_${this.projectileCounter}`,
      weaponType: turret.weapon.weaponType,
      weapon: {
        ...turret.weapon,
        flak: turret.weapon.flak ? { ...turret.weapon.flak } : undefined,
      },
      damage: turret.weapon.damage,
      ownerId: ship.id,
      ownerTeam: ship.team,
      ...(context.observer ? { ownerMountId: turret.id } : {}),
      pos: spawnPos,
      velocity,
      lifetime,
      targetId: turret.currentTargetId,
      hp: projectileMaxHp(turret.weapon),
      maxHp: projectileMaxHp(turret.weapon),
      isFlakBurst: Boolean(turret.weapon.flak),
    };
    if (turret.weapon.ballisticKind) {
      setBallisticMeta(proj, {
        kind: turret.weapon.ballisticKind,
        aoeRadius: turret.weapon.aoeRadius,
        aoeDamage: turret.weapon.damage,
        fuseDelay: turret.weapon.fuseDelay,
        armingThreshold: turret.weapon.armingThreshold,
      });
    }
    if (context.projectiles.length >= PROJECTILE_SOFT_CAP) {
      let recycleIndex = -1;
      for (let i = 0; i < context.projectiles.length; i++) {
        if (context.projectiles[i].weaponType !== "missile") {
          recycleIndex = i;
          break;
        }
      }
      if (recycleIndex !== -1) {
        context.projectiles.splice(recycleIndex, 1);
      } else if (proj.weaponType === "missile") {
        context.projectiles.shift();
      } else {
        return;
      }
    }
    context.projectiles.push(proj);
    context.onProjectileFire?.(turret.weapon.weaponType, [...spawnPos]);
    if (turret.weapon.weaponType === "missile") this.onTorpedoLaunch(ship, turret, spawnPos);
  }

  applyDamage(
    ship: ShipState,
    rawDamage: number,
    weapon: WeaponDefinition,
    attackerTeam?: number,
    attackerId?: string,
    mountId?: string,
    impactOrigin?: Vector2,
    channel?: BeamChannel,
  ): void {
    const context = this.context;
    if (!ship.isAlive || ship.isDocked) return;
    ship.warpBoostUntil = undefined;
    if (!ship.isDebris && context.intelEnabled && attackerId && rawDamage > 0) {
      const attacker = context.getShipById(attackerId);
      context.teamIntel.onDamageImpact(context.tickCount, attacker, ship);
    }
    if (ship.isDebris) {
      ship.hullCurrent = Math.max(0, ship.hullCurrent - rawDamage * weapon.hullMultiplier);
      if (impactOrigin) context.onWeaponImpact?.(ship, impactOrigin, false, false, true);
      if (ship.hullCurrent <= 0) this.destroyShip(ship);
      return;
    }
    const parent = weapon.shieldMultiplier > 0 ? context.shieldHaven.protectedParent(ship) : null;
    if (parent && rawDamage > 0) {
      const overflowMultiplier = context.shieldHaven.overflowMultiplier(parent);
      const before = context.observer
        ? [parent.shieldCurrent, parent.armorCurrent, parent.hullCurrent]
        : null;
      this.resetShieldDelay(parent);
      const shieldDamage = rawDamage * weapon.shieldMultiplier;
      const absorbed = this.applyShieldDamage(parent, shieldDamage);
      this.recordAttackerDamage(attackerTeam, absorbed);
      if (before)
        context.observer?.onDamage(parent, attackerId, mountId, weapon.weaponType, before);
      if (impactOrigin) context.onWeaponImpact?.(parent, impactOrigin, true, false, false);
      rawDamage =
        absorbed >= shieldDamage || (absorbed > 0 && weapon.weaponType === "missile")
          ? 0
          : rawDamage - absorbed / weapon.shieldMultiplier;
      rawDamage *= overflowMultiplier;
      if (rawDamage <= 0) return;
    }
    if (!context.observer && !context.onWeaponImpact) {
      this.applyDamageInternal(
        ship,
        rawDamage,
        weapon,
        attackerTeam,
        attackerId,
        channel,
        impactOrigin,
      );
      return;
    }
    const before = [ship.shieldCurrent, ship.armorCurrent, ship.hullCurrent];
    this.applyDamageInternal(
      ship,
      rawDamage,
      weapon,
      attackerTeam,
      attackerId,
      channel,
      impactOrigin,
    );
    context.observer?.onDamage(ship, attackerId, mountId, weapon.weaponType, before);
    if (impactOrigin) {
      const shield = ship.shieldCurrent < before[0];
      const armor = ship.armorCurrent < before[1];
      const hull = ship.hullCurrent < before[2];
      if (shield || armor || hull)
        context.onWeaponImpact?.(ship, impactOrigin, shield, armor, hull);
    }
  }

  private deterministicRoll(ship: ShipState, sectorIndex: number): number {
    let x =
      ((this.context.tickCount + 1) * 0x9e3779b1 +
        (this.projectileCounter + 1) * 0x85ebca6b +
        ((ship.shipSlot ?? 0) + 1) * 0xc2b2ae35 +
        sectorIndex * 0x27d4eb2f) |
      0;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 0x100000000;
  }

  private resolveHitSector(ship: ShipState, impactOrigin?: Vector2): ArmorSectorIndex {
    if (!impactOrigin) return 0;
    const dx = impactOrigin[0] - ship.pos[0];
    const dy = impactOrigin[1] - ship.pos[1];
    const cos = Math.cos(ship.heading);
    const sin = Math.sin(ship.heading);
    const localX = dx * cos + dy * sin;
    const localY = -dx * sin + dy * cos;
    return resolveArmorSector(
      localX,
      localY,
      ship.size * 0.5,
      ship.noseThreshold,
      ship.sternThreshold,
    );
  }

  private applyDamageInternal(
    ship: ShipState,
    rawDamage: number,
    weapon: WeaponDefinition,
    attackerTeam?: number,
    attackerId?: string,
    channel?: BeamChannel,
    impactOrigin?: Vector2,
  ): void {
    if (!ship.isAlive) return;
    const reactorDead = ship.subsystems !== undefined && ship.subsystems.reactor.health <= 0;
    if (reactorDead && ship.shieldCurrent > 0) {
      const before = ship.shieldCurrent;
      ship.shieldCurrent = 0;
      noteShieldCollapse(ship, before);
      this.context.shieldHaven.releaseGuests(ship.id);
    }
    this.resetShieldDelay(ship);
    let remaining = rawDamage;
    let totalAbsorbedOrDealt = 0;
    if (!reactorDead && ship.shieldCurrent > 0) {
      const shieldDmg = remaining * weapon.shieldMultiplier;
      const absorbed = this.applyShieldDamage(ship, shieldDmg);
      totalAbsorbedOrDealt += absorbed;
      if (absorbed >= shieldDmg || (absorbed > 0 && weapon.weaponType === "missile")) {
        this.recordAttackerDamage(attackerTeam, totalAbsorbedOrDealt);
        return;
      }
      remaining -= absorbed / weapon.shieldMultiplier;
    }

    const useSectors =
      ship.armorSectorCount === 8 &&
      ship.armorSectors !== undefined &&
      ship.armorSectorsMax !== undefined;

    if (useSectors && ship.armorSectors && ship.armorSectorsMax) {
      const sectorIndex = this.resolveHitSector(ship, impactOrigin);
      const sectorArmor = ship.armorSectors[sectorIndex];
      const sectorMax = ship.armorSectorsMax[sectorIndex];
      const effectiveArmor = (sectorMax > 0 ? sectorArmor / sectorMax : 0) * ship.armorRating;
      const penetration = weapon.penetration ?? (channel ? weapon.damage : remaining);
      const { critChance, critMultiplier } = computeOverpenAndCrit(
        penetration,
        effectiveArmor,
        weapon.baseCritChance,
      );

      if (sectorArmor > 0 && remaining > 0) {
        const denom = penetration + effectiveArmor;
        const mitigation = denom > 0 ? penetration / denom : 1;
        const mitigated = remaining * weapon.armorMultiplier * mitigation;
        if (sectorArmor >= mitigated) {
          ship.armorSectors[sectorIndex] = sectorArmor - mitigated;
          ship.armorCurrent = Math.max(0, ship.armorCurrent - mitigated);
          totalAbsorbedOrDealt += mitigated;
          this.recordAttackerDamage(attackerTeam, totalAbsorbedOrDealt);
          return;
        }
        totalAbsorbedOrDealt += sectorArmor;
        remaining -= sectorArmor / (weapon.armorMultiplier * mitigation);
        ship.armorCurrent = Math.max(0, ship.armorCurrent - sectorArmor);
        ship.armorSectors[sectorIndex] = 0;
      }

      if (remaining > 0) {
        const isDeepPen = weapon.weaponType === "railgun";
        if (
          reactorDead &&
          checkReactorDetonation(
            ship,
            isDeepPen,
            sectorIndex,
            this.deterministicRoll(ship, sectorIndex),
          )
        ) {
          this.recordAttackerDamage(attackerTeam, totalAbsorbedOrDealt + ship.hullCurrent);
          ship.hullCurrent = 0;
          this.destroyShip(ship, attackerTeam);
          return;
        }
        const isCrit = critChance > 0 && this.deterministicRoll(ship, sectorIndex + 8) < critChance;
        const hullDmg = remaining * weapon.hullMultiplier * (isCrit ? critMultiplier : 1);
        const hullBefore = ship.hullCurrent;
        totalAbsorbedOrDealt += Math.min(hullBefore, hullDmg);
        ship.hullCurrent = Math.max(0, hullBefore - hullDmg);
        if (hullBefore > 0 && hullDmg > hullBefore) {
          this.context.observer?.onOverkill?.(ship, attackerId, hullDmg - hullBefore);
        }
        if (ship.subsystems && hullDmg > 0) {
          const hullFrac = hullDmg / Math.max(ship.hullMax, 1);
          const damageRatio = hullFrac * (isCrit ? 1.8 : 0.7);
          const subsystemKey = sectorToSubsystem(sectorIndex);
          applySubsystemDamage(ship, subsystemKey, damageRatio);
          // Structural bleed-through / shock damage propagates to remaining subsystems.
          const isForwardOrMid =
            sectorIndex === 0 ||
            sectorIndex === 1 ||
            sectorIndex === 2 ||
            sectorIndex === 6 ||
            sectorIndex === 7;
          const shockBase = hullFrac * (isCrit ? 0.55 : 0.25);
          const coreShock = hullFrac * (isCrit ? 0.55 : isForwardOrMid ? 0.4 : 0.25);
          for (const key of SUBSYSTEM_KEYS) {
            if (key === subsystemKey) continue;
            applySubsystemDamage(
              ship,
              key,
              key === "crew" || key === "reactor" ? coreShock : shockBase,
            );
          }
          if (isCrit && (sectorIndex === 2 || sectorIndex === 6)) {
            applySubsystemDamage(ship, "crew", damageRatio * 0.25);
          }
        }
        if (ship.hullCurrent <= 0) this.destroyShip(ship, attackerTeam);
      }
      this.recordAttackerDamage(attackerTeam, totalAbsorbedOrDealt);
      return;
    }

    if (ship.armorCurrent > 0 && remaining > 0) {
      // A beam's armor penetration is based on its full pulse, not the tiny tick size.
      const penetration = weapon.penetration ?? (channel ? weapon.damage : remaining);
      const mitigation = penetration / (penetration + ship.armorRating);
      const mitigated = remaining * weapon.armorMultiplier * mitigation;
      if (ship.armorCurrent >= mitigated) {
        ship.armorCurrent -= mitigated;
        totalAbsorbedOrDealt += mitigated;
        this.recordAttackerDamage(attackerTeam, totalAbsorbedOrDealt);
        return;
      }
      totalAbsorbedOrDealt += ship.armorCurrent;
      remaining -= ship.armorCurrent / (weapon.armorMultiplier * mitigation);
      ship.armorCurrent = 0;
    }
    if (remaining > 0) {
      const hullDmg = remaining * weapon.hullMultiplier;
      const hullBefore = ship.hullCurrent;
      totalAbsorbedOrDealt += Math.min(hullBefore, hullDmg);
      ship.hullCurrent = Math.max(0, hullBefore - hullDmg);
      if (hullBefore > 0 && hullDmg > hullBefore) {
        this.context.observer?.onOverkill?.(ship, attackerId, hullDmg - hullBefore);
      }
      if (ship.hullCurrent <= 0) this.destroyShip(ship, attackerTeam);
    }
    this.recordAttackerDamage(attackerTeam, totalAbsorbedOrDealt);
  }

  private resetShieldDelay(ship: ShipState): void {
    ship.shieldDelayTimer =
      ship.shieldRechargeDelay ??
      (ship.hullClass === "battleship" ? 1.5 : ship.hullClass === "cruiser" ? 1.2 : 3.5);
  }

  private applyShieldDamage(ship: ShipState, damage: number): number {
    const before = ship.shieldCurrent;
    const absorbed = Math.min(before, damage);
    ship.shieldCurrent -= absorbed;
    noteShieldCollapse(ship, before);
    this.shieldTotals[ship.team] += absorbed;
    this.context.stats[ship.team].shieldDamageAbsorbed = Math.round(this.shieldTotals[ship.team]);
    if (absorbed > 0) this.context.onShieldHit?.([...ship.pos], Math.min(1, absorbed / 100));
    if (ship.shieldCurrent <= 0) this.context.shieldHaven.releaseGuests(ship.id);
    return absorbed;
  }

  destroyShip(ship: ShipState, attackerTeam?: number): void {
    if (!ship.isAlive) return;
    ship.isAlive = false;
    if (ship.isDebris) return;
    this.context.spawnCapitalWrecks(ship);
    this.context.shieldHaven.refreshAmplification();
    this.context.shieldHaven.releaseGuests(ship.id);
    this.context.stats[ship.team].shipsLost += 1;
    if (this.context.intelEnabled) this.context.teamIntel.onShipDestroyed(ship);
    this.context.onShipDestroyed?.(ship);
    const killerName =
      attackerTeam === undefined
        ? "environmental hazards"
        : attackerTeam === 0
          ? "Terran fleet"
          : "Alien swarm";
    this.context.addCombatLog(
      `${ship.name} eliminated by ${killerName}!`,
      attackerTeam ?? (ship.team === 0 ? 1 : 0),
      "kill",
    );
  }

  private recordAttackerDamage(attackerTeam: number | undefined, amount: number): void {
    if (attackerTeam === undefined || amount <= 0) return;
    const teamStats = this.context.stats[attackerTeam];
    if (!teamStats) return;
    this.damageTotals[attackerTeam] += amount;
    teamStats.damageDealt = Math.round(this.damageTotals[attackerTeam]);
    teamStats.recentDamageWindow.push({ time: this.context.timeElapsed, damage: amount });
  }
}
