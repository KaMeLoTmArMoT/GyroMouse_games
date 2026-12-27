import type { ShipState, TurretMountState, Vector2, WeaponDefinition } from "../types/combat";
import {
  DEFAULT_NOSE_THRESHOLD,
  DEFAULT_STERN_THRESHOLD,
  initShipDamageModel,
} from "./damageModel";

export const ALIEN_SNIPER_NOSE_THRESHOLD = 0.55;
// Nose weight 4.2 / (4.2 + 7 * 1) = 0.375 (37.5% of total armor in Nose sector).
const ALIEN_SNIPER_SECTOR_WEIGHTS: readonly number[] = [4.2, 1, 1, 1, 1, 1, 1, 1];

const HUMAN_BROADSIDE_RAILGUN: WeaponDefinition = {
  weaponType: "railgun",
  name: "Broadside Heavy Railgun",
  ballisticKind: "railgun",
  damage: 260,
  cooldown: 3.6,
  range: 2450,
  projectileSpeed: 2600,
  trackingSpeed: 0.45,
  shieldMultiplier: 1.0,
  armorMultiplier: 1.35,
  hullMultiplier: 1.25,
  baseCritChance: 0.05,
  penetration: 180,
  armingThreshold: 14,
  cost: 420,
};

const HUMAN_FLAK_PD: WeaponDefinition = {
  weaponType: "point_defense",
  name: "Heavy Flak PD",
  damage: 4,
  cooldown: 1.1,
  range: 1100,
  projectileSpeed: 1500,
  trackingSpeed: 6.0,
  shieldMultiplier: 0.35,
  armorMultiplier: 0.45,
  hullMultiplier: 0.45,
  flak: { lifetime: 0.9, triggerRadius: 18, blastRadius: 23, missileDamage: 23 },
  cost: 160,
};

const HUMAN_SUPPRESSION_FLAK: WeaponDefinition = {
  weaponType: "point_defense",
  name: "Long-Range Suppression Flak",
  damage: 2,
  cooldown: 0.23,
  range: 1550,
  projectileSpeed: 1800,
  trackingSpeed: 5.5,
  shieldMultiplier: 0.3,
  armorMultiplier: 0.35,
  hullMultiplier: 0.35,
  flak: {
    lifetime: 1.0,
    triggerRadius: 20,
    blastRadius: 36,
    missileDamage: 26,
    spread: 0.095,
  },
  cost: 220,
};

const ALIEN_SPINAL_LASER: WeaponDefinition = {
  weaponType: "beam_laser",
  name: "Spinal Lance Laser",
  damage: 300,
  cooldown: 3.8,
  range: 3900,
  projectileSpeed: 0,
  trackingSpeed: 0.65,
  shieldMultiplier: 1.35,
  armorMultiplier: 0.85,
  hullMultiplier: 1.0,
  baseCritChance: 0.05,
  penetration: 165,
  cost: 520,
};

const ALIEN_SECONDARY_PLASMA: WeaponDefinition = {
  weaponType: "plasma",
  name: "Heavy Plasma Battery",
  damage: 130,
  cooldown: 2.8,
  range: 2400,
  projectileSpeed: 1050,
  trackingSpeed: 1.1,
  shieldMultiplier: 0.9,
  armorMultiplier: 1.5,
  hullMultiplier: 1.15,
  baseCritChance: 0.04,
  penetration: 135,
  cost: 280,
};

const ALIEN_LASER_PD: WeaponDefinition = {
  weaponType: "point_defense",
  name: "Precision Laser PD",
  damage: 1,
  cooldown: 0.7,
  range: 750,
  // Non-zero projectile speed ensures damage & cooldown apply instead of the
  // continuous 110 DPS laserPD beam path in shipWeaponSystem.ts.
  projectileSpeed: 2200,
  trackingSpeed: 7.0,
  shieldMultiplier: 0.4,
  armorMultiplier: 0.4,
  hullMultiplier: 0.5,
  cost: 150,
};

const ALIEN_PULSE_PD: WeaponDefinition = {
  weaponType: "point_defense",
  name: "Pulse Intercept Array",
  damage: 3,
  cooldown: 0.3,
  range: 1520,
  projectileSpeed: 2000,
  trackingSpeed: 6.4,
  shieldMultiplier: 0.35,
  armorMultiplier: 0.35,
  hullMultiplier: 0.4,
  flak: {
    lifetime: 1.0,
    triggerRadius: 18,
    blastRadius: 34,
    missileDamage: 16,
    spread: 0.05,
  },
  cost: 240,
};

const HUMAN_CORVETTE_CANNON: WeaponDefinition = {
  weaponType: "railgun",
  name: "Escort Autocannon",
  ballisticKind: "ap",
  damage: 38,
  cooldown: 0.42,
  range: 1450,
  projectileSpeed: 2100,
  trackingSpeed: 3.4,
  shieldMultiplier: 0.9,
  armorMultiplier: 1.15,
  hullMultiplier: 1.1,
  baseCritChance: 0.04,
  penetration: 52,
  cost: 180,
};

const HUMAN_CORVETTE_PD: WeaponDefinition = {
  weaponType: "point_defense",
  name: "Escort Flak PD",
  damage: 4,
  cooldown: 0.32,
  range: 1050,
  projectileSpeed: 1750,
  trackingSpeed: 6.2,
  shieldMultiplier: 0.45,
  armorMultiplier: 0.45,
  hullMultiplier: 0.5,
  flak: {
    lifetime: 0.85,
    triggerRadius: 18,
    blastRadius: 28,
    missileDamage: 15,
    spread: 0.06,
  },
  cost: 150,
};

const ALIEN_CORVETTE_PULSE: WeaponDefinition = {
  weaponType: "plasma",
  name: "Strike Pulse Cannon",
  damage: 50,
  cooldown: 0.48,
  range: 1550,
  projectileSpeed: 1950,
  trackingSpeed: 3.1,
  shieldMultiplier: 1.1,
  armorMultiplier: 1.0,
  hullMultiplier: 1.05,
  baseCritChance: 0.04,
  penetration: 52,
  cost: 180,
};

const ALIEN_CORVETTE_PD: WeaponDefinition = {
  weaponType: "point_defense",
  name: "Wing Pulse PD",
  damage: 4,
  cooldown: 0.28,
  range: 1050,
  projectileSpeed: 1950,
  trackingSpeed: 6.6,
  shieldMultiplier: 0.45,
  armorMultiplier: 0.45,
  hullMultiplier: 0.5,
  flak: {
    lifetime: 0.85,
    triggerRadius: 18,
    blastRadius: 34,
    missileDamage: 18,
    spread: 0.045,
  },
  cost: 150,
};

const HUMAN_FRIGATE_RAIL: WeaponDefinition = {
  weaponType: "railgun",
  name: "Frigate Twin Railgun",
  ballisticKind: "railgun",
  damage: 175,
  cooldown: 1.95,
  range: 1950,
  projectileSpeed: 2450,
  trackingSpeed: 1.25,
  shieldMultiplier: 1.0,
  armorMultiplier: 1.35,
  hullMultiplier: 1.25,
  baseCritChance: 0.05,
  penetration: 140,
  armingThreshold: 12,
  cost: 360,
};

const HUMAN_FRIGATE_PD: WeaponDefinition = {
  weaponType: "point_defense",
  name: "Frigate Flak PD",
  damage: 5,
  cooldown: 0.26,
  range: 1250,
  projectileSpeed: 1800,
  trackingSpeed: 6.0,
  shieldMultiplier: 0.4,
  armorMultiplier: 0.45,
  hullMultiplier: 0.45,
  flak: {
    lifetime: 0.9,
    triggerRadius: 19,
    blastRadius: 42,
    missileDamage: 28,
    spread: 0.065,
  },
  cost: 190,
};

const HUMAN_SIEGE_TORPEDO: WeaponDefinition = {
  weaponType: "missile",
  name: "Siege Torpedo",
  ballisticKind: "torpedo",
  damage: 1333,
  cooldown: 6.25,
  range: 2900,
  projectileSpeed: 260,
  missileAccel: 140,
  missileMaxSpeed: 760,
  missileTurnRate: 0.42,
  hitRadius: 8,
  fuelDuration: 9.0,
  projectileHp: 340,
  trackingSpeed: 0.9,
  shieldMultiplier: 1.0,
  armorMultiplier: 1.9,
  hullMultiplier: 1.9,
  baseCritChance: 0.08,
  penetration: 220,
  aoeRadius: 80,
  fuseDelay: 0,
  cost: 620,
};

const ALIEN_FRIGATE_LANCE: WeaponDefinition = {
  weaponType: "beam_laser",
  name: "Frigate Spinal Lance",
  damage: 222,
  cooldown: 2.25,
  range: 2200,
  projectileSpeed: 0,
  trackingSpeed: 1.05,
  shieldMultiplier: 1.35,
  armorMultiplier: 1.15,
  hullMultiplier: 1.1,
  baseCritChance: 0.06,
  penetration: 145,
  cost: 410,
};

const ALIEN_FRIGATE_PD: WeaponDefinition = {
  weaponType: "point_defense",
  name: "Frigate Pulse PD",
  damage: 5,
  cooldown: 0.26,
  range: 1250,
  projectileSpeed: 1980,
  trackingSpeed: 6.4,
  shieldMultiplier: 0.4,
  armorMultiplier: 0.4,
  hullMultiplier: 0.45,
  flak: {
    lifetime: 0.9,
    triggerRadius: 18,
    blastRadius: 36,
    missileDamage: 24,
    spread: 0.05,
  },
  cost: 190,
};

const ALIEN_VOID_TORPEDO: WeaponDefinition = {
  weaponType: "missile",
  name: "Void Torpedo",
  ballisticKind: "torpedo",
  damage: 1208,
  cooldown: 5.83,
  range: 3000,
  projectileSpeed: 280,
  missileAccel: 150,
  missileMaxSpeed: 800,
  missileTurnRate: 0.46,
  hitRadius: 7.5,
  fuelDuration: 9.0,
  projectileHp: 310,
  trackingSpeed: 1.0,
  shieldMultiplier: 1.1,
  armorMultiplier: 1.8,
  hullMultiplier: 1.8,
  baseCritChance: 0.08,
  penetration: 230,
  aoeRadius: 75,
  fuseDelay: 0,
  cost: 620,
};

const HUMAN_CRUISER_RAIL: WeaponDefinition = {
  weaponType: "railgun",
  name: "Cruiser Heavy Twin Railgun",
  ballisticKind: "railgun",
  damage: 285,
  cooldown: 2.0,
  range: 2700,
  projectileSpeed: 2550,
  trackingSpeed: 0.9,
  shieldMultiplier: 1.0,
  armorMultiplier: 1.4,
  hullMultiplier: 1.3,
  baseCritChance: 0.05,
  penetration: 180,
  armingThreshold: 13,
  cost: 440,
};

const HUMAN_CRUISER_PD: WeaponDefinition = {
  weaponType: "point_defense",
  name: "Cruiser Flak PD",
  damage: 6,
  cooldown: 0.27,
  range: 1380,
  projectileSpeed: 1820,
  trackingSpeed: 5.9,
  shieldMultiplier: 0.35,
  armorMultiplier: 0.4,
  hullMultiplier: 0.45,
  flak: {
    lifetime: 0.95,
    triggerRadius: 19,
    blastRadius: 44,
    missileDamage: 30,
    spread: 0.075,
  },
  cost: 210,
};

const ALIEN_CRUISER_LANCE: WeaponDefinition = {
  weaponType: "beam_laser",
  name: "Cruiser Spinal Lance",
  damage: 660,
  cooldown: 1.85,
  range: 2800,
  projectileSpeed: 0,
  trackingSpeed: 0.95,
  shieldMultiplier: 1.35,
  armorMultiplier: 1.15,
  hullMultiplier: 1.1,
  baseCritChance: 0.06,
  penetration: 180,
  cost: 480,
};

const ALIEN_CRUISER_PLASMA: WeaponDefinition = {
  weaponType: "plasma",
  name: "Cruiser Heavy Plasma Battery",
  damage: 200,
  cooldown: 1.9,
  range: 2600,
  projectileSpeed: 1250,
  trackingSpeed: 1.4,
  shieldMultiplier: 0.95,
  armorMultiplier: 1.45,
  hullMultiplier: 1.2,
  baseCritChance: 0.05,
  penetration: 130,
  cost: 290,
};

const ALIEN_CRUISER_PD: WeaponDefinition = {
  weaponType: "point_defense",
  name: "Cruiser Pulse PD",
  damage: 5,
  cooldown: 0.27,
  range: 1380,
  projectileSpeed: 2000,
  trackingSpeed: 6.4,
  shieldMultiplier: 0.35,
  armorMultiplier: 0.35,
  hullMultiplier: 0.4,
  flak: {
    lifetime: 0.95,
    triggerRadius: 18,
    blastRadius: 44,
    missileDamage: 30,
    spread: 0.05,
  },
  cost: 210,
};

const MOSQUITO_PLASMA: WeaponDefinition = {
  weaponType: "plasma",
  name: "Light Pulse Blaster",
  damage: 20,
  cooldown: 0.28,
  range: 750,
  projectileSpeed: 1300,
  trackingSpeed: 2.5,
  shieldMultiplier: 1.0,
  armorMultiplier: 0.55,
  hullMultiplier: 1.0,
  penetration: 14,
  cost: 60,
};

const BOMBER_TORPEDO: WeaponDefinition = {
  weaponType: "missile",
  name: "Heavy Siege Torpedo",
  ballisticKind: "torpedo",
  damage: 750,
  cooldown: 3.25,
  range: 2600,
  projectileSpeed: 650,
  fuelDuration: 8,
  projectileHp: 145,
  trackingSpeed: 1.6,
  shieldMultiplier: 1.0,
  armorMultiplier: 1.8,
  hullMultiplier: 1.8,
  baseCritChance: 0.06,
  penetration: 160,
  aoeRadius: 55,
  fuseDelay: 0,
  cost: 380,
};

function makeTurret(
  id: string,
  offset: Vector2,
  baseArc: [number, number],
  currentLocalAngle: number,
  weapon: WeaponDefinition,
  barrelLength: number,
  baseRadius: number,
  cooldownTimer = 0,
  isSpinalGimbal = false,
): TurretMountState {
  return {
    id,
    offset,
    baseArc,
    trackingSpeed: weapon.trackingSpeed,
    weapon: { ...weapon, ...(weapon.flak ? { flak: { ...weapon.flak } } : {}) },
    currentLocalAngle,
    cooldownTimer,
    currentTargetId: null,
    barrelLength,
    baseRadius,
    ...(isSpinalGimbal ? { isSpinalGimbal: true } : {}),
  };
}

function buildHumanBroadsideTurrets(shipId: string): TurretMountState[] {
  const turrets: TurretMountState[] = [];
  // 16 port + 16 starboard main railgun batteries = 32
  for (let i = 0; i < 16; i++) {
    const x = -225 + (i / 15) * 450;
    const yAbs = i === 0 ? 92 : 120; // i=0 sits inside stern core taper
    const stagger = (i % 4) * 0.2;
    turrets.push(
      makeTurret(
        `${shipId}_port_rail_${i}`,
        [x, -yAbs],
        [-Math.PI * 0.88, -Math.PI * 0.12],
        -Math.PI / 2,
        HUMAN_BROADSIDE_RAILGUN,
        24,
        7,
        stagger,
      ),
    );
    turrets.push(
      makeTurret(
        `${shipId}_stbd_rail_${i}`,
        [x, yAbs],
        [Math.PI * 0.12, Math.PI * 0.88],
        Math.PI / 2,
        HUMAN_BROADSIDE_RAILGUN,
        24,
        7,
        stagger + 0.1,
      ),
    );
  }
  // 32 perimeter flak point-defense turrets = 64 total
  // Overrides seat the 18 positions where the nominal ellipse leaves the stepped hull silhouette.
  const humanPdOverrides: Partial<Record<number, [number, number]>> = {
    0: [236, 0],
    1: [292, 62],
    5: [172, 100],
    6: [108, 66],
    7: [52, 66],
    8: [-26, 66],
    9: [-68, 128],
    14: [-230, 74],
    15: [-230, 38],
    16: [-230, 0],
    17: [-230, -38],
    18: [-230, -74],
    23: [-68, -128],
    24: [-26, -66],
    25: [52, -66],
    26: [108, -66],
    27: [172, -100],
    31: [292, -62],
  };
  for (let i = 0; i < 32; i++) {
    const angle = (i / 32) * Math.PI * 2;
    const offset: Vector2 = humanPdOverrides[i] ?? [Math.cos(angle) * 290, Math.sin(angle) * 145];
    turrets.push(
      makeTurret(
        `${shipId}_pd_${i}`,
        offset,
        [-Math.PI, Math.PI],
        angle,
        HUMAN_FLAK_PD,
        8,
        3.5,
        (i % 8) * 0.04,
      ),
    );
  }
  // 6 long-range suppression flak / CIWS autocannons (3 port + 3 starboard) = 70 total
  const suppressionX = [-150, 0, 150];
  for (let i = 0; i < suppressionX.length; i++) {
    const x = suppressionX[i];
    const stagger = i * 0.07;
    turrets.push(
      makeTurret(
        `${shipId}_port_supp_flak_${i}`,
        [x, -72],
        [-Math.PI * 0.9, -Math.PI * 0.1],
        -Math.PI / 2,
        HUMAN_SUPPRESSION_FLAK,
        15,
        5.5,
        stagger,
      ),
    );
    turrets.push(
      makeTurret(
        `${shipId}_stbd_supp_flak_${i}`,
        [x, 72],
        [Math.PI * 0.1, Math.PI * 0.9],
        Math.PI / 2,
        HUMAN_SUPPRESSION_FLAK,
        15,
        5.5,
        stagger + 0.035,
      ),
    );
  }
  return turrets;
}

function buildAlienSniperTurrets(shipId: string): TurretMountState[] {
  const turrets: TurretMountState[] = [];
  // 8 bow spinal lance lasers
  for (let i = 0; i < 8; i++) {
    const y = -56 + (i / 7) * 112;
    turrets.push(
      makeTurret(
        `${shipId}_spinal_${i}`,
        [310, y],
        [-Math.PI / 18, Math.PI / 18],
        0,
        ALIEN_SPINAL_LASER,
        36,
        8,
        (i % 4) * 0.25,
        true,
      ),
    );
  }
  // 8 port + 8 starboard secondary plasma batteries = 16
  for (let i = 0; i < 8; i++) {
    const x = -160 + (i / 7) * 320;
    const stagger = (i % 4) * 0.15;
    turrets.push(
      makeTurret(
        `${shipId}_port_plasma_${i}`,
        [x, -105],
        [-Math.PI * 0.85, -Math.PI * 0.15],
        -Math.PI / 2,
        ALIEN_SECONDARY_PLASMA,
        16,
        5.5,
        stagger,
      ),
    );
    turrets.push(
      makeTurret(
        `${shipId}_stbd_plasma_${i}`,
        [x, 105],
        [Math.PI * 0.15, Math.PI * 0.85],
        Math.PI / 2,
        ALIEN_SECONDARY_PLASMA,
        16,
        5.5,
        stagger + 0.08,
      ),
    );
  }
  // 24 perimeter laser PD turrets = 48 total
  // Overrides seat the waist-notch, stern-notch, and edge-close mounts cleanly inside the carapace.
  const alienPdOverrides: Partial<Record<number, [number, number]>> = {
    5: [72, 108],
    6: [0, 122],
    12: [-260, 0],
    18: [0, -122],
    19: [72, -108],
  };
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const offset: Vector2 = alienPdOverrides[i] ?? [Math.cos(angle) * 280, Math.sin(angle) * 130];
    turrets.push(
      makeTurret(
        `${shipId}_pd_${i}`,
        offset,
        [-Math.PI, Math.PI],
        angle,
        ALIEN_LASER_PD,
        7,
        3,
        (i % 6) * 0.04,
      ),
    );
  }
  // 6 long-range pulse intercept PD arrays (3 port + 3 starboard) = 54 total
  const pulsePdX = [-140, 0, 140];
  for (let i = 0; i < pulsePdX.length; i++) {
    const x = pulsePdX[i];
    const stagger = i * 0.08;
    turrets.push(
      makeTurret(
        `${shipId}_port_pulse_pd_${i}`,
        [x, -68],
        [-Math.PI * 0.9, -Math.PI * 0.1],
        -Math.PI / 2,
        ALIEN_PULSE_PD,
        13,
        5,
        stagger,
      ),
    );
    turrets.push(
      makeTurret(
        `${shipId}_stbd_pulse_pd_${i}`,
        [x, 68],
        [Math.PI * 0.1, Math.PI * 0.9],
        Math.PI / 2,
        ALIEN_PULSE_PD,
        13,
        5,
        stagger + 0.04,
      ),
    );
  }
  return turrets;
}

export function createHumanBroadsideGiant(
  team: number,
  pos: Vector2,
  heading: number,
  id: string,
): ShipState {
  const turrets = buildHumanBroadsideTurrets(id);
  const ship: ShipState = {
    id,
    name: "Commonwealth Broadside Giant",
    team,
    groupId: 1,
    hullClass: "dreadnought",
    hullModel: "human_obereg_giant",
    pos: [pos[0], pos[1]],
    velocity: [0, 0],
    heading,
    maxSpeed: 48,
    turnRate: 0.16,
    size: 400,
    shieldMax: 24000,
    shieldCurrent: 24000,
    shieldRegen: 220,
    shieldDelayTimer: 0,
    shieldRechargeDelay: 6.0,
    armorMax: 48000,
    armorCurrent: 48000,
    armorRating: 120,
    hullMax: 80000,
    hullCurrent: 80000,
    turrets,
    turretStartIndex: 0,
    turretCount: turrets.length,
    cost: 18000,
    isAlive: true,
  };
  initShipDamageModel(ship, 8, DEFAULT_NOSE_THRESHOLD, DEFAULT_STERN_THRESHOLD);
  return ship;
}

export function createAlienNoseSniperGiant(
  team: number,
  pos: Vector2,
  heading: number,
  id: string,
): ShipState {
  const turrets = buildAlienSniperTurrets(id);
  const ship: ShipState = {
    id,
    name: "Alien Monolith Nose Sniper",
    team,
    groupId: 1,
    hullClass: "battleship",
    hullModel: "alien_monolith_giant",
    pos: [pos[0], pos[1]],
    velocity: [0, 0],
    heading,
    maxSpeed: 24,
    turnRate: 0.09,
    size: 400,
    shieldMax: 26000,
    shieldCurrent: 26000,
    shieldRegen: 260,
    shieldDelayTimer: 0,
    shieldRechargeDelay: 5.5,
    armorMax: 48000,
    armorCurrent: 48000,
    armorRating: 115,
    hullMax: 72000,
    hullCurrent: 72000,
    turrets,
    turretStartIndex: 0,
    turretCount: turrets.length,
    cost: 18000,
    isAlive: true,
  };
  initShipDamageModel(
    ship,
    8,
    ALIEN_SNIPER_NOSE_THRESHOLD,
    DEFAULT_STERN_THRESHOLD,
    ALIEN_SNIPER_SECTOR_WEIGHTS,
  );
  return ship;
}

export function createMosquito(
  team: number,
  pos: Vector2,
  heading: number,
  id: string,
  piloted = true,
): ShipState {
  const turrets = [
    makeTurret(`${id}_gun`, [3, 0], [-Math.PI / 3, Math.PI / 3], 0, MOSQUITO_PLASMA, 4, 1.5),
  ];
  const ship: ShipState = {
    id,
    name: piloted ? "Mosquito Interceptor" : "Mosquito Drone",
    team,
    groupId: 2,
    hullClass: "strike_craft",
    hullModel: "mosquito",
    pos: [pos[0], pos[1]],
    velocity: [0, 0],
    heading,
    maxSpeed: 420,
    turnRate: 5.2,
    maxLateralG: piloted ? 1100 : Infinity,
    size: 5,
    shieldMax: 70,
    shieldCurrent: 70,
    shieldRegen: 8,
    shieldDelayTimer: 0,
    shieldRechargeDelay: 3.5,
    armorMax: 40,
    armorCurrent: 40,
    armorRating: 5,
    hullMax: 90,
    hullCurrent: 90,
    turrets,
    turretStartIndex: 0,
    turretCount: turrets.length,
    cost: piloted ? 80 : 60,
    isAlive: true,
  };
  initShipDamageModel(ship, 1);
  return ship;
}

export function createTorpedoBomber(
  team: number,
  pos: Vector2,
  heading: number,
  id: string,
): ShipState {
  const turrets = [
    makeTurret(`${id}_torp`, [6, 0], [-Math.PI / 6, Math.PI / 6], 0, BOMBER_TORPEDO, 7, 2.5),
  ];
  const ship: ShipState = {
    id,
    name: "Torpedo Bomber",
    team,
    groupId: 3,
    hullClass: "strike_craft",
    hullModel: "torpedo_bomber",
    pos: [pos[0], pos[1]],
    velocity: [0, 0],
    heading,
    maxSpeed: 315,
    turnRate: 3.1,
    maxLateralG: 800,
    size: 11,
    shieldMax: 160,
    shieldCurrent: 160,
    shieldRegen: 10,
    shieldDelayTimer: 0,
    shieldRechargeDelay: 4.0,
    armorMax: 100,
    armorCurrent: 100,
    armorRating: 18,
    hullMax: 200,
    hullCurrent: 200,
    turrets,
    turretStartIndex: 0,
    turretCount: turrets.length,
    cost: 180,
    isAlive: true,
  };
  initShipDamageModel(ship, 1);
  return ship;
}

export function createCorvette(team: number, pos: Vector2, heading: number, id: string): ShipState {
  const isHuman = team === 0;
  const size = isHuman ? 32 : 30;
  const turrets = isHuman
    ? [
        makeTurret(
          `${id}_dorsal`,
          [0.18 * size, 0],
          [-Math.PI * 0.72, Math.PI * 0.72],
          0,
          HUMAN_CORVETTE_CANNON,
          10,
          3.6,
        ),
        makeTurret(
          `${id}_port_pd`,
          [-0.22 * size, -0.42 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          HUMAN_CORVETTE_PD,
          6.5,
          2.6,
          0.07,
        ),
        makeTurret(
          `${id}_stbd_pd`,
          [-0.22 * size, 0.42 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          HUMAN_CORVETTE_PD,
          6.5,
          2.6,
          0.14,
        ),
      ]
    : [
        makeTurret(
          `${id}_dorsal`,
          [-0.1 * size, 0],
          [-Math.PI * 0.72, Math.PI * 0.72],
          0,
          ALIEN_CORVETTE_PULSE,
          10,
          3.6,
        ),
        makeTurret(
          `${id}_port_pd`,
          [-0.18 * size, -0.46 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          ALIEN_CORVETTE_PD,
          6.5,
          2.6,
          0.07,
        ),
        makeTurret(
          `${id}_stbd_pd`,
          [-0.18 * size, 0.46 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          ALIEN_CORVETTE_PD,
          6.5,
          2.6,
          0.14,
        ),
      ];

  const ship: ShipState = isHuman
    ? {
        id,
        name: "Human Escort Gunship",
        team,
        groupId: 4,
        hullClass: "corvette",
        hullModel: "corvette",
        pos: [pos[0], pos[1]],
        velocity: [0, 0],
        heading,
        maxSpeed: 228,
        turnRate: 1.7,
        maxLateralG: 620,
        size,
        shieldMax: 900,
        shieldCurrent: 900,
        shieldRegen: 40,
        shieldDelayTimer: 0,
        shieldRechargeDelay: 4.5,
        armorMax: 1200,
        armorCurrent: 1200,
        armorRating: 32,
        hullMax: 1800,
        hullCurrent: 1800,
        turrets,
        turretStartIndex: 0,
        turretCount: turrets.length,
        cost: 750,
        isAlive: true,
      }
    : {
        id,
        name: "Alien Strike Corvette",
        team,
        groupId: 4,
        hullClass: "corvette",
        hullModel: "corvette",
        pos: [pos[0], pos[1]],
        velocity: [0, 0],
        heading,
        maxSpeed: 258,
        turnRate: 2.0,
        maxLateralG: 700,
        size,
        shieldMax: 1100,
        shieldCurrent: 1100,
        shieldRegen: 55,
        shieldDelayTimer: 0,
        shieldRechargeDelay: 4.0,
        armorMax: 1050,
        armorCurrent: 1050,
        armorRating: 31,
        hullMax: 1650,
        hullCurrent: 1650,
        turrets,
        turretStartIndex: 0,
        turretCount: turrets.length,
        cost: 750,
        isAlive: true,
      };
  initShipDamageModel(ship, 1);
  return ship;
}

export function createFrigate(team: number, pos: Vector2, heading: number, id: string): ShipState {
  const isHuman = team === 0;
  const size = isHuman ? 78 : 74;
  const turrets = isHuman
    ? [
        makeTurret(
          `${id}_dorsal_rail`,
          [0.16 * size, 0],
          [-Math.PI * 0.65, Math.PI * 0.65],
          0,
          HUMAN_FRIGATE_RAIL,
          16,
          5.2,
        ),
        makeTurret(
          `${id}_port_torp`,
          [-0.155 * size, -0.295 * size],
          [-Math.PI * 0.55, Math.PI * 0.2],
          0,
          HUMAN_SIEGE_TORPEDO,
          11,
          4.2,
          0.6,
        ),
        makeTurret(
          `${id}_stbd_torp`,
          [-0.155 * size, 0.295 * size],
          [-Math.PI * 0.2, Math.PI * 0.55],
          0,
          HUMAN_SIEGE_TORPEDO,
          11,
          4.2,
          1.2,
        ),
        makeTurret(
          `${id}_port_pd`,
          [-0.36 * size, -0.3 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          HUMAN_FRIGATE_PD,
          7.5,
          3.2,
          0.08,
        ),
        makeTurret(
          `${id}_stbd_pd`,
          [-0.36 * size, 0.3 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          HUMAN_FRIGATE_PD,
          7.5,
          3.2,
          0.16,
        ),
      ]
    : [
        makeTurret(
          `${id}_spinal_lance`,
          [0.12 * size, 0],
          [-Math.PI / 10, Math.PI / 10],
          0,
          ALIEN_FRIGATE_LANCE,
          18,
          5.2,
          0,
          true,
        ),
        makeTurret(
          `${id}_port_torp`,
          [-0.04 * size, -0.32 * size],
          [-Math.PI * 0.55, Math.PI * 0.2],
          0,
          ALIEN_VOID_TORPEDO,
          11,
          4.2,
          0.5,
        ),
        makeTurret(
          `${id}_stbd_torp`,
          [-0.04 * size, 0.32 * size],
          [-Math.PI * 0.2, Math.PI * 0.55],
          0,
          ALIEN_VOID_TORPEDO,
          11,
          4.2,
          1.1,
        ),
        makeTurret(
          `${id}_port_pd`,
          [-0.34 * size, -0.28 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          ALIEN_FRIGATE_PD,
          7.5,
          3.2,
          0.08,
        ),
        makeTurret(
          `${id}_stbd_pd`,
          [-0.34 * size, 0.28 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          ALIEN_FRIGATE_PD,
          7.5,
          3.2,
          0.16,
        ),
      ];

  const ship: ShipState = isHuman
    ? {
        id,
        name: "Human Siege Frigate",
        team,
        groupId: 5,
        hullClass: "missile_frigate",
        hullModel: "frigate",
        pos: [pos[0], pos[1]],
        velocity: [0, 0],
        heading,
        maxSpeed: 128,
        turnRate: 0.85,
        maxLateralG: 240,
        size,
        shieldMax: 2800,
        shieldCurrent: 2800,
        shieldRegen: 85,
        shieldDelayTimer: 0,
        shieldRechargeDelay: 5.0,
        armorMax: 4200,
        armorCurrent: 4200,
        armorRating: 68,
        hullMax: 5800,
        hullCurrent: 5800,
        turrets,
        turretStartIndex: 0,
        turretCount: turrets.length,
        cost: 2400,
        isAlive: true,
      }
    : {
        id,
        name: "Alien Void Destroyer",
        team,
        groupId: 5,
        hullClass: "missile_frigate",
        hullModel: "frigate",
        pos: [pos[0], pos[1]],
        velocity: [0, 0],
        heading,
        maxSpeed: 142,
        turnRate: 0.98,
        maxLateralG: 275,
        size,
        shieldMax: 3400,
        shieldCurrent: 3400,
        shieldRegen: 105,
        shieldDelayTimer: 0,
        shieldRechargeDelay: 4.5,
        armorMax: 3700,
        armorCurrent: 3700,
        armorRating: 64,
        hullMax: 5450,
        hullCurrent: 5450,
        turrets,
        turretStartIndex: 0,
        turretCount: turrets.length,
        cost: 2400,
        isAlive: true,
      };
  initShipDamageModel(ship, 1);
  return ship;
}

export function createCruiser(team: number, pos: Vector2, heading: number, id: string): ShipState {
  const isHuman = team === 0;
  const size = isHuman ? 160 : 152;
  const turrets = isHuman
    ? [
        makeTurret(
          `${id}_fore_rail`,
          [0.22 * size, 0],
          [-Math.PI * 0.65, Math.PI * 0.65],
          0,
          HUMAN_CRUISER_RAIL,
          20,
          6.2,
          0,
        ),
        makeTurret(
          `${id}_mid_rail`,
          [-0.18 * size, 0],
          [-Math.PI * 0.72, Math.PI * 0.72],
          0,
          HUMAN_CRUISER_RAIL,
          20,
          6.2,
          0.35,
        ),
        makeTurret(
          `${id}_port_torp`,
          [0.135 * size, -0.34 * size],
          [-Math.PI * 0.55, Math.PI * 0.2],
          0,
          HUMAN_SIEGE_TORPEDO,
          13,
          4.8,
          0.6,
        ),
        makeTurret(
          `${id}_stbd_torp`,
          [0.135 * size, 0.34 * size],
          [-Math.PI * 0.2, Math.PI * 0.55],
          0,
          HUMAN_SIEGE_TORPEDO,
          13,
          4.8,
          1.2,
        ),
        makeTurret(
          `${id}_port_pd`,
          [-0.34 * size, -0.39 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          HUMAN_CRUISER_PD,
          8.5,
          3.8,
          0.09,
        ),
        makeTurret(
          `${id}_stbd_pd`,
          [-0.34 * size, 0.39 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          HUMAN_CRUISER_PD,
          8.5,
          3.8,
          0.18,
        ),
        makeTurret(
          `${id}_fwd_port_pd`,
          [0.36 * size, -0.32 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 4,
          HUMAN_CRUISER_PD,
          7.5,
          3.4,
          0.04,
        ),
        makeTurret(
          `${id}_fwd_stbd_pd`,
          [0.36 * size, 0.32 * size],
          [-Math.PI, Math.PI],
          Math.PI / 4,
          HUMAN_CRUISER_PD,
          7.5,
          3.4,
          0.13,
        ),
      ]
    : [
        makeTurret(
          `${id}_spinal_lance`,
          [0.12 * size, 0],
          [-Math.PI / 10, Math.PI / 10],
          0,
          ALIEN_CRUISER_LANCE,
          22,
          6.2,
          0,
          true,
        ),
        makeTurret(
          `${id}_port_plasma`,
          [-0.14 * size, -0.395 * size],
          [-Math.PI * 0.85, Math.PI * 0.25],
          -Math.PI / 2,
          ALIEN_CRUISER_PLASMA,
          15,
          5.0,
          0.2,
        ),
        makeTurret(
          `${id}_stbd_plasma`,
          [-0.14 * size, 0.395 * size],
          [-Math.PI * 0.25, Math.PI * 0.85],
          Math.PI / 2,
          ALIEN_CRUISER_PLASMA,
          15,
          5.0,
          0.4,
        ),
        makeTurret(
          `${id}_port_torp`,
          [-0.18 * size, -0.26 * size],
          [-Math.PI * 0.55, Math.PI * 0.2],
          0,
          ALIEN_VOID_TORPEDO,
          12,
          4.6,
          0.5,
        ),
        makeTurret(
          `${id}_stbd_torp`,
          [-0.18 * size, 0.26 * size],
          [-Math.PI * 0.2, Math.PI * 0.55],
          0,
          ALIEN_VOID_TORPEDO,
          12,
          4.6,
          1.1,
        ),
        makeTurret(
          `${id}_port_pd`,
          [-0.36 * size, -0.22 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          ALIEN_CRUISER_PD,
          8.5,
          3.8,
          0.09,
        ),
        makeTurret(
          `${id}_stbd_pd`,
          [-0.36 * size, 0.22 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          ALIEN_CRUISER_PD,
          8.5,
          3.8,
          0.18,
        ),
        makeTurret(
          `${id}_aft_pd`,
          [-0.5 * size, 0],
          [-Math.PI, Math.PI],
          Math.PI,
          ALIEN_CRUISER_PD,
          8.5,
          3.8,
          0.045,
        ),
      ];

  const ship: ShipState = isHuman
    ? {
        id,
        name: "Human Line Cruiser",
        team,
        groupId: 6,
        hullClass: "cruiser",
        hullModel: "cruiser",
        pos: [pos[0], pos[1]],
        velocity: [0, 0],
        heading,
        maxSpeed: 82,
        turnRate: 0.55,
        maxLateralG: 140,
        size,
        shieldMax: 8800,
        shieldCurrent: 8800,
        shieldRegen: 170,
        shieldDelayTimer: 0,
        shieldRechargeDelay: 5.5,
        armorMax: 14500,
        armorCurrent: 14500,
        armorRating: 105,
        hullMax: 18000,
        hullCurrent: 18000,
        turrets,
        turretStartIndex: 0,
        turretCount: turrets.length,
        cost: 6000,
        isAlive: true,
      }
    : {
        id,
        name: "Alien Siege Cruiser",
        team,
        groupId: 6,
        hullClass: "cruiser",
        hullModel: "cruiser",
        pos: [pos[0], pos[1]],
        velocity: [0, 0],
        heading,
        maxSpeed: 90,
        turnRate: 0.62,
        maxLateralG: 160,
        size,
        shieldMax: 12500,
        shieldCurrent: 12500,
        shieldRegen: 210,
        shieldDelayTimer: 0,
        shieldRechargeDelay: 5.0,
        armorMax: 15500,
        armorCurrent: 15500,
        armorRating: 100,
        hullMax: 19500,
        hullCurrent: 19500,
        turrets,
        turretStartIndex: 0,
        turretCount: turrets.length,
        cost: 6000,
        isAlive: true,
      };
  initShipDamageModel(ship, 1);
  return ship;
}

export function createCarrier(team: number, pos: Vector2, heading: number, id: string): ShipState {
  const isHuman = team === 0;
  const size = isHuman ? 210 : 200;
  const turrets = isHuman
    ? [
        makeTurret(
          `${id}_port_bridge_pd`,
          [-0.35 * size, -0.19 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          HUMAN_CRUISER_PD,
          7.5,
          3.4,
          0.04,
        ),
        makeTurret(
          `${id}_stbd_bridge_pd`,
          [-0.35 * size, 0.19 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          HUMAN_CRUISER_PD,
          7.5,
          3.4,
          0.08,
        ),
        makeTurret(
          `${id}_port_sponson_pd`,
          [-0.36 * size, -0.49 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          HUMAN_CRUISER_PD,
          8.5,
          3.8,
          0.12,
        ),
        makeTurret(
          `${id}_stbd_sponson_pd`,
          [-0.36 * size, 0.49 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          HUMAN_CRUISER_PD,
          8.5,
          3.8,
          0.16,
        ),
        makeTurret(
          `${id}_port_mid_pd`,
          [0.04 * size, -0.33 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          HUMAN_CRUISER_PD,
          8.5,
          3.8,
          0.2,
        ),
        makeTurret(
          `${id}_stbd_mid_pd`,
          [0.04 * size, 0.33 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          HUMAN_CRUISER_PD,
          8.5,
          3.8,
          0.24,
        ),
        makeTurret(
          `${id}_port_fwd_pd`,
          [0.28 * size, -0.325 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 4,
          HUMAN_CRUISER_PD,
          8.0,
          3.6,
          0.06,
        ),
        makeTurret(
          `${id}_stbd_fwd_pd`,
          [0.28 * size, 0.325 * size],
          [-Math.PI, Math.PI],
          Math.PI / 4,
          HUMAN_CRUISER_PD,
          8.0,
          3.6,
          0.1,
        ),
      ]
    : [
        makeTurret(
          `${id}_port_aft_pd`,
          [-0.64 * size, -0.24 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          ALIEN_CRUISER_PD,
          8.5,
          3.8,
          0.04,
        ),
        makeTurret(
          `${id}_stbd_aft_pd`,
          [-0.64 * size, 0.24 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          ALIEN_CRUISER_PD,
          8.5,
          3.8,
          0.08,
        ),
        makeTurret(
          `${id}_port_sponson_pd`,
          [-0.31 * size, -0.48 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          ALIEN_CRUISER_PD,
          8.5,
          3.8,
          0.12,
        ),
        makeTurret(
          `${id}_stbd_sponson_pd`,
          [-0.31 * size, 0.48 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          ALIEN_CRUISER_PD,
          8.5,
          3.8,
          0.16,
        ),
        makeTurret(
          `${id}_port_mid_pd`,
          [0.08 * size, -0.26 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          ALIEN_CRUISER_PD,
          8.0,
          3.6,
          0.2,
        ),
        makeTurret(
          `${id}_stbd_mid_pd`,
          [0.08 * size, 0.26 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          ALIEN_CRUISER_PD,
          8.0,
          3.6,
          0.24,
        ),
        makeTurret(
          `${id}_port_fwd_pd`,
          [0.38 * size, -0.24 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 4,
          ALIEN_CRUISER_PD,
          7.5,
          3.4,
          0.06,
        ),
        makeTurret(
          `${id}_stbd_fwd_pd`,
          [0.38 * size, 0.24 * size],
          [-Math.PI, Math.PI],
          Math.PI / 4,
          ALIEN_CRUISER_PD,
          7.5,
          3.4,
          0.1,
        ),
      ];

  const ship: ShipState = isHuman
    ? {
        id,
        name: "Human Fleet Carrier",
        team,
        groupId: 7,
        hullClass: "carrier",
        hullModel: "carrier",
        pos: [pos[0], pos[1]],
        velocity: [0, 0],
        heading,
        maxSpeed: 64,
        turnRate: 0.38,
        maxLateralG: 95,
        size,
        shieldMax: 16000,
        shieldCurrent: 16000,
        shieldRegen: 220,
        shieldDelayTimer: 0,
        shieldRechargeDelay: 5.5,
        armorMax: 24000,
        armorCurrent: 24000,
        armorRating: 100,
        hullMax: 32000,
        hullCurrent: 32000,
        turrets,
        turretStartIndex: 0,
        turretCount: turrets.length,
        cost: 9500,
        isAlive: true,
      }
    : {
        id,
        name: "Alien Fleet Carrier",
        team,
        groupId: 7,
        hullClass: "carrier",
        hullModel: "carrier",
        pos: [pos[0], pos[1]],
        velocity: [0, 0],
        heading,
        maxSpeed: 70,
        turnRate: 0.42,
        maxLateralG: 105,
        size,
        shieldMax: 19000,
        shieldCurrent: 19000,
        shieldRegen: 260,
        shieldDelayTimer: 0,
        shieldRechargeDelay: 5.0,
        armorMax: 22000,
        armorCurrent: 22000,
        armorRating: 95,
        hullMax: 30000,
        hullCurrent: 30000,
        turrets,
        turretStartIndex: 0,
        turretCount: turrets.length,
        cost: 9500,
        isAlive: true,
      };
  initShipDamageModel(ship, 1);
  return ship;
}

export function createTender(team: number, pos: Vector2, heading: number, id: string): ShipState {
  const isHuman = team === 0;
  const size = isHuman ? 128 : 122;
  const turrets = isHuman
    ? [
        makeTurret(
          `${id}_port_aft_pd`,
          [-0.68 * size, -0.26 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          HUMAN_FRIGATE_PD,
          7.0,
          3.0,
          0.05,
        ),
        makeTurret(
          `${id}_stbd_aft_pd`,
          [-0.68 * size, 0.26 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          HUMAN_FRIGATE_PD,
          7.0,
          3.0,
          0.1,
        ),
        makeTurret(
          `${id}_port_fwd_pd`,
          [0.42 * size, -0.28 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 4,
          HUMAN_FRIGATE_PD,
          7.0,
          3.0,
          0.15,
        ),
        makeTurret(
          `${id}_stbd_fwd_pd`,
          [0.42 * size, 0.28 * size],
          [-Math.PI, Math.PI],
          Math.PI / 4,
          HUMAN_FRIGATE_PD,
          7.0,
          3.0,
          0.2,
        ),
      ]
    : [
        makeTurret(
          `${id}_port_aft_pd`,
          [-0.65 * size, -0.2 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 2,
          ALIEN_FRIGATE_PD,
          7.0,
          3.0,
          0.05,
        ),
        makeTurret(
          `${id}_stbd_aft_pd`,
          [-0.65 * size, 0.2 * size],
          [-Math.PI, Math.PI],
          Math.PI / 2,
          ALIEN_FRIGATE_PD,
          7.0,
          3.0,
          0.1,
        ),
        makeTurret(
          `${id}_port_fwd_pd`,
          [0.35 * size, -0.24 * size],
          [-Math.PI, Math.PI],
          -Math.PI / 4,
          ALIEN_FRIGATE_PD,
          7.0,
          3.0,
          0.15,
        ),
        makeTurret(
          `${id}_stbd_fwd_pd`,
          [0.35 * size, 0.24 * size],
          [-Math.PI, Math.PI],
          Math.PI / 4,
          ALIEN_FRIGATE_PD,
          7.0,
          3.0,
          0.2,
        ),
      ];

  const ship: ShipState = isHuman
    ? {
        id,
        name: "Human Shield Tender",
        team,
        groupId: 8,
        hullClass: "tender",
        hullModel: "tender",
        pos: [pos[0], pos[1]],
        velocity: [0, 0],
        heading,
        maxSpeed: 100,
        turnRate: 0.68,
        maxLateralG: 180,
        size,
        shieldMax: 14000,
        shieldCurrent: 14000,
        shieldRegen: 420,
        shieldDelayTimer: 0,
        shieldRechargeDelay: 4.5,
        armorMax: 6500,
        armorCurrent: 6500,
        armorRating: 58,
        hullMax: 8500,
        hullCurrent: 8500,
        turrets,
        turretStartIndex: 0,
        turretCount: turrets.length,
        cost: 4200,
        isAlive: true,
      }
    : {
        id,
        name: "Alien Shield Tender",
        team,
        groupId: 8,
        hullClass: "tender",
        hullModel: "tender",
        pos: [pos[0], pos[1]],
        velocity: [0, 0],
        heading,
        maxSpeed: 110,
        turnRate: 0.75,
        maxLateralG: 200,
        size,
        shieldMax: 16500,
        shieldCurrent: 16500,
        shieldRegen: 480,
        shieldDelayTimer: 0,
        shieldRechargeDelay: 4.0,
        armorMax: 5800,
        armorCurrent: 5800,
        armorRating: 54,
        hullMax: 8000,
        hullCurrent: 8000,
        turrets,
        turretStartIndex: 0,
        turretCount: turrets.length,
        cost: 4200,
        isAlive: true,
      };
  initShipDamageModel(ship, 1);
  return ship;
}
