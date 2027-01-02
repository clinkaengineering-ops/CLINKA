// SBC 301 (Saudi loads code, 2018) — earthquake and wind by the equivalent
// lateral force procedure of ASCE 7-10, on which SBC 301 is built. Every value
// here is a DRAFT written from the published ASCE 7-10 tables, NOT yet checked
// against an official copy of SBC 301 (none is on hand). The engineer types the
// mapped spectral accelerations SS and S1 of the site from the SBC 301 maps:
// the platform never guesses them for a city.
import type { RuleInfo } from "./types";

type Row = [id: string, en: string, ar: string, equation: string];
const rule = (id: string, en: string, ar: string, equation: string): Row => [id, en, ar, equation];

const RULE_ROWS = {
  site: rule("seismic.site", "Site coefficients Fa, Fv", "معاملات الموقع Fa وFv", "SMS = Fa SS, SM1 = Fv S1, SDS = ⅔ SMS, SD1 = ⅔ SM1 (tables by site class A–E)"),
  sdc: rule("seismic.sdc", "Seismic design category", "فئة التصميم الزلزالي", "A: SDS < 0.167, SD1 < 0.067; B: < 0.33 / 0.133; C: < 0.50 / 0.20; D otherwise"),
  system: rule("seismic.system", "Lateral system: R, Cd by category", "النظام المقاوم: R وCd حسب الفئة", "RC moment frame ordinary (A/B) R 3 Cd 2.5, intermediate (C) R 5 Cd 4.5, special (D) R 8 Cd 5.5; building frame with RC walls ordinary R 5 Cd 4.5, special (D) R 6 Cd 5"),
  period: rule("seismic.period", "Approximate period", "الزمن الدوري التقريبي", "Ta = Ct hn^x: RC moment frame 0.0466 h^0.9, other 0.0488 h^0.75"),
  cs: rule("seismic.cs", "Seismic response coefficient and base shear", "معامل الاستجابة والقص القاعدي", "V = Cs W, Cs = SDS / (R/Ie) ≤ SD1 / (T R/Ie), ≥ 0.044 SDS Ie ≥ 0.01; S1 ≥ 0.6: ≥ 0.5 S1 / (R/Ie)"),
  distribution: rule("seismic.distribution", "Vertical distribution", "التوزيع الرأسي", "Fx = V wx hx^k / Σ wi hi^k, k = 1 (T ≤ 0.5 s) … 2 (T ≥ 2.5 s)"),
  drift: rule("seismic.drift", "Storey drift", "الإزاحة النسبية للدور", "δ = Cd δe / Ie ≤ 0.020 hsx (0.010 for essential facilities, SBC 301 Table 12-8)"),
  secondOrder: rule("seismic.secondOrder", "P-delta effects: stability coefficient (ASCE 7 12.8.7)", "تأثيرات P-Δ: معامل الاستقرار (ASCE 7 بند 12.8.7)", "θ = Px Δ Ie / (Vx hsx Cd) ; θ ≤ 0.10: not required ; θmax = 0.5 / (β Cd) ≤ 0.25 (β = 1)"),
  importance: rule("seismic.importance", "Importance factor", "معامل الأهمية", "Ie = 1.0 (residential, office, factory), 1.5 (hospital)"),
  wind: rule("wind.pressure", "Wind pressure (simplified directional procedure)", "ضغط الرياح (طريقة مبسطة)", "qz = 0.613 Kz Kzt Kd V² (Pa), Kd 0.85, exposure C, p = qz G (Cp,w + Cp,l) = qz × 0.85 × 1.3"),
  given: rule("seismic.given", "Design accelerations typed by the engineer", "عجلات التصميم مكتوبة من المهندس", "SDS, SD1 from the hazard tool / site study of the edition in force (they replace the site-coefficient tables)"),
} as const;

/** the same rules under SBC 301 (Saudi) and ASCE 7 (American) */
function rulesOf(code: "SBC 301" | "ASCE 7") {
  const prefix = code === "SBC 301" ? "SBC301" : "ASCE7";
  const edition = code === "SBC 301" ? "SBC 301-CR-18" : "ASCE/SEI 7-22 (SDS, SD1 from the USGS geodatabase)";
  const out = {} as Record<keyof typeof RULE_ROWS, RuleInfo>;
  for (const [k, [id, en, ar, equation]] of Object.entries(RULE_ROWS) as [keyof typeof RULE_ROWS, Row][])
    out[k] = { id: `${prefix}.${id}`, title: { en, ar }, equation, ref: { code, edition, clause: null }, status: "draft" };
  return out;
}
export const SBC301_RULES = rulesOf("SBC 301");
export const ASCE7_RULES = rulesOf("ASCE 7");

export type SiteClass = "A" | "B" | "C" | "D" | "E";

// ASCE 7-10 Table 11.4-1 (Fa) and 11.4-2 (Fv); columns SS = 0.25 … 1.25, S1 = 0.1 … 0.5
const FA: Record<SiteClass, number[]> = { A: [0.8, 0.8, 0.8, 0.8, 0.8], B: [1, 1, 1, 1, 1], C: [1.2, 1.2, 1.1, 1.0, 1.0], D: [1.6, 1.4, 1.2, 1.1, 1.0], E: [2.5, 1.7, 1.2, 0.9, 0.9] };
const FV: Record<SiteClass, number[]> = { A: [0.8, 0.8, 0.8, 0.8, 0.8], B: [1, 1, 1, 1, 1], C: [1.7, 1.6, 1.5, 1.4, 1.3], D: [2.4, 2.0, 1.8, 1.6, 1.5], E: [3.5, 3.2, 2.8, 2.4, 2.4] };
const interp = (xs: number[], ys: number[], x: number) => {
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  const i = xs.findIndex((v) => v >= x);
  return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
};

export function designAccelerations(ss: number, s1: number, site: SiteClass) {
  const fa = interp([0.25, 0.5, 0.75, 1.0, 1.25], FA[site], ss);
  const fv = interp([0.1, 0.2, 0.3, 0.4, 0.5], FV[site], s1);
  return { fa, fv, sds: (2 / 3) * fa * ss, sd1: (2 / 3) * fv * s1 };
}

export type Sdc = "A" | "B" | "C" | "D";
/**
 * Seismic design category, SBC 301-CR-18 Tables 11-3 and 11-4 (ASCE 7 Tables
 * 11.6-1, 11.6-2): risk category IV (hospitals) goes one step up — B → C, C → D.
 */
export function designCategory(sds: number, sd1: number, riskIV = false): Sdc {
  const rank = (v: number, lim: number[]) => (v < lim[0] ? 0 : v < lim[1] ? 1 : v < lim[2] ? 2 : 3);
  const r = Math.max(rank(sds, [0.167, 0.33, 0.5]), rank(sd1, [0.067, 0.133, 0.2]));
  return (["A", "B", "C", "D"] as const)[riskIV && r > 0 ? Math.min(3, r + 1) : r];
}

/**
 * The redundancy factor (SBC 301-CR-18 12.3.4): 1.0 in categories B and C; 1.3 in D, unless every storey is shown to keep
 * its strength with a part of it lost (Table 12-4) — that is not checked here, so 1.3. On strength alone: drift and P-delta are without it.
 */
export const redundancy = (sdc: Sdc) => (sdc === "D" ? 1.3 : 1);

/**
 * R and Cd of the lateral system the category calls for (frames, or a building
 * frame with RC walls). SBC 301-CR-18 Table 12-1 lowers ASCE 7's values:
 * special RC moment frame 6½ (ASCE 8), intermediate 4 (5), ordinary 2½ (3);
 * special RC walls 5 (6), ordinary RC walls 4 (5).
 */
export function systemFactors(sdc: Sdc, walls: boolean, saudi = false) {
  if (walls)
    return sdc === "D"
      ? { R: saudi ? 5 : 6, Cd: 5, name: "special RC shear walls" }
      : { R: saudi ? 4 : 5, Cd: 4.5, name: "ordinary RC shear walls" };
  if (sdc === "D") return { R: saudi ? 6.5 : 8, Cd: 5.5, name: "special RC moment frame" };
  if (sdc === "C") return { R: saudi ? 4 : 5, Cd: 4.5, name: "intermediate RC moment frame" };
  return { R: saudi ? 2.5 : 3, Cd: 2.5, name: "ordinary RC moment frame" };
}

/** Ie by risk category, SBC 301-CR-18 Table 1-3: II 1.00, III 1.25, IV (hospitals) 1.50. */
// Risk Category III (assembly of many people: mosques, halls) Ie = 1.25; IV (hospitals) 1.5
export const importanceOf = (type: string) => (type === "hospital" ? 1.5 : type === "assembly" ? 1.25 : 1.0);
export const periodOf = (H: number, walls: boolean) => (walls ? 0.0488 * Math.pow(H, 0.75) : 0.0466 * Math.pow(H, 0.9));

export function responseCoefficient(sds: number, sd1: number, s1: number, T: number, R: number, Ie: number) {
  let cs = Math.min(sds / (R / Ie), sd1 / (T * (R / Ie)));
  cs = Math.max(cs, 0.044 * sds * Ie, 0.01);
  if (s1 >= 0.6) cs = Math.max(cs, (0.5 * s1) / (R / Ie));
  return cs;
}

/** exponent of the vertical distribution */
export const distributionK = (T: number) => (T <= 0.5 ? 1 : T >= 2.5 ? 2 : 1 + (T - 0.5) / 2);
/** allowable storey drift / hsx, SBC 301-CR-18 Table 12-8 "all other structures": II 0.020, IV (hospitals) 0.010 */
export const driftLimit = (type: string) => (type === "hospital" ? 0.01 : type === "assembly" ? 0.015 : 0.02);

/** wind pressure on the walls, windward + leeward, kN/m², at height z (m), basic speed V (m/s, 3-s gust) */
export function windPressure(z: number, V: number) {
  const zz = Math.max(4.57, z);
  const kz = 2.01 * Math.pow(zz / 275, 2 / 9.5); // exposure C (SBC 301-CR-18 Table 26-2: α 9.5, zg 275 m)
  const q = 0.613 * kz * 1.0 * 0.85 * V * V; // Pa
  return (q * 0.85 * 1.3) / 1000;
}
