// How a sheet names what a beam rests on. Each floor numbers its own columns and beams, and those numbers are on no plan:
// "C9" on an upper floor is the building's C13, and a beam's number is not the mark drawn on it (P-260). A column is named
// by its two axes, which are the same on every sheet; a beam by the mark the plan carries and the axis it runs on.
import { arAxis, arLabel } from "./drawings";
import type { DesignResult, Layout } from "./types";

type Name = { en: string; ar: string };

/** "column B-3"; its number where it stands on no axes */
export function columnName(layout: Layout, id: string | null | undefined): Name {
  const c = layout.columns.find((q) => q.id === id), x = c && layout.grid.x[c.xi], y = c && layout.grid.y[c.yi];
  if (!x || !y) return { en: `column ${id ?? "-"}`, ar: `عمود ${arLabel(id ?? "-")}` };
  return { en: `column ${x.id}-${y.id}`, ar: `عمود ${arAxis(x.id)}-${y.id}` };
}

/** "beam B7 on axis 3" */
export function beamName(layout: Layout, design: Pick<DesignResult, "beams">, id: string): Name {
  const mark = design.beams.find((q) => q.id === id)?.type ?? id, b = layout.beams.find((q) => q.id === id), g = b && (b.axis === "X" ? layout.grid.y : layout.grid.x)[b.line];
  if (!g) return { en: mark, ar: arLabel(mark) };
  return { en: `${mark} on axis ${g.id}`, ar: `${arLabel(mark)} على محور ${b!.axis === "X" ? g.id : arAxis(g.id)}` };
}
