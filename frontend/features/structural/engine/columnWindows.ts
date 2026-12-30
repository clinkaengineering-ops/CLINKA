// The columns that stand in a window as designed (P-318).
//
// The design makes a column longer than the architect drew it. Beside a window that length goes into the opening: the
// architect refuses the sheet, or the site cuts the column short on its own. columnFace.ts holds the section at the
// jamb and grows it the other way; what still reaches into a window after that — windows on both sides, a wall too
// short — is found here on the sections as they will be drawn, and said by the column's name. Never left unsaid.
import { columnRect } from "./orientation";
import type { WindowBox } from "./columnFace";
import type { Column, DesignResult, Layout } from "./types";

/** less is a drawing's inaccuracy, mm */
const SLACK = 30;
const longX = (c: Column) => (c.arch && c.arch.w !== c.arch.h ? c.arch.w > c.arch.h : c.along === "X");

export interface ColumnInWindow { id: string; /** how far its section reaches into the opening, along the wall, mm */ into: number }

/** Each column whose section, as designed and placed, reaches into a window drawn beside it. */
export function columnsInWindows(layout: Pick<Layout, "columns">, columns: Pick<DesignResult["columns"][number], "id" | "b" | "t">[], windows: WindowBox[]): ColumnInWindow[] {
  const out: ColumnInWindow[] = [];
  for (const d of columns) {
    const c = layout.columns.find((q) => q.id === d.id);
    if (!c || c.arch?.round || c.arch?.angle || c.onSloped || c.roofPost) continue;
    const r = columnRect(c, d.b, d.t, longX(c) ? "X" : "Y");
    let into = 0;
    for (const w of windows) {
      // (a column drawn inside the mark: the mark is not believed against the column)
      if (c.at.x > w.min.x && c.at.x < w.max.x && c.at.y > w.min.y && c.at.y < w.max.y) continue;
      const ox = Math.min(r.maxX, w.max.x) - Math.max(r.minX, w.min.x), oy = Math.min(r.maxY, w.max.y) - Math.max(r.minY, w.min.y);
      if (ox <= SLACK || oy <= SLACK) continue;
      // along the wall the window is in
      into = Math.max(into, w.max.x - w.min.x >= w.max.y - w.min.y ? ox : oy);
    }
    if (into > 0) out.push({ id: d.id, into: Math.round(into) });
  }
  return out;
}

/** The design with the columns that still stand in a window said: by name, and by how many centimetres. */
export function withWindowsSaid(layout: Layout, r: DesignResult): DesignResult {
  const windows = layout.windows;
  if (!windows?.length) return r;
  const hit = columnsInWindows(layout, r.columns, windows);
  return hit.length ? { ...r, warnings: [...r.warnings, `column-in-window:${hit.map((q) => `${q.id} (${Math.round(q.into / 10)})`).join("، ")}`] } : r;
}
