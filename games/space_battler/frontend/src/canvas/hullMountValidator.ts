export type HullPoint = readonly [number, number];
export type HullPolygon = ReadonlyArray<HullPoint>;

/**
 * Ray-casting point-in-polygon test in ship-local coordinates (+X bow, +Y starboard).
 */
export function pointInPolygon(x: number, y: number, poly: HullPolygon): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Shortest Euclidean distance from point (x, y) to line segment (ax, ay)-(bx, by).
 */
export function pointToSegmentDist(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(x - ax, y - ay);
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lenSq));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

function pointInAnyPolygon(x: number, y: number, polygons: ReadonlyArray<HullPolygon>): boolean {
  for (let i = 0; i < polygons.length; i++) {
    if (pointInPolygon(x, y, polygons[i])) return true;
  }
  return false;
}

/**
 * Returns true if (x, y) lies inside the union of `polygons` with at least `minInset`
 * clearance from the outer boundary. Sampling 8 directions around (x, y) avoids
 * false positives on internal seams between adjacent deck polygons.
 */
export function isPointInsideHullDeck(
  x: number,
  y: number,
  polygons: ReadonlyArray<HullPolygon>,
  minInset = 0,
): boolean {
  if (!pointInAnyPolygon(x, y, polygons)) return false;
  if (minInset <= 0) return true;
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const sx = x + Math.cos(angle) * minInset;
    const sy = y + Math.sin(angle) * minInset;
    if (!pointInAnyPolygon(sx, sy, polygons)) return false;
  }
  return true;
}
