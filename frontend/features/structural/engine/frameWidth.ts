// Beams too wide for the columns they stand on, in a building whose frames alone carry the earthquake (DS-21).
//
// ECP 203-2025 6-8-2-1 (p. 6-81): in a frame that resists the earthquake a beam is no wider than its column's width plus
// its own depth, and no wider than twice the column's width. Beyond that, part of its top bars pass outside the column and
// cannot hand their force to it. Hidden beams are widened for bending, shear and deflection only, up to 2 m, and nothing
// said that the frame then does not work as it was analysed.
import type { DesignResult, Layout } from "./types";

/** the widest beam, mm, on a column `bc` wide across it */
export const frameBeamWidth = (bc: number, h: number) => Math.min(bc + h, 2 * bc);

/** the beams of a floor wider than that over either of the columns at their ends: their numbers */
export function wideOnColumns(layout: Layout, design: Pick<DesignResult, "beams" | "columns">): string[] {
  const col = new Map(design.columns.map((c) => [c.id, c]));
  return layout.beams.flatMap((b) => {
    const d = design.beams.find((q) => q.id === b.id);
    if (!d?.ok) return [];
    const over = [b.a, b.b].some((p) => {
      const at = layout.columns.find((c) => Math.hypot(c.at.x - p.x, c.at.y - p.y) < 1), c = at && col.get(at.id);
      if (!at || !c) return false; // it ends on another beam
      // the column's side across the beam; where the way it stands is not known, the longer one
      const across = at.along ? (at.along === b.axis ? Math.min(c.b, c.t) : Math.max(c.b, c.t)) : Math.max(c.b, c.t);
      return d.b > frameBeamWidth(across, d.h) + 1;
    });
    return over ? [b.id] : [];
  });
}
