// What the engineer selected, and what his saved edits point at, must stay the SAME element when the plan is laid out
// again. A label — C7, B12, SB3 — is a number on the sheet: every layout numbers the elements afresh, so after an edit
// the label can belong to another element. Kept by label, a selection (or a delete waiting for a yes) then acts on
// whichever element holds the label now.
//
// So a selection carries where the element IS (freeElements.ts: columnUid, beamUid, slabUid; a beam under a sloped
// wall by its wall, or by the drawn beam it is), and is found again by that.
import type { Layout, Pt } from "./types";
import type { LayoutEdits } from "./edits";
import { beamUid, columnUid, openingKey, slabUid, slopedKey } from "./freeElements";

export type SelKind = "column" | "beam" | "slab" | "sloped" | "opening" | "cut" | "fslab";
export interface Sel { kind: SelKind; id: string; uid?: string }
/** the beams off the grid, as far as a selection needs them */
export interface SlopedRef { id: string; a: Pt; b: Pt; wall?: { a: Pt; b: Pt }; freeUid?: string }

const slopedUid = (b: SlopedRef) => b.freeUid ?? slopedKey(b);

/** The selection with where its element is, read from the layout it was picked on. */
export function stampSelection<T extends Sel>(q: T, layout: Layout, sloped: SlopedRef[]): T {
  if (q.kind === "column") { const c = layout.columns.find((x) => x.id === q.id); return c ? { ...q, uid: columnUid(c) } : q; }
  if (q.kind === "beam") { const b = layout.beams.find((x) => x.id === q.id); return b ? { ...q, uid: beamUid(b) } : q; }
  if (q.kind === "slab") { const s = layout.slabs.find((x) => x.id === q.id); return s ? { ...q, uid: slabUid(s) } : q; }
  if (q.kind === "sloped") { const b = sloped.find((x) => x.id === q.id); return b ? { ...q, uid: slopedUid(b) } : q; }
  return q; // an opening, a cut, a drawn slab: named by its place or its own key already
}

/**
 * The same element on this layout, under the label it has here — or null when it is no longer there. A selection with
 * no place on it (made before this, or of a kind named by its own key) is looked up by its label, as before.
 */
export function resolveSelection<T extends Sel>(q: T, layout: Layout, sloped: SlopedRef[]): T | null {
  if (q.kind === "column") { const c = q.uid ? layout.columns.find((x) => columnUid(x) === q.uid) : layout.columns.find((x) => x.id === q.id); return c ? { ...q, id: c.id } : null; }
  if (q.kind === "beam") { const b = q.uid ? layout.beams.find((x) => beamUid(x) === q.uid) : layout.beams.find((x) => x.id === q.id); return b ? { ...q, id: b.id } : null; }
  if (q.kind === "slab") { const s = q.uid ? layout.slabs.find((x) => slabUid(x) === q.uid) : layout.slabs.find((x) => x.id === q.id); return s ? { ...q, id: s.id } : null; }
  if (q.kind === "sloped") { const b = q.uid ? sloped.find((x) => slopedUid(x) === q.uid) : sloped.find((x) => x.id === q.id); return b ? { ...q, id: b.id } : null; }
  if (q.kind === "opening") return (layout.openings ?? []).some((o) => openingKey(o) === q.id) ? q : null;
  if (q.kind === "cut") return (layout.slabCuts ?? []).some((c) => c.uid === q.id) ? q : null;
  return (layout.freeSlabs ?? []).some((c) => c.uid === q.id) ? q : null;
}

/**
 * Saved edits that point at nothing on this drawing as it is read now: a column or a beam keyed beyond the grid, a
 * beam under a sloped wall taken out whose wall is no longer read that way, an opening taken out that is no longer
 * read. They change nothing — and the engineer who made them should know they did not come back.
 * `slopedKeys`: the keys of the walls a beam is designed under now; `openingKeys`: of the openings read from the drawing.
 */
export function staleEdits(edits: LayoutEdits, gridX: number, gridY: number, slopedKeys: Set<string>, openingKeys: Set<string>): { columns: number; beams: number; sloped: number; openings: number; total: number } {
  let columns = 0, beams = 0;
  for (const k of Object.keys(edits.columns ?? {})) { const [i, j] = k.split(",").map(Number); if (!(i >= 0 && i < gridX && j >= 0 && j < gridY)) columns++; }
  for (const k of Object.keys(edits.beams ?? {})) {
    const m = /^([XY]):(\d+),(\d+)$/.exec(k);
    if (!m) { beams++; continue; }
    const a = Number(m[2]), b = Number(m[3]);
    if (m[1] === "X" ? !(a < gridY && b < gridX - 1) : !(a < gridX && b < gridY - 1)) beams++;
  }
  const sloped = (edits.free?.removedSloped ?? []).filter((k) => !slopedKeys.has(k)).length;
  const openings = (edits.free?.removedOpenings ?? []).filter((k) => !openingKeys.has(k)).length;
  return { columns, beams, sloped, openings, total: columns + beams + sloped + openings };
}

const nearest = (grid: number[], pos: number, tol: number): number => {
  let best = -1, d = tol;
  grid.forEach((v, k) => { const q = Math.abs(v - pos); if (q < d) { d = q; best = k; } });
  return best;
};

/**
 * A hall's overrides ("no column here", "its grid beam here") are keyed by the grid they were made on. On a grid with
 * axes added or taken away they are moved to where the same places are now: a column key to the crossing at the same
 * position, a beam key to every edge of the new grid between its two old ends. A key whose axis is gone is dropped.
 */
export function remapGridKeys(
  keys: { columns: Record<string, boolean>; beams: Record<string, boolean> },
  from: { x: number[]; y: number[] },
  to: { x: number[]; y: number[] },
  /** how far an axis may be from its old place and still be that axis, mm */
  tol = 1,
): { columns: Record<string, boolean>; beams: Record<string, boolean> } {
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, k) => Math.abs(v - b[k]) < 1);
  if (same(from.x, to.x) && same(from.y, to.y)) return keys;
  const at = (grid: number[], pos: number | undefined) => (pos === undefined ? -1 : nearest(grid, pos, tol));
  const columns: Record<string, boolean> = {}, beams: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(keys.columns)) {
    const [i, j] = k.split(",").map(Number);
    const ni = at(to.x, from.x[i]), nj = at(to.y, from.y[j]);
    if (ni >= 0 && nj >= 0) columns[`${ni},${nj}`] = v;
  }
  for (const [k, v] of Object.entries(keys.beams)) {
    const m = /^([XY]):(\d+),(\d+)$/.exec(k);
    if (!m) continue;
    const line = Number(m[2]), e = Number(m[3]);
    const along = m[1] === "X" ? { from: from.x, to: to.x } : { from: from.y, to: to.y }, across = m[1] === "X" ? { from: from.y, to: to.y } : { from: from.x, to: to.x };
    const nl = at(across.to, across.from[line]), a = at(along.to, along.from[e]), b = at(along.to, along.from[e + 1]);
    if (nl < 0 || a < 0 || b < 0) continue;
    for (let n = a; n < b; n++) beams[`${m[1]}:${nl},${n}`] = v;
  }
  return { columns, beams };
}
