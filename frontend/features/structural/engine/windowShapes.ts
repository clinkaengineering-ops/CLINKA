// A window known by its shape, when its block has no name that says so (symbols.ts reads the names).
//
// Across the wall's depth stand two jambs facing one another, and between them, inside the depth, run the lines of the
// glass; or three and more parallel lines share the same two ends within a wall's depth. It has to stand in a wall that
// was read, or the wall's faces go on past both its ends. What looks the same and is none: the treads of a stair (the
// same lines go on beyond), a doorway (a door swings at its jamb), a long stretch of wall with one line in it.
//
// These are marks for the engineer to look at. Nothing is designed from them.
import { namedWindows } from "./symbols";
import type { Door } from "./walls";
import type { ParsedDrawing, Pt, Wall } from "./types";

export interface WindowMark {
  min: Pt;
  max: Pt;
  /** the architect's own word (his block's name); otherwise known by its shape alone */
  named?: boolean;
}

/** mm */
const DEPTH = [80, 450], WIDTH = [350, 4500], LONG = 2000, GLASS = 120, SAME_ENDS = 40;
/** more lines than any plan has: not looked at, rather than keep the page waiting */
const MOST_LINES = 120_000;

/** a line along the window: where it runs, and from where to where */
interface Line { c: number; lo: number; hi: number }
interface Swing { u: number; c: number; r: number }
/** from a to b along the wall, lo to hi across it; face: the wall's faces go on past both ends */
interface Found { a: number; b: number; lo: number; hi: number; face: boolean }

function shareCovered(lines: Line[], a: number, b: number): number {
  const cuts = lines.map((l) => [Math.max(l.lo, a), Math.min(l.hi, b)]).filter(([p, q]) => q > p).sort((p, q) => p[0] - q[0]);
  let at = a, sum = 0;
  for (const [p, q] of cuts) { const f = Math.max(p, at); if (q > f) { sum += q - f; at = q; } }
  return sum / (b - a);
}

function along(lines: Line[], across: Line[], swings: Swing[]): Found[] {
  const L = [...lines].sort((p, q) => p.c - q.c), jambs = across.filter((j) => j.hi - j.lo >= DEPTH[0] && j.hi - j.lo <= DEPTH[1]).sort((p, q) => p.c - q.c), out: Found[] = [];
  const between = (c0: number, c1: number) => {
    let i = 0, n = L.length;
    while (i < n) { const m = (i + n) >> 1; if (L[m].c < c0) i = m + 1; else n = m; }
    const r: Line[] = [];
    for (; i < L.length && L[i].c <= c1; i++) r.push(L[i]);
    return r;
  };
  const stair = (a: number, b: number, lo: number, hi: number) =>
    [...between(lo - 450, lo - 60), ...between(hi + 60, hi + 450)].filter((l) => Math.abs(l.lo - a) <= 60 && Math.abs(l.hi - b) <= 60).length >= 2;
  const doorway = (a: number, b: number, lo: number, hi: number) => swings.some((d) => {
    if (d.c < lo - 120 || d.c > hi + 120) return false;
    const w = b - a, atJamb = Math.abs(d.u - a) <= 140 || Math.abs(d.u - b) <= 140;
    return (atJamb && Math.abs(d.r - w) <= 0.3 * w + 60) || (d.u >= a - 140 && d.u <= b + 140 && d.r >= 0.4 * w && d.r <= 0.62 * w); // one leaf, or two
  });
  const goesOn = (a: number, b: number, lo: number, hi: number) => {
    const f = [...between(lo - 15, lo + 15), ...between(hi - 15, hi + 15)];
    return f.some((l) => l.lo <= a - 150 && l.hi >= a - 20) && f.some((l) => l.hi >= b + 150 && l.lo <= b + 20);
  };
  const add = (a: number, b: number, lo: number, hi: number) => { if (!stair(a, b, lo, hi) && !doorway(a, b, lo, hi)) out.push({ a, b, lo, hi, face: goesOn(a, b, lo, hi) }); };

  // two jambs and the glass between them
  for (let i = 0; i < jambs.length; i++) for (let k = i + 1; k < jambs.length; k++) {
    const p = jambs[i], q = jambs[k], w = q.c - p.c;
    if (w > WIDTH[1]) break;
    if (w < WIDTH[0] || Math.abs(p.lo - q.lo) > 30 || Math.abs(p.hi - q.hi) > 30) continue;
    const lo = (p.lo + q.lo) / 2, hi = (p.hi + q.hi) / 2, t = hi - lo;
    const inside = between(lo + 12, hi - 12).filter((l) => l.lo >= p.c - 60 && l.hi <= q.c + 60 && l.hi - l.lo >= 0.2 * w);
    const glass = inside.filter((l) => l.c >= lo + 0.15 * t && l.c <= hi - 0.15 * t);
    if (inside.length > 14 || !glass.length || shareCovered(glass, p.c, q.c) < 0.8) continue;
    const faces = [between(lo - 15, lo + 15), between(hi - 15, hi + 15)].filter((f) => shareCovered(f, p.c, q.c) >= 0.8).length;
    if (!faces && inside.length < 2) continue;
    if (w > LONG && glass.length < 2) continue;
    const pane = glass.some((l, x) => glass.some((m, y) => y !== x && Math.abs(l.c - m.c) <= GLASS && Math.abs(l.c - m.c) > 3));
    if (!pane && faces < 2) continue;
    add(p.c, q.c, lo, hi);
    break;
  }
  // no jambs drawn: three and more lines with the same two ends
  for (let i = 0; i < L.length; i++) {
    const f = L[i], w = f.hi - f.lo;
    if (w < 400 || w > WIDTH[1]) continue;
    let last = f.c, n = 1;
    for (let m = i + 1; m < L.length && L[m].c - f.c <= DEPTH[1]; m++) if (Math.abs(L[m].lo - f.lo) <= SAME_ENDS && Math.abs(L[m].hi - f.hi) <= SAME_ENDS && L[m].c - last > 5) { last = L[m].c; n++; }
    if (n >= 3 && n <= 8 && last - f.c >= 40 && w >= 2 * (last - f.c)) add(f.lo, f.hi, f.c, last);
  }
  return out;
}

/** The directions walls run in on this plan, degrees from the axes: 0 first, then up to six more with enough drawn along them. */
function directions(d: ParsedDrawing): number[] {
  const bins = new Map<number, { n: number; len: number; sum: number }>();
  for (const s of d.segments) {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, len = Math.hypot(dx, dy);
    if (len < 80) continue;
    const g = (((Math.atan2(dy, dx) * 180) / Math.PI) % 90 + 90) % 90, k = (Math.round(g * 2) / 2) % 90, o = bins.get(k) ?? { n: 0, len: 0, sum: 0 };
    o.n++; o.len += len; o.sum += g * len;
    bins.set(k, o);
  }
  const out = [0];
  for (const [k, o] of [...bins].sort((p, q) => q[1].len - p[1].len)) {
    if (out.length >= 7) break;
    if (k <= 1 || k >= 89 || o.n < 8 || o.len < 5000) continue;
    const g = o.sum / o.len;
    if (!out.some((t) => Math.abs(t - g) < 0.8)) out.push(g);
  }
  return out;
}

const touch = (p: WindowMark, q: WindowMark, m: number) => p.min.x <= q.max.x + m && q.min.x <= p.max.x + m && p.min.y <= q.max.y + m && q.min.y <= p.max.y + m;

/** Is this place in a wall that was read (or in the gap a window leaves between two pieces of it)? */
function inWall(at: Pt, along: Pt, walls: { a: Pt; b: Pt; thickness: number }[]): boolean {
  return walls.some((w) => {
    const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1, ux = (w.b.x - w.a.x) / len, uy = (w.b.y - w.a.y) / len;
    if (Math.abs(ux * along.x + uy * along.y) < 0.99) return false;
    const u = (at.x - w.a.x) * ux + (at.y - w.a.y) * uy, v = Math.abs(-(at.x - w.a.x) * uy + (at.y - w.a.y) * ux);
    return v <= w.thickness / 2 + 60 && u >= -1500 && u <= len + 1500;
  });
}

/** The places on the plan that are drawn as windows are. */
export function windowsByShape(d: ParsedDrawing, walls: Pick<Wall, "a" | "b" | "thickness">[], doors: Door[]): WindowMark[] {
  if (d.segments.length > MOST_LINES) return [];
  const found: { mark: WindowMark; face: boolean; size: number }[] = [];
  for (const g of directions(d)) {
    const c = Math.cos((g * Math.PI) / 180), s = Math.sin((g * Math.PI) / 180), loose = g ? 0.006 : 0.003, H: Line[] = [], V: Line[] = [];
    const turn = (p: Pt) => ({ x: p.x * c + p.y * s, y: -p.x * s + p.y * c }), back = (x: number, y: number): Pt => ({ x: x * c - y * s, y: x * s + y * c });
    for (const seg of d.segments) {
      const p = turn(seg.a), q = turn(seg.b), dx = Math.abs(q.x - p.x), dy = Math.abs(q.y - p.y);
      if (dx >= 40 && dy <= 5 + loose * dx) H.push({ c: (p.y + q.y) / 2, lo: Math.min(p.x, q.x), hi: Math.max(p.x, q.x) });
      else if (dy >= 40 && dx <= 5 + loose * dy) V.push({ c: (p.x + q.x) / 2, lo: Math.min(p.y, q.y), hi: Math.max(p.y, q.y) });
    }
    const at = doors.map((o) => ({ p: turn(o.c), r: o.r }));
    const take = (list: Found[], flat: boolean) => {
      for (const f of list) {
        const pts = flat ? [back(f.a, f.lo), back(f.b, f.lo), back(f.b, f.hi), back(f.a, f.hi)] : [back(f.lo, f.a), back(f.lo, f.b), back(f.hi, f.b), back(f.hi, f.a)];
        const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), min = { x: Math.min(...xs), y: Math.min(...ys) }, max = { x: Math.max(...xs), y: Math.max(...ys) };
        const read = inWall({ x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 }, flat ? { x: c, y: s } : { x: -s, y: c }, walls);
        if (g ? read && f.face : read || f.face) found.push({ mark: { min, max }, face: f.face, size: (f.b - f.a) * (f.hi - f.lo) });
      }
    };
    take(along(H, V, at.map((o) => ({ u: o.p.x, c: o.p.y, r: o.r }))), true);
    take(along(V, H, at.map((o) => ({ u: o.p.y, c: o.p.x, r: o.r }))), false);
  }
  // one mark a place: the surest, then the largest
  const out: WindowMark[] = [];
  for (const { mark } of found.sort((p, q) => Number(q.face) - Number(p.face) || q.size - p.size)) if (!out.some((o) => touch(o, mark, -10))) out.push(mark);
  return out;
}

/** Every window of the plan: those the architect named, and the other places drawn as windows are. */
export function windowMarks(d: ParsedDrawing, walls: Pick<Wall, "a" | "b" | "thickness">[], doors: Door[]): WindowMark[] {
  const named = namedWindows(d).map(({ min, max }): WindowMark => ({ min, max, named: true }));
  return [...named, ...windowsByShape(d, walls, doors).filter((m) => !named.some((o) => touch(o, m, 0)))];
}