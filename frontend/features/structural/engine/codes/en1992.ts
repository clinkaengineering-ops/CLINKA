// EN 1992-1-1 (Eurocode 2) with the UK National Annex, and the EN 1990 load
// combinations — partial factors on the materials (γc = 1.5, γs = 1.15), not
// φ on the strength — written in the same shape as the ECP functions so the
// engine can take either. Every value here is a DRAFT: written from the
// published Eurocode equations and the UK NA values, NOT yet checked against
// an official copy of BS EN 1992-1-1 / its UK NA (none is on hand).
//
// How the shape maps: the engine designs with a "stress block intensity" k and
// a "design yield" fyd, taking a = As·fyd / (k·b) and M = As·fyd·(d − a/2).
// With k = η·fcd = αcc·fck/γc (η = 1, λ = 0.8 for fck ≤ 50) and fyd = fyk/γs
// that is exactly the EC2 rectangular stress block (3.1.7).
//
// Here `fcu` (the engine's name) carries the CYLINDER strength fck (MPa), and
// `fy` the characteristic yield fyk (B500: 500 MPa).
//
// Where the engine's shape is coarser than EC2 the choice is always the safe
// side, and said so in the rule text:
//  • shear without links: vRd,c taken as vmin (it ignores the tension steel ρl,
//    which can only raise it);
//  • shear with links: the variable strut with cot θ = 2.5 fixed, the links
//    carry all the shear (EC2 6.2.3: the concrete takes none), and the section
//    is deepened when vEd exceeds vRd,max at that angle;
//  • punching: vmin on the engine's perimeter at d/2, converted to the EC2
//    basic control perimeter u1 at 2d (rounded corners).
import type { RuleInfo } from "./types";

type Row = [id: string, en: string, ar: string, equation: string];
const row = (id: string, en: string, ar: string, equation: string): Row => [id, en, ar, equation];
const RULE_ROWS = {
  loads: row("loads.gravity", "Gravity load combination (EN 1990 eq. 6.10)", "تركيبة الأحمال الرأسية (EN 1990 معادلة 6.10)", "Ed = 1.35 Gk + 1.5 Qk (6.10, conservative against 6.10a/b of the UK NA)"),
  flexure: row("flexure.block", "Flexure: rectangular block η fcd over λ x, x/d ≤ 0.45", "الانحناء: مستطيل إجهادات η fcd على λ x، وx/d ≤ 0.45", "fcd = αcc fck / γc = 0.85 fck / 1.5, λ = 0.8, η = 1 (fck ≤ 50); fyd = fyk / 1.15; x/d ≤ 0.45 (no redistribution)"),
  shear: row("shear.vrd", "Shear: vRd,c (no links) as vmin; links by the variable strut, cot θ = 2.5", "القص: vRd,c (دون كانات) = vmin؛ والكانات بطريقة الدعامة المائلة cot θ = 2.5", "vmin = 0.035 k^1.5 √fck, k = 1 + √(200/d) ≤ 2; Asw/s = vEd bw / (0.9 fywd cot θ); vRd,max = 0.9 ν1 fcd / (cot θ + tan θ), ν1 = 0.6 (1 − fck/250), fcd = fck / 1.5"),
  torsion: row("torsion.beam", "Beam in torsion with shear (6.3.2), cot θ = 2.5", "كمرة عليها لَيّ مع القص (6.3.2)، cot θ = 2.5", "tef = A/u ; TEd/TRd,max + VEd/VRd,max ≤ 1 ; Asw/s = TEd / (2 Ak fywd cot θ) ; ΣAsl = TEd cot θ uk / (2 Ak fyd) ; s ≤ u/8"),
  joist: row("shear.rib", "Rib shear without links: vRd,c = vmin at the rib depth", "قص الأعصاب دون كانات: vRd,c = vmin عند عمق العصب", "vmin = 0.035 k^1.5 √fck, k = 1 + √(200/d) ≤ 2"),
  punching: row("punching.vrdc", "Punching: vRd,c on the basic control perimeter u1 at 2d", "القص الثاقب: vRd,c على المحيط u1 على بعد 2d", "β VEd / (u1 d) ≤ vRd,c = vmin; β = 1.15 / 1.4 / 1.5; at the column face β VEd / (u0 d) ≤ 0.5 ν fcd; footings: 2d/a enhancement taken at a = d"),
  column: row("columns.axial", "Column axial resistance (steel strain limited to 0.2 %)", "مقاومة العمود المحورية (انفعال التسليح 0.2%)", "NRd = fcd (Ac − As) + σs As, σs = min(fyd, 0.002 Es = 400); sizing × 0.9 for the minimum eccentricity e0 = max(h/30, 20 mm) (platform approximation, the P–M check follows)"),
  columnMin: row("columns.minSteel", "Column steel limits", "حدود حديد العمود", "As,min = max(0.10 NEd / fyd, 0.002 Ac), As,max = 0.04 Ac (UK NA)"),
  columnPM: row("columns.pm", "Column with moment: parabola-rectangle replaced by the rectangular block", "عمود عليه عزم: مستطيل الإجهادات", "0.85 fck / 1.5 over 0.8 x, fyd = fyk / 1.15"),
  beamMin: row("beams.minSteel", "Beam minimum steel (9.2.1.1)", "أقل تسليح للكمرات (9.2.1.1)", "As,min = max(0.26 fctm / fyk, 0.0013) bt d, fctm = 0.30 fck^(2/3)"),
  slabMin: row("slabs.minSteel", "Slab (and footing) minimum steel (9.3.1.1)", "أقل حديد للبلاطات والقواعد (9.3.1.1)", "As,min = max(0.26 fctm / fyk, 0.0013) b d, fctm of C40 (safe for fck ≤ 40)"),
  modulus: row("concrete.E", "Modulus of elasticity (Table 3.1)", "معاير المرونة (جدول 3.1)", "Ecm = 22 [(fck + 8) / 10]^0.3 GPa"),
  lap: row("bars.lap", "Anchorage and lap length (8.4, 8.7), good bond, 100 % lapped", "طول التماسك والوصلات (8.4، 8.7)", "lbd = (φ/4) fyd / fbd, fbd = 2.25 fctd, fctd = 0.7 fctm / 1.5; l0 = 1.5 lbd"),
  slender: row("columns.slender", "Short braced column (λlim approximation)", "العمود القصير المقيد (تقريب λlim)", "λlim = 20 A B C / √n with A 0.7, B 1.1, C 0.7, n ≈ 0.45 → lu / h ≤ 6; longer columns get the additional moment of the platform"),
} as const;

export const EN1992_RULES = (() => {
  const out = {} as Record<keyof typeof RULE_ROWS, RuleInfo>;
  for (const [k, [id, en, ar, equation]] of Object.entries(RULE_ROWS) as [keyof typeof RULE_ROWS, Row][])
    out[k] = { id: `EN1992.${id}`, title: { en, ar }, equation, ref: { code: "EN 1992-1-1", edition: "2004 + UK NA (unconfirmed)", clause: null }, status: "draft" };
  return out;
})();

export const GAMMA_C = 1.5;
export const GAMMA_S = 1.15;
/** UK NA: αcc = 0.85 for flexure and axial load, 1.0 for shear */
const ALPHA_CC = 0.85;
const ES = 200000;
export const CONCRETE_UNIT = 25; // kN/m³, reinforced concrete (EN 1991-1-1 Table A.1)
export const fcd = (fck: number) => (ALPHA_CC * fck) / GAMMA_C;
export const fctm = (fck: number) => 0.3 * Math.pow(fck, 2 / 3);
export const stressBlock = fcd; // η = 1
export const LAMBDA = 0.8;
export const cMaxRatio = () => 0.45;
export const fyd = (fy: number) => fy / GAMMA_S;
export const DEAD_FACTOR = 1.35;
export const LIVE_FACTOR = 1.5;
export const gravityUltimate = (dead: number, live: number) => DEAD_FACTOR * dead + LIVE_FACTOR * live;
/** wind as the leading variable action: 1.5 W (seismic actions are taken at 1.0 AEd) */
export const WIND_FACTOR = 1.5;
/** UK NA: the same γG = 1.35 on loaded and unloaded spans */
export const PATTERN_UNLOADED_DEAD = 1.0;

/** size factor of the shear resistance */
export const kShear = (d: number) => Math.min(2, 1 + Math.sqrt(200 / Math.max(1, d)));
/** vmin (6.3N): the shear resistance without links, ignoring the steel ratio (safe side) */
export const vmin = (fck: number, d: number) => 0.035 * Math.pow(kShear(d), 1.5) * Math.sqrt(fck);
/** the engine's members without a depth given are taken 1 m deep (the smallest k of a building) */
const D_UNKNOWN = 1000;
export const shearQcu = (fc: number, d: number = D_UNKNOWN) => vmin(fc, d);
/** with links the concrete takes nothing (6.2.3): the links carry the whole shear */
export const shearQcuCracked = () => 0;
export const ribShearQcu = (fc: number, d: number = D_UNKNOWN) => vmin(fc, d);
const COT = 2.5, TAN = 1 / COT;
const nu1 = (fck: number) => 0.6 * (1 - fck / 250);
/** vRd,max over bw·d at cot θ = 2.5 (z = 0.9 d, αcw = 1, fcd with αcc = 1 for shear) */
export const shearQmax = (fc: number) => (0.9 * nu1(fc) * (fc / GAMMA_C)) / (COT + TAN);
/** links: Asw/s = vEd bw / (0.9 fywd cot θ) → the engine's "design yield" of a link is 0.9 cot θ fywd */
export const stirrupFyd = (fyt: number) => 0.9 * COT * (fyt / GAMMA_S);

/** EC2 β (Fig. 6.21N) and the engine's own factor (already in VEd), by column position */
const BETA_EC = { 4: 1.15, 3: 1.4, 2: 1.5 } as Record<number, number>;
const BETA_ENGINE = { 4: 1.15, 3: 1.3, 2: 1.5 } as Record<number, number>;
/** rounded corners of the perimeter by position: interior 4, edge 2, corner 1 */
const CORNERS = { 4: 4, 3: 2, 2: 1 } as Record<number, number>;
/**
 * Allowable punching stress on the engine's perimeter b0 (at d/2, square corners), so that
 * β·VEd/(u1·d) ≤ vRd,c on the EC2 perimeter u1 (at 2d, rounded): u1 = b0 + n(π − 1)·d … and
 * at the column face u0 = b0 − n·d with vEd ≤ 0.5 ν fcd.
 */
export const punchingQcup = (fc: number, _a: number, _b: number, alpha: number, d: number, b0: number) => {
  const n = CORNERS[alpha] ?? 4;
  const u1 = b0 + n * (Math.PI - 1) * d; // a square corner at d/2 adds d, a rounded one at 2d adds πd
  const u0 = Math.max(1, b0 - n * d);
  const ratio = (BETA_ENGINE[alpha] ?? 1.15) / (BETA_EC[alpha] ?? 1.15);
  const atU1 = (vmin(fc, d) * u1) / b0;
  const atFace = (0.5 * nu1(fc) * (fc / GAMMA_C) * u0) / b0;
  return Math.min(atU1, atFace) * ratio;
};
/** footings (6.4.4(2)): vRd,c·2d/a with a = d, on the engine's perimeter at d/2 (smaller → safe) */
export const punchingQcupFooting = (fc: number, _a: number, _b: number, d: number = D_UNKNOWN) => 2 * vmin(fc, d);

/** steel stress at the concrete's squash strain 0.2 % */
const sigmaS = (fy: number) => Math.min(fyd(fy), 0.002 * ES);
export const columnAxial = (fc: number, fy: number, ac: number, as: number) => (fcd(fc) * (ac - as) + sigmaS(fy) * as) / 1000;
/** sizing for the minimum eccentricity e0 = max(h/30, 20 mm): 90 % of NRd (platform approximation) */
const SIZING = 0.9;
export const columnAxialSteel = (pu: number, fc: number, fy: number, ac: number) =>
  Math.max(((pu * 1000) / SIZING - fcd(fc) * ac) / (sigmaS(fy) - fcd(fc)), (0.1 * pu * 1000) / fyd(fy));
export const columnAreaFor = (pu: number, fc: number, fy: number) => (pu * 1000) / (SIZING * (fcd(fc) * 0.99 + sigmaS(fy) * 0.01));
export const COLUMN_MIN_STEEL = 0.002;
export const columnStressBlock = fcd;
export const columnFyd = fyd;
export const SHORT_COLUMN_LIMIT = 6;
export const concreteE = (fc: number) => 22000 * Math.pow((fc + 8) / 10, 0.3);
/** fctm / √fck of C30 (0.53): the engine takes fr = k √fc */
export const RUPTURE_FACTOR = 0.53;
const minRatio = (fck: number, fy: number) => Math.max((0.26 * fctm(fck)) / fy, 0.0013);
export const beamMinSteel = (fc: number, fy: number, b: number, d: number) => minRatio(fc, fy) * b * d;
/** per the given width b (mm); fctm of C40, safe for every fck up to 40 */
export const slabMinSteel = (fy: number, b: number, d: number) => minRatio(40, fy) * b * d;
export const lapDiameters = (fc: number, fy: number) => {
  const fbd = 2.25 * ((0.7 * fctm(fc)) / GAMMA_C);
  return Math.ceil((1.5 * (fyd(fy) / (4 * fbd))) / 5) * 5;
};
