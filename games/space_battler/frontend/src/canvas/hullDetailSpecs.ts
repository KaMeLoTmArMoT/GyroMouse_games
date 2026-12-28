// Data-driven faction and hull detail specifications for procedural ship rendering.

import type { ShipState } from "../types/combat";

type AccentOrColor = string | "accent";

interface SegmentSpec {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx?: number;
  cy?: number;
}

interface StrokeGroupSpec {
  stroke: AccentOrColor;
  lineWidth: number;
  mirror?: boolean;
  segments: readonly SegmentSpec[];
}

interface RectSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  fill?: string;
  stroke?: AccentOrColor;
  lineWidth?: number;
  mirrorY?: boolean;
}

interface CircleSpec {
  x: number;
  y: number;
  r: number;
  fill?: string;
  stroke?: AccentOrColor;
  lineWidth?: number;
  startAngle?: number;
  endAngle?: number;
  mirrorY?: boolean;
}

interface EllipseSpec {
  x: number;
  y: number;
  rx: number;
  ry: number;
  fill?: string;
  stroke?: AccentOrColor;
  lineWidth?: number;
  startAngle?: number;
  endAngle?: number;
  mirrorY?: boolean;
}

interface PolygonSpec {
  points: readonly [number, number][];
  fill?: string;
  stroke?: AccentOrColor;
  lineWidth?: number;
  mirrorY?: boolean;
}

interface HullDetailSpec {
  rects?: readonly RectSpec[];
  strokes?: readonly StrokeGroupSpec[];
  circles?: readonly CircleSpec[];
  ellipses?: readonly EllipseSpec[];
  polygons?: readonly PolygonSpec[];
  custom?: (
    ctx: CanvasRenderingContext2D,
    ship: ShipState,
    accentColor: string,
    staticOnly: boolean,
    drawTerranPlume: (ctx: CanvasRenderingContext2D, ship: ShipState, side: number) => void,
    drawAlienEye: (ctx: CanvasRenderingContext2D, ship: ShipState) => void,
  ) => void;
}

export type DetailHullKey = "battleship" | "cruiser" | "corvette" | "strike_craft";

const TERRAN_BATTLESHIP: HullDetailSpec = {
  rects: [
    { x: 0.04, y: -0.1, w: 1.08, h: 0.2, fill: "#020617", stroke: "accent", lineWidth: 1.2 },
    // Fortress tiers and bridge windows
    { x: -0.7, y: -0.22, w: 0.49, h: 0.44, fill: "#1e293b", stroke: "accent", lineWidth: 1.2 },
    { x: -0.62, y: -0.15, w: 0.3, h: 0.3, fill: "#334155", stroke: "accent", lineWidth: 1.2 },
    ...[-0.09, -0.03, 0.03, 0.09].map(
      (y): RectSpec => ({ x: -0.36, y: y - 0.015, w: 0.025, h: 0.03, fill: "#bae6fd" }),
    ),
    // Accelerator coil tips
    ...[0.15, 0.36, 0.57, 0.78].map(
      (x): RectSpec => ({
        x: x + 0.025,
        y: 0.15 - 0.015,
        w: 0.05,
        h: 0.03,
        fill: "#facc15",
        mirrorY: true,
      }),
    ),
    // Four inset nozzles
    ...[-0.27, -0.09, 0.09, 0.27].flatMap((y): RectSpec[] => [
      { x: -1.16, y: y - 0.065, w: 0.27, h: 0.13, fill: "#164e63", stroke: "accent", lineWidth: 1.2 },
      { x: -1.13, y: y - 0.045, w: 0.15, h: 0.09, fill: "#38bdf8" },
      { x: -1.12, y: y - 0.018, w: 0.09, h: 0.036, fill: "#f0f9ff" },
    ]),
    // Side maneuvering ports
    { x: -0.94, y: 0.45 - 0.025, w: 0.08, h: 0.05, fill: "#bae6fd", mirrorY: true },
  ],
  strokes: [
    {
      stroke: "#38bdf8",
      lineWidth: 2,
      mirror: true,
      segments: [0.15, 0.36, 0.57, 0.78].map((x) => ({ x1: x, y1: 0.1, x2: x + 0.05, y2: 0.17 })),
    },
    {
      stroke: "#38bdf8",
      lineWidth: 1.2,
      mirror: true,
      segments: [
        { x1: -0.57, y1: 0.15, x2: -0.57, y2: 0.27 },
        { x1: -0.57, y1: 0.27, x2: -0.53, y2: 0.29 },
        ...[-0.76, -0.69, -0.62].map((x) => ({ x1: x, y1: 0.32, x2: x + 0.04, y2: 0.42 })),
      ],
    },
  ],
  custom: (ctx, ship, accentColor) => {
    const s = ship.size;
    for (let t = 0; t < ship.turrets.length; t++) {
      const turret = ship.turrets[t];
      if (turret.weapon.weaponType !== "beam_laser") continue;
      const [x, y] = turret.offset;
      const r = (turret.baseRadius ?? 4) * 1.8;
      ctx.fillStyle = "#1e293b";
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const angle = (Math.PI * (i + 0.5)) / 4;
        const px = x + Math.cos(angle) * r;
        const py = y + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      const side = Math.sign(y) || 1;
      ctx.strokeStyle = accentColor;
      ctx.beginPath();
      ctx.moveTo(-s * 0.52, side * s * 0.12);
      ctx.lineTo(-s * 0.38, side * s * 0.22);
      ctx.lineTo(x - r, y);
      ctx.moveTo(x - r, y + side * r * 0.8);
      ctx.lineTo(x, y + side * r * 1.25);
      ctx.lineTo(x + r, y + side * r * 0.8);
      ctx.stroke();
    }
  },
};

const ALIEN_BATTLESHIP: HullDetailSpec = {
  rects: [{ x: 0.08, y: -0.085, w: 1.02, h: 0.17, fill: "#200606" }],
  strokes: [
    {
      stroke: "accent",
      lineWidth: 1,
      mirror: true,
      segments: [
        ...[-0.7, -0.42, -0.14, 0.14, 0.42].map((x) => ({
          x1: x + 0.18,
          y1: 0.12,
          cx: x - 0.1,
          cy: 0.32,
          x2: x,
          y2: 0.56,
        })),
        { x1: -0.12, y1: 0, cx: -0.28, cy: 0.25, x2: -0.65, y2: 0.43 },
        { x1: -0.3, y1: 0.25, cx: 0, cy: 0.42, x2: 0.35, y2: 0.44 },
      ],
    },
    {
      stroke: "#dc2626",
      lineWidth: 2.5,
      segments: [0.25, 0.43, 0.61, 0.79].map((x) => ({
        x1: x,
        y1: -0.1,
        cx: x + 0.1,
        cy: 0,
        x2: x,
        y2: 0.1,
      })),
    },
    {
      stroke: "#fbbf24",
      lineWidth: 0.8,
      segments: [0.25, 0.43, 0.61, 0.79].map((x) => ({
        x1: x,
        y1: -0.1,
        cx: x + 0.1,
        cy: 0,
        x2: x,
        y2: 0.1,
      })),
    },
  ],
  circles: [
    { x: 1.06, y: 0, r: 0.065, fill: "#fb923c" },
    { x: -0.16, y: 0, r: 0.2, fill: "#450a0a" },
    ...[0.15, 0.21].flatMap((r): CircleSpec[] =>
      [0, 1, 2, 3].map((i) => ({
        x: -0.16,
        y: 0,
        r,
        stroke: "#fb923c",
        lineWidth: 1.3,
        startAngle: i * Math.PI * 0.5 + 0.15,
        endAngle: (i + 1) * Math.PI * 0.5 - 0.15,
      })),
    ),
  ],
  ellipses: [-0.42, -0.24, 0.24, 0.42].flatMap((y): EllipseSpec[] => {
    const x = Math.abs(y) > 0.3 ? -0.69 : -0.45;
    return [
      { x, y, rx: 0.1, ry: 0.055, fill: "#991b1b" },
      { x, y, rx: 0.055, ry: 0.025, fill: "#fb923c" },
    ];
  }),
  custom: (ctx, ship, _accentColor, staticOnly, _plume, drawAlienEye) => {
    const s = ship.size;
    for (let t = 0; t < ship.turrets.length; t++) {
      const turret = ship.turrets[t];
      if (turret.weapon.weaponType !== "beam_laser") continue;
      const [x, y] = turret.offset;
      ctx.fillStyle = "#7f1d1d";
      ctx.strokeStyle = "#fb923c";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(x, y, s * 0.19, s * 0.15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = "#ef4444";
      ctx.beginPath();
      ctx.moveTo(-s * 0.12, 0);
      ctx.quadraticCurveTo(x - s * 0.2, y * 0.5, x, y);
      ctx.stroke();
    }
    if (!staticOnly) drawAlienEye(ctx, ship);
  },
};

const TERRAN_CRUISER: HullDetailSpec = {
  rects: [
    { x: 0.43, y: -0.07, w: 0.53, h: 0.14, fill: "#020617", stroke: "accent", lineWidth: 1 },
    { x: -0.48, y: -0.25, w: 0.85, h: 0.5, fill: "#1e293b", stroke: "accent", lineWidth: 1 },
    { x: -0.36, y: -0.18, w: 0.65, h: 0.36, fill: "#334155", stroke: "accent", lineWidth: 1 },
    { x: -0.68, y: -0.16, w: 0.22, h: 0.32, fill: "#0f172a", stroke: "accent", lineWidth: 1 },
    { x: -0.62, y: -0.11, w: 0.12, h: 0.22, fill: "#334155" },
    { x: -0.53, y: -0.08, w: 0.025, h: 0.16, fill: "#bae6fd" },
  ],
  polygons: [
    {
      points: [
        [0.46, 0.1],
        [0.78, 0.1],
        [0.68, 0.23],
        [0.46, 0.25],
      ],
      fill: "#164e63",
      stroke: "accent",
      lineWidth: 1,
      mirrorY: true,
    },
  ],
  strokes: [
    {
      stroke: "#f59e0b",
      lineWidth: 1,
      mirror: true,
      segments: [
        { x1: 0.49, y1: 0.15, x2: 0.54, y2: 0.2 },
        { x1: 0.54, y1: 0.2, x2: 0.59, y2: 0.15 },
      ],
    },
    {
      stroke: "accent",
      lineWidth: 1,
      mirror: true,
      segments: [
        ...[-0.48, -0.22, 0.04, 0.3].map((x) => ({ x1: x, y1: 0.26, x2: x - 0.08, y2: 0.4 })),
        ...[-0.91, -0.82, -0.73].map((x) => ({ x1: x, y1: 0.23, x2: x + 0.06, y2: 0.34 })),
      ],
    },
  ],
  ellipses: [-0.2, 0, 0.2].flatMap((y): EllipseSpec[] => {
    const radius = y === 0 ? 0.09 : 0.055;
    return [
      { x: -0.96, y, rx: 0.1, ry: radius, fill: "#0284c7" },
      { x: -0.98, y, rx: 0.045, ry: radius * 0.5, fill: "#bae6fd" },
    ];
  }),
  custom: (ctx, ship, accentColor) => {
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1;
    for (let t = 0; t < ship.turrets.length; t++) {
      const turret = ship.turrets[t];
      if (turret.weapon.weaponType !== "beam_laser") continue;
      ctx.fillStyle = "#0f172a";
      ctx.beginPath();
      ctx.arc(turret.offset[0], turret.offset[1], (turret.baseRadius ?? 4) * 1.65, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  },
};

const ALIEN_CRUISER: HullDetailSpec = {
  strokes: [
    {
      stroke: "accent",
      lineWidth: 1.2,
      mirror: true,
      segments: [
        { x1: 0.25, y1: 0.11, cx: 0.65, cy: 0.3, x2: 1.08, y2: 0.21 },
        ...[-0.58, -0.3, -0.02, 0.26].map((x) => ({
          x1: x,
          y1: 0.1,
          cx: x - 0.12,
          cy: 0.23,
          x2: x - 0.08,
          y2: 0.39,
        })),
      ],
    },
    {
      stroke: "#fb923c",
      lineWidth: 0.8,
      mirror: true,
      segments: [{ x1: 0.35, y1: 0.08, cx: 0.7, cy: 0.21, x2: 0.99, y2: 0.18 }],
    },
    ...[-0.24, 0, 0.24].flatMap((y): StrokeGroupSpec[] => [
      {
        stroke: "#991b1b",
        lineWidth: 3.5,
        segments: [{ x1: -0.81, y1: y - 0.07, cx: -0.9, cy: y, x2: -0.81, y2: y + 0.07 }],
      },
      {
        stroke: "#fb923c",
        lineWidth: 1.2,
        segments: [{ x1: -0.81, y1: y - 0.07, cx: -0.9, cy: y, x2: -0.81, y2: y + 0.07 }],
      },
    ]),
  ],
  custom: (ctx, ship) => {
    for (let t = 0; t < ship.turrets.length; t++) {
      const turret = ship.turrets[t];
      if (turret.weapon.weaponType !== "beam_laser") continue;
      ctx.fillStyle = "#7f1d1d";
      ctx.strokeStyle = "#fb923c";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(turret.offset[0], turret.offset[1], (turret.baseRadius ?? 4) * 1.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  },
};

const TERRAN_CORVETTE: HullDetailSpec = {
  rects: [{ x: 0.39, y: -0.055, w: 0.22, h: 0.11, fill: "#bae6fd" }],
  strokes: [
    {
      stroke: "accent",
      lineWidth: 0.8,
      mirror: true,
      segments: [
        { x1: 0.95, y1: 0, x2: 0.45, y2: 0.25 },
        { x1: 0.45, y1: 0.25, x2: 0.25, y2: 0.4 },
        { x1: 0.45, y1: 0.25, x2: 0.1, y2: 0.24 },
        { x1: 0.1, y1: 0.24, x2: -0.35, y2: 0.44 },
        { x1: -0.35, y1: 0.44, x2: -0.62, y2: 0.4 },
      ],
    },
    {
      stroke: "#38bdf8",
      lineWidth: 1.2,
      segments: [
        { x1: -0.53, y1: -0.18, x2: -0.53, y2: 0.18 },
        { x1: -0.61, y1: 0, x2: -0.45, y2: 0 },
      ],
    },
  ],
  ellipses: [
    { x: -0.61, y: 0.32, rx: 0.14, ry: 0.09, fill: "#0284c7", mirrorY: true },
    { x: -0.65, y: 0.32, rx: 0.07, ry: 0.04, fill: "#bae6fd", mirrorY: true },
  ],
  custom: (ctx, ship, _accent, staticOnly, drawTerranPlume) => {
    if (!staticOnly) {
      drawTerranPlume(ctx, ship, -1);
      drawTerranPlume(ctx, ship, 1);
    }
  },
};

const ALIEN_CORVETTE: HullDetailSpec = {
  strokes: [
    {
      stroke: "accent",
      lineWidth: 0.8,
      mirror: true,
      segments: [
        { x1: 0.88, y1: 0, cx: 0.35, cy: 0.44, x2: -0.55, y2: 0.42 },
        { x1: 0.55, y1: 0.17, cx: 0.1, cy: 0.3, x2: -0.44, y2: 0.3 },
      ],
    },
    {
      stroke: "#dc2626",
      lineWidth: 2.5,
      mirror: true,
      segments: [{ x1: -0.56, y1: 0.2, cx: -0.39, cy: 0.3, x2: -0.59, y2: 0.4 }],
    },
  ],
  circles: [
    { x: 0.3, y: 0, r: 0.2, stroke: "accent", lineWidth: 0.8 },
    { x: 0.3, y: 0, r: 0.15, stroke: "accent", lineWidth: 0.8 },
    ...[0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].map(
      (angle): CircleSpec => ({
        x: 0.3 + Math.cos(angle) * 0.055,
        y: Math.sin(angle) * 0.055,
        r: 0.065,
        fill: "#ef4444",
      }),
    ),
    { x: -0.51, y: 0.3, r: 0.045, fill: "#fb923c", mirrorY: true },
  ],
  custom: (ctx, ship) => {
    const s = ship.size;
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let t = 0; t < ship.turrets.length; t++) {
      const turret = ship.turrets[t];
      if (turret.weapon.weaponType !== "point_defense") continue;
      ctx.moveTo(s * 0.3, 0);
      ctx.quadraticCurveTo(0, turret.offset[1] * 0.5, turret.offset[0], turret.offset[1]);
    }
    ctx.stroke();
  },
};

const TERRAN_STRIKE: HullDetailSpec = {
  polygons: [
    {
      points: [
        [0.2, 0],
        [-0.08, -0.1],
        [-0.3, 0],
        [-0.08, 0.1],
      ],
      fill: "#0ea5e9",
    },
  ],
  strokes: [
    {
      stroke: "accent",
      lineWidth: 0.7,
      mirror: true,
      segments: [
        { x1: 0.25, y1: 0.1, x2: -0.35, y2: 0.3 },
        { x1: -0.35, y1: 0.3, x2: -0.5, y2: 0.4 },
      ],
    },
    {
      stroke: "#e0f2fe",
      lineWidth: 0.5,
      segments: [
        { x1: -0.24, y1: -0.02, x2: -0.08, y2: -0.06 },
        { x1: -0.08, y1: -0.06, x2: 0.12, y2: 0 },
      ],
    },
  ],
  circles: [
    { x: 0.15, y: 0.18, r: 0.055, fill: "#020617", mirrorY: true },
    { x: 0.17, y: 0.18, r: 0.025, fill: "#38bdf8", mirrorY: true },
    { x: -0.59, y: 0.32, r: 0.055, fill: "#0ea5e9", mirrorY: true },
  ],
  custom: (ctx, ship, _accent, staticOnly, drawTerranPlume) => {
    if (!staticOnly) {
      drawTerranPlume(ctx, ship, -1);
      drawTerranPlume(ctx, ship, 1);
    }
  },
};

const ALIEN_STRIKE: HullDetailSpec = {
  strokes: [
    {
      stroke: "accent",
      lineWidth: 0.7,
      mirror: true,
      segments: [
        { x1: -0.36, y1: 0.23, cx: 0.12, cy: 0.19, x2: 0.61, y2: 0.49 },
        { x1: -0.14, y1: 0.16, cx: 0.15, cy: 0.18, x2: 0.34, y2: 0.3 },
      ],
    },
    {
      stroke: "#ef4444",
      lineWidth: 1.8,
      segments: [{ x1: 0.57, y1: -0.18, cx: 0.63, cy: 0, x2: 0.57, y2: 0.18 }],
    },
    {
      stroke: "#f87171",
      lineWidth: 0.6,
      segments: [{ x1: 0.57, y1: -0.18, cx: 0.63, cy: 0, x2: 0.57, y2: 0.18 }],
    },
  ],
  ellipses: [
    { x: -0.05, y: 0, rx: 0.21, ry: 0.1, fill: "#7f1d1d" },
    {
      x: -0.05,
      y: 0,
      rx: 0.16,
      ry: 0.07,
      stroke: "#fecdd3",
      lineWidth: 0.5,
      startAngle: Math.PI * 1.1,
      endAngle: Math.PI * 1.8,
    },
  ],
  circles: [{ x: -0.43, y: 0.27, r: 0.06, fill: "#f87171", mirrorY: true }],
};

const HULL_DETAIL_SPECS: Record<DetailHullKey, { terran: HullDetailSpec; alien: HullDetailSpec }> = {
  battleship: { terran: TERRAN_BATTLESHIP, alien: ALIEN_BATTLESHIP },
  cruiser: { terran: TERRAN_CRUISER, alien: ALIEN_CRUISER },
  corvette: { terran: TERRAN_CORVETTE, alien: ALIEN_CORVETTE },
  strike_craft: { terran: TERRAN_STRIKE, alien: ALIEN_STRIKE },
};

function resolveColor(color: AccentOrColor, accentColor: string): string {
  return color === "accent" ? accentColor : color;
}

export function drawHullDetailsFromSpec(
  ctx: CanvasRenderingContext2D,
  ship: ShipState,
  hullClass: DetailHullKey,
  accentColor: string,
  staticOnly: boolean,
  drawTerranPlume: (ctx: CanvasRenderingContext2D, ship: ShipState, side: number) => void,
  drawAlienEye: (ctx: CanvasRenderingContext2D, ship: ShipState) => void,
): void {
  const entry = HULL_DETAIL_SPECS[hullClass];
  const spec = ship.team === 0 ? entry.terran : entry.alien;
  const s = ship.size;

  if (spec.rects) {
    for (let i = 0; i < spec.rects.length; i++) {
      const r = spec.rects[i];
      if (r.stroke) {
        ctx.strokeStyle = resolveColor(r.stroke, accentColor);
        ctx.lineWidth = r.lineWidth ?? 1;
      }
      if (r.fill) ctx.fillStyle = r.fill;
      const sides = r.mirrorY ? [-1, 1] : [1];
      for (const side of sides) {
        const y = r.mirrorY ? side * s * r.y - (side < 0 ? s * r.h : 0) : s * r.y;
        const ry = r.mirrorY && r.y > 0 ? side * s * (r.y + r.h * 0.5) - s * r.h * 0.5 : y;
        if (r.fill) ctx.fillRect(s * r.x, ry, s * r.w, s * r.h);
        if (r.stroke) ctx.strokeRect(s * r.x, ry, s * r.w, s * r.h);
      }
    }
  }

  if (spec.polygons) {
    for (let i = 0; i < spec.polygons.length; i++) {
      const p = spec.polygons[i];
      const sides = p.mirrorY ? [-1, 1] : [1];
      for (const side of sides) {
        ctx.beginPath();
        for (let j = 0; j < p.points.length; j++) {
          const [px, py] = p.points[j];
          if (j === 0) ctx.moveTo(s * px, side * s * py);
          else ctx.lineTo(s * px, side * s * py);
        }
        ctx.closePath();
        if (p.fill) {
          ctx.fillStyle = p.fill;
          ctx.fill();
        }
        if (p.stroke) {
          ctx.strokeStyle = resolveColor(p.stroke, accentColor);
          ctx.lineWidth = p.lineWidth ?? 1;
          ctx.stroke();
        }
      }
    }
  }

  if (spec.strokes) {
    for (let i = 0; i < spec.strokes.length; i++) {
      const group = spec.strokes[i];
      ctx.strokeStyle = resolveColor(group.stroke, accentColor);
      ctx.lineWidth = group.lineWidth;
      ctx.beginPath();
      const sides = group.mirror ? [-1, 1] : [1];
      for (const side of sides) {
        for (let j = 0; j < group.segments.length; j++) {
          const seg = group.segments[j];
          ctx.moveTo(s * seg.x1, side * s * seg.y1);
          if (seg.cx !== undefined && seg.cy !== undefined) {
            ctx.quadraticCurveTo(s * seg.cx, side * s * seg.cy, s * seg.x2, side * s * seg.y2);
          } else {
            ctx.lineTo(s * seg.x2, side * s * seg.y2);
          }
        }
      }
      ctx.stroke();
    }
  }

  if (spec.ellipses) {
    for (let i = 0; i < spec.ellipses.length; i++) {
      const e = spec.ellipses[i];
      const sides = e.mirrorY ? [-1, 1] : [1];
      for (const side of sides) {
        ctx.beginPath();
        ctx.ellipse(
          s * e.x,
          side * s * e.y,
          s * e.rx,
          s * e.ry,
          0,
          e.startAngle ?? 0,
          e.endAngle ?? Math.PI * 2,
        );
        if (e.fill) {
          ctx.fillStyle = e.fill;
          ctx.fill();
        }
        if (e.stroke) {
          ctx.strokeStyle = resolveColor(e.stroke, accentColor);
          ctx.lineWidth = e.lineWidth ?? 1;
          ctx.stroke();
        }
      }
    }
  }

  if (spec.circles) {
    for (let i = 0; i < spec.circles.length; i++) {
      const c = spec.circles[i];
      const sides = c.mirrorY ? [-1, 1] : [1];
      for (const side of sides) {
        ctx.beginPath();
        ctx.arc(
          s * c.x,
          side * s * c.y,
          s * c.r,
          c.startAngle ?? 0,
          c.endAngle ?? Math.PI * 2,
        );
        if (c.fill) {
          ctx.fillStyle = c.fill;
          ctx.fill();
        }
        if (c.stroke) {
          ctx.strokeStyle = resolveColor(c.stroke, accentColor);
          ctx.lineWidth = c.lineWidth ?? 1;
          ctx.stroke();
        }
      }
    }
  }

  spec.custom?.(ctx, ship, accentColor, staticOnly, drawTerranPlume, drawAlienEye);
}
