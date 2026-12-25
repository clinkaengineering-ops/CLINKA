// Beams with no slab beside them, on any floor of the building.
//
// A beam of a floor carries slab on one side at least. One with nothing on either side is a sign that a slab is missing
// or that the beam should not be there: on a mosque's mezzanine the rooms of the ground floor beside it had beams over
// them and no slab, and only the design floor was looked at. Not counted: a beam at the edge of an opening (a stair, a
// well, a hall open to the floor below), and one under a balcony.
import { pointInPolygon } from "./polygon";
import type { Layout, Pt } from "./types";

const ASIDE = 300; // mm from the beam's line
const SHARE = 0.5; // bare along more than this share of its length

export function beamsWithoutSlab(layout: Layout, sloped: { id: string; a: Pt; b: Pt }[] = []): string[] {
  if (!layout.slabs.length) return [];
  const xs = layout.grid.x.map((g) => g.pos), ys = layout.grid.y.map((g) => g.pos);
  const inBox = (p: Pt, x0: number, y0: number, x1: number, y1: number) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  const slab = (p: Pt) =>
    layout.slabs.some((s) => (s.poly && s.poly.length > 2 ? pointInPolygon(p, s.poly) : inBox(p, s.min.x, s.min.y, s.max.x, s.max.y))) ||
    (layout.edgeCells ?? []).some((c) => !c.inside && c.poly.length > 2 && pointInPolygon(p, c.poly));
  // a cell of the floor whose panel was taken out is an opening; so are the drawn wells and the stairs
  const open = (p: Pt) =>
    layout.inside.some((col, i) => p.x >= xs[i] && p.x <= xs[i + 1] && col.some((v, j) => v && p.y >= ys[j] && p.y <= ys[j + 1] && !layout.slabs.some((s) => i >= s.xi && i < s.xi2 && j >= s.yi && j < s.yi2))) ||
    (layout.openings ?? []).some((o) => inBox(p, o.at.x - o.w / 2, o.at.y - o.h / 2, o.at.x + o.w / 2, o.at.y + o.h / 2)) ||
    (layout.stairs ?? []).some((s) => inBox(p, s.min.x - ASIDE, s.min.y - ASIDE, s.max.x + ASIDE, s.max.y + ASIDE));
  const balcony = new Set((layout.cantilevers ?? []).map((c) => c.beamId));
  return [...layout.beams, ...sloped]
    .filter((b) => {
      const L = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y);
      if (L < 1 || balcony.has(b.id)) return false;
      const nx = (-(b.b.y - b.a.y) / L) * ASIDE, ny = ((b.b.x - b.a.x) / L) * ASIDE, N = 20;
      let bare = 0;
      for (let k = 0; k < N; k++) {
        const t = (k + 0.5) / N, x = b.a.x + (b.b.x - b.a.x) * t, y = b.a.y + (b.b.y - b.a.y) * t;
        const p = { x: x + nx, y: y + ny }, q = { x: x - nx, y: y - ny };
        if (!slab(p) && !slab(q) && !open(p) && !open(q)) bare++;
      }
      return bare > SHARE * N;
    })
    .map((b) => b.id);
}
