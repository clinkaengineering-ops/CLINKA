// A floor that differs from the design floor, on the SAME columns.
//
// Columns run through the building, so a different floor does not get its own
// columns: it keeps the design floor's axes and columns (less the ones it does
// not reach — a set-back), and its beams, slabs and wall loads come from its
// own plan. The designer then counts it among the floor slabs instead of the
// design floor (design.ts → otherFloors).
import { MAX_WELL } from "./openings";
import type { DesignInputs, Layout, ParsedDrawing } from "./types";
import type { GroundCheck } from "./groundCheck";
import { detectDoors, outlineEdges } from "./walls";
import { offAxisWalls } from "./unread";
import { applySlabEdges } from "./slabEdges";
import { proposeWithSystems } from "./systemChoice";
import { markWetPanels } from "./systems";
import { removeVoidPanels } from "./openings";
import { findShafts } from "./archColumns";
import { findStairs } from "./stairs";
import { findRoundStairs, roundStairOpenings } from "./specialElements";
import { findCantilevers } from "./cantilevers";
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";

/** A different floor ready for the designer. */
/**
 * The floor slabs F1 … F(n−1) of the building, bottom to top: which different floor each one is (its index), or null
 * for the design floor's own plan. The different floors that sit below the design floor, the design floor's own
 * slabs, then the ones above.
 */
export function floorSequence(n: number, others: { count: number; below?: boolean }[]): (number | null)[] {
  const seq: (number | null)[] = [];
  const total = others.reduce((a, f) => a + f.count, 0);
  others.forEach((f, k) => { if (f.below) for (let q = 0; q < f.count; q++) seq.push(k); });
  for (let q = 0; q < n - 1 - total; q++) seq.push(null);
  others.forEach((f, k) => { if (!f.below) for (let q = 0; q < f.count; q++) seq.push(k); });
  seq.length = Math.min(seq.length, Math.max(0, n - 1));
  return seq;
}

/** A column is held at a floor when a beam of that floor reaches it, or a slab panel of it stands round it. */
export function heldAt(lay: Layout, at: { x: number; y: number }): boolean {
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(at.x - (a.x + t * dx), at.y - (a.y + t * dy)) <= 150;
  };
  if (lay.beams.some((b) => near(b.a, b.b))) return true;
  if ((lay.freeBeams ?? []).some((b) => near(b.a, b.b)) || (lay.slopedWalls ?? []).some((b) => near(b.a, b.b))) return true;
  return lay.slabs.some((p) => at.x >= p.min.x - 150 && at.x <= p.max.x + 150 && at.y >= p.min.y - 150 && at.y <= p.max.y + 150);
}

/**
 * The columns that pass a floor unheld, and the height each is unbraced over, mm (the storeys together, between the
 * floors that do hold it). Only columns whose unbraced height is more than one storey are listed.
 * `others`: the different floors with their layouts and the map of their column ids to the building's.
 */
export function unbracedHeights(columns: { id: string }[], heights: number[], others: { count: number; below?: boolean; layout: Layout; ids: Record<string, string> }[]): Map<string, number> {
  const n = heights.length;
  const seq = floorSequence(n, others);
  const out = new Map<string, number>();
  if (!seq.some((s) => s !== null)) return out;
  // the building's column id → that column on each different floor
  const on = others.map((o) => { const m = new Map<string, { x: number; y: number }>(); for (const c of o.layout.columns) { const id = o.ids[c.id]; if (id) m.set(id, c.at); } return m; });
  for (const c of columns) {
    let run = 0, worst = 0;
    for (let k = 1; k <= n; k++) {
      run += heights[k - 1];
      const of = k < n ? seq[k - 1] : null;
      // the roof, the design floor's own slabs, and a floor the column does not reach: the run ends there
      const at = of === null ? null : on[of].get(c.id);
      // (a floor that does not reach the column does not hold it, when the building goes on above it: under a gallery the
      // roof is the building's own, so the column is still there)
      const passes = of !== null && !at && galleryFloor(others[of].layout);
      const held = of === null || (!at && !passes) || (!!at && heldAt(others[of].layout, at));
      if (held) { worst = Math.max(worst, run); run = 0; }
    }
    if (worst > Math.max(...heights) + 1) out.set(c.id, worst);
  }
  return out;
}

/** a floor with a hall open to the floor below: one of its openings is beyond a well's size both ways (openings.ts) */
export const galleryFloor = (lay: Layout): boolean => (lay.openings ?? []).some((o) => o.w > MAX_WELL && o.h > MAX_WELL);

export interface OtherFloorLayout {
  title: string;
  /** how many floor slabs of the building have this plan */
  count: number;
  /** this floor sits below the design floor in the building (else above it) */
  below?: boolean;
  layout: Layout;
  /** this floor's column id → the building's (design floor's) column id */
  ids: Record<string, string>;
  /** columns of the building this floor does not reach */
  ended: string[];
}

function roomNames(d: ParsedDrawing) {
  const kc = fileUsesKeyCodedArabic(d.texts);
  return d.texts.map((x) => ({ at: x.at, text: decodeArabic(x.text, kc) }));
}

/**
 * The layout of another floor on the design floor's axes and columns.
 * `check`: that floor laid over the design floor (columnsThroughFloors), with
 * each column's status on it; a column the floor does not reach is left out.
 */
export function layoutOnFloor(design: Layout, check: GroundCheck, inputs: DesignInputs): Omit<OtherFloorLayout, "title" | "count" | "below"> {
  const gridX = design.grid.x.map((g) => g.pos), gridY = design.grid.y.map((g) => g.pos);
  const status = new Map(check.columns.map((c) => [c.id, c.status]));
  const at = new Map(design.columns.map((c) => [`${c.xi},${c.yi}`, c]));
  // exactly the building's columns that reach this floor — and none of its own
  const columnOverrides: Record<string, boolean> = {};
  const ended: string[] = [];
  for (let i = 0; i < gridX.length; i++)
    for (let j = 0; j < gridY.length; j++) {
      const c = at.get(`${i},${j}`);
      const here = !!c && status.get(c.id) !== "outside";
      columnOverrides[`${i},${j}`] = here;
      if (c && !here) ended.push(c.id);
    }
  const d = check.drawing; // already moved onto the design floor
  // Laid out the way the design floor was: when its columns are the architect's
  // (beams run column to column, panels between them), this floor's are too —
  // else every grid cell would become its own slab with a beam on every line.
  const archMode = design.columns.some((c) => c.arch);
  const archColumns = archMode
    ? design.columns.filter((c) => status.get(c.id) !== "outside").map((c) => ({ at: c.at, w: c.arch?.w ?? 300, h: c.arch?.h ?? 300 }))
    : undefined;
  const edges = outlineEdges(d), offAxis = offAxisWalls(d);
  const base = proposeWithSystems(check.walls, detectDoors(d), inputs, { gridX, gridY, columnOverrides, edges, archColumns, offAxisWalls: offAxis });
  const layout = applySlabEdges(
    removeVoidPanels(markWetPanels({ ...base, openings: [...findShafts(d), ...roundStairOpenings(findRoundStairs(d))], stairs: findStairs(d), cantilevers: findCantilevers(d, base) }, roomNames(d))),
    offAxis, edges, inputs, check.walls,
  );
  const ids: Record<string, string> = {};
  for (const c of layout.columns) {
    const b = at.get(`${c.xi},${c.yi}`);
    if (b) ids[c.id] = b.id;
  }
  return { layout, ids, ended };
}

/**
 * How many floor slabs have each plan. The building has `storeys` storeys, so
 * `storeys − 1` floor slabs and a roof; the other floors take their counts
 * first (never more than there are), the design floor takes the rest.
 */
export function shareFloorSlabs(storeys: number, counts: number[]): { others: number[]; design: number } {
  let left = Math.max(0, Math.floor(storeys) - 1);
  const others = counts.map((c) => {
    const n = Math.min(left, Math.max(0, Math.floor(c) || 0));
    left -= n;
    return n;
  });
  return { others, design: left };
}
