// Finds walls (pairs of parallel lines) and doors (swing arcs) in a plan.
import type { Arc, ParsedDrawing, Pt, Segment, Wall } from "./types";
import { bubbleAxes, dimensionLines, frameLines } from "./paperLines";

export const WALL_LAYER = /wall|wal|woll|mur|جدار|حائط|حوائط|a-wall|brick|block/i;
export const IGNORE_LAYER =
  /furn|fixt|equip|dim|text|txt|anno|hatch|pattern|fram|rft|rebar|reinf|stirrup|symbol|paper|table|جداول|جدول|كانات|تسليح|(^|[-_ .])(i?tab|hat|ax\d*)([-_ .]|$)|door|window|wind|glaz|grid|axis|axes|محور|tree|land|plant|stair|elev|section|title|frame|border|defpoints|car|sanit|kitchen|bath|toilet|ceil|light|elec|plumb|hvac|mech|furniture|اثاث|أثاث|ابعاد|أبعاد|نص/i;

export interface Door {
  c: Pt;
  r: number;
}

const ANGLE_TOL = (3 * Math.PI) / 180;
const MIN_WALL = 60; // mm
const MAX_WALL = 450; // mm
const MIN_OVERLAP = 300; // mm
const EPS = 1e-6;
const fine = (v: number) => Math.round(v * 1000) / 1000;

type Axis = "H" | "V";
interface AxSeg {
  // for H: c = y, lo/hi = x range; for V: c = x, lo/hi = y range
  c: number;
  lo: number;
  hi: number;
  /** the drawn line it came from */
  s?: Segment;
}

function classify(s: Segment): { axis: Axis; seg: AxSeg } | null {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 150) return null;
  const ang = Math.atan2(Math.abs(dy), Math.abs(dx));
  if (ang < ANGLE_TOL) {
    return { axis: "H", seg: { c: fine((s.a.y + s.b.y) / 2), lo: fine(Math.min(s.a.x, s.b.x)), hi: fine(Math.max(s.a.x, s.b.x)), s } };
  }
  if (Math.PI / 2 - ang < ANGLE_TOL) {
    return { axis: "V", seg: { c: fine((s.a.x + s.b.x) / 2), lo: fine(Math.min(s.a.y, s.b.y)), hi: fine(Math.max(s.a.y, s.b.y)), s } };
  }
  return null;
}

/** Segments that are likely to be wall faces. */
/**
 * A line the engineer said is not a wall (readingReview.ts) keeps its layer's name behind this: every reader of walls
 * passes it over, and a reader of something else — a stair's treads — still finds it.
 */
export const NOT_WALL = "clinka-not-wall:";
/** A wall the engineer added (readingReview.ts): its two faces, on a layer of this name. Read as a wall, whatever the rest is taken for. */
export const SAID_WALL = "clinka-said-wall:";
const isSaid = (s: Segment) => s.layer.startsWith(SAID_WALL);
const PLAIN = new WeakMap<ParsedDrawing, { d: ParsedDrawing; said: Segment[] }>();
/** the drawing as the readers of walls see it, and apart from it the walls the engineer added */
function apart(d0: ParsedDrawing): { d: ParsedDrawing; said: Segment[] } {
  const d = forWalls(d0);
  let q = PLAIN.get(d);
  if (!q) { const said = d.segments.filter(isSaid); q = said.length ? { d: { ...d, segments: d.segments.filter((s) => !isSaid(s)) }, said } : { d, said }; PLAIN.set(d, q); }
  return q;
}
const WITHOUT = new WeakMap<ParsedDrawing, ParsedDrawing>();
/** the drawing as the readers of walls see it (the same one when nothing was said) */
export function forWalls(d: ParsedDrawing): ParsedDrawing {
  let q = WITHOUT.get(d);
  if (!q) {
    const dims = wallReading.dimensionRule ? dimensionLines(d.segments, (s) => WALL_LAYER.test(s.layer)) : new Set<Segment>();
    q = dims.size || d.segments.some((s) => s.layer.startsWith(NOT_WALL)) ? { ...d, segments: d.segments.filter((s) => !s.layer.startsWith(NOT_WALL) && (isSaid(s) || !dims.has(s))) } : d;
    WITHOUT.set(d, q);
    if (q !== d) WITHOUT.set(q, q);
  }
  return q;
}

export function wallCandidateSegments(d0: ParsedDrawing): Segment[] {
  const { d } = apart(d0);
  const byWallLayer = d.segments.filter((s) => WALL_LAYER.test(s.layer) && !/curtain/i.test(s.layer));
  // the engineer said which layers are the walls: those, and nothing else
  if (d.wallLayersSet && byWallLayer.length) return byWallLayer;
  const known = BY_CONTENT.get(d);
  if (known) return known;
  const others = d.segments.filter((s) => !IGNORE_LAYER.test(s.layer));
  // A layer named "WALL" is usually right — but some architects keep the sheet
  // border or the plot line there and draw the real walls on a layer called "2".
  // Trust the name only when it gives a fair share of the walls the drawing has.
  if (byWallLayer.length >= 8 && pairedLength(byWallLayer) >= 0.3 * pairedLength(others)) {
    if (!wallReading.byContent || !wallReading.completeNamed) return byWallLayer;
    // …and when the walls are split between the named layer and another ("WALLS"
    // with a third of them, the rest on a layer named after the draughtsman), the
    // other layers that hold walls complete it — taken only when they add a third
    // or more to what the named layer pairs up by itself.
    const names = new Set(byWallLayer.map((s) => s.layer));
    const joined = wallLayersByContent(d, others, names);
    const out = pairedLength(joined) >= 1.3 * pairedLength(byWallLayer) ? joined : byWallLayer;
    BY_CONTENT.set(d, out);
    return out;
  }
  const picked = wallReading.byContent ? wallLayersByContent(d, others) : others;
  BY_CONTENT.set(d, picked);
  return picked;
}

const BY_CONTENT = new WeakMap<ParsedDrawing, Segment[]>();
/** a layer with this share of the best wall layer's paired length holds walls too */
const WALL_LAYER_SHARE = 0.2;
/** a layer nobody calls walls is still the walls when it holds this share of all the paired length */
const MOST_OF_THE_PAIRS = 0.7;
/** a layer completes the walls when this share of its own length pairs up with them */
const COMPLETES = 0.4;
/** for measuring against the reading as it was: off = every layer not left out by its name */
export const wallReading: {
  byContent: boolean;
  frameRule: boolean;
  /** the sheet's frame and the axes left out by their geometry where the layers tell nothing (paperLines.ts) */
  paperRule: boolean;
  /** dimension lines drawn as plain lines left out by their ticks and arrowheads (paperLines.ts) */
  dimensionRule: boolean;
  /** the layer that holds nearly all the pairs is the walls, when no layer is sure to be */
  mostRule: boolean;
  /** a wall whose inner face is broken by the walls that meet it is read along all its pieces (pairUp) */
  brokenFaces: boolean;
  completeNamed: boolean;
  /** a wall between columns whose two faces are on different layers is read by the columns' own faces (betweenColumns) */
  betweenColumns: boolean;
  /**
   * The platform's own layer model (readingModel.ts sets it): what it takes every
   * layer of a drawing for. Null: the hand rules alone, as before the model.
   */
  judge: ((d: ParsedDrawing) => Map<string, { role: string; sure: number; wall: number }>) | null;
  /**
   * wall: the model calls a layer walls from this share of its votes; notWall: and
   * "not walls" when this sure of another role; shareNeeds: a layer the model does
   * not call walls is still taken for its share of the pairs only with this much
   * of the votes for walls.
   */
  model: { wall: number; notWall: number; shareNeeds: number };
  /**
   * The platform's own wall-line model (readingModel.ts sets it): for every straight
   * line of a drawing, how far it takes it for the face of a wall, 0…1. Null: none.
   */
  lines: ((d: ParsedDrawing) => Map<Segment, number>) | null;
  /**
   * from: a line is kept as a wall face from this share of the votes; picked: the
   * model also sifts the layers picked by their content (not only a drawing whose
   * layers tell nothing apart); clean: when this share of the double lines stays,
   * the drawing needs no sifting and is read whole; least: under this share the
   * model has cut too deep to be believed.
   */
  line: { from: number; picked: boolean; clean: number; least: number };
  /**
   * The platform's own wall-pair model (readingModel.ts sets it): for every line
   * that pairs up with another a wall's thickness away, how far the best such pair
   * is taken for a wall, 0…1 (`line`), and the same for each pair by itself, from
   * its lower line to its upper (`pair`). Where it is set it is heard in place of `lines`.
   */
  pairs: ((d: ParsedDrawing) => { line: Map<Segment, number>; pair: Map<Segment, Map<Segment, number>> }) | null;
  /** from: a pair is kept as a wall from this share of the votes */
  pair: { from: number };
} = { byContent: true, frameRule: true, paperRule: true, dimensionRule: true, mostRule: true, brokenFaces: true, completeNamed: true, betweenColumns: true, judge: null, model: { wall: 0.35, notWall: 0.45, shareNeeds: 0.2 }, lines: null, line: { from: 0.5, picked: false, clean: 0.85, least: 0.2 }, pairs: null, pair: { from: 0.6 } };
// (measured on 154 real plans with every layer merged into one, each read by a model that never saw it: 36 % of
// the floors within 15 % of the walls read from the named layer, median 1.16 times; without the model 3 %, 2.5 times.
// Sifting the layers picked by content as well cut the plans with many unnamed layers from 84 % to 61 %: left off.
// Sharing a line's vote with the line beside it, or lifting it by that line's, gave less too.
// The wall-pair model on top, at 0.6: 40 % of the floors, median 1.07 times; by length, 79 % of the named walls
// found and 68 % of what is read lying on a named wall (the line model alone: 78 % and 65 %; no model: 88 % and
// 40 %). At 0.5 it read a quarter too many (29 %), at 0.7 it lost walls. Judging each pair a second time with
// what was said of the pairs it meets and of its thickness across the drawing changed nothing (86 % of the pairs
// right either way): left out. Without the line model's votes it was right about 83 % of the pairs, not 86 %.)

/**
 * Of these lines, the ones the models take for wall faces — the wall-pair model
 * where there is one, else the wall-line model. Where the
 * layers cannot tell walls from the rest — a plan kept on one layer, furniture
 * drawn on the walls' layer — every double line reads as a wall; the model has
 * seen what a wall's face looks like on thousands of real plans.
 */
/** the lines sifted by the wall-pair model, with the share of votes asked of a pair: walls are then made of the pairs it took */
const SIFTED = new WeakMap<Segment[], number>();

/** the lines without the sheet's frame, its title panel and the axes — unless hardly anything would be left to read */
function withoutPaper(d: ParsedDrawing, segs: Segment[]): Segment[] {
  if (!wallReading.paperRule) return segs;
  const paper = new Set([...frameLines(d), ...bubbleAxes(d, segs)]);
  if (!paper.size) return segs;
  const rest = segs.filter((s) => !paper.has(s));
  return pairedLength(rest) >= 0.1 * pairedLength(segs) ? rest : segs;
}

function wallLinesOnly(d: ParsedDrawing, all0: Segment[]): Segment[] {
  const segs = withoutPaper(d, all0);
  const votes = wallReading.pairs ? wallReading.pairs(d).line : wallReading.lines ? wallReading.lines(d) : null;
  if (!votes) return segs;
  const all = pairedLength(segs);
  if (all <= 0) return segs;
  const L = wallReading.line, first = wallReading.pairs ? wallReading.pair.from : L.from;
  // the model is one in five times wrong about a line: it sifts only where there is much to sift, and when it
  // would leave under a fifth of the double lines it is asked again, less strictly — then not heard at all
  for (const from of [first, first - 0.15]) {
    const kept = segs.filter((s) => { const v = votes.get(s); return v === undefined || v >= from; });
    const share = pairedLength(kept) / all;
    if (share >= L.clean) return segs; // a clean drawing: nearly every double line is a wall
    if (share >= L.least) {
      if (wallReading.pairs) SIFTED.set(kept, from);
      return kept;
    }
  }
  return segs;
}
// (measured with every layer name hidden, each file read by a model that never saw it: these three give 84 %
// of the floors within 15 % of the walls read from the named layer; 0.5 / 0.6 / 0 gave 67 %, the hand rules 60 %)
/** layers that are not walls by their name, whatever pairs they hold: never added to a named wall layer */
const NOT_WALL_NAME = /col|عمود|اعمدة|أعمدة|stair|step|سلم|درج|beam|كمر|foot|قاعد|slab|بلاط|open/i;

/** the share of the lines that sit in a pattern: four or more parallel lines beside them within a metre */
export function patternShare(segs: Segment[]): number {
  const sample = segs.length > 1500 ? segs.filter((_, i) => i % Math.ceil(segs.length / 1500) === 0) : segs;
  const lines = sample.map((s) => {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, len = Math.hypot(dx, dy) || 1;
    let ang = Math.atan2(dy, dx);
    if (ang < 0) ang += Math.PI;
    const ux = dx / len, uy = dy / len;
    return { k: Math.round((ang * 180) / Math.PI) % 180, nx: -uy, ny: ux, len: Math.hypot(dx, dy), ux, uy, s };
  });
  const buckets = new Map<number, number[]>();
  lines.forEach((l, i) => buckets.set(l.k, [...(buckets.get(l.k) ?? []), i]));
  let inPattern = 0;
  for (const [k, idx] of buckets) {
    const near = [...idx, ...(buckets.get((k + 1) % 180) ?? []), ...(buckets.get((k + 179) % 180) ?? [])];
    for (const i of idx) {
      const A = lines[i];
      let beside = 0;
      for (const j of near) {
        if (j === i) continue;
        const B = lines[j];
        // measured from A's own start, so the answer does not hang on where the drawing sits (P-327)
        const ax = B.s.a.x - A.s.a.x, ay = B.s.a.y - A.s.a.y, bx = B.s.b.x - A.s.a.x, by = B.s.b.y - A.s.a.y;
        const gap = Math.abs(ax * A.nx + ay * A.ny);
        if (gap < 20 - EPS || gap > 1000 + EPS) continue;
        const b0 = ax * A.ux + ay * A.uy, b1 = bx * A.ux + by * A.uy;
        if (Math.min(A.len, Math.max(b0, b1)) - Math.max(0, Math.min(b0, b1)) < 100 - EPS) continue;
        if (++beside >= 4) break;
      }
      if (beside >= 4) inPattern++;
    }
  }
  return lines.length ? inPattern / lines.length : 0;
}

/**
 * The wall layers of a drawing whose layer names do not say which they are.
 *
 * Walls sit on one layer or a few, drawn as pairs of faces; the rest of a plan
 * (furniture in double lines, dimension ticks, hatches, axes, stairs) pairs up
 * here and there too, and read all together it gave nearly twice the walls the
 * drawing has (measured on 275 real plans whose wall layer is named, with the
 * names hidden). So: layers that are plainly something else are left out —
 * mostly texts, a dense pattern, a few lone lines across the drawing, mostly
 * curves — and of the rest, those holding a fair share of the best layer's
 * paired length are the walls. A drawing kept on one layer stays whole.
 */
function wallLayersByContent(d: ParsedDrawing, segs: Segment[], named?: Set<string>): Segment[] {
  const by = new Map<string, Segment[]>();
  for (const s of segs) {
    const list = by.get(s.layer);
    if (list) list.push(s);
    else by.set(s.layer, [s]);
  }
  if (by.size < 2) return named ? segs : wallLinesOnly(d, segs);
  const arcs = new Map<string, number>(), texts = new Map<string, number>();
  for (const a of d.arcs) arcs.set(a.layer, (arcs.get(a.layer) ?? 0) + 1);
  for (const t of d.texts) texts.set(t.layer, (texts.get(t.layer) ?? 0) + 1);
  const extent = Math.max(d.bounds.max.x - d.bounds.min.x, d.bounds.max.y - d.bounds.min.y);
  // The sheet's frame is drawn as a double border: on its own layer it pairs up
  // into more "wall" than the building has (240 m against 40 m on a real plan).
  // The frame is the layer whose pairs are mostly lines half the drawing long,
  // which encloses everything else drawn — dimensions and texts too, which stand
  // outside a building's outer walls — and beside which other layers pair up as well.
  const long = (s: Segment) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) >= 0.5 * extent;
  const box = (list: Segment[]) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of list) for (const p of [s.a, s.b]) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
    return { x0, y0, x1, y1 };
  };
  const all = [...by].map(([name, list]) => ({ name, list, paired: pairedLength(list) }));
  const pairedAll = all.reduce((s, l) => s + l.paired, 0);
  const stats = all.filter((l) => {
    if (named?.has(l.name)) return true;
    if (!wallReading.frameRule || l.paired <= 0 || !l.list.some(long)) return true;
    if (pairedLength(l.list.filter(long)) < 0.6 * l.paired) return true;
    if (pairedAll - l.paired < 0.1 * l.paired) return true; // nothing else pairs: these are the walls
    const b = box(l.list), tol = 0.01 * extent;
    const inside = (x: number, y: number) => x >= b.x0 - tol && x <= b.x1 + tol && y >= b.y0 - tol && y <= b.y1 + tol;
    // (a few stray lines outside the frame are usual: 2 % of the drawing may lie out)
    let out = 0, count = 0;
    for (const s of d.segments) {
      if (s.layer === l.name) continue;
      count++;
      if (!inside(s.a.x, s.a.y) || !inside(s.b.x, s.b.y)) out++;
    }
    for (const t of d.texts) {
      count++;
      if (!inside(t.at.x, t.at.y)) out++;
    }
    return out > 0.02 * count; // not enclosing: not the frame
  });
  const total = stats.reduce((s, l) => s + l.paired, 0);
  if (total <= 0) return named ? segs : wallLinesOnly(d, segs);
  // the model's reading of every layer, where there is a model
  const verdicts = wallReading.judge ? wallReading.judge(d) : null;
  const M = wallReading.model;
  const saysWall = (name: string) => (verdicts?.get(name)?.wall ?? 0) >= M.wall;
  /** without a verdict (no model, or a scrap of a layer) the share of the pairs decides alone */
  const mayBeWall = (name: string) => { const x = verdicts?.get(name); return !x || x.wall >= M.shareNeeds; };
  const keep: typeof stats = [];
  for (const l of stats) {
    const n = l.list.length;
    const v = verdicts?.get(l.name);
    if (named) {
      if (named.has(l.name)) { keep.push(l); continue; }
      if (NOT_WALL_NAME.test(l.name)) continue;
    }
    // most of the drawing's walls are here: whatever else is on it, it stays. (A wall
    // layer drawn with its plaster lines looks like a pattern: leaving it out, as was
    // tried, cut the files read right from 60 % to 50 %.)
    if (l.paired >= 0.5 * total) { keep.push(l); continue; }
    // the model has seen thousands of real layers: sure it is walls, it stays; sure it is something else, it goes
    if (v && v.wall >= M.wall) { keep.push(l); continue; }
    if (v && v.role !== "wall" && v.sure >= M.notWall && v.wall < 0.2) continue;
    const tx = texts.get(l.name) ?? 0, ar = arcs.get(l.name) ?? 0;
    if (tx >= 3 && n <= tx * 3) continue; // texts with their leaders
    if (ar >= 4 && ar >= 0.25 * n) continue; // furniture, door swings
    const lens = l.list.map((s) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y)).sort((a, b) => a - b);
    const length = lens.reduce((s, v) => s + v, 0);
    if (n <= 80 && lens[lens.length >> 1] >= 0.45 * extent && l.paired * 2 < 0.45 * length) continue; // axes
    if (n >= 40 && patternShare(l.list) >= 0.7) continue; // a hatch, tiles
    keep.push(l);
  }
  // beside named wall layers, a layer is measured against what they pair up together
  const best = named ? pairedLength(keep.filter((l) => named.has(l.name)).flatMap((l) => l.list)) : Math.max(0, ...keep.map((l) => l.paired));
  const walls = keep.filter((l) => named?.has(l.name) || (l.paired > 0 && (saysWall(l.name) || (l.paired >= WALL_LAYER_SHARE * best && mayBeWall(l.name)))));
  // no layer sure to be walls, but one that holds nearly all the double lines of the drawing: those are its walls. (Read
  // together with the rest, cars and windows came in and half the façade went out: a PDF with its walls on layer "0".)
  const most = named || walls.length || !wallReading.mostRule ? undefined : keep.find((l) => l.paired >= MOST_OF_THE_PAIRS * total);
  if (most) return most.list;
  if (!walls.length) return named ? segs : wallLinesOnly(d, segs);
  let picked = walls.flatMap((l) => l.list);
  // A wall with one face on one layer and the other on a second ("wall" and
  // "xl wall"): a layer that pairs up with the walls found, far more than with
  // itself, completes them.
  let pairedNow = pairedLength(picked);
  // only a layer long enough to matter can complete them: the few longest are tried
  const rest = keep
    .filter((l) => !walls.includes(l))
    .map((l) => ({ l, length: l.list.reduce((s, g) => s + Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y), 0) }))
    .filter((c) => c.length >= 0.1 * pairedNow)
    .sort((a, b) => b.length - a.length)
    .slice(0, 6);
  for (const { l, length } of rest) {
    const gain = pairedLength([...picked, ...l.list]) - pairedNow - l.paired;
    if (gain >= COMPLETES * length && gain >= 0.1 * pairedNow) {
      picked = [...picked, ...l.list];
      pairedNow = pairedLength(picked);
    }
  }
  return !named && wallReading.line.picked ? wallLinesOnly(d, picked) : picked;
}

export function pairedLength(segs: Segment[]): number {
  const h: AxSeg[] = [], v: AxSeg[] = [];
  for (const s of segs) {
    const k = classify(s);
    if (k) (k.axis === "H" ? h : v).push(k.seg);
  }
  return [...merge(pairUp(h)), ...merge(pairUp(v))].reduce((t, w) => t + (w.hi - w.lo), 0);
}

export const OPENING_LAYER = /^(d|w|dr|win)$|door|window|wind|glaz|glass|opening|باب|ابواب|أبواب|شباك|شبابيك|col|column|عمود|اعمدة|أعمدة/i;

/**
 * Lines that close the building outline: walls plus the windows, doors and
 * columns that interrupt them on the façades. Used to tell inside from outside.
 */
export function outlineEdges(d0: ParsedDrawing): Segment[] {
  const { d, said } = apart(d0);
  const walls = [...wallCandidateSegments(d), ...said];
  const openings = d.segments.filter((s) => OPENING_LAYER.test(s.layer));
  // Layers named only by numbers or letters ("2", "4", "H") say nothing about what
  // they hold — façade walls and windows are often there — so every drawn line
  // counts except axes, dimensions, text and hatching.
  const unnamed = d.segments.filter((s) => /^[0-9a-z]{1,2}$/i.test(s.layer) && !/^t$/i.test(s.layer));
  const seen = new Set<Segment>();
  return [...walls, ...openings, ...unnamed]
    .filter((s) => !/cen|center|centre|axis|axes|grid|dim|text|hatch|محور|ابعاد|أبعاد/i.test(s.layer))
    .filter((s) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) > 150)
    .filter((s) => (seen.has(s) ? false : (seen.add(s), true)));
}

function pairUp(segs: AxSeg[], ok?: (a: AxSeg, b: AxSeg) => boolean): { c: number; lo: number; hi: number; t: number }[] {
  const sorted = [...segs].sort((p, q) => p.c - q.c);
  const out: { c: number; lo: number; hi: number; t: number }[] = [];
  const taken = new Set<number>();
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    // nearest partner above with enough overlap
    let best: { j: number; gap: number } | null = null;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      const gap = b.c - a.c;
      if (gap > MAX_WALL + EPS) break;
      if (gap < MIN_WALL - EPS) continue;
      const ov = Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);
      if (ov < MIN_OVERLAP - EPS) continue;
      if (ok && !ok(a, b)) continue;
      if (!best || gap < best.gap - EPS) best = { j, gap };
    }
    if (best) {
      const b = sorted[best.j];
      out.push({
        c: (a.c + b.c) / 2,
        lo: Math.max(a.lo, b.lo),
        hi: Math.min(a.hi, b.hi),
        t: best.gap,
      });
      taken.add(i).add(best.j);
    }
  }
  // A wall's outer face is one line, its inner face broken where other walls meet it: looking upwards, the outer
  // face below them takes one of the pieces, and the others are left with no partner. Each looks below itself.
  if (wallReading.brokenFaces)
    for (let j = 0; j < sorted.length; j++) {
      if (taken.has(j)) continue;
      const b = sorted[j];
      for (let i = j - 1; i >= 0 && b.c - sorted[i].c <= MAX_WALL + EPS; i--) {
        const a = sorted[i], gap = b.c - a.c;
        if (gap < MIN_WALL - EPS || Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) < MIN_OVERLAP - EPS || (ok && !ok(a, b))) continue;
        out.push({ c: (a.c + b.c) / 2, lo: Math.max(a.lo, b.lo), hi: Math.min(a.hi, b.hi), t: gap });
        break;
      }
    }
  return out;
}

/** Merges collinear, overlapping or touching wall pieces. */
function merge(ws: { c: number; lo: number; hi: number; t: number }[]) {
  const sorted = [...ws].sort((p, q) => p.c - q.c || p.lo - q.lo);
  const out: typeof ws = [];
  for (const w of sorted) {
    const last = out.find((o) => Math.abs(o.c - w.c) < 40 && w.lo <= o.hi + 60 && w.hi >= o.lo - 60);
    if (last) {
      last.lo = Math.min(last.lo, w.lo);
      last.hi = Math.max(last.hi, w.hi);
      last.t = Math.max(last.t, w.t);
    } else {
      out.push({ ...w });
    }
  }
  return out;
}

/**
 * Stair treads (and tile grids): five or more parallel lines of the same extent,
 * 0.22–0.35 m apart one after the other — up to 6 m wide: the steps before a
 * mosque's or a hall's entrance are as wide as its doors. Two of them side by side look exactly
 * like a wall, so they are taken out before the lines are paired.
 */
export function dropLadders(segs: AxSeg[]): AxSeg[] {
  const sorted = [...segs].sort((p, q) => p.c - q.c);
  const drop = new Set<AxSeg>();
  const used = new Set<AxSeg>();
  for (const s of sorted) {
    if (used.has(s)) continue;
    const len = s.hi - s.lo;
    if (len < 600 || len > 6000) continue;
    const run = [s];
    for (let cur = s; ; ) {
      const next = sorted.find((o) => o !== cur && !used.has(o) && o.c - cur.c >= 220 && o.c - cur.c <= 350 && Math.abs(o.lo - s.lo) < 60 && Math.abs(o.hi - s.hi) < 60);
      if (!next) break;
      run.push(next);
      cur = next;
    }
    if (run.length >= 5)
      for (const r of run) {
        drop.add(r);
        used.add(r);
      }
  }
  return drop.size ? segs.filter((s) => !drop.has(s)) : segs;
}

export function detectWalls(d0: ParsedDrawing): Wall[] {
  const { d, said: added } = apart(d0);
  let h: AxSeg[] = [];
  let v: AxSeg[] = [];
  const segs = wallCandidateSegments(d);
  for (const s of segs) {
    const k = classify(s);
    if (!k) continue;
    (k.axis === "H" ? h : v).push(k.seg);
  }
  h = dropLadders(h);
  v = dropLadders(v);
  // lines sifted by the wall-pair model: a wall is a pair the model took, not any two of the lines kept
  const from = SIFTED.get(segs), said = from !== undefined && wallReading.pairs ? wallReading.pairs(d).pair : null;
  const ok = said ? (a: AxSeg, b: AxSeg) => (said.get(a.s!)?.get(b.s!) ?? 0) >= from! : undefined;
  const walls: Wall[] = [];
  const own = (axis: Axis) => added.flatMap((s) => { const k = classify(s); return k?.axis === axis ? [k.seg] : []; });
  for (const w of merge([...pairUp(h, ok), ...pairUp(own("H"))])) {
    walls.push({ a: { x: w.lo, y: w.c }, b: { x: w.hi, y: w.c }, thickness: Math.round(w.t), orientation: "H" });
  }
  for (const w of merge([...pairUp(v, ok), ...pairUp(own("V"))])) {
    walls.push({ a: { x: w.c, y: w.lo }, b: { x: w.c, y: w.hi }, thickness: Math.round(w.t), orientation: "V" });
  }
  return wallReading.betweenColumns ? [...walls, ...betweenColumns(d, walls)] : walls;
}

const COLUMN_LAYER = /col|عمود|اعمدة|أعمدة/i;
/**
 * The walls that fill a line of columns, one face drawn on the walls' layer and the other on a layer of its own (the
 * façade's lines, thicker on paper): no pair was found, and the façade put no load on its beams (P-275). The columns say
 * where both faces are: a line along the one face and a line along the other, between columns, are a wall — where the
 * walls' layer has a part in that line.
 */
function betweenColumns(d: ParsedDrawing, read: Wall[]): Wall[] {
  const out: Wall[] = [];
  const cols = d.segments.filter((s) => COLUMN_LAYER.test(s.layer)), rest = d.segments.filter((s) => !COLUMN_LAYER.test(s.layer) && !OPENING_LAYER.test(s.layer) && !IGNORE_LAYER.test(s.layer));
  if (!cols.length) return out;
  const glass = d.segments.filter((s) => OPENING_LAYER.test(s.layer) && !COLUMN_LAYER.test(s.layer));
  for (const axis of ["H", "V"] as const) {
    const of = (list: Segment[]) => list.flatMap((s) => { const k = classify(s); return k?.axis === axis ? [{ ...k.seg, wall: WALL_LAYER.test(s.layer) }] : []; });
    const sides = of(cols).filter((s) => s.hi - s.lo >= 150 && s.hi - s.lo <= 1500).sort((p, q) => p.c - q.c), lines = of(rest);
    // each column's two opposite faces, and the columns that share them
    const bands: { c1: number; c2: number; at: number[] }[] = [];
    sides.forEach((a, i) => {
      for (let j = i + 1; j < sides.length && sides[j].c - a.c <= MAX_WALL; j++) {
        const b = sides[j];
        if (b.c - a.c < 150 || Math.abs(a.lo - b.lo) > 10 || Math.abs(a.hi - b.hi) > 10) continue;
        const band = bands.find((q) => Math.abs(q.c1 - a.c) < 20 && Math.abs(q.c2 - b.c) < 20), mid = (a.lo + a.hi) / 2;
        if (!band) bands.push({ c1: a.c, c2: b.c, at: [mid] });
        else if (!band.at.some((v) => Math.abs(v - mid) < 100)) band.at.push(mid);
      }
    });
    for (const { c1, c2, at } of bands) {
      if (at.length < 2) continue;
      const on = (c: number) => lines.filter((s) => Math.abs(s.c - c) < 20 && s.hi - s.lo > 100), one = on(c1), two = on(c2), lo = Math.min(...at), hi = Math.max(...at);
      if (![...one, ...two].some((s) => s.wall && s.lo < hi && s.hi > lo)) continue;
      const pieces = one.flatMap((a) => two.flatMap((b) => { const p = Math.max(a.lo, b.lo, lo), q = Math.min(a.hi, b.hi, hi); return q - p >= MIN_OVERLAP ? [{ c: (c1 + c2) / 2, lo: p, hi: q, t: c2 - c1 }] : []; }));
      // a window or a door drawn inside the wall's thickness, its sill lines on the walls' layer: no wall there
      const open = of(glass).filter((s) => s.c > c1 + 20 && s.c < c2 - 20 && s.hi - s.lo > 250);
      for (const w of merge(pieces)) {
        if (open.reduce((n, s) => Math.max(n, Math.min(s.hi, w.hi) - Math.max(s.lo, w.lo)), 0) > 0.3 * (w.hi - w.lo)) continue;
        const known = read.filter((r) => r.orientation === axis && Math.abs(spanOf(r).c - w.c) < 200).reduce((n, r) => n + Math.max(0, Math.min(spanOf(r).hi, w.hi) - Math.max(spanOf(r).lo, w.lo)), 0);
        if (known < 0.3 * (w.hi - w.lo)) out.push(wallFrom(axis, w));
      }
    }
  }
  return out;
}

const spanOf = (w: Wall) => (w.orientation === "H" ? { c: w.a.y, lo: Math.min(w.a.x, w.b.x), hi: Math.max(w.a.x, w.b.x) } : { c: w.a.x, lo: Math.min(w.a.y, w.b.y), hi: Math.max(w.a.y, w.b.y) });
const wallFrom = (axis: Axis, w: { c: number; lo: number; hi: number; t: number }): Wall =>
  axis === "H" ? { a: { x: w.lo, y: w.c }, b: { x: w.hi, y: w.c }, thickness: Math.round(w.t), orientation: "H" } : { a: { x: w.c, y: w.lo }, b: { x: w.c, y: w.hi }, thickness: Math.round(w.t), orientation: "V" };

/**
 * Double lines along the outside of the building, running from one wall read to another, that were not read as a wall:
 * a side of the building may have been missed. Asked about, never added: a balcony's rail is drawn the same way. Only
 * where no layer is named for the walls — a named one says itself where they are.
 */
export function missedOuterWalls(d0: ParsedDrawing, read: Wall[]): Wall[] {
  const { d } = apart(d0);
  if (d.segments.some((s) => WALL_LAYER.test(s.layer)) || read.length < 4) return [];
  const segs = withoutPaper(d, d.segments.filter((s) => !IGNORE_LAYER.test(s.layer) && !OPENING_LAYER.test(s.layer)));
  const out: Wall[] = [], spans = read.map((w) => ({ ...spanOf(w), axis: w.orientation as Axis }));
  for (const axis of ["H", "V"] as const) {
    const lines = dropLadders(segs.flatMap((s) => { const k = classify(s); return k?.axis === axis ? [k.seg] : []; }));
    const beside = spans.filter((s) => s.axis === axis), across = spans.filter((s) => s.axis !== axis);
    for (const w of merge(pairUp(lines))) {
      const l = w.hi - w.lo, over = (s: { lo: number; hi: number }) => Math.min(s.hi, w.hi) - Math.max(s.lo, w.lo);
      if (l < 1500 || w.t < 80) continue;
      if (beside.some((s) => Math.abs(s.c - w.c) < 300 && over(s) > 0.3 * l)) continue;
      const lower = beside.some((s) => s.c < w.c && over(s) > 0.3 * l), upper = beside.some((s) => s.c > w.c && over(s) > 0.3 * l);
      if (lower === upper) continue; // walls on both sides: inside the building; on neither: apart from it
      const meets = (e: number) => across.some((s) => Math.abs(s.c - e) < 400 && w.c > s.lo - 400 && w.c < s.hi + 400);
      if (meets(w.lo) && meets(w.hi)) out.push(wallFrom(axis, w));
    }
  }
  return out;
}

/** the wall drawn where the engineer pointed: the two parallel lines the point lies between (or beside), as far as both run. Null: none. */
export function wallAt(d0: ParsedDrawing, p: Pt, near = 150): Wall | null {
  const { d } = apart(d0);
  let best: { w: Wall; gap: number } | null = null;
  for (const axis of ["H", "V"] as const) {
    const c = axis === "H" ? p.y : p.x, at = axis === "H" ? p.x : p.y;
    const lines = d.segments.flatMap((s) => { const k = classify(s); return k?.axis === axis && Math.abs(k.seg.c - c) <= MAX_WALL + near ? [k.seg] : []; });
    for (const w of merge(pairUp(lines))) {
      const off = Math.max(0, Math.abs(w.c - c) - w.t / 2);
      if (at < w.lo - near || at > w.hi + near || off > near) continue;
      if (!best || off + w.t / 10 < best.gap) best = { w: wallFrom(axis, w), gap: off + w.t / 10 };
    }
  }
  return best?.w ?? null;
}

const CUBICLES = new WeakMap<Wall[], Set<Wall>>();
/**
 * The partitions between toilet cubicles: three or more thin walls side by side, all of one length and in line. They
 * are not walls to put an axis, a beam or a column by — light, often stopping short of the ceiling. Their weight stays
 * on the slab they stand on.
 */
export function cubicleWalls(walls: Wall[]): Set<Wall> {
  const known = CUBICLES.get(walls);
  if (known) return known;
  const out = new Set<Wall>();
  for (const o of ["H", "V"] as const) {
    const at = (w: Wall) => (o === "H" ? w.a.y : w.a.x), lo = (w: Wall) => (o === "H" ? Math.min(w.a.x, w.b.x) : Math.min(w.a.y, w.b.y)), hi = (w: Wall) => (o === "H" ? Math.max(w.a.x, w.b.x) : Math.max(w.a.y, w.b.y));
    const thin = walls.filter((w) => w.orientation === o && w.thickness <= 150 && hi(w) - lo(w) >= 800 && hi(w) - lo(w) <= 2500).sort((p, q) => at(p) - at(q));
    for (const w of thin) {
      if (out.has(w)) continue;
      const row = [w];
      for (const q of thin) { const last = row[row.length - 1], step = at(q) - at(last); if (step >= 600 && step <= 2000 && Math.abs(lo(q) - lo(w)) <= 150 && Math.abs(hi(q) - hi(w)) <= 150) row.push(q); }
      if (row.length >= 3) for (const q of row) out.add(q);
    }
  }
  CUBICLES.set(walls, out);
  return out;
}

/**
 * Walls as the engineer sees them: one line along a façade or a partition,
 * running across its doors and windows. Collinear pieces of about the same
 * thickness with a gap up to `maxGap` (a door or a window) become one run.
 * `pieces` counts the drawn pieces it joined.
 */
export function wallRuns(walls: Wall[], maxGap = 1800): (Wall & { pieces: number })[] {
  const key = (w: Wall) => (w.orientation === "H" ? w.a.y : w.a.x);
  const lo = (w: Wall) => (w.orientation === "H" ? Math.min(w.a.x, w.b.x) : Math.min(w.a.y, w.b.y));
  const hi = (w: Wall) => (w.orientation === "H" ? Math.max(w.a.x, w.b.x) : Math.max(w.a.y, w.b.y));
  const out: (Wall & { pieces: number })[] = [];
  for (const o of ["H", "V"] as const) {
    const ws = walls.filter((w) => w.orientation === o).sort((p, q) => key(p) - key(q) || lo(p) - lo(q));
    const runs: { c: number; lo: number; hi: number; t: number; n: number }[] = [];
    for (const w of ws) {
      const r = runs.find((q) => Math.abs(q.c - key(w)) <= Math.max(40, Math.min(q.t, w.thickness) / 3) && lo(w) - q.hi <= maxGap && hi(w) >= q.lo - maxGap && Math.abs(q.t - w.thickness) <= Math.max(60, 0.35 * q.t));
      if (r) {
        r.lo = Math.min(r.lo, lo(w));
        r.hi = Math.max(r.hi, hi(w));
        r.n++;
      } else runs.push({ c: key(w), lo: lo(w), hi: hi(w), t: w.thickness, n: 1 });
    }
    for (const r of runs)
      out.push(o === "H"
        ? { a: { x: r.lo, y: r.c }, b: { x: r.hi, y: r.c }, thickness: r.t, orientation: o, pieces: r.n }
        : { a: { x: r.c, y: r.lo }, b: { x: r.c, y: r.hi }, thickness: r.t, orientation: o, pieces: r.n });
  }
  return out;
}

/** Quarter arcs of the size of a door's leaf: door swings, and whatever else is drawn so. */
export const doorArcs = (d: ParsedDrawing): Arc[] =>
  d.arcs.filter((a) => {
    if (a.r < 500 || a.r > 1500) return false;
    let sweep = (a.end - a.start) % 360;
    if (sweep < 0) sweep += 360;
    return sweep > 60 && sweep < 120;
  });

/** the architect's layer for his doors */
const DOOR_LAYER = /^(d|dr|door|doors)$|door|باب|ابواب|أبواب/i;
/** a door turns through 90°, both ways 180°; arcs round one centre past this are a circle in pieces: a round window, a rose */
const ROUND = 200;
/** a leaf's line starts at the hinge and ends on the swing, give or take this (share of the radius, and mm) */
const LEAF = { share: 0.12, mm: 40 };

/**
 * Door swings: a quarter arc with the leaf drawn from its centre to one of its ends, or an arc the architect called
 * a door: on a layer or in a block of that name. Never a circle drawn in pieces (63 "doors" in an elevation's windows). An arc alone is a rounded corner, a tank, an arrow: 80 "doors" were read on a sheet that has none.
 */
export function detectDoors(d: ParsedDrawing): Door[] {
  const arcs = doorArcs(d);
  if (!arcs.length) return [];
  const named = (d.symbols ?? []).filter((s) => s.kind === "door" && Math.max(s.max.x - s.min.x, s.max.y - s.min.y) <= 4000);
  // the lines as long as a leaf, by where they start and end
  const CELL = 300, key = (p: Pt) => `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)}`, at = new Map<string, [Pt, Pt][]>();
  const put = (p: Pt, q: Pt) => { const k = key(p), l = at.get(k); if (l) l.push([p, q]); else at.set(k, [[p, q]]); };
  for (const s of d.segments) {
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    if (len >= 300 && len <= 1950) { put(s.a, s.b); put(s.b, s.a); }
  }
  const hasLeaf = (a: Arc) => {
    const m = LEAF.share * a.r + LEAF.mm; // (at most 220 mm: within the cells beside)
    const ends = [a.start, a.end].map((g) => ({ x: a.c.x + a.r * Math.cos((g * Math.PI) / 180), y: a.c.y + a.r * Math.sin((g * Math.PI) / 180) }));
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
      for (const [p, q] of at.get(key({ x: a.c.x + i * CELL, y: a.c.y + j * CELL })) ?? [])
        if (Math.hypot(p.x - a.c.x, p.y - a.c.y) <= m && ends.some((e) => Math.hypot(q.x - e.x, q.y - e.y) <= m)) return true;
    return false;
  };
  const inDoor = (a: Arc) => named.some((s) => a.c.x >= s.min.x - 50 && a.c.x <= s.max.x + 50 && a.c.y >= s.min.y - 50 && a.c.y <= s.max.y + 50);
  // how much of the circle the arcs round one centre cover, in steps of 10°
  const turns = new Map<string, Set<number>>(), centre = (a: Arc) => `${Math.round(a.c.x / 20)},${Math.round(a.c.y / 20)}`;
  for (const a of arcs) {
    const seen = turns.get(centre(a)) ?? new Set<number>(), sweep = (((a.end - a.start) % 360) + 360) % 360;
    for (let g = 5; g < sweep; g += 10) seen.add(Math.floor(((((a.start + g) % 360) + 360) % 360) / 10));
    turns.set(centre(a), seen);
  }
  const round = (a: Arc) => (turns.get(centre(a))?.size ?? 0) * 10 > ROUND;
  return arcs.filter((a) => !round(a) && (DOOR_LAYER.test(a.layer) || hasLeaf(a) || inDoor(a))).map((a) => ({ c: a.c, r: a.r }));
}

/** Distance from a point to a wall's centreline segment. */
export function distToWall(p: Pt, w: Wall): number {
  const dx = w.b.x - w.a.x;
  const dy = w.b.y - w.a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / len2));
  return Math.hypot(p.x - (w.a.x + t * dx), p.y - (w.a.y + t * dy));
}
