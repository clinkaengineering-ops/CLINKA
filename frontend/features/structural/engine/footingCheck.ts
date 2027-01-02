// What a footing that stands alone is found to need on the size and the bars it is given, for the calculation report: its
// punching, its shear as a wide beam and its bending each way, without the earthquake and with it (DL-15). The report gave
// a footing's size and its soil pressure, and a reviewer could not follow it from its load to its bars.
import { shearQcu, slabMinSteel, punchingQcupFooting } from "./codes/active";
import { flexureSteel } from "./design";
import { faceForces, forStrength, punchingWithMoment, quakeAxial, type FootAction } from "./footingQuake";
import type { FootingDesign } from "./footings";
import type { DesignInputs } from "./types";

export interface FootingCheck {
  /** the column's ultimate load, kN */
  pu: number;
  /** shear stress at d/2 from the column, and as a wide beam at d from it, N/mm² */
  punch: { stress: number; allowed: number };
  oneWay: { stress: number; allowed: number };
  /** at the column's faces: the moment (kN·m/m), and the steel it needs, the least allowed included, against what is given (mm²/m) */
  bendL: { m: number; need: number; given: number };
  bendB: { m: number; need: number; given: number };
  /** an earthquake or a wind moment at the column's foot is in these figures */
  quake: boolean;
  ok: boolean;
}

/** `c`: the column on it, t along the footing's L. `act`: what the earthquake or the wind brings to its foot. */
export function checkFooting(f: Pick<FootingDesign, "L" | "B" | "h" | "meshL" | "meshB">, c: { b: number; t: number; pu: number }, inputs: DesignInputs, act?: FootAction): FootingCheck {
  const L = f.L / 1000, B = f.B / 1000, d = f.h - 70, allowable = Math.max(50, inputs.soilBearing);
  const qu = c.pu / (L * B), pa = (c.t + d) / 1000, pb = (c.b + d) / 1000;
  const cL = (f.L - c.t) / 2000, cB = (f.B - c.b) / 2000; // m
  let punch = Math.max(0, ((c.pu - qu * pa * pb) * 1000) / (2 * (pa + pb) * 1000 * d));
  let shear = (qu * Math.max(0, Math.max(cL, cB) - d / 1000)) / d;
  let mL = (qu * cL * cL) / 2, mB = (qu * cB * cB) / 2;
  if (act) {
    const own = forStrength(act), pE = quakeAxial(c.pu, own), V = pE * (1 - (pa * pb) / (L * B));
    const fL = faceForces(pE, own.mL, L, B, cL, d / 1000, allowable), fB = faceForces(pE, own.mB, B, L, cB, d / 1000, allowable);
    punch = Math.max(punch, punchingWithMoment(V, own.mL, c.t, c.b, d), punchingWithMoment(V, own.mB, c.b, c.t, d));
    shear = Math.max(shear, fL.v / d, fB.v / d);
    mL = Math.max(mL, fL.m);
    mB = Math.max(mB, fB.m);
  }
  const least = Math.max(slabMinSteel(inputs.fy, 1000, d, f.h, inputs.fcu), 0.0015 * 1000 * f.h * 0.5);
  const need = (m: number, dd: number) => Math.max(flexureSteel(m, 1000, dd, inputs.fcu, inputs.fy) ?? Infinity, least);
  const bendL = { m: mL, need: need(mL, d), given: f.meshL.area }, bendB = { m: mB, need: need(mB, d - 15), given: f.meshB.area };
  const punchOk = punchingQcupFooting(inputs.fcu, c.b, c.t, d), shearOk = shearQcu(inputs.fcu, d, Math.min(f.meshL.area, f.meshB.area) / (1000 * d));
  const within = (a: number, b: number) => a <= b * 1.001;
  return {
    pu: c.pu, punch: { stress: punch, allowed: punchOk }, oneWay: { stress: shear, allowed: shearOk }, bendL, bendB, quake: !!act,
    ok: within(punch, punchOk) && within(shear, shearOk) && within(bendL.need, bendL.given) && within(bendB.need, bendB.given),
  };
}
