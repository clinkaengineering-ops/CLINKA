// Elements the engineer draws himself, anywhere on the plan — not switched on at
// a crossing of two axes.
//
// The model is a grid: a column is a crossing, a beam an edge between two
// crossings. A drawn element is kept as what the engineer drew (its points, its
// size, a key of its own) and is brought into that model by the paths the
// engine already designs and analyses:
//
//  · a free COLUMN gets an axis through it each way (an existing axis within
//    30 cm is used instead, and the move is reported — never hidden), is
//    switched on at that crossing, and keeps the size and angle it was given;
//  · a free BEAM, in any direction, is designed with the beams under sloped
//    walls (slopedBeams.ts): it rests on the columns and beams it meets, is in
//    the analysis model, the 3-D view, the sheets and the bar schedule.
//
// What a free beam does NOT do yet: divide the slab it crosses. The slab keeps
// spanning between the grid's beams, so no slab load is put on a free beam
// inside the floor. The design says so wherever a free beam is listed.
import type { LayoutEdits } from "./edits";
import { addAxis, MIN_AXIS_GAP } from "./edits";
import type { Beam, Column, Pt, SlabPanel } from "./types";

export interface FreeColumn {
  /** its own key, given when it is drawn; never reused */
  uid: string;
  at: Pt;
  /** size along its own sides, mm (a round column: w = h = diameter) */
  w: number;
  h: number;
  round?: boolean;
  /** turned by this angle from the X axis, degrees */
  angle?: number;
}

export interface FreeBeam {
  uid: string;
  a: Pt;
  b: Pt;
  /** its section when the engineer fixes it, mm; left out, the engine sizes it */
  width?: number;
  depth?: number;
  /** thickness of a wall standing on it, mm (0 or left out: none) */
  wall?: number;
  /** made from a line of the original drawing: the layer that line is on (the drawing itself is never changed) */
  src?: { layer: string };
}

/** a hole through the slab the engineer drew: a rectangle along the axes */
export interface FreeOpening {
  uid: string;
  /** its centre and its sides along X and Y, mm */
  at: Pt;
  w: number;
  h: number;
  /** made from a boundary of the original drawing: the layer of its lines */
  src?: { layer: string };
}

export interface FreeElements {
  columns?: FreeColumn[];
  beams?: FreeBeam[];
  openings?: FreeOpening[];
  /** openings the platform read from the drawing that the engineer took out, by openingKey */
  removedOpenings?: string[];
  /**
   * beams under sloped walls that the engineer took out, by slopedKey. The WALL stays: its weight is on the slab
   * panel it stands on, as before — only the beam under it is no longer designed. The design says so.
   */
  removedSloped?: string[];
  /** pieces cut out of the slabs (slabCuts.ts) */
  cuts?: import("./slabCuts").SlabCut[];
  /** slabs drawn where the platform read none (freeSlabs.ts) */
  slabs?: import("./freeSlabs").FreeSlab[];
  /** what the engineer said of the walls round the lifts (liftCore.ts): the building's, on every floor */
  cores?: import("./liftCore").LiftCore[];
  /** what the engineer said of the lines drawn outside a floor's edge (standOut.ts) */
  stands?: import("./standOut").Stand[];
  /** on one floor only: drawn elements of the building that this floor does not have, by uid (floorEdits.ts) */
  hidden?: string[];
}

export const hasFree = (f: FreeElements | undefined): boolean => !!(f?.columns?.length || f?.beams?.length || f?.openings?.length || f?.removedOpenings?.length || f?.removedSloped?.length || f?.cuts?.length || f?.slabs?.length || f?.cores?.some((c) => c.concrete) || f?.stands?.some((s) => s.slab));

/** the key of a beam under a sloped wall: the two ends of the WALL's run, to the centimetre (it does not change with edits elsewhere; the beam's own ends do, slopedEnds.ts) */
export const slopedKey = (beam: { a: Pt; b: Pt; wall?: { a: Pt; b: Pt } }): string => {
  const c = (v: number) => Math.round(v / 10), b = beam.wall ?? beam;
  const [p, q] = b.a.x < b.b.x || (b.a.x === b.b.x && b.a.y <= b.b.y) ? [b.a, b.b] : [b.b, b.a];
  return `sb:${c(p.x)},${c(p.y)}-${c(q.x)},${c(q.y)}`;
};

type Opening = { at: Pt; w: number; h: number; kind?: "shaft" | "well"; uid?: string };
/** an opening's key: where its centre is, to the millimetre */
export const openingKey = (o: { at: Pt }): string => `o:${Math.round(o.at.x)},${Math.round(o.at.y)}`;

/**
 * The floor's openings after the engineer's edits: those read from the drawing,
 * less the ones he took out, plus the ones he drew. A drawn opening is a hole in
 * the slab ("well") — not an elevator shaft: it changes the slab it is in, not
 * the building's lateral system.
 */
export function applyFreeOpenings<T extends Opening>(read: T[], free: FreeElements | undefined): (T | Opening)[] {
  if (!free?.openings?.length && !free?.removedOpenings?.length) return read;
  const gone = new Set(free.removedOpenings ?? []);
  return [...read.filter((o) => !gone.has(openingKey(o))), ...(free.openings ?? []).map((o): Opening => ({ at: o.at, w: o.w, h: o.h, kind: "well", uid: o.uid }))];
}

/** Where a free column ended up on the grid. */
export interface PlacedColumn {
  uid: string;
  /** "xi,yi" on the grid after the axes were added */
  key: string;
  at: Pt;
  /** how far it was moved to sit on an axis that was already within 30 cm, mm (0: not moved) */
  moved: number;
}

/** the axis at `pos` is there for a drawn column only */
const withGuest = (e: LayoutEdits, d: "x" | "y", pos: number): LayoutEdits => ({ ...e, guests: { x: e.guests?.x ?? [], y: e.guests?.y ?? [], [d]: [...(e.guests?.[d] ?? []), pos] } });

/**
 * The edits with the axes of the free columns made axes of their own (keys moved with them, as addAxis does) — and
 * nothing else: no column is switched on. An element on the plan carries its index on the grid WITH those axes, so an
 * edit keyed by that index (a column or a beam switched off, an axis moved) must be written on these edits; written on
 * the edits as stored, the key lands one crossing off for everything beyond a free column's axis — the element stays
 * and its neighbour goes. With no free column off the axes the edits come back as they are.
 */
export function bakeFreeAxes(edits: LayoutEdits, baseX: number[], baseY: number[]): LayoutEdits {
  const free = edits.free?.columns ?? [];
  if (!free.length) return edits;
  let e: LayoutEdits = { ...edits, gridX: [...(edits.gridX ?? baseX)], gridY: [...(edits.gridY ?? baseY)], columns: { ...edits.columns } };
  const near = (grid: number[], pos: number) => grid.some((p) => Math.abs(p - pos) < MIN_AXIS_GAP);
  let added = false;
  for (const c of free) {
    const px = Math.round(c.at.x), py = Math.round(c.at.y);
    if (!near(e.gridX!, px)) { const n = addAxis(e, "X", e.gridX!, px); if (n) { e = withGuest(n, "x", px); added = true; } }
    if (!near(e.gridY!, py)) { const n = addAxis(e, "Y", e.gridY!, py); if (n) { e = withGuest(n, "y", py); added = true; } }
  }
  return added ? e : edits;
}

/**
 * The edits with the free columns brought onto the grid: an axis through each
 * (unless one is within MIN_AXIS_GAP), the column switched on at the crossing.
 * Keys of the edits that were there move with the added axes (addAxis).
 */
export function resolveFreeColumns(
  edits: LayoutEdits,
  baseX: number[],
  baseY: number[],
): { edits: LayoutEdits; sizes: Record<string, { w: number; h: number; round?: boolean; angle?: number; uid: string }>; placed: PlacedColumn[] } {
  const free = edits.free?.columns ?? [];
  let e: LayoutEdits = { ...edits, gridX: [...(edits.gridX ?? baseX)], gridY: [...(edits.gridY ?? baseY)], columns: { ...edits.columns } };
  if (!free.length) return { edits, sizes: {}, placed: [] };
  const near = (grid: number[], pos: number) => grid.reduce<number | null>((best, p) => (Math.abs(p - pos) < MIN_AXIS_GAP && (best === null || Math.abs(p - pos) < Math.abs(best - pos)) ? p : best), null);
  // every axis first: an axis added later would move the keys of the columns before it
  const where: { c: FreeColumn; x: number; y: number }[] = [];
  for (const c of free) {
    const px = Math.round(c.at.x), py = Math.round(c.at.y);
    let x = near(e.gridX!, px), y = near(e.gridY!, py);
    if (x === null) { e = withGuest(addAxis(e, "X", e.gridX!, px) ?? e, "x", px); x = px; }
    if (y === null) { e = withGuest(addAxis(e, "Y", e.gridY!, py) ?? e, "y", py); y = py; }
    where.push({ c, x, y });
  }
  const sizes: Record<string, { w: number; h: number; round?: boolean; angle?: number; uid: string }> = {};
  const placed: PlacedColumn[] = [];
  const columns = { ...e.columns };
  for (const { c, x, y } of where) {
    const key = `${e.gridX!.indexOf(x)},${e.gridY!.indexOf(y)}`;
    columns[key] = true;
    sizes[key] = { w: c.w, h: c.h, ...(c.round ? { round: true } : {}), ...(c.angle ? { angle: c.angle } : {}), uid: c.uid };
    placed.push({ uid: c.uid, key, at: { x, y }, moved: Math.round(Math.hypot(x - c.at.x, y - c.at.y)) });
  }
  return { edits: { ...e, columns }, sizes, placed };
}

// A key for an element that does not change when another element is added or
// deleted: where it stands, to the millimetre. (Its label — C7, B12 — is its
// number on the sheet, and sheets are renumbered.)
const r = (v: number) => Math.round(v);
export const columnUid = (c: Pick<Column, "at">): string => `c:${r(c.at.x)},${r(c.at.y)}`;
export const beamUid = (b: Pick<Beam, "a" | "b">): string => {
  const [p, q] = b.a.x < b.b.x || (b.a.x === b.b.x && b.a.y <= b.b.y) ? [b.a, b.b] : [b.b, b.a];
  return `b:${r(p.x)},${r(p.y)}-${r(q.x)},${r(q.y)}`;
};
export const slabUid = (s: Pick<SlabPanel, "min" | "max">): string => `s:${r((s.min.x + s.max.x) / 2)},${r((s.min.y + s.max.y) / 2)}`;

let seq = 0;
/** a key for a newly drawn element */
export const newUid = (kind: "fc" | "fb" | "fo" | "sc" | "fs"): string => `${kind}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
