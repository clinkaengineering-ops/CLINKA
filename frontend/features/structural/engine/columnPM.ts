// Columns under axial load + bending (ECP 203, ultimate limit state): strain
// compatibility with the rectangular stress block, steel equal on the two
// faces. Used for the moments the frames take from earthquakes and wind.

import { COLUMN_MIN_STEEL, SEISMIC_AXIAL, blockDepthRatio, columnAxial, columnFyd, columnStressBlock } from "./codes/active";
const ES = 200_000; // N/mm²
const EPS_CU = 0.003;
const EDGE = 50; // mm, centre of the bars from the face

/** Axial capacity (kN) and moment capacity (kN·m) for a neutral-axis depth c (mm). */
function section(c: number, b: number, t: number, as: number, fcu: number, fy: number) {
  const a = Math.min(blockDepthRatio(fcu) * c, t);
  const cc = columnStressBlock(fcu) * a * b; // N
  const fyd = columnFyd(fy);
  const d = t - EDGE;
  const stress = (eps: number) => Math.max(-fyd, Math.min(fyd, ES * eps));
  const fsc = stress((EPS_CU * (c - EDGE)) / c); // compression face bars (+ = compression)
  const fst = stress((EPS_CU * (c - d)) / c); // far face bars
  const half = as / 2;
  const n = cc + half * fsc + half * fst;
  const m = cc * (t / 2 - a / 2) + half * fsc * (t / 2 - EDGE) - half * fst * (d - t / 2);
  return { n: n / 1000, m: m / 1e6 };
}

/** Does the section carry Pu (kN, compression +) with Mu (kN·m)? */
export function pmOk(b: number, t: number, as: number, fcu: number, fy: number, pu: number, mu: number): boolean {
  // ECP 203 upper limit on axial load for columns
  const pMax = columnAxial(fcu, fy, b * t, as);
  if (pu > pMax) return false;
  // find the neutral axis that gives N = Pu (N grows with c), then compare moments
  let lo = 1, hi = 3 * t;
  if (section(hi, b, t, as, fcu, fy).n < pu) return false;
  if (section(lo, b, t, as, fcu, fy).n > pu) lo = 0.5; // nearly pure bending under tension: keep the bracket
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (section(mid, b, t, as, fcu, fy).n < pu) lo = mid;
    else hi = mid;
  }
  return section(hi, b, t, as, fcu, fy).m >= mu - 1e-6;
}

/**
 * Moment capacity (kN·m) of the section at axial load Pu, bending the side `t`
 * (`b` the other side, `as` the steel on the two bending faces). null when the
 * section cannot carry Pu at all.
 */
export function pmCapacity(b: number, t: number, as: number, fcu: number, fy: number, pu: number): number | null {
  if (pu > columnAxial(fcu, fy, b * t, as)) return null;
  let lo = 1, hi = 3 * t;
  if (section(hi, b, t, as, fcu, fy).n < pu) return null;
  if (section(lo, b, t, as, fcu, fy).n > pu) lo = 0.5;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (section(mid, b, t, as, fcu, fy).n < pu) lo = mid;
    else hi = mid;
  }
  return Math.max(0, section(hi, b, t, as, fcu, fy).m);
}

/**
 * Smallest total steel (mm², both faces) so the section carries Pu with Mu,
 * from 1 % up to 4 % of the section; null when even 4 % is not enough.
 * `depth` is the side that bends (t), `width` the other side (b).
 */
export function pmSteel(width: number, depth: number, fcu: number, fy: number, cases: { pu: number; mu: number }[]): number | null {
  const ac = width * depth;
  for (let ratio = COLUMN_MIN_STEEL; ratio <= 0.04 + 1e-9; ratio += 0.002) {
    const as = ratio * ac;
    if (cases.every((k) => pmOk(width, depth, as, fcu, fy, k.pu, k.mu))) return as;
  }
  return null;
}

/**
 * Steel for a column with an earthquake moment in each direction. The moment
 * about the strong axis and the one about the weak axis are checked on their
 * own (uniaxial); the seismic combination uses 0.75·Pu (1.12D + αL) and
 * 0.55·Pu (0.9D) with the moment.
 */
export function columnSteelWithMoments(b: number, t: number, pu: number, mStrong: number, mWeak: number, fcu: number, fy: number): number | null {
  const cases = (m: number) => [{ pu: SEISMIC_AXIAL.high * pu, mu: m }, { pu: SEISMIC_AXIAL.low * pu, mu: m }];
  const small = Math.min(b, t), big = Math.max(b, t);
  const s1 = pmSteel(small, big, fcu, fy, cases(mStrong));
  const s2 = pmSteel(big, small, fcu, fy, cases(mWeak));
  if (s1 === null || s2 === null) return null;
  return Math.max(s1, s2);
}
