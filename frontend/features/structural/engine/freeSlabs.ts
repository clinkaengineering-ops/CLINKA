// A slab the engineer draws where the platform read none: a triangle, a
// trapezium, an L, any outline.
//
// How it enters the model — and why this way. The engine carries a slab's load
// through the grid: a slab is the grid cells it covers, its load goes to the
// beams on those cells' edges and from them to the columns at the crossings.
// A slab that floated free of the grid would have no path to the ground. So a
// drawn slab is put INTO the grid:
//
//   1. every grid cell it covers becomes floor (layout.ts, `freeSlabs`): the
//      platform then proposes beams on that cell's edges and columns at its
//      corners, exactly as it does round every slab it read itself — a
//      proposal the engineer reviews with the same tools;
//   2. the part of each such cell the drawn outline does NOT cover is taken
//      out again (the "voids" here, applied by slabCuts.ts), so the slab's
//      real outline is the one drawn: its area, load, plate analysis, 3-D
//      and sheets follow it;
//   3. a side of the drawn outline that is on no axis has no beam under it:
//      it is a free edge, said and marked, unless the engineer draws a beam
//      along it.
//
// What that means for the engineer: the outline must lie within the axes. A
// part beyond the last axis is not slab until an axis is added there — the
// platform says so and never adds the axis (and its columns) by itself.
import type { Layout, Pt } from "./types";
import type { SlabCut } from "./slabCuts";
import { subtractPolygon } from "./polygonCut";
import { clipRect, polygonArea, polygonIssues } from "./polygon";

export interface FreeSlab {
  /** its own key, given when it is drawn */
  uid: string;
  /** its outline, in plan coordinates (mm) */
  poly: Pt[];
}

/** smallest drawn slab (mm²): 0.5 m² */
export const MIN_FREE_SLAB = 5e5;
export const validFreeSlab = (s: FreeSlab): boolean => polygonIssues(s.poly, MIN_FREE_SLAB).length === 0;

/** how near an axis a drawn corner is taken to be ON it (mm) */
export const ON_AXIS = 50;
/**
 * The outline with every corner that is within 5 cm of an axis taken onto that axis. A corner caught on a line of
 * the original drawing is often a millimetre or two off the axis it was meant on; left so, the slab's edge would
 * run beside the beam instead of on it, with a strip a hair wide between them.
 */
export function onAxes(poly: Pt[], xs: number[], ys: number[], tol = ON_AXIS): Pt[] {
  const near = (v: number, arr: number[]) => { let best = v, bd = tol; for (const a of arr) { const d = Math.abs(a - v); if (d <= bd) { bd = d; best = a; } } return best; };
  return poly.map((q) => ({ x: near(q.x, xs), y: near(q.y, ys) }));
}

/** Does the drawn slab cover enough of this grid cell to make it floor? More than a sliver: 0.25 m², and 3 % of the cell. */
export function coversCell(poly: Pt[], min: Pt, max: Pt): boolean {
  const part = clipRect(poly, min, max);
  if (part.length < 3) return false;
  const a = polygonArea(part), cell = (max.x - min.x) * (max.y - min.y);
  return a >= 2.5e5 && a >= 0.03 * cell;
}

/** what of a cell's corners and edges the drawn outlines reach */
export interface DrawnReach {
  /** a corner of the drawn slab is at this point (within 15 cm) */
  node: (p: Pt) => boolean;
  /** the drawn slab runs along this cell edge for 30 cm or more */
  edge: (a: Pt, b: Pt) => boolean;
}
/** For each cell the drawn slabs made floor ("i,j"): which of its corners and edges they reach. */
export function drawnReach(slabs: FreeSlab[], cells: [number, number][], xs: number[], ys: number[]): Map<string, DrawnReach> {
  const out = new Map<string, DrawnReach>();
  const good = slabs.filter(validFreeSlab).map((s) => ({ ...s, poly: onAxes(s.poly, xs, ys) })).filter(validFreeSlab);
  for (const [i, j] of cells) {
    const min = { x: xs[i], y: ys[j] }, max = { x: xs[i + 1], y: ys[j + 1] };
    const parts = good.map((s) => clipRect(s.poly, min, max)).filter((p) => p.length >= 3 && polygonArea(p) > 1e4);
    out.set(`${i},${j}`, {
      node: (p) => parts.some((part) => part.some((q) => Math.hypot(q.x - p.x, q.y - p.y) <= 150)),
      edge: (a, b) => {
        const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
        if (!len) return false;
        let on = 0;
        for (const part of parts) part.forEach((p, k) => {
          const q = part[(k + 1) % part.length];
          // both ends of this side on the edge's line
          const off = (r: Pt) => Math.abs((r.x - a.x) * dy - (r.y - a.y) * dx) / len;
          if (off(p) > 2 || off(q) > 2) return;
          const t = (r: Pt) => ((r.x - a.x) * dx + (r.y - a.y) * dy) / len;
          on += Math.max(0, Math.min(len, Math.max(t(p), t(q))) - Math.max(0, Math.min(t(p), t(q))));
        });
        return on >= 300;
      },
    });
  }
  return out;
}

export const VOID = "void:";

/**
 * What must be taken out of the cells the drawn slabs made floor: for each such cell, the cell less the drawn
 * outlines. Also what the engineer must be told about each drawn slab.
 */
export function freeSlabVoids(layout: Layout): { voids: SlabCut[]; warnings: string[] } {
  const slabs = layout.freeSlabs ?? [];
  const warnings: string[] = [];
  if (!slabs.length) return { voids: [], warnings };
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const bad = slabs.filter((s) => !validFreeSlab(s) || !validFreeSlab({ ...s, poly: onAxes(s.poly, xs, ys) }));
  const good = slabs.filter((s) => !bad.includes(s)).map((s) => ({ ...s, poly: onAxes(s.poly, xs, ys) }));
  if (bad.length) warnings.push(`free-slab-invalid:${bad.length}`);

  const voids: SlabCut[] = [];
  const used = new Set<string>(), island = new Set<string>();
  for (const [i, j] of layout.forcedCells ?? []) {
    const rect: Pt[] = [{ x: xs[i], y: ys[j] }, { x: xs[i + 1], y: ys[j] }, { x: xs[i + 1], y: ys[j + 1] }, { x: xs[i], y: ys[j + 1] }];
    let left: Pt[][] = [rect];
    for (const s of good) {
      const next: Pt[][] = [];
      for (const piece of left) {
        const r = subtractPolygon(piece, s.poly);
        if (r.kind === "same") next.push(piece);
        else if (r.kind === "empty") used.add(s.uid);
        else if (r.kind === "pieces") { used.add(s.uid); next.push(...r.polys); }
        // the drawn slab lies wholly inside this cell, touching none of its sides: nothing would carry it
        else { island.add(s.uid); next.push(piece); }
      }
      left = next;
    }
    left.forEach((poly, k) => voids.push({ uid: `${VOID}${i},${j}:${k}`, poly }));
  }

  // told, slab by slab
  const gx0 = xs[0], gx1 = xs[xs.length - 1], gy0 = ys[0], gy1 = ys[ys.length - 1];
  let made = 0, nothing = 0, beyond = 0;
  for (const s of good) {
    if (island.has(s.uid) && !used.has(s.uid)) continue;
    const whole = polygonArea(s.poly);
    const within = xs.length >= 2 && ys.length >= 2 ? polygonArea(clipRect(s.poly, { x: gx0, y: gy0 }, { x: gx1, y: gy1 })) : 0;
    if (within < 0.98 * whole) beyond++;
    if (used.has(s.uid)) made++;
    // it made no cell floor: it lies on slabs that are already there, or beyond the axes
    else if (within >= 0.98 * whole) nothing++;
  }
  const islands = [...island].filter((u) => !used.has(u)).length;
  if (made) warnings.push(`free-slab:${made}`);
  if (beyond) warnings.push(`free-slab-beyond-axes:${beyond}`);
  if (nothing) warnings.push(`free-slab-nothing:${nothing}`);
  if (islands) warnings.push(`free-slab-island:${islands}`);
  return { voids, warnings };
}
