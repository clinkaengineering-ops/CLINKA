// The special elements in the building: designed with the project's code and
// materials, and their loads put on the columns that carry them.
//
//  - a dome sits on a ring beam over the hall (the largest one the plan has):
//    its whole weight is shared by the columns round the hall, on top of every
//    storey below, down to the foundations;
//  - a minaret stands on its own foundation: it loads no column of the building;
//  - a steel roof truss is designed on its own: its reaction per column is
//    given for the engineer, who decides whether it replaces the hall's
//    concrete roof (the platform does not take that roof away by itself).

import type { DesignInputs, Layout, Pt } from "../types";
import { designDome, type DomeDesign } from "./dome";
import { designMinaret, type MinaretDesign } from "./minaret";
import { designTruss, type TrussDesign } from "./truss";

export interface SpecialInputs {
  /** a dome over the hall: span and rise, m */
  dome?: { span: number; rise: number };
  /** a minaret: height m, outer diameter m, wall cm, top weight kN, seismic coefficient (g) */
  minaret?: { height: number; diameter: number; wall: number; top: number; cs: number };
  /** a steel truss: span, depth, spacing m; roof dead and live kN/m² */
  truss?: { span: number; depth: number; spacing: number; dead: number; live: number };
}

export interface SpecialResult {
  dome?: { design: DomeDesign; columns: string[]; perColumn: number; hall: { min: Pt; max: Pt } | null };
  minaret?: MinaretDesign;
  truss?: TrussDesign;
}

/** The columns round a rectangle (within 40 cm of its edges). */
export function columnsRound(layout: Layout, r: { min: Pt; max: Pt }): string[] {
  const near = (v: number, a: number) => Math.abs(v - a) < 400;
  return layout.columns
    .filter((c) => {
      const { x, y } = c.at;
      const inX = x > r.min.x - 400 && x < r.max.x + 400, inY = y > r.min.y - 400 && y < r.max.y + 400;
      return inX && inY && (near(x, r.min.x) || near(x, r.max.x) || near(y, r.min.y) || near(y, r.max.y));
    })
    .map((c) => c.id);
}

/** Design the special elements and the loads they add to the columns (kN, ultimate, carried by every storey below). */
export function specialElements(layout: Layout, inputs: DesignInputs): { result: SpecialResult; perColumn: Record<string, number> } | null {
  const sp = inputs.special;
  if (!sp || (!sp.dome && !sp.minaret && !sp.truss)) return null;
  const result: SpecialResult = {};
  const perColumn: Record<string, number> = {};
  if (sp.dome) {
    // the hall it covers: the largest one, else the largest slab panel
    const halls = layout.halls?.rects ?? [];
    const areaOf = (r: { min: Pt; max: Pt }) => (r.max.x - r.min.x) * (r.max.y - r.min.y);
    const hall = halls.length ? halls.reduce((a, b) => (areaOf(b) > areaOf(a) ? b : a)) : layout.slabs.length ? layout.slabs.reduce((a, b) => (areaOf(b) > areaOf(a) ? b : a)) : null;
    const cols = hall ? columnsRound(layout, hall) : [];
    const design = designDome({ span: sp.dome.span * 1000, rise: sp.dome.rise * 1000, finishes: 1.5, live: 0.75, fcu: inputs.fcu, fy: inputs.fy, supports: cols.length });
    const each = cols.length ? design.total / cols.length : 0;
    for (const id of cols) perColumn[id] = (perColumn[id] ?? 0) + each;
    result.dome = { design, columns: cols, perColumn: Math.round(each), hall: hall ? { min: hall.min, max: hall.max } : null };
  }
  if (sp.minaret)
    result.minaret = designMinaret({
      height: sp.minaret.height, diameter: sp.minaret.diameter * 1000, wall: sp.minaret.wall * 10, windSpeed: inputs.windSpeed ?? 33,
      cs: sp.minaret.cs, topWeight: sp.minaret.top, fcu: inputs.fcu, fy: inputs.fy, soilBearing: inputs.soilBearing,
    });
  if (sp.truss) result.truss = designTruss({ ...sp.truss, fy: 275 });
  return { result, perColumn };
}
