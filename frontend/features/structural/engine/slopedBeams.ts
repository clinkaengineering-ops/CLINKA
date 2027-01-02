// A beam under every sloped wall.
//
// The grid holds beams along X and Y only. A wall drawn at an angle (a
// chamfered corner, an angled bay, a qibla wall) still needs a beam under it:
// this designs one, apart from the grid.
//
//  · the sloped wall pieces are joined into runs (same line, gaps of doors closed);
//  · each run's beam rests, at its ends, on the column there, else on the grid
//    beam it meets; one that would end on nothing is run on to the next support, or
//    cut back to its last (slopedEnds.ts), else a column has to be added (said to the engineer);
//    a run longer than the allowed span gets supports in between;
//  · the beam carries the wall on it and its own weight. The slab is designed
//    spanning between the grid's beams, so no slab load is put on it;
//  · bending wL²/8 for one span, wL²/10 when continuous; shear, stirrups and
//    long-term deflection as for the grid's beams.
//
// The wall's weight also stays on the slab panel (layout.ts), which is how it
// reaches the columns and footings in the main design. The reactions listed
// here are for checking the beams this one rests on: a point load the main
// design took as a spread one.
import { carriedWall } from "./beamWall";
import { noSlabBeside, webDepth } from "./beamSelf";
import { bandLoadOn } from "./cantilevers";
import type { BarSet, DesignInputs, Layout, Pt } from "./types";
import type { OffAxisWall } from "./unread";
import { beamStirrups } from "./stirrups";
import { BEAM_COVER, CONCRETE_UNIT, DEAD_FACTOR, LIVE_FACTOR, BEAM_TOP_SHARE, beamFloorSteel, beamMinSteel, governing, gravityUltimate, shearQmax, withCode } from "./codes/active";
import { beamBars, flexureSteel } from "./design";
import { beamDeflection } from "./deflection";
import { clippedLength } from "./layout";
import { PRACTICE_MIN_BEAM_DEPTH } from "./codes/assumptions";
import type { FreeBeam } from "./freeElements";
import { pointInPolygon } from "./polygon";
import { slopedKey } from "./freeElements";
import { hangerStirrups } from "./landingBeam";
import { holdSlopedEnds } from "./slopedEnds";

export interface SlopedRun { a: Pt; b: Pt; thickness: number; length: number; /** the wall's own run, where the beam was run on or cut back to a support (slopedEnds.ts) */ wall?: { a: Pt; b: Pt } }

export interface SlopedSupport {
  at: Pt;
  /**
   * what holds the beam here: a column of the layout, a grid beam, a column to add,
   * the support another sloped beam already has at this point ("shared"), or another sloped beam itself
   */
  kind: "column" | "beam" | "new" | "shared" | "sloped";
  /** the column's or the beam's id */
  ref?: string;
  /** ultimate reaction of one floor, kN */
  reaction: number;
  /**
   * resting on another beam ("beam" / "sloped"): the closed stirrups that hang this reaction up into the carrying
   * beam, placed at the crossing beside that beam's own stirrups (landingBeam.ts: hangerStirrups)
   */
  hangers?: import("./landingBeam").Hangers;
}

export interface SlopedBeamDesign {
  id: string; // SB1, SB2 …
  a: Pt;
  b: Pt;
  /** whole length and one span, mm */
  length: number;
  span: number;
  spans: number;
  /** angle from the X axis, degrees (0–180) */
  angle: number;
  b0: number; // width, mm
  h: number;
  wu: number; // kN/m
  /** slab it carries where the wall is the slab's edge, m² (0 inside the floor) */
  slab: number;
  mPos: number;
  mNeg: number;
  vu: number;
  bottom: BarSet;
  top: BarSet;
  stirrups: string;
  deflection: { total: number; allowed: number; ok: boolean };
  supports: SlopedSupport[];
  /** grid beams that end on this one: where, which, and their ultimate reaction, kN */
  carries?: { at: Pt; ref: string; P: number }[];
  ok: boolean;
  /** the wall's own run, where the beam does not end with it (slopedEnds.ts): the beam is known by it (slopedKey) */
  wall?: { a: Pt; b: Pt };
  /** drawn by the engineer (freeElements.ts), not found under a wall: the key it was drawn with */
  freeUid?: string;
  /** its section was fixed by the engineer: checked as given, never enlarged */
  fixed?: boolean;
}

const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;
const area = (d: number) => (Math.PI * d * d) / 4;
const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);

/**
 * A sloped wall's pieces on one line are one wall across a gap up to this, mm: a window, or a column standing in the
 * wall. (It was a door's width, 1.5 m: a mosque's side wall with 1.9 and 2.3 m windows came out as three walls, the
 * slab was not cut along it and its beam stopped at a window with nothing under its end.)
 */
export const SLOPED_WALL_GAP = 3000;
/** how far from a slab a sloped wall may stand and still be this floor's, mm */
const FLOOR_REACH = 600;

/** Joins sloped wall pieces lying on one line (within 2° and 10 cm) with gaps up to a door's width. */
export function slopedRuns(walls: OffAxisWall[], maxGap = 1500): SlopedRun[] {
  interface P { ux: number; uy: number; off: number; lo: number; hi: number; t: number; len: number }
  const ps: P[] = [];
  for (const w of walls) {
    if (w.curved) continue;
    let dx = w.b.x - w.a.x, dy = w.b.y - w.a.y;
    const len = Math.hypot(dx, dy);
    if (len < 150) continue;
    if (dx < 0 || (dx === 0 && dy < 0)) { dx = -dx; dy = -dy; }
    const ux = dx / len, uy = dy / len;
    const t0 = w.a.x * ux + w.a.y * uy, t1 = w.b.x * ux + w.b.y * uy;
    ps.push({ ux, uy, off: w.a.x * -uy + w.a.y * ux, lo: Math.min(t0, t1), hi: Math.max(t0, t1), t: w.thickness, len });
  }
  ps.sort((p, q) => q.len - p.len);
  const used = new Set<number>();
  const runs: SlopedRun[] = [];
  for (let i = 0; i < ps.length; i++) {
    if (used.has(i)) continue;
    used.add(i);
    const A = ps[i];
    let lo = A.lo, hi = A.hi, tw = A.t * A.len, wsum = A.len;
    for (let grew = true; grew; ) {
      grew = false;
      for (let j = 0; j < ps.length; j++) {
        if (used.has(j)) continue;
        const B = ps[j];
        if (Math.abs(A.ux * B.uy - A.uy * B.ux) > 0.035) continue; // 2°
        // B's ends measured on A's line
        const mid = (B.lo + B.hi) / 2, bx = B.ux * mid + -B.uy * B.off, by = B.uy * mid + B.ux * B.off;
        if (Math.abs(bx * -A.uy + by * A.ux - A.off) > 100) continue;
        const c = bx * A.ux + by * A.uy, b0 = c - B.len / 2, b1 = c + B.len / 2;
        if (b0 > hi + maxGap || b1 < lo - maxGap) continue;
        lo = Math.min(lo, b0); hi = Math.max(hi, b1);
        tw += B.t * B.len; wsum += B.len;
        used.add(j); grew = true;
      }
    }
    const at = (t: number): Pt => ({ x: A.ux * t - A.uy * A.off, y: A.uy * t + A.ux * A.off });
    runs.push({ a: at(lo), b: at(hi), thickness: Math.round(tw / wsum), length: hi - lo });
  }
  return runs;
}

function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * The slab a beam drawn inside the floor carries, m²: in every panel it runs through, the part of the panel that is
 * nearer to it than to any other support of that panel — the panel's sides that have a beam, the columns at its
 * corners, and the other drawn beams. (The rule a designer draws by hand as 45° lines from the corners.)
 *
 * This is the load the DRAWN beam is designed for. The panel itself and the grid's beams are still designed as if
 * the drawn beam were not there — they carry the whole panel, as before — so nothing is taken off them: the drawn
 * beam's share is carried twice, on the safe side. Dividing the slab at the beam (thinner slab, lighter grid beams)
 * is not done.
 */
export function slabShareOfDrawnBeam(layout: Layout, a: Pt, b: Pt, others: { a: Pt; b: Pt }[] = []): number {
  let area = 0; // mm²
  for (const p of layout.slabs) {
    const x0 = p.min.x, x1 = p.max.x, y0 = p.min.y, y1 = p.max.y;
    if (clippedLength(a, b, x0, y0, x1, y1) < 300) continue;
    // the panel's own supports: each side that has a beam of the grid on it, and the columns at or on its outline
    const sides: [Pt, Pt][] = [];
    const has = (axis: "X" | "Y", line: number, from: number, to: number) => layout.beams.some((bm) => bm.axis === axis && bm.line === line && bm.from < to && bm.to > from);
    if (has("X", p.yi, p.xi, p.xi2)) sides.push([{ x: x0, y: y0 }, { x: x1, y: y0 }]);
    if (has("X", p.yi2, p.xi, p.xi2)) sides.push([{ x: x0, y: y1 }, { x: x1, y: y1 }]);
    if (has("Y", p.xi, p.yi, p.yi2)) sides.push([{ x: x0, y: y0 }, { x: x0, y: y1 }]);
    if (has("Y", p.xi2, p.yi, p.yi2)) sides.push([{ x: x1, y: y0 }, { x: x1, y: y1 }]);
    const cols = layout.columns.filter((c) => c.at.x >= x0 - 1 && c.at.x <= x1 + 1 && c.at.y >= y0 - 1 && c.at.y <= y1 + 1).map((c) => c.at);
    const step = Math.max(100, Math.min(x1 - x0, y1 - y0) / 40);
    for (let x = x0 + step / 2; x < x1; x += step)
      for (let y = y0 + step / 2; y < y1; y += step) {
        const q = { x, y };
        if (p.poly && !pointInPolygon(q, p.poly)) continue;
        const mine = distToSeg(q, a, b);
        let other = Infinity;
        for (const [s, e] of sides) other = Math.min(other, distToSeg(q, s, e));
        for (const c of cols) other = Math.min(other, dist(q, c));
        for (const o of others) other = Math.min(other, distToSeg(q, o.a, o.b));
        if (mine < other) area += step * step;
      }
  }
  return area / 1e6;
}

const COLUMN_REACH = 800; // mm: a column this near the beam's end holds it
const BEAM_REACH = 500; // mm: a grid beam this near holds it
const MIN_RUN = 1500; // mm: a shorter sloped piece is a splay, carried by the slab

export function designSlopedBeams(layout: Layout, slabT: number, inputs: DesignInputs, walls: OffAxisWall[], free: FreeBeam[] = []): SlopedBeamDesign[] {
  return withCode(inputs.profile, () => impl(layout, slabT, inputs, walls, free));
}

/**
 * What the beams under sloped walls and the drawn beams put on the beams of the grid they rest on: for each grid
 * beam, the reactions that land on it, each at its place along the beam (m, plan coordinate) with its ultimate value.
 *
 * The grid beam is then designed for a concentrated load where one is — a load smeared along it gives too small a
 * moment and shear beside that point. The wall's weight (and the slab's) is ALSO still on the slab panel, which is
 * how it reaches the columns: on the grid beam it is therefore carried twice, on the safe side; on the columns once.
 * A sloped beam resting on another sloped beam is not followed (those are designed by coefficients).
 */
export function slopedLoadsOnGrid(layout: Layout, slabT: number, inputs: DesignInputs): Map<string, { at: number; P: number; from: string }[]> {
  const out = new Map<string, { at: number; P: number; from: string }[]>();
  if (!layout.slopedWalls?.length && !layout.freeBeams?.length) return out;
  const skip = new Set(layout.skipSloped ?? []);
  const axis = new Map(layout.beams.map((b) => [b.id, b.axis]));
  for (const sb of designSlopedBeams(layout, slabT, inputs, layout.slopedWalls ?? [], layout.freeBeams ?? [])) {
    if (!sb.freeUid && skip.has(slopedKey(sb))) continue;
    for (const s of sb.supports) {
      if (s.kind !== "beam" || !s.ref || !axis.has(s.ref) || !(s.reaction > 0)) continue;
      if (!out.has(s.ref)) out.set(s.ref, []);
      out.get(s.ref)!.push({ at: (axis.get(s.ref) === "X" ? s.at.x : s.at.y) / 1000, P: s.reaction, from: sb.id });
    }
  }
  return out;
}

/**
 * The walls a beam is designed under. Pieces on one line are one wall over a door's width; where the wall is the
 * slab's EDGE (slabEdges.ts found the slab cut along it) they are one wall over a window too, up to SLOPED_WALL_GAP:
 * an edge beam runs the whole edge, over the windows. A gap that is not on a slab edge is not bridged.
 */
export function beamRuns(layout: Layout, walls: OffAxisWall[]): SlopedRun[] {
  const onEdge = edgeTest(layout);
  return wallRunsOf(layout, walls).map((r) => toColumns(layout, onFloorOnly(layout, r), onEdge));
}

/** a tail of a wall beyond the floor shorter than this stays with its beam, mm */
const MIN_TAIL = 1500;
/**
 * The part of a sloped wall that runs along this floor. A wall that goes on beyond it — the parapet of a terrace one
 * storey lower, on the roof's plan — would take its beam out over nothing: 10 m of beam with no slab beside it, on a
 * mosque. The floor is its grid cells, those a well or a hall was taken out of included (the wall there still needs its
 * beam), and the pieces of slab outside the grid.
 */
function onFloorOnly(layout: Layout, r: SlopedRun): SlopedRun {
  if (r.length < MIN_TAIL || !layout.slabs.length) return r;
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const cells: [number, number][] = (layout.edgeCells ?? []).filter((c) => !c.inside).map((c) => [c.xi, c.yi]);
  layout.inside.forEach((col, i) => col.forEach((v, j) => { if (v) cells.push([i, j]); }));
  const on = (p: Pt, reach: number) => cells.some(([i, j]) => p.x >= xs[i] - reach && p.x <= xs[i + 1] + reach && p.y >= ys[j] - reach && p.y <= ys[j + 1] + reach);
  const at = (t: number): Pt => ({ x: r.a.x + ((r.b.x - r.a.x) * t) / r.length, y: r.a.y + ((r.b.y - r.a.y) * t) / r.length });
  const n = Math.ceil(r.length / 50), step = r.length / n;
  const span = (reach: number): [number, number] | null => {
    let lo = -1, hi = -1;
    for (let k = 0; k <= n; k++) if (on(at(k * step), reach)) { if (lo < 0) lo = k * step; hi = k * step; }
    return lo < 0 ? null : [lo, hi];
  };
  const near = span(FLOOR_REACH), exact = span(1);
  if (!near || !exact) return r; // not this floor's: touchesFloor says so
  const lo = near[0] > MIN_TAIL ? exact[0] : 0, hi = r.length - near[1] > MIN_TAIL ? exact[1] : r.length;
  return lo === 0 && hi === r.length ? r : { ...r, a: at(lo), b: at(hi), length: hi - lo };
}

/** how far beyond the wall's end a column may stand and still be where the beam ends, mm */
const END_REACH = 600;
/**
 * A sloped wall is read where its two faces overlap, so its ends stop short of the corner or of the column it runs
 * into (on a mosque, against the office's own beam sheet: the line, the width and the angle were exact, the ends 36
 * to 324 mm short). The beam runs on, along its own line, to the column that stands on that line just beyond.
 */
function toColumns(layout: Layout, r: SlopedRun, onEdge: (p: Pt) => boolean): SlopedRun {
  if (r.length < 1) return r;
  const ux = (r.b.x - r.a.x) / r.length, uy = (r.b.y - r.a.y) / r.length;
  let lo = 0, hi = r.length;
  for (const c of layout.columns) {
    const dx = c.at.x - r.a.x, dy = c.at.y - r.a.y;
    if (Math.abs(dx * -uy + dy * ux) > 400) continue;
    const s = dx * ux + dy * uy;
    // farther — over the wall's last window — only while the slab's edge goes on along the line
    const goes = (t: number) => onEdge({ x: r.a.x + ux * t, y: r.a.y + uy * t });
    if (s < 0 && (s >= -END_REACH || (s >= -SLOPED_WALL_GAP && goes(s / 2)))) lo = Math.min(lo, s);
    if (s > r.length && (s <= r.length + END_REACH || (s <= r.length + SLOPED_WALL_GAP && goes((r.length + s) / 2)))) hi = Math.max(hi, s);
  }
  if (lo === 0 && hi === r.length) return r;
  return { ...r, a: { x: r.a.x + ux * lo, y: r.a.y + uy * lo }, b: { x: r.a.x + ux * hi, y: r.a.y + uy * hi }, length: hi - lo };
}

/** is a point on the slab's edge, along a sloped wall the slab was cut by (slabEdges.ts)? */
function edgeTest(layout: Layout): (p: Pt) => boolean {
  const cells = layout.edgeCells ?? [], xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  return (p) => cells.some((c) => Math.abs((p.x - c.line.a.x) * c.line.nx + (p.y - c.line.a.y) * c.line.ny) <= 150 && p.x >= xs[c.xi] - 300 && p.x <= xs[c.xi + 1] + 300 && p.y >= ys[c.yi] - 300 && p.y <= ys[c.yi + 1] + 300);
}

function wallRunsOf(layout: Layout, walls: OffAxisWall[]): SlopedRun[] {
  const base = slopedRuns(walls);
  const cells = layout.edgeCells ?? [];
  if (!cells.length) return base;
  const onEdge = edgeTest(layout);
  const out: SlopedRun[] = [];
  const taken = new Set<SlopedRun>();
  for (const w of slopedRuns(walls, SLOPED_WALL_GAP)) {
    const ux = (w.b.x - w.a.x) / w.length, uy = (w.b.y - w.a.y) / w.length;
    const along = (p: Pt) => (p.x - w.a.x) * ux + (p.y - w.a.y) * uy, off = (p: Pt) => Math.abs((p.x - w.a.x) * -uy + (p.y - w.a.y) * ux);
    const parts = base.filter((r) => !taken.has(r) && off(r.a) <= 150 && off(r.b) <= 150 && along(r.a) >= -150 && along(r.b) <= w.length + 150 && along(r.b) >= -150 && along(r.a) <= w.length + 150)
      .map((r) => ({ r, lo: Math.min(along(r.a), along(r.b)), hi: Math.max(along(r.a), along(r.b)) }))
      .sort((p, q) => p.lo - q.lo);
    if (parts.length < 2) continue;
    // every window between them is on the slab's edge
    const bridged = parts.slice(1).every((p, k) => { const m = (parts[k].hi + p.lo) / 2; return onEdge({ x: w.a.x + ux * m, y: w.a.y + uy * m }); });
    if (!bridged) continue;
    for (const p of parts) taken.add(p.r);
    out.push(w);
  }
  return [...out, ...base.filter((r) => !taken.has(r))];
}

/**
 * The wall is this floor's: a third of it at least lies in slab panels' rectangles, or within reach of one, or both its ends do (a cut corner). (A 10 m
 * line of a roof truss, on a mosque's gallery plan, touched the floor with one end only and was given a beam that
 * hung in the air.)
 */
export function touchesFloor(layout: Layout, r: { a: Pt; b: Pt }): boolean {
  let on = 0, ends = 0;
  for (let k = 0; k <= 8; k++) {
    const p = { x: r.a.x + ((r.b.x - r.a.x) * k) / 8, y: r.a.y + ((r.b.y - r.a.y) * k) / 8 };
    if (layout.slabs.some((s) => p.x >= s.min.x - FLOOR_REACH && p.x <= s.max.x + FLOOR_REACH && p.y >= s.min.y - FLOOR_REACH && p.y <= s.max.y + FLOOR_REACH)) { on++; if (k === 0 || k === 8) ends++; }
  }
  return on >= 3 || ends === 2;
}

/**
 * Sloped walls long enough for a beam that touch no slab of this floor: something standing beside the building
 * (a minaret's base, a fence, a kiosk). No beam is designed for them — they are not this floor's — and the design
 * says how many were left.
 */
export function detachedSlopedWalls(layout: Layout, walls: OffAxisWall[]): SlopedRun[] {
  if (!layout.slabs.length) return [];
  return beamRuns(layout, walls).filter((r) => r.length >= MIN_RUN && !touchesFloor(layout, r));
}

/** a grid beam that ends on a sloped beam there loads it, and does not hold it */
const restsOn = (bm: Layout["beams"][number], r: { a: Pt; b: Pt }) => (["a", "b"] as const).find((e) => bm.onSloped?.[e] === "rests" && distToSeg(bm[e], r.a, r.b) <= 150);

/** the walls that get a beam on this floor, each beam with its ends on supports where there are any; and those that get none and stand on the slab */
function heldRuns(layout: Layout, inputs: DesignInputs, walls: OffAxisWall[]): { runs: SlopedRun[]; onSlab: SlopedRun[] } {
  if (!layout.slabs.length) return { runs: [], onSlab: [] };
  // the building's box, a little wider: a run outside it is not this floor's
  const x0 = Math.min(...layout.slabs.map((p) => p.min.x)) - 600, x1 = Math.max(...layout.slabs.map((p) => p.max.x)) + 600;
  const y0 = Math.min(...layout.slabs.map((p) => p.min.y)) - 600, y1 = Math.max(...layout.slabs.map((p) => p.max.y)) + 600;
  const inBox = (p: Pt) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  const out = new Set(layout.skipSloped ?? []); // taken out by the engineer: it holds nothing
  const all = beamRuns(layout, walls)
    .filter((r) => r.length >= MIN_RUN && inBox(r.a) && inBox(r.b) && touchesFloor(layout, r))
    // a beam of the grid already runs under it, between columns moved onto the wall (layout.ts): no second beam
    .filter((r) => layout.beams.filter((bm) => bm.skew && bm.carriesWall && distToSeg(bm.a, r.a, r.b) <= 300 && distToSeg(bm.b, r.a, r.b) <= 300).reduce((s, bm) => s + bm.length, 0) < 0.6 * r.length)
    .sort((p, q) => q.length - p.length);
  const kept = all.filter((r) => !out.has(slopedKey(r))), gone = all.filter((r) => out.has(slopedKey(r)));
  const held = holdSlopedEnds(layout, kept, { holds: (bm) => !kept.some((r) => restsOn(bm, r)), maxSpan: inputs.maxSpan, columnReach: COLUMN_REACH, beamReach: BEAM_REACH, minRun: MIN_RUN });
  const place = new Map(all.map((r, i) => [slopedKey(r), i])); // the names (SB1, SB2 …) go by the walls, whatever became of the beams
  return { runs: [...held.runs, ...gone].sort((p, q) => place.get(slopedKey(p))! - place.get(slopedKey(q))!), onSlab: held.onSlab };
}

/** Sloped walls inside the floor with no beam of their own: short, with no support near. They stand on the slab, which carries them. */
export const slopedWallsOnSlab = (layout: Layout, inputs: DesignInputs, walls: OffAxisWall[]): SlopedRun[] => heldRuns(layout, inputs, walls).onSlab;

function impl(layout: Layout, slabT: number, inputs: DesignInputs, walls: OffAxisWall[], free: FreeBeam[]): SlopedBeamDesign[] {
  const out: SlopedBeamDesign[] = [];
  if (!layout.slabs.length) return out;
  const gx = layout.grid.x.map((g) => g.pos), gy = layout.grid.y.map((g) => g.pos);
  const wallRuns: (SlopedRun & { free?: FreeBeam })[] = heldRuns(layout, inputs, walls).runs;
  // the beams the engineer drew: each exactly as drawn — not joined, not dropped for being short or outside
  const drawn: (SlopedRun & { free?: FreeBeam })[] = free
    .map((f) => ({ a: f.a, b: f.b, thickness: f.wall ?? 0, length: dist(f.a, f.b), free: f }))
    .filter((r) => r.length >= 300);
  const runs = [...wallRuns, ...drawn];
  // From one of the architect's columns to another a sloped wall's beam is one span, as far as the grid's own beams may go
  // (1.6 of the allowed span): he left the façade between them clear, and a support there would stand in its window. Only
  // when no section carries that is it given supports in between.
  const onArch = (p: Pt) => layout.columns.some((c) => c.arch && dist(c.at, p) <= COLUMN_REACH);
  const clearSpan = (r: SlopedRun & { free?: FreeBeam }) => !r.free && r.length > inputs.maxSpan * 1.05 && r.length <= inputs.maxSpan * 1.6 && onArch(r.a) && onArch(r.b);
  const settled = new Set<SlopedRun>();
  for (const { r, whole } of runs.flatMap((r) => (clearSpan(r) ? [{ r, whole: true }, { r, whole: false }] : [{ r, whole: false }]))) {
    if (settled.has(r)) continue;
    // where it can rest along its way: the two ends, every column standing on its
    // line and every grid beam it crosses; a stretch still longer than the
    // allowed span is divided equally
    const ux = (r.b.x - r.a.x) / r.length, uy = (r.b.y - r.a.y) / r.length;
    const stops: number[] = [0, r.length];
    const addStop = (s: number) => { if (s > 400 && s < r.length - 400 && stops.every((q) => Math.abs(q - s) > 800)) stops.push(s); };
    for (const c of layout.columns) {
      const s = (c.at.x - r.a.x) * ux + (c.at.y - r.a.y) * uy;
      if (Math.abs((c.at.x - r.a.x) * -uy + (c.at.y - r.a.y) * ux) <= 400) addStop(s);
    }
    // a grid beam whose end RESTS on this one loads it, and does not hold it
    const resting = (bm: Layout["beams"][number]) => restsOn(bm, r);
    const carries: NonNullable<SlopedBeamDesign["carries"]> = [];
    for (const bm of layout.beams) {
      const end = resting(bm);
      if (end) { carries.push({ at: bm[end], ref: bm.id, P: endReaction(layout, bm, slabT, inputs) }); continue; }
      const s = crossing(r.a, r.b, bm.a, bm.b);
      if (s !== null) addStop(s * r.length);
    }
    stops.sort((p, q) => p - q);
    // A beam under a wall longer than the allowed span is given supports in between (columns to add). A beam the
    // engineer drew is not: its span is the one he drew, between the columns and beams it really meets — an
    // imagined support in its middle would be a change to his drawing. Its depth answers for the span.
    for (let k = 0; !r.free && !whole && k + 1 < stops.length; k++) {
      const gap = stops[k + 1] - stops[k];
      const parts = Math.ceil(gap / (inputs.maxSpan * 1.05));
      for (let j = 1; j < parts; j++) stops.splice(k + j, 0, stops[k] + (gap * j) / parts);
      k += parts - 1;
    }
    const n = stops.length - 1;
    // designed for its longest span
    const span = Math.max(...stops.slice(1).map((s, k) => s - stops[k])), L = span / 1000;
    // where the wall is the slab's edge the beam takes its share of the slab: in every
    // cell the edge runs through, half of the real slab there (no more than a strip
    // half the cell's short side deep)
    let trib = 0; // m²
    const counted = new Set<string>();
    for (const c of layout.edgeCells ?? []) {
      const cx0 = c.host?.min.x ?? gx[c.xi], cx1 = c.host?.max.x ?? gx[c.xi + 1], cy0 = c.host?.min.y ?? gy[c.yi], cy1 = c.host?.max.y ?? gy[c.yi + 1];
      if (counted.has(`${cx0},${cy0}`)) continue; // a cell cut by a drawn column's axis is one cell
      counted.add(`${cx0},${cy0}`);
      const len = clippedLength(r.a, r.b, cx0, cy0, cx1, cy1);
      if (len < 150) continue;
      trib += Math.min(c.host?.area ?? c.area, (len / 1000) * (Math.min(cx1 - cx0, cy1 - cy0) / 1000)) / 2;
    }
    // a beam the engineer drew inside the floor takes the slab nearer to it than to the panel's other supports
    if (r.free) trib += slabShareOfDrawnBeam(layout, r.a, r.b, drawn.filter((o) => o !== r));
    // the beams resting on it, as the uniform load of the same moment (P·L/4 = w·L²/8) on the span that has the most
    // of them; its shear, w·L/2 = P, is more than the P/2 to P it gives: on the safe side
    const along = (p: Pt) => (p.x - r.a.x) * ux + (p.y - r.a.y) * uy;
    const onSpan = Math.max(0, ...stops.slice(1).map((s, k) => carries.filter((c) => along(c.at) >= stops[k] && along(c.at) <= s).reduce((q, c) => q + c.P, 0)));
    const restDead = (2 * onSpan) / L / DEAD_FACTOR;
    const perM = trib / (r.length / 1000); // m² of slab on a metre of beam
    const slabDead = perM * ((slabT / 1000) * CONCRETE_UNIT + inputs.floorCover), slabLive = perM * inputs.liveLoad;
    // the terrace standing out from it (terraceBands.ts), ultimate
    const terrace = r.free ? 0 : bandLoadOn(layout, r.a, r.b, slabT, inputs);
    const b0 = r.free?.width ?? (span > 7000 ? 300 : 250);
    const div = n > 1 ? 10 : 8;
    const bare = noSlabBeside(layout, r.a, r.b);
    // a section the engineer fixed is checked as it is: one depth, and no other is tried
    const fixedH = r.free?.depth;
    const wallKn = (h: number) => (r.thickness / 1000) * (Math.max(0, inputs.floorHeight - h) / 1000) * inputs.wallUnitWeight;
    let res: Omit<SlopedBeamDesign, "id" | "supports" | "a" | "b" | "length" | "span" | "spans" | "angle"> | null = null;
    /** the forces of the last depth tried, for a drawn beam that no depth carries */
    let tried: { b0: number; h: number; wu: number; mPos: number; mNeg: number; vu: number } | null = null;
    // (a drawn beam so long that even its first depth is beyond 1.2 m is tried at 1.2 m, so that it is listed and not skipped)
    for (let h = fixedH ?? Math.min(r.free ? 1200 : Infinity, Math.max(PRACTICE_MIN_BEAM_DEPTH, up(span / (div + 2), 50))); h <= (fixedH ?? 1200); h += 50) {
      const wd0 = wallKn(h) + (b0 / 1000) * (webDepth({ h, bare }, slabT) / 1000) * CONCRETE_UNIT + slabDead + restDead, wd = wd0 + terrace / DEAD_FACTOR; // service, kN/m
      const wu = gravityUltimate(wd0, slabLive) + terrace;
      const mPos = (wu * L * L) / div, mNeg = n > 1 ? (wu * L * L) / 10 : 0;
      const vu = ((wu * L) / 2) * (n > 1 ? 1.15 : 1);
      tried = { b0, h, wu: Math.round(wu * 10) / 10, mPos: Math.round(mPos * 10) / 10, mNeg: Math.round(mNeg * 10) / 10, vu: Math.round(vu * 10) / 10 };
      const d = h - BEAM_COVER - 8 - 10;
      const asPos = flexureSteel(mPos, b0, d, inputs.fcu, inputs.fy);
      const asNeg = flexureSteel(mNeg, b0, d, inputs.fcu, inputs.fy);
      const qu = (vu * 1000) / (b0 * d);
      const stirrups = qu > shearQmax(inputs.fcu) ? null : beamStirrups(qu, b0, d, inputs.fcu);
      if (asPos === null || asNeg === null || stirrups === null) {
        if (fixedH === undefined) continue;
        // the engineer's own section does not carry it: said so with the forces it has to carry — not enlarged, not dropped
        const none = beamBars(area(12) * 2, b0);
        res = {
          b0, h, wu: Math.round(wu * 10) / 10, mPos: Math.round(mPos * 10) / 10, mNeg: Math.round(mNeg * 10) / 10, vu: Math.round(vu * 10) / 10,
          bottom: none, top: none, stirrups: "—", ok: false, slab: Math.round(trib * 10) / 10, deflection: { total: 0, allowed: 0, ok: false },
        };
        break;
      }
      const asMin = beamMinSteel(inputs.fcu, inputs.fy, b0, d), floor = beamFloorSteel(inputs.fcu, inputs.fy, b0, h);
      const pick = (as: number) => Math.max(as, Math.min(asMin, 1.3 * as), floor, area(12) * 2);
      const bottom = beamBars(pick(asPos), b0);
      const top = beamBars(Math.max(mNeg > 0 ? pick(asNeg) : area(12) * 2, BEAM_TOP_SHARE * bottom.area), b0);
      const fixedEnd = ((wd + slabLive) * L * L) / 12;
      const endM = n > 1 ? Math.min(fixedEnd, (mNeg * (wd + slabLive)) / wu) : 0;
      // the middle spans of a continuous run are held at both ends, the end spans at one: the end span governs
      const defl = beamDeflection({ b: b0, h, d, as: bottom.area, L: span, wd, wl: slabLive, m1: endM, m2: 0, fcu: inputs.fcu, brittle: r.thickness > 0 });
      res = {
        b0, h, wu: Math.round(wu * 10) / 10, mPos: Math.round(mPos * 10) / 10, mNeg: Math.round(mNeg * 10) / 10, vu: Math.round(vu * 10) / 10,
        bottom, top, stirrups, ok: true, slab: Math.round(trib * 10) / 10,
        deflection: { total: Math.round(defl.total * 10) / 10, allowed: Math.round(defl.allowed * 10) / 10, ok: defl.ok },
      };
      if (defl.ok) break;
    }
    // A beam the engineer drew that no depth up to 1.2 m carries is NOT dropped: it is listed as failing, with the
    // forces it would have to carry, so that he sees it and shortens it or puts a support under it. (A beam the
    // platform itself proposed under a wall is left out as before: the wall then stays on its slab.)
    if (!res && r.free && tried) {
      const none = beamBars(area(12) * 2, tried.b0);
      res = { ...tried, bottom: none, top: none, stirrups: "—", ok: false, slab: Math.round(trib * 10) / 10, deflection: { total: 0, allowed: 0, ok: false } };
    }
    if (!res) continue;
    if (!res.deflection.ok) res.ok = false;
    if (whole && !res.ok) continue; // divided, then
    settled.add(r);
    const drawnAs = r.free ? { freeUid: r.free.uid, ...(fixedH !== undefined || r.free.width !== undefined ? { fixed: true } : {}) } : {};
    // supports: the two ends and every span's end between them
    const supports: SlopedSupport[] = [];
    for (let k = 0; k <= n; k++) {
      const at: Pt = { x: r.a.x + ux * stops[k], y: r.a.y + uy * stops[k] };
      const inner = k > 0 && k < n;
      // half of each span beside it, more at an inner support of a continuous beam
      const share = ((k > 0 ? stops[k] - stops[k - 1] : 0) + (k < n ? stops[k + 1] - stops[k] : 0)) / 2000;
      const reaction = Math.round(res.wu * share * (inner ? (n === 2 ? 1.25 : 1.1) : n > 1 ? 0.9 : 1));
      const col = layout.columns.map((c) => ({ c, d: dist(c.at, at) })).sort((p, q) => p.d - q.d)[0];
      if (col && col.d <= COLUMN_REACH) { supports.push({ at, kind: "column", ref: col.c.id, reaction }); continue; }
      const bm = layout.beams.filter((b) => !resting(b)).map((b) => ({ b, d: distToSeg(at, b.a, b.b) })).sort((p, q) => p.d - q.d)[0];
      if (bm && bm.d <= BEAM_REACH) { supports.push({ at, kind: "beam", ref: bm.b.id, reaction }); continue; }
      supports.push({ at, kind: "new", reaction });
    }
    let angle = (Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x) * 180) / Math.PI;
    if (angle < 0) angle += 180;
    out.push({ id: `SB${out.length + 1}`, a: r.a, b: r.b, length: Math.round(r.length), span: Math.round(span), spans: n, angle: Math.round(angle), ...res, supports, ...(carries.length ? { carries } : {}), ...(r.wall ? { wall: r.wall } : {}), ...drawnAs });
  }
  // sloped beams that meet: the later one shares the support the earlier has there,
  // or rests on the earlier beam itself
  for (let i = 0; i < out.length; i++) {
    for (const s of out[i].supports) {
      if (s.kind !== "new") continue;
      const shared = out.slice(0, i).find((o) => o.supports.some((q) => dist(q.at, s.at) <= 600));
      if (shared) { s.kind = "shared"; s.ref = shared.id; continue; }
      const on = out.find((o, j) => j !== i && distToSeg(s.at, o.a, o.b) <= 400 && !o.supports.some((q) => dist(q.at, s.at) <= 600));
      if (on) { s.kind = "sloped"; s.ref = on.id; }
    }
  }
  // a beam resting on a beam hangs from it: the stirrups that lift its reaction
  for (const o of out) for (const s of o.supports) if ((s.kind === "beam" || s.kind === "sloped") && s.reaction > 0) s.hangers = hangerStirrups(s.reaction);
  return out;
}

/** where segment a–b is crossed by c–d: the share of a–b's length (0…1), or null */
/** the ultimate reaction of a grid beam at an end: half of it with half the slab each side, its web and its wall */
function endReaction(layout: Layout, bm: Layout["beams"][number], slabT: number, inputs: DesignInputs): number {
  const g = bm.axis === "X" ? layout.grid.y : layout.grid.x, L = bm.length / 1000;
  const along = bm.axis === "X" ? layout.grid.x : layout.grid.y;
  // the cells beside it: the widest on each side
  const wide = (line: number) => { let w = 0; for (let k = bm.from; k < bm.to; k++) { const [i, j] = bm.axis === "X" ? [k, line] : [line, k]; if (layout.inside[i]?.[j] && along[k + 1]) w = Math.max(w, g[line + 1].pos - g[line].pos); } return w / 1000; };
  const strip = Math.min(L, ((bm.line > 0 ? wide(bm.line - 1) : 0) + (bm.line + 1 < g.length ? wide(bm.line) : 0)) / 2);
  const slab = DEAD_FACTOR * ((slabT / 1000) * CONCRETE_UNIT + inputs.floorCover) + LIVE_FACTOR * inputs.liveLoad;
  const h = Math.max(PRACTICE_MIN_BEAM_DEPTH, bm.length / 10);
  const line = DEAD_FACTOR * (0.25 * (Math.max(0, h - slabT) / 1000) * CONCRETE_UNIT + (carriedWall(bm) ? (carriedWall(bm) / 1000) * (Math.max(0, inputs.floorHeight - h) / 1000) * inputs.wallUnitWeight : 0));
  return Math.round((governing(slab * strip + line, LIVE_FACTOR * inputs.liveLoad * strip) * L) / 2);
}

function crossing(a: Pt, b: Pt, c: Pt, d: Pt): number | null {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den, v = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
  return t >= 0 && t <= 1 && v >= 0 && v <= 1 ? t : null;
}

/** No steel was found for its section: the bars in its design only hold the place (the sheets and the bar schedule leave them out). */
export const undesigned = (b: { ok: boolean; stirrups: string }) => !b.ok && b.stirrups === "—";
