// Detailing of solid slabs that is by rule, not by the panel's own moments — in ONE place, so that the slab
// sheet and the bar schedule say the same thing.
import { slabBars } from "./design";
import type { BarSet, SlabDesign, SlabPanel } from "./types";

/**
 * Top steel along a slab edge that does NOT run on into another slab (an outer edge on its beam).
 * The panel is designed as simply supported there, but the beam and the wall on it hold the edge: it cracks on
 * top unless steel is put there. The rule of practice: half the bottom steel that crosses the edge (never less
 * than the slab's minimum), a fifth of the span into the slab, hooked down into the beam.
 */
export const EDGE_TOP_REACH = 0.2;
export function edgeTopBars(bottomAcross: BarSet): BarSet {
  return slabBars(0.5 * bottomAcross.area);
}

export type PanelSide = "left" | "right" | "bottom" | "top";
export interface EdgeTop {
  side: PanelSide;
  bars: BarSet;
  /** how far the bars run into the slab from the edge, mm */
  reach: number;
  /** length of the edge, mm */
  edge: number;
}

/** The outer edges of a solid panel and the top steel each takes. None for ribbed and flat panels (their own top mesh). */
export function edgeTops(p: SlabPanel, s: SlabDesign): EdgeTop[] {
  if (s.kind !== "solid") return [];
  const wx = p.max.x - p.min.x, wy = p.max.y - p.min.y;
  const shortIsX = wx <= wy;
  // the bottom bars that run along X, and along Y
  const alongX = shortIsX ? s.bottomShort : s.bottomLong, alongY = shortIsX ? s.bottomLong : s.bottomShort;
  const out: EdgeTop[] = [];
  for (const side of ["left", "right", "bottom", "top"] as const) {
    if (p.cont[side]) continue;
    const acrossX = side === "left" || side === "right";
    out.push({ side, bars: edgeTopBars(acrossX ? alongX : alongY), reach: EDGE_TOP_REACH * (acrossX ? wx : wy), edge: acrossX ? wy : wx });
  }
  return out;
}
