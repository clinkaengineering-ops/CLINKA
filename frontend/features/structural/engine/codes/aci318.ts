// ACI 318 (metric, 318M) — and SBC 304, the Saudi concrete code built on it —
// strength design with strength-reduction factors φ, written in the same
// shape as the ECP functions so the engine can take either. Every value here
// is a DRAFT: written from the ACI 318 equations. ACI 318-19 is on hand; of SBC 304
// (2018) only the Arabic copy, which sends to the sections' numbers without their
// figures: the figures are to be compared with SBC 304-CR.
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
  torsion: row("torsion.beam", "Beam in torsion with shear (22.7): φ = 0.75", "كمرة عليها لَيّ مع القص (22.7): φ = 0.75", "Tn = 2 Ao At fyt / s, Ao = 0.85 Aoh, θ = 45° ; left out under φ 0.083 √fc' Acp²/pcp ; √((V/bd)² + (T ph / 1.7 Aoh²)²) ≤ φ (0.17 + 0.66) √fc' ; s ≤ min(ph/8, 300 mm)"),
  joist: row("shear.joist", "Joist (rib) shear: 1.1 Vc", "قص الأعصاب: 1.1 Vc", "φVc,rib = 1.1 × 0.75 × 0.17 √fc'"),
  punching: row("punching.vc", "Two-way (punching) shear: φ = 0.75, least of three", "القص الثاقب: φ = 0.75، أقل الثلاثة", "vc = min(0.33, 0.17 (1 + 2/β), 0.083 (αs d / b0 + 2)) √fc', αs = 40 / 30 / 20"),
  column: row("columns.axial", "Tied column, maximum axial strength", "أقصى حمل محوري للعمود بالكانات", "φPn,max = 0.65 × 0.80 [0.85 fc' (Ag − Ast) + fy Ast]"),
  columnMin: row("columns.minSteel", "Column steel 1 % – 8 %", "حديد العمود 1% – 8%", "0.01 Ag ≤ Ast ≤ 0.08 Ag"),
  columnPM: row("columns.pm", "Column with moment: φ = 0.65 (compression-controlled, conservative)", "عمود عليه عزم: φ = 0.65 (محكوم بالضغط، متحفظ)", "φ = 0.65 over the whole interaction diagram"),
  beamMin: row("beams.minSteel", "Beam minimum steel", "أقل تسليح للكمرات", "As,min = max(0.25 √fc' / fy, 1.4 / fy) bw d"),
  slabMin: row("slabs.minSteel", "Slab (and footing) minimum steel", "أقل حديد للبلاطات والقواعد", "As,min = 0.0018 Ag (fy = 420), 0.0020 Ag (fy < 420)"),
  modulus: row("concrete.E", "Modulus of elasticity", "معاير المرونة", "Ec = 4700 √fc'"),
  lap: row("bars.lap", "Development and lap length (simplified, Class B lap)", "طول التماسك والوصلات (مبسط، وصلة B)", "ld = fy ψt ψe / (1.7 λ √fc') db, lap = 1.3 ld"),
  slender: row("columns.slender", "Short braced column (approximation)", "العمود القصير المقيد (تقريب)", "k lu / r ≤ 34 → lu / h ≤ 10.2 (r = 0.3 h, k = 1) ; longer: Mc = δ M2, δ = Cm / (1 − Pu / 0.75 Pc) ≥ 1"),
} as const;

/** the same rules under each code that carries them: SBC 304 (Saudi) and ACI 318 (American) */
function rulesOf(code: "SBC 304" | "ACI 318") {
  const prefix = code === "SBC 304" ? "SBC304" : "ACI318";
  const edition = code === "SBC 304" ? "2018 (unconfirmed)" : "318-19 (unconfirmed)";
  const out = {} as Record<keyof typeof RULE_ROWS, RuleInfo>;
  for (const [k, [id, en, ar, eq]] of Object.entries(RULE_ROWS) as [keyof typeof RULE_ROWS, Row][]) {
    const equation = k === "loads" && code === "SBC 304" ? "U = 1.4 D + 1.7 L (SBC 301 Eq. 2-1, combination 2; 1.2 D + 1.6 L needs special inspection)" : eq;
    out[k] = { id: `${prefix}.${id}`, title: { en, ar }, equation, ref: { code, edition, clause: null }, status: "draft" };
  }
  return out;
}

/** the calculations that had only the Egyptian method: [side, id, title, title, equation, clause] */
const OWN_ROWS = {
  columnGravityMoment: ["concrete", "columns.momentMagnification", "Columns with gravity moments: slenderness by moment magnification, frames held against sway", "أعمدة عليها عزوم رأسية: النحافة بتكبير العزم، لإطارات مقيدة جانبياً", "k lu / r ≤ 34: as it is ; else Mc = δ M2, δ = Cm / (1 − Pu / 0.75 Pc) ≥ 1, Pc = π² 0.4 Ec Ig / (1.6 lu²), M2 ≥ Pu (15 + 0.03 h), δ ≤ 1.4 ; Mx/Mux + My/Muy ≤ 1", "6.2.5, 6.6.4.5"],
  deflection: ["concrete", "serviceability.deflection", "Deflection of beams and slabs", "ترخيم الكمرات والبلاطات", "after the partitions: 2·δ(D+0.25L) + δ(L) ≤ L/480 under walls, L/240 elsewhere ; live δ ≤ L/360", "24.2"],
  stair: ["concrete", "stairs.waist", "Stair waist slab", "بلاطة السلم المائلة", "t ≥ span / 20 × (0.4 + fy/700) ≥ 140 mm ; own weight on the slope + steps + finishes ; stair live load of the loads code ; M = wL²/8", "7.3.1.1"],
  cantilever: ["concrete", "slabs.cantilever", "Balcony (cantilever slab)", "بلكونة (بلاطة كابولية)", "t ≥ L / 10 × (0.4 + fy/700) ≥ max(120 mm, floor slab) ; live 1.5 × the area served ≤ 5 kN/m² ; parapet 0.12 m × 1.0 m brick at the tip ; M = wL²/2 + P·L", "7.3.1.1"],
  retainingWall: ["loads", "soil.basementWall", "Basement wall held by the floors", "حائط بدروم مسنود بالأدوار", "p = 1.6 [9.5 z (16 z in clay) + surcharge], under water: buoyant soil + 10 z ; fixed–pinned: M_base = pH²/15 + qH²/8 ; t ≥ 250 mm", "3.2.1"],
  uplift: ["loads", "soil.uplift", "Water uplift under the basement", "ضغط المياه تحت البدروم", "0.6 W ≥ γw (H + t) A ; floor: w = 1.6 γw (H + t) − 0.9 × own weight, M = w L² / 10 each way", "2.4.1, 3.2.2"],
} as const;
export type OwnKey = keyof typeof OWN_ROWS;
function ownRules(profile: "SA" | "US") {
  const out = {} as Record<OwnKey, RuleInfo>;
  for (const [k, [side, id, en, ar, equation, clause]] of Object.entries(OWN_ROWS) as [OwnKey, readonly string[]][]) {
    const [prefix, code, edition] =
      side === "loads"
        ? profile === "SA" ? ["SBC301", "SBC 301", "SBC 301-CR-18"] : ["ASCE7", "ASCE 7", "ASCE/SEI 7-22"]
        : profile === "SA" ? ["SBC304", "SBC 304", "2018 (figures of ACI 318-19 under the same section numbers, unconfirmed)"] : ["ACI318", "ACI 318", "318-19"];
    out[k] = { id: `${prefix}.${id}`, title: { en, ar }, equation, ref: { code: code as RuleInfo["ref"]["code"], edition, clause: profile === "US" && k === "retainingWall" ? "3.2.1" : clause }, status: "draft" };
  }
  return out;
}
export const SBC_OWN_RULES = ownRules("SA");
export const ACI_OWN_RULES = ownRules("US");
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
/** k lu / r ≤ 34 with r = 0.30 h (6.2.5.1 b with M1 = 0, 6.2.5.2 b): lu / h */
export const SHORT_COLUMN_LIMIT = 34 * 0.3;

// ---- what used to be calculated by the Egyptian code's method in Saudi and American projects. The clause numbers are
// those SBC 304-AR-18 sends to ("Section 6.6.4" …); that copy gives no figure, so the figures are ACI 318-19's under
// the same numbers, to be compared with SBC 304-CR. The load side is read from SBC 301-CR-18 itself.

/** SBC 301-CR-18 Eq. 2-1, combination 2: 1.4 D + 1.7 L. (1.2 D + 1.6 L only with special inspection approved by the Building Official: exception 1.) */
export const DEAD_FACTOR_SBC = 1.4;
export const LIVE_FACTOR_SBC = 1.7;
export const gravityUltimateSbc = (dead: number, live: number) => DEAD_FACTOR_SBC * dead + LIVE_FACTOR_SBC * live;

/** share of the factored axial load that is sustained: R6.6.4.4.4 allows 0.6 */
const BETA_DNS = 0.6;
/** Euler load of a column bending its side `side`, kN: Pc = π² (EI)eff / (k lu)², (EI)eff = 0.4 Ec Ig / (1 + βdns), k = 1 (6.6.4.4.2 – 6.6.4.4.4 a). mm, N/mm². */
export const eulerLoad = (fc: number, width: number, side: number, lu: number) =>
  (Math.PI ** 2 * ((0.4 * concreteE(fc) * width * side ** 3) / 12 / (1 + BETA_DNS))) / lu ** 2 / 1000;
/** least first-order moment of a slender column: Pu (15 + 0.03 h), 6.6.4.5.4, kN·m */
export const leastMoment = (pu: number, side: number) => (pu * (15 + 0.03 * side)) / 1000;
/** Cm with no moment at the far end (6.6.4.5.3 a with M1 = 0): between single and double curvature, on the safe side of the frames' double curvature */
const CM_FAR_ZERO = 0.6;
/** second-order moments may not pass 1.4 × the first-order ones (6.2.5.3): past it the column is to be made stiffer */
export const SECOND_ORDER_MAX = 1.4;
/**
 * The design moment (kN·m) of a column of a frame held against sway, bending its side `side`, from its first-order
 * moment: Mc = δ M2, δ = Cm / (1 − Pu / 0.75 Pc) ≥ 1, M2 ≥ M2,min (6.6.4.5). A short one keeps its moment (6.2.5.1).
 * Infinity: the section is too slender for its load.
 */
export function magnifiedMoment(pu: number, lu: number, side: number, width: number, m: number, fc: number): number {
  if (lu / side <= SHORT_COLUMN_LIMIT || pu <= 0) return m;
  const left = 1 - pu / (0.75 * eulerLoad(fc, width, side, lu));
  if (left <= 0) return Infinity;
  const least = leastMoment(pu, side);
  const delta = (cm: number) => Math.max(1, cm / left);
  // where the least moment governs Cm is 1 (6.6.4.5.4)
  const [d, m2] = delta(CM_FAR_ZERO) * m >= delta(1) * least ? [delta(CM_FAR_ZERO), m] : [delta(1), least];
  return d > SECOND_ORDER_MAX ? Infinity : d * m2;
}

/** largest spacing of a column's ties, mm: 16 bars, 48 ties, the least side (25.7.2.1) */
export const tieSpacing = (bar: number, tie: number, side: number) => Math.min(16 * bar, 48 * tie, side);
/** a bar with no tie corner may not stand farther than this, clear, from one that has it, mm (25.7.2.3 b) */
export const UNHELD_CLEAR = 150;

/**
 * The axial load that comes with the earthquake (or the wind), as shares of the gravity Pu: the most is
 * (1.2 + 0.2 SDS) D + L, the least (0.9 − 0.2 SDS) D (SBC 301 Eq. 12-5 / ASCE 7 12.4.2.3, 2.3.6). One pair for every
 * column, on the safe side of live loads from 0.2 to 0.6 of the dead load and SDS up to 0.5 — a column that stands at
 * both ends of a range stands between them (the interaction diagram is convex).
 */
export const SEISMIC_AXIAL_SBC = { high: 0.87, low: 0.33 } as const;
export const SEISMIC_AXIAL_ASCE = { high: 1.0, low: 0.37 } as const;

/** effective inertia: ACI 318-19 Table 24.2.3.5 (Bischoff, with ⅔ Mcr) */
export const effectiveInertia19 = (ig: number, icr: number, mcr: number, ma: number) => {
  const r = ((2 / 3) * mcr) / ma;
  return r >= 1 ? ig : Math.min(ig, icr / (1 - r * r * (1 - icr / ig)));
};
/** Table 24.2.2: what comes after the partitions are built — span / 480 where they may crack, span / 240 where not; live load alone span / 360; ξ = 2 (24.2.4.1.3, five years, no compression steel) */
export const DEFLECTION = { brittle: 480, other: 240, live: 360, creep: 2 } as const;

/** Table 7.3.1.1 with 7.3.1.1.1: span / least thickness of a one-way slab — simply supported 20, cantilever 10, for fy 420 */
const fyFactor = (fy: number) => 0.4 + fy / 700;
export const slabSpanDepth = (fy: number) => 20 / fyFactor(fy);
export const cantileverSpanDepth = (fy: number) => 10 / fyFactor(fy);

/** stairs, kN/m²: SBC 301 Table 4-1 — 2 in one- and two-family houses, 5 in all others; ASCE 7 Table 4.3-1 — 1.92 and 4.79 */
export const STAIR_LIVE_SBC = { house: 2, other: 5 } as const;
export const STAIR_LIVE_ASCE = { house: 1.92, other: 4.8 } as const;
/** balconies: 1.5 × the live load of the area served, not more than 5 (4.79) — SBC 301 Table 4-1, ASCE 7 Table 4.3-1 */
export const balconyLive = (served: number) => Math.max(served, Math.min(1.5 * served, 5));

/** earth on a wall braced by the floors, kN/m² per metre of depth: sand and gravel 9.5, silt and clay 16 (SBC 301 Table 3-3 notes b, c; ASCE 7 Table 3.2-1) */
export const LATERAL_EARTH = { granular: 9.5, clay: 16 } as const;
/** floating: the weight at 0.6 against the water at 1.0 (H in the allowable-stress combinations, SBC 301 2.4.1 / ASCE 7 2.4.1) */
export const UPLIFT_FS = 1 / 0.6;
export const concreteE = (fc: number) => 4700 * Math.sqrt(fc);
/** modulus of rupture 0.62 λ √fc' */
export const RUPTURE_FACTOR = 0.62;
export const beamMinSteel = (fc: number, fy: number, b: number, d: number) => Math.max((0.25 * Math.sqrt(fc)) / fy, 1.4 / fy) * b * d;
/** per the given width b (mm); h ≈ d + 30 when only d is known */
export const slabMinSteel = (fy: number, b: number, d: number, h = d + 30) => (fy >= 420 ? 0.0018 : 0.002) * b * h;
export const lapDiameters = (fc: number, fy: number) => Math.ceil(((1.3 * fy) / (1.7 * Math.sqrt(fc))) / 5) * 5;
