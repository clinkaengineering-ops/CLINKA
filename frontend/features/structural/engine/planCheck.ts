// Is the drawing the engineer is about to design really an architect's floor plan?
//
// An elevation, a section, a sheet of details and a structural sheet all have
// pairs of parallel lines, so the wall reader "finds walls" in them — and a
// design of an elevation, or of a slab's reinforcement sheet, means nothing.
// Over 1148 real drawings 152 such sheets were designed as if they were plans:
// reinforcement sheets, column and beam layouts, files named "elevations",
// "doors", "manhole details". So the platform stops and asks whenever the
// sheet says it is something else, and whenever nothing on it says "floor
// plan" — not a door swing, not one room's name.
import { barMarksIn, STRUCTURAL_MARKS } from "./rebarMarks";

/**
 * why the platform doubts that this is an architect's plan (null: it looks like one):
 *  reinforcement  bar marks all over it (5Φ16, Φ8@200): a reinforcement sheet
 *  structural     column / beam / footing marks or schedules, and not one room's name: a structural sheet
 *  elevation      titled as an elevation or a section
 *  levels         level marks and not one door: an elevation or a section
 *  unknown        no room's name, a few doors at most, and no title that says so: nothing says it is a floor plan
 *  no-doors       no door, but rooms are named (a notice only)
 */
export type PlanDoubt = "reinforcement" | "structural" | "elevation" | "levels" | "unknown" | "no-doors" | null;

/** the doubts the engineer must answer before a design is made (the rest is a notice) */
export const blocksDesign = (d: PlanDoubt): boolean => d !== null && d !== "no-doors";

const ELEVATION_WORD = /واجه|قطاع|مسقط\s*ر[أا]س[يى]|elevation|section|facade|façade/i;
const PLAN_WORD = /مسقط(?!\s*ر[أا]س[يى])|مسق_ط|مخطط\s+(?:ال)?(?:طابق|دور)|plan\b|floor/i;
/** a stair's own plan ("مسقط أفقي في السلم"), on its sheet of details: not a floor's */
const STAIR_PLAN = /سلم|سلالم|درج|stair/i;
/** the plot's boundary is drawn on plans only */
const PLOT_WORD = /plot\s*limit|حدود?\s+(?:ال)?[أا]رض/i;
/** a level mark as elevations and sections carry them: +3.50, ±0.00, -1.20 */
const LEVEL_MARK = /^[+±]\s?\d{1,2}[.,]\d{2}\s*(م|m)?$|^-\s?\d{1,2}[.,]\d{2}\s*(م|m)?$/i;
/** an element's mark on a structural sheet: C1, B12, DB3, F4, S2, ك3, ع5, ق2 */
const ELEMENT_MARK = /^\s*(?:C|B|DB|HB|GB|TB|CB|F|PC|RC|S|W)\s*-?\d{1,3}[A-Za-z]?\s*(?:\(.*\))?\s*$|^\s*[كعق]\s*\d{1,3}\s*$/;
/** words of a structural sheet (schedules, reinforcement, element kinds) */
const STRUCTURAL_WORD = /تسليح|كانات|جدول|كمر[ةه]|كمرات|أعمدة|اعمدة|قواعد|لبشة|ميد[ةه]|أشاير|اشاير|reinforc|rebar|stirrup|schedule|footing|\bbeams?\b|\bcolumns?\b|\bslab\b/i;
/** the line a file keeps of another file attached to it ("Xref X-COLUMN"): that file's name, not a word of this sheet */
const ATTACHED = /^xref\b/i;
/** a room's name, as architects write them on a plan */
const ROOM_WORD = /غرف[ةه]|صال[ةه]|حمام|مطبخ|نوم|معيش[ةه]|استقبال|طعام|سفر[ةه]|مدخل|ممر|طرق[ةه]|بلكون|شرف[ةه]|تراس|مكتب|مخزن|محل|مجلس|ريسبشن|دور[ةه] مياه|bed\s?room|\bbed\b|living|kitchen|bath|\broom\b|\bhall\b|w\.?c\b|toilet|dining|lobby|office|\bstore\b|\bshop\b|balcon|terrace|corridor|guest|majlis|maid|laundry|dressing/i;

/** this many element marks with no room named: a structural layout (columns and axes, beams, footings) */
const ELEMENT_MARKS = 8;
/** this many door swings: a floor plan whatever its marks are — an architect marks his windows and sections too (S1, W3) */
const MARKED_PLAN_DOORS = 6;
/** this many door swings and rooms named: a floor plan, whatever section line is marked on it */
const PLAN_DOORS = 3, PLAN_ROOMS = 2;
/** with no room named and no title that says plan, fewer door swings than this may be a detail's or an elevation's */
const UNNAMED_PLAN_DOORS = 4;
/** this many structural words with no room named: schedules and details */
const STRUCTURAL_WORDS = 3;

/**
 * `texts`: the texts inside the drawing (already decoded), `doors`: door swings
 * found, `title`: the sheet's title. Every doubt but "no-doors" must be confirmed by the engineer before
 * designing (`blocksDesign`).
 */
export function planDoubt(texts: { text: string }[], doors: number, title = ""): PlanDoubt {
  let elevation = 0, plan = 0, plot = 0, levels = 0, marks = 0, words = 0, rooms = 0;
  const all: string[] = [];
  for (const { text } of texts) {
    const s = text.trim();
    if (!s) continue;
    all.push(s);
    if (ELEVATION_WORD.test(s)) elevation++;
    if (PLAN_WORD.test(s) && !STAIR_PLAN.test(s)) plan++;
    if (PLOT_WORD.test(s)) plot++;
    if (LEVEL_MARK.test(s)) levels++;
    if (ELEMENT_MARK.test(s)) marks++;
    if (STRUCTURAL_WORD.test(s) && !(doors >= PLAN_DOORS && ATTACHED.test(s))) words++;
    if (ROOM_WORD.test(s)) rooms++;
  }
  // bar marks all over it: no architect's plan carries them
  if (barMarksIn(all) >= STRUCTURAL_MARKS) return "reinforcement";
  // elements' marks or schedules, and not one room's name: a structural sheet
  if (rooms === 0 && ((marks >= ELEMENT_MARKS && doors < MARKED_PLAN_DOORS) || words >= STRUCTURAL_WORDS)) return "structural";
  // titled as an elevation / section and nothing says "plan" — unless its doors and its rooms' names say it:
  // a floor plan marks its section lines ("قطاع أ-أ") and may carry no title (66 doors and 88 rooms were stopped)
  if (elevation > 0 && plan === 0 && !(doors >= PLAN_DOORS && rooms >= PLAN_ROOMS)) return "elevation";
  // several level marks and not one door swing: an elevation or a section
  if (levels >= 3 && doors === 0) return "levels";
  // nothing says "floor plan": a detail, a door schedule, an elevation without a title…
  if (doors === 0 && rooms === 0) return "unknown";
  if (doors < UNNAMED_PLAN_DOORS && rooms === 0 && plan === 0 && plot === 0 && !PLAN_WORD.test(title)) return "unknown";
  if (doors === 0) return "no-doors";
  return null;
}
