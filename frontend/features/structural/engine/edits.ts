import type { PanelSystem } from "./types";
import type { FreeElements } from "./freeElements";
// The engineer's edits on top of the automatic proposal: grid positions,
// columns switched on/off at intersections and beams on/off along grid edges.
// Columns and beams are keyed by grid indices, so adding or deleting an axis
// shifts the keys that come after it.

export interface LayoutEdits {
  gridX?: number[];
  gridY?: number[];
  /** "xi,yi" → present? */
  columns: Record<string, boolean>;
  /** "X:j,i" (edge on Y line j between X lines i, i+1) / "Y:i,j" → beam? */
  beams?: Record<string, boolean>;
  /** a slab's system set by the engineer, keyed by its centre (see panelKey) */
  systems?: Record<string, PanelSystem>;
  /** columns and beams the engineer drew anywhere on the plan (freeElements.ts) */
  free?: FreeElements;
  /** the axes among gridX / gridY that are there only for a drawn column (guestAxes.ts) */
  guests?: { x: number[]; y: number[] };
  /** the axes the keys above were made on: the axes are proposed again when the design data changes (floorEdits.ts) */
  on?: { x: number[]; y: number[] };
  /**
   * Which way of placing the columns the edits were made on: absent = the straight axes alone; 2 = with the columns out
   * of the walls moved into them (planFit.ts); 3 = also where a long beam keeps some of them back (P-149); 4 = from
   * the architect's axes known by their bubbles too, where no layer is named for them (P-154); 5 = with an axis for every column the architect drew (P-162); 6 = with
   * the bent concrete walls read as walls (P-169); 7 = with the floor ending at the building's walls (P-172, P-173); 8 = with the rooms behind sloped
   * and curved walls in the floor (P-332); 9 = with a lift's walls asked about, not taken as concrete from its name (RD-03). Edits stay on
   * the one they were made on (P-140).
   */
  placing?: 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  /** edits of one slab only: "1" = the ceiling of the ground floor … n = the roof; "*" = every slab with a plan of its own */
  floors?: Record<string, LayoutEdits>;
  /** how many storeys the building had when `floors` was last keyed: its roof is the last of them (floorEdits.ts: onStoreys) */
  storeys?: number;
  /** the highest slab a column carries, by the column's place "x,y": it stops there */
  columnTops?: Record<string, number>;
}

export const NO_EDITS: LayoutEdits = { columns: {} };

export function isEdited(e: LayoutEdits): boolean {
  return !!(e.gridX || e.gridY || Object.keys(e.columns).length || Object.keys(e.beams ?? {}).length || Object.keys(e.systems ?? {}).length || e.free?.columns?.length || e.free?.beams?.length || e.free?.openings?.length || e.free?.removedOpenings?.length || e.free?.removedSloped?.length || e.free?.cuts?.length || e.free?.slabs?.length || e.free?.cores?.some((c) => c.concrete) || e.free?.stands?.length || Object.values(e.floors ?? {}).some(isEdited) || Object.keys(e.columnTops ?? {}).length);
}

/** An edit made: the first one takes the way the columns are placed now, the later ones keep the first one's. */
export function onPlacing(before: LayoutEdits, after: LayoutEdits): LayoutEdits {
  if (!isEdited(after)) return after;
  const placing = isEdited(before) ? before.placing : 9;
  return after.placing === placing ? after : { ...after, placing };
}
/** Edits made before columns were moved into the walls that way (`since`: Settled.since): that project's columns are left where they were. */
export const onOldPlacing = (e: LayoutEdits, since: 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 2): boolean => isEdited(e) && (e.placing ?? 1) < since;

/** Closest axes may be to each other, mm. */
export const MIN_AXIS_GAP = 300;

/**
 * A new axis at `pos` (mm). Returns null when it would sit on an existing one.
 * Keys after it move up by one; a beam edge it splits keeps its setting on both halves.
 */
export function addAxis(e: LayoutEdits, axis: "X" | "Y", base: number[], pos: number): LayoutEdits | null {
  if (base.some((p) => Math.abs(p - pos) < MIN_AXIS_GAP)) return null;
  const k = base.filter((p) => p < pos).length; // index of the new line
  const grid = [...base.slice(0, k), pos, ...base.slice(k)];
  const columns: Record<string, boolean> = {};
  for (const [key, v] of Object.entries(e.columns)) {
    const [i, j] = key.split(",").map(Number);
    if (axis === "X") columns[`${i >= k ? i + 1 : i},${j}`] = v;
    else columns[`${i},${j >= k ? j + 1 : j}`] = v;
  }
  const beams: Record<string, boolean> = {};
  for (const [key, v] of Object.entries(e.beams ?? {})) {
    const m = /^([XY]):(\d+),(\d+)$/.exec(key);
    if (!m) continue;
    const dir = m[1], line = Number(m[2]), at = Number(m[3]);
    // an edge along the new axis' direction is split; an edge on a line across it shifts its line
    if (dir === axis) {
      // X edges are along X: indices `at` along X; a new X axis splits/shifts them
      if (at >= k) beams[`${dir}:${line},${at + 1}`] = v;
      else if (at === k - 1) {
        beams[`${dir}:${line},${at}`] = v;
        beams[`${dir}:${line},${at + 1}`] = v;
      } else beams[key] = v;
    } else {
      // edges on lines of the other family: the line index of this family shifts
      beams[`${dir}:${line >= k ? line + 1 : line},${at}`] = v;
    }
  }
  return { ...e, ...(axis === "X" ? { gridX: grid } : { gridY: grid }), columns, beams };
}

/** Delete axis `index`. Returns null when only two axes would be left. */
export function deleteAxis(e: LayoutEdits, axis: "X" | "Y", base: number[], index: number): LayoutEdits | null {
  if (base.length <= 2 || index < 0 || index >= base.length) return null;
  const grid = base.filter((_, i) => i !== index);
  const k = index;
  const columns: Record<string, boolean> = {};
  for (const [key, v] of Object.entries(e.columns)) {
    const [i, j] = key.split(",").map(Number);
    const c = axis === "X" ? i : j;
    if (c === k) continue;
    const n = c > k ? c - 1 : c;
    columns[axis === "X" ? `${n},${j}` : `${i},${n}`] = v;
  }
  const beams: Record<string, boolean> = {};
  for (const [key, v] of Object.entries(e.beams ?? {})) {
    const m = /^([XY]):(\d+),(\d+)$/.exec(key);
    if (!m) continue;
    const dir = m[1], line = Number(m[2]), at = Number(m[3]);
    if (dir === axis) {
      // the two edges either side of the deleted line merge into one (at k − 1)
      if (at === k) {
        const merged = `${dir}:${line},${k - 1}`;
        if (k > 0 && !(merged in beams)) beams[merged] = v;
      } else beams[`${dir}:${line},${at > k ? at - 1 : at}`] = v;
    } else {
      if (line === k) continue; // edges on the deleted line go with it
      beams[`${dir}:${line > k ? line - 1 : line},${at}`] = v;
    }
  }
  return { ...e, ...(axis === "X" ? { gridX: grid } : { gridY: grid }), columns, beams };
}
