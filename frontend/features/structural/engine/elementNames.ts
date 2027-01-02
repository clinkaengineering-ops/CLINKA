// How a sheet names what a beam rests on. Each floor numbers its own columns and beams, and those numbers are on no plan:
// "C9" on an upper floor is the building's C13, and a beam's number is not the mark drawn on it (P-260). A column is named
// by its two axes, which are the same on every sheet; a beam by the mark the plan carries and the axis it runs on.
import { arAxis, arLabel } from "./drawings";
import { realFloors } from "./floorSet";
import type { DesignInputs, DesignResult, Layout } from "./types";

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

/** where a beam stands: "axis 3, A to B" — several beams carry one mark, and this says which */
function beamPlace(layout: Layout, id: string): Name | null {
  const b = layout.beams.find((q) => q.id === id), x = b?.axis === "X", on = b && (x ? layout.grid.y : layout.grid.x)[b.line], over = x ? layout.grid.x : layout.grid.y;
  if (!b || !on || !over.length) return null;
  const near = (v: number) => over.reduce((m, g) => (Math.abs(g.pos - v) < Math.abs(m.pos - v) ? g : m)).id, k = x ? "x" : "y";
  const from = near(Math.min(b.a[k], b.b[k])), to = near(Math.max(b.a[k], b.b[k]));
  return { en: `axis ${on.id}, ${from} to ${to}`, ar: `محور ${x ? on.id : arAxis(on.id)}، من ${x ? arAxis(from) : from} إلى ${x ? arAxis(to) : to}` };
}

/** the names of a building's columns and beams for its calculation report (DL-15) */
export interface ReportNames {
  /** a record's subject with each of the engine's own numbers written as the axes the member stands on */
  subject: (s: Name) => Name;
  /** a column of the building */
  column: (id: string) => Name;
}

/**
 * The engine numbers the columns and beams of each floor for itself, and those numbers are on no sheet: a record says
 * "column C1 (C7)", where C1 is the type of the schedule and C7 a number nobody can find. Each floor's records name its
 * floor, so the number is looked for in that floor's own plan.
 */
export function reportNames(layout: Layout, design: DesignResult, inputs: DesignInputs): ReportNames {
  const floors = realFloors(layout, design, inputs).sort((a, b) => b.title.en.length - a.title.en.length);
  const place = (lay: Layout, id: string): Name | null => {
    if (id.startsWith("B")) return beamPlace(lay, id);
    const c = lay.columns.find((q) => q.id === id), x = c && lay.grid.x[c.xi], y = c && lay.grid.y[c.yi];
    return x && y ? { en: `${x.id}-${y.id}`, ar: `${arAxis(x.id)}-${y.id}` } : null;
  };
  const write = (s: string, lay: Layout, l: "en" | "ar") => s
    .replace(/\(([CB]\d+\w*)\)/g, (all, id: string) => { const n = place(lay, id); return n ? `(${n[l]})` : all; })
    .replace(/(column|beam|العمود|الكمرة) ([CB]\d+\w*)\b(?! \()/g, (all, what: string, id: string) => { const n = place(lay, id); return n ? `${what} ${id.startsWith("B") ? `(${n[l]})` : n[l]}` : all; });
  return {
    subject: (s) => { const lay = floors.find((f) => s.en.includes(f.title.en))?.layout ?? layout; return { en: write(s.en, lay, "en"), ar: write(s.ar, lay, "ar") }; },
    column: (id) => place(layout, id) ?? { en: id, ar: arLabel(id) },
  };
}
