// What a beam meets at its ends: the column as it stands there. Its span is from axis to axis; its concrete, and the beam
// one sees, are between the columns' faces (DL-07, DL-21).
import { columnOrientation, columnRect } from "./orientation";
import type { Layout, Wall } from "./types";

/** the column under an end: its width along the beam, and how much of it stands in the span, past the axis, mm */
export interface EndSupport { width: number; into: number }

/** The columns under a beam's two ends, the lesser coordinate first; null where no column stands or its size is not known. */
export function endSupports(layout: Layout, sizeOf: (id: string) => { b: number; t: number } | null | undefined, beam: Layout["beams"][number], walls: Wall[]): (EndSupport | null)[] {
  const k = beam.axis === "Y" ? "y" : "x";
  return [beam.a, beam.b].sort((p, q) => p[k] - q[k]).map((p, i) => {
    const c = layout.columns.find((q) => Math.hypot(q.at.x - p.x, q.at.y - p.y) < 400), d = c && sizeOf(c.id);
    if (!c || !d) return null;
    const r = columnRect(c, d.b, d.t, columnOrientation(c, walls)), [lo, hi] = k === "x" ? [r.minX, r.maxX] : [r.minY, r.maxY];
    return { width: hi - lo, into: Math.max(0, i === 0 ? hi - p[k] : p[k] - lo) };
  });
}
