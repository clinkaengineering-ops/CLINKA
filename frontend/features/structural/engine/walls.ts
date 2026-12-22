// Finds walls (pairs of parallel lines) and doors (swing arcs) in a plan.
import type { Arc, ParsedDrawing, Pt, Segment, Wall } from "./types";

const WALL_LAYER = /wall|wal|mur|جدار|حائط|حوائط|a-wall|brick|block/i;
const IGNORE_LAYER =
  /furn|fixt|equip|dim|text|txt|anno|hatch|pattern|door|window|wind|glaz|grid|axis|axes|محور|tree|land|plant|stair|elev|section|title|frame|border|defpoints|car|sanit|kitchen|bath|toilet|ceil|light|elec|plumb|hvac|mech|furniture|اثاث|أثاث|ابعاد|أبعاد|نص/i;

export interface Door {
  c: Pt;
  r: number;
}

const ANGLE_TOL = (3 * Math.PI) / 180;
const MIN_WALL = 60; // mm
const MAX_WALL = 450; // mm
const MIN_OVERLAP = 300; // mm

type Axis = "H" | "V";
interface AxSeg {
  // for H: c = y, lo/hi = x range; for V: c = x, lo/hi = y range
  c: number;
  lo: number;
  hi: number;
}

function classify(s: Segment): { axis: Axis; seg: AxSeg } | null {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 150) return null;
  const ang = Math.atan2(Math.abs(dy), Math.abs(dx));
  if (ang < ANGLE_TOL) {
    return { axis: "H", seg: { c: (s.a.y + s.b.y) / 2, lo: Math.min(s.a.x, s.b.x), hi: Math.max(s.a.x, s.b.x) } };
  }
  if (Math.PI / 2 - ang < ANGLE_TOL) {
    return { axis: "V", seg: { c: (s.a.x + s.b.x) / 2, lo: Math.min(s.a.y, s.b.y), hi: Math.max(s.a.y, s.b.y) } };
  }
  return null;
}

/** Segments that are likely to be wall faces. */
export function wallCandidateSegments(d: ParsedDrawing): Segment[] {
  const byWallLayer = d.segments.filter((s) => WALL_LAYER.test(s.layer) && !/curtain/i.test(s.layer));
  const others = d.segments.filter((s) => !IGNORE_LAYER.test(s.layer));
  // the engineer said which layers are the walls: those, and nothing else
  if (d.wallLayersSet && byWallLayer.length) return byWallLayer;
  if (byWallLayer.length < 8) return others;
  // A layer named "WALL" is usually right — but some architects keep the sheet
  // border or the plot line there and draw the real walls on a layer called "2".
  // Trust the name only when it gives a fair share of the walls the drawing has.
  return pairedLength(byWallLayer) >= 0.3 * pairedLength(others) ? byWallLayer : others;
}

export function pairedLength(segs: Segment[]): number {
  const h: AxSeg[] = [], v: AxSeg[] = [];
  for (const s of segs) {
    const k = classify(s);
    if (k) (k.axis === "H" ? h : v).push(k.seg);
  }
  return [...merge(pairUp(h)), ...merge(pairUp(v))].reduce((t, w) => t + (w.hi - w.lo), 0);
}

const OPENING_LAYER = /^(d|w|dr|win)$|door|window|wind|glaz|glass|opening|باب|ابواب|أبواب|شباك|شبابيك|col|column|عمود|اعمدة|أعمدة/i;

/**
 * Lines that close the building outline: walls plus the windows, doors and
 * columns that interrupt them on the façades. Used to tell inside from outside.
 */
export function outlineEdges(d: ParsedDrawing): Segment[] {
  const walls = wallCandidateSegments(d);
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

function pairUp(segs: AxSeg[]): { c: number; lo: number; hi: number; t: number }[] {
  const sorted = [...segs].sort((p, q) => p.c - q.c);
  const out: { c: number; lo: number; hi: number; t: number }[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    // nearest partner above with enough overlap
    let best: { j: number; gap: number } | null = null;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      const gap = b.c - a.c;
      if (gap > MAX_WALL) break;
      if (gap < MIN_WALL) continue;
      const ov = Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);
      if (ov < MIN_OVERLAP) continue;
      if (!best || gap < best.gap) best = { j, gap };
    }
    if (best) {
      const b = sorted[best.j];
      out.push({
        c: (a.c + b.c) / 2,
        lo: Math.max(a.lo, b.lo),
        hi: Math.min(a.hi, b.hi),
        t: best.gap,
      });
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
 * 0.22–0.35 m apart one after the other. Two of them side by side look exactly
 * like a wall, so they are taken out before the lines are paired.
 */
export function dropLadders(segs: AxSeg[]): AxSeg[] {
  const sorted = [...segs].sort((p, q) => p.c - q.c);
  const drop = new Set<AxSeg>();
  const used = new Set<AxSeg>();
  for (const s of sorted) {
    if (used.has(s)) continue;
    const len = s.hi - s.lo;
    if (len < 600 || len > 2500) continue;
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

export function detectWalls(d: ParsedDrawing): Wall[] {
  let h: AxSeg[] = [];
  let v: AxSeg[] = [];
  for (const s of wallCandidateSegments(d)) {
    const k = classify(s);
    if (!k) continue;
    (k.axis === "H" ? h : v).push(k.seg);
  }
  h = dropLadders(h);
  v = dropLadders(v);
  const walls: Wall[] = [];
  for (const w of merge(pairUp(h))) {
    walls.push({ a: { x: w.lo, y: w.c }, b: { x: w.hi, y: w.c }, thickness: Math.round(w.t), orientation: "H" });
  }
  for (const w of merge(pairUp(v))) {
    walls.push({ a: { x: w.c, y: w.lo }, b: { x: w.c, y: w.hi }, thickness: Math.round(w.t), orientation: "V" });
  }
  return walls;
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

/** Door swings: quarter arcs of a typical door leaf radius. */
export function detectDoors(d: ParsedDrawing): Door[] {
  return d.arcs
    .filter((a: Arc) => {
      if (a.r < 500 || a.r > 1500) return false;
      let sweep = (a.end - a.start) % 360;
      if (sweep < 0) sweep += 360;
      return sweep > 60 && sweep < 120;
    })
    .map((a) => ({ c: a.c, r: a.r }));
}

/** Distance from a point to a wall's centreline segment. */
export function distToWall(p: Pt, w: Wall): number {
  const dx = w.b.x - w.a.x;
  const dy = w.b.y - w.a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / len2));
  return Math.hypot(p.x - (w.a.x + t * dx), p.y - (w.a.y + t * dy));
}
