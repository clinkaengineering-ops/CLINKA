// A side of a solid slab with no beam under it: a façade beam the engineer took out, or one the layout never ran.
//
// The slab used to be designed by the coefficients of a rectangle held on four sides, and the load of the bare side was
// given to nobody: it was in neither the beams nor the 3-D model (AN-07). Such a panel gets its outline here, with the bare
// side free, and goes the way of every slab that is not a plain rectangle: its own plate analysis (slabPlate.ts), whose
// reactions send the whole load to the sides that are held.
//
// Solid slabs only: a ribbed or a flat slab is designed by its own analysis. A side the slab runs on past into its neighbour
// is not a bare one.
import { autoPanelSystem } from "./systemChoice";
import { markOutlines } from "./slabEdges";
import { shapeName } from "./polygon";
import type { DesignInputs, Layout, Pt, SlabPanel } from "./types";

/** a slab's side this near a beam's line rests on it, mm (half a beam and a wall's thickness: issues.ts says "bare" by the same) */
const ON = 350;
/** a shorter bare stretch is a door's width at a column: the slab spans it */
const LEAST = 1000;
const STEP = 250;

const off = (p: Pt, a: Pt, b: Pt) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};

/** the layout with every bare side of its solid slabs marked free; the same layout when there is none */
export function markBareSides(layout: Layout, system: DesignInputs["system"]): Layout {
  if (system === "flat" || !layout.beams.length) return layout;
  const solid = (p: SlabPanel) => { const s = p.system ?? (system === "auto" ? autoPanelSystem(p) : system === "hourdi" && !p.wet ? "hourdi" : "solid"); return s === "solid" && !p.inGrid; };
  const held = [...layout.beams, ...(layout.freeBeams ?? []), ...(layout.slopedWalls ?? [])].map((b) => ({ a: b.a, b: b.b }));
  for (const c of layout.cores ?? []) { const q = [c.min, { x: c.max.x, y: c.min.y }, c.max, { x: c.min.x, y: c.max.y }]; q.forEach((a, k) => held.push({ a, b: q[(k + 1) % 4] })); }
  const inside = (q: Pt, me: SlabPanel) => layout.slabs.some((o) => o !== me && q.x > o.min.x && q.x < o.max.x && q.y > o.min.y && q.y < o.max.y);
  const found: string[] = [];
  const slabs = layout.slabs.map((p) => {
    // (a cut panel with no outline is known by its area only: its box is not its shape, and the check of outlines stopped the
    // whole 3-D analysis over it. Its load that reaches no beam is told of by the model)
    if (!solid(p) || ((p.irregular || p.cutFactor !== undefined) && !p.poly)) return p;
    const poly = p.poly ?? [p.min, { x: p.max.x, y: p.min.y }, p.max, { x: p.min.x, y: p.max.y }];
    const out: Pt[] = [], free: boolean[] = [];
    let any = false;
    poly.forEach((a, k) => {
      const b = poly[(k + 1) % poly.length], L = Math.hypot(b.x - a.x, b.y - a.y), was = !!p.edgeFree?.[k];
      out.push(a); free.push(was);
      if (was || L < LEAST) return;
      const N = Math.max(1, Math.round(L / STEP)), ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, at = (t: number): Pt => ({ x: a.x + ux * L * t, y: a.y + uy * L * t });
      const bare = Array.from({ length: N }, (_, z) => { const q = at((z + 0.5) / N); return !held.some((h) => off(q, h.a, h.b) <= ON) && ![1, -1].some((s) => inside({ x: q.x - uy * s * 300, y: q.y + ux * s * 300 }, p)); });
      // the bare stretches, each with the corners it makes on the side
      for (let z = 0; z < N; ) {
        let e = z;
        while (e < N && bare[e] === bare[z]) e++;
        if (bare[z] && ((e - z) / N) * L >= LEAST) {
          any = true;
          // (an end within a step of a corner is the corner)
          if (z <= 1) free[free.length - 1] = true;
          else { out.push(at(z / N)); free.push(true); }
          if (e < N - 1) { out.push(at(e / N)); free.push(false); }
        }
        z = e;
      }
    });
    if (!any) return p;
    found.push(p.id);
    const q: SlabPanel = { ...p, poly: out, edgeFree: free, shape: shapeName(out) };
    delete q.edgeCont;
    return q;
  });
  if (!found.length) return layout;
  return markOutlines({ ...layout, slabs, warnings: [...layout.warnings, `slab-bare-side:${found.join("، ")}`] });
}
