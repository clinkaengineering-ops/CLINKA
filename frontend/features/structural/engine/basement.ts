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
import type { BarSet, ColumnDesign, DesignInputs, Layout } from "./types";
import { BASEMENT, UPLIFT, earthCoefficient, upliftSafety, punchingQcup, shearQcu, slabMinSteel } from "./codes/active";
import { flexureSteel, slabBars } from "./design";
import { isPerimeterBeam } from "./systems";
import { MOMENT, quarters } from "./punching";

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
  const K = earthCoefficient(inputs.soilSource === "clay");
  const soil = K * (b.water ? BASEMENT.soilSubmerged : BASEMENT.soilUnit) * H;
  const water = b.water ? BASEMENT.waterUnit * H : 0;
  const pBase = f * (soil + water);
  const qSur = f * K * BASEMENT.surcharge;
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
    const asMin = slabMinSteel(inputs.fy, 1000, d, undefined, inputs.fcu);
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
    outside: slabBars(slabMinSteel(inputs.fy, 1000, d, undefined, inputs.fcu) * 3), inside: slabBars(slabMinSteel(inputs.fy, 1000, d, undefined, inputs.fcu)), horizontal: slabBars(0.001 * 1000 * t),
    perimeter: round(perimeter), ok: false,
  };
}

const round = (v: number) => Math.round(v * 10) / 10;

export interface UpliftCheck {
  /** water head under the floor, m (basement height + floor thickness) */
  head: number;
  /** basement plan area, m² */
  area: number;
  /** total water uplift, kN (service) */
  uplift: number;
  /** permanent weight holding the building down, kN (no live load, no partitions) */
  weight: number;
  /** weight / uplift */
  fs: number;
  /** the building does not float with this floor */
  ok: boolean;
  /** floor slab under the water, mm, and its net ultimate upward pressure, kN/m² */
  floorT: number;
  wNet: number;
  /** largest column spacing it spans, m */
  span: number;
  /** water pushes up: tension on top in the span, at the bottom over the columns */
  top: BarSet;
  bottom: BarSet;
  /** punching of the floor round its worst inner column (demand over strength); those at the edge stand on the wall */
  punch?: { id: string; ratio: number };
  /** thickness needed for weight alone is beyond reason: tension piles or anchors */
  needsAnchors: boolean;
}

/**
 * Water under the basement pushes the whole building up like a boat. The
 * permanent weight (structure and finishes, unfactored) must beat it with a
 * margin; when it does not, the floor is thickened (each 10 cm of concrete adds
 * 2.5 kN/m² but also 1 kN/m² more water) up to a limit, beyond which anchors or
 * tension piles are needed. The floor itself spans between the columns under
 * the net upward pressure, like a flat slab upside down: the columns hold it
 * down, so it is checked for punching round each of them too.
 */
export function checkUplift(
  b: BasementInputs, inputs: DesignInputs, layout: Layout,
  concrete: { floors: number; wall: RetainingWallDesign; columns?: ColumnDesign[] },
): UpliftCheck | null {
  if (!b.water || !layout.slabs.length) return null;
  const A = layout.slabs.reduce((s, p) => s + ((p.max.x - p.min.x) / 1000) * ((p.max.y - p.min.y) / 1000), 0);
  if (A <= 0) return null;
  const H = b.height / 1000;
  const gw = BASEMENT.waterUnit, gc = UPLIFT.concreteUnit, fs = upliftSafety();
  // weight without the floor: the storeys' concrete, the basement walls, finishes on every floor
  const walls = concrete.wall.perimeter * H * (concrete.wall.t / 1000);
  const w0 = gc * (concrete.floors + walls) + inputs.floorCover * A * (inputs.floors + 1);
  // smallest floor thickness for W ≥ fs·U:  w0 + gc·A·t ≥ fs·gw·(H + t)·A
  const tNeed = (fs * gw * H * A - w0) / ((gc - fs * gw) * A); // m
  let t = Math.max(UPLIFT.minFloor, Math.ceil((tNeed * 1000) / 50) * 50);
  const needsAnchors = t > UPLIFT.maxFloor;
  if (needsAnchors) t = UPLIFT.maxFloor;
  // floor bending between columns
  const gaps = (g: { pos: number }[]) => g.slice(1).map((v, i) => v.pos - g[i].pos);
  const span = Math.max(...gaps(layout.grid.x), ...gaps(layout.grid.y), 1000) / 1000;
  const qcu = shearQcu(inputs.fcu);
  const inner = (concrete.columns ?? []).flatMap((cd) => {
    const c = layout.columns.find((o) => o.id === cd.id);
    return c && cd.tribArea > 0 && quarters(layout, c).kind === "interior" ? [{ cd, round: !!c.arch?.round }] : [];
  });
  /** the worst inner column under a net pressure, with the floor's depth: the flat slab's own check (punching.ts) */
  const punching = (wNet: number, d: number) =>
    inner.reduce<{ id: string; ratio: number } | undefined>((worst, { cd, round: circle }) => {
      const b0 = 2 * (cd.b + d + cd.t + d) * (circle ? Math.PI / 4 : 1);
      const v = wNet * Math.max(0, cd.tribArea - ((cd.b + d) / 1000) * ((cd.t + d) / 1000)) * MOMENT.interior;
      const ratio = (v * 1000) / (b0 * d) / punchingQcup(inputs.fcu, Math.min(cd.b, cd.t), Math.max(cd.b, cd.t), 4, d, b0);
      return !worst || ratio > worst.ratio ? { id: cd.id, ratio } : worst;
    }, undefined);
  for (; ; t += 50) {
    const head = H + t / 1000;
    const wNet = Math.max(0, BASEMENT.factor * gw * head - UPLIFT.selfFactor * gc * (t / 1000));
    const M = (wNet * span * span) / 10;
    const d = t - 75;
    const as = flexureSteel(M, 1000, d, inputs.fcu, inputs.fy);
    const q = (wNet * span * 0.5 * 1000) / (1000 * d);
    const punch = punching(wNet, d);
    if ((as === null || q > qcu || (punch?.ratio ?? 0) > 1) && t < 3000) continue;
    const asMin = slabMinSteel(inputs.fy, 1000, d, undefined, inputs.fcu);
    const steel = slabBars(Math.max(as ?? asMin, asMin));
    const weight = w0 + gc * A * (t / 1000);
    const uplift = gw * head * A;
    return {
      head: round(head), area: round(A), uplift: Math.round(uplift), weight: Math.round(weight),
      fs: Math.round((weight / uplift) * 100) / 100, ok: !needsAnchors && weight >= fs * uplift - 1 && (punch?.ratio ?? 0) <= 1,
      floorT: t, wNet: round(wNet), span: round(span), top: steel, bottom: steel, needsAnchors,
      ...(punch ? { punch: { id: punch.id, ratio: Math.round(punch.ratio * 100) / 100 } } : {}),
    };
  }
}

/** Length of the building's outline (the outer beams), m. */
export function outlineLength(layout: Layout): number {
  return layout.beams.filter((b) => isPerimeterBeam(layout, b)).reduce((s, b) => s + b.length / 1000, 0);
}
