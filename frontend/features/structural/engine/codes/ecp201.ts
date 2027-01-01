// ECP 201 — Egyptian Code for Calculating Loads and Forces in Structural Work
// and Masonry (seismic and wind parts used by the engine).
//
// STATUS: the response modification factor R was read on the code's own page on 2026-12-29 (Annex 8-A, Table 8-A,
// p. 155 of a scanned copy). Every other value below is still "draft": written from knowledge of the code,
// NOT yet checked against the printed text. Known from published papers: the Type 2 spectrum is used
// only within 40 km of the Mediterranean coast; Type 1 everywhere else.
// Until the tables are checked, the engine takes the larger of the two
// spectra (conservative).
import type { DesignInputs } from "../types";
import type { CodeRef, RuleInfo } from "./types";

export type SeismicZone = 1 | 2 | 3 | 4 | "5A" | "5B";
export type SoilClass = "A" | "B" | "C" | "D";

const REF: CodeRef = { code: "ECP 201", edition: "2012", clause: null };
/** `clause`: where the rule was read on the code's own pages — it is then "verified-text" (the R table, read on 2026-12-29) */
const rule = (id: string, en: string, ar: string, equation: string, note?: RuleInfo["note"], clause?: string): RuleInfo => ({
  id: `ECP201.${id}`,
  ref: clause ? { ...REF, clause } : REF,
  title: { en, ar },
  equation,
  status: clause ? "verified-text" : "draft",
  note,
});

export const ECP201_RULES = {
  ag: rule("seismic.ag", "Design ground acceleration per seismic zone", "عجلة التصميم الأرضية لكل منطقة", "ag = 0.10, 0.125, 0.15, 0.20, 0.25, 0.30 g (zones 1…5B)"),
  spectrum: rule(
    "seismic.spectrum",
    "Design response spectrum",
    "طيف الاستجابة التصميمي",
    "Sd(T) = ag γI S [2/3 + T/TB (2.5/R − 2/3)] … ag γI S 2.5/R … ×TC/T … ×TC·TD/T² ; Sd ≥ 0.2 ag γI",
    {
      en: "Type 2 applies within 40 km of the Mediterranean coast, Type 1 elsewhere; until the S, TB, TC, TD tables are checked the larger of the two is used.",
      ar: "النوع 2 للساحل الشمالي (40 كم من البحر المتوسط) والنوع 1 لباقي مصر؛ وإلى أن تُراجَع الجداول يؤخذ الأكبر من النوعين.",
    },
  ),
  importance: rule("seismic.importance", "Importance factor", "معامل الأهمية", "γI = 1.4 (hospitals) … 1.0 (ordinary buildings)"),
  R: rule(
    "seismic.R",
    "Response modification factor",
    "معامل تعديل الاستجابة",
    "R = 5: moment frames of limited ductility (5.0), frames with reinforced-concrete shear walls taking the lateral load (5.0), frames and walls together with limited ductility (5.0) ; × 0.85 = 4.25 without the details of ECP 203-2025 6-8-2-2",
    {
      en: "Table 8-A: bearing walls 4.5 (RC shear walls), 3.5 (reinforced masonry), 2.0 (plain masonry); building frames 5.0 (RC walls), 4.5 (reinforced masonry, braced frames); moment frames 7.0 (adequate ductility), 5.0 (limited); dual systems 6.0 / 5.0; lattice towers 3.0; minarets, chimneys and silos 3.5. The platform designs columns and beams, with or without concrete walls round the lifts and stairs, and draws no ductile detailing: each of its systems is a 5.0 of the table, taken at 85 % (4.25) as ECP 203-2025 6-8-2-1 (p. 6-81) asks where the details of limited ductility are not applied. A building whose walls carry most of its weight (4.5) is not one of them, and a minaret takes the coefficient the engineer gives.",
      ar: "جدول 8-أ: الحوائط الحاملة 4.5 (حوائط قص خرسانية) و3.5 (مبانٍ مسلحة) و2.0 (مبانٍ غير مسلحة)؛ الإطارات البسيطة 5.0 (حوائط قص خرسانية) و4.5 (مبانٍ مسلحة أو شكالات)؛ الإطارات المقاومة للعزوم 7.0 (ممطولية كافية) و5.0 (محدودة)؛ النظام المركب 6.0 / 5.0؛ الأبراج الشبكية 3.0؛ المآذن والمداخن والصوامع 3.5. والمنصة تصمم أعمدة وكمرات، مع حوائط خرسانية حول المصاعد والسلالم أو بدونها، ولا ترسم تفاصيل الممطولية: فكل نظام لها قيمته 5.0 في الجدول، ويؤخذ منها 85% (4.25) كما يطلب الكود 203-2025 في البند 6-8-2-1 (ص 6-81) عند عدم تطبيق تفاصيل الممطولية المحدودة. والمبنى الذي تحمل حوائطه معظم وزنه (4.5) ليس منها، والمئذنة تأخذ المعامل الذي يدخله المهندس.",
    },
    "Annex 8-A, Table 8-A (p. 155)",
  ),
  period: rule("seismic.period", "Fundamental period", "الزمن الدوري الأساسي", "T1 = Ct H^(3/4), Ct = 0.075 (RC frames), 0.05 (other)"),
  lambda: rule("seismic.lambda", "Correction factor λ", "معامل التصحيح λ", "λ = 0.85 if T1 ≤ 2 TC and more than 2 storeys, else 1.0"),
  baseShear: rule("seismic.baseShear", "Base shear (equivalent static method)", "قص القاعدة (القوى الاستاتيكية المكافئة)", "Fb = Sd(T1) · W · λ"),
  distribution: rule("seismic.distribution", "Vertical distribution of the base shear", "توزيع قص القاعدة على الأدوار", "Fi = Fb · zi Wi / Σ zj Wj"),
  staticLimits: rule("seismic.staticLimits", "Limits of the equivalent static method", "حدود طريقة القوى الاستاتيكية المكافئة", "T1 ≤ min(4 TC, 2 s), regular building"),
  seismicMass: rule("seismic.mass", "Seismic weight", "الوزن الزلزالي", "W = D + 0.25 L (0.5 L for storage/industrial)"),
  drift: rule("seismic.drift", "Storey drift limit", "حد الإزاحة النسبية للدور", "dr · ν ≤ 0.005 h (brittle partitions), ν = 0.5, dr = 0.7 R de"),
  secondOrder: rule("seismic.secondOrder", "Second-order (P-Δ) effects: stability coefficient", "تأثيرات الدرجة الثانية (P-Δ): معامل الاستقرار", "θ = Ptot dr / (Vtot h), dr = 0.7 R de ; θ ≤ 0.10: neglected ; ≤ 0.20: × 1/(1 − θ) ; never above 0.30 — DRAFT, taken in the EN 1998-1 4.4.2.2 form; to be checked on the printed ECP 201"),
  windPressure: rule("wind.pressure", "Wind pressure", "ضغط الرياح", "q = 0.5 ρ V² Ct Cs, ρ = 1.25 kg/m³ ; p = Ce k(z) q, Ce = 0.8 + 0.5"),
  windExposure: rule(
    "wind.exposure",
    "Exposure factor with height",
    "معامل التعرض مع الارتفاع",
    "k(z) from Table 7-3 by exposure zone A (open) / B (suburbs) / C (city centres): 1.0 to 10 m, …, A 1.4 / B 1.0 / C 1.0 at 20–30 m",
  ),
} as const;

/** ECP 201 values (the only place they are written). */
export const ECP201 = {
  ag: { 1: 0.1, 2: 0.125, 3: 0.15, 4: 0.2, "5A": 0.25, "5B": 0.3 } as Record<string, number>,
  /** S, TB, TC, TD per soil class for the two spectrum types (ECP 201-2012 Table 8-3; class E: 1.6/0.05/0.25/1.2 and 1.4/0.15/0.5/2.0) */
  spectrum: {
    // ECP 201-2012 Table 8-3 (a): type 1, all of Egypt
    1: { A: [1.0, 0.05, 0.25, 1.2], B: [1.35, 0.05, 0.25, 1.2], C: [1.5, 0.1, 0.25, 1.2], D: [1.8, 0.1, 0.3, 1.2] },
    // Table 8-3 (b): type 2, the Mediterranean coast
    2: { A: [1.0, 0.15, 0.4, 2.0], B: [1.2, 0.15, 0.5, 2.0], C: [1.15, 0.2, 0.6, 2.0], D: [1.35, 0.2, 0.8, 2.0] },
  } as Record<1 | 2, Record<SoilClass, [number, number, number, number]>>,
  // assembly (mosques, halls, schools): 1.2 — DRAFT, to check on the printed ECP 201 table
  importance: { hospital: 1.4, office: 1.0, residential: 1.0, villa: 1.0, factory: 1.0, assembly: 1.2 } as Record<DesignInputs["buildingType"], number>,
  R: 5,
  /** share of R for frames without the details of limited ductility (ECP 203-2025, 6-8-2-1, p. 6-81): the platform draws none of them */
  undetailed: 0.85,
  /** R of a shallow foundation's structural design ÷ the R of the building on it (ECP 201-2011, 8-8-2-6 item 2, p. 152); isolated footings no beams tie, and piles, take R = 1 */
  foundation: 0.6,
  Ct: { frame: 0.075, walls: 0.05 },
  sdMinFactor: 0.2,
  /** share of the live load in the seismic weight, ECP 201-2012 Table 8-7: 0.25 housing, 0.5 public buildings (hospitals, offices, shops), 1.0 storage */
  liveMass: { residential: 0.25, villa: 0.25, office: 0.5, hospital: 0.5, factory: 0.5, assembly: 0.5 } as Record<DesignInputs["buildingType"], number>,
  // the design displacement is ds = 0.7 R de; the same one is used for the P-Δ coefficient (stability.ts)
  drift: { limit: 0.005, nu: 0.5, displacement: 0.7 },
  wind: { rho: 1.25, Ce: 1.3 },
} as const;

/** Design spectrum ordinate Sd(T)/g. */
export function designSpectrum(T: number, ag: number, gI: number, R: number, p: [number, number, number, number]): number {
  const [S, TB, TC, TD] = p;
  const a = ag * gI * S;
  let sd: number;
  if (T <= TB) sd = a * (2 / 3 + (T / TB) * (2.5 / R - 2 / 3));
  else if (T <= TC) sd = (a * 2.5) / R;
  else if (T <= TD) sd = ((a * 2.5) / R) * (TC / T);
  else sd = ((a * 2.5) / R) * ((TC * TD) / (T * T));
  return T > TB ? Math.max(sd, ECP201.sdMinFactor * ag * gI) : sd;
}

/** Exposure zones of ECP 201-2012 §7-5-2: A open country, B suburbs / villages / small towns, C centres of large cities. */
export type WindTerrain = "A" | "B" | "C";
/** ECP 201-2012 Table 7-3: k per height band (top of band, m) for zones A, B, C. */
const EXPOSURE: [number, number, number, number][] = [
  [10, 1.0, 1.0, 1.0],
  [20, 1.15, 1.0, 1.0],
  [30, 1.4, 1.0, 1.0],
  [50, 1.6, 1.05, 1.0],
  [80, 1.85, 1.3, 1.0],
  [120, 2.1, 1.5, 1.15],
  [160, 2.3, 1.7, 1.35],
  [240, 2.5, 1.85, 1.55],
];
/** Wind exposure factor k at height z (m), ECP 201-2012 Table 7-3 (the band z falls in; above 240 m the last row). */
export const windExposure = (z: number, terrain: WindTerrain = "B") => {
  const row = EXPOSURE.find((r) => z <= r[0]) ?? EXPOSURE[EXPOSURE.length - 1];
  return row[terrain === "A" ? 1 : terrain === "B" ? 2 : 3];
};
