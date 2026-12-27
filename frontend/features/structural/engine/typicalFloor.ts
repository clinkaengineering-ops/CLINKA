// One DWG usually holds every floor plus elevations and sections. The engineer
// designs the typical (repeated) floor first, so the platform picks it by
// itself instead of asking — and says why, so the engineer can change it.
import { rebarMarks, STRUCTURAL_MARKS } from "./rebarMarks";
import { cropToSheet, type Sheet } from "./sheets";
import { detectDoors, detectWalls, doorArcs } from "./walls";
import { findArchColumns } from "./archColumns";
import { findOpenings, MAX_WELL } from "./openings";
import { sheetReading } from "./sheetReading";
import { floorOfTitle, LEVEL_LINE_TITLE, levelMarks, roleFromTitle } from "./buildingFloors";
import type { ParsedDrawing } from "./types";

/** ground-line: the upper floors stand out past the ground floor (groundFirst.ts) */
export type PickReason = "typical-title" | "upper-floor" | "most-walls" | "only-plan" | "ground-line";

export interface TypicalPick {
  sheet: Sheet;
  reason: PickReason;
  /** a title says so, or it is the only plan: no need to ask */
  confident: boolean;
}

const TYPICAL = /متكرر|المتكرر|نموذجي|typical|repeated|rfloor|typ\.?\s*floor/i;
/** not a floor to design first: elevations, sections, site, roof, details, tables */
const NOT_FLOOR = /واجه|قطاع|موقع عام|لوحة الموقع|تفاصيل|تفصيل|جدول|جول|سطح|السطح|تسليح|صحي|صحى|كهرب|أحمال|احمال|أساسات|اساسات|القواعد|قاعدة|نموذج|نماذج|جسر|كمر|ملاحظات|elevation|section|site|roof|detail|schedule|title|reinforcement|electric|plumbing|sanitary|foundation|footing|beam|notes/i;
/** door swings that make a sheet a floor plan (one arc is not a door) */
const MIN_DOORS = 3;
/** the longest side a single floor's sheet can have, mm */
const MAX_SHEET_SPAN = 300_000;
/**
 * the architect's axes-and-columns sheet, or a structural column sheet ("ملاحظات
 * الاعمدة", "PLANTED COLUMN" in Saudi office files): a floor, but not the one
 * to read rooms from
 */
const AXES_SHEET = /محاور|axes|grid|اعمد|أعمد|column/i;
const PLAN_WORD = /مسقط|مسق_ط|plan/i;
/** floors that usually differ from the typical one */
const SPECIAL = /أرضي|ارضي|الأرضى|ارضى|بدروم|بدرون|ميزان|تجاري|التجارى|محلات|جراج|ground|basement|mezzanine|commercial|parking/i;
/** upper residential floors: first, second … usually the same as the typical one */
const UPPER = /الأول|الاول|الثاني|الثانى|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|علوي|first|second|third|upper|\d+(st|nd|rd|th)\s*floor/i;

/** "FIRST FLOOR BATHTUB", "PLAN FOR TOP HUNG WINDOW": something on a floor, or the plan of a thing — not a floor's plan */
const THING_ON_FLOOR = /\bfloor\s+(?!plans?\b|lay-?out|arch|typ|and\b|to\b|no\b)[a-z]{4,}/i;
const PLAN_OF_THING = /\bplan\s+(for|of|at)\b/i;
/** a title that names a level line, a thing on a floor or the plan of a thing */
const notFloorName = (t: string) => (!PLAN_WORD.test(t) && (LEVEL_LINE_TITLE.test(t) || THING_ON_FLOOR.test(t))) || (PLAN_OF_THING.test(t) && floorOfTitle(t).kind === "unknown");

const GROUND = /أرضي|ارضي|الأرضى|ارضى|ground/i;
/** A title that names a floor other than the typical one (ground, basement, first, roof…). */
export const isSpecialFloor = (title: string) => !TYPICAL.test(title) && (SPECIAL.test(title) || /الأول|الاول|علوي|first|upper/i.test(title));

/** The ground floor plan of a file with many sheets (title says "ground"), never the typical sheet. */
export function pickGroundFloor(d: ParsedDrawing, sheets: Sheet[], typical?: Sheet): Sheet | null {
  const cands = sheets
    .filter((s) => s !== typical && GROUND.test(s.title) && !NOT_FLOOR.test(s.title))
    .map((s) => ({ s, walls: detectWalls(cropToSheet(d, s)).length }))
    .filter((c) => c.walls >= 20)
    .sort((a, b) => Number(PLAN_WORD.test(b.s.title)) - Number(PLAN_WORD.test(a.s.title)) || b.walls - a.walls);
  return cands[0]?.s ?? null;
}

export function pickTypicalFloor(d: ParsedDrawing, sheets: Sheet[]): TypicalPick | null {
  let cands = sheets
    .filter((s) => !NOT_FLOOR.test(s.title))
    .map((s) => {
      const crop = cropToSheet(d, s);
      const counts = { walls: detectWalls(crop).length, doors: detectDoors(crop).length, rebar: rebarMarks(crop) };
      // what the platform's sheet model takes an untitled sheet for
      const model = sheetReading.judge && roleFromTitle(s.title) === null && crop.segments.length >= 30 ? sheetReading.judge(crop, { ...counts, doors: doorArcs(crop).length, levels: levelMarks(crop).length }) : null;
      return { s, ...counts, columns: findArchColumns(crop).length, notPlan: !!model && model.role !== "plan" && model.sure >= 0.75, doubted: !!model && model.role !== "plan" && model.sure >= sheetReading.from, unlikely: !!model && model.role !== "plan" };
    })
    // A floor plan has walls to read — or, when its walls are drawn in a way the
    // platform reads poorly (a Saudi villa: 16 walls read on a 30 × 22 m plan), a
    // title that says "plan" and the swings of its doors.
    .filter((c) => c.walls >= 20 || (c.walls >= 10 && c.doors >= MIN_DOORS && PLAN_WORD.test(c.s.title)));
  // a sheet covered in reinforcement marks is structural, not the architect's plan:
  // designed on only when the file has nothing else
  const architectural = cands.filter((c) => c.rebar < STRUCTURAL_MARKS);
  if (architectural.length) cands = architectural;
  // an untitled sheet the model is sure is not a floor plan: designed on only when there is nothing else
  const plans = cands.filter((c) => !c.notPlan);
  if (plans.length) cands = plans;
  // An elevation or a section whose title cannot be read also "has walls", but
  // no door swings: when some sheets have doors, only those are floor plans.
  // A floor has several doors: one arc on a structural sheet is not a door
  // (a Saudi villa file: the columns sheet, with one stray arc, was designed
  // instead of the plan, because the plans themselves read without doors).
  if (cands.some((c) => c.doors >= MIN_DOORS)) cands = cands.filter((c) => c.doors >= MIN_DOORS);
  // An elevation takes its title from a level line ("FIRST FLOOR LEVEL"), a sheet of details from a detail
  // ("FIRST FLOOR BATHTUB"): neither is the first floor (V33, V35), when any other sheet is left
  const floors = cands.filter((c) => !notFloorName(c.s.title));
  if (floors.length) cands = floors;
  // Nothing left but untitled sheets the model does not take for plans: a structural set without the architect's
  // plans (V02: a sheet of footing details was picked, and called sure). The engineer is asked instead. A slab's
  // framing sheet, known by its bar marks, still has the floor's shape: that one is kept.
  if (cands.every((c) => c.doubted && c.rebar < STRUCTURAL_MARKS)) return null;
  // A "sheet" hundreds of metres across is several drawings spread over the
  // file, not one floor: used only when there is nothing else.
  const oneBuilding = cands.filter((c) => Math.max(c.s.max.x - c.s.min.x, c.s.max.y - c.s.min.y) <= MAX_SHEET_SPAN);
  if (oneBuilding.length) cands = oneBuilding;
  // A floor that is a gallery round a hall open to the floor below (a mosque's mezzanine: its plan crosses the hall
  // with an X) is not the building's footprint: the roof and the foundations follow the whole plan. Designed on
  // first only when the file has no other plan — it was picked for its few more walls, and the hall got no roof.
  const plansRead = cands.length;
  const whole = cands.filter((c) => !findOpenings(cropToSheet(d, c.s)).some((o) => o.w > MAX_WELL && o.h > MAX_WELL));
  if (whole.length) cands = whole;
  // The same when the drawing leaves the X out: a sheet named a mezzanine is part of a storey, not the building's
  // footprint, as long as another floor of the building is named (the rooms beside it would get no columns at all).
  const full = cands.filter((c) => floorOfTitle(c.s.title).kind !== "mezzanine");
  if (full.some((c) => floorOfTitle(c.s.title).kind !== "unknown")) cands = full;
  if (cands.length === 0) return null;
  if (cands.length === 1 && plansRead === 1) return { sheet: cands[0].s, reason: "only-plan", confident: !cands[0].doubted };
  // a title with "plan" in it first, then the sheet with most walls
  // …and, of two copies of the same plan, the one the architect's columns are drawn
  // on (a Saudi villa file holds each floor twice: the platform took the copy
  // without columns for its few more walls, and placed 37 columns where the
  // office's 28 stand). Not a copy with far fewer walls: that one is partial.
  const most = (list: typeof cands) => {
    const top = Math.max(...list.map((c) => c.walls));
    const drawn = (c: (typeof cands)[number]) => Number(c.columns >= 4 && c.walls >= 0.6 * top);
    return [...list].sort((a, b) => Number(PLAN_WORD.test(b.s.title)) - Number(PLAN_WORD.test(a.s.title)) || drawn(b) - drawn(a) || b.walls - a.walls)[0];
  };
  const typical = cands.filter((c) => TYPICAL.test(c.s.title));
  if (typical.length) return { sheet: most(typical).s, reason: "typical-title", confident: true };
  const upper = cands.filter((c) => UPPER.test(c.s.title) && !SPECIAL.test(c.s.title) && !AXES_SHEET.test(c.s.title));
  if (upper.length) return { sheet: most(upper).s, reason: "upper-floor", confident: false };
  // (an untitled sheet the model does not take for a plan does not come before a titled ground floor plan)
  const named = cands.some((c) => SPECIAL.test(c.s.title) && !AXES_SHEET.test(c.s.title));
  const plain = cands.filter((c) => !SPECIAL.test(c.s.title) && !AXES_SHEET.test(c.s.title) && !(named && c.unlikely));
  const special = cands.filter((c) => !AXES_SHEET.test(c.s.title));
  return { sheet: most(plain.length ? plain : special.length ? special : cands).s, reason: "most-walls", confident: false };
}
