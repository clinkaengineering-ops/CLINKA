// EN 1998-1 (Eurocode 8) lateral force method and EN 1991-1-4 (Eurocode 1)
// wind, as used with the British profile. Every value here is a DRAFT written
// from the published Eurocode tables (recommended values), NOT yet checked
// against an official copy. The engineer types the reference ground
// acceleration agR of the site from the map of the authority in force (the UK
// itself, Qatar, the UAE, Oman …): the platform never guesses it for a city.
import type { RuleInfo } from "./types";

type Row = [id: string, en: string, ar: string, equation: string];
const rule = (id: string, en: string, ar: string, equation: string): Row => [id, en, ar, equation];

const RULE_ROWS = {
  ground: rule("seismic.ground", "Ground type and Type 1 spectrum parameters (Table 3.2)", "نوع التربة ومعاملات الطيف النوع 1 (جدول 3.2)", "A: S 1.0, TB 0.15, TC 0.4; B: 1.2, 0.15, 0.5; C: 1.15, 0.2, 0.6; D: 1.35, 0.2, 0.8; E: 1.4, 0.15, 0.5; TD = 2.0 s"),
  importance: rule("seismic.importance", "Importance factor (Table 4.3)", "معامل الأهمية (جدول 4.3)", "ag = γI agR, γI = 1.0 (class II: residential, office), 1.2 (class III: schools), 1.4 (class IV: hospitals)"),
  behaviour: rule("seismic.q", "Behaviour factor (5.2.2.2)", "معامل السلوك (5.2.2.2)", "ag S ≤ 0.10 g: DCL, q = 1.5; else DCM: frame q = 3.0 αu/α1 = 3.9, wall system q = 3.0"),
  period: rule("seismic.period", "Fundamental period (4.6)", "الزمن الدوري الأساسي (4.6)", "T1 = Ct H^¾, Ct = 0.075 (RC frames), 0.050 (other)"),
  spectrum: rule("seismic.spectrum", "Design spectrum (3.13 – 3.16)", "طيف التصميم (3.13 – 3.16)", "Sd = ag S 2.5/q (TB ≤ T ≤ TC), × TC/T (TC ≤ T ≤ TD), × TC TD/T² (T > TD), ≥ 0.2 ag"),
  baseShear: rule("seismic.baseShear", "Base shear, lateral force method (4.5)", "القص القاعدي بطريقة القوى الجانبية (4.5)", "Fb = Sd(T1) m λ, λ = 0.85 when T1 ≤ 2 TC and more than two storeys; Fi = Fb zi mi / Σ zj mj; method valid for T1 ≤ min(4 TC, 2 s)"),
  veryLow: rule("seismic.veryLow", "Very low seismicity (3.2.1(5))", "زلزالية ضعيفة جداً (3.2.1(5))", "ag S ≤ 0.05 g: the provisions of EN 1998 need not be observed (wind governs)"),
  mass: rule("seismic.mass", "Seismic mass (3.2.4)", "الكتلة الزلزالية (3.2.4)", "G + ψE Q, ψE = φ ψ2 = 1.0 × 0.3 (residential / office, safe side)"),
  secondOrder: rule("seismic.secondOrder", "Second-order (P-Δ) effects (4.4.2.2 (2)–(4))", "تأثيرات الدرجة الثانية P-Δ (4.4.2.2 (2)–(4))", "θ = Ptot dr / (Vtot h), dr = q de ; θ ≤ 0.10: neglected ; 0.10 < θ ≤ 0.20: × 1/(1 − θ) ; θ shall not exceed 0.30"),
  drift: rule("seismic.drift", "Damage limitation (4.4.3.2)", "حد الضرر (4.4.3.2)", "dr = q de, dr ν ≤ 0.005 h (brittle infill), ν = 0.5 (classes I–II), 0.4 (III–IV)"),
  wind: rule("wind.pressure", "Wind: peak velocity pressure, terrain category II (EN 1991-1-4)", "الرياح: ضغط السرعة الأقصى، تضاريس فئة II (EN 1991-1-4)", "qb = ½ 1.25 vb², vb = vb,0; qp(z) = [1 + 7 Iv] ½ ρ vm², vm = kr ln(z/z0) vb, kr 0.19, z0 0.05 m; ze by Fig. 7.4; p = qp (0.8 + 0.5) × lack of correlation 0.85 … 1.0 (h/d 1 … 5)"),
} as const;

export const EN1998_RULES = (() => {
  const out = {} as Record<keyof typeof RULE_ROWS, RuleInfo>;
  for (const [k, [id, en, ar, equation]] of Object.entries(RULE_ROWS) as [keyof typeof RULE_ROWS, Row][]) {
    const code = id.startsWith("wind") ? "EN 1991" : "EN 1998-1";
    const prefix = id.startsWith("wind") ? "EN1991" : "EN1998";
    out[k] = { id: `${prefix}.${id}`, title: { en, ar }, equation, ref: { code, edition: "2004 / 2005, recommended values (unconfirmed)", clause: null }, status: "draft" };
  }
  return out;
})();

export type GroundType = "A" | "B" | "C" | "D" | "E";
/** S, TB, TC, TD — Type 1 spectrum (surface-wave magnitude above 5.5) */
export const SPECTRUM: Record<GroundType, [number, number, number, number]> = {
  A: [1.0, 0.15, 0.4, 2.0],
  B: [1.2, 0.15, 0.5, 2.0],
  C: [1.15, 0.2, 0.6, 2.0],
  D: [1.35, 0.2, 0.8, 2.0],
  E: [1.4, 0.15, 0.5, 2.0],
};
const BETA = 0.2;

// importance class III (schools, assembly halls, mosques): γI = 1.2, ν = 0.4
export const importanceOf = (type: string) => (type === "hospital" ? 1.4 : type === "school" || type === "assembly" ? 1.2 : 1.0);
export const periodOf = (H: number, walls: boolean) => (walls ? 0.05 : 0.075) * Math.pow(H, 0.75);

/** ductility class and behaviour factor */
export function behaviour(agS: number, walls: boolean) {
  if (agS <= 0.1) return { q: 1.5, ductility: "DCL" as const };
  return { q: walls ? 3.0 : 3.9, ductility: "DCM" as const };
}

/** design spectrum Sd(T) in g, horizontal (3.13 – 3.16) */
export function designSpectrum(T: number, ag: number, ground: GroundType, q: number) {
  const [S, TB, TC, TD] = SPECTRUM[ground];
  if (T <= TB) return ag * S * (2 / 3 + (T / TB) * (2.5 / q - 2 / 3));
  if (T <= TC) return (ag * S * 2.5) / q;
  if (T <= TD) return Math.max((ag * S * 2.5 * TC) / (q * T), BETA * ag);
  return Math.max((ag * S * 2.5 * TC * TD) / (q * T * T), BETA * ag);
}

export const LIVE_MASS = 0.3;
export const driftNu = (type: string) => (type === "hospital" || type === "school" || type === "assembly" ? 0.4 : 0.5);
export const DRIFT_LIMIT = 0.005;

/** peak velocity pressure qp(z), kN/m², terrain category II, basic wind speed vb (m/s, 10-min mean at 10 m) */
export function peakPressure(z: number, vb: number) {
  const z0 = 0.05, kr = 0.19, zmin = 2;
  const zz = Math.max(zmin, z);
  const ln = Math.log(zz / z0);
  const vm = kr * ln * vb;
  const iv = 1 / ln;
  return ((1 + 7 * iv) * 0.5 * 1.25 * vm * vm) / 1000;
}

/** reference height ze of a storey at z on a wall of width b, building height H (Fig. 7.4) */
export function referenceHeight(z: number, H: number, b: number) {
  if (H <= b) return H;
  if (z <= b) return b;
  if (z >= H - b) return H;
  return z;
}

/** net wind pressure on the building (windward + leeward), kN/m² */
export function windPressure(z: number, H: number, b: number, depth: number, vb: number) {
  const hd = H / Math.max(1e-9, depth);
  const correlation = 0.85 + 0.15 * Math.min(1, Math.max(0, (hd - 1) / 4));
  return peakPressure(referenceHeight(z, H, b), vb) * (0.8 + 0.5) * correlation;
}
