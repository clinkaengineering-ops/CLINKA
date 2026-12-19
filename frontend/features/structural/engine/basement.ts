// The basement: the retaining walls around it, and what it adds to the
// building above (the ground floor slab over it, one more storey of columns).
//
// A basement wall holds the earth (and the water, if the water table is high)
// back. It stands fixed on the raft and is held at the top by the ground floor
// slab: a vertical one-way slab, fixed at the bottom and pinned at the top,
// under a pressure that grows with depth (triangle) plus a surcharge at the
// surface (uniform). Closed-form moments for that case:
//   triangle p (at the base):  M_base = pH²/15,  M_span = 0.0298 pH²,  V_base = 0.4 pH
//   uniform q:                 M_base = qH²/8,   M_span = 9qH²/128,   V_base = 5qH/8
import type { BarSet, DesignInputs, Layout } from "./types";
import { BASEMENT, shearQcu } from "./codes/ecp203";
import { flexureSteel, slabBars } from "./design";
import { isPerimeterBeam } from "./systems";

export interface BasementInputs {
  /** clear height of the basement storey, mm */
  height: number;
  /** live load on the ground floor slab over the basement, kN/m² (shops 4–5, homes 2) */
  groundLive: number;
  /** the water table is high (assumed up to ground level) */
  water: boolean;
}

export interface RetainingWallDesign {
  H: number; // mm, height retained
  t: number; // mm
  /** ultimate pressure at the base: from the soil (and water) triangle, and from the surcharge, kN/m² */
  pBase: number;
  qSur: number;
  mBase: number; // kN·m/m, earth face at the bottom
  mSpan: number; // kN·m/m, inside face
  vBase: number; // kN/m
  /** earth face, vertical, at the base (with dowels into the raft) */
  outside: BarSet;
  /** inside face, vertical */
  inside: BarSet;
  /** horizontal bars, each face */
  horizontal: BarSet;
  /** wall length around the basement, m */
  perimeter: number;
  ok: boolean;
}

export function designRetainingWall(b: BasementInputs, inputs: DesignInputs, perimeter: number): RetainingWallDesign {
  const H = b.height / 1000; // m
  const f = BASEMENT.factor;
  // pressure at the base: soil (submerged under water) + water, and the surcharge
  const soil = BASEMENT.K0 * (b.water ? BASEMENT.soilSubmerged : BASEMENT.soilUnit) * H;
  const water = b.water ? BASEMENT.waterUnit * H : 0;
  const pBase = f * (soil + water);
  const qSur = f * BASEMENT.K0 * BASEMENT.surcharge;
  const mBase = (pBase * H * H) / 15 + (qSur * H * H) / 8;
  const mSpan = 0.0298 * pBase * H * H + (9 * qSur * H * H) / 128;
  const vBase = 0.4 * pBase * H + (5 * qSur * H) / 8;
  const qcu = shearQcu(inputs.fcu); // no shear steel in walls
  for (let t = BASEMENT.minWall; t <= 600; t += 50) {
    const d = t - 50 - 8; // 50 mm cover on the earth face
    const asBase = flexureSteel(mBase, 1000, d, inputs.fcu, inputs.fy);
    const asSpan = flexureSteel(mSpan, 1000, d, inputs.fcu, inputs.fy);
    const q = (vBase * 1000) / (1000 * d);
    if (asBase === null || asSpan === null || q > qcu) continue;
    const asMin = (0.6 / inputs.fy) * 1000 * d;
    return {
      H: b.height, t, pBase: round(pBase), qSur: round(qSur), mBase: round(mBase), mSpan: round(mSpan), vBase: round(vBase),
      outside: slabBars(Math.max(asBase, asMin)),
      inside: slabBars(Math.max(asSpan, asMin)),
      horizontal: slabBars(Math.max(0.001 * 1000 * t, asMin * 0.5)), // ≥ 0.2 % of the wall, half each face
      perimeter: round(perimeter),
      ok: true,
    };
  }
  const t = 600, d = t - 58;
  return {
    H: b.height, t, pBase: round(pBase), qSur: round(qSur), mBase: round(mBase), mSpan: round(mSpan), vBase: round(vBase),
    outside: slabBars((0.6 / inputs.fy) * 1000 * d * 3), inside: slabBars((0.6 / inputs.fy) * 1000 * d), horizontal: slabBars(0.001 * 1000 * t),
    perimeter: round(perimeter), ok: false,
  };
}

const round = (v: number) => Math.round(v * 10) / 10;

/** Length of the building's outline (the outer beams), m. */
export function outlineLength(layout: Layout): number {
  return layout.beams.filter((b) => isPerimeterBeam(layout, b)).reduce((s, b) => s + b.length / 1000, 0);
}
