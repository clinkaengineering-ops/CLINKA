// The lines of the paper, not of the building: the sheet's frame, its title panel and the axes with their bubbles.
//
// On a drawing whose layers tell nothing apart these pair up like walls — the double border of the sheet, an axis
// with whatever runs beside it. They are known by their geometry alone, each by a sign a wall never has: a frame
// encloses all that is drawn, nothing comes near its inner side, and it holds axes or a written panel; an axis runs into the middle of a circle.
import type { ParsedDrawing, Pt, Segment } from "./types";

/** an axis' bubble is drawn this large (mm, radius) */
const BUBBLE = [80, 1500];
/** a line shorter than this is a tag's leader or a tick, not an axis */
const AXIS_LEAST = 3000;
/** a lone bubble may be a detail mark: axes come in a row of at least this many */
const AXIS_ROW = 3;
/** the frame's nested lines lie within this share of the side from its outer line */
const BAND = 0.05;
/** nothing drawn comes nearer to the frame's inner side than this share of the side */
const CLEAR = 0.012;
/** …nor nearer than this (mm): more than the thickest wall, or the outer faces of a small house would be a frame round its inner ones */
const CLEAR_LEAST = 600;
/** a title panel is at most this share of the sheet */
const PANEL = 0.3;
/** …and has at least this many texts in it: the project, the sheet, the scale */
const PANEL_TEXTS = 3;

/** a straight horizontal or vertical run: c is where it lies, lo…hi how far it goes */
interface Run { c: number; lo: number; hi: number; of: Segment[] }

function runs(segs: Segment[], horizontal: boolean): Run[] {
  const list: Run[] = [];
  for (const s of segs) {
    const [ca, cb, a, b] = horizontal ? [s.a.y, s.b.y, s.a.x, s.b.x] : [s.a.x, s.b.x, s.a.y, s.b.y];
    if (Math.abs(ca - cb) > 5 || Math.abs(a - b) < 150) continue;
    list.push({ c: (ca + cb) / 2, lo: Math.min(a, b), hi: Math.max(a, b), of: [s] });
  }
  list.sort((p, q) => p.c - q.c || p.lo - q.lo);
  // a side drawn in pieces is one side
  const out: Run[] = [];
  for (let i = 0; i < list.length; ) {
    let j = i;
    while (j < list.length && list[j].c - list[i].c <= 5) j++;
    let now: Run | null = null;
    for (const r of list.slice(i, j).sort((p, q) => p.lo - q.lo)) {
      if (now && r.lo <= now.hi + 20) { now.hi = Math.max(now.hi, r.hi); now.of.push(...r.of); }
      else out.push((now = { ...r, of: [...r.of] }));
    }
    i = j;
  }
  return out;
}

/** the axes: long lines that run into the middle of a circle, several of them side by side */
export function bubbleAxes(d: ParsedDrawing, segs: Segment[]): Set<Segment> {
  const cell = 2 * BUBBLE[1], at = new Map<string, { x: number; y: number; r: number }[]>();
  for (const a of d.arcs) {
    if (Math.abs(a.end - a.start) < 359 || a.r < BUBBLE[0] || a.r > BUBBLE[1]) continue;
    const k = `${Math.floor(a.c.x / cell)},${Math.floor(a.c.y / cell)}`;
    at.set(k, [...(at.get(k) ?? []), { x: a.c.x, y: a.c.y, r: a.r }]);
  }
  const rows = new Map<string, Segment[]>();
  if (at.size) for (const s of segs) {
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    if (len < AXIS_LEAST) continue;
    const ux = (s.b.x - s.a.x) / len, uy = (s.b.y - s.a.y) / len;
    let r = 0;
    for (const p of [s.a, s.b]) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const c of at.get(`${Math.floor(p.x / cell) + i},${Math.floor(p.y / cell) + j}`) ?? []) {
        const off = Math.abs((c.x - p.x) * uy - (c.y - p.y) * ux), dist = Math.hypot(c.x - p.x, c.y - p.y);
        // the line ends on the circle, outside it, and points at its centre
        const outward = p === s.b ? (c.x - p.x) * ux + (c.y - p.y) * uy : -(c.x - p.x) * ux - (c.y - p.y) * uy;
        if (outward > 0 && off <= 0.1 * c.r && Math.abs(dist - c.r) <= 0.1 * c.r + 5) r = c.r;
      }
    }
    if (!r) continue;
    let ang = (Math.atan2(uy, ux) * 180) / Math.PI;
    if (ang < 0) ang += 180;
    const k = `${Math.round(ang) % 180}|${Math.round(r / 20)}`;
    rows.set(k, [...(rows.get(k) ?? []), s]);
  }
  return new Set([...rows.values()].filter((l) => l.length >= AXIS_ROW).flat());
}

/** the sheet's frame, with the title panel beside it when a line across the sheet sets one off */
export function frameLines(d: ParsedDrawing): Set<Segment> {
  const none = new Set<Segment>();
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const s of d.segments) for (const p of [s.a, s.b]) {
    if (p.x < bx0) bx0 = p.x;
    if (p.x > bx1) bx1 = p.x;
    if (p.y < by0) by0 = p.y;
    if (p.y > by1) by1 = p.y;
  }
  if (!(bx1 > bx0 && by1 > by0)) return none;
  const hs = runs(d.segments, true), vs = runs(d.segments, false);
  const lh = hs.filter((r) => r.hi - r.lo >= 0.7 * (bx1 - bx0)), lv = vs.filter((r) => r.hi - r.lo >= 0.7 * (by1 - by0));
  if (lh.length < 2 || lv.length < 2) return none;
  const y0 = Math.min(...lh.map((r) => r.c)), y1 = Math.max(...lh.map((r) => r.c)), x0 = Math.min(...lv.map((r) => r.c)), x1 = Math.max(...lv.map((r) => r.c));
  const W = x1 - x0, H = y1 - y0, tx = 0.01 * W, ty = 0.01 * H;
  if (W < 0.7 * (bx1 - bx0) || H < 0.7 * (by1 - by0)) return none;
  // the four outer lines meet at the corners
  const spans = (l: Run[], c: number, lo: number, hi: number, t: number) => l.some((r) => Math.abs(r.c - c) <= 5 && r.lo <= lo + t && r.hi >= hi - t);
  if (!spans(lh, y0, x0, x1, tx) || !spans(lh, y1, x0, x1, tx) || !spans(lv, x0, y0, y1, ty) || !spans(lv, x1, y0, y1, ty)) return none;
  const inside = (p: { x: number; y: number }) => p.x >= x0 - 5 && p.x <= x1 + 5 && p.y >= y0 - 5 && p.y <= y1 + 5;
  let out = 0;
  for (const s of d.segments) if (!inside(s.a) || !inside(s.b)) out++;
  // (the folding and cutting marks lie outside)
  if (out > Math.max(8, 0.02 * d.segments.length) || d.texts.filter((t) => !inside(t.at)).length > Math.max(2, 0.02 * d.texts.length)) return none;

  const drop = new Set<Segment>();
  // its nested lines, and the lines right across the sheet
  const across: { v: boolean; r: Run }[] = [];
  let L = x0, R = x1, B = y0, T = y1;
  for (const [list, v] of [[vs, true], [hs, false]] as [Run[], boolean][]) {
    const [c0, c1, s0, s1] = v ? [x0, x1, y0, y1] : [y0, y1, x0, x1];
    for (const r of list) {
      if (r.hi - r.lo < 0.6 * (s1 - s0) || r.c < c0 - 5 || r.c > c1 + 5) continue;
      const low = r.c - c0 <= BAND * (c1 - c0), high = c1 - r.c <= BAND * (c1 - c0);
      if (low || high) {
        r.of.forEach((s) => drop.add(s));
        if (v) { if (low) L = Math.max(L, r.c); else R = Math.min(R, r.c); }
        else if (low) B = Math.max(B, r.c); else T = Math.min(T, r.c);
      } else if (r.lo - s0 <= BAND * (s1 - s0) && s1 - r.hi <= BAND * (s1 - s0)) across.push({ v, r });
    }
  }
  // the title panel: set off by a line across the sheet that nothing drawn crosses
  const crossed = (v: boolean, c: number) => d.segments.some((s) => { const [a, b] = v ? [s.a.x, s.b.x] : [s.a.y, s.b.y]; return Math.min(a, b) < c - 50 && Math.max(a, b) > c + 50 && !drop.has(s); });
  const panels: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const panelLines = new Set<Segment>();
  for (const { v, r } of across) {
    const [lo, hi] = v ? [L, R] : [B, T], low = r.c - lo < hi - r.c, size = low ? r.c - lo : hi - r.c;
    if (size > PANEL * (hi - lo) || crossed(v, r.c)) continue;
    panels.push(v ? { x0: low ? x0 : r.c, x1: low ? r.c : x1, y0, y1 } : { x0, x1, y0: low ? y0 : r.c, y1: low ? r.c : y1 });
    r.of.forEach((s) => panelLines.add(s));
  }
  const within = (s: Segment) => panels.some((q) => [s.a, s.b].every((p) => p.x >= q.x0 - 5 && p.x <= q.x1 + 5 && p.y >= q.y0 - 5 && p.y <= q.y1 + 5));
  // a building's outer walls enclose it too, but its cross walls run into them: along a frame nothing comes near
  const cx = Math.max(CLEAR_LEAST, CLEAR * W), cy = Math.max(CLEAR_LEAST, CLEAR * H), near = [0, 0, 0, 0];
  for (const s of d.segments) {
    if (drop.has(s) || panelLines.has(s) || within(s) || !inside(s.a) || !inside(s.b)) continue;
    const mx = Math.min(s.a.x, s.b.x), Mx = Math.max(s.a.x, s.b.x), my = Math.min(s.a.y, s.b.y), My = Math.max(s.a.y, s.b.y);
    if (mx < L + cx) near[0]++;
    if (Mx > R - cx) near[1]++;
    if (my < B + cy) near[2]++;
    if (My > T - cy) near[3]++;
  }
  // (one side may carry a title block that is not set off)
  if (near.filter((n) => n > 2).length > 1) return none;
  // one bare hall looks just the same: a frame must also hold what no building holds — a panel with writing in it, or axes with their bubbles
  const written = d.texts.filter((q) => panels.some((b) => q.at.x >= b.x0 && q.at.x <= b.x1 && q.at.y >= b.y0 && q.at.y <= b.y1)).length;
  if (written < PANEL_TEXTS && bubbleAxes(d, d.segments).size < AXIS_ROW) return none;
  if (written >= PANEL_TEXTS) for (const s of d.segments) if (within(s)) drop.add(s);
  return drop;
}

/** a dimension's tick or arrowhead is no longer than this on site, mm */
const MARK_MAX = 450, MARK_MIN = 30;
/** a dimension line is at least this long, mm: a shorter one pairs up with nothing */
const DIM_MIN = 300;

/**
 * Dimension lines drawn as plain lines — a dimension that was exploded, or every dimension of a PDF — with their marks.
 * Beside a wall such a line pairs up with the wall's face into a wall that is not there. What tells it from a face: at
 * BOTH ends it carries a mark — a tick that crosses it with its middle on it (upright or slanting), or an arrowhead,
 * two short lines from the end back along it, one on each side. The lines that meet a wall's face at its ends start
 * from it: they lie to one side. A wall that ends in the middle of a column's side is crossed there as well — but the
 * side goes on into the column's other sides, and a tick's own ends are free. (Without that, 187 m of real walls went
 * from one of the 51 office projects.) never: lines that are not to be asked — those on a layer named for the walls.
 */
export function dimensionLines(segs: Segment[], never?: (s: Segment) => boolean): Set<Segment> {
  return new Set(dimensionRuns(segs, never).flatMap((q) => [q.line, ...q.marks]));
}

/** every such dimension: its line, its marks, and what it measures — from tick to tick (a plotted line may stop short of them) */
export function dimensionRuns(segs: Segment[], never: (s: Segment) => boolean = () => false): { line: Segment; marks: Segment[]; span: number }[] {
  const cell = 500, grid = new Map<string, Segment[]>();
  const len = (s: Segment) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  const at = (x: number, y: number) => `${Math.floor(x / cell)}:${Math.floor(y / cell)}`;
  const longs: Segment[] = [];
  for (const s of segs) {
    const l = len(s);
    if (l >= DIM_MIN && !never(s)) longs.push(s);
    if (l < MARK_MIN || l > MARK_MAX) continue;
    const k = at((s.a.x + s.b.x) / 2, (s.a.y + s.b.y) / 2), g = grid.get(k);
    if (g) g.push(s);
    else grid.set(k, [s]);
  }
  const out: { line: Segment; marks: Segment[]; span: number }[] = [];
  if (!grid.size) return out;
  // where the lines of each layer end, to tell a tick (its ends free) from the side of something drawn on its own layer
  const step = 10, ends = new Map<string, number>(), key = (layer: string, i: number, j: number) => `${i}:${j}:${layer}`;
  for (const s of segs) for (const p of [s.a, s.b]) { const k = key(s.layer, Math.round(p.x / step), Math.round(p.y / step)); ends.set(k, (ends.get(k) ?? 0) + 1); }
  const free = (p: Pt, layer: string) => {
    const i = Math.round(p.x / step), j = Math.round(p.y / step);
    let n = 0;
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) n += ends.get(key(layer, i + u, j + v)) ?? 0;
    return n <= 1;
  };
  /** the marks at the end `e` of a line that comes to it in the direction u; none: it is no dimension's end */
  const marks = (line: Segment, e: Pt, ux: number, uy: number): Segment[] => {
    const cx = Math.floor(e.x / cell), cy = Math.floor(e.y / cell);
    const ticks: Segment[] = [], left: Segment[] = [], right: Segment[] = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of grid.get(`${cx + i}:${cy + j}`) ?? []) {
      if (q === line) continue;
      const l = len(q), mx = (q.a.x + q.b.x) / 2 - e.x, my = (q.a.y + q.b.y) / 2 - e.y;
      const qx = (q.b.x - q.a.x) / l, qy = (q.b.y - q.a.y) / l, sin = Math.abs(qx * uy - qy * ux);
      const along = mx * ux + my * uy, off = Math.abs(mx * uy - my * ux);
      // a tick: across the line, its middle on it, at its end or just past it (a line may stop short of its tick)
      if (sin > 0.5 && off <= 0.12 * l && Math.abs(along) <= 0.5 * l && free(q.a, q.layer) && free(q.b, q.layer)) { ticks.push(q); continue; }
      // one side of an arrowhead: from the end back along the line, 5–25° off it
      const near = Math.hypot(q.a.x - e.x, q.a.y - e.y) <= Math.hypot(q.b.x - e.x, q.b.y - e.y) ? [q.a, q.b] : [q.b, q.a];
      if (Math.hypot(near[0].x - e.x, near[0].y - e.y) > 0.1 * l || sin < 0.08 || sin > 0.43) continue;
      const fx = near[1].x - e.x, fy = near[1].y - e.y;
      if (fx * ux + fy * uy >= 0) continue;
      (fx * uy - fy * ux > 0 ? left : right).push(q);
    }
    return ticks.length ? ticks : left.length && right.length ? [...left, ...right] : [];
  };
  for (const s of longs) {
    const l = len(s), ux = (s.b.x - s.a.x) / l, uy = (s.b.y - s.a.y) / l;
    const m1 = marks(s, s.a, -ux, -uy);
    if (!m1.length) continue;
    const m2 = marks(s, s.b, ux, uy);
    if (!m2.length) continue;
    // the tick square to the line stands where the measuring ends
    const past = (m: Segment[], e: Pt, x: number, y: number) => {
      const q = m.map((t) => ({ sin: Math.abs((t.b.x - t.a.x) * y - (t.b.y - t.a.y) * x) / len(t), along: ((t.a.x + t.b.x) / 2 - e.x) * x + ((t.a.y + t.b.y) / 2 - e.y) * y })).filter((t) => t.sin > 0.5);
      return q.length ? q.reduce((u, t) => (Math.abs(t.along) < Math.abs(u.along) ? t : u)).along : 0;
    };
    out.push({ line: s, marks: [...m1, ...m2], span: l + past(m1, s.a, -ux, -uy) + past(m2, s.b, ux, uy) });
  }
  return out;
}
