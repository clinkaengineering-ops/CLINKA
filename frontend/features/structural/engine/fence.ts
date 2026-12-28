// The fence of the plot. Drawn on the floor plan with two lines like any wall, it is read as one — and a plan
// whose columns the architect did not draw is then laid out up to the fence, with slabs over the garden
// (a real villa: 31 × 20 m of "building" for a house of 20 × 18 m). A fence stands on the ground: it takes no
// axis, no column, no beam, and no slab carries it.
//
// What tells it from a façade is the setback: the building stands clear of it all round, a few metres behind. A
// façade is met by the cross walls of the rooms behind it. So a side is a fence's when the outermost wall runs
// along most of it and, over a long stretch, no wall comes to it, nothing stands within a metre of it, and the
// building's own façade faces it from a few metres; and a fence is only said when at least three sides are so —
// a corridor or a balcony can leave one side clear, or two.
// Taking a real façade out is far worse than leaving a fence in, so what is not plainly a fence stays: the façade
// of an open-plan tower is clear too, but its core stands far behind it and its columns stand on it; and a house
// built on the boundary itself (setbacks on two sides or fewer) keeps its fence with its walls, as before.
import type { ParsedDrawing, Pt, Segment, Wall } from "./types";

const ON_LINE = 700; // mm: this near the outermost line a wall lies on it (a plot is seldom square)
const TOUCH = 500; // a cross wall ending this near the line meets it
const CLEAR = 1000; // the least setback
const LONG = 8000; // the least clear stretch of a side
const ROOM = 2500; // a gate's post is shorter than this, a room's wall longer
const GATE = 6000; // the widest gate
const SETBACK = 6000; // the building's façade faces the fence from no farther than this
const PIER: [number, number] = [300, 1000]; // a gap this long in the outer wall is a column's, not a gate's
const FACED = 1 / 3; // …along this share of the clear stretch at least (its windows are not walls)

/** a layer the office named for the plot's fence */
const FENCE_LAYER = /^fnc|fence|سور|أسوار|اسوار|boundary[ _-]*wall/i;
/**
 * The drawing without what stands on a layer named for the fence. The shape alone does not always tell it (terraces a
 * metre from it on two sides leave no long clear stretch), and its name does. The drawing itself, when there is none —
 * or when that layer is most of what is drawn: then the name says nothing.
 */
export function withoutFenceLayer(d: ParsedDrawing): ParsedDrawing {
  const segments = d.segments.filter((s) => !FENCE_LAYER.test(s.layer));
  return segments.length === d.segments.length || segments.length < 0.5 * d.segments.length ? d : { ...d, segments };
}

interface Side { axis: "H" | "V"; at: number; /** towards the inside */ dir: 1 | -1; from: number; to: number }
export interface Fence { /** the walls that are not the fence */ walls: Wall[]; /** the fence: the clear stretches of the outermost walls */ fence: Wall[] }

const along = (p: Pt, axis: "H" | "V") => (axis === "H" ? p.x : p.y);
const across = (p: Pt, axis: "H" | "V") => (axis === "H" ? p.y : p.x);

/** the fence among the walls, or null when there is none to tell. columns: the columns the architect drew */
export function findFence(walls: Wall[], columns: Pt[] = []): Fence | null {
  if (walls.length < 12) return null;
  const pts = walls.flatMap((w) => [w.a, w.b]);
  const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
  const sides: Side[] = [
    { axis: "H", at: y0, dir: 1, from: x0, to: x1 }, { axis: "H", at: y1, dir: -1, from: x0, to: x1 },
    { axis: "V", at: x0, dir: 1, from: y0, to: y1 }, { axis: "V", at: x1, dir: -1, from: y0, to: y1 },
  ];
  const on = (w: Wall, s: Side) => w.orientation === s.axis && Math.abs(across(w.a, s.axis) - s.at) <= ON_LINE;
  const outer = new Set(walls.filter((w) => sides.some((s) => on(w, s))));
  const inner = walls.filter((w) => !outer.has(w));
  if (inner.length < 8) return null;

  /** the stretches of a side no wall comes near */
  const clearOf = (s: Side): [number, number][] => {
    const busy = inner
      .filter((w) => [w.a, w.b].some((p) => (across(p, s.axis) - s.at) * s.dir < (w.orientation === s.axis ? CLEAR : Math.max(TOUCH, CLEAR))))
      .map((w): [number, number] => { const u = along(w.a, s.axis), v = along(w.b, s.axis); return [Math.min(u, v), Math.max(u, v)]; })
      .sort((p, q) => p[0] - q[0]);
    const out: [number, number][] = [];
    let at = s.from;
    for (const [u, v] of busy) { if (u - at > 0) out.push([at, u]); at = Math.max(at, v); }
    if (s.to - at > 0) out.push([at, s.to]);
    return out;
  };
  const clear = sides.map(clearOf);
  /** how much of a stretch the outermost wall really runs along */
  const cover = (s: Side, u: number, v: number) => walls.filter((w) => on(w, s)).reduce((n, w) => { const p = along(w.a, s.axis), q = along(w.b, s.axis); return n + Math.max(0, Math.min(v, Math.max(p, q)) - Math.max(u, Math.min(p, q))); }, 0);
  const isFence = sides.map((s, k) => {
    const long = clear[k].filter(([u, v]) => v - u >= Math.max(LONG, 0.4 * (s.to - s.from)));
    if (!long.length) return false;
    // …the building's façade faces it…
    const faced = (u: number, v: number) => {
      const spans = inner
        .filter((w) => w.orientation === s.axis && (across(w.a, s.axis) - s.at) * s.dir <= SETBACK)
        .map((w): [number, number] => { const p = along(w.a, s.axis), q = along(w.b, s.axis); return [Math.max(u, Math.min(p, q)), Math.min(v, Math.max(p, q))]; })
        .filter(([p, q]) => q > p)
        .sort((p, q) => p[0] - q[0]);
      let n = 0, at = u;
      for (const [p, q] of spans) { n += Math.max(0, q - Math.max(p, at)); at = Math.max(at, q); }
      return n;
    };
    // …and no column stands on it: a fence carries no floor
    const carries = (u: number, v: number) => columns.filter((c) => Math.abs(across(c, s.axis) - s.at) <= ON_LINE && along(c, s.axis) > u + ON_LINE && along(c, s.axis) < v - ON_LINE).length >= 2;
    // …drawn or not: a wall broken again and again by a column's width has columns in it
    const piers = (u: number, v: number) => {
      const spans = walls.filter((w) => on(w, s)).map((w): [number, number] => { const p = along(w.a, s.axis), q = along(w.b, s.axis); return [Math.min(p, q), Math.max(p, q)]; }).filter(([p, q]) => q > u && p < v).sort((p, q) => p[0] - q[0]);
      let n = 0, at = spans.length ? spans[0][1] : u;
      for (const [p, q] of spans) { if (p - at >= PIER[0] && p - at <= PIER[1]) n++; at = Math.max(at, q); }
      return n >= 2;
    };
    return long.some(([u, v]) => !piers(u, v) && cover(s, u, v) >= 0.6 * (v - u) && faced(u, v) >= FACED * (v - u) && !carries(u, v));
  });
  if (isFence.filter(Boolean).length < 3) return null;

  // The long clear stretches come out — and a short one that runs on round the corner from one of them. Where a
  // room is built against the fence, the stretch between its cross walls is short: that piece stays, as its wall.
  const corner = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= 2 * ON_LINE;
  const place = (k: number, v: number): [number, number] => (sides[k].axis === "H" ? [v, sides[k].at] : [sides[k].at, v]);
  const long = sides.map((s, k) => clear[k].filter(([u, v]) => isFence[k] && v - u >= Math.max(LONG, 0.4 * (s.to - s.from))));
  const ends = long.flatMap((list, k) => list.flatMap(([u, v]) => [{ k, p: place(k, u) }, { k, p: place(k, v) }]));
  const out = sides.map((s, k) => clear[k].filter((c) => long[k].includes(c) || (cover(s, c[0], c[1]) >= 0.6 * (c[1] - c[0]) && c.some((v) => ends.some((e) => e.k !== k && corner(place(k, v), e.p))))));
  const kept: Wall[] = [], fence: Wall[] = [], edge = new Set<Wall>();
  const keep = (w: Wall, onSide: boolean) => { kept.push(w); if (onSide) edge.add(w); };
  for (const w of walls) {
    const k = sides.findIndex((s) => on(w, s));
    if (k < 0) { keep(w, false); continue; }
    const s = sides[k], a = Math.min(along(w.a, s.axis), along(w.b, s.axis)), b = Math.max(along(w.a, s.axis), along(w.b, s.axis)), line = across(w.a, s.axis);
    const piece = (u: number, v: number): Wall => ({ ...w, a: s.axis === "H" ? { x: u, y: line } : { x: line, y: u }, b: s.axis === "H" ? { x: v, y: line } : { x: line, y: v } });
    let at = a, cut = false;
    for (const [u, v] of out[k]) {
      const p = Math.max(a, u), q = Math.min(b, v);
      if (q - p < 300) continue;
      if (p - at >= 300) keep(piece(at, p), true);
      fence.push(piece(p, q));
      at = Math.max(at, q);
      cut = true;
    }
    if (!cut) keep(w, isFence[k] || b - a >= ROOM); // elsewhere a short piece is as likely a pier of the facade
    else if (b - at >= 300) keep(piece(at, b), true);
  }
  // What is left of the fence standing alone — a length between two gates with its posts — is fence too: a group
  // of touching walls on the plot's edge with no wall of a room's length going in from it.
  const size = (w: Wall) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  const touching = (p: Wall, q: Wall) => [p.a, p.b].some((e) => toWall(e, q) <= TOUCH) || [q.a, q.b].some((e) => toWall(e, p) <= TOUCH);
  const left = new Set(kept);
  const byFence = kept.filter((w) => edge.has(w) || (size(w) < ROOM && fence.some((o) => touching(w, o))));
  for (const start of byFence) {
    if (!left.has(start)) continue;
    const group = [start];
    left.delete(start);
    for (let k = 0; k < group.length; k++) for (const o of left) if (touching(group[k], o)) { left.delete(o); group.push(o); }
    if (group.some((g) => !edge.has(g) && size(g) >= ROOM)) continue;
    fence.push(...group);
    for (const g of group) kept.splice(kept.indexOf(g), 1);
  }
  return fence.length ? { walls: kept, fence } : null;
}

function toWall(p: Pt, w: Wall): number {
  const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (w.a.x + t * dx), p.y - (w.a.y + t * dy));
}
/**
 * Lines (the outline's, or sloped walls' centre lines) without what of them runs along the fence. A line that
 * goes on past it — the plot's side, one line from corner to corner, with a room built against part of it — is
 * cut, and its rest kept.
 */
export function withoutFence<T extends Pick<Segment, "a" | "b">>(lines: T[], fence: Wall[]): T[] {
  if (!fence.length) return lines;
  const spans = fence.map((w) => ({ ax: w.orientation, line: across(w.a, w.orientation), lo: Math.min(along(w.a, w.orientation), along(w.b, w.orientation)) - 300, hi: Math.max(along(w.a, w.orientation), along(w.b, w.orientation)) + 300 }));
  const near = (p: Pt) => spans.some((s) => along(p, s.ax) >= s.lo && along(p, s.ax) <= s.hi && Math.abs(across(p, s.ax) - s.line) <= ON_LINE);
  return lines.flatMap((l) => {
    // a gate, its steps: a short line from one piece of the fence to the next
    if (Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y) <= GATE && near(l.a) && near(l.b)) return [];
    // the parts of the line, 0…1, that lie along a piece of the fence
    const cuts: [number, number][] = [];
    for (const s of spans) {
      if (Math.abs(across(l.a, s.ax) - s.line) > ON_LINE || Math.abs(across(l.b, s.ax) - s.line) > ON_LINE) continue;
      const u = along(l.a, s.ax), v = along(l.b, s.ax);
      if (Math.abs(v - u) < 1) { if (u >= s.lo && u <= s.hi) cuts.push([0, 1]); continue; }
      const p = (s.lo - u) / (v - u), q = (s.hi - u) / (v - u), from = Math.max(0, Math.min(p, q)), to = Math.min(1, Math.max(p, q));
      if (to > from) cuts.push([from, to]);
    }
    if (!cuts.length) return [l];
    cuts.sort((p, q) => p[0] - q[0]);
    const length = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y), out: T[] = [];
    const point = (t: number): Pt => ({ x: l.a.x + (l.b.x - l.a.x) * t, y: l.a.y + (l.b.y - l.a.y) * t });
    let at = 0;
    for (const [p, q] of [...cuts, [1, 1] as [number, number]]) {
      if ((p - at) * length > 150) out.push({ ...l, a: point(at), b: point(p) });
      at = Math.max(at, q);
    }
    return out;
  });
}

/**
 * The sloped corner of a wall that rings the building from outside — a basement's areaway, a plot's wall no layer names:
 * both its ends stand clear of all the columns, on straight walls a room's length that are as clear of them, and the
 * building's own sloped wall runs alongside, from column to column's bay. The slab ends at the building's own (P-225).
 */
export function withoutOuterRing<T extends { a: Pt; b: Pt }>(offAxis: T[], walls: Wall[], columns: Pt[]): T[] {
  if (columns.length < 4 || offAxis.length < 2) return offAxis;
  const xs = columns.map((c) => c.x), ys = columns.map((c) => c.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const clear = (p: Pt) => p.x < x0 - CLEAR || p.x > x1 + CLEAR || p.y < y0 - CLEAR || p.y > y1 + CLEAR;
  const outside = walls.filter((w) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) >= ROOM && clear(w.a) && clear(w.b) && clear({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 }));
  return offAxis.filter((o) => {
    if (!clear(o.a) || !clear(o.b) || ![o.a, o.b].every((p) => outside.some((w) => Math.min(Math.hypot(w.a.x - p.x, w.a.y - p.y), Math.hypot(w.b.x - p.x, w.b.y - p.y)) <= TOUCH))) return true;
    const L = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) || 1, ux = (o.b.x - o.a.x) / L, uy = (o.b.y - o.a.y) / L;
    return !offAxis.some((q) => {
      const l = Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y), away = [q.a, q.b].map((p) => Math.abs((p.x - o.a.x) * -uy + (p.y - o.a.y) * ux));
      return q !== o && l >= 0.4 * L && !clear(q.a) && !clear(q.b) && Math.abs(away[0] - away[1]) < 0.05 * l && Math.min(...away) >= CLEAR && Math.max(...away) <= SETBACK;
    });
  });
}

/** What the design is laid out on: the walls, the outline's lines and the sloped walls, less the plot's fence when one is told. */
export function lessFence<E extends Pick<Segment, "a" | "b">, S extends Pick<Segment, "a" | "b">>(read: { walls: Wall[]; edges: E[]; offAxis: S[] }, columns: Pt[]): { walls: Wall[]; edges: E[]; offAxis: S[]; fence: Wall[] } | null {
  const found = findFence(read.walls, columns);
  return found && { walls: found.walls, fence: found.fence, edges: withoutFence(read.edges, found.fence), offAxis: withoutFence(read.offAxis, found.fence) };
}