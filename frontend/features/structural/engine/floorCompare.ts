// Two floors of the building laid over each other: which columns go through, which are on one floor only, which stand
// a little off the one under them, and which beams one floor has and the other has not. By place, on the building's
// own axes: the elements of two floors are numbered apart, so their labels say nothing.
import type { Layout, Pt } from "./types";

/** columns closer than this are the same column, mm */
export const SAME_COLUMN = 150;
/** …and up to this far, one beside the other: a column that is off the one of the other floor, mm */
export const OFFSET_COLUMN = 800;
/** a point of a beam closer than this to a beam of the other floor is on it, mm */
const ON_BEAM = 120;

type Line = { id: string; a: Pt; b: Pt };
export interface FloorCompare {
  /** on both floors, at the same place */
  through: { id: string; at: Pt }[];
  /** on this floor only / on the other floor only */
  here: { id: string; at: Pt }[];
  there: { id: string; at: Pt }[];
  /** on both, but apart: `at` here, `from` on the other floor, `d` mm */
  offset: { id: string; at: Pt; from: Pt; d: number }[];
  /** beams of the other floor to draw under this one, and those this floor has no beam along */
  beams: Line[];
  beamsThere: Line[];
  beamsHere: Line[];
}

const toSegment = (p: Pt, a: Pt, b: Pt) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const u = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy);
};
/** the beams with no beam of the other floor along at least a part of them (a floor cuts its beams at its own columns) */
const without = (list: Line[], other: Line[]) =>
  list.filter((b) => [0.15, 0.3, 0.5, 0.7, 0.85].some((u) => {
    const p = { x: b.a.x + (b.b.x - b.a.x) * u, y: b.a.y + (b.b.y - b.a.y) * u };
    return !other.some((o) => toSegment(p, o.a, o.b) <= ON_BEAM);
  }));

export function compareFloors(here: Pick<Layout, "columns" | "beams">, there: Pick<Layout, "columns" | "beams">, slopedHere: Line[] = [], slopedThere: Line[] = []): FloorCompare {
  // the nearest pairs first, so that a column is not taken by a farther one
  const pairs = here.columns.flatMap((c, i) => there.columns.map((q, j) => ({ i, j, d: Math.hypot(c.at.x - q.at.x, c.at.y - q.at.y) }))).filter((p) => p.d <= OFFSET_COLUMN).sort((a, b) => a.d - b.d);
  const ofHere = new Map<number, { j: number; d: number }>(), usedThere = new Set<number>();
  for (const p of pairs) if (!ofHere.has(p.i) && !usedThere.has(p.j)) { ofHere.set(p.i, p); usedThere.add(p.j); }
  const out: FloorCompare = { through: [], here: [], there: [], offset: [], beams: [], beamsThere: [], beamsHere: [] };
  here.columns.forEach((c, i) => {
    const p = ofHere.get(i);
    if (!p) out.here.push({ id: c.id, at: c.at });
    else if (p.d <= SAME_COLUMN) out.through.push({ id: c.id, at: c.at });
    else out.offset.push({ id: c.id, at: c.at, from: there.columns[p.j].at, d: Math.round(p.d) });
  });
  there.columns.forEach((c, j) => { if (!usedThere.has(j)) out.there.push({ id: c.id, at: c.at }); });
  const line = (b: Line): Line => ({ id: b.id, a: b.a, b: b.b });
  const bHere = [...here.beams, ...slopedHere].map(line), bThere = [...there.beams, ...slopedThere].map(line);
  out.beams = bThere;
  out.beamsThere = without(bThere, bHere);
  out.beamsHere = without(bHere, bThere);
  return out;
}
