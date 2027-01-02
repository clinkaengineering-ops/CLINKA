// The top bars over the supports — in ONE place, so that the sheets draw the bar the schedule cuts. The sheets drew one bar
// over a support and the schedule cut two that lapped on it, where the moment is largest (DL-06).
import type { BarSet, BeamDesign, ColumnDesign, Layout, SlabDesign, SlabPanel } from "./types";

/** the support a beam's bars pass over where no column of the building is read there, mm: as the elevations draw it */
const SUPPORT = 300;
/** how far top bars run past a support's face: a quarter of the larger span beside it; a fifth at an outer end */
export const TOP_REACH = { inner: 0.25, outer: 0.2 };
const HOOK = 10; // hook legs, in diameters (bbs.ts)

/** One set of bars over the support between two spans of a beam, from one into the other. */
export interface OverSupport {
  /** the beams on its two sides, by their ids */
  prev: string;
  next: string;
  /** the larger of the two beams' top bars */
  bars: BarSet;
  /** into each span from the support's face, and the bar's whole length, mm */
  reach: number;
  length: number;
}

export function beamsOverSupports(layout: Layout, beams: BeamDesign[], columns: ColumnDesign[]): OverSupport[] {
  const by = new Map(beams.map((b) => [b.id, b])), size = new Map(columns.map((c) => [c.id, Math.max(c.b, c.t)]));
  const ends = (l: Layout["beams"][number]) => { const k = l.axis === "X" ? "x" : "y"; return l.a[k] <= l.b[k] ? [l.a, l.b] : [l.b, l.a]; };
  const top = (b?: BeamDesign) => (b && (!b.hidden || b.top.area > 0) ? b : null);
  return layout.beams.flatMap((l) => {
    const b = l.contEnd ? top(by.get(l.id)) : null;
    if (!b) return [];
    const at = ends(l)[1], n = layout.beams.find((q) => q !== l && q.axis === l.axis && q.line === l.line && q.contStart && Math.hypot(ends(q)[0].x - at.x, ends(q)[0].y - at.y) < 400), c = n && top(by.get(n.id));
    if (!n || !c) return [];
    const col = layout.columns.find((q) => Math.hypot(q.at.x - at.x, q.at.y - at.y) < 400);
    const reach = TOP_REACH.inner * Math.max(b.length, c.length);
    return [{ prev: l.id, next: n.id, bars: b.top.area >= c.top.area ? b.top : c.top, reach, length: cut(2 * reach + ((col && size.get(col.id)) || SUPPORT)) }];
  });
}

/** a bar is cut to the centimetre, upwards */
const cut = (mm: number) => Math.ceil(mm / 10 - 1e-6) * 10;

/** the top bars of an end with no bar from the next span: into the span, and anchored and hooked in the support (`lap` in diameters), mm */
export const endTop = (span: number, cont: boolean, dia: number, lap: number) => {
  const reach = span * (cont ? TOP_REACH.inner : TOP_REACH.outer);
  return { reach, length: cut(reach + (lap * dia) / 2 + HOOK * dia) };
};

/** The bars over the beam between two solid slabs: the larger steel of the two, a quarter of the larger short span into each. */
export function slabPairTop(a: SlabDesign, b: SlabDesign): { bars: BarSet; reach: number } {
  return { bars: a.top.area >= b.top.area ? a.top : b.top, reach: TOP_REACH.inner * Math.max(a.la, b.la) };
}

export type Side = "left" | "right" | "bottom" | "top";
/** every stretch where a solid slab runs on over a beam into another solid one, once; lengths in mm */
export function slabsOverSupports(slabs: SlabPanel[], designs: SlabDesign[]): { a: string; b: string; side: Side; along: number; bars: BarSet; reach: number }[] {
  const by = new Map(designs.map((s) => [s.id, s])), solid = slabs.filter((p) => by.get(p.id)?.kind === "solid");
  return solid.flatMap((p) => solid.flatMap((q) => {
    if (q === p) return [];
    const X = Math.abs(q.min.x - p.max.x) < 50, Y = Math.abs(q.min.y - p.max.y) < 50;
    const over = (k: "x" | "y") => Math.min(p.max[k], q.max[k]) - Math.max(p.min[k], q.min[k]);
    const one = (side: "right" | "top", along: number) => (along > 100 && (p.cont[side] || q.cont[side === "right" ? "left" : "bottom"]) ? [{ a: p.id, b: q.id, side, along, ...slabPairTop(by.get(p.id)!, by.get(q.id)!) }] : []);
    return [...(X ? one("right", over("y")) : []), ...(Y ? one("top", over("x")) : [])];
  }));
}
