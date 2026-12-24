// The original drawing as a reference to draw over.
//
// The engineer draws a structural element where the architect drew a line: the
// pointer catches that line's end, its middle, its crossing with another line,
// the centre of an arc — and a line itself can be turned into a beam, a closed
// rectangle of lines into an opening.
//
// Nothing here changes the drawing: it is only read. What is made from it is a
// separate element that keeps where it came from (the layer and the line).
import type { Arc, Pt, Segment } from "./types";

export type CadSnapKind = "cadEnd" | "cadMid" | "cadCross" | "cadCentre" | "cadOn";

export interface CadIndex {
  /** the segments with a point within `reach` of p (their numbers in the drawing's list) */
  near: (p: Pt, reach: number) => number[];
}

/** A grid of cells over the drawing, so that the lines near the pointer are found without looking at all of them. */
export function buildCadIndex(segments: Segment[], cell = 2000): CadIndex {
  const map = new Map<string, number[]>();
  const far: number[] = []; // a line across hundreds of cells (a sheet border, a stray line): looked at every time
  segments.forEach((s, i) => {
    const x0 = Math.floor(Math.min(s.a.x, s.b.x) / cell), x1 = Math.floor(Math.max(s.a.x, s.b.x) / cell);
    const y0 = Math.floor(Math.min(s.a.y, s.b.y) / cell), y1 = Math.floor(Math.max(s.a.y, s.b.y) / cell);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) { far.push(i); return; }
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = `${x},${y}`;
      const list = map.get(k);
      if (list) list.push(i); else map.set(k, [i]);
    }
  });
  return {
    near: (p, reach) => {
      const out = new Set<number>(far);
      const x0 = Math.floor((p.x - reach) / cell), x1 = Math.floor((p.x + reach) / cell);
      const y0 = Math.floor((p.y - reach) / cell), y1 = Math.floor((p.y + reach) / cell);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (const i of map.get(`${x},${y}`) ?? []) out.add(i);
      return [...out];
    },
  };
}

const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);
/** the nearest point of segment a–b to p, and how far it is */
function onSegment(p: Pt, a: Pt, b: Pt): { at: Pt; d: number } {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const u = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  const at = { x: a.x + u * dx, y: a.y + u * dy };
  return { at, d: dist(p, at) };
}
/** where two segments cross, if they do (touching ends count) */
function crossing(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den, v = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
  return t >= -1e-9 && t <= 1 + 1e-9 && v >= -1e-9 && v <= 1 + 1e-9 ? { x: a.x + t * rx, y: a.y + t * ry } : null;
}

/** The nearest line of the drawing to a point, within reach: its number, the point on it and the distance. */
export function nearestSegment(index: CadIndex, segments: Segment[], p: Pt, reach: number): { i: number; at: Pt; d: number } | null {
  let best: { i: number; at: Pt; d: number } | null = null;
  for (const i of index.near(p, reach)) {
    const s = segments[i];
    const q = onSegment(p, s.a, s.b);
    if (q.d <= reach && (!best || q.d < best.d)) best = { i, ...q };
  }
  return best;
}

/**
 * What of the drawing catches the pointer, the nearest first among: an end of a line, a crossing of two lines, the
 * middle of a line, the centre of an arc or a circle. A point merely ON a line is the last resort (cadOn), taken only
 * when none of those is within reach.
 */
export function cadSnap(index: CadIndex, segments: Segment[], arcs: Arc[], p: Pt, reach: number): { p: Pt; kind: CadSnapKind } | null {
  const near = index.near(p, reach).filter((i) => onSegment(p, segments[i].a, segments[i].b).d <= reach);
  let best: Pt | null = null, kind: CadSnapKind = "cadOn", bd = reach;
  const tryPt = (q: Pt, k: CadSnapKind) => { const d = dist(p, q); if (d < bd) { bd = d; best = q; kind = k; } };
  for (const i of near) { tryPt(segments[i].a, "cadEnd"); tryPt(segments[i].b, "cadEnd"); }
  // crossings: among the lines near the pointer only (a crowded spot is cut short — its ends are caught anyway)
  const few = near.slice(0, 40);
  for (let x = 0; x < few.length; x++) for (let y = x + 1; y < few.length; y++) {
    const q = crossing(segments[few[x]].a, segments[few[x]].b, segments[few[y]].a, segments[few[y]].b);
    if (q) tryPt(q, "cadCross");
  }
  for (const i of near) tryPt({ x: (segments[i].a.x + segments[i].b.x) / 2, y: (segments[i].a.y + segments[i].b.y) / 2 }, "cadMid");
  for (const a of arcs) if (Math.abs(a.c.x - p.x) <= reach && Math.abs(a.c.y - p.y) <= reach) tryPt(a.c, "cadCentre");
  if (best) return { p: best, kind };
  const on = nearestSegment(index, segments, p, reach * 0.6);
  return on ? { p: { x: Math.round(on.at.x), y: Math.round(on.at.y) }, kind: "cadOn" } : null;
}

/**
 * The whole straight line a piece of the drawing belongs to: drawings are full of lines cut into pieces (at a door, at
 * a crossing wall). From the piece clicked, the line is followed both ways through every piece that starts where the
 * last one ended (within `gap`) and runs the same way (within `turn` degrees). Returns its two far ends and its pieces.
 */
export function followLine(index: CadIndex, segments: Segment[], start: number, gap = 60, turn = 2): { a: Pt; b: Pt; parts: number[] } {
  const s0 = segments[start];
  const L0 = dist(s0.a, s0.b) || 1, ux = (s0.b.x - s0.a.x) / L0, uy = (s0.b.y - s0.a.y) / L0;
  const cosTol = Math.cos((turn * Math.PI) / 180);
  const used = new Set<number>([start]);
  const along = (q: Pt) => (q.x - s0.a.x) * ux + (q.y - s0.a.y) * uy, off = (q: Pt) => Math.abs((q.x - s0.a.x) * -uy + (q.y - s0.a.y) * ux);
  let lo = 0, hi = L0, a = s0.a, b = s0.b;
  for (let grew = true, guard = 0; grew && guard < 200; guard++) {
    grew = false;
    for (const end of [a, b]) {
      for (const i of index.near(end, gap)) {
        if (used.has(i)) continue;
        const s = segments[i];
        const L = dist(s.a, s.b);
        if (L < 1) continue;
        // the same direction, on the same line, and starting where this end is
        if (Math.abs(((s.b.x - s.a.x) * ux + (s.b.y - s.a.y) * uy) / L) < cosTol) continue;
        if (off(s.a) > gap || off(s.b) > gap) continue;
        if (Math.min(dist(s.a, end), dist(s.b, end)) > gap) continue;
        used.add(i);
        for (const q of [s.a, s.b]) { const t = along(q); if (t < lo) { lo = t; a = q; grew = true; } if (t > hi) { hi = t; b = q; grew = true; } }
      }
    }
  }
  return { a: { x: Math.round(a.x), y: Math.round(a.y) }, b: { x: Math.round(b.x), y: Math.round(b.y) }, parts: [...used] };
}

/**
 * The rectangle of drawing lines a point stands in: the nearest line along X above it and below it, the nearest line
 * along Y to its left and to its right — each one passing over the point's own coordinate. Null when a side is missing
 * or the rectangle is larger than `maxSide` (the point is in a room, not in an opening).
 */
export function rectAround(segments: Segment[], p: Pt, maxSide = 8000, tol = 60): { min: Pt; max: Pt } | null {
  let left = -Infinity, right = Infinity, below = -Infinity, above = Infinity;
  for (const s of segments) {
    const dx = Math.abs(s.b.x - s.a.x), dy = Math.abs(s.b.y - s.a.y);
    if (dx <= tol && dy > tol) {
      // a line along Y: does it pass the point's level?
      if (p.y < Math.min(s.a.y, s.b.y) - tol || p.y > Math.max(s.a.y, s.b.y) + tol) continue;
      const x = (s.a.x + s.b.x) / 2;
      if (x < p.x - tol && x > left) left = x;
      if (x > p.x + tol && x < right) right = x;
    } else if (dy <= tol && dx > tol) {
      if (p.x < Math.min(s.a.x, s.b.x) - tol || p.x > Math.max(s.a.x, s.b.x) + tol) continue;
      const y = (s.a.y + s.b.y) / 2;
      if (y < p.y - tol && y > below) below = y;
      if (y > p.y + tol && y < above) above = y;
    }
  }
  if (![left, right, below, above].every(Number.isFinite)) return null;
  if (right - left > maxSide || above - below > maxSide || right - left < 200 || above - below < 200) return null;
  return { min: { x: Math.round(left), y: Math.round(below) }, max: { x: Math.round(right), y: Math.round(above) } };
}
