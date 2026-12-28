export type AsteroidVec2 = readonly [number, number];

export interface AsteroidFacet {
  readonly points: readonly AsteroidVec2[];
  /** Lighting delta in [-1, 1]: negative = deep shadow, positive = cool sunlit highlight. */
  readonly shade: number;
}

export interface AsteroidCrack {
  readonly points: readonly AsteroidVec2[];
  /** True for subtle ochre/iron-oxide mineral veins, false for deep dark rock fractures. */
  readonly mineral: boolean;
  /** Stroke thickness multiplier relative to asteroid radius. */
  readonly width: number;
}

export interface AsteroidCrater {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly aspect: number;
  readonly angle: number;
}

export interface AsteroidVariant {
  readonly id: string;
  readonly name: string;
  readonly tier: "small" | "medium" | "large";
  /** Outer hull polygon in normalized local space (all vertices inside radius <= 1.0). */
  readonly hull: readonly AsteroidVec2[];
  /** Internal faceted planes shaded from top-left (-1,-1) key light to bottom-right (+1,+1) shadow. */
  readonly facets: readonly AsteroidFacet[];
  /** Sharp dark fracture seams and ochre/iron-oxide mineral veins. */
  readonly cracks: readonly AsteroidCrack[];
  /** Concave impact craters with top-left shadow rim and bottom-right lit lip. */
  readonly craters: readonly AsteroidCrater[];
  /** Crisp top-left edge bevel highlights along ridge lines. */
  readonly ridges: readonly (readonly AsteroidVec2[])[];
}

// ---------------------------------------------------------------------------
// 9 Concept-Matched Irregular Faceted Asteroid Variants
// Row 1 (0..2): Small   — prism shard, fractured ore rock, tumbling splinter
// Row 2 (3..5): Medium  — cratered potato, crescent hook, split-lobe twin
// Row 3 (6..8): Large   — craggy slab, notched cratered hulk, faceted monolith
// ---------------------------------------------------------------------------

const SMALL_PRISM_SHARD: AsteroidVariant = {
  id: "small_prism_shard",
  name: "Prism Shard",
  tier: "small",
  hull: [
    [-0.24, -0.78],
    [0.34, -0.88],
    [0.58, -0.34],
    [0.84, 0.14],
    [0.24, 0.72],
    [-0.12, 0.9],
    [-0.56, 0.54],
    [-0.86, 0.04],
    [-0.54, -0.44],
  ],
  facets: [
    // Bright flat upper crown
    {
      points: [
        [-0.24, -0.78],
        [0.34, -0.88],
        [0.18, -0.22],
        [-0.4, -0.26],
      ],
      shade: 0.92,
    },
    // Lit upper-left bevel
    {
      points: [
        [-0.24, -0.78],
        [-0.4, -0.26],
        [-0.86, 0.04],
        [-0.54, -0.44],
      ],
      shade: 0.62,
    },
    // Bright inner top-right face
    {
      points: [
        [0.34, -0.88],
        [0.58, -0.34],
        [0.4, -0.02],
        [0.18, -0.22],
      ],
      shade: 0.42,
    },
    // Mid-left sloped shoulder
    {
      points: [
        [-0.86, 0.04],
        [-0.4, -0.26],
        [-0.14, 0.24],
        [-0.56, 0.54],
      ],
      shade: 0.08,
    },
    // Central ridge bright plane
    {
      points: [
        [-0.4, -0.26],
        [0.18, -0.22],
        [-0.14, 0.24],
      ],
      shade: 0.24,
    },
    // Deep shadow right-front cliff
    {
      points: [
        [0.18, -0.22],
        [0.4, -0.02],
        [0.84, 0.14],
        [0.24, 0.72],
        [-0.14, 0.24],
      ],
      shade: -0.68,
    },
    // Deepest bottom-left underhang
    {
      points: [
        [-0.56, 0.54],
        [-0.14, 0.24],
        [0.24, 0.72],
        [-0.12, 0.9],
      ],
      shade: -0.46,
    },
    // Far-right dark facet
    {
      points: [
        [0.4, -0.02],
        [0.58, -0.34],
        [0.84, 0.14],
      ],
      shade: -0.82,
    },
    // Mid-lower shadow step
    {
      points: [
        [0.18, -0.22],
        [0.4, -0.02],
        [0.22, 0.36],
        [-0.14, 0.24],
      ],
      shade: -0.32,
    },
  ],
  cracks: [
    {
      points: [
        [-0.4, -0.26],
        [-0.14, 0.24],
        [-0.12, 0.9],
      ],
      mineral: false,
      width: 0.018,
    },
    {
      points: [
        [0.18, -0.22],
        [0.4, -0.02],
        [0.24, 0.72],
      ],
      mineral: false,
      width: 0.016,
    },
    {
      points: [
        [-0.14, 0.24],
        [0.22, 0.36],
        [0.84, 0.14],
      ],
      mineral: false,
      width: 0.014,
    },
  ],
  craters: [],
  ridges: [
    [
      [-0.54, -0.44],
      [-0.24, -0.78],
      [0.34, -0.88],
    ],
    [
      [-0.4, -0.26],
      [0.18, -0.22],
      [0.4, -0.02],
    ],
  ],
};

const SMALL_ORE_ROCK: AsteroidVariant = {
  id: "small_ore_rock",
  name: "Fractured Ore",
  tier: "small",
  hull: [
    [0.06, -0.78],
    [0.52, -0.9],
    [0.72, -0.4],
    [0.92, -0.02],
    [0.64, 0.56],
    [0.14, 0.74],
    [-0.36, 0.88],
    [-0.78, 0.72],
    [-0.7, 0.24],
    [-0.84, -0.14],
    [-0.44, -0.58],
  ],
  facets: [
    {
      points: [
        [0.06, -0.78],
        [0.52, -0.9],
        [0.44, -0.34],
        [0.0, -0.34],
      ],
      shade: 0.78,
    },
    {
      points: [
        [0.52, -0.9],
        [0.72, -0.4],
        [0.44, -0.34],
      ],
      shade: 0.26,
    },
    {
      points: [
        [-0.44, -0.58],
        [0.06, -0.78],
        [0.0, -0.34],
        [-0.42, -0.18],
      ],
      shade: 0.54,
    },
    {
      points: [
        [-0.84, -0.14],
        [-0.44, -0.58],
        [-0.42, -0.18],
        [-0.56, 0.14],
      ],
      shade: 0.34,
    },
    {
      points: [
        [-0.42, -0.18],
        [0.0, -0.34],
        [0.22, -0.02],
        [-0.2, 0.18],
      ],
      shade: 0.66,
    },
    {
      points: [
        [0.0, -0.34],
        [0.44, -0.34],
        [0.58, 0.04],
        [0.22, -0.02],
      ],
      shade: 0.04,
    },
    {
      points: [
        [0.44, -0.34],
        [0.72, -0.4],
        [0.92, -0.02],
        [0.58, 0.04],
      ],
      shade: -0.52,
    },
    {
      points: [
        [-0.84, -0.14],
        [-0.56, 0.14],
        [-0.7, 0.24],
      ],
      shade: -0.16,
    },
    {
      points: [
        [-0.56, 0.14],
        [-0.2, 0.18],
        [-0.28, 0.56],
        [-0.7, 0.24],
      ],
      shade: 0.12,
    },
    {
      points: [
        [-0.7, 0.24],
        [-0.28, 0.56],
        [-0.36, 0.88],
        [-0.78, 0.72],
      ],
      shade: -0.38,
    },
    {
      points: [
        [-0.2, 0.18],
        [0.22, -0.02],
        [0.26, 0.36],
        [-0.28, 0.56],
      ],
      shade: -0.44,
    },
    {
      points: [
        [0.22, -0.02],
        [0.58, 0.04],
        [0.64, 0.56],
        [0.26, 0.36],
      ],
      shade: -0.78,
    },
    {
      points: [
        [-0.28, 0.56],
        [0.26, 0.36],
        [0.14, 0.74],
        [-0.36, 0.88],
      ],
      shade: -0.62,
    },
    {
      points: [
        [0.26, 0.36],
        [0.64, 0.56],
        [0.14, 0.74],
      ],
      shade: -0.84,
    },
    {
      points: [
        [0.58, 0.04],
        [0.92, -0.02],
        [0.64, 0.56],
      ],
      shade: -0.64,
    },
  ],
  cracks: [
    {
      points: [
        [0.06, -0.78],
        [0.0, -0.34],
        [0.22, -0.02],
        [0.26, 0.36],
        [0.14, 0.74],
      ],
      mineral: false,
      width: 0.02,
    },
    {
      points: [
        [-0.44, -0.58],
        [-0.42, -0.18],
        [-0.2, 0.18],
        [-0.28, 0.56],
        [-0.36, 0.88],
      ],
      mineral: false,
      width: 0.017,
    },
    {
      points: [
        [-0.56, 0.14],
        [-0.2, 0.18],
        [0.22, -0.02],
        [0.58, 0.04],
      ],
      mineral: true,
      width: 0.012,
    },
    {
      points: [
        [0.0, -0.34],
        [0.44, -0.34],
        [0.72, -0.4],
      ],
      mineral: false,
      width: 0.014,
    },
  ],
  craters: [],
  ridges: [
    [
      [-0.44, -0.58],
      [0.06, -0.78],
      [0.52, -0.9],
    ],
    [
      [-0.42, -0.18],
      [0.0, -0.34],
      [0.44, -0.34],
    ],
  ],
};

const SMALL_SPLINTER: AsteroidVariant = {
  id: "small_splinter",
  name: "Tumbling Splinter",
  tier: "small",
  hull: [
    [0.34, -0.66],
    [0.88, -0.9],
    [0.72, -0.46],
    [0.44, -0.06],
    [0.14, 0.38],
    [-0.24, 0.74],
    [-0.86, 0.9],
    [-0.78, 0.44],
    [-0.46, -0.08],
    [-0.06, -0.48],
  ],
  facets: [
    {
      points: [
        [0.34, -0.66],
        [0.88, -0.9],
        [0.52, -0.44],
        [0.16, -0.32],
      ],
      shade: 0.86,
    },
    {
      points: [
        [-0.06, -0.48],
        [0.34, -0.66],
        [0.16, -0.32],
        [-0.26, -0.04],
      ],
      shade: 0.62,
    },
    {
      points: [
        [-0.46, -0.08],
        [-0.06, -0.48],
        [-0.26, -0.04],
        [-0.52, 0.32],
      ],
      shade: 0.38,
    },
    {
      points: [
        [-0.78, 0.44],
        [-0.46, -0.08],
        [-0.52, 0.32],
        [-0.86, 0.9],
      ],
      shade: 0.14,
    },
    {
      points: [
        [0.16, -0.32],
        [0.52, -0.44],
        [0.44, -0.06],
        [0.06, 0.08],
      ],
      shade: -0.22,
    },
    {
      points: [
        [-0.26, -0.04],
        [0.16, -0.32],
        [0.06, 0.08],
        [-0.28, 0.34],
      ],
      shade: 0.48,
    },
    {
      points: [
        [0.06, 0.08],
        [0.44, -0.06],
        [0.14, 0.38],
        [-0.28, 0.34],
      ],
      shade: -0.64,
    },
    {
      points: [
        [-0.52, 0.32],
        [-0.26, -0.04],
        [-0.28, 0.34],
        [-0.44, 0.62],
      ],
      shade: -0.18,
    },
    {
      points: [
        [-0.28, 0.34],
        [0.14, 0.38],
        [-0.24, 0.74],
        [-0.44, 0.62],
      ],
      shade: -0.78,
    },
    {
      points: [
        [-0.86, 0.9],
        [-0.52, 0.32],
        [-0.44, 0.62],
        [-0.24, 0.74],
      ],
      shade: -0.46,
    },
    {
      points: [
        [0.52, -0.44],
        [0.88, -0.9],
        [0.72, -0.46],
      ],
      shade: -0.34,
    },
  ],
  cracks: [
    {
      points: [
        [0.88, -0.9],
        [0.16, -0.32],
        [-0.26, -0.04],
        [-0.52, 0.32],
        [-0.86, 0.9],
      ],
      mineral: false,
      width: 0.018,
    },
    {
      points: [
        [0.16, -0.32],
        [0.06, 0.08],
        [-0.28, 0.34],
        [-0.44, 0.62],
      ],
      mineral: false,
      width: 0.015,
    },
    {
      points: [
        [0.44, -0.06],
        [0.06, 0.08],
      ],
      mineral: true,
      width: 0.011,
    },
  ],
  craters: [],
  ridges: [
    [
      [-0.46, -0.08],
      [-0.06, -0.48],
      [0.34, -0.66],
      [0.88, -0.9],
    ],
    [
      [-0.52, 0.32],
      [-0.26, -0.04],
      [0.16, -0.32],
    ],
  ],
};

const MEDIUM_CRATERED_POTATO: AsteroidVariant = {
  id: "medium_cratered_potato",
  name: "Cratered Potato",
  tier: "medium",
  hull: [
    [-0.14, -0.76],
    [0.36, -0.88],
    [0.74, -0.66],
    [0.92, -0.22],
    [0.84, 0.24],
    [0.52, 0.62],
    [0.06, 0.84],
    [-0.42, 0.88],
    [-0.78, 0.62],
    [-0.9, 0.16],
    [-0.78, -0.32],
    [-0.48, -0.62],
  ],
  facets: [
    // Broad sunlit upper dome
    {
      points: [
        [-0.14, -0.76],
        [0.36, -0.88],
        [0.74, -0.66],
        [0.46, -0.22],
        [-0.12, -0.28],
      ],
      shade: 0.72,
    },
    {
      points: [
        [-0.48, -0.62],
        [-0.14, -0.76],
        [-0.12, -0.28],
        [-0.52, -0.14],
      ],
      shade: 0.56,
    },
    {
      points: [
        [-0.78, -0.32],
        [-0.48, -0.62],
        [-0.52, -0.14],
        [-0.9, 0.16],
      ],
      shade: 0.34,
    },
    // Right mid plateau
    {
      points: [
        [0.74, -0.66],
        [0.92, -0.22],
        [0.56, 0.04],
        [0.46, -0.22],
      ],
      shade: 0.16,
    },
    // Central cratered face
    {
      points: [
        [-0.12, -0.28],
        [0.46, -0.22],
        [0.56, 0.04],
        [0.16, 0.28],
        [-0.3, 0.18],
      ],
      shade: 0.24,
    },
    // Left flank
    {
      points: [
        [-0.9, 0.16],
        [-0.52, -0.14],
        [-0.3, 0.18],
        [-0.52, 0.54],
        [-0.78, 0.62],
      ],
      shade: -0.12,
    },
    // Right shadowed cliff
    {
      points: [
        [0.56, 0.04],
        [0.92, -0.22],
        [0.84, 0.24],
        [0.52, 0.62],
        [0.16, 0.28],
      ],
      shade: -0.64,
    },
    // Lower bevel
    {
      points: [
        [-0.3, 0.18],
        [0.16, 0.28],
        [0.06, 0.84],
        [-0.42, 0.88],
        [-0.52, 0.54],
      ],
      shade: -0.38,
    },
    // Bottom-right underhang
    {
      points: [
        [0.16, 0.28],
        [0.52, 0.62],
        [0.06, 0.84],
      ],
      shade: -0.78,
    },
    // Bottom-left shadow
    {
      points: [
        [-0.78, 0.62],
        [-0.52, 0.54],
        [-0.42, 0.88],
      ],
      shade: -0.58,
    },
  ],
  cracks: [
    {
      points: [
        [-0.12, -0.28],
        [-0.3, 0.18],
        [-0.52, 0.54],
      ],
      mineral: false,
      width: 0.015,
    },
    {
      points: [
        [0.46, -0.22],
        [0.56, 0.04],
        [0.16, 0.28],
        [0.06, 0.84],
      ],
      mineral: false,
      width: 0.016,
    },
    {
      points: [
        [-0.3, 0.18],
        [0.16, 0.28],
      ],
      mineral: true,
      width: 0.009,
    },
  ],
  craters: [
    { cx: -0.18, cy: -0.18, r: 0.21, aspect: 0.88, angle: -0.4 },
    { cx: 0.34, cy: -0.42, r: 0.13, aspect: 0.82, angle: 0.3 },
    { cx: 0.26, cy: 0.16, r: 0.14, aspect: 0.84, angle: -0.2 },
    { cx: -0.44, cy: 0.28, r: 0.09, aspect: 0.9, angle: 0.5 },
    { cx: -0.04, cy: 0.48, r: 0.08, aspect: 0.85, angle: -0.6 },
    { cx: 0.58, cy: -0.06, r: 0.06, aspect: 0.8, angle: 0.2 },
    { cx: 0.08, cy: -0.52, r: 0.055, aspect: 0.9, angle: 0.1 },
  ],
  ridges: [
    [
      [-0.78, -0.32],
      [-0.48, -0.62],
      [-0.14, -0.76],
      [0.36, -0.88],
    ],
    [
      [-0.52, -0.14],
      [-0.12, -0.28],
      [0.46, -0.22],
    ],
  ],
};

const MEDIUM_CRESCENT_HOOK: AsteroidVariant = {
  id: "medium_crescent_hook",
  name: "Crescent Hook",
  tier: "medium",
  hull: [
    [-0.14, -0.82],
    [0.36, -0.86],
    [0.82, -0.68],
    [0.92, -0.38],
    [0.64, -0.16],
    [0.24, -0.22],
    [-0.08, -0.08],
    [-0.22, 0.24],
    [-0.1, 0.56],
    [-0.28, 0.88],
    [-0.64, 0.72],
    [-0.86, 0.22],
    [-0.74, -0.34],
  ],
  facets: [
    // Outer upper arch highlight
    {
      points: [
        [-0.14, -0.82],
        [0.36, -0.86],
        [0.28, -0.48],
        [-0.26, -0.46],
      ],
      shade: 0.84,
    },
    // Far right upper tip
    {
      points: [
        [0.36, -0.86],
        [0.82, -0.68],
        [0.64, -0.44],
        [0.28, -0.48],
      ],
      shade: 0.52,
    },
    // Right hook underside (shadowed lip over bay)
    {
      points: [
        [0.64, -0.44],
        [0.82, -0.68],
        [0.92, -0.38],
        [0.64, -0.16],
        [0.24, -0.22],
      ],
      shade: -0.62,
    },
    // Inner arch transition
    {
      points: [
        [-0.26, -0.46],
        [0.28, -0.48],
        [0.24, -0.22],
        [-0.08, -0.08],
        [-0.46, -0.16],
      ],
      shade: 0.22,
    },
    // Upper-left outer flank
    {
      points: [
        [-0.74, -0.34],
        [-0.14, -0.82],
        [-0.26, -0.46],
        [-0.46, -0.16],
      ],
      shade: 0.64,
    },
    // Left vertical spine highlight
    {
      points: [
        [-0.86, 0.22],
        [-0.74, -0.34],
        [-0.46, -0.16],
        [-0.52, 0.28],
      ],
      shade: 0.34,
    },
    // Inner bay concave wall (deep shadow)
    {
      points: [
        [-0.46, -0.16],
        [-0.08, -0.08],
        [-0.22, 0.24],
        [-0.52, 0.28],
      ],
      shade: -0.48,
    },
    // Lower hook lobe front
    {
      points: [
        [-0.52, 0.28],
        [-0.22, 0.24],
        [-0.1, 0.56],
        [-0.44, 0.58],
      ],
      shade: -0.36,
    },
    // Lower hook outer shadow
    {
      points: [
        [-0.86, 0.22],
        [-0.52, 0.28],
        [-0.44, 0.58],
        [-0.64, 0.72],
      ],
      shade: -0.18,
    },
    // Bottom tip darkest
    {
      points: [
        [-0.64, 0.72],
        [-0.44, 0.58],
        [-0.1, 0.56],
        [-0.28, 0.88],
      ],
      shade: -0.74,
    },
  ],
  cracks: [
    // Prominent iron-oxide mineral veins curving along the arch
    {
      points: [
        [-0.46, -0.16],
        [-0.18, -0.48],
        [0.28, -0.48],
        [0.64, -0.44],
      ],
      mineral: true,
      width: 0.017,
    },
    {
      points: [
        [-0.52, 0.28],
        [-0.34, 0.44],
        [-0.28, 0.88],
      ],
      mineral: true,
      width: 0.014,
    },
    {
      points: [
        [0.28, -0.48],
        [0.24, -0.22],
      ],
      mineral: false,
      width: 0.016,
    },
    {
      points: [
        [-0.46, -0.16],
        [-0.08, -0.08],
      ],
      mineral: false,
      width: 0.015,
    },
    {
      points: [
        [-0.52, 0.28],
        [-0.22, 0.24],
      ],
      mineral: false,
      width: 0.014,
    },
  ],
  craters: [{ cx: 0.14, cy: -0.62, r: 0.075, aspect: 0.72, angle: -0.25 }],
  ridges: [
    [
      [-0.74, -0.34],
      [-0.14, -0.82],
      [0.36, -0.86],
      [0.82, -0.68],
    ],
    [
      [-0.86, 0.22],
      [-0.74, -0.34],
    ],
  ],
};

const MEDIUM_SPLIT_LOBE: AsteroidVariant = {
  id: "medium_split_lobe",
  name: "Split-Lobe Twin",
  tier: "medium",
  hull: [
    [-0.22, -0.86],
    [0.14, -0.68],
    [0.08, -0.36],
    [0.34, -0.52],
    [0.8, -0.32],
    [0.92, 0.08],
    [0.64, 0.56],
    [0.16, 0.82],
    [-0.24, 0.9],
    [-0.42, 0.58],
    [-0.68, 0.54],
    [-0.9, 0.14],
    [-0.84, -0.36],
    [-0.52, -0.7],
  ],
  facets: [
    // Left lobe bright crown
    {
      points: [
        [-0.52, -0.7],
        [-0.22, -0.86],
        [-0.12, -0.44],
        [-0.52, -0.34],
      ],
      shade: 0.78,
    },
    // Left lobe outer upper
    {
      points: [
        [-0.84, -0.36],
        [-0.52, -0.7],
        [-0.52, -0.34],
        [-0.66, 0.02],
      ],
      shade: 0.54,
    },
    // Left lobe right crest
    {
      points: [
        [-0.22, -0.86],
        [0.14, -0.68],
        [0.08, -0.36],
        [-0.12, -0.44],
      ],
      shade: 0.32,
    },
    // Left lobe mid plate
    {
      points: [
        [-0.52, -0.34],
        [-0.12, -0.44],
        [-0.1, -0.02],
        [-0.46, 0.12],
      ],
      shade: 0.42,
    },
    // Left lobe outer shadow
    {
      points: [
        [-0.9, 0.14],
        [-0.84, -0.36],
        [-0.66, 0.02],
        [-0.68, 0.54],
      ],
      shade: -0.18,
    },
    // Left lobe inner wall plunging into cleft
    {
      points: [
        [-0.12, -0.44],
        [0.08, -0.36],
        [-0.1, -0.02],
      ],
      shade: -0.68,
    },
    {
      points: [
        [-0.46, 0.12],
        [-0.1, -0.02],
        [-0.42, 0.58],
        [-0.68, 0.54],
      ],
      shade: -0.42,
    },
    // Deep cleft floor / gorge shadow
    {
      points: [
        [-0.1, -0.02],
        [0.08, -0.36],
        [0.34, -0.52],
        [0.16, 0.02],
        [-0.2, 0.46],
        [-0.42, 0.58],
      ],
      shade: -0.88,
    },
    // Right lobe top crest
    {
      points: [
        [0.34, -0.52],
        [0.8, -0.32],
        [0.56, 0.02],
        [0.16, 0.02],
      ],
      shade: 0.58,
    },
    // Right lobe far right cliff
    {
      points: [
        [0.8, -0.32],
        [0.92, 0.08],
        [0.64, 0.56],
        [0.56, 0.02],
      ],
      shade: -0.48,
    },
    // Right lobe front plate
    {
      points: [
        [0.16, 0.02],
        [0.56, 0.02],
        [0.34, 0.44],
        [-0.08, 0.36],
      ],
      shade: 0.12,
    },
    // Right lobe bottom shadow
    {
      points: [
        [0.34, 0.44],
        [0.64, 0.56],
        [0.16, 0.82],
        [-0.24, 0.9],
        [-0.08, 0.36],
      ],
      shade: -0.68,
    },
    {
      points: [
        [-0.2, 0.46],
        [-0.08, 0.36],
        [-0.24, 0.9],
        [-0.42, 0.58],
      ],
      shade: -0.78,
    },
  ],
  cracks: [
    // Deep central canyon line
    {
      points: [
        [0.14, -0.68],
        [0.08, -0.36],
        [-0.1, -0.02],
        [-0.2, 0.46],
        [-0.42, 0.58],
      ],
      mineral: false,
      width: 0.026,
    },
    {
      points: [
        [-0.52, -0.34],
        [-0.12, -0.44],
        [0.08, -0.36],
      ],
      mineral: false,
      width: 0.015,
    },
    {
      points: [
        [0.16, 0.02],
        [0.56, 0.02],
        [0.92, 0.08],
      ],
      mineral: false,
      width: 0.015,
    },
    {
      points: [
        [0.16, 0.02],
        [0.34, 0.44],
        [0.16, 0.82],
      ],
      mineral: true,
      width: 0.011,
    },
    {
      points: [
        [-0.66, 0.02],
        [-0.46, 0.12],
        [-0.1, -0.02],
      ],
      mineral: false,
      width: 0.014,
    },
  ],
  craters: [{ cx: -0.34, cy: -0.22, r: 0.08, aspect: 0.85, angle: 0.2 }],
  ridges: [
    [
      [-0.84, -0.36],
      [-0.52, -0.7],
      [-0.22, -0.86],
    ],
    [
      [0.34, -0.52],
      [0.8, -0.32],
    ],
  ],
};

const LARGE_CRAGGY_SLAB: AsteroidVariant = {
  id: "large_craggy_slab",
  name: "Craggy Slab",
  tier: "large",
  hull: [
    [0.24, -0.68],
    [0.78, -0.86],
    [0.9, -0.46],
    [0.76, 0.04],
    [0.44, 0.48],
    [-0.12, 0.82],
    [-0.66, 0.92],
    [-0.9, 0.64],
    [-0.8, 0.22],
    [-0.5, -0.22],
    [-0.18, -0.52],
  ],
  facets: [
    // Layered diagonal rock strata stepping top-right to bottom-left
    {
      points: [
        [0.24, -0.68],
        [0.78, -0.86],
        [0.58, -0.46],
        [0.06, -0.34],
      ],
      shade: 0.86,
    },
    {
      points: [
        [-0.18, -0.52],
        [0.24, -0.68],
        [0.06, -0.34],
        [-0.34, -0.14],
      ],
      shade: 0.52,
    },
    {
      points: [
        [0.58, -0.46],
        [0.78, -0.86],
        [0.9, -0.46],
        [0.68, -0.12],
      ],
      shade: -0.28,
    },
    // Upper mid terrace
    {
      points: [
        [-0.34, -0.14],
        [0.06, -0.34],
        [0.58, -0.46],
        [0.38, -0.06],
        [-0.14, 0.14],
      ],
      shade: 0.64,
    },
    {
      points: [
        [0.38, -0.06],
        [0.58, -0.46],
        [0.68, -0.12],
        [0.76, 0.04],
        [0.44, 0.18],
      ],
      shade: -0.54,
    },
    // Center stepped ledge
    {
      points: [
        [-0.5, -0.22],
        [-0.18, -0.52],
        [-0.34, -0.14],
        [-0.54, 0.18],
        [-0.8, 0.22],
      ],
      shade: 0.22,
    },
    {
      points: [
        [-0.54, 0.18],
        [-0.34, -0.14],
        [-0.14, 0.14],
        [-0.28, 0.42],
        [-0.72, 0.48],
      ],
      shade: 0.36,
    },
    {
      points: [
        [-0.14, 0.14],
        [0.38, -0.06],
        [0.44, 0.18],
        [0.16, 0.46],
        [-0.28, 0.42],
      ],
      shade: -0.22,
    },
    // Lower shadowed cliff plates
    {
      points: [
        [0.44, 0.18],
        [0.76, 0.04],
        [0.44, 0.48],
        [0.16, 0.46],
      ],
      shade: -0.78,
    },
    {
      points: [
        [-0.8, 0.22],
        [-0.54, 0.18],
        [-0.72, 0.48],
        [-0.9, 0.64],
      ],
      shade: -0.38,
    },
    {
      points: [
        [-0.72, 0.48],
        [-0.28, 0.42],
        [-0.12, 0.82],
        [-0.66, 0.92],
        [-0.9, 0.64],
      ],
      shade: -0.58,
    },
    {
      points: [
        [-0.28, 0.42],
        [0.16, 0.46],
        [0.44, 0.48],
        [-0.12, 0.82],
      ],
      shade: -0.82,
    },
  ],
  cracks: [
    // Deep diagonal strata seams
    {
      points: [
        [-0.72, 0.48],
        [-0.28, 0.42],
        [0.16, 0.46],
        [0.44, 0.18],
        [0.76, 0.04],
      ],
      mineral: false,
      width: 0.018,
    },
    {
      points: [
        [-0.54, 0.18],
        [-0.14, 0.14],
        [0.38, -0.06],
        [0.68, -0.12],
      ],
      mineral: false,
      width: 0.018,
    },
    {
      points: [
        [-0.34, -0.14],
        [0.06, -0.34],
        [0.58, -0.46],
      ],
      mineral: false,
      width: 0.015,
    },
    {
      points: [
        [-0.28, 0.42],
        [-0.14, 0.14],
        [-0.34, -0.14],
      ],
      mineral: true,
      width: 0.01,
    },
    {
      points: [
        [0.16, 0.46],
        [0.38, -0.06],
      ],
      mineral: false,
      width: 0.014,
    },
  ],
  craters: [],
  ridges: [
    [
      [-0.5, -0.22],
      [-0.18, -0.52],
      [0.24, -0.68],
      [0.78, -0.86],
    ],
    [
      [-0.54, 0.18],
      [-0.14, 0.14],
      [0.38, -0.06],
    ],
  ],
};

const LARGE_NOTCHED_HULK: AsteroidVariant = {
  id: "large_notched_hulk",
  name: "Notched Cratered Hulk",
  tier: "large",
  hull: [
    [-0.46, -0.74],
    [-0.18, -0.7],
    // Deep concave U-shaped bite carved out of upper-middle edge
    [-0.08, -0.38],
    [0.08, -0.32],
    [0.24, -0.44],
    [0.34, -0.74],
    [0.64, -0.8],
    [0.88, -0.44],
    [0.92, 0.08],
    [0.68, 0.56],
    [0.22, 0.86],
    [-0.26, 0.9],
    [-0.68, 0.66],
    [-0.9, 0.24],
    [-0.84, -0.3],
  ],
  facets: [
    // Left sunlit crown next to notch
    {
      points: [
        [-0.84, -0.3],
        [-0.46, -0.74],
        [-0.18, -0.7],
        [-0.34, -0.18],
      ],
      shade: 0.68,
    },
    // Shadowed inner left wall of the notch
    {
      points: [
        [-0.18, -0.7],
        [-0.08, -0.38],
        [0.08, -0.32],
        [-0.08, 0.02],
        [-0.34, -0.18],
      ],
      shade: -0.54,
    },
    // Bright upper-right shoulder rim of the notch
    {
      points: [
        [0.34, -0.74],
        [0.64, -0.8],
        [0.88, -0.44],
        [0.56, -0.22],
        [0.24, -0.44],
      ],
      shade: 0.78,
    },
    // Deep floor of the notch bite
    {
      points: [
        [0.08, -0.32],
        [0.24, -0.44],
        [0.56, -0.22],
        [0.24, 0.08],
        [-0.08, 0.02],
      ],
      shade: -0.28,
    },
    // Left mid cratered plain
    {
      points: [
        [-0.9, 0.24],
        [-0.84, -0.3],
        [-0.34, -0.18],
        [-0.44, 0.34],
      ],
      shade: 0.36,
    },
    // Central diagonal seam plane
    {
      points: [
        [-0.34, -0.18],
        [-0.08, 0.02],
        [-0.12, 0.46],
        [-0.44, 0.34],
      ],
      shade: 0.14,
    },
    // Right mid plateau
    {
      points: [
        [0.24, 0.08],
        [0.56, -0.22],
        [0.88, -0.44],
        [0.92, 0.08],
        [0.52, 0.36],
      ],
      shade: -0.18,
    },
    // Right shadowed underhang
    {
      points: [
        [0.24, 0.08],
        [0.52, 0.36],
        [0.68, 0.56],
        [0.22, 0.86],
        [-0.12, 0.46],
      ],
      shade: -0.68,
    },
    // Bottom-left shadow cliff
    {
      points: [
        [-0.9, 0.24],
        [-0.44, 0.34],
        [-0.26, 0.9],
        [-0.68, 0.66],
      ],
      shade: -0.46,
    },
    // Bottom center base
    {
      points: [
        [-0.44, 0.34],
        [-0.12, 0.46],
        [0.22, 0.86],
        [-0.26, 0.9],
      ],
      shade: -0.78,
    },
    // Far bottom-right dark slice
    {
      points: [
        [0.52, 0.36],
        [0.92, 0.08],
        [0.68, 0.56],
      ],
      shade: -0.84,
    },
  ],
  cracks: [
    // Deep diagonal fissure descending from the U-notch
    {
      points: [
        [0.08, -0.32],
        [-0.08, 0.02],
        [-0.12, 0.46],
        [0.22, 0.86],
      ],
      mineral: false,
      width: 0.022,
    },
    {
      points: [
        [-0.44, 0.34],
        [-0.12, 0.46],
        [0.52, 0.36],
      ],
      mineral: false,
      width: 0.014,
    },
    {
      points: [
        [0.24, 0.08],
        [0.56, -0.22],
        [0.88, -0.44],
      ],
      mineral: false,
      width: 0.014,
    },
    {
      points: [
        [-0.08, 0.02],
        [0.24, 0.08],
      ],
      mineral: true,
      width: 0.011,
    },
  ],
  craters: [
    { cx: -0.52, cy: 0.04, r: 0.17, aspect: 0.88, angle: -0.35 },
    { cx: 0.48, cy: -0.32, r: 0.13, aspect: 0.82, angle: 0.25 },
    { cx: 0.18, cy: 0.24, r: 0.11, aspect: 0.85, angle: -0.2 },
    { cx: -0.24, cy: 0.56, r: 0.09, aspect: 0.86, angle: 0.4 },
    { cx: 0.62, cy: 0.06, r: 0.07, aspect: 0.8, angle: -0.5 },
    { cx: -0.56, cy: -0.42, r: 0.06, aspect: 0.9, angle: 0.15 },
    { cx: 0.36, cy: -0.02, r: 0.045, aspect: 0.9, angle: 0.1 },
  ],
  ridges: [
    [
      [-0.84, -0.3],
      [-0.46, -0.74],
      [-0.18, -0.7],
    ],
    [
      [0.34, -0.74],
      [0.64, -0.8],
      [0.88, -0.44],
    ],
  ],
};

const LARGE_FACETED_MONOLITH: AsteroidVariant = {
  id: "large_faceted_monolith",
  name: "Faceted Monolith",
  tier: "large",
  hull: [
    [-0.22, -0.8],
    [0.24, -0.9],
    [0.64, -0.62],
    [0.86, -0.14],
    [0.92, 0.28],
    [0.54, 0.72],
    [0.06, 0.92],
    [-0.44, 0.78],
    [-0.78, 0.44],
    [-0.9, -0.06],
    [-0.72, -0.48],
  ],
  facets: [
    // Bold broad octahedral crown
    {
      points: [
        [-0.22, -0.8],
        [0.24, -0.9],
        [0.64, -0.62],
        [0.22, -0.26],
        [-0.3, -0.3],
      ],
      shade: 0.84,
    },
    // Upper-left crisp chamfer
    {
      points: [
        [-0.72, -0.48],
        [-0.22, -0.8],
        [-0.3, -0.3],
        [-0.66, -0.02],
      ],
      shade: 0.62,
    },
    // Far left mid slab
    {
      points: [
        [-0.9, -0.06],
        [-0.72, -0.48],
        [-0.66, -0.02],
        [-0.78, 0.44],
      ],
      shade: 0.18,
    },
    // Central bright planar shield face
    {
      points: [
        [-0.3, -0.3],
        [0.22, -0.26],
        [0.06, 0.28],
        [-0.46, 0.26],
      ],
      shade: 0.46,
    },
    // Upper-right angled facet
    {
      points: [
        [0.22, -0.26],
        [0.64, -0.62],
        [0.86, -0.14],
        [0.46, 0.12],
      ],
      shade: -0.24,
    },
    // Mid-right shadowed flank
    {
      points: [
        [0.46, 0.12],
        [0.86, -0.14],
        [0.92, 0.28],
        [0.54, 0.72],
        [0.22, 0.36],
      ],
      shade: -0.72,
    },
    // Center-right angled bevel
    {
      points: [
        [0.22, -0.26],
        [0.46, 0.12],
        [0.22, 0.36],
        [0.06, 0.28],
      ],
      shade: -0.38,
    },
    // Lower-left beveled plane
    {
      points: [
        [-0.78, 0.44],
        [-0.66, -0.02],
        [-0.46, 0.26],
        [-0.44, 0.78],
      ],
      shade: -0.14,
    },
    // Broad shadowed base face
    {
      points: [
        [-0.46, 0.26],
        [0.06, 0.28],
        [0.22, 0.36],
        [0.06, 0.92],
        [-0.44, 0.78],
      ],
      shade: -0.64,
    },
    // Bottom-right darkest anchor
    {
      points: [
        [0.22, 0.36],
        [0.54, 0.72],
        [0.06, 0.92],
      ],
      shade: -0.86,
    },
  ],
  cracks: [
    // Prominent ochre/iron-oxide mineral veins running across the monolith
    {
      points: [
        [-0.66, -0.02],
        [-0.3, -0.3],
        [0.22, -0.26],
        [0.64, -0.62],
      ],
      mineral: true,
      width: 0.017,
    },
    {
      points: [
        [-0.46, 0.26],
        [0.06, 0.28],
        [0.22, 0.36],
        [0.54, 0.72],
      ],
      mineral: true,
      width: 0.015,
    },
    {
      points: [
        [0.22, -0.26],
        [0.46, 0.12],
        [0.22, 0.36],
        [0.06, 0.92],
      ],
      mineral: false,
      width: 0.018,
    },
    {
      points: [
        [-0.3, -0.3],
        [-0.46, 0.26],
        [-0.44, 0.78],
      ],
      mineral: false,
      width: 0.016,
    },
    {
      points: [
        [0.46, 0.12],
        [0.92, 0.28],
      ],
      mineral: false,
      width: 0.013,
    },
  ],
  craters: [],
  ridges: [
    [
      [-0.72, -0.48],
      [-0.22, -0.8],
      [0.24, -0.9],
      [0.64, -0.62],
    ],
    [
      [-0.3, -0.3],
      [0.22, -0.26],
      [0.46, 0.12],
    ],
  ],
};

/** Ensures every vertex of a variant stays strictly inside `maxRadius` (scales hull + details uniformly). */
function normalizeVariant(variant: AsteroidVariant, maxRadius = 0.95): AsteroidVariant {
  let currentMax = 0;
  for (const [x, y] of variant.hull) {
    const r = Math.hypot(x, y);
    if (r > currentMax) currentMax = r;
  }
  if (currentMax <= maxRadius) return variant;
  const s = maxRadius / currentMax;
  const scalePts = (pts: readonly AsteroidVec2[]): readonly AsteroidVec2[] =>
    pts.map(([x, y]) => [Number((x * s).toFixed(4)), Number((y * s).toFixed(4))] as const);
  return {
    ...variant,
    hull: scalePts(variant.hull),
    facets: variant.facets.map((f) => ({ ...f, points: scalePts(f.points) })),
    cracks: variant.cracks.map((c) => ({ ...c, points: scalePts(c.points) })),
    craters: variant.craters.map((c) => ({
      ...c,
      cx: Number((c.cx * s).toFixed(4)),
      cy: Number((c.cy * s).toFixed(4)),
      r: Number((c.r * s).toFixed(4)),
    })),
    ridges: variant.ridges.map(scalePts),
  };
}

export const ASTEROID_VARIANTS: readonly AsteroidVariant[] = [
  SMALL_PRISM_SHARD,
  SMALL_ORE_ROCK,
  SMALL_SPLINTER,
  MEDIUM_CRATERED_POTATO,
  MEDIUM_CRESCENT_HOOK,
  MEDIUM_SPLIT_LOBE,
  LARGE_CRAGGY_SLAB,
  LARGE_NOTCHED_HULK,
  LARGE_FACETED_MONOLITH,
].map((v) => normalizeVariant(v));

/** Deterministic FNV-1a 32-bit string hash. */
function fnv1aHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Selects a size-appropriate asteroid variant (0..2 small, 3..5 medium, 6..8 large)
 * using a deterministic FNV-1a hash of the obstacle id.
 */
export function selectAsteroidVariantIndex(id: string, radius: number): number {
  const base = radius < 100 ? 0 : radius <= 160 ? 3 : 6;
  return base + (fnv1aHash(id) % 3);
}

/** Resolves an asteroid variant from an explicit index or deterministic fallback. */
export function getAsteroidVariant(
  variantIndex: number | undefined,
  id: string,
  radius: number,
): AsteroidVariant {
  if (
    variantIndex !== undefined &&
    Number.isInteger(variantIndex) &&
    variantIndex >= 0 &&
    variantIndex < ASTEROID_VARIANTS.length
  ) {
    return ASTEROID_VARIANTS[variantIndex];
  }
  return ASTEROID_VARIANTS[selectAsteroidVariantIndex(id, radius)];
}

/**
 * Returns the maximum normalized local radius along `localAngle` where a ray from
 * the origin intersects the variant hull polygon (clamped to <= 1.0). Zero allocations.
 */
export function asteroidVariantRadiusScale(variant: AsteroidVariant, localAngle: number): number {
  const dx = Math.cos(localAngle);
  const dy = Math.sin(localAngle);
  const hull = variant.hull;
  let best = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const denom = dx * ey - dy * ex;
    if (Math.abs(denom) < 1e-9) continue;
    const t = (a[0] * ey - a[1] * ex) / denom;
    const u = (a[0] * dy - a[1] * dx) / denom;
    if (t >= 0 && u >= -1e-6 && u <= 1 + 1e-6 && t > best) {
      best = t;
    }
  }
  return Math.min(best, 1);
}

/** Writes the world-space rotated & scaled hull vertex into `out` (zero allocations). */
export function writeAsteroidHullVertex(
  variant: AsteroidVariant,
  index: number,
  radius: number,
  cos: number,
  sin: number,
  out: [number, number],
): void {
  const p = variant.hull[index];
  const sx = p[0] * radius;
  const sy = p[1] * radius;
  out[0] = sx * cos - sy * sin;
  out[1] = sx * sin + sy * cos;
}

/** Even-odd point-in-polygon test in normalized local asteroid space (supports concave hulls). */
export function pointInAsteroidLocal(hull: readonly AsteroidVec2[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = hull.length - 1; i < hull.length; j = i++) {
    const xi = hull[i][0];
    const yi = hull[i][1];
    const xj = hull[j][0];
    const yj = hull[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Exact earliest intersection fraction t in [0, 1] of segment (x1,y1)->(x2,y2)
 * against a (possibly concave) hull polygon in normalized local space.
 * Returns 0 if start is inside, Infinity on miss. Zero allocations.
 */
export function segmentAsteroidHitFractionLocal(
  hull: readonly AsteroidVec2[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  if (pointInAsteroidLocal(hull, x1, y1)) return 0;
  const dx = x2 - x1;
  const dy = y2 - y1;
  let first = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const denom = dx * ey - dy * ex;
    if (Math.abs(denom) < 1e-10) continue;
    const ox = a[0] - x1;
    const oy = a[1] - y1;
    const t = (ox * ey - oy * ex) / denom;
    if (t < 0 || t > 1 || t >= first) continue;
    const u = (ox * dy - oy * dx) / denom;
    if (u >= 0 && u <= 1) {
      first = t;
    }
  }
  return first;
}

/**
 * Tests whether a circle of normalized radius `pad` at local `(px, py)` intersects
 * the (possibly concave) asteroid hull. If intersecting, writes the unit outward normal
 * into `outNormal` (index 0, 1) and returns the penetration depth in normalized units;
 * otherwise returns -1. Zero allocations.
 */
export function circleAsteroidPenetrationLocal(
  hull: readonly AsteroidVec2[],
  px: number,
  py: number,
  pad: number,
  outNormal: [number, number],
): number {
  let bestDistSq = Infinity;
  let closestX = 0;
  let closestY = 0;

  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const lenSq = ex * ex + ey * ey;
    let u = lenSq > 1e-12 ? ((px - a[0]) * ex + (py - a[1]) * ey) / lenSq : 0;
    if (u < 0) u = 0;
    else if (u > 1) u = 1;
    const cx = a[0] + ex * u;
    const cy = a[1] + ey * u;
    const ddx = px - cx;
    const ddy = py - cy;
    const dSq = ddx * ddx + ddy * ddy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      closestX = cx;
      closestY = cy;
    }
  }

  const dist = Math.sqrt(bestDistSq);
  const inside = pointInAsteroidLocal(hull, px, py);
  if (!inside && dist > pad) return -1;

  if (inside) {
    // Point is inside rock: push out toward nearest boundary edge.
    if (dist > 1e-6) {
      outNormal[0] = (closestX - px) / dist;
      outNormal[1] = (closestY - py) / dist;
    } else {
      const len = Math.hypot(px, py);
      outNormal[0] = len > 1e-6 ? px / len : 1;
      outNormal[1] = len > 1e-6 ? py / len : 0;
    }
    return dist + pad;
  }

  // Point is outside rock but within circle padding radius.
  if (dist > 1e-6) {
    outNormal[0] = (px - closestX) / dist;
    outNormal[1] = (py - closestY) / dist;
  } else {
    const len = Math.hypot(px, py);
    outNormal[0] = len > 1e-6 ? px / len : 1;
    outNormal[1] = len > 1e-6 ? py / len : 0;
  }
  return pad - dist;
}
