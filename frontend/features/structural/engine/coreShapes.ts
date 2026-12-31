// Concrete walls of a lift or a stair the architect (or a structural sheet) draws bent in one piece: a U, an L, a C with
// returns beside the door, two lifts side by side.
//
// Drawn on the columns' layer, such a shape was a square box: its whole box became an opening of the slab with four
// walls round it, the door's side and an L's empty corner too; drawn as a filled shape it was not read at all. Here the
// shape is taken apart into its legs, each with its own place, length and thickness. Only a shape whose sides run along
// X and Y, of one wall's thickness all over, is taken; anything else is left as it was.
import type { ArchColumn } from "./archColumns";
import { clustersNear } from "./near";
import type { ParsedDrawing, Pt, Segment } from "./types";

/** one straight wall: its centre line, from outer face to outer face, and its thickness (mm) */
export interface CoreLeg {
  a: Pt;
  b: Pt;
  t: number;
}
export interface CoreShape {
  min: Pt;
  max: Pt;
  legs: CoreLeg[];
  /** the clear boxes it closes on three sides or four: the lift's shafts, or the stair's room; none for an L */
  voids: { at: Pt; w: number; h: number }[];
  /** not drawn: the engineer said the walls round this lift are concrete (liftCore.ts) */
  asked?: boolean;
}

/** a concrete wall is this thick (mm) */
const THIN = 130, THICK = 500;
/** the longest leg of a core; less is an L-shaped column */
const LONGEST = 1800;
/** the legs across it are at least this long */
const RETURN = 800;
/** no core of one building is larger */
const LARGEST = 14_000;
/** a shaft is no narrower */
const NARROWEST = 900;

const inside = (p: Pt, r: Pt[]) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i].y > p.y !== r[j].y > p.y && p.x < ((r[j].x - r[i].x) * (p.y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) c = !c;
  }
  return c;
};
const areaOf = (r: Pt[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + (p.x - r[0].x) * (q.y - r[0].y) - (q.x - r[0].x) * (p.y - r[0].y); }, 0)) / 2;

/** The legs of a closed outline; null when it is not a bent wall. */
export function coreOf(ring: Pt[]): CoreShape | null {
  if (ring.length < 6 || ring.length > 60) return null;
  const min = { x: Math.min(...ring.map((p) => p.x)), y: Math.min(...ring.map((p) => p.y)) }, max = { x: Math.max(...ring.map((p) => p.x)), y: Math.max(...ring.map((p) => p.y)) };
  const W = max.x - min.x, H = max.y - min.y, area = areaOf(ring);
  if (Math.max(W, H) < LONGEST || Math.max(W, H) > LARGEST || Math.min(W, H) < RETURN || area > 0.85 * W * H) return null;
  // sides along X (v = y) and along Y (v = x)
  const sides = { X: [] as { v: number; lo: number; hi: number }[], Y: [] as { v: number; lo: number; hi: number }[] };
  let slanted = 0, round = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], dx = Math.abs(q.x - p.x), dy = Math.abs(q.y - p.y);
    round += Math.hypot(dx, dy);
    if (dy <= Math.max(5, 0.01 * dx)) sides.X.push({ v: (p.y + q.y) / 2, lo: Math.min(p.x, q.x), hi: Math.max(p.x, q.x) });
    else if (dx <= Math.max(5, 0.01 * dy)) sides.Y.push({ v: (p.x + q.x) / 2, lo: Math.min(p.y, q.y), hi: Math.max(p.y, q.y) });
    else slanted += Math.hypot(dx, dy);
  });
  if (slanted > 0.05 * round) return null;
  type Leg = { dir: "X" | "Y"; v: number; t: number; lo: number; hi: number };
  const legs: Leg[] = [];
  for (const dir of ["X", "Y"] as const) {
    const at = (u: number, v: number): Pt => (dir === "X" ? { x: u, y: v } : { x: v, y: u });
    const found: Leg[] = [];
    for (const p of sides[dir]) for (const q of sides[dir]) {
      const t = q.v - p.v, lo = Math.max(p.lo, q.lo), hi = Math.min(p.hi, q.hi), v = (p.v + q.v) / 2;
      if (t < THIN || t > THICK || hi - lo < 200) continue;
      if (![0.05, 0.25, 0.5, 0.75, 0.95].every((k) => [0.15, 0.85].every((m) => inside(at(lo + k * (hi - lo), p.v + m * t), ring)))) continue;
      // through the corner, to the outer face of the leg across it
      const grow = (from: number, step: number) => { let u = from; while (Math.abs(u - from) <= THICK + 20 && inside(at(u + step, v), ring)) u += step; return Math.abs(u - from) <= THICK + 10 ? u : from; };
      found.push({ dir, v, t, lo: grow(lo, -10), hi: grow(hi, 10) });
    }
    // a face cut in two by a leg that meets it is one wall
    const v0 = (o: Leg, l: Leg) => (o.v + l.v) / 2;
    for (const l of found.sort((a, b) => a.lo - b.lo)) {
      const same = legs.find((o) => o.dir === dir && Math.abs(o.v - l.v) <= 30 && Math.abs(o.t - l.t) <= 60 && (l.lo <= o.hi + 20 || (l.lo - o.hi <= THICK && [0.25, 0.5, 0.75].every((k) => inside(at(o.hi + k * (l.lo - o.hi), v0(o, l)), ring)))));
      if (same) same.hi = Math.max(same.hi, l.hi);
      else legs.push({ ...l });
    }
  }
  const whole = legs.filter((l) => l.hi - l.lo >= Math.max(1.5 * l.t, 350)), len = (l: Leg) => l.hi - l.lo;
  const longest = Math.max(0, ...whole.map(len)), main = whole.find((l) => len(l) === longest);
  if (!main || longest < LONGEST || !whole.some((l) => l.dir !== main.dir && len(l) >= RETURN)) return null;
  // the legs are all of its concrete (the corners are in two of them)
  const sum = whole.reduce((s, l) => s + len(l) * l.t, 0);
  if (sum < 0.9 * area || sum > 1.5 * area) return null;

  // what it closes: a place that meets a leg on three sides or four; the places side by side are one clear box
  const boxes = whole.map((l) => (l.dir === "X" ? { x0: l.lo, x1: l.hi, y0: l.v - l.t / 2, y1: l.v + l.t / 2 } : { x0: l.v - l.t / 2, x1: l.v + l.t / 2, y0: l.lo, y1: l.hi }));
  const stops = (v: number[]) => v.sort((p, q) => p - q).filter((x, i, s) => i === 0 || x - s[i - 1] > 40);
  const xs = stops(boxes.flatMap((o) => [o.x0, o.x1])), ys = stops(boxes.flatMap((o) => [o.y0, o.y1]));
  const closed = xs.slice(1).map((x1, i) => ys.slice(1).map((y1, j) => {
    const x = (xs[i] + x1) / 2, y = (ys[j] + y1) / 2;
    if (boxes.some((o) => x > o.x0 && x < o.x1 && y > o.y0 && y < o.y1)) return false;
    const row = boxes.filter((o) => y > o.y0 && y < o.y1), col = boxes.filter((o) => x > o.x0 && x < o.x1);
    return [row.some((o) => o.x1 <= x), row.some((o) => o.x0 >= x), col.some((o) => o.y1 <= y), col.some((o) => o.y0 >= y)].filter(Boolean).length >= 3;
  }));
  const voids: CoreShape["voids"] = [];
  // the largest box first; what is left of the places is a door's gap, or another shaft
  for (let n = 0; n < 8; n++) {
    let best = { a: 0, i0: 0, i1: 0, j0: 0, j1: 0 };
    for (let i0 = 0; i0 < closed.length; i0++) for (let j0 = 0; j0 < ys.length - 1; j0++) for (let i1 = i0; i1 < closed.length && closed[i1][j0]; i1++) for (let j1 = j0; j1 < ys.length - 1; j1++) {
      let all = true;
      for (let i = i0; i <= i1 && all; i++) all = closed[i][j1];
      if (!all) break;
      const w = xs[i1 + 1] - xs[i0], h = ys[j1 + 1] - ys[j0];
      if (w * h > best.a) best = { a: w * h, i0, i1, j0, j1 };
    }
    const w = xs[best.i1 + 1] - xs[best.i0], h = ys[best.j1 + 1] - ys[best.j0];
    if (!best.a || Math.min(w, h) < NARROWEST) break;
    voids.push({ at: { x: xs[best.i0] + w / 2, y: ys[best.j0] + h / 2 }, w, h });
    for (let i = best.i0; i <= best.i1; i++) for (let j = best.j0; j <= best.j1; j++) closed[i][j] = false;
  }
  return {
    min, max, voids,
    legs: whole.map((l) => ({ a: l.dir === "X" ? { x: l.lo, y: l.v } : { x: l.v, y: l.lo }, b: l.dir === "X" ? { x: l.hi, y: l.v } : { x: l.v, y: l.hi }, t: Math.round(l.t / 10) * 10 })),
  };
}

/** Closed outlines drawn as separate sides, end to end, with the points along a straight side left out. */
function ringsOf(segs: Segment[]): Pt[][] {
  // corners by distance (ends within 10 mm) and not by a fixed cell: P-327
  const corner = clustersNear(segs.flatMap((s) => [s.a, s.b]), 10), cornerOf = new Map<Pt, number>();
  segs.forEach((s, i) => { cornerOf.set(s.a, corner[2 * i]); cornerOf.set(s.b, corner[2 * i + 1]); });
  const key = (p: Pt) => cornerOf.get(p)!, ends = new Map<number, number[]>();
  segs.forEach((s, i) => { for (const p of [s.a, s.b]) ends.set(key(p), [...(ends.get(key(p)) ?? []), i]); });
  const used = new Set<number>(), out: Pt[][] = [];
  segs.forEach((s, i) => {
    if (used.has(i)) return;
    used.add(i);
    const ring = [s.a, s.b];
    for (let n = 0; n < 60; n++) {
      const end = ring[ring.length - 1];
      if (key(end) === key(ring[0])) { ring.pop(); out.push(ring); return; }
      const next = (ends.get(key(end)) ?? []).filter((k) => !used.has(k));
      if (next.length !== 1) return;
      used.add(next[0]);
      const o = segs[next[0]];
      ring.push(key(o.a) === key(end) ? o.b : o.a);
    }
  });
  return out;
}

/**
 * The bent concrete walls of a plan: closed outlines on `layers` (the columns' own), and filled shapes on those layers or
 * on the one the read columns are filled on.
 */
export function findCores(d: ParsedDrawing, layers: string[], columns: Pick<ArchColumn, "at">[]): CoreShape[] {
  const own = new Set(layers), fills = d.fills ?? [], out: CoreShape[] = [];
  const take = (ring: Pt[]) => {
    const straight = ring.filter((p, k) => {
      const a = ring[(k + ring.length - 1) % ring.length], b = ring[(k + 1) % ring.length], long = Math.hypot(b.x - a.x, b.y - a.y);
      return long > 0 && Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / long > 5;
    });
    const c = coreOf(straight);
    // drawn twice (an outline and its fill) it is one
    if (c && !out.some((o) => Math.hypot(o.min.x - c.min.x, o.min.y - c.min.y) < 200 && Math.hypot(o.max.x - c.max.x, o.max.y - c.max.y) < 200)) out.push(c);
  };
  for (const layer of own) {
    const segs = d.segments.filter((s) => s.layer === layer);
    if (segs.length <= 20_000) for (const r of ringsOf(segs)) take(r);
  }
  const with4 = new Map<string, number>();
  for (const f of fills) {
    if (own.has(f.layer) || (with4.get(f.layer) ?? 0) >= 4) continue;
    const x = f.pts.reduce((s, p) => s + p.x, 0) / f.pts.length, y = f.pts.reduce((s, p) => s + p.y, 0) / f.pts.length;
    if (f.pts.length <= 5 && columns.some((c) => Math.hypot(c.at.x - x, c.at.y - y) < 120)) with4.set(f.layer, (with4.get(f.layer) ?? 0) + 1);
  }
  for (const f of fills) if (own.has(f.layer) || (with4.get(f.layer) ?? 0) >= 4) take(f.pts);
  return out;
}
