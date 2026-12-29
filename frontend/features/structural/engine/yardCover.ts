// The covering of the yard beside the building. A garage that runs on under the yard, out to the plot's wall, is roofed there
// at the street's level, not at the ground floor's: the slab of the ground floor ends at its façade. The two are designed as
// one slab at the floor's level; the step between them needs a beam that holds both, which is the engineer's to place. Here
// such panels are found by the plan alone and named (P-270). Nothing is changed in the design.
import { outerRing } from "./siteWorks";
import type { SiteInputs } from "./siteWorks";
import type { Layout, Pt, Wall } from "./types";

/** the farthest a yard's covering goes from the façade, and how near the plot's wall its far side is, mm */
const DEEP = 3500, NEAR = 500;

/** the lowest slab's panels that lie outside the ground floor's façade, against the plot's wall */
export function yardCover(layout: Pick<Layout, "slabs">, walls: Wall[], rooms: { at: Pt }[], site: SiteInputs | undefined): string[] {
  if (!site || site.outer.length < 4) return [];
  const ring = outerRing(site);
  const facade = (y: boolean, line: number, a: number, b: number) => walls.filter((w) => w.thickness >= 180 && (w.orientation === "H") === y)
    .reduce((s, w) => { const at = y ? w.a.y : w.a.x, lo = y ? Math.min(w.a.x, w.b.x) : Math.min(w.a.y, w.b.y), hi = y ? Math.max(w.a.x, w.b.x) : Math.max(w.a.y, w.b.y); return Math.abs(at - line) < 300 ? s + Math.max(0, Math.min(hi, b) - Math.max(lo, a)) : s; }, 0) >= 0.25 * (b - a); // (what its windows leave of it)
  const plot = (y: boolean, line: number, a: number, b: number) => ring.some(({ a: p, b: q }) => (y ? Math.abs(p.y - q.y) < 10 && Math.abs(p.y - line) < NEAR && Math.min(p.x, q.x) < b && Math.max(p.x, q.x) > a : Math.abs(p.x - q.x) < 10 && Math.abs(p.x - line) < NEAR && Math.min(p.y, q.y) < b && Math.max(p.y, q.y) > a));
  return layout.slabs.filter((s) => {
    const { min, max } = s;
    if (rooms.some((r) => r.at.x > min.x && r.at.x < max.x && r.at.y > min.y && r.at.y < max.y)) return false;
    const across = (y: boolean) => (y ? max.y - min.y : max.x - min.x) <= DEEP;
    const side = (y: boolean, near: number, far: number) => across(y) && plot(y, near, y ? min.x : min.y, y ? max.x : max.y) && facade(y, far, y ? min.x : min.y, y ? max.x : max.y);
    if (!(side(true, min.y, max.y) || side(true, max.y, min.y) || side(false, min.x, max.x) || side(false, max.x, min.x))) return false;
    // a wall inside it makes it a room of the floor
    return !walls.some((w) => { const m = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 }; return m.x > min.x + 400 && m.x < max.x - 400 && m.y > min.y + 400 && m.y < max.y - 400; });
  }).map((s) => s.id);
}

export const sayYardCover = <L extends Layout>(layout: L, walls: Wall[], rooms: { at: Pt }[], site: SiteInputs | undefined): L => {
  const found = yardCover(layout, walls, rooms, site);
  return found.length ? { ...layout, warnings: [...layout.warnings, `yard-cover:${found.join("، ")}`] } : layout;
};
