// The architect's columns drawn as outlines on a layer whose name does not say so: COLUM, COOL, CO, "7".
//
// A layer is the columns' when what is drawn on it is mostly closed rectangles of a column's size, enough of them,
// spread over the building, and standing in its walls. Seats, lamps, basins and tables' cells are the same small boxes,
// but they do not stand in the walls; a window does, but it is long, and its glass is drawn inside it. A box with a
// word, a ring or a table's cross in it is a tag: a room's number and finishes, an axis's name.
import { sweepOf } from "./dxfShapes";
import { clustersNear } from "./near";
import { detectWalls, distToWall } from "./walls";
import type { ParsedDrawing, Pt, Segment, Wall } from "./types";

/** fewer boxes than this say nothing; more lines than this on one layer are no column layout */
const MIN_BOXES = 8, MOST_LINES = 20_000;
/** a column's outline with its hatching */
const MOST_IN_BOX = 400;
/** the usual thickness of the layer's columns, mm */
const THICK = [180, 650];
/** at least this much of the layer's lines, and this many of its boxes in a wall */
const SHARE = 0.4, IN_WALLS = 0.5;
/** a hall's columns stand free: with this many boxes and next to nothing else on the layer, fewer in the walls will do */
const HALL = { boxes: 30, share: 0.85, inWalls: 0.2, thick: 450 };
/** the boxes reach over this much of the building, each way */
const SPREAD = 0.4;
/** …or over this much, when nearly all of them stand in walls: the walls read may go round the whole plot */
const IN_PLOT = { spread: 0.25, inWalls: 0.9 };

interface OutlineBox { x: number; y: number; a: number; b: number; crossed: boolean; len: number }

const lengthOf = (s: Segment) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
const median = (v: number[]) => [...v].sort((p, q) => p - q)[v.length >> 1];

/** Lines that touch end to end (20 mm), as groups. */
function touching(segs: Segment[]): Segment[][] {
  const up = segs.map((_, i) => i), find = (i: number): number => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; }, owner = new Map<number, number>();
  // (ends within 10 mm, by distance and not by a fixed cell: P-327)
  const corner = clustersNear(segs.flatMap((s) => [s.a, s.b]), 10);
  segs.forEach((_, i) => {
    for (const k of [corner[2 * i], corner[2 * i + 1]]) {
      const o = owner.get(k);
      if (o === undefined) owner.set(k, i); else up[find(i)] = find(o);
    }
  });
  const by = new Map<number, Segment[]>();
  segs.forEach((s, i) => { const r = find(i), g = by.get(r); if (g) g.push(s); else by.set(r, [s]); });
  return [...by.values()];
}

/** A closed rectangle of a column's size, along the axes or turned: all four of its sides are drawn. */
function outlineBox(g: Segment[]): OutlineBox | null {
  if (g.length < 3 || g.length > MOST_IN_BOX) return null;
  const main = g.reduce((p, q) => (lengthOf(q) > lengthOf(p) ? q : p)), t = Math.atan2(main.b.y - main.a.y, main.b.x - main.a.x), c = Math.cos(t), s = Math.sin(t);
  const pts = g.map((l) => [l.a, l.b].map((p) => ({ u: p.x * c + p.y * s, v: -p.x * s + p.y * c })));
  const us = pts.flat().map((p) => p.u), vs = pts.flat().map((p) => p.v), u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  const w = u1 - u0, h = v1 - v0, a = Math.min(w, h), b = Math.max(w, h);
  if (a < 150 || a > 1200 || b > 2000 || b > 6 * a) return null;
  const side = [0, 0, 0, 0];
  let inside = 0;
  for (const [p, q] of pts) {
    const at = [[p.v, q.v, v0], [p.v, q.v, v1], [p.u, q.u, u0], [p.u, q.u, u1]].findIndex(([m, n, e]) => Math.abs(m - e) < 15 && Math.abs(n - e) < 15);
    // (a line inside along the sides is a window's glass; hatching and a cross run at an angle)
    if (at < 0) { if (Math.min(Math.abs(p.u - q.u), Math.abs(p.v - q.v)) < 15) inside++; } else side[at] += at < 2 ? Math.abs(p.u - q.u) : Math.abs(p.v - q.v);
  }
  if (side[0] < 0.9 * w || side[1] < 0.9 * w || side[2] < 0.9 * h || side[3] < 0.9 * h) return null;
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  return { x: cu * c - cv * s, y: cu * s + cv * c, a, b, crossed: inside > 0, len: g.reduce((n, l) => n + lengthOf(l), 0) };
}

/** Do these stand round those, mostly outside them? The posts of a plot's fence, round the building's columns. */
function runsRound(posts: Pt[], inner: Pt[]): boolean {
  const box = (l: Pt[], m: number) => ({ x0: Math.min(...l.map((p) => p.x)) - m, x1: Math.max(...l.map((p) => p.x)) + m, y0: Math.min(...l.map((p) => p.y)) - m, y1: Math.max(...l.map((p) => p.y)) + m });
  const i = box(inner, 1000), o = box(posts, 0);
  if (o.x0 > i.x0 || o.x1 < i.x1 || o.y0 > i.y0 || o.y1 < i.y1) return false;
  return posts.filter((p) => p.x < i.x0 || p.x > i.x1 || p.y < i.y0 || p.y > i.y1).length >= 0.6 * posts.length;
}

/** a layer that holds next to nothing but columns: every closed shape on it is one */
const PURE = 0.85;

export interface OutlineLayer {
  layer: string;
  /** where its columns stand */
  at: Pt[];
  /** next to nothing else is drawn on it */
  pure: boolean;
}

/** The layers that hold the columns' outlines, by what is drawn on them. */
export function outlineColumnLayers(d: ParsedDrawing): OutlineLayer[] {
  const by = new Map<string, Segment[]>(), arcs = new Map<string, number>();
  for (const s of d.segments) { const l = by.get(s.layer); if (l) l.push(s); else by.set(s.layer, [s]); }
  // (round columns are no reason to doubt a layer; other curves are)
  for (const a of d.arcs) if (sweepOf(a) < 300 || a.r < 125 || a.r > 500) arcs.set(a.layer, (arcs.get(a.layer) ?? 0) + 1);
  const out: OutlineLayer[] = [], rings = d.arcs.filter((a) => sweepOf(a) >= 300);
  const tag = (b: OutlineBox) =>
    d.texts.some((t) => Math.abs(t.at.x - b.x) <= b.b / 2 && Math.abs(t.at.y - b.y) <= b.b / 2) || rings.some((r) => r.r >= 0.25 * b.a && r.r <= b.b && Math.hypot(r.c.x - b.x, r.c.y - b.y) < 50);
  for (const [layer, segs] of by) {
    if (segs.length < 3 * MIN_BOXES || segs.length > MOST_LINES) continue;
    const all = touching(segs).map(outlineBox).filter((b) => b !== null);
    const boxes = all.filter((b, i) => !all.some((o, j) => j < i && Math.hypot(o.x - b.x, o.y - b.y) < 100));
    if (boxes.length < MIN_BOXES || (arcs.get(layer) ?? 0) > boxes.length) continue;
    const share = all.reduce((n, b) => n + b.len, 0) / segs.reduce((n, s) => n + lengthOf(s), 0);
    if (share < SHARE) continue;
    const thick = median(boxes.map((b) => b.a));
    if (thick < THICK[0] || thick > THICK[1] || median(boxes.map((b) => b.b / b.a)) > 4 || boxes.filter((b) => b.crossed).length > 0.5 * boxes.length) continue;
    // (a table of four cells: its two inner lines meet the sides' middles)
    const table = (b: OutlineBox) => segs.filter((s) => Math.hypot((s.a.x + s.b.x) / 2 - b.x, (s.a.y + s.b.y) / 2 - b.y) < 0.15 * b.a && lengthOf(s) >= 0.8 * b.a && lengthOf(s) <= b.b + 20).length === 2;
    if (boxes.filter((b) => tag(b) || table(b)).length > 0.5 * boxes.length) continue;
    // the walls the other layers draw: a row of seats is two lines like a wall's, and would stand in itself
    const walls: Wall[] = detectWalls({ ...d, segments: d.segments.filter((s) => s.layer !== layer) });
    if (!walls.length) continue;
    const reach = (at: number[], over: number[]) => (Math.max(...at) - Math.min(...at)) / (Math.max(...over) - Math.min(...over) || 1);
    const spread = Math.min(reach(boxes.map((b) => b.x), walls.flatMap((w) => [w.a.x, w.b.x])), reach(boxes.map((b) => b.y), walls.flatMap((w) => [w.a.y, w.b.y])));
    const standing = boxes.filter((b) => walls.some((w) => distToWall({ x: b.x, y: b.y }, w) <= w.thickness / 2 + b.b / 2 + 30)).length; // (at a wall's end or corner too)
    const hall = boxes.length >= HALL.boxes && share >= HALL.share && thick <= HALL.thick;
    if (spread < (standing >= IN_PLOT.inWalls * boxes.length ? IN_PLOT.spread : SPREAD)) continue;
    if (standing >= (hall ? HALL.inWalls : IN_WALLS) * boxes.length) out.push({ layer, at: boxes.map((b) => ({ x: b.x, y: b.y })), pure: share >= PURE });
  }
  return out.filter((l) => !out.some((o) => o !== l && runsRound(l.at, o.at)));
}
