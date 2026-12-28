// Equilibrium and second-order stability of the 3-D model's results.
//
// The 3-D check compared total gravity reactions with total gravity loads —
// one number for the whole building. An analysis can balance in total and
// still be wrong inside (a storey whose columns do not hold what stands on
// them, a lateral pattern that leaks), and a frame can balance perfectly and
// be too soft to stand: the weight above a storey, moved sideways by the
// storey's drift, overturns it (the P-Δ effect).
//
// From the results of the analysis, by statics only:
//
//   1. every load pattern on its own: what was applied against what the
//      supports give back — vertical for the gravity patterns, along X or Y
//      for the earthquake and wind patterns;
//   2. every storey: the axial force in its columns against everything applied
//      at and above its slab (a free-body cut through the building there);
//   3. every storey and direction: the stability coefficient
//             θ = P · Δ / (V · h)
//      P the gravity load at and above the storey, Δ its drift, V its shear,
//      h its height — as each code writes it:
//        EN 1998-1 4.4.2.2 (2)–(4): Δ is the design drift q·dₑ. θ ≤ 0.10: no
//          second-order effects; 0.10 < θ ≤ 0.20: the seismic effects are
//          multiplied by 1/(1 − θ); θ shall not exceed 0.30 (between 0.20 and
//          0.30 a second-order analysis is needed).
//        ASCE 7-16 12.8.7 / SBC 301: θ = Pₓ Δ Iₑ / (Vₓ hₛₓ C_d), which is the
//          elastic drift's; θ ≤ 0.10: not required; θ_max = 0.5 / (β C_d) ≤ 0.25
//          (β taken 1): above it the structure is potentially unstable and is
//          redesigned.
//        ECP 201: taken in the EN 1998 form with the design drift 0.7 R·dₑ —
//          a DRAFT rule here, to be checked on the printed code as the other
//          draft rules of the library are.
//      P is the dead and superimposed load with the share of the live load the
//      code itself puts in the seismic situation (the same share the lateral
//      loads' seismic weight uses; all of it for ASCE 7, whose Pₓ is the total
//      vertical design load).
//
// The factor 1/(1 − θ) is applied by the design (design.ts): the lateral design
// is made again with each direction's factor on the seismic shears and moments
// of the columns and the walls. What this does not do: it does not rerun the
// analysis with the geometric stiffness (a true P-Δ analysis), which the code
// asks for when θ is past the range of the factor — that is said, not done.
import { ECP201 } from "./codes/ecp201";
import type { BuildingModel, ModelResults, Pattern } from "./buildingModel";
import type { LateralResult } from "./lateral";

export interface PatternBalance { pattern: Pattern; direction: "X" | "Y" | "Z"; applied: number; reacted: number; ratio: number }
export interface StoreyStability {
  name: string;
  height: number; // m
  /** gravity load at and above the storey's slab, kN, and the axial force in the storey's columns ÷ it */
  P: number;
  /** the part of it the code puts in θ (dead + the seismic share of the live load), kN */
  Ptheta: number;
  axialBalance: number;
  /** storey shear (kN) and elastic drift (mm) under the earthquake pattern, and θ, each direction */
  Vx: number; Vy: number;
  dx: number; dy: number;
  thetaX: number; thetaY: number;
}
export type StabilityVerdict = "none" | "amplify" | "second-order" | "unstable";

export interface StabilityReport {
  patterns: PatternBalance[];
  storeys: StoreyStability[];
  /** the largest θ, where, and the rule it was judged by */
  theta: number;
  at: string;
  rule: "EN 1998-1 4.4.2.2" | "ASCE 7 12.8.7" | "ECP 201 (draft: EN 1998 form, 0.7 R)";
  /** the factor on the elastic drift in θ (q, 0.7 R, or 1) */
  driftFactor: number;
  limits: { ignore: number; amplify: number; max: number };
  verdict: StabilityVerdict;
  /** 1/(1 − θ) the seismic effects are to be multiplied by (1 when θ ≤ the ignore limit) */
  amplification: number;
  /** the worst departure from 1 of the pattern balances and of the storeys' axial balance */
  worstPattern: number;
  worstStorey: number;
}

const GRAVITY: Pattern[] = ["DEAD", "SDL", "LIVE"];
const r3 = (v: number) => Math.round(v * 1000) / 1000;

function applied(model: BuildingModel, p: Pattern, dir: 0 | 1 | 2, fromStorey = -1): number {
  let tot = 0;
  if (dir === 2) model.loads[p].strips.forEach((ss, m) => { if (model.members[m].storey >= fromStorey) for (const q of ss) tot += ((q.wa + q.wb) / 2) * (q.b - q.a); });
  model.loads[p].nodal.forEach((v, n) => { if ((model.nodes[n].storey ?? -1) >= fromStorey) tot += dir === 2 ? -v[2] : v[dir]; });
  return tot;
}

export function checkStability(res: ModelResults, lateral: Pick<LateralResult, "R" | "sbc" | "ec8"> | undefined, family: "ECP" | "ACI" | "EC", liveShare = 1): StabilityReport {
  const { model } = res;
  // ---- 1. every pattern on its own
  const patterns: PatternBalance[] = [];
  for (const p of Object.keys(res.byPattern) as Pattern[]) {
    const dir: 0 | 1 | 2 = GRAVITY.includes(p) ? 2 : p.endsWith("X") ? 0 : 1;
    const a = applied(model, p, dir);
    if (Math.abs(a) < 1e-6) continue; // nothing applied in this pattern
    const sum = res.byPattern[p].reactions.reduce((s, v) => s + v[dir], 0);
    const reacted = dir === 2 ? sum : -sum; // supports push up against gravity, and back against a lateral load
    patterns.push({ pattern: p, direction: (["X", "Y", "Z"] as const)[dir], applied: Math.round(a), reacted: Math.round(reacted), ratio: Math.round((reacted / a) * 10000) / 10000 });
  }
  // ---- 2 and 3. storey by storey
  const ec = family === "EC", aci = family === "ACI";
  const driftFactor = ec ? lateral?.ec8?.q ?? 1 : aci ? 1 : ECP201.drift.displacement * (lateral?.R ?? 1);
  const limits = aci ? { ignore: 0.1, amplify: Math.min(0.25, 0.5 / Math.max(1, lateral?.sbc?.Cd ?? 2)), max: Math.min(0.25, 0.5 / Math.max(1, lateral?.sbc?.Cd ?? 2)) } : { ignore: 0.1, amplify: 0.2, max: 0.3 };
  const storeys: StoreyStability[] = model.storeys.map((st, si) => {
    const P = GRAVITY.reduce((s, p) => s + applied(model, p, 2, si), 0); // everything, for the free-body check
    const Pseismic = P - (1 - liveShare) * applied(model, "LIVE", 2, si); // what the code puts above the storey in θ
    let axial = 0;
    model.members.forEach((m, k) => { if ((m.kind === "column" || m.kind === "wall") && m.storey === si) for (const p of GRAVITY) axial += res.byPattern[p].ends[k].i[0]; });
    const one = (p: Pattern, d: 0 | 1) => {
      const V = Math.abs(applied(model, p, d, si));
      const master = model.diaphragms[si]?.master, below = si > 0 ? model.diaphragms[si - 1]?.master : undefined;
      const disp = res.byPattern[p].disp;
      const drift = master === undefined ? 0 : Math.abs(disp[master][d] - (below === undefined ? 0 : disp[below][d]));
      return { V, drift, theta: V > 1e-6 && st.height > 0 ? (Pseismic * drift * driftFactor) / (V * st.height) : 0 };
    };
    const x = one("EQX", 0), y = one("EQY", 1);
    return { name: st.name, height: st.height, P: Math.round(P), Ptheta: Math.round(Pseismic), axialBalance: P > 1e-6 ? Math.round((axial / P) * 10000) / 10000 : 1, Vx: Math.round(x.V), Vy: Math.round(y.V), dx: Math.round(x.drift * 1e5) / 100, dy: Math.round(y.drift * 1e5) / 100, thetaX: r3(x.theta), thetaY: r3(y.theta) };
  });
  let theta = 0, at = "-";
  for (const s of storeys) for (const [v, d] of [[s.thetaX, "X"], [s.thetaY, "Y"]] as const) if (v > theta) { theta = v; at = `${s.name} ${d}`; }
  const verdict: StabilityVerdict = theta <= limits.ignore ? "none" : theta <= limits.amplify ? "amplify" : theta <= limits.max ? "second-order" : "unstable";
  return {
    patterns, storeys, theta, at,
    rule: ec ? "EN 1998-1 4.4.2.2" : aci ? "ASCE 7 12.8.7" : "ECP 201 (draft: EN 1998 form, 0.7 R)",
    driftFactor: Math.round(driftFactor * 100) / 100, limits: { ignore: limits.ignore, amplify: r3(limits.amplify), max: r3(limits.max) }, verdict,
    amplification: theta > limits.ignore && theta < 1 ? Math.round((1 / (1 - theta)) * 100) / 100 : 1,
    worstPattern: Math.max(0, ...patterns.map((p) => Math.abs(p.ratio - 1))),
    worstStorey: Math.max(0, ...storeys.map((s) => Math.abs(s.axialBalance - 1))),
  };
}
