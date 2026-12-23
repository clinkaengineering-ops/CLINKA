// Plane polygons: the geometry a slab that is not a rectangle needs.
//
// The grid of the layout knows rectangles only. A slab cut by a sloped wall, a
// triangular bay, an L-shaped panel or a panel with a shaft in it is a polygon,
// and its area, its validity and its triangles must come from its real corners,
// in the drawing's own coordinates (mm) — never from the rectangle round it.
//
// Everything here is plain geometry with no knowledge of structures, so the
// layout can build with it and the validation can check with it independently:
//
//  · area, centroid, perimeter (shoelace formulas);
//  · validity: enough corners, an area, no repeated corner, no side crossing another;
//  · a point inside or outside (holes counted);
//  · cutting by a line and by a rectangle (Sutherland–Hodgman);
//  · triangles (ear clipping; a hole is first joined to the outline by a bridge);
//  · the area two polygons share (overlap), for finding slabs drawn twice;
//  · the shape's name for the engineer: triangle, rectangle, trapezoid, L…
import type { Pt } from "./types";

/** an outline and the holes in it (shafts, wells); corners in order, either way round */
export interface Region { outer: Pt[]; holes?: Pt[][] }

export type PolygonIssue = "few-corners" | "no-area" | "repeated-corner" | "self-crossing";
export type ShapeName = "triangle" | "rectangle" | "trapezoid" | "quadrilateral" | "L" | "polygon";

const EPS = 1e-9;
const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
const same = (a: Pt, b: Pt, tol = 1e-6) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;

/** positive when the corners run anticlockwise (mm²) */
export function signedArea(p: Pt[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; s += p[i].x * q.y - q.x * p[i].y; }
  return s / 2;
}
export const polygonArea = (p: Pt[]) => Math.abs(signedArea(p));
export const regionArea = (r: Region) => polygonArea(r.outer) - (r.holes ?? []).reduce((s, h) => s + polygonArea(h), 0);

export function perimeter(p: Pt[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; s += Math.hypot(q.x - p[i].x, q.y - p[i].y); }
  return s;
}

/** the centre of area (not the mean of the corners) */
export function centroid(p: Pt[]): Pt {
  const a = signedArea(p);
  if (Math.abs(a) < EPS) return { x: p.reduce((s, q) => s + q.x, 0) / Math.max(1, p.length), y: p.reduce((s, q) => s + q.y, 0) / Math.max(1, p.length) };
  let cx = 0, cy = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length], w = p[i].x * q.y - q.x * p[i].y;
    cx += (p[i].x + q.x) * w; cy += (p[i].y + q.y) * w;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

/** do the two segments cross at a point inside both (touching ends and overlapping along a line are not crossings) */
export function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  const scale = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(d.x - c.x, d.y - c.y)) * 1e-12;
  return ((d1 > scale && d2 < -scale) || (d1 < -scale && d2 > scale)) && ((d3 > scale && d4 < -scale) || (d3 < -scale && d4 > scale));
}

/** corners that repeat the one before them (and a last one that repeats the first) removed */
export function cleaned(p: Pt[], tol = 1e-6): Pt[] {
  const out: Pt[] = [];
  for (const q of p) if (!out.length || !same(out[out.length - 1], q, tol)) out.push(q);
  while (out.length > 1 && same(out[0], out[out.length - 1], tol)) out.pop();
  return out;
}

/** what is wrong with the polygon as an outline; empty when it is a sound simple polygon */
export function polygonIssues(p: Pt[], minArea = 1): PolygonIssue[] {
  const issues: PolygonIssue[] = [];
  if (p.length < 3) return ["few-corners"];
  for (let i = 0; i < p.length && !issues.includes("repeated-corner"); i++)
    for (let j = i + 1; j < p.length; j++) if (same(p[i], p[j])) { issues.push("repeated-corner"); break; }
  if (polygonArea(p) < minArea) issues.push("no-area");
  outer: for (let i = 0; i < p.length; i++)
    for (let j = i + 1; j < p.length; j++) {
      if (j === i + 1 || (i === 0 && j === p.length - 1)) continue; // neighbours share a corner
      if (segmentsCross(p[i], p[(i + 1) % p.length], p[j], p[(j + 1) % p.length])) { issues.push("self-crossing"); break outer; }
    }
  return issues;
}

function insideRing(pt: Pt, p: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i], b = p[j];
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** is the point in the polygon (or the region: in its outline and in none of its holes) */
export function pointInPolygon(pt: Pt, shape: Pt[] | Region): boolean {
  if (Array.isArray(shape)) return insideRing(pt, shape);
  return insideRing(pt, shape.outer) && !(shape.holes ?? []).some((h) => insideRing(pt, h));
}

/** the part of the polygon on the side of the line through `a` where (p − a)·n ≥ 0 */
export function clipHalfPlane(p: Pt[], a: Pt, n: Pt): Pt[] {
  const out: Pt[] = [];
  const d = (q: Pt) => (q.x - a.x) * n.x + (q.y - a.y) * n.y;
  for (let i = 0; i < p.length; i++) {
    const s = p[i], e = p[(i + 1) % p.length], ds = d(s), de = d(e);
    if (ds >= 0) out.push(s);
    if ((ds > 0 && de < 0) || (ds < 0 && de > 0)) { const t = ds / (ds - de); out.push({ x: s.x + (e.x - s.x) * t, y: s.y + (e.y - s.y) * t }); }
  }
  return cleaned(out);
}

/** the part of the polygon inside the rectangle */
export function clipRect(p: Pt[], min: Pt, max: Pt): Pt[] {
  let q = clipHalfPlane(p, min, { x: 1, y: 0 });
  q = clipHalfPlane(q, max, { x: -1, y: 0 });
  q = clipHalfPlane(q, min, { x: 0, y: 1 });
  return clipHalfPlane(q, max, { x: 0, y: -1 });
}

/** the part of the polygon inside a CONVEX polygon */
export function clipConvex(p: Pt[], convex: Pt[]): Pt[] {
  const ccw = signedArea(convex) >= 0 ? convex : [...convex].reverse();
  let q = p;
  for (let i = 0; i < ccw.length && q.length >= 3; i++) {
    const a = ccw[i], b = ccw[(i + 1) % ccw.length];
    q = clipHalfPlane(q, a, { x: -(b.y - a.y), y: b.x - a.x }); // inside is to the left of a→b
  }
  return q;
}

/**
 * in the triangle or ON its sides (a, b, c anticlockwise). On its sides counts: a corner of the outline lying on
 * the line an ear would be cut along is cut through otherwise — found on an office's project, where two L-shaped
 * slabs with four corners on one grid line were triangulated beyond their own outline and "overlapped" by 1.6 m².
 */
function inTriangle(p: Pt, a: Pt, b: Pt, c: Pt): boolean {
  const tol = 1e-9 * Math.max(1, Math.abs(cross(a, b, c)));
  return cross(a, b, p) >= -tol && cross(b, c, p) >= -tol && cross(c, a, p) >= -tol;
}

/** a hole joined to the outline by a two-way bridge, so one ring holds both */
function bridge(outer: Pt[], hole: Pt[], blockers: Pt[][]): Pt[] {
  const h = signedArea(hole) < 0 ? hole : [...hole].reverse(); // holes run clockwise
  let best: { i: number; j: number; d: number } | null = null;
  const rings = [outer, ...blockers];
  for (let j = 0; j < h.length; j++)
    for (let i = 0; i < outer.length; i++) {
      const d = Math.hypot(outer[i].x - h[j].x, outer[i].y - h[j].y);
      if (best && d >= best.d) continue;
      let clear = true;
      for (const r of rings) {
        for (let k = 0; k < r.length && clear; k++) if (segmentsCross(outer[i], h[j], r[k], r[(k + 1) % r.length])) clear = false;
        if (!clear) break;
      }
      if (clear) best = { i, j, d };
    }
  if (!best) return outer;
  const { i, j } = best;
  return [...outer.slice(0, i + 1), ...h.slice(j), ...h.slice(0, j + 1), ...outer.slice(i)];
}

/**
 * Triangles that fill the polygon or the region exactly (ear clipping).
 * `complete` is false when the outline was not a sound polygon and some of it could not be filled.
 */
export function triangulate(shape: Pt[] | Region): { triangles: [Pt, Pt, Pt][]; complete: boolean } {
  const region: Region = Array.isArray(shape) ? { outer: shape } : shape;
  let ring = cleaned(region.outer);
  if (signedArea(ring) < 0) ring = [...ring].reverse();
  const holes = (region.holes ?? []).map((h) => cleaned(h)).filter((h) => h.length >= 3);
  // the hole farthest right first, so a bridge never has to pass another hole still unjoined… blocked ones are checked anyway
  holes.sort((p, q) => Math.max(...q.map((c) => c.x)) - Math.max(...p.map((c) => c.x)));
  holes.forEach((h, k) => { ring = bridge(ring, h, holes.slice(k)); });
  const triangles: [Pt, Pt, Pt][] = [];
  const v = [...ring];
  let guard = v.length * v.length + 10;
  while (v.length > 3 && guard-- > 0) {
    let cut = false;
    for (let i = 0; i < v.length; i++) {
      const a = v[(i + v.length - 1) % v.length], b = v[i], c = v[(i + 1) % v.length];
      const turn = cross(a, b, c);
      if (Math.abs(turn) <= EPS) { v.splice(i, 1); cut = true; break; } // a flat corner (or a bridge walked there and back) holds no area
      if (turn < 0) continue; // a re-entrant corner is no ear
      if (v.some((p) => !same(p, a) && !same(p, b) && !same(p, c) && inTriangle(p, a, b, c))) continue;
      triangles.push([a, b, c]);
      v.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (v.length === 3 && Math.abs(cross(v[0], v[1], v[2])) > EPS) { triangles.push([v[0], v[1], v[2]]); v.length = 0; }
  const filled = triangles.reduce((s, t) => s + polygonArea(t), 0), want = regionArea({ outer: region.outer, holes });
  // the right area is not enough: every triangle must lie in the shape (its centre is looked up in the outline itself)
  const within = triangles.every((t) => pointInPolygon({ x: (t[0].x + t[1].x + t[2].x) / 3, y: (t[0].y + t[1].y + t[2].y) / 3 }, { outer: region.outer, holes }));
  return { triangles, complete: within && Math.abs(filled - want) <= Math.max(1, want * 1e-6) };
}

/** the area two polygons (or regions) share, mm² — zero for neighbours that only touch along a side */
export function overlapArea(p: Pt[] | Region, q: Pt[] | Region): number {
  const tp = triangulate(p).triangles, tq = triangulate(q).triangles;
  let s = 0;
  for (const a of tp) for (const b of tq) {
    const c = clipConvex(a, b);
    if (c.length >= 3) s += polygonArea(c);
  }
  return s;
}

/** the shape's name, as an engineer would call it */
export function shapeName(poly: Pt[]): ShapeName {
  // corners on a straight run are not corners
  const c = cleaned(poly);
  const p = c.filter((q, i) => {
    const a = c[(i + c.length - 1) % c.length], b = c[(i + 1) % c.length];
    return Math.abs(cross(a, q, b)) > 1e-6 * Math.max(1, Math.hypot(q.x - a.x, q.y - a.y) * Math.hypot(b.x - q.x, b.y - q.y));
  });
  const n = p.length;
  if (n === 3) return "triangle";
  const dir = (i: number) => { const a = p[i], b = p[(i + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; };
  const parallel = (i: number, j: number) => Math.abs(dir(i).x * dir(j).y - dir(i).y * dir(j).x) < 0.01;
  const square = (i: number) => Math.abs(dir(i).x * dir((i + 1) % n).x + dir(i).y * dir((i + 1) % n).y) < 0.01;
  if (n === 4) {
    if ([0, 1, 2, 3].every(square)) return "rectangle";
    if (parallel(0, 2) || parallel(1, 3)) return "trapezoid";
    return "quadrilateral";
  }
  if (n === 6 && [0, 1, 2, 3, 4, 5].every(square)) return "L";
  return "polygon";
}

/**
 * The outline of a set of grid cells (an L-shaped slab panel, a panel round a core): the outer ring
 * anticlockwise and the rings of any holes. Null when the cells touch only at a corner somewhere,
 * so no single outline holds them.
 */
export function cellsOutline(xs: number[], ys: number[], has: (i: number, j: number) => boolean, i0: number, i1: number, j0: number, j1: number): Region | null {
  const next = new Map<string, string>();
  const put = (a: string, b: string) => { if (next.has(a)) return false; next.set(a, b); return true; };
  for (let i = i0; i < i1; i++)
    for (let j = j0; j < j1; j++) {
      if (!has(i, j)) continue;
      const out = (a: number, b: number) => a < i0 || a >= i1 || b < j0 || b >= j1 || !has(a, b);
      // each free side walked with the cell on its left
      if (out(i, j - 1) && !put(`${i},${j}`, `${i + 1},${j}`)) return null;
      if (out(i + 1, j) && !put(`${i + 1},${j}`, `${i + 1},${j + 1}`)) return null;
      if (out(i, j + 1) && !put(`${i + 1},${j + 1}`, `${i},${j + 1}`)) return null;
      if (out(i - 1, j) && !put(`${i},${j + 1}`, `${i},${j}`)) return null;
    }
  const rings: Pt[][] = [];
  const seen = new Set<string>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const ring: Pt[] = [];
    let k = start;
    for (let guard = next.size + 1; guard > 0 && !seen.has(k); guard--) {
      seen.add(k);
      const [i, j] = k.split(",").map(Number);
      ring.push({ x: xs[i], y: ys[j] });
      k = next.get(k)!;
      if (k === undefined) return null;
    }
    // corners on a straight run dropped
    const r = ring.filter((q, n) => { const a = ring[(n + ring.length - 1) % ring.length], b = ring[(n + 1) % ring.length]; return Math.abs(cross(a, q, b)) > EPS; });
    if (r.length >= 3) rings.push(r);
  }
  if (!rings.length) return null;
  rings.sort((p, q) => polygonArea(q) - polygonArea(p));
  return { outer: rings[0], holes: rings.slice(1) };
}
