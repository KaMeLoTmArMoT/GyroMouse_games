import type { HullClass } from "../types/combat";

export interface StandoffSettings {
  radialGain: number;
  deadband: number;
  reverseSpeedRatio: number;
  forwardSpeedRatio: number;
}

export interface RetreatThresholds {
  hullRatio?: number;
  shieldRatio?: number;
}

export interface CapitalFlightDoctrine {
  kind: "capital";
  primaryMount: "spinal" | "missile";
  approach: StandoffSettings;
  standoffThreshold: { distance: number } | { margin: number };
  brawlDistance: number;
  optimalDistanceLimit: number;
  broadside: {
    arcOffset: number;
    bearing: "target" | "fleet";
    continuous: boolean;
    alternateAfterShot: boolean;
  };
  formationWeave: boolean;
  boundaryRetreatDamping: boolean;
  avoidTorpedoes: boolean;
  lateralSpeedRatio: number;
}

export interface SkirmishFlightDoctrine {
  kind: "skirmish";
  primaryMount: "missile";
  approach: StandoffSettings;
  desiredDistance: number;
  lateralSpeedRatio: number;
  breakoffAngle: number;
  breakoffSpeedRatio: number;
  breakoffReload: number;
  reacquireReload: number;
}

export type FlightDoctrine =
  | CapitalFlightDoctrine
  | SkirmishFlightDoctrine
  | { kind: "escort"; retreat: RetreatThresholds }
  | { kind: "support"; desiredDistance: number; retreat: RetreatThresholds }
  | { kind: "recon"; standoffDistance: number; lateralSpeedRatio: number }
  | { kind: "fighter" };

export interface ShipDoctrine {
  flight: FlightDoctrine;
  standoff: string;
  targetPriority: string;
  states: { name: string; trigger?: string }[];
  note?: string;
}

const CAPITAL_APPROACH: StandoffSettings = {
  radialGain: 0.35,
  deadband: 25,
  reverseSpeedRatio: 0.65,
  forwardSpeedRatio: 0.85,
};

const BATTLESHIP_FLIGHT: CapitalFlightDoctrine = {
  kind: "capital",
  primaryMount: "spinal",
  approach: CAPITAL_APPROACH,
  standoffThreshold: { margin: 200 },
  brawlDistance: 800,
  optimalDistanceLimit: 1025,
  broadside: {
    arcOffset: (48 * Math.PI) / 180,
    bearing: "target",
    continuous: false,
    alternateAfterShot: true,
  },
  formationWeave: true,
  boundaryRetreatDamping: false,
  avoidTorpedoes: true,
  lateralSpeedRatio: 0.35,
};

// These describe tactical behavior; reactive maneuvers can interrupt the illustrated flow.
export const SHIP_DOCTRINES: Record<HullClass, ShipDoctrine> = {
  carrier: {
    flight: { ...BATTLESHIP_FLIGHT, standoffThreshold: { distance: 1050 } },
    standoff: "~1025u (optimal stance)",
    targetPriority: "Nearest enemy by default; point defense prioritizes incoming threats",
    states: [{ name: "Capital approach and defensive screen" }],
    note: "Hangar docking and fabrication are not yet simulated.",
  },
  battleship: {
    flight: BATTLESHIP_FLIGHT,
    standoff: "~1025u (optimal stance)",
    targetPriority: "Nearest enemy by default; group orders can change priority",
    states: [
      { name: "Bow Ingress (Spinal Alignment)" },
      {
        name: "Broadside Weave (Laser Engagement)",
        trigger: "Spinal shot fired; within engagement range",
      },
      {
        name: "Evasive Jink (Incoming Torpedo)",
        trigger: "Incoming missile predicted to hit within 1.5s",
      },
    ],
    note: "Missile avoidance can interrupt either approach or broadside; the ship reacquires its bow when the gun is nearly ready.",
  },
  dreadnought: {
    flight: {
      ...BATTLESHIP_FLIGHT,
      standoffThreshold: { distance: 1050 },
      broadside: {
        ...BATTLESHIP_FLIGHT.broadside,
        arcOffset: (90 * Math.PI) / 180,
        bearing: "fleet",
        continuous: true,
      },
    },
    standoff: "~945u (optimal stance)",
    targetPriority: "Nearest enemy by default; group orders can change priority",
    states: [
      { name: "Line Approach (Bow-first)" },
      { name: "Broadside Lock (3-of-4 Heavy Battery Salvo)", trigger: "Distance ≤ 1050u" },
      { name: "Rear Kiting (Aft Battery Active)", trigger: "Target falls within aft battery arc" },
    ],
    note: "Aft fire depends on target bearing; rear kiting is not a separate maneuver state. Missile avoidance can interrupt the approach or broadside.",
  },
  cruiser: {
    flight: {
      kind: "capital",
      primaryMount: "spinal",
      approach: CAPITAL_APPROACH,
      standoffThreshold: { distance: 2100 },
      brawlDistance: 1500,
      optimalDistanceLimit: 2450,
      broadside: {
        arcOffset: (40 * Math.PI) / 180,
        bearing: "target",
        continuous: false,
        alternateAfterShot: false,
      },
      formationWeave: false,
      boundaryRetreatDamping: true,
      avoidTorpedoes: false,
      lateralSpeedRatio: 0.35,
    },
    standoff: "~2450u (optimal stance)",
    targetPriority: "Nearest enemy by default; group orders can change priority",
    states: [
      { name: "Oblique Approach (Bow-first)" },
      { name: "Spinal / Forward Battery Alignment", trigger: "Target in range; weapon ready" },
      { name: "Broadside Weave", trigger: "Primary shot fired; within 2100u" },
    ],
    note: "Aligns bow for direct-fire spinal/forward batteries and holds line-of-battle standoff range.",
  },
  missile_frigate: {
    flight: {
      kind: "skirmish",
      primaryMount: "missile",
      approach: {
        radialGain: 0.7,
        deadband: 0,
        reverseSpeedRatio: 0.5,
        forwardSpeedRatio: 1,
      },
      desiredDistance: 2100,
      lateralSpeedRatio: 0.25,
      breakoffAngle: Math.PI * (110 / 180),
      breakoffSpeedRatio: 0.72,
      breakoffReload: 2.5,
      reacquireReload: 1,
    },
    standoff: "2100u",
    targetPriority: "Nearest enemy by default; group orders can change priority",
    states: [
      { name: "Standoff Approach (2100u)" },
      { name: "Salvo Launch (Fan-out)", trigger: "Target in range and tube arc; weapons ready" },
      { name: "Disengage / Arc Reposition", trigger: "Salvo complete or reload > 2.5s" },
      { name: "Re-arm & Acquire", trigger: "Reload < 1s" },
    ],
  },
  ew_frigate: {
    flight: { kind: "support", desiredDistance: 360, retreat: { hullRatio: 0.35 } },
    standoff: "320–420u rear fleet escort",
    targetPriority: "Incoming missiles and strike craft within flak range",
    states: [
      { name: "EW Escort Orbit (360u Rear Station)" },
      { name: "Active Jamming Aura (600u)", trigger: "Enemy radar, missiles, or strike craft inside 600u" },
      { name: "Defensive Retreat", trigger: "No live allied anchor or hull below 35%" },
    ],
    note: "Projects a non-stacking 600u EW jamming aura that degrades enemy radar (-45%), scrambles missile guidance (-30% turn, no datalink), and disrupts strike craft.",
  },
  tender: {
    flight: { kind: "support", desiredDistance: 425, retreat: { hullRatio: 0.35 } },
    standoff: "350–500u allied support tether",
    targetPriority: "Damaged allied non-tenders and friendly capitals; flak intercepts threats",
    states: [
      { name: "Battleline Advance (425u Rear Station)" },
      { name: "Rescue Pursuit", trigger: "Ally within 800u has depleted shields or heavy fire" },
      { name: "Harmonic Restoration", trigger: "Damaged ally within 500u; capacitor ready" },
      { name: "Defensive Retreat", trigger: "No live allied anchor or hull below 35%" },
    ],
    note: "Advances behind friendly frontliners; rescue pursuit temporarily boosts speed and thruster agility by 35%. Harmonic channels cannot restore tenders.",
  },
  corvette: {
    flight: { kind: "escort", retreat: { shieldRatio: 0.4 } },
    standoff: "550u forward screen; up to 600u from target",
    targetPriority: "Incoming missiles for flak; ships follow group priority",
    states: [
      { name: "Picket Sortie (Screen Vanguard at 550u)" },
      {
        name: "Flak Defense / Autocannon Strafing",
        trigger: "Threat in weapon range or target within 600u",
      },
      {
        name: "Shield Retreat (<40% shields)",
        trigger: "Shields ≤ 40%; return toward escort station",
      },
    ],
    note: "The current loadout uses dual flak turrets; there is no separate autocannon mount. The screen extends again as shields recover.",
  },
  scout: {
    flight: { kind: "recon", standoffDistance: 780, lateralSpeedRatio: 0.25 },
    standoff: "700–850u perimeter flank orbit",
    targetPriority: "Enemy scouts and strike craft; maintains wide sensor standoff",
    states: [
      { name: "Perimeter Flank Orbit (700–850u)" },
      { name: "Scout Dispersion (Spread from Friendly Scouts)" },
      { name: "Light Skirmish (Pulse Laser)", trigger: "Enemy scout or fighter within 360u" },
    ],
  },
  strike_craft: {
    flight: { kind: "fighter" },
    standoff: "520u rally, extended to avoid point defense",
    targetPriority: "Capital ships; nearby enemy fighters can interrupt the run",
    states: [
      { name: "Staggered Echelon Launch" },
      { name: "High-Speed Ingress (Flanking Arc)", trigger: "Wing launch window reached" },
      { name: "Strafe Run (Nose Cannon)", trigger: "Target in range and firing arc; weapon ready" },
      { name: "Breakaway & Egress", trigger: "Shot fired or too close to target" },
      {
        name: "Carrier Recovery (<30% HP)",
        trigger: "Currently: hull < 40% or shields < 10 points",
      },
    ],
    note: "Recovery currently means seeking cover, not docking with a carrier. Egress normally leads to rejoin and another launch; recovery can interrupt the cycle.",
  },
};
