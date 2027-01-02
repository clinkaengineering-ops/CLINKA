// Many architects already draw the columns (layer COL / COLUMN / أعمدة). When
// they do, the structural proposal starts from them instead of guessing.
import type { ParsedDrawing, Pt, Segment } from "./types";
import { findDucts, findOpenings } from "./openings";
import { findLiftCars } from "./liftCar";
import { bowPoints, sweepOf } from "./dxfShapes";
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";
import { outlineColumnLayers } from "./columnOutlines";
import { clustersNear } from "./near";
import { detectWalls, distToWall, WALL_LAYER } from "./walls";
import type { Wall } from "./types";

export interface ArchColumn {
  at: Pt;
  /** size along X and along Y (mm) */
  w: number;
  h: number;
  /** circular column, diameter = w */
  round?: boolean;
  /**
   * The column is drawn turned: degrees from X to the side `w` is measured along, between −45 and 45
   * (anticlockwise positive). `w` and `h` are then its own sides, not the box round it.
   */
  angle?: number;
  /** its outline does not say that it is this rectangle: a side is missing, or it fills clearly less than its box (an L). Asked about. */
  odd?: "open" | "part";
}

/**
 * A closed shape whose sides run in two directions at right angles that are not X and Y: a rectangle drawn turned.
 * Its own sides and its angle — or null when it is along the axes (or not a rectangle at all). A real mosque: two
 * columns 25 × 41 and 25 × 68 cm turned 18° with the wall they stand in were read 47 × 36 and 73 × 45.
 */
export function turnedRect(g: Segment[]): { at: Pt; w: number; h: number; angle: number } | null {
  const sides = g.map((s) => ({ s, len: Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y), ang: (((Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x) * 180) / Math.PI) % 90 + 90) % 90 })).filter((x) => x.len >= 100);
  if (sides.length < 3) return null;
  const main = sides.reduce((p, q) => (q.len > p.len ? q : p));
  if (main.ang < 3 || main.ang > 87) return null; // along the axes
  const total = sides.reduce((s, x) => s + x.len, 0);
  const near = (a: number) => Math.min(Math.abs(a - main.ang), 90 - Math.abs(a - main.ang)) <= 4;
  if (sides.filter((x) => near(x.ang)).reduce((s, x) => s + x.len, 0) < 0.8 * total) return null;
  const angle = main.ang > 45 ? main.ang - 90 : main.ang;
  const r = (angle * Math.PI) / 180, ux = Math.cos(r), uy = Math.sin(r);
  let u0 = Infinity, u1 = -Infinity, n0 = Infinity, n1 = -Infinity;
  for (const { s } of sides) for (const p of [s.a, s.b]) {
    const u = p.x * ux + p.y * uy, n = -p.x * uy + p.y * ux;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); n0 = Math.min(n0, n); n1 = Math.max(n1, n);
  }
  const cu = (u0 + u1) / 2, cn = (n0 + n1) / 2;
  return { at: { x: cu * ux - cn * uy, y: cu * uy + cn * ux }, w: u1 - u0, h: n1 - n0, angle: Math.round(angle * 10) / 10 };
}

const COLUMN_LAYER = /(^|[-_ .])(col|cols|colm|column|columns|clmn)([-_ .]|$)|عمود|اعمدة|أعمدة/i;
const NOT_COLUMN = /text|txt|tag|dim|hatch|axis|grid|نص/i;

export function columnLayers(d: ParsedDrawing): string[] {
  return d.layers.filter((l) => COLUMN_LAYER.test(l) && !NOT_COLUMN.test(l));
}

/** Groups touching segments and keeps the small rectangles they form. */
const columnSized = (w: number, h: number) =>
  Math.min(w, h) >= 150 && Math.max(w, h) <= 2000 && Math.max(w, h) / Math.min(w, h) <= 6 && !(w > 1200 && h > 1200);

/**
 * A concrete wall drawn on the layer named for the columns: longer than a column, and a plain rectangle (P-166). A lift
 * shaft, a stair's core or a bent wall is not one: its box says nothing of its concrete.
 */
const longWall = (w: number, h: number) => {
  const thick = Math.min(w, h), long = Math.max(w, h);
  return thick >= 200 && thick <= 700 && long > 1200 && long <= 6000;
};
/** four corners and the area of their box: a rectangle, along the axes or (its own sides given) turned */
const fillsBox = (pts: Pt[], w: number, h: number) => {
  let a = 0;
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; a += (p.x - pts[0].x) * (q.y - pts[0].y) - (q.x - pts[0].x) * (p.y - pts[0].y); });
  return Math.abs(a / 2) > 0.95 * w * h;
};
/**
 * What a plain outline says against being the whole of its box (RD-06): "open" when an end of it meets no other side,
 * "part" when it closes on clearly less than the box round it. One of many lines (two columns touching, a hatch) is not judged.
 */
function oddOutline(g: Segment[], w: number, h: number): ArchColumn["odd"] {
  const sides = g.filter((s) => Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y) > 30);
  if (sides.length < 2 || sides.length > 8) return undefined;
  const near = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) < 30, ring: Pt[] = [sides[0].a, sides[0].b], rest = sides.slice(1);
  const ends = sides.flatMap((s, i) => [s.a, s.b].map((p) => ({ p, i })));
  const loose = ends.filter(({ p, i }) => !ends.some((o) => o.i !== i && near(o.p, p)));
  if (loose.length) return sides.length <= 3 ? "open" : undefined;
  while (rest.length) {
    const end = ring[ring.length - 1], i = rest.findIndex((s) => near(s.a, end) || near(s.b, end));
    if (i < 0) return undefined;
    const [s] = rest.splice(i, 1);
    ring.push(near(s.a, end) ? s.b : s.a);
  }
  let a = 0;
  ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; a += (p.x - ring[0].x) * (q.y - ring[0].y) - (q.x - ring[0].x) * (p.y - ring[0].y); });
  return Math.abs(a / 2) < 0.85 * w * h ? "part" : undefined;
}

/** the corners of an outline drawn as separate sides, one after the other; null when they do not make one ring of four */
function ringOf(g: Segment[]): Pt[] | null {
  const same = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) < 30, rest = [...g], ring = [g[0].a, g[0].b];
  rest.shift();
  while (rest.length) {
    const end = ring[ring.length - 1], i = rest.findIndex((s) => same(s.a, end) || same(s.b, end));
    if (i < 0) return null;
    const [s] = rest.splice(i, 1);
    ring.push(same(s.a, end) ? s.b : s.a);
  }
  // closed: three sides alone are a window beside a column, or a step
  if (!same(ring[0], ring[ring.length - 1])) return null;
  ring.pop();
  return ring.length === 4 ? ring : null;
}

/** the outer sides of a shape filled in pieces: a side two pieces share (a rectangle filled as two triangles) is inside it */
function outerSides(rings: Pt[][]): Segment[] {
  const key = (p: Pt) => `${Math.round(p.x / 5)},${Math.round(p.y / 5)}`, by = new Map<string, Segment[]>();
  for (const r of rings) r.forEach((a, i) => {
    const b = r[(i + 1) % r.length], k = [key(a), key(b)].sort().join("|");
    by.set(k, [...(by.get(k) ?? []), { a, b, layer: "" }]);
  });
  return [...by.values()].filter((s) => s.length === 1).flat();
}

/** mm, centre to centre: filled shapes nearer than this to one another, away from the walls, are no columns */
const CROWDED = 800;
/** Layers whose filled shapes can never be columns, whatever their size. */
const NOT_COLUMN_FILL = /text|txt|tag|dim|hatch|axis|grid|furn|fern|fixt|sanit|stair|title|frame|border|نص|اثاث|أثاث/i;

/**
 * Columns drawn as filled shapes (SOLID). Many Egyptian architects draw them
 * this way on a layer named only "1" or "D", so a layer counts when most of its
 * filled shapes are column-sized — not only when its name says "column".
 */
function fillColumns(d: ParsedDrawing, colLayers: Set<string>, asBefore = false, corner = false): ArchColumn[] {
  const fills = d.fills ?? [];
  if (!fills.length) return [];
  // two triangles (or a shape cut in pieces) make one column: merge touching boxes per layer
  type Box = { x0: number; y0: number; x1: number; y1: number; rings: Pt[][] };
  const boxes = new Map<string, Box[]>();
  for (const f of fills) {
    if (NOT_COLUMN_FILL.test(f.layer)) continue;
    const b: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, rings: [f.pts] };
    for (const p of f.pts) { b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y); }
    const list = boxes.get(f.layer) ?? [];
    const touch = list.find((o) => b.x0 <= o.x1 + 20 && b.x1 >= o.x0 - 20 && b.y0 <= o.y1 + 20 && b.y1 >= o.y0 - 20);
    if (touch) {
      touch.x0 = Math.min(touch.x0, b.x0); touch.y0 = Math.min(touch.y0, b.y0);
      touch.x1 = Math.max(touch.x1, b.x1); touch.y1 = Math.max(touch.y1, b.y1);
      touch.rings.push(f.pts);
    } else list.push(b);
    boxes.set(f.layer, list);
  }
  const wallBox = (b: Box) => !asBefore && b.rings.length === 1 && longWall(b.x1 - b.x0, b.y1 - b.y0) && fillsBox(b.rings[0], b.x1 - b.x0, b.y1 - b.y0);
  const toColumn = (b: Box): ArchColumn => {
    // one outline that fills the whole box says it alone (drawn twice, its own sides would look shared); else the pieces together
    const span = (r: Pt[], k: "x" | "y") => Math.max(...r.map((p) => p[k])) - Math.min(...r.map((p) => p[k]));
    const whole = b.rings.find((r) => span(r, "x") >= b.x1 - b.x0 - 30 && span(r, "y") >= b.y1 - b.y0 - 30);
    const t = (whole && turnedRect(outerSides([whole]))) ?? turnedRect(outerSides(b.rings));
    return t && columnSized(t.w, t.h)
      ? { at: t.at, w: Math.round(t.w / 10) * 10, h: Math.round(t.h / 10) * 10, angle: t.angle }
      : { at: { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }, w: Math.round((b.x1 - b.x0) / 10) * 10, h: Math.round((b.y1 - b.y0) / 10) * 10 };
  };
  const out: ArchColumn[] = [];
  // a layer named "column" is trusted as it is
  for (const [layer, list] of boxes) {
    if (colLayers.has(layer)) out.push(...list.filter((b) => columnSized(b.x1 - b.x0, b.y1 - b.y0) || wallBox(b)).map(toColumn));
  }
  // otherwise the one layer that looks most like a column layout: enough shapes,
  // mostly column-sized, typically 18–45 cm thick (not kitchen counters or wall
  // pieces), and spread over the building rather than bunched in one corner
  const W = d.bounds.max.x - d.bounds.min.x, H = d.bounds.max.y - d.bounds.min.y;
  let best: Box[] = [], walls: Wall[] | null = null;
  // `corner`: standing in the walls, nearly all of them, they are columns though they fill one corner of a sheet that
  // shows more than one plan (P-166)
  const inWalls = (list: Box[]) => {
    const all = (walls ??= detectWalls(d));
    return list.filter((b) => { const p = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }; return all.some((w) => distToWall(p, w) <= w.thickness / 2 + 150); }).length >= 0.8 * list.length;
  };
  // Filled shapes of a column's size that are none (P-165): the plates behind the texts, when most have one (names, axes' letters: nothing
  // is written on a filled column), and shapes crowded together away from the walls — outside the building the marks of
  // the sections; inside it seats round a table, and then the layer is the furniture's.
  const notColumns = (list: Box[]): Box[] => {
    const mid = (b: Box): Pt => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
    const bare = list.filter((b) => !d.texts.some((t) => t.at.x >= b.x0 - 20 && t.at.x <= b.x1 + 20 && t.at.y >= b.y0 - 20 && t.at.y <= b.y1 + 20));
    const plain = bare.length <= 0.5 * list.length ? bare : list; // (a number written over a column or two says nothing of the layer)
    const crowd = plain.filter((b) => plain.some((o) => o !== b && Math.hypot(mid(o).x - mid(b).x, mid(o).y - mid(b).y) < CROWDED));
    if (crowd.length < 4) return plain;
    const all = (walls ??= detectWalls(d));
    if (!all.length) return plain;
    const free = crowd.filter((b) => all.every((w) => distToWall(mid(b), w) > w.thickness / 2 + 600));
    const ex = all.flatMap((w) => [w.a.x, w.b.x]), ey = all.flatMap((w) => [w.a.y, w.b.y]);
    const inside = free.filter((b) => { const p = mid(b); return p.x > Math.min(...ex) && p.x < Math.max(...ex) && p.y > Math.min(...ey) && p.y < Math.max(...ey); });
    if (inside.length >= 4 && inside.length >= 0.4 * plain.length) return [];
    return plain.filter((b) => !free.includes(b) || inside.includes(b));
  };
  for (const [layer, list] of boxes) {
    if (colLayers.has(layer)) continue;
    const sized = list.filter((b) => columnSized(b.x1 - b.x0, b.y1 - b.y0));
    const cols = asBefore ? sized : notColumns(sized);
    if (cols.length < 8 || cols.length < 0.4 * list.length) continue;
    const thick = cols.map((b) => Math.min(b.x1 - b.x0, b.y1 - b.y0)).sort((a, b) => a - b);
    const median = thick[Math.floor(thick.length / 2)];
    if (median < 180 || median > 450) continue;
    const xs = cols.map((b) => (b.x0 + b.x1) / 2), ys = cols.map((b) => (b.y0 + b.y1) / 2);
    if (Math.max(...xs) - Math.min(...xs) < 0.3 * W || Math.max(...ys) - Math.min(...ys) < 0.3 * H) {
      if (!corner || !inWalls(cols)) continue;
    }
    if (cols.length > best.length) best = cols;
  }
  out.push(...best.map(toColumn));
  return out;
}

/** fewer than this are not taken for the architect's columns (the page asks for as many) */
const ENOUGH = 4;

/** `asBefore`: as they were read before P-165 and P-166, for a project edited on that reading */
export function findArchColumns(d: ParsedDrawing, asBefore = false): ArchColumn[] {
  const named = columnLayers(d), read = columnsOn(d, new Set(named), asBefore);
  // the last resort, a layer named for them or not: filled ones in one corner of the sheet, where they stand in the walls
  const corner = () => { const c = asBefore ? [] : fillColumns(d, new Set(), false, true); return c.length >= ENOUGH ? c : read; };
  if (read.length >= ENOUGH) return read;
  if (named.length) return corner();
  // no layer named for them and no filled ones: the layer whose outlines are columns (columnOutlines.ts)
  const drawn = outlineColumnLayers(d);
  if (!drawn.length) return corner();
  const only = drawn.flatMap((l) => l.at), pure = drawn.filter((l) => l.pure).map((l) => l.layer), mixed = drawn.filter((l) => !l.pure).map((l) => l.layer);
  // (where other things are drawn on the layer too, its rectangles and round columns alone)
  const out = [...(pure.length ? columnsOn(d, new Set(pure)) : []), ...(mixed.length ? columnsOn(d, new Set(mixed)).filter((c) => c.round || only.some((p) => Math.hypot(p.x - c.at.x, p.y - c.at.y) < 100)) : [])];
  return out.filter((c, i) => !out.some((o, j) => j < i && Math.hypot(o.at.x - c.at.x, o.at.y - c.at.y) < 100));
}

function columnsOn(d: ParsedDrawing, layers: Set<string>, asBefore = false): ArchColumn[] {
  const segs = d.segments.filter((s) => layers.has(s.layer));
  // a column with rounded corners or a round end: its curved sides close its outline
  for (const a of d.arcs) if (a.side && layers.has(a.layer) && sweepOf(a) < 300) {
    const pts = bowPoints(a, 45);
    for (let k = 0; k + 1 < pts.length; k++) segs.push({ a: pts[k], b: pts[k + 1], layer: a.layer });
  }
  if (segs.length < 8) return fillColumns(d, layers, asBefore);

  // union-find over segments sharing an endpoint (ends within 10 mm, by distance and not by a fixed cell: P-327)
  const parent = segs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const corner = clustersNear(segs.flatMap((s) => [s.a, s.b]), 10);
  const owner = new Map<number, number>();
  segs.forEach((_, i) => {
    for (const k of [corner[2 * i], corner[2 * i + 1]]) {
      const o = owner.get(k);
      if (o === undefined) owner.set(k, i);
      else parent[find(i)] = find(o);
    }
  });
  const groups = new Map<number, Segment[]>();
  segs.forEach((s, i) => {
    const r = find(i);
    const g = groups.get(r) ?? [];
    g.push(s);
    groups.set(r, g);
  });

  const out: ArchColumn[] = [];
  for (const g of groups.values()) {
    if (g.length < 3) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of g) for (const p of [s.a, s.b]) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    // a rectangle drawn turned: its own sides and angle, not the box round it
    const turned = turnedRect(g);
    const w = turned ? turned.w : x1 - x0, h = turned ? turned.h : y1 - y0;
    const ring = !asBefore && g.length <= 5 && longWall(w, h) ? ringOf(g) : null, wall = !!ring && fillsBox(ring, w, h);
    if (!wall && (w < 150 || h < 150 || w > 2500 || h > 2500 || Math.max(w, h) / Math.min(w, h) > 8)) continue;
    // a big square on the column layer is an elevator shaft or light well, not a column
    if (w > 1200 && h > 1200) continue;
    const odd = asBefore || turned ? undefined : oddOutline(g, w, h);
    out.push({ at: turned ? turned.at : { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, w: Math.round(w / 10) * 10, h: Math.round(h / 10) * 10, ...(turned ? { angle: turned.angle } : {}), ...(odd ? { odd } : {}) });
  }
  // round columns: circles on the column layer (Ø 25–150 cm; over 1.0 m it is asked about: readingReview.ts)
  for (const a of d.arcs) {
    if (!layers.has(a.layer)) continue;
    let sw = (a.end - a.start) % 360;
    if (sw <= 0) sw += 360;
    if (sw < 300 || a.r < 125 || a.r > (asBefore ? 500 : 750)) continue;
    const dia = Math.round((2 * a.r) / 50) * 50;
    out.push({ at: { ...a.c }, w: dia, h: dia, round: true });
  }
  out.push(...fillColumns(d, layers, asBefore));
  // the same column drawn twice (outline + hatch border) → keep one
  return out.filter((c, i) => !out.some((o, j) => j < i && Math.hypot(o.at.x - c.at.x, o.at.y - c.at.y) < 100));
}

/**
 * Openings in the slab: big squares on the column layer (elevator shafts), and
 * every rectangle the architect crossed with its two diagonals (light wells,
 * shafts — the "X" of every plan, dashed or solid).
 */
export function findShafts(d: ParsedDrawing, asBefore = false): { at: Pt; w: number; h: number; kind: "shaft" | "well"; lift?: boolean; duct?: boolean }[] {
  // drawn on the column layer: an elevator shaft (its core walls carry the earthquake)
  const out: { at: Pt; w: number; h: number; kind: "shaft" | "well"; lift?: boolean; duct?: boolean }[] = findColumnLayerShafts(d).map((o) => ({ ...o, kind: "shaft" }));
  // crossed with an X: a light well, unless the architect wrote "elevator" in it
  const kc = fileUsesKeyCodedArabic(d.texts);
  const lift = /أسانسير|اسانسير|مصعد|elevator|lift/i;
  for (const o of findOpenings(d, asBefore)) {
    if (out.some((p) => Math.hypot(p.at.x - o.at.x, p.at.y - o.at.y) < 500)) continue;
    const named = d.texts.some((t) => Math.abs(t.at.x - o.at.x) < o.w / 2 + 300 && Math.abs(t.at.y - o.at.y) < o.h / 2 + 300 && lift.test(decodeArabic(t.text, kc)));
    out.push({ ...o, kind: named ? "shaft" : "well" });
  }
  // drawn by its car and counterweight alone: a hole in the floor, and no core walls (nothing says they are concrete)
  for (const o of findLiftCars(d)) if (!out.some((p) => Math.abs(p.at.x - o.at.x) < (p.w + o.w) / 2 && Math.abs(p.at.y - o.at.y) < (p.h + o.h) / 2)) out.push({ ...o, kind: "well", lift: true });
  // the pipes' ducts
  for (const o of findDucts(d, WALL_LAYER)) if (!out.some((p) => Math.abs(p.at.x - o.at.x) < (p.w + o.w) / 2 && Math.abs(p.at.y - o.at.y) < (p.h + o.h) / 2)) out.push({ ...o, kind: "well" });
  return out;
}

/**
 * The edge of a porch or a balcony on its own columns, drawn on their layer (P-177): with the columns taken away, a line
 * is left whose end meets neither another line nor a column. A shaft's outline closes, on itself or from column to column.
 */
function openPorch(lines: Segment[]): boolean {
  type Box = { min: Pt; max: Pt };
  const inside = (p: Pt, c: Box, by: number) => p.x >= c.min.x - by && p.x <= c.max.x + by && p.y >= c.min.y - by && p.y <= c.max.y + by;
  const same = (p: number, q: number) => Math.abs(p - q) <= 20, own: Box[] = [];
  const boxes = lines.map((s) => ({ min: { x: Math.min(s.a.x, s.b.x), y: Math.min(s.a.y, s.b.y) }, max: { x: Math.max(s.a.x, s.b.x), y: Math.max(s.a.y, s.b.y) } }));
  const upright = boxes.filter((b) => b.max.x - b.min.x <= 20);
  // a column: two level lines one over the other, and an upright one at each end of them
  const level = boxes.filter((b) => b.max.y - b.min.y <= 20 && b.max.x - b.min.x >= 150 && b.max.x - b.min.x <= 1500);
  for (const lo of level) for (const hi of level) {
    const h = hi.min.y - lo.min.y;
    if (h < 150 || h > 1500 || !same(lo.min.x, hi.min.x) || !same(lo.max.x, hi.max.x)) continue;
    const side = (x: number) => upright.some((u) => same(u.min.x, x) && same(u.min.y, lo.min.y) && same(u.max.y, hi.min.y));
    if (side(lo.min.x) && side(lo.max.x) && !own.some((c) => same(c.min.x, lo.min.x) && same(c.min.y, lo.min.y))) own.push({ min: lo.min, max: hi.max });
  }
  if (own.length < 2) return false;
  const rest = lines.filter((s) => !own.some((c) => inside(s.a, c, 20) && inside(s.b, c, 20)));
  const ends = rest.flatMap((s, k) => [s.a, s.b].map((p) => ({ p, k })));
  return ends.some(({ p, k }) => !own.some((c) => inside(p, c, 50)) && !rest.some((o, j) => j !== k && distToSegment(p, o) <= 50));
}
function distToSegment(p: Pt, s: Segment): number {
  const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, L2 = dx * dx + dy * dy, u = L2 ? Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / L2)) : 0;
  return Math.hypot(p.x - s.a.x - u * dx, p.y - s.a.y - u * dy);
}

function findColumnLayerShafts(d: ParsedDrawing): { at: Pt; w: number; h: number }[] {
  const layers = new Set(columnLayers(d));
  const segs = d.segments.filter((s) => layers.has(s.layer));
  const out: { at: Pt; w: number; h: number }[] = [];
  const done = new Set<number>();
  segs.forEach((s, i) => {
    if (done.has(i)) return;
    const before = new Set(done);
    // gather segments of a closed loop by bounding boxes touching this one
    const box = { x0: Math.min(s.a.x, s.b.x), y0: Math.min(s.a.y, s.b.y), x1: Math.max(s.a.x, s.b.x), y1: Math.max(s.a.y, s.b.y) };
    let grew = true;
    while (grew) {
      grew = false;
      segs.forEach((o, k) => {
        if (done.has(k)) return;
        const near = [o.a, o.b].some((p) => p.x >= box.x0 - 20 && p.x <= box.x1 + 20 && p.y >= box.y0 - 20 && p.y <= box.y1 + 20);
        if (!near) return;
        done.add(k);
        box.x0 = Math.min(box.x0, o.a.x, o.b.x); box.y0 = Math.min(box.y0, o.a.y, o.b.y);
        box.x1 = Math.max(box.x1, o.a.x, o.b.x); box.y1 = Math.max(box.y1, o.a.y, o.b.y);
        grew = true;
      });
    }
    const w = box.x1 - box.x0, h = box.y1 - box.y0;
    if (w > 1200 && h > 1200 && w < 6000 && h < 6000 && !openPorch(segs.filter((_, k) => done.has(k) && !before.has(k)))) out.push({ at: { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }, w, h });
  });
  // the two faces of one shaft's wall, drawn as two boxes one round the other, are one shaft: its inner face
  const size = (o: { w: number; h: number }) => o.w * o.h;
  return out.filter((o, i) => !out.some((p, j) => j !== i && Math.hypot(p.at.x - o.at.x, p.at.y - o.at.y) < 500 && Math.abs(p.w - o.w) < 1000 && Math.abs(p.h - o.h) < 1000 && (size(p) < size(o) || (size(p) === size(o) && j < i))));
}
