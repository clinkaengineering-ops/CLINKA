// What the engineer draws over a scanned sheet, and the drawing it becomes.
//
// The engineer clicks a wall's two ends; the picture gives its place and thickness when its two faces are found under
// the clicks. The result is an ordinary drawing — two lines a wall on a wall layer, a rectangle a column on a column
// layer — so everything after it (the reading, the design, the sheets) is the same as for a CAD file.
//
// Traced in pixels of the picture (y down): a scale corrected later moves nothing off the picture.
import { INK, type Gray, type ScanLine } from "./scanImage";
import type { ParsedDrawing, Pt, Segment } from "./types";

/** `t`: thickness, px; `seen`: its faces were found on the picture (else the thickness is the one typed) */
export interface TracedWall { a: Pt; b: Pt; t: number; seen: boolean }
export interface TracedColumn { at: Pt; w: number; h: number; seen: boolean }
export interface ScanSource {
  name: string;
  /** from the picture itself: the same file is the same project */
  hash: string;
  /** the straightened picture (a data URL: it is kept with the project) */
  href: string;
  w: number;
  h: number;
  /** by how much it was turned to be straight, degrees */
  turned: number;
  lines: ScanLine[];
  /** mm of the building in one pixel; null until the engineer gives a known length */
  mm: number | null;
  walls: TracedWall[];
  columns: TracedColumn[];
  /** the project this tracing was counted as, and the walls it had then */
  counted?: { key: string; walls: TracedWall[]; mm: number };
}

/** The scale given or corrected: a thickness typed in centimetres stays what was typed, one seen on the picture follows it. */
export function withScale(s: ScanSource, mm: number): ScanSource {
  const k = s.mm ? s.mm / mm : 1;
  return { ...s, mm, walls: s.walls.map((w) => (w.seen ? w : { ...w, t: w.t * k })), columns: s.columns.map((c) => (c.seen ? c : { ...c, w: c.w * k, h: c.h * k })) };
}

/** wall thicknesses taken from the picture, mm — the range walls.ts reads */
const T_MIN = 70, T_MAX = 450;
/** as the platform reads walls: within 3° of an axis is along it */
const STRAIGHT = Math.tan((3 * Math.PI) / 180);
export const wallAlong = (a: Pt, b: Pt): "H" | "V" | null => {
  const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
  return dy <= dx * STRAIGHT ? "H" : dx <= dy * STRAIGHT ? "V" : null;
};

/** the share of lo…hi that the lines at `c` cover */
function cover(at: ScanLine[], lo: number, hi: number): number {
  let end = lo, sum = 0;
  for (const l of [...at].sort((p, q) => p.lo - q.lo)) { const x = Math.max(end, l.lo), y = Math.min(hi, l.hi); if (y > x) { sum += y - x; end = y; } }
  return hi > lo ? sum / (hi - lo) : 0;
}

/**
 * The wall under two clicks: the two lines either side of them a wall's thickness apart, each drawn along at least half
 * of the way. Null when the picture shows no such pair (the wall is then where it was clicked).
 */
export function wallUnder(lines: ScanLine[], a: Pt, b: Pt, mm: number): TracedWall | null {
  const o = wallAlong(a, b);
  if (!o) return null;
  const at = o === "H" ? (a.y + b.y) / 2 : (a.x + b.x) / 2;
  const [p, q] = o === "H" ? [a.x, b.x] : [a.y, b.y], lo = Math.min(p, q), hi = Math.max(p, q);
  const reach = T_MAX / mm;
  const faces = rows(lines.filter((l) => l.o === o && Math.abs(l.c - at) <= reach && l.hi > lo && l.lo < hi));
  const good = faces.map((f) => { const len = f.of.reduce((s, l) => s + l.hi - l.lo, 0); return { c: f.of.reduce((s, l) => s + l.c * (l.hi - l.lo), 0) / len, share: cover(f.of, lo, hi) }; }).filter((f) => f.share >= 0.5);
  let best: { c: number; t: number; cost: number } | null = null;
  for (let i = 0; i < good.length; i++) for (let j = i + 1; j < good.length; j++) {
    const t = good[j].c - good[i].c, c = (good[i].c + good[j].c) / 2;
    if (t * mm < T_MIN || t * mm > T_MAX) continue;
    // clicked between its faces, or on one of them (a few pixels of play)
    if (Math.abs(c - at) > t / 2 + 5) continue;
    const cost = Math.abs(c - at) + 0.25 * t - 6 * (good[i].share + good[j].share);
    if (!best || cost < best.cost) best = { c, t, cost };
  }
  if (!best) return null;
  const c = best.c;
  return { a: o === "H" ? { x: a.x, y: c } : { x: c, y: a.y }, b: o === "H" ? { x: b.x, y: c } : { x: c, y: b.y }, t: best.t, seen: true };
}

/** lines on one row (or column) are one: a face of a wall */
function rows(lines: ScanLine[]): { c: number; of: ScanLine[] }[] {
  const out: { c: number; of: ScanLine[] }[] = [];
  for (const l of [...lines].sort((x, y) => x.c - y.c)) { const f = out[out.length - 1]; if (f && l.c - f.of[0].c <= 2) f.of.push(l); else out.push({ c: l.c, of: [l] }); }
  return out;
}

/**
 * The column under a click: the drawn rectangle round it, when it is the size of one. Read off the ink itself, not off
 * the lines found on the sheet: the short sides are too short for those, and an axis drawn along a face hides the face.
 * An axis runs through most columns, so a side is ink that ENDS at the corners; a line that runs on past them (an axis,
 * the wall the column stands in) is taken as a side only when there is no better.
 */
export function columnUnder(g: Gray, p: Pt, mm: number): TracedColumn | null {
  const lo = 180 / mm, hi = 1600 / mm, px = Math.round(p.x), py = Math.round(p.y);
  const ink = (o: "H" | "V", c: number, k: number) => { const x = o === "H" ? k : c, y = o === "H" ? c : k; return x >= 0 && y >= 0 && x < g.w && y < g.h && g.px[y * g.w + x] < INK; };
  /** rows (or columns) with a stroke of ink at least a column's side long, near the click */
  const strokes = (o: "H" | "V", across: number, along: number): number[] => {
    const at: number[] = [];
    let from = -1;
    const row = (c: number) => { let run = 0, gap = 0; for (let k = Math.floor(along - hi); k <= along + hi; k++) { if (ink(o, c, k)) { run += gap + 1; gap = 0; } else if (run && ++gap > 2) { run = 0; gap = 0; } if (run >= lo * 0.8) return true; } return false; };
    for (let c = Math.floor(across - hi); c <= across + hi + 1; c++) {
      const on = c <= across + hi && row(c);
      if (on && from < 0) from = c;
      // one stroke is one place; two that touch (an axis along a face) are both edges of the band
      if (!on && from >= 0) { if (c - from <= 4) at.push((from + c - 1) / 2); else at.push(from + 1, c - 2); from = -1; }
    }
    return at;
  };
  /** 0: the side is drawn and ends at the corners; 1: it runs past them; null: not drawn */
  const side = (o: "H" | "V", c0: number, a0: number, b0: number): 0 | 1 | null => {
    const c = Math.round(c0), a = Math.round(a0), b = Math.round(b0);
    let n = 0;
    for (let k = a; k <= b; k++) if (ink(o, c, k) || ink(o, c - 1, k) || ink(o, c + 1, k)) n++;
    if (n < 0.85 * (b - a + 1)) return null;
    const on = (from: number, step: 1 | -1) => { let q = 0; for (let k = 4; k < 12; k++) if (ink(o, c, from + step * k)) q++; return q >= 6; };
    return on(a, -1) || on(b, 1) ? 1 : 0;
  };
  const V = strokes("V", px, py), H = strokes("H", py, px);
  let best: { x0: number; x1: number; y0: number; y1: number; past: number; area: number } | null = null;
  for (const x0 of V) for (const x1 of V) {
    const w = x1 - x0;
    if (w < lo || w > hi || p.x < x0 - 3 || p.x > x1 + 3) continue;
    for (const y0 of H) for (const y1 of H) {
      const h = y1 - y0;
      if (h < lo || h > hi || Math.min(w, h) * mm > 1200 || p.y < y0 - 3 || p.y > y1 + 3) continue;
      const s = [side("V", x0, y0, y1), side("V", x1, y0, y1), side("H", y0, x0, x1), side("H", y1, x0, x1)];
      if (s.some((q) => q === null)) continue;
      const past = s.filter((q) => q === 1).length, area = w * h;
      if (past <= 2 && (!best || past < best.past || (past === best.past && area < best.area))) best = { x0, x1, y0, y1, past, area };
    }
  }
  return best && { at: { x: (best.x0 + best.x1 + 1) / 2, y: (best.y0 + best.y1 + 1) / 2 }, w: best.x1 - best.x0, h: best.y1 - best.y0, seen: true };
}

/** The point the pointer catches: an end of a traced wall, then a crossing of the picture's lines, an end of one, a line. */
export function catchPoint(lines: ScanLine[], walls: TracedWall[], p: Pt, reach: number): { p: Pt; on: boolean } {
  let best: Pt | null = null, bd = reach;
  const tryPt = (q: Pt, d = Math.hypot(q.x - p.x, q.y - p.y)) => { if (d < bd) { bd = d; best = q; } };
  for (const w of walls) { tryPt(w.a); tryPt(w.b); }
  if (best) return { p: best, on: true };
  const H = lines.filter((l) => l.o === "H" && Math.abs(l.c - p.y) <= reach && l.lo - reach <= p.x && l.hi + reach >= p.x);
  const V = lines.filter((l) => l.o === "V" && Math.abs(l.c - p.x) <= reach && l.lo - reach <= p.y && l.hi + reach >= p.y);
  for (const h of H) { for (const v of V) if (h.lo - 6 <= v.c && h.hi + 6 >= v.c && v.lo - 6 <= h.c && v.hi + 6 >= h.c) tryPt({ x: v.c, y: h.c }); }
  if (best) return { p: best, on: true };
  for (const h of H) for (const x of [h.lo, h.hi]) tryPt({ x, y: h.c });
  for (const v of V) for (const y of [v.lo, v.hi]) tryPt({ x: v.c, y });
  if (best) return { p: best, on: true };
  for (const h of H) if (p.x >= h.lo && p.x <= h.hi) tryPt({ x: p.x, y: h.c }, Math.abs(h.c - p.y));
  for (const v of V) if (p.y >= v.lo && p.y <= v.hi) tryPt({ x: v.c, y: p.y }, Math.abs(v.c - p.x));
  return best ? { p: best, on: true } : { p, on: false };
}

const r10 = (v: number) => Math.round(v / 10) * 10;
/** a point of the picture on the building's plan, mm (y up) */
export const toPlan = (p: Pt, mm: number): Pt => ({ x: p.x * mm, y: -p.y * mm });

/** The walls in mm: thickness to the centimetre, and an end that stops at another wall's body put on its centre line. */
export function planWalls(walls: TracedWall[], mm: number): { a: Pt; b: Pt; t: number }[] {
  const W = walls.map((w) => {
    const o = wallAlong(w.a, w.b), a = toPlan(w.a, mm), b = toPlan(w.b, mm), t = Math.max(T_MIN, r10(w.t * mm));
    if (o === "H") { const y = r10((a.y + b.y) / 2); return { o, a: { x: r10(a.x), y }, b: { x: r10(b.x), y }, t }; }
    if (o === "V") { const x = r10((a.x + b.x) / 2); return { o, a: { x, y: r10(a.y) }, b: { x, y: r10(b.y) }, t }; }
    return { o, a: { x: r10(a.x), y: r10(a.y) }, b: { x: r10(b.x), y: r10(b.y) }, t };
  });
  for (const w of W) {
    if (!w.o) continue;
    const along = w.o === "H" ? "x" : "y", across = w.o === "H" ? "y" : "x";
    for (const e of [w.a, w.b]) {
      let to: number | null = null, bd = Infinity;
      for (const q of W) {
        if (q === w || !q.o || q.o === w.o) continue;
        const d = Math.abs(q.a[along] - e[along]), lo = Math.min(q.a[across], q.b[across]), hi = Math.max(q.a[across], q.b[across]);
        const play = q.t / 2 + w.t / 2 + 100;
        if (d <= q.t / 2 + 100 && w.a[across] >= lo - play && w.a[across] <= hi + play && d < bd) { bd = d; to = q.a[along]; }
      }
      if (to !== null) e[along] = to;
    }
  }
  return W.map(({ a, b, t }) => ({ a, b, t })).filter((w) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) >= 150);
}

/** The drawing the tracing makes, as if an architect had drawn it. Null without a scale. */
export function tracedDrawing(s: Pick<ScanSource, "mm" | "walls" | "columns">): ParsedDrawing | null {
  if (!s.mm) return null;
  const segments: Segment[] = [], walls = planWalls(s.walls, s.mm);
  const line = (a: Pt, b: Pt, layer: string) => segments.push({ a, b, layer });
  for (const w of walls) {
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), ux = (w.b.x - w.a.x) / L, uy = (w.b.y - w.a.y) / L, h = w.t / 2;
    // at a corner the faces run on to the other wall's far face, as they are drawn
    const run = (e: Pt) => Math.max(0, ...walls.filter((q) => q !== w && Math.min(Math.hypot(q.a.x - e.x, q.a.y - e.y), Math.hypot(q.b.x - e.x, q.b.y - e.y)) < 20).map((q) => q.t / 2));
    const ra = run(w.a), rb = run(w.b);
    for (const k of [-h, h]) line({ x: w.a.x - ux * ra - uy * k, y: w.a.y - uy * ra + ux * k }, { x: w.b.x + ux * rb - uy * k, y: w.b.y + uy * rb + ux * k }, "WALL");
  }
  for (const c of s.columns) {
    const at = toPlan(c.at, s.mm), w = Math.max(200, Math.round((c.w * s.mm) / 50) * 50) / 2, h = Math.max(200, Math.round((c.h * s.mm) / 50) * 50) / 2, x = r10(at.x), y = r10(at.y);
    const q = [{ x: x - w, y: y - h }, { x: x + w, y: y - h }, { x: x + w, y: y + h }, { x: x - w, y: y + h }];
    q.forEach((p, i) => line(p, q[(i + 1) % 4], "COLUMN"));
  }
  if (!segments.length) return null;
  const xs = segments.flatMap((g) => [g.a.x, g.b.x]), ys = segments.flatMap((g) => [g.a.y, g.b.y]);
  return { segments, arcs: [], texts: [], layers: s.columns.length ? ["WALL", "COLUMN"] : ["WALL"], unitScale: 1, unitSource: "header", bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } }, wallLayersSet: true };
}

/** are most of these walls (by length) still there, moved by no more than `play`? */
function sameBuilding(was: TracedWall[], now: TracedWall[], play: number): boolean {
  const d = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y), len = (w: TracedWall) => d(w.a, w.b);
  const kept = (of: TracedWall[], at: TracedWall[]) => of.filter((w) => at.some((q) => Math.min(Math.max(d(w.a, q.a), d(w.b, q.b)), Math.max(d(w.a, q.b), d(w.b, q.a))) <= play)).reduce((s, w) => s + len(w), 0) / (of.reduce((s, w) => s + len(w), 0) || 1);
  return kept(was, now) >= 0.6 && kept(now, was) >= 0.6;
}

/** What the drawing screens need of the picture: where it lies on the plan, and its lines to catch. */
export interface Backdrop { href: string; x: number; y: number; w: number; h: number; lines: Segment[] }
export function backdropOf(s: ScanSource): Backdrop | null {
  const mm = s.mm;
  if (!mm) return null;
  return {
    href: s.href, x: 0, y: 0, w: s.w * mm, h: s.h * mm,
    // short ones are mostly lettering
    lines: s.lines.filter((l) => (l.hi - l.lo) * mm >= 300).map((l) => (l.o === "H" ? { a: { x: l.lo * mm, y: -l.c * mm }, b: { x: l.hi * mm, y: -l.c * mm }, layer: "SCAN" } : { a: { x: l.c * mm, y: -l.lo * mm }, b: { x: l.c * mm, y: -l.hi * mm }, layer: "SCAN" })),
  };
}

/**
 * The project a scan is, for the count of projects: the picture and the size of the building drawn on it. The picture
 * alone would let any number of buildings be drawn over one file. Once counted, a correction of the same walls stays
 * the same project.
 */
export const scanProjectKey = (s: Pick<ScanSource, "name" | "hash" | "counted" | "walls" | "mm">, d: ParsedDrawing): string =>
  s.counted && s.mm && Math.abs(s.mm / s.counted.mm - 1) < 0.1 && sameBuilding(s.counted.walls, s.walls, 600 / s.mm) ? s.counted.key : `${s.name.trim().toLowerCase().slice(0, 120)}|scan${s.hash}|${Math.round(((d.bounds.max.x - d.bounds.min.x) * (d.bounds.max.y - d.bounds.min.y)) / 1e6)}`;
