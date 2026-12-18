// ECP 201 — Egyptian Code for Calculating Loads and Forces in Structural Work
// and Masonry (seismic and wind parts used by the engine).
//
// STATUS: every value below is "draft": written from knowledge of the code,
// NOT yet checked against an official printed copy (none available to the
// platform yet). Known from published papers: the Type 2 spectrum is used
// only within 40 km of the Mediterranean coast; Type 1 everywhere else.
// Until the tables are checked, the engine takes the larger of the two
// spectra (conservative).
import type { DesignInputs } from "../types";
import type { CodeRef, RuleInfo } from "./types";

export type SeismicZone = 1 | 2 | 3 | 4 | "5A" | "5B";
export type SoilClass = "A" | "B" | "C" | "D";

const REF: CodeRef = { code: "ECP 201", edition: "2012 (unconfirmed)", clause: null };
const rule = (id: string, en: string, ar: string, equation: string, note?: RuleInfo["note"]): RuleInfo => ({
  id: `ECP201.${id}`,
  ref: REF,
  title: { en, ar },
  equation,
  status: "draft",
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
      ar: "النوع 2 للساحل الشمالي (40 كم من البحر المتوسط) والنوع 1 لباقي مصر؛ لحد مراجعة الجداول بناخد الأكبر بين النوعين.",
    },
  ),
  importance: rule("seismic.importance", "Importance factor", "معامل الأهمية", "γI = 1.4 (hospitals) … 1.0 (ordinary buildings)"),
  R: rule(
    "seismic.R",
    "Response modification factor",
    "معامل تعديل الاستجابة",
    "R = 5 (RC wall / dual system, limited ductility)",
    { en: "Single conservative value for every system until the R table is checked.", ar: "قيمة واحدة محافظة لكل الأنظمة لحد مراجعة جدول R." },
  ),
  period: rule("seismic.period", "Fundamental period", "الزمن الدوري الأساسي", "T1 = Ct H^(3/4), Ct = 0.075 (RC frames), 0.05 (other)"),
  lambda: rule("seismic.lambda", "Correction factor λ", "معامل التصحيح λ", "λ = 0.85 if T1 ≤ 2 TC and more than 2 storeys, else 1.0"),
  baseShear: rule("seismic.baseShear", "Base shear (equivalent static method)", "قص القاعدة (القوى الاستاتيكية المكافئة)", "Fb = Sd(T1) · W · λ"),
  distribution: rule("seismic.distribution", "Vertical distribution of the base shear", "توزيع قص القاعدة على الأدوار", "Fi = Fb · zi Wi / Σ zj Wj"),
  staticLimits: rule("seismic.staticLimits", "Limits of the equivalent static method", "حدود طريقة القوى الاستاتيكية المكافئة", "T1 ≤ min(4 TC, 2 s), regular building"),
  seismicMass: rule("seismic.mass", "Seismic weight", "الوزن الزلزالي", "W = D + 0.25 L (0.5 L for storage/industrial)"),
  drift: rule("seismic.drift", "Storey drift limit", "حد الإزاحة النسبية للدور", "dr · ν ≤ 0.005 h (brittle partitions), ν = 0.5"),
  windPressure: rule("wind.pressure", "Wind pressure", "ضغط الرياح", "q = 0.5 ρ V² Ct Cs, ρ = 1.25 kg/m³ ; p = Ce k(z) q, Ce = 0.8 + 0.5"),
  windExposure: rule(
    "wind.exposure",
    "Exposure factor with height",
    "معامل التعرض مع الارتفاع",
    "k(z) = 1.0 up to 10 m, then (z/10)^0.28",
    { en: "Power-law approximation pending the code table.", ar: "تقريب بقانون أُسّي لحد مراجعة جدول الكود." },
  ),
} as const;

/** ECP 201 values (the only place they are written). */
export const ECP201 = {
  ag: { 1: 0.1, 2: 0.125, 3: 0.15, 4: 0.2, "5A": 0.25, "5B": 0.3 } as Record<string, number>,
  /** S, TB, TC, TD per soil class for the two spectrum types (to verify) */
  spectrum: {
    1: { A: [1.0, 0.1, 0.2, 2.0], B: [1.35, 0.1, 0.25, 2.0], C: [1.5, 0.1, 0.25, 2.0], D: [1.8, 0.1, 0.3, 2.0] },
    2: { A: [1.0, 0.15, 0.4, 2.0], B: [1.2, 0.15, 0.5, 2.0], C: [1.15, 0.2, 0.6, 2.0], D: [1.35, 0.2, 0.8, 2.0] },
  } as Record<1 | 2, Record<SoilClass, [number, number, number, number]>>,
  importance: { hospital: 1.4, office: 1.0, residential: 1.0, villa: 1.0, factory: 1.0 } as Record<DesignInputs["buildingType"], number>,
  R: 5,
  Ct: { frame: 0.075, walls: 0.05 },
  sdMinFactor: 0.2,
  liveMass: { residential: 0.25, villa: 0.25, office: 0.25, hospital: 0.25, factory: 0.5 } as Record<DesignInputs["buildingType"], number>,
  drift: { limit: 0.005, nu: 0.5 },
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

/** Wind exposure factor k(z). */
export const windExposure = (z: number) => (z <= 10 ? 1.0 : Math.pow(z / 10, 0.28));
