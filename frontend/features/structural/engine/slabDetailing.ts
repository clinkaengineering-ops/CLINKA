// Detailing of solid slabs that is by rule, not by the panel's own moments — in ONE place, so that the slab
// sheet and the bar schedule say the same thing.
import { slabBars } from "./design";
import type { BarSet, Layout, SlabDesign, SlabPanel } from "./types";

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

/**
 * How far a column strip's extra top bars run into the span from the column's line: a third of the longer of the two
 * spans they lie in (ACI 318-19 Fig. 8.7.4.1.3a gives 0.30 of the clear span, 0.33 with drop panels; the larger is
 * taken for every code, and the engineer checks it against the project's own).
 */
export const STRIP_TOP_REACH = 0.33;
export interface FlatStrips {
  /** width of a column strip, half of it in this panel's side of each line, mm: the same both ways */
  width: number;
  /** the extra top bars of the strips, by the way they run, from the column's line into the slab, mm */
  reach: { x: number; y: number };
  /** the ends where this panel lists the bars: one that runs on into the next panel is listed once, with both its sides */
  tops: { dir: "X" | "Y"; length: number; hooked: boolean }[];
}
export function flatStrips(p: SlabPanel, panels: SlabPanel[]): FlatStrips {
  const wx = p.max.x - p.min.x, wy = p.max.y - p.min.y;
  const beside = (side: PanelSide): number => {
    const X = side === "left" || side === "right";
    const at = side === "left" ? p.min.x : side === "right" ? p.max.x : side === "bottom" ? p.min.y : p.max.y;
    const n = panels.filter((q) => q !== p && (X
      ? Math.abs((side === "left" ? q.max.x : q.min.x) - at) < 50 && Math.min(q.max.y, p.max.y) - Math.max(q.min.y, p.min.y) > 100
      : Math.abs((side === "bottom" ? q.max.y : q.min.y) - at) < 50 && Math.min(q.max.x, p.max.x) - Math.max(q.min.x, p.min.x) > 100));
    return Math.max(0, ...n.map((q) => (X ? q.max.x - q.min.x : q.max.y - q.min.y)));
  };
  const tops: FlatStrips["tops"] = [], reach = { x: 0, y: 0 };
  for (const side of ["left", "right", "bottom", "top"] as const) {
    const X = side === "left" || side === "right", next = beside(side), r = STRIP_TOP_REACH * Math.max(X ? wx : wy, next);
    if (X) reach.x = Math.max(reach.x, r); else reach.y = Math.max(reach.y, r);
    if (next > 0 && (side === "left" || side === "bottom")) continue; // the panel before it lists them
    tops.push({ dir: X ? "X" : "Y", length: next > 0 ? 2 * r : r, hooked: !(next > 0) });
  }
  return { width: Math.min(wx, wy) / 2, reach, tops };
}

/** The bars round an opening, on every side no beam runs along: half the slab's bars it cuts, at least 2Φ12's steel, top and bottom, 50 cm past each corner. */
export interface Trimmer {
  /** the opening, by its place in the layout */
  opening: number;
  horizontal: boolean;
  /** the side's line, and its two ends, mm */
  at: number;
  from: number;
  to: number;
  out: -1 | 1;
  count: number;
  dia: number;
  /** one bar, mm */
  length: number;
}
export const TRIMMER_PAST = 500;
export function openingTrimmers(layout: Layout, slabs: SlabDesign[]): Trimmer[] {
  const by = new Map(slabs.map((s) => [s.id, s]));
  return (layout.openings ?? []).flatMap((o, opening) => {
    const x0 = o.at.x - o.w / 2, x1 = o.at.x + o.w / 2, y0 = o.at.y - o.h / 2, y1 = o.at.y + o.h / 2;
    // the flights frame the stair eye: no slab is cut there
    if ((layout.stairs ?? []).some((st) => o.at.x > st.min.x && o.at.x < st.max.x && o.at.y > st.min.y && o.at.y < st.max.y)) return [];
    // the slab around: its bottom steel per metre, cut over the opening width
    const host = layout.slabs.find((p) => o.at.x > p.min.x - o.w && o.at.x < p.max.x + o.w && o.at.y > p.min.y - o.h && o.at.y < p.max.y + o.h);
    const perM = (host && by.get(host.id)?.bottomShort?.area) ?? 0;
    if (!perM) return []; // no slab next to it (a void panel between beams): nothing is cut
    const onBeam = (horizontal: boolean, at: number, from: number, to: number) =>
      layout.beams.some((bm) =>
        horizontal
          ? bm.axis === "X" && Math.abs(bm.a.y - at) < 250 && Math.min(bm.a.x, bm.b.x) <= from + 250 && Math.max(bm.a.x, bm.b.x) >= to - 250
          : bm.axis === "Y" && Math.abs(bm.a.x - at) < 250 && Math.min(bm.a.y, bm.b.y) <= from + 250 && Math.max(bm.a.y, bm.b.y) >= to - 250,
      );
    const sides: Pick<Trimmer, "horizontal" | "at" | "from" | "to" | "out">[] = [
      { horizontal: true, at: y0, from: x0, to: x1, out: -1 },
      { horizontal: true, at: y1, from: x0, to: x1, out: 1 },
      { horizontal: false, at: x0, from: y0, to: y1, out: -1 },
      { horizontal: false, at: x1, from: y0, to: y1, out: 1 },
    ];
    return sides.filter((s) => !onBeam(s.horizontal, s.at, s.from, s.to)).map((s) => {
      const as = Math.max(2 * 113, (perM * (s.to - s.from)) / 1000 / 2), dia = as / 79 <= 4 ? 10 : 12;
      return { opening, ...s, dia, count: Math.max(2, Math.ceil(as / (dia === 10 ? 79 : 113))), length: s.to - s.from + 2 * TRIMMER_PAST };
    });
  });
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
