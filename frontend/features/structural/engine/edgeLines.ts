// What a plan draws that the design did not take: long lines outside the slab's edge, and a ramp that is named on it.
// Neither is designed from a guess — a line outside the façade is a slab that stands out, a cornice, or the floor below
// seen from above, and the drawing does not say which: the engineer is asked (P-281).
import { findArchColumns } from "./archColumns";
import { withoutFence, withoutFenceLayer } from "./fence";
import { archColumnsApart } from "./layout";
import { withoutPlotWall } from "./siteRead";
import type { SiteInputs } from "./siteWorks";
import type { DesignInputs, Layout, ParsedDrawing, Pt, Wall } from "./types";
import { IGNORE_LAYER, OPENING_LAYER, WALL_LAYER } from "./walls";

/** a line this far outside the slab is neither the wall's own face nor something apart from the building, mm */
const NEAR = 400, FAR = 1600;
/** and this long: a sill, a step and a column are shorter */
const LONG = 2000;

export interface EdgeLines { side: "N" | "S" | "E" | "W"; /** nearest and farthest of them from the slab's edge, mm */ from: number; to: number; /** together, along the edge, mm */ length: number }

const together = (spans: [number, number][]) => {
  let sum = 0, end = -Infinity;
  for (const [a, b] of [...spans].sort((p, q) => p[0] - q[0])) { if (b > end) { sum += b - Math.max(a, end); end = b; } }
  return sum;
};

/** The long lines drawn outside the slabs and balconies of a floor, by the side they are on (N: the top of the plan). */
/** One line drawn outside the slab: the side it is on, how far, its span along the edge and its layer. */
export interface EdgeLine { side: EdgeLines["side"]; gap: number; /** where it is on the plan: its y on N and S, its x on E and W, mm */ at: number; lo: number; hi: number; layer: string }
export function edgeLinesOutside(layout: Pick<Layout, "slabs" | "cantilevers">, d: ParsedDrawing, site?: Pick<SiteInputs, "outer" | "inner">, fence: Wall[] = [], /** the engineer said what it is (standOut.ts) */ answered?: (l: EdgeLine) => boolean): EdgeLines[] {
  const found = new Map<EdgeLines["side"], { gaps: number[]; spans: [number, number][] }>();
  for (const l of edgeLineList(layout, d, site, fence)) { if (answered?.(l)) continue; const q = found.get(l.side) ?? { gaps: [], spans: [] }; q.gaps.push(l.gap); q.spans.push([l.lo, l.hi]); found.set(l.side, q); }
  return [...found].map(([side, q]) => ({ side, from: Math.min(...q.gaps), to: Math.max(...q.gaps), length: together(q.spans) })).filter((q) => q.length >= LONG).sort((a, b) => b.length - a.length);
}
export function edgeLineList(layout: Pick<Layout, "slabs" | "cantilevers">, d: ParsedDrawing, site?: Pick<SiteInputs, "outer" | "inner">, fence: Wall[] = []): EdgeLine[] {
  const out: EdgeLine[] = [];
  const rects = [...layout.slabs, ...(layout.cantilevers ?? [])].map((r) => ({ min: r.min, max: r.max }));
  if (!rects.length) return out;
  // the building's own extent: a line that runs on far past it is the plot's, a dimension's or a section's, not an edge
  const x0 = Math.min(...rects.map((q) => q.min.x)) - FAR, x1 = Math.max(...rects.map((q) => q.max.x)) + FAR, y0 = Math.min(...rects.map((q) => q.min.y)) - FAR, y1 = Math.max(...rects.map((q) => q.max.y)) + FAR;
  const inside = (p: Pt) => rects.some((r) => p.x > r.min.x - 200 && p.x < r.max.x + 200 && p.y > r.min.y - 200 && p.y < r.max.y + 200);
  // (the plot's wall and a fence round the garden run beside the building all along: they are no edge of its slab)
  const own = withoutFenceLayer(site ? withoutPlotWall(d, site) : d);
  for (const s of withoutFence(own.segments, fence)) {
    // (a wall outside the slab is a wall the floor did not take, said elsewhere; a window, a column and a drain are no edge)
    if (IGNORE_LAYER.test(s.layer) || WALL_LAYER.test(s.layer) || OPENING_LAYER.test(s.layer) || OTHER.test(s.layer)) continue;
    const dx = Math.abs(s.b.x - s.a.x), dy = Math.abs(s.b.y - s.a.y), H = dy <= 0.01 * dx, V = dx <= 0.01 * dy;
    if ((!H && !V) || Math.max(dx, dy) < LONG) continue;
    const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
    if (inside(mid)) continue;
    const lo = H ? Math.min(s.a.x, s.b.x) : Math.min(s.a.y, s.b.y), hi = H ? Math.max(s.a.x, s.b.x) : Math.max(s.a.y, s.b.y), at = H ? mid.y : mid.x;
    if (lo < (H ? x0 : y0) || hi > (H ? x1 : y1)) continue;
    let best: { side: EdgeLines["side"]; gap: number } | null = null;
    for (const r of rects) {
      // beside this slab: along at least a metre of it
      if (Math.min(hi, H ? r.max.x : r.max.y) - Math.max(lo, H ? r.min.x : r.min.y) < 1000) continue;
      const past = at - (H ? r.max.y : r.max.x), before = (H ? r.min.y : r.min.x) - at, gap = past > 0 ? past : before;
      if (gap <= 0) continue;
      if (!best || gap < best.gap) best = { side: H ? (past > 0 ? "N" : "S") : past > 0 ? "E" : "W", gap };
    }
    if (!best || best.gap < NEAR || best.gap > FAR) continue;
    out.push({ side: best.side, gap: best.gap, at, lo, hi, layer: s.layer });
  }
  return out;
}

/** layers of what runs beside a building in the ground */
const OTHER = /sewer|drain|pipe|صرف|مواسير/i;
const RAMP = /(^|[^a-z])ramp([^a-z]|$)|رامب|منحدر|مطلع\s*(ال)?سيارات|منزل\s*(ال)?سيارات/i;
/** a ramp is named on the plan */
export const rampNamed = (d: Pick<ParsedDrawing, "texts">): boolean => d.texts.some((t) => RAMP.test(t.text));

/** The warning for the architect's columns the design has no column on — where the design uses the architect's columns at all. */
export function sayArchApart(layout: Pick<Layout, "columns" | "grid" | "warnings">, arch: { at: Pt }[]): string | null {
  if (!arch.length || !layout.columns.some((c) => c.arch) || layout.warnings.some((w) => w.startsWith("arch-columns-left:"))) return null;
  const apart = archColumnsApart(arch, layout.columns, { x: layout.grid.x[0]?.pos ?? 0, y: layout.grid.y[0]?.pos ?? 0 });
  return apart ? `arch-columns-apart:${apart}` : null;
}

const m = (v: number) => (v / 1000).toFixed(2);
/** The floor with what its plan draws and the design left out said in its warnings. */
export function sayUnread<L extends Layout>(layout: L, d: ParsedDrawing, inputs: Pick<DesignInputs, "site">, fence: Wall[] = [], answered?: (l: EdgeLine) => boolean): L {
  const lines = edgeLinesOutside(layout, d, inputs.site, fence, answered), more: string[] = [];
  if (lines.length) more.push(`edge-lines-outside:${lines.map((q) => `${q.side} ${m(q.from)}${q.to - q.from > 50 ? `–${m(q.to)}` : ""}/${m(q.length)}`).join("، ")}`);
  if (rampNamed(d) && !inputs.site?.ramp) more.push("ramp-not-designed");
  const apart = sayArchApart(layout, findArchColumns(d));
  if (apart) more.push(apart);
  return more.length ? { ...layout, warnings: [...layout.warnings, ...more] } : layout;
}
