// Columns under axial load + bending (ECP 203, ultimate limit state): strain
// compatibility with the rectangular stress block, every bar at its own depth:
// the bars go all round the section, so those on the side faces work too, but
// with a shorter arm than the ones on the two bending faces.

import { barCentre, COLUMN_MIN_STEEL, seismicAxial, blockDepthRatio, columnAxial, columnFyd, columnStressBlock, eccentricFactor } from "./codes/active";
const ES = 200_000; // N/mm²
const EPS_CU = 0.003;
const SIDE_LAYERS = 6;
const BAR16 = (Math.PI * 16 * 16) / 4;

/**
 * The part of the steel that lies between the two bending faces, when the bars go round the section: four at the
 * corners, the others shared by the faces by their length (Φ16 taken: more bars, so fewer of them at the corners —
 * on the safe side). `depth` is the side that bends.
 */
export function sideShare(as: number, width: number, depth: number): number {
  let n = Math.max(4, Math.ceil(as / BAR16));
  if (n % 2) n++;
  return ((n - 4) * (depth / (width + depth))) / n;
}

/** Axial capacity (kN) and moment capacity (kN·m) for a neutral-axis depth c (mm). */
function section(c: number, b: number, t: number, as: number, fcu: number, fy: number, side = 0) {
  const a = Math.min(blockDepthRatio(fcu) * c, t);
  const cc = columnStressBlock(fcu) * a * b; // N
  const fyd = columnFyd(fy);
  const EDGE = barCentre(); // mm, centre of the bars from the face, by the cover of the code in force
  const d = t - EDGE;
  const stress = (eps: number) => Math.max(-fyd, Math.min(fyd, ES * eps));
  const fsc = stress((EPS_CU * (c - EDGE)) / c); // compression face bars (+ = compression)
  const fst = stress((EPS_CU * (c - d)) / c); // far face bars
  const half = ((1 - side) * as) / 2;
  let n = cc + half * fsc + half * fst;
  let m = cc * (t / 2 - a / 2) + half * fsc * (t / 2 - EDGE) - half * fst * (d - t / 2);
  // the bars between the two bending faces, spread along the side faces
  if (side > 0) for (let k = 0; k < SIDE_LAYERS; k++) {
    const y = EDGE + ((k + 0.5) * (d - EDGE)) / SIDE_LAYERS;
    const f = (((side * as) / SIDE_LAYERS) * stress((EPS_CU * (c - y)) / c));
    n += f;
    m += f * (t / 2 - y);
  }
  return { n: n / 1000, m: m / 1e6 };
}

/** Does the section carry Pu (kN, compression +) with Mu (kN·m)? `as`: all its steel, round its four faces. */
export function pmOk(b: number, t: number, as: number, fcu: number, fy: number, pu: number, mu: number): boolean {
  // ECP 203 upper limit on axial load for columns
  const pMax = columnAxial(fcu, fy, b * t, as);
  if (pu > pMax) return false;
  const cap = pmCapacitySafe(b, t, as, fcu, fy, pu, sideShare(as, b, t));
  return cap !== null && cap >= mu - 1e-6;
}

/**
 * Moment capacity (kN·m) of the section at axial load Pu, bending the side `t`
 * (`b` the other side, `as` the steel, the part `side` of it between the two
 * bending faces and the rest on them). null when the section cannot carry Pu at all.
 */
export function pmCapacity(b: number, t: number, as: number, fcu: number, fy: number, pu: number, side = 0): number | null {
  return pu > columnAxial(fcu, fy, b * t, as) ? null : bent(b, t, as, fcu, fy, pu, side);
}
function bent(b: number, t: number, as: number, fcu: number, fy: number, pu: number, side: number): number | null {
  // the neutral axis that gives N = Pu (N grows with c)
  let lo = 1, hi = 3 * t;
  if (section(hi, b, t, as, fcu, fy, side).n < pu) return null;
  if (section(lo, b, t, as, fcu, fy, side).n > pu) lo = 0.5;
  // N alone, as section() has it to the last bit, with all that does not change with c taken out of the loop
  const ratio = blockDepthRatio(fcu), block = columnStressBlock(fcu), fyd = columnFyd(fy), edge = barCentre(), d = t - edge;
  const half = ((1 - side) * as) / 2, layer = (side * as) / SIDE_LAYERS;
  const axial = (c: number) => {
    const at = (y: number) => { const s = ES * ((EPS_CU * (c - y)) / c), up = s < fyd ? s : fyd; return up > -fyd ? up : -fyd; };
    const a = Math.min(ratio * c, t);
    let n = block * a * b + half * at(edge) + half * at(d);
    if (side > 0) for (let k = 0; k < SIDE_LAYERS; k++) n += layer * at(edge + ((k + 0.5) * (d - edge)) / SIDE_LAYERS);
    return n / 1000;
  };
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (mid === hi) break; // (nothing between the two any more)
    if (axial(mid) < pu) lo = mid;
    else hi = mid;
  }
  return Math.max(0, section(hi, b, t, as, fcu, fy, side).m);
}

/**
 * Smallest total steel (mm², round the section) so the section carries Pu with Mu,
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
 * own (uniaxial); the seismic combination uses the most and the least axial load
 * that come with it: 0.75·Pu (1.12D + αL) and 0.55·Pu (0.9D) in ECP, the other codes' in seismicAxial().
 */
export function columnSteelWithMoments(b: number, t: number, pu: number, mStrong: number, mWeak: number, fcu: number, fy: number): number | null {
  const share = seismicAxial();
  const cases = (m: number) => [{ pu: share.high * pu, mu: m }, { pu: share.low * pu, mu: m }];
  const small = Math.min(b, t), big = Math.max(b, t);
  const s1 = pmSteel(small, big, fcu, fy, cases(mStrong));
  const s2 = pmSteel(big, small, fcu, fy, cases(mWeak));
  if (s1 === null || s2 === null) return null;
  return Math.max(s1, s2);
}

/**
 * The same with the material factors ECP 203-2025 Eq. 3-16 gives a small eccentricity: both grow by k, so the section
 * carries N and M when it carries k·N and k·M with the factors as they are. k goes by the eccentricity of the answer itself.
 */
export function pmCapacitySafe(b: number, t: number, as: number, fcu: number, fy: number, pu: number, side = 0): number | null {
  let m = pmCapacity(b, t, as, fcu, fy, pu, side), k = 1;
  // (the axial limit above has its own factors and is not raised)
  for (let i = 0; i < 12 && m !== null && pu > 0; i++) {
    const next = eccentricFactor((m * 1000) / (pu * t));
    if (next <= k + 1e-6) break;
    k = next;
    m = (bent(b, t, as, fcu, fy, pu * k, side) ?? 0) / k;
  }
  return m;
}
