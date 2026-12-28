import type { ProjectileState, WeaponDefinition } from "../src/types/combat";

const PROJECTILE_COUNT = 3000;
const WARMUP_FRAMES = 20;
const MEASURE_FRAMES = 200;
const BASE_TRANSFORM = { a: 0.5, b: 0, c: 0, d: 0.5, e: 960, f: 540 } as DOMMatrix;

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface CallCounts {
  save: number;
  restore: number;
  translate: number;
  rotate: number;
  scale: number;
  setTransform: number;
  getTransform: number;
  drawImage: number;
  fill: number;
  stroke: number;
}

function createMockContext(counts: CallCounts, track: boolean): CanvasRenderingContext2D {
  const grad = { addColorStop() {} };
  const noop = () => {};
  return {
    globalAlpha: 1,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    save: () => { if (track) counts.save++; },
    restore: () => { if (track) counts.restore++; },
    translate: () => { if (track) counts.translate++; },
    rotate: () => { if (track) counts.rotate++; },
    scale: () => { if (track) counts.scale++; },
    setTransform: () => { if (track) counts.setTransform++; },
    getTransform: () => { if (track) counts.getTransform++; return BASE_TRANSFORM; },
    drawImage: () => { if (track) counts.drawImage++; },
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    closePath: noop,
    clip: noop,
    fillRect: noop,
    clearRect: noop,
    fill: () => { if (track) counts.fill++; },
    stroke: () => { if (track) counts.stroke++; },
    createRadialGradient: () => grad,
    createLinearGradient: () => grad,
  } as unknown as CanvasRenderingContext2D;
}

function installMockDocument(): void {
  const spriteCounts: CallCounts = {
    save: 0, restore: 0, translate: 0, rotate: 0, scale: 0,
    setTransform: 0, getTransform: 0, drawImage: 0, fill: 0, stroke: 0,
  };
  (globalThis as unknown as { document: unknown }).document = {
    createElement: (tag: string) => {
      if (tag !== "canvas") return null;
      return {
        width: 0,
        height: 0,
        getContext: () => createMockContext(spriteCounts, false),
      };
    },
  };
}

function buildProjectiles(count: number): ProjectileState[] {
  const rng = createRng(42);
  const stubWeapon = (type: ProjectileState["weaponType"], flak = false): WeaponDefinition =>
    ({ type, flak } as unknown as WeaponDefinition);

  // Mix: 45% point_defense (flak/rotary), 25% plasma (light/heavy), 15% railgun (sec/main), 15% missile
  const out: ProjectileState[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const r = rng();
    const angle = rng() * Math.PI * 2;
    const speed = 300 + rng() * 900;
    const ownerTeam = i % 2;
    let weaponType: ProjectileState["weaponType"];
    let damage: number;
    let isFlakBurst = false;

    if (r < 0.45) {
      weaponType = "point_defense";
      isFlakBurst = rng() < 0.4;
      damage = isFlakBurst ? 18 : 8;
    } else if (r < 0.7) {
      weaponType = "plasma";
      damage = rng() < 0.5 ? 130 : 20;
    } else if (r < 0.85) {
      weaponType = "railgun";
      damage = rng() < 0.45 ? 260 : 90;
    } else {
      weaponType = "missile";
      damage = 220;
    }

    out[i] = {
      id: `proj_${i}_${ownerTeam}_${weaponType}_${Math.floor(rng() * 10000)}`,
      weaponType,
      damage,
      ownerId: `ship_${i % 200}`,
      ownerTeam,
      pos: [(rng() - 0.5) * 4000, (rng() - 0.5) * 3000],
      velocity: [Math.cos(angle) * speed, Math.sin(angle) * speed],
      lifetime: 2.0,
      targetId: null,
      hp: 10,
      maxHp: 10,
      isFlakBurst,
      weapon: stubWeapon(weaponType, isFlakBurst),
    };
  }
  return out;
}

async function main(): Promise<void> {
  const legacyMode = process.argv.includes("--legacy");
  const modPath = process.argv[2] && !process.argv[2].startsWith("--")
    ? process.argv[2]
    : "../src/canvas/projectileRenderer";
  const label = process.env.BENCH_LABEL ?? (legacyMode ? "legacy" : "current");

  installMockDocument();
  const mod = await import(modPath);
  const renderProjectile = mod.renderProjectile as (
    ctx: CanvasRenderingContext2D,
    p: ProjectileState,
    plumeAlpha?: number,
    zoom?: number,
    baseTransform?: DOMMatrix | null,
    scale?: number,
  ) => void;

  const projectiles = buildProjectiles(PROJECTILE_COUNT);
  const counts: CallCounts = {
    save: 0, restore: 0, translate: 0, rotate: 0, scale: 0,
    setTransform: 0, getTransform: 0, drawImage: 0, fill: 0, stroke: 0,
  };
  const ctx = createMockContext(counts, false);

  // Warmup
  for (let f = 0; f < WARMUP_FRAMES; f++) {
    if (!legacyMode) ctx.save();
    for (let i = 0; i < PROJECTILE_COUNT; i++) {
      if (legacyMode) renderProjectile(ctx, projectiles[i], 1, 0.5);
      else renderProjectile(ctx, projectiles[i], 1, 0.5, BASE_TRANSFORM, 1);
    }
    if (!legacyMode) ctx.restore();
  }

  // Timing run (no counting overhead)
  const t0 = performance.now();
  for (let f = 0; f < MEASURE_FRAMES; f++) {
    if (!legacyMode) ctx.save();
    for (let i = 0; i < PROJECTILE_COUNT; i++) {
      if (legacyMode) renderProjectile(ctx, projectiles[i], 1, 0.5);
      else renderProjectile(ctx, projectiles[i], 1, 0.5, BASE_TRANSFORM, 1);
    }
    if (!legacyMode) ctx.restore();
  }
  const elapsedMs = performance.now() - t0;

  // Single-frame API call count pass
  const countCtx = createMockContext(counts, true);
  if (!legacyMode) countCtx.save();
  for (let i = 0; i < PROJECTILE_COUNT; i++) {
    if (legacyMode) renderProjectile(countCtx, projectiles[i], 1, 0.5);
    else renderProjectile(countCtx, projectiles[i], 1, 0.5, BASE_TRANSFORM, 1);
  }
  if (!legacyMode) countCtx.restore();

  const msPerFrame = elapsedMs / MEASURE_FRAMES;
  console.log(`renderProjectileBench [${label}] (${MEASURE_FRAMES} frames x ${PROJECTILE_COUNT} projectiles)`);
  console.log(`  ms/frame:        ${msPerFrame.toFixed(3)} (total ${elapsedMs.toFixed(1)} ms)`);
  console.log(`  calls/frame:`);
  console.log(`    save/restore:     ${counts.save} / ${counts.restore}`);
  console.log(`    translate/rotate: ${counts.translate} / ${counts.rotate}`);
  console.log(`    setTransform:     ${counts.setTransform}`);
  console.log(`    getTransform:     ${counts.getTransform}`);
  console.log(`    drawImage:        ${counts.drawImage}`);
  console.log(`    fill/stroke:      ${counts.fill} / ${counts.stroke}`);
}

void main();
