// ACI 318 (metric, 318M) — and SBC 304, the Saudi concrete code built on it —
// strength design with strength-reduction factors φ, written in the same
// shape as the ECP functions so the engine can take either. Every value here
// is a DRAFT: written from the published ACI 318 equations and NOT yet checked
// against an official copy of SBC 304 (2018) or ACI 318-19 (none is on hand).
//
// How the shape maps: the engine designs with a "stress block intensity" k and
// a "design yield" fyd, taking a = As·fyd / (k·b) and M = As·fyd·(d − a/2).
// With k = φ·0.85 fc' and fyd = φ·fy (φ = 0.9 in flexure) that is exactly
// φMn = φ·As·fy·(d − a/2) with a = As·fy / (0.85 fc' b).
//
// Here `fcu` (the engine's name) carries the CYLINDER strength fc' (MPa).
import type { RuleInfo } from "./types";

type Row = [id: string, en: string, ar: string, equation: string];
const row = (id: string, en: string, ar: string, equation: string): Row => [id, en, ar, equation];
const RULE_ROWS = {
  loads: row("loads.gravity", "Gravity load combinations", "تركيبات الأحمال الرأسية", "U = max(1.4 D, 1.2 D + 1.6 L)"),
  flexure: row("flexure.phi", "Flexure: φ = 0.9, stress block 0.85 fc' over β1·c, tension-controlled c/d ≤ 0.375", "الانحناء: φ = 0.9، مستطيل إجهادات 0.85 fc' على β1·c، والقطاع مشدود c/d ≤ 0.375", "φMn = 0.9 As fy (d − a/2), a = As fy / (0.85 fc' b), β1 = 0.85 − 0.05 (fc' − 28)/7 ∈ [0.65, 0.85]"),
  shear: row("shear.vc", "One-way shear: φ = 0.75, Vc = 0.17 λ √fc' bw d, Vs ≤ 0.66 √fc' bw d", "القص: φ = 0.75، Vc = 0.17 λ √fc' bw d، وVs ≤ 0.66 √fc' bw d", "φVc / (bw d) = 0.75 × 0.17 √fc' ; max = 0.75 (0.17 + 0.66) √fc'"),
  joist: row("shear.joist", "Joist (rib) shear: 1.1 Vc", "قص الأعصاب: 1.1 Vc", "φVc,rib = 1.1 × 0.75 × 0.17 √fc'"),
  punching: row("punching.vc", "Two-way (punching) shear: φ = 0.75, least of three", "القص الثاقب: φ = 0.75، أقل الثلاثة", "vc = min(0.33, 0.17 (1 + 2/β), 0.083 (αs d / b0 + 2)) √fc', αs = 40 / 30 / 20"),
  column: row("columns.axial", "Tied column, maximum axial strength", "أقصى حمل محوري للعمود بالكانات", "φPn,max = 0.65 × 0.80 [0.85 fc' (Ag − Ast) + fy Ast]"),
  columnMin: row("columns.minSteel", "Column steel 1 % – 8 %", "حديد العمود 1% – 8%", "0.01 Ag ≤ Ast ≤ 0.08 Ag"),
  columnPM: row("columns.pm", "Column with moment: φ = 0.65 (compression-controlled, conservative)", "عمود عليه عزم: φ = 0.65 (محكوم بالضغط، متحفظ)", "φ = 0.65 over the whole interaction diagram"),
  beamMin: row("beams.minSteel", "Beam minimum steel", "أقل تسليح للكمرات", "As,min = max(0.25 √fc' / fy, 1.4 / fy) bw d"),
  slabMin: row("slabs.minSteel", "Slab (and footing) minimum steel", "أقل حديد للبلاطات والقواعد", "As,min = 0.0018 Ag (fy = 420), 0.0020 Ag (fy < 420)"),
  modulus: row("concrete.E", "Modulus of elasticity", "معاير المرونة", "Ec = 4700 √fc'"),
  lap: row("bars.lap", "Development and lap length (simplified, Class B lap)", "طول التماسك والوصلات (مبسط، وصلة B)", "ld = fy ψt ψe / (1.7 λ √fc') db, lap = 1.3 ld"),
  slender: row("columns.slender", "Short braced column (approximation)", "العمود القصير المقيد (تقريب)", "k lu / r ≤ 34 → lu / h ≤ ~10 (r = 0.3 h); longer columns get the additional moment of the platform"),
} as const;

/** the same rules under each code that carries them: SBC 304 (Saudi) and ACI 318 (American) */
function rulesOf(code: "SBC 304" | "ACI 318") {
  const prefix = code === "SBC 304" ? "SBC304" : "ACI318";
  const edition = code === "SBC 304" ? "2018 (unconfirmed)" : "318-19 (unconfirmed)";
  const out = {} as Record<keyof typeof RULE_ROWS, RuleInfo>;
  for (const [k, [id, en, ar, equation]] of Object.entries(RULE_ROWS) as [keyof typeof RULE_ROWS, Row][])
    out[k] = { id: `${prefix}.${id}`, title: { en, ar }, equation, ref: { code, edition, clause: null }, status: "draft" };
  return out;
}
export const SBC304_RULES = rulesOf("SBC 304");
export const ACI318_RULES = rulesOf("ACI 318");

const PHI_FLEX = 0.9, PHI_SHEAR = 0.75, PHI_COL = 0.65;

export const GAMMA_C = 1; // no partial material factors: φ is on the strength
export const GAMMA_S = 1;
export const CONCRETE_UNIT = 24; // kN/m³, normal-weight reinforced concrete (ASCE 7 / SBC 301 tables)
/** β1: depth of the stress block over the neutral axis depth. */
export const beta1 = (fc: number) => Math.min(0.85, Math.max(0.65, 0.85 - (0.05 * (fc - 28)) / 7));
export const stressBlock = (fc: number) => PHI_FLEX * 0.85 * fc;
/** tension-controlled sections: εt ≥ 0.005 → c/d ≤ 0.003 / 0.008 */
export const cMaxRatio = () => 0.375;
export const fyd = (fy: number) => PHI_FLEX * fy;
export const DEAD_FACTOR = 1.2;
export const LIVE_FACTOR = 1.6;
/** U = 1.4 D, the dead load alone */
export const DEAD_ALONE_FACTOR = 1.4;
export const gravityUltimate = (dead: number, live: number) => Math.max(DEAD_ALONE_FACTOR * dead, DEAD_FACTOR * dead + LIVE_FACTOR * live);
/** 1.2 D + 1.0 W + L: strength-level wind (ASCE 7 / SBC 301) */
export const WIND_FACTOR = 1.0;
export const shearQcu = (fc: number) => PHI_SHEAR * 0.17 * Math.sqrt(fc);
export const shearQcuCracked = shearQcu;
export const ribShearQcu = (fc: number) => 1.1 * shearQcu(fc);
export const shearQmax = (fc: number) => PHI_SHEAR * (0.17 + 0.66) * Math.sqrt(fc);
/** stirrups: φ = 0.75 on Av fyt d / s */
export const stirrupFyd = (fyt: number) => PHI_SHEAR * fyt;
export const punchingQcup = (fc: number, a: number, b: number, alpha: number, d: number, b0: number) => {
  const beta = Math.max(a, b) / Math.max(1, Math.min(a, b));
  const as = 10 * alpha; // ECP α 4 / 3 / 2 → ACI αs 40 / 30 / 20
  return PHI_SHEAR * Math.min(0.33, 0.17 * (1 + 2 / beta), 0.083 * ((as * d) / b0 + 2)) * Math.sqrt(fc);
};
export const punchingQcupFooting = (fc: number, a: number, b: number) => {
  const beta = Math.max(a, b) / Math.max(1, Math.min(a, b));
  return PHI_SHEAR * Math.min(0.33, 0.17 * (1 + 2 / beta)) * Math.sqrt(fc);
};
// ---- ACI 318-19 (the American profile): the size effect on members without
// shear reinforcement. SBC 304-2018 refers to the ACI 318-14 sections above
// (0.17 √fc'), so the Saudi profile keeps them.
/** ACI 318-19 Eq. 22.5.5.1.3: λs = √(2 / (1 + 0.004 d)) ≤ 1 (d in mm). */
export const sizeFactor = (d?: number) => (d && d > 0 ? Math.min(1, Math.sqrt(2 / (1 + 0.004 * d))) : 1);
/**
 * One-way shear without stirrups (slabs, footings, ribs), ACI 318-19 Table
 * 22.5.5.1 (c): φ 0.66 λs ρw^⅓ √fc' ≤ φ 0.42 √fc' (22.5.5.1.1). Without the
 * steel ratio the least slab steel (0.18 %) is taken: on the safe side.
 */
export const shearQcu19 = (fc: number, d?: number, rho = 0.0018) =>
  PHI_SHEAR * Math.min(0.66 * sizeFactor(d) * Math.cbrt(Math.max(rho, 1e-4)), 0.42) * Math.sqrt(fc);
export const ribShearQcu19 = (fc: number, d?: number, rho?: number) => 1.1 * shearQcu19(fc, d, rho);
/** Two-way (punching) shear, ACI 318-19 Table 22.6.5.2: every term times λs. */
export const punchingQcup19 = (fc: number, a: number, b: number, alpha: number, d: number, b0: number) => sizeFactor(d) * punchingQcup(fc, a, b, alpha, d, b0);
export const punchingQcupFooting19 = (fc: number, a: number, b: number, d?: number) => sizeFactor(d) * punchingQcupFooting(fc, a, b);

const AXIAL = PHI_COL * 0.8;
export const columnAxial = (fc: number, fy: number, ac: number, as: number) => (AXIAL * (0.85 * fc * (ac - as) + fy * as)) / 1000;
export const columnAxialSteel = (pu: number, fc: number, fy: number, ac: number) => ((pu * 1000) / AXIAL - 0.85 * fc * ac) / (fy - 0.85 * fc);
export const columnAreaFor = (pu: number, fc: number, fy: number) => (pu * 1000) / (AXIAL * (0.85 * fc * 0.99 + fy * 0.01));
export const COLUMN_MIN_STEEL = 0.01;
/** P–M diagram of a column: φ = 0.65 everywhere (compression-controlled; conservative near pure bending) */
export const columnStressBlock = (fc: number) => PHI_COL * 0.85 * fc;
export const columnFyd = (fy: number) => PHI_COL * fy;
export const SHORT_COLUMN_LIMIT = 10;
export const concreteE = (fc: number) => 4700 * Math.sqrt(fc);
/** modulus of rupture 0.62 λ √fc' */
export const RUPTURE_FACTOR = 0.62;
export const beamMinSteel = (fc: number, fy: number, b: number, d: number) => Math.max((0.25 * Math.sqrt(fc)) / fy, 1.4 / fy) * b * d;
/** per the given width b (mm); h ≈ d + 30 when only d is known */
export const slabMinSteel = (fy: number, b: number, d: number, h = d + 30) => (fy >= 420 ? 0.0018 : 0.002) * b * h;
export const lapDiameters = (fc: number, fy: number) => Math.ceil(((1.3 * fy) / (1.7 * Math.sqrt(fc))) / 5) * 5;
