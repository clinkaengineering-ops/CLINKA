// Modelling assumptions of the platform. These are NOT code requirements:
// they are engineering simplifications of a preliminary tool, listed here so
// that every report states them openly and an engineer can challenge them.
import type { RuleInfo } from "./types";

const a = (id: string, en: string, ar: string, equation: string): Omit<RuleInfo, "ref" | "status"> & { kind: "assumption" } => ({
  id: `CLINKA.${id}`,
  title: { en, ar },
  equation,
  kind: "assumption",
});

export const ASSUMPTIONS = {
  crackedStiffness: a("stiffness.cracked", "Cracked stiffness", "الجساءة بعد التشرخ", "walls 0.5 Ig, columns 0.7 Ig"),
  frameRestraint: a("stiffness.frame", "Beam restraint on columns", "تقييد الكمرات للأعمدة", "dropped beams 0.5, hidden (hourdi) beams 0.25, flat slab 0.2 of a fixed-fixed column"),
  driftShape: a("drift.shape", "Top storey drift vs average drift", "إزاحة الدور العلوي مقابل المتوسط", "storey drift ≈ 1.5 × top displacement / H"),
  wallCantilever: a("walls.cantilever", "Core walls as cantilevers under an inverted triangle", "حوائط القلب ككوابيل تحت حمل مثلثي", "δ = 11 V H³ / (60 E I)"),
  frameShare: a("frames.share", "Frames take at least 25 % of the lateral load", "الإطارات تاخد 25% على الأقل من الحمل الأفقي", "Vframe ≥ 0.25 V"),
  columnInflection: a("columns.inflection", "Column moments under the earthquake and the wind", "عزوم الأعمدة تحت الزلازل والرياح", "3-D analysis, 100 % + 30 % (M = Vcol · h / 2 where the building is not analysed)"),
  wallGravity: a("walls.gravity", "Gravity load on core walls", "الحمل الرأسي على حوائط القلب", "0.9 × (own weight + 1.5 m strip of slab at 5 kN/m²)"),
  footingSelfWeight: a("footings.selfWeight", "Footing self weight and soil above", "وزن القاعدة والردم فوقها", "+10 % of the column working load"),
  workingLoad: a("loads.working", "Working load from ultimate", "الحمل التشغيلي من الأقصى", "P = Pu / 1.45"),
  floorsIdentical: a("model.floors", "All floors like the typical floor", "جميع الأدوار مماثلة للدور المتكرر", "the typical floor is repeated over the height"),
  beamPractice: a("beams.practice", "Least depth of a dropped beam as offices build it", "أقل عمق للكمرة الساقطة وفق الممارسة المعتادة في المكاتب", "h ≥ 500 mm (nine designed projects: 25×50 to 25×70), and h ≥ L/14 – L/10 by continuity"),
  ribPractice: a("ribs.practice", "Least rib bars as offices build them", "أقل تسليح للعصب وفق الممارسة المعتادة في المكاتب", "two bars of at least Φ12 per rib (Egyptian office 1Φ16 + 1Φ16, Saudi office 2Φ12–2Φ16)"),
  columnPractice: a("columns.practice", "Least column size as offices build it", "أقل مقاس للعمود وفق الممارسة المعتادة في المكاتب", "long side ≥ 500 mm when the architect drew no column (designed projects: 20×50 to 40×60)"),
  punchingOpening: a("punching.opening", "Openings near a flat slab's column", "الفتحات القريبة من عمود الفلات سلاب", "openings within 10 slab thicknesses of the column take away the part of the punching perimeter facing them (platform rule; the project's code to be checked)"),
} as const;

/** how far from a column an opening still cuts its punching perimeter, in slab thicknesses: a platform rule on the safe side */
export const OPENING_REACH = 10;

/** Least depth of a dropped beam, mm: practice, deeper than the span/depth rule asks for short spans. */
export const PRACTICE_MIN_BEAM_DEPTH = 500;
/** Least long side of a column the platform proposes (no architect's size), mm: practice. */
export const PRACTICE_MIN_COLUMN_LENGTH = 500;
/** Least bar diameter in a hourdi rib, mm: practice (Egyptian 1Φ16+1Φ16, Saudi 2Φ12–2Φ16 per rib). */
export const PRACTICE_MIN_RIB_BAR = 12;

/** Stiffness modifiers and restraints (values used by the engine). */
export const CRACKED = { wall: 0.5, column: 0.7 } as const;
// hidden beams restrain the columns like the hourdi's; a mixed floor is taken at the weaker (hidden) value
export const FRAME_RESTRAINT = { solid: 0.5, hourdi: 0.25, flat: 0.2, hidden: 0.25, auto: 0.25 } as const;
export const FRAME_MIN_SHARE = 0.25;
export const DRIFT_SHAPE = 1.5;
/** Accidental eccentricity of the storey force, share of the plan's side across it (ECP 201, EN 1998-1 4.3.2, ASCE 7 12.8.4.2). */
export const ACCIDENTAL_ECCENTRICITY = 0.05;
