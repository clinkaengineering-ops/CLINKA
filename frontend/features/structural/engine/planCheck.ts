// Is the drawing the engineer is about to design really a floor plan?
// An elevation or a section also has pairs of parallel lines, so the wall
// reader "finds walls" in it — and a design of an elevation means nothing.

/** why the platform doubts that this is a plan (null: looks like a plan) */
export type PlanDoubt = "elevation" | "levels" | "no-doors" | null;

const ELEVATION_WORD = /واجه|قطاع|elevation|section|facade|façade/i;
const PLAN_WORD = /مسقط|مسق_ط|plan\b|floor/i;
/** a level mark as elevations and sections carry them: +3.50, ±0.00, -1.20 */
const LEVEL_MARK = /^[+±]\s?\d{1,2}[.,]\d{2}\s*(م|m)?$|^-\s?\d{1,2}[.,]\d{2}\s*(م|m)?$/i;

/**
 * `texts`: the texts inside the drawing (already decoded), `doors`: door swings
 * found. Strong doubts ("elevation", "levels") must be confirmed by the
 * engineer before designing; "no-doors" is only a notice.
 */
export function planDoubt(texts: { text: string }[], doors: number): PlanDoubt {
  let elevation = 0, plan = 0, levels = 0;
  for (const { text } of texts) {
    const s = text.trim();
    if (!s) continue;
    if (ELEVATION_WORD.test(s)) elevation++;
    if (PLAN_WORD.test(s)) plan++;
    if (LEVEL_MARK.test(s)) levels++;
  }
  // titled as an elevation / section and nothing says "plan"
  if (elevation > 0 && plan === 0) return "elevation";
  // several level marks and not one door swing: an elevation or a section
  if (levels >= 3 && doors === 0) return "levels";
  if (doors === 0) return "no-doors";
  return null;
}
