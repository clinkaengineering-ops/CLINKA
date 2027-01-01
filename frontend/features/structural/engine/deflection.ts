// Deflection of reinforced concrete beams under service loads (serviceability
// limit state). Strength alone does not stop a shallow beam sagging enough to
// crack the tiles and the walls under it — the hidden beams of hourdi floors
// above all.
//
//   cracking moment       Mcr = fctr · Ig / yt, fctr = 0.6 √fcu
//   cracked section       Icr from the transformed section (n = Es / Ec)
//   effective inertia     Ie = Icr + (Ig − Icr)(Mcr / Ma)³ ≤ Ig (Branson)
//   immediate deflection  δ = 5 w L⁴ / (384 Ec Ie) − (M1 + M2) L² / (16 Ec Ie)
//   long term             sustained part (D + 0.25 L) × 2 more for creep and shrinkage
//   limit                 total ≤ L / 250
//
// Those are the Egyptian code's. A Saudi or American project is held to ACI 318 Table 24.2.2 instead (codes/aci318.ts):
// what comes after the partitions are built ≤ L / 480 under walls and L / 240 elsewhere, the live load alone ≤ L / 360.
import { DEFLECTION, RUPTURE_FACTOR, concreteE, cantileverLimits, deflectionLimits, effectiveInertia, family } from "./codes/active";

export { DEFLECTION };

/**
 * Span over the deflection allowed after brittle partitions are built:
 * ACI 318 Table 24.2.2 L/480; EN 1992-1-1 7.4.1(5) L/500; for ECP 203 the
 * same L/480 is used until checked on the printed code (DRAFT).
 */
export function afterWallsLimit(): number {
  return family === "EC" ? 500 : 480;
}
const ES = 200_000;

export interface DeflectionInput {
  b: number; // mm
  h: number; // mm
  d: number; // mm, depth to the bottom steel
  as: number; // mm², bottom steel
  L: number; // mm, span
  /** service loads, kN/m: dead and live */
  wd: number;
  wl: number;
  /** service hogging moments at the two ends under the full service load, kN·m (≥ 0) */
  m1: number;
  m2: number;
  fcu: number;
  /** a T-section (a hourdi rib with its topping): flange width and thickness, mm */
  flange?: { bf: number; hf: number };
  /** walls or partitions that crack stand on it */
  brittle?: boolean;
}

export interface DeflectionResult {
  /** the deflection held to the limit, mm: the whole long-term one (ECP), or what comes after the partitions (ACI 318, SBC 304) */
  total: number;
  /** allowed, mm */
  allowed: number;
  /** immediate deflection from the live load, mm, and its limit L/360 */
  live: number;
  liveAllowed: number;
  ok: boolean;
  /** effective / gross inertia at mid-span (how cracked the beam is) */
  ieRatio: number;
  /** what happens after the walls are built (creep of the sustained part + live), mm — ACI 318 Table 24.2.2: ≤ L/480 under brittle partitions */
  afterWalls: number;
}

/** Cracked transformed inertia of a rectangle with tension steel only, mm⁴. */
export function crackedInertia(b: number, d: number, as: number, n: number): number {
  // neutral axis: b x² / 2 = n As (d − x)
  const A = b / 2, B = n * as, C = -n * as * d;
  const x = (-B + Math.sqrt(B * B - 4 * A * C)) / (2 * A);
  return (b * x ** 3) / 3 + n * as * (d - x) ** 2;
}

/**
 * The tip of a cantilever strip: w L⁴/8EI + P L³/3EI, as cracked as its root (Branson), the long-term part as for beams.
 * `w` dead and live kN/m, `p` dead load at the tip, kN. What its support turns is not in it.
 */
export function cantileverDeflection(c: { b: number; h: number; d: number; as: number; L: number; wd: number; wl: number; p: number; fcu: number; brittle: boolean }): { total: number; allowed: number; ok: boolean } {
  const Ec = concreteE(c.fcu), Ig = (c.b * c.h ** 3) / 12, Icr = Math.min(Ig, crackedInertia(c.b, c.d, Math.max(c.as, 1), ES / Ec)), Mcr = (RUPTURE_FACTOR * Math.sqrt(c.fcu) * Ig) / (c.h / 2) / 1e6, L = c.L / 1000;
  const tip = (w: number) => {
    const EI = (Ec * effectiveInertia(Ig, Icr, Mcr, Math.max(1e-6, (w * L * L) / 2 + c.p * L))) / 1e9;
    return ((w * L ** 4) / (8 * EI) + (c.p * L ** 3) / (3 * EI)) * 1000;
  };
  const all = tip(c.wd + c.wl), sustained = tip(c.wd + DEFLECTION.sustainedLive * c.wl), live = Math.max(0, all - tip(c.wd)), limits = cantileverLimits(c.brittle);
  const total = (limits.after ? live : all) + DEFLECTION.creep * sustained, allowed = c.L / limits.total;
  return { total, allowed, ok: total <= allowed + 1e-9 && live <= c.L / limits.live + 1e-9 };
}

export function beamDeflection(p: DeflectionInput): DeflectionResult {
  const Ec = concreteE(p.fcu); // N/mm²
  const n = ES / Ec;
  // gross section: a rectangle, or a T (web b, flange bf × hf) about its centroid
  const fl = p.flange && p.flange.bf > p.b ? p.flange : null;
  let Ig = (p.b * p.h ** 3) / 12, yt = p.h / 2;
  if (fl) {
    const Af = (fl.bf - p.b) * fl.hf, Aw = p.b * p.h;
    const yTop = (Af * fl.hf / 2 + Aw * p.h / 2) / (Af + Aw); // centroid from the top
    Ig = ((fl.bf - p.b) * fl.hf ** 3) / 12 + Af * (yTop - fl.hf / 2) ** 2 + (p.b * p.h ** 3) / 12 + Aw * (p.h / 2 - yTop) ** 2;
    yt = p.h - yTop;
  }
  // cracked: the compression zone of a rib under sagging stays in its flange
  const Icr = Math.min(Ig, crackedInertia(fl ? fl.bf : p.b, p.d, Math.max(p.as, 1), n));
  const fctr = RUPTURE_FACTOR * Math.sqrt(p.fcu);
  const Mcr = (fctr * Ig) / yt / 1e6; // kN·m
  const L = p.L / 1000; // m
  const deflect = (w: number, m1: number, m2: number) => {
    // mid-span service moment decides how cracked the beam is
    const ma = Math.max(1e-6, (w * L * L) / 8 - (m1 + m2) / 2);
    const Ie = effectiveInertia(Ig, Icr, Mcr, ma);
    const EI = (Ec * Ie) / 1e9; // kN·m²
    const delta = (5 * w * L ** 4) / (384 * EI) - ((m1 + m2) * L * L) / (16 * EI); // m
    return { delta: Math.max(0, delta) * 1000, ie: Ie / Ig };
  };
  const wAll = p.wd + p.wl;
  const all = deflect(wAll, p.m1, p.m2);
  const ws = p.wd + DEFLECTION.sustainedLive * p.wl;
  const k = wAll > 0 ? ws / wAll : 0;
  const sustained = deflect(ws, p.m1 * k, p.m2 * k);
  const limits = deflectionLimits(!!p.brittle);
  // immediate deflection from the live load alone (walls and partitions): ≤ L/360
  const kd = wAll > 0 ? p.wd / wAll : 0;
  const live = Math.max(0, all.delta - deflect(p.wd, p.m1 * kd, p.m2 * kd).delta);
  const liveAllowed = p.L / limits.live;
  const afterWalls = DEFLECTION.creep * sustained.delta + live;
  const total = limits.after ? afterWalls : all.delta + DEFLECTION.creep * sustained.delta;
  const allowed = p.L / limits.total;
  const ok = total <= allowed + 1e-9 && live <= liveAllowed + 1e-9;
  return { total, allowed, live, liveAllowed, ok, ieRatio: all.ie, afterWalls };
}
