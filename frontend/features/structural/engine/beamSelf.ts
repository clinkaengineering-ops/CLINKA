// How much of a beam's depth is already in the slab's weight.
//
// A beam's own weight is counted for its web below the slab only: the top of it is slab, and the slab's load has it.
// Round a hall open to the floor below, a beam under the outer wall has no slab on either side — there the whole
// depth is the beam's own (it was counted 30 cm short on a mosque's gallery floor: 2.6 kN/m of 7).
import type { Layout, Pt } from "./types";
import { pointInPolygon } from "./polygon";
import { CONCRETE_UNIT } from "./codes/active";

/** no slab lies on either side of the line a → b, anywhere along it */
export function noSlabBeside(layout: Pick<Layout, "slabs">, a: Pt, b: Pt): boolean {
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = (-(b.y - a.y) / L) * 200, ny = ((b.x - a.x) / L) * 200;
  for (let k = 1; k < 10; k++)
    for (const s of [1, -1]) {
      const p = { x: a.x + ((b.x - a.x) * k) / 10 + s * nx, y: a.y + ((b.y - a.y) * k) / 10 + s * ny };
      if (layout.slabs.some((q) => (q.poly ? pointInPolygon(p, q.poly) : p.x > q.min.x && p.x < q.max.x && p.y > q.min.y && p.y < q.max.y))) return false;
    }
  return true;
}

/** the depth of the beam that is its own weight, mm: below the slab `t`, or all of it where no slab is beside it */
export const webDepth = (b: { h: number; bare?: boolean }, t: number): number => Math.max(0, b.h - (b.bare ? 0 : t));

/** the beam's own weight, kN/m (service): its web, and what its solid width weighs over the slab it takes the place of */
export const beamOwn = (b: { b: number; h: number; bare?: boolean; fill?: number }, t: number): number =>
  (b.b / 1000) * ((webDepth(b, t) / 1000) * CONCRETE_UNIT + (b.bare ? 0 : b.fill ?? 0));
