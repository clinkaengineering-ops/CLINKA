// A façade's columns kept inside the building's outer face. The architect draws a column within its wall; when the design
// makes it longer, half the growth came out of the façade, over the ramp or the neighbour (P-273). The outer face is held
// and the column grows inwards. Its centre then no longer lies on the beams' axis, and that is paid for: each floor's
// reaction comes to the column with an arm, and where the section steps, the whole load above shifts by the step. Those
// moments are given back to the design (settleFaces), so that the section, its bars, the schedule and the sheets hold them.
//
// Done only for a building designed with the works of its site, where the way outside the façade is known to be in use.
import { columnLevels, type ColumnTypeLevels } from "./levels";
import type { Column, DesignInputs, DesignResult, Layout, Wall } from "./types";

/** the outer face of the façade a column stands in, and the side the outside is on */
export interface OuterFace { at: number; out: 1 | -1; /** the jamb of a window in the column's own wall, not the façade's face: the column grows away from it (P-318) */ window?: true }
export interface ColumnFaces { x?: OuterFace; y?: OuterFace }

/** half the thickness taken for the façade where no wall is drawn at the column, mm */
const HALF = 125;

export function columnFaces(layout: Pick<Layout, "inside">, c: Column, walls: Wall[]): ColumnFaces | undefined {
  if (c.arch?.round || c.arch?.angle || c.onSloped || c.roofPost || c.freeUid) return undefined;
  const cell = (i: number, j: number) => !!layout.inside[i]?.[j];
  const [ne, nw, se, sw] = [cell(c.xi, c.yi), cell(c.xi - 1, c.yi), cell(c.xi, c.yi - 1), cell(c.xi - 1, c.yi - 1)];
  const face = (x: boolean, out: 1 | -1): OuterFace => {
    const u = x ? "x" : "y", v = x ? "y" : "x";
    const on = walls.filter((w) => (w.orientation === "V") === x && Math.abs(w.a[u] - c.at[u]) < 200 && Math.min(w.a[v], w.b[v]) < c.at[v] + 600 && Math.max(w.a[v], w.b[v]) > c.at[v] - 600);
    const at = on.map((w) => w.a[u] + (out * w.thickness) / 2);
    return { out, at: at.length ? (out > 0 ? Math.max(...at) : Math.min(...at)) : c.at[u] + out * HALF };
  };
  // outside on one side only: a corner that turns inwards has the building on both
  const x = !ne && !se && (nw || sw) ? face(true, 1) : !nw && !sw && (ne || se) ? face(true, -1) : undefined;
  const y = !ne && !nw && (se || sw) ? face(false, 1) : !se && !sw && (ne || nw) ? face(false, -1) : undefined;
  return x || y ? { ...(x ? { x } : {}), ...(y ? { y } : {}) } : undefined;
}

/** a jamb this near the column's axis, along its wall, is one a longer section would reach, mm */
const JAMB_REACH = 1500;
/** a place drawn as a window (windowShapes.ts) */
export interface WindowBox { min: { x: number; y: number }; max: { x: number; y: number } }

/**
 * The jambs of the windows beside a column, in the wall it stands in: the nearest on each axis. The design makes a
 * column longer than the architect drew it, half each way from its axis — into the window beside it, with no word
 * (P-318). Held at the jamb, the section grows the other way, and pays for it as a façade's column does. A column
 * drawn inside such a mark is left alone: the mark is not believed against the column.
 */
export function windowStops(c: Column, windows: WindowBox[]): ColumnFaces | undefined {
  if (c.arch?.round || c.arch?.angle || c.onSloped || c.roofPost || c.freeUid) return undefined;
  const one = (x: boolean): OuterFace | undefined => {
    const u = x ? "x" : "y", v = x ? "y" : "x";
    let best: OuterFace | undefined, gap = JAMB_REACH;
    for (const w of windows) {
      // a window of a wall that runs this way, the column in that wall's line
      if (w.max[u] - w.min[u] < w.max[v] - w.min[v] || c.at[v] < w.min[v] - 150 || c.at[v] > w.max[v] + 150) continue;
      const before = w.min[u] - c.at[u], after = c.at[u] - w.max[u], g = before > 0 ? before : after > 0 ? after : -1;
      if (g < 0 || g >= gap) continue;
      gap = g;
      best = { at: before > 0 ? w.min[u] : w.max[u], out: before > 0 ? 1 : -1, window: true };
    }
    return best;
  };
  const x = one(true), y = one(false);
  return x || y ? { ...(x ? { x } : {}), ...(y ? { y } : {}) } : undefined;
}

/**
 * The limits each column's section is held at: the façade's outer face where the works round the building are designed,
 * and the jambs of the windows beside it in any building. On an axis that has both, the façade's.
 */
export function withFaces<L extends Layout>(layout: L, walls: Wall[], inputs: DesignInputs, windows: WindowBox[] = []): L {
  if (!inputs.site && !windows.length) return layout;
  return {
    ...layout, ...(windows.length ? { windows } : {}),
    columns: layout.columns.map((c) => {
      const face = inputs.site ? columnFaces(layout, c, walls) : undefined, stop = windows.length ? windowStops(c, windows) : undefined;
      return face || stop ? { ...c, face: { ...stop, ...face } } : c;
    }),
  };
}

/** how far the centre of a section (half sizes hx, hy) stands from the column's axes, mm */
export function faceShift(c: Pick<Column, "at" | "face">, hx: number, hy: number): { x: number; y: number } {
  const one = (f: OuterFace | undefined, at: number, h: number) => (f && (at + f.out * h - f.at) * f.out > 0 ? f.at - at - f.out * h : 0);
  return { x: one(c.face?.x, c.at.x, hx), y: one(c.face?.y, c.at.y, hy) };
}

export type FaceMoments = Record<string, { mX: number; mY: number; mXTop: number; mYTop: number }>;

/** which way a column's long side runs, as the sheets and the model stand it */
const longX = (c: Column) => (c.arch && c.arch.w !== c.arch.h ? c.arch.w > c.arch.h : c.along === "X");

/** the moments the shifted centres ask of the columns, by the sections of every storey, kN·m (ultimate) */
export function faceMoments(layout: Layout, design: DesignResult, inputs: DesignInputs, levels: ColumnTypeLevels[] = columnLevels(layout, design, inputs)): FaceMoments {
  const out: FaceMoments = {}, n = Math.max(1, inputs.floors);
  for (const d of design.columns) {
    const c = layout.columns.find((q) => q.id === d.id), lv = levels.find((q) => q.type === d.type)?.levels;
    if (!c?.face || !lv?.length) continue;
    const X = longX(c), e = Array.from({ length: n }, (_, k) => { const l = lv.find((q) => q.fromFloor <= k + 1 && k + 1 <= q.toFloor) ?? d; return faceShift(c, (X ? l.t : l.b) / 2, (X ? l.b : l.t) / 2); });
    const per = d.pu / n, one = (u: "x" | "y") => {
      // a floor's reaction is shared by the column under it and the one over it; so is the step of the load above
      let typ = 0;
      for (let k = 0; k + 1 < n; k++) typ = Math.max(typ, (per * Math.abs(e[k][u]) + per * (n - 1 - k) * Math.abs(e[k][u] - e[k + 1][u])) / 2000);
      return { typ: Math.ceil(typ), top: Math.ceil((per * Math.abs(e[n - 1][u])) / 1000) };
    };
    const x = one("x"), y = one("y");
    if (x.typ || y.typ || x.top || y.top) out[d.id] = { mX: x.typ, mY: y.typ, mXTop: x.top, mYTop: y.top };
  }
  return out;
}

const KEYS = ["mX", "mY", "mXTop", "mYTop"] as const, ROUNDS = 4;

/** never less than was given, and a little over what is asked: a section that grows has a longer arm */
const more = (given: FaceMoments, need: FaceMoments): FaceMoments =>
  Object.fromEntries([...new Set([...Object.keys(given), ...Object.keys(need)])].map((id) => [id, Object.fromEntries(KEYS.map((k) => [k, Math.max(given[id]?.[k] ?? 0, Math.ceil((need[id]?.[k] ?? 0) * 1.15))])) as FaceMoments[string]]));

/**
 * The building designed until its columns hold the moments of standing inside the façade's face. Designed once where none
 * does. `first`: a quicker design, for the first guess of those moments only; what is returned is always checked on `design`.
 */
export function settleFaces(layout: Layout, inputs: DesignInputs, design: (inputs: DesignInputs) => DesignResult, first?: (inputs: DesignInputs) => DesignResult): DesignResult {
  if (!layout.columns.some((c) => c.face)) return design(inputs);
  let given: FaceMoments = first ? more({}, faceMoments(layout, first(inputs), inputs)) : {};
  let r = design(first ? { ...inputs, faceNeeds: given } : inputs);
  for (let round = 0; ; round++) {
    const need = faceMoments(layout, r, inputs);
    const short = Object.entries(need).filter(([id, m]) => KEYS.some((k) => m[k] > (given[id]?.[k] ?? 0) + 1)).map(([id]) => id);
    if (!short.length || round === ROUNDS) {
      const moved = Object.entries(need).filter(([, m]) => KEYS.some((k) => m[k] > 0)).map(([id]) => id);
      // which limit moved it: the façade's face, or a window's jamb (each said by its own name)
      const by = (id: string, window: boolean) => { const f = layout.columns.find((c) => c.id === id)?.face, m = need[id]; return ((m.mX > 0 || m.mXTop > 0) && !!f?.x?.window === window && !!f?.x) || ((m.mY > 0 || m.mYTop > 0) && !!f?.y?.window === window && !!f?.y); };
      const facade = moved.filter((id) => by(id, false)), jamb = moved.filter((id) => by(id, true));
      return { ...r, ...(moved.length ? { faceMoments: need } : {}), warnings: [...r.warnings, ...(facade.length ? [`column-inside-face:${facade.join("، ")}`] : []), ...(jamb.length ? [`column-clear-of-window:${jamb.join("، ")}`] : []), ...(short.length ? [`column-face-review:${short.join("، ")}`] : [])] };
    }
    given = more(given, need);
    r = design({ ...inputs, faceNeeds: given });
  }
}
