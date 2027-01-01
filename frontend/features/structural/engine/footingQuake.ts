// Footings under the earthquake (or the wind): the moment at the column's foot, which its frame gives it, reaches
// the soil through its footing. The footings used to be sized for the vertical load alone.
//
// What is taken, all on the safe side and said on the foundation sheet:
//   · the moment is the frame's (lateral.ts: storey shear × half the storey, with the building's twist) plus the
//     column's shear × the footing's own depth; what the tie beams would take of it is left out;
//   · two load cases: the gravity load present with the earthquake, and the least one (0.9 D), each with the column's
//     axial force from the overturning added or taken off (3-D analysis);
//   · the whole moment one way with 30 % of the other way's;
//   · working level: the earthquake's forces ÷ 1.4, against the allowable pressure raised by a third for a load that
//     lasts seconds. Both are to be confirmed by the soil report;
//   · at least half the footing stays pressed on the soil;
//   · the concrete and the steel (not the soil) by ECP 201 take the earthquake at 60 % of the building's R: its forces ÷ 0.6.
import type { LateralResult } from "./lateral";
import type { DesignInputs, DesignResult } from "./types";
import { CONCRETE_UNIT, WIND_FACTOR, WORKING_DIVISOR, family, seismicAxial } from "./codes/active";
import { ECP201 } from "./codes/ecp201";
import { storeyHeights } from "./storeys";

/** the allowable soil pressure under a load that lasts seconds ÷ the one under permanent loads */
export const TEMPORARY_SOIL = 4 / 3;
/** the earthquake's ultimate forces to working level */
export const QUAKE_WORKING = 1.4;
const CROSS = 0.3;

/** What one column brings to its footing with the earthquake, ultimate: moments along the footing's L and B, kN·m */
export interface FootAction { mL: number; mB: number; n: number; storey: number; /** what the footing's own strength is designed for ÷ these (foundationShare); absent: 1 */ up?: number }

/** the earthquake a foundation's strength is designed for ÷ the one the building is (ECP 201: R × 0.6) */
export const foundationShare = () => (family === "ACI" ? 1 : 1 / ECP201.foundation);

/** the same on a building's own moments, which are the larger of the earthquake's and the wind's: the wind is not raised */
export function strengthShare(L: Partial<Pick<LateralResult, "baseShearSeismic" | "baseShearWind">>): number {
  const wind = WIND_FACTOR * Math.max(L.baseShearWind?.x ?? 0, L.baseShearWind?.y ?? 0), quake = L.baseShearSeismic ?? 0;
  return quake <= 0 ? 1 : quake >= wind ? foundationShare() : Math.max(1, (foundationShare() * quake) / wind);
}

/** an action as the footing's concrete and steel are designed for it */
export const forStrength = (a: FootAction): FootAction => ({ ...a, mL: a.mL * (a.up ?? 1), mB: a.mB * (a.up ?? 1), n: a.n * (a.up ?? 1), up: 1 });

/**
 * The soil fails ÷ what is allowed on it (the safety factor behind the raft's springs too: raftSprings.ts). The footing's
 * size is the soil check's; under the strength's larger moment it may rock on its edge, and no soil presses it harder.
 */
export const SOIL_FAILS = 3;

/** the largest pressure under a footing (mm) for its strength: the gravity load present with the earthquake, and its raised moments; kN/m² */
export function strengthPressure(f: { L: number; B: number }, pu: number, a: FootAction, allowable = Infinity): number {
  const s = forStrength(a), L = f.L / 1000, B = f.B / 1000, N = quakeAxial(pu, s);
  return Math.min(SOIL_FAILS * allowable, Math.max(pressure(N, s.mL, L, B).q + (6 * CROSS * s.mB) / (L * B * B), pressure(N, s.mB, B, L).q + (6 * CROSS * s.mL) / (B * L * L)));
}

/** the actions of every column; none without a lateral design, or over a basement (its walls take the shear) */
export function footActions(design: DesignResult, inputs: DesignInputs): Map<string, FootAction> {
  const out = new Map<string, FootAction>();
  const L = design.lateral;
  if (!L || inputs.basement) return out;
  const so = Math.max(1, L.secondOrder?.x ?? 1, L.secondOrder?.y ?? 1);
  const by = new Map(design.columns.map((c) => [c.id, c])), up = strengthShare(L);
  for (const m of L.columnMoments) {
    const c = by.get(m.id);
    if (!c || (m.strong <= 0 && m.weak <= 0)) continue;
    // the footing's L runs along the column's side t: the strong way, unless b is the longer
    const [mL, mB] = c.t >= c.b ? [m.strong, m.weak] : [m.weak, m.strong];
    out.set(m.id, { mL, mB, n: (c.quakeN ?? 0) * so, storey: storeyHeights(inputs)[0] / 1000, up });
  }
  return out;
}

/** Largest pressure (kN/m²) under a footing L × B (m) with N at an eccentricity along `L`, and the part of L that stays pressed. */
export function pressure(N: number, M: number, L: number, B: number): { q: number; contact: number } {
  if (N <= 0) return { q: Infinity, contact: 0 };
  const e = M / N;
  if (e <= L / 6) return { q: (N / (L * B)) * (1 + (6 * e) / L), contact: 1 };
  if (e >= L / 2) return { q: Infinity, contact: 0 };
  return { q: (2 * N) / (3 * B * (L / 2 - e)), contact: (3 * (L / 2 - e)) / L };
}

export interface FootingQuake {
  /** the largest pressure with the earthquake and what is allowed then, kN/m² */
  q: number;
  limit: number;
  /** the least part of the footing that stays pressed on the soil */
  contact: number;
  ok: boolean;
  /** the side to lengthen first when it is not enough */
  side: "L" | "B";
}

/** The soil under a footing (mm) with the earthquake. `pu`: the ultimate vertical load; `pWork`: the working one. */
export function soilWithQuake(f: { L: number; B: number; h: number }, pu: number, pWork: number, a: FootAction, allowable: number): FootingQuake {
  const L = f.L / 1000, B = f.B / 1000, h = f.h / 1000;
  // the column's shear (twice its moment over the storey) acts at the top of the footing
  const grow = 1 + (2 * h) / Math.max(1, a.storey);
  const mL = (a.mL * grow) / QUAKE_WORKING, mB = (a.mB * grow) / QUAKE_WORKING, n = a.n / QUAKE_WORKING;
  const most = 1.1 * pWork + n;
  const least = (seismicAxial().low * pu) / QUAKE_WORKING - n + 0.9 * CONCRETE_UNIT * L * B * h;
  const limit = TEMPORARY_SOIL * allowable;
  let worst: FootingQuake = { q: 0, limit, contact: 1, ok: true, side: "L" };
  for (const N of [most, least])
    for (const side of ["L", "B"] as const) {
      const [m, o, l, b] = side === "L" ? [mL, mB, L, B] : [mB, mL, B, L];
      const p = pressure(N, m, l, b);
      const q = p.q + (6 * CROSS * o) / (l * b * b);
      const need = Math.max(q / limit, p.contact < 0.5 ? 0.5 / Math.max(1e-6, p.contact) : 0);
      const before = Math.max(worst.q / limit, worst.contact < 0.5 ? 0.5 / Math.max(1e-6, worst.contact) : 0);
      worst = { q: Math.max(worst.q, q), limit, contact: Math.min(worst.contact, p.contact), ok: worst.ok && q <= limit * 1.001 && p.contact >= 0.499, side: need > before ? side : worst.side };
    }
  return worst;
}

/** Ultimate moment and shear per metre at the column's face, the soil pressing hardest at the edge (kN·m/m, kN/m). */
export function faceForces(N: number, M: number, L: number, B: number, reach: number, d: number, allowable = Infinity): { m: number; v: number } {
  const p = pressure(N, M, L, B), most = SOIL_FAILS * allowable;
  // rocking: the whole load on a strip at the edge, the soil under it at its strength
  if (N > 0 && p.q > most) {
    const strip = N / (B * most), a = Math.min(strip, reach);
    return { m: most * a * (reach - a / 2), v: most * Math.min(strip, Math.max(0, reach - d)) };
  }
  if (!Number.isFinite(p.q)) return { m: Infinity, v: Infinity };
  // the pressure falls from q at the edge: to its value at the far edge, or to nothing where the footing lifts
  const far = p.contact < 1 ? 0 : Math.max(0, (2 * N) / (L * B) - p.q);
  const g = (p.q - far) / (p.contact * L);
  const at = (r: number) => { const a = Math.min(r, p.contact * L); return { v: p.q * a - (g * a * a) / 2, first: (p.q * a * a) / 2 - (g * a * a * a) / 3 }; };
  const face = at(reach);
  return { m: face.v * reach - face.first, v: at(Math.max(0, reach - d)).v };
}

/** Punching stress (N/mm²) with part of the moment carried by the shear round the column: mm, kN, kN·m; `c1` the column's side along the moment. */
export function punchingWithMoment(V: number, M: number, c1: number, c2: number, d: number): number {
  const b1 = c1 + d, b2 = c2 + d;
  const share = 1 - 1 / (1 + (2 / 3) * Math.sqrt(b1 / b2));
  const J = (d * b1 ** 3) / 6 + (b1 * d ** 3) / 6 + (d * b2 * b1 * b1) / 2;
  return (V * 1000) / (2 * (b1 + b2) * d) + (share * M * 1e6 * (b1 / 2)) / J;
}

/** the gravity load present with the earthquake, ultimate */
export const quakeAxial = (pu: number, a: FootAction) => seismicAxial().high * pu + a.n;
/** service load of an ultimate one */
export const working = (pu: number) => pu / WORKING_DIVISOR;
