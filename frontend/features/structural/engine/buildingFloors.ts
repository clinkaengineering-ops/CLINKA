// Every floor of the building, not only the typical one.
//
// A tower's floors differ: shops below, flats above, a set-back at the top. An
// engineer reads all the plans together before fixing a single column, because
// a column runs from the foundations to its last floor:
//
//   1. list the floor plans of the file (never elevations, sections, tables)
//      and put them in order, bottom to top;
//   2. lay them over each other and group the floors that are the same;
//   3. check every column of the design floor on every other floor: does it
//      stand in a wall, in a door, in the middle of a room — or does it stop
//      (a set-back), or start in mid-air (a planted column on a transfer beam)?
//
// This file reads and checks. It designs nothing by itself.
import { withoutPlotWall } from "./siteRead";
import type { SiteInputs } from "./siteWorks";
import { rebarMarks, STRUCTURAL_MARKS } from "./rebarMarks";
import { sheetReading } from "./sheetReading";
import { cropToSheet, type Sheet } from "./sheets";
import { detectDoors, detectWalls, distToWall, doorArcs } from "./walls";
import { alignByColumns, alignByWallLines, checkGroundFloor, type GroundCheck, type GroundStatus } from "./groundCheck";
import { findArchColumns } from "./archColumns";
import { findOpenings } from "./openings";
import { findStairs } from "./stairs";
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";
import type { Layout, ParsedDrawing, Pt, Wall } from "./types";

export type FloorKind = "basement" | "ground" | "mezzanine" | "upper" | "typical" | "roof" | "unknown";

export interface FloorPlan {
  /** index of its sheet in the file */
  sheet: number;
  title: string;
  kind: FloorKind;
  /** storey number when the title says it: -1 basement, 0 ground, 1 first… */
  level: number | null;
  walls: number;
  doors: number;
  /** index (in the list) of the first floor it is the same as; itself when it is the first of its kind */
  sameAs: number;
  /** share of walls it has in common with that floor, 0–1 */
  likeness: number;
  /**
   * index (in the list) of the named plan whose storey this untitled one is: the same level is written on both (the
   * ground floor drawn again on the site's layout). One storey, one slab: it is no storey of its own (P-314).
   */
  repeats?: number;
}

/** not a floor plan at all: elevations, sections, site, details, tables, other trades, structural sheets */
const NOT_A_FLOOR = /واجه|قطاع|موقع عام|لوحة الموقع|تفاصيل|تفصيل|جدول|جول|تسليح|صحي|صحى|كهرب|أحمال|احمال|أساسات|اساسات|كمر|ملاحظات|محاور|اعمد|أعمد|elevation|section|site|detail|schedule|title|reinforcement|electric|plumbing|sanitary|foundation|beam|notes|axes|grid|column|\barea\b|مساحات|المساحة|قواعد|جسر|سور|finish|تشطيب|فرش|furnitur|أثاث|اثاث/i;
const TYPICAL = /متكرر|المتكرر|نموذجي|typical|repeated|typ\.?\s*floor/i;
const BASEMENT = /بدروم|بدرون|قبو|basement/i;
const GROUND = /أرضي|ارضي|الأرضى|ارضى|ground/i;
const MEZZANINE = /ميزان|مسروق|mezzanin/i; // "ميزاني%%168" (a coded ن), "MEZZANINIE" and "الدور الميزان" (no ين) are real titles
/** the floor on the roof (a penthouse / annex): a floor to design, above every numbered one */
const ANNEX = /ملحق|penthouse|add\.?\s*floor|additional floor/i;
const ROOF = /سطح|السطح|رووف|روف|roof/i;

const ORDINALS: [RegExp, number][] = [
  [/الحادي عشر|الحادى عشر|eleventh|11th/i, 11], [/الثاني عشر|الثانى عشر|twelfth|12th/i, 12],
  [/الثالث عشر|thirteenth|13th/i, 13], [/الرابع عشر|fourteenth|14th/i, 14], [/الخامس عشر|fifteenth|15th/i, 15],
  [/العاشر|tenth|10th/i, 10], [/التاسع|ninth|9th/i, 9], [/الثامن|eighth|8th/i, 8], [/السابع|seventh|7th/i, 7],
  [/السادس|sixth|6th/i, 6], [/الخامس|fifth|5th/i, 5], [/الرابع|fourth|4th/i, 4], [/الثالث|third|3rd/i, 3],
  [/الثاني|الثانى|second|2nd/i, 2], [/الأول|الاول|first|1st/i, 1],
];

/** What a sheet title says about the floor: its kind and storey number. */
export function floorOfTitle(title: string): { kind: FloorKind; level: number | null } {
  const t = title.trim();
  if (TYPICAL.test(t)) return { kind: "typical", level: null };
  if (BASEMENT.test(t)) return { kind: "basement", level: /ثاني|ثانى|second|2/i.test(t) ? -2 : -1 };
  if (MEZZANINE.test(t)) return { kind: "mezzanine", level: 0.5 };
  if (GROUND.test(t)) return { kind: "ground", level: 0 };
  if (ANNEX.test(t)) return { kind: "upper", level: 98 };
  if (ROOF.test(t)) return { kind: "roof", level: 99 };
  for (const [re, n] of ORDINALS) if (re.test(t)) return { kind: "upper", level: n };
  const m = /(?:الدور|دور|floor|level|طابق)\s*(\d{1,2})|(\d{1,2})\s*(?:floor|level)/i.exec(t);
  if (m) return { kind: "upper", level: Number(m[1] ?? m[2]) };
  return { kind: "unknown", level: null };
}

function box(walls: Wall[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const w of walls) for (const p of [w.a, w.b]) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}

/** share of `a`'s walls that meet a wall of `b` once `b` is moved by (dx, dy) */
function overlap(a: Wall[], b: Wall[], dx: number, dy: number): number {
  if (!a.length) return 0;
  let hit = 0;
  for (const w of a) {
    const mid = { x: (w.a.x + w.b.x) / 2 - dx, y: (w.a.y + w.b.y) / 2 - dy };
    if (b.some((g) => g.orientation === w.orientation && distToWall(mid, g) <= 200)) hit++;
  }
  return hit / a.length;
}

/**
 * How alike two floors are, 0–1: the plans are laid over each other (by their
 * architect's columns when both have them, else by their outlines) and the
 * walls that meet are counted both ways; the smaller share is the answer, so a
 * floor that only contains the other is not "the same".
 */
export function floorLikeness(a: Wall[], b: Wall[], colsA: Pt[] = [], colsB: Pt[] = []): number {
  if (a.length < 3 || b.length < 3) return 0;
  const A = box(a), B = box(b);
  const shifts = [
    { dx: A.x0 - B.x0, dy: A.y0 - B.y0 },
    { dx: A.x1 - B.x1, dy: A.y1 - B.y1 },
    { dx: A.x0 - B.x0, dy: A.y1 - B.y1 },
    { dx: A.x1 - B.x1, dy: A.y0 - B.y0 },
    { dx: (A.x0 + A.x1 - B.x0 - B.x1) / 2, dy: (A.y0 + A.y1 - B.y0 - B.y1) / 2 },
  ];
  const byCols = alignByColumns(colsA, colsB);
  if (byCols) shifts.push({ dx: byCols.dx, dy: byCols.dy });
  let best = 0;
  const tryShifts = (list: { dx: number; dy: number }[]) => {
    for (const s of list) {
      const ab = overlap(a, b, s.dx, s.dy);
      if (ab <= best) continue;
      // b's walls against a, with a moved the other way
      const ba = overlap(b, a, -s.dx, -s.dy);
      best = Math.max(best, Math.min(ab, ba));
    }
  };
  tryShifts(shifts);
  // outlines that differ (an entrance, a shop front) hide a floor that is otherwise the same:
  // the shifts that put the most wall lines on each other settle it
  if (best < SAME_FLOOR && a.length * b.length <= 400_000) tryShifts(alignByWallLines(a, b));
  return best;
}

// ─── what every sheet of the file is ───────────────────────────────────────

/** What a sheet of the project is to the structural design. */
export type SheetRole = "plan" | "elevation" | "section" | "other";

export interface SheetInfo {
  /** index of the sheet in the file */
  sheet: number;
  title: string;
  role: SheetRole;
  /** false: the platform is not sure — the engineer should look at this one */
  sure: boolean;
  walls: number;
  doors: number;
  /** level marks found on it (+3.20, ±0.00 …) */
  levels: number;
}

const ELEVATION_TITLE = /واجه|elevation|facade|façade/i;
const SECTION_TITLE = /قطاع|section|sec\.?\s*[a-z0-9]-/i;
const PLAN_TITLE = /مسقط|مسق_ط|plan\b|floor/i;
const DETAIL_TITLE = /جدول|جول|نماذج|نموذج|تسليح|تفاصيل|تفصيل|schedule|detail|reinforc/i;
/**
 * The name of a level line — "FINISH GROUND FLOOR LINE", "ROOFDECK LN.", "FIRST FLOOR LEVEL", "منسوب سطح الخرسانة" — taken for the
 * sheet's title: such a label stands on an elevation or a section, though it names a floor.
 */
export const LEVEL_LINE_TITLE = /\bln\b\.?|\bline\b|\bfloor\s+level\b(?!.*plan)|منسوب/i;
/** a level mark as elevations and sections carry them: +3.50, ±0.00, -1.20 (m) */
// (some offices write no zero before the point: +.90 — and it is the ground floor's, without which no level can be told)
const LEVEL_MARK = /^([+±-])\s?(\d{0,2}[.,]\d{1,2})\s*(م|m)?$/i;

/** What a sheet's title alone says it is; null when the title does not settle it (or there is none). */
export function roleFromTitle(title: string): SheetRole | null {
  const t = title;
  if (!t.trim()) return null;
  if (DETAIL_TITLE.test(t)) return "other";
  if (ELEVATION_TITLE.test(t) && !PLAN_TITLE.test(t)) return "elevation";
  if (SECTION_TITLE.test(t) && !PLAN_TITLE.test(t)) return "section";
  if (NOT_A_FLOOR.test(t) || LEVEL_LINE_TITLE.test(t)) return "other";
  if (floorOfTitle(t).kind !== "unknown" || PLAN_TITLE.test(t)) return "plan";
  return null;
}

/** the same with their places on the plan */
export function placedLevels(d: ParsedDrawing): { at: Pt; level: number }[] {
  const kc = fileUsesKeyCodedArabic(d.texts);
  return d.texts.flatMap((t) => { const m = LEVEL_MARK.exec(decodeArabic(t.text, kc).trim()); return m ? [{ at: t.at, level: (m[1] === "-" ? -1 : 1) * Number(m[2].replace(",", ".")) }] : []; });
}

export function levelMarks(d: ParsedDrawing): number[] {
  const kc = fileUsesKeyCodedArabic(d.texts);
  const out: number[] = [];
  for (const t of d.texts) {
    const m = LEVEL_MARK.exec(decodeArabic(t.text, kc).trim());
    if (m) out.push((m[1] === "-" ? -1 : 1) * Number(m[2].replace(",", ".")));
  }
  return out;
}

/**
 * Every sheet of the file with what the platform takes it for: a floor plan,
 * an elevation, a section, or a sheet it does not use (details, tables, other
 * trades). Titles decide first; an untitled sheet is judged by its walls, door
 * swings and level marks, and marked "not sure" for the engineer to confirm.
 */
export function classifySheets(d: ParsedDrawing, sheets: Sheet[]): SheetInfo[] {
  const raw = sheets.map((s, i) => {
    const crop = cropToSheet(d, s);
    const counts = { walls: detectWalls(crop).length, doors: detectDoors(crop).length, levels: levelMarks(crop).length, rebar: rebarMarks(crop) };
    // the platform's own model reads the sheets whose titles do not say what they are
    const model = sheetReading.judge && roleFromTitle(s.title) === null && crop.segments.length >= 30 ? sheetReading.judge(crop, { ...counts, doors: doorArcs(crop).length }) : null;
    return { i, title: s.title, ...counts, model };
  });
  // a floor has several doors: one arc on a structural sheet is not a door
  const someDoors = raw.some((r) => r.walls >= 20 && r.doors >= 3);
  return raw.map((r): SheetInfo => {
    const base = { sheet: r.i, title: r.title, walls: r.walls, doors: r.doors, levels: r.levels };
    const t = r.title;
    const named = floorOfTitle(t).kind !== "unknown" || PLAN_TITLE.test(t);
    // "جدول نماذج قطاعات وتسليح…": a sheet of details or tables, whatever else its title mentions
    if (DETAIL_TITLE.test(t)) return { ...base, role: "other", sure: true };
    if (ELEVATION_TITLE.test(t) && !PLAN_TITLE.test(t)) return { ...base, role: "elevation", sure: true };
    if (SECTION_TITLE.test(t) && !PLAN_TITLE.test(t)) return { ...base, role: "section", sure: true };
    if (NOT_A_FLOOR.test(t)) return { ...base, role: "other", sure: true };
    // a level line's name is not a floor's: not a plan by its title, and left for the engineer to say what it is
    if (LEVEL_LINE_TITLE.test(t)) return { ...base, role: r.levels >= 3 ? "elevation" : "other", sure: false };
    // level marks and not one door swing: an elevation or a section (the model has seen too few of them to know one)
    if (!named && r.walls >= 20 && r.doors === 0 && r.levels >= 3) return { ...base, role: "elevation", sure: false };
    // Reinforcement marks all over it: a structural sheet, whatever "walls" its double lines make and whatever floor
    // its title names ("سقف الدور المتكرر", "المسقط الأفقي" over a slab's bars). No architect's plan carries bar
    // marks. Left for the engineer to confirm, and before the model, which has seen few such sheets.
    if (r.rebar >= STRUCTURAL_MARKS) return { ...base, role: "other", sure: false };
    // no telling title: the model, when it is sure enough, before the rules of thumb below
    if (r.model && r.model.sure >= sheetReading.from) return { ...base, role: r.model.role, sure: r.model.sure >= sheetReading.sureFrom };
    // titled as a plan, with its doors: a floor plan though few of its walls are read (marked to check)
    if (r.walls < 20 && r.walls >= 10 && r.doors >= 3 && PLAN_TITLE.test(t)) return { ...base, role: "plan", sure: false };
    if (r.walls < 20) return { ...base, role: "other", sure: !!t.trim() && !named };
    if (r.doors > 0) return { ...base, role: "plan", sure: named || r.doors >= 3 };
    // walls but not one door swing: an elevation or a section when it carries level marks
    if (r.levels >= 3) return { ...base, role: "elevation", sure: false };
    // when other sheets have doors, a door-less one is most likely not a floor plan
    return { ...base, role: someDoors && !named ? "other" : "plan", sure: false };
  });
}

/**
 * The storeys the file's own floor plans show above the ground: the ground
 * floor, every upper floor named (an upper annex — ملحق علوي — is one: its
 * slab stands on the columns too) and a "typical" floor as one at least.
 * Saudi villa files have ground + first + annex: designed as "two storeys"
 * the footings came out a quarter smaller in side than the office's; with the
 * three slabs they matched it.
 */
export function storeysShown(floors: FloorPlan[]): number {
  const seen = new Set<string>();
  for (const f of floors) {
    if (f.kind === "ground") seen.add("ground");
    else if (f.kind === "typical") seen.add("typical");
    else if (f.kind === "upper") seen.add(`upper${f.level ?? ""}`);
  }
  return seen.size;
}

export interface StoreyLevels {
  /** the floor levels read, metres, bottom to top */
  levels: number[];
  /** storeys above the ground: the number of levels above ±0.00 */
  storeys: number;
  /** the usual storey height, metres (the median of the gaps) */
  height: number;
  /** the ground storey's height when it differs, metres */
  groundHeight: number;
  /** every storey's height, bottom to top, metres */
  heights: number[];
}

/**
 * Storey heights from the level marks of the elevations and sections
 * (+3.20, +6.40 …). Only a suggestion for the engineer: null unless at least
 * two floor levels a storey apart are found.
 */
export function storeyLevels(d: ParsedDrawing, sheets: Sheet[], indices: number[]): StoreyLevels | null {
  const all = indices.flatMap((i) => (sheets[i] ? levelMarks(cropToSheet(d, sheets[i])) : []));
  // a level that shows on the sheets more than once is a floor level, not a sill or a parapet
  const count = new Map<number, number>();
  for (const v of all) {
    const k = Math.round(v * 20) / 20;
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  const marks = [...count.entries()].filter(([, n]) => n >= 2 || indices.length === 1).map(([v]) => v).sort((a, b) => a - b);
  // walk up from the ground: each next level a storey (2.4–6 m) above the last one kept
  const base = marks.filter((v) => Math.abs(v) <= 1.5).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
  if (base === undefined) return null;
  const levels = [base];
  for (const v of marks) {
    const gap = v - levels[levels.length - 1];
    if (gap >= 2.4 && gap <= 6) levels.push(v);
  }
  if (levels.length < 2) return null;
  const gaps = levels.slice(1).map((v, k) => Math.round((v - levels[k]) * 100) / 100);
  const sorted = [...gaps].sort((a, b) => a - b);
  const height = sorted[Math.floor((sorted.length - 1) / 2)];
  return { levels, storeys: levels.length - 1, height, groundHeight: gaps[0], heights: gaps };
}

/** the plans name every storey one by one: no "typical" one, and none whose storey is not known */
// (a plan that is a named storey drawn again is no storey whose place is unknown: P-314)
const namedOneByOne = (floors: Pick<FloorPlan, "kind" | "sameAs" | "repeats">[]) => floors.some((f) => f.kind === "ground") && !floors.some((f, i) => f.kind === "typical" || (f.kind === "unknown" && f.sameAs === i && f.repeats === undefined));

/**
 * The levels of the sections without the ceiling of the rooms on the roof (the stair's, a laundry): one level more than
 * the plans have storeys, in a file with a roof plan. It is no storey of the building's size: counted as one, the columns
 * and the foundations carry a whole floor that is not there.
 */
export function withoutRoofRooms(l: StoreyLevels, floors: FloorPlan[]): StoreyLevels & { roofRooms?: number } {
  if (!floors.some((f) => f.kind === "roof") || !namedOneByOne(floors) || l.storeys !== storeysShown(floors) + 1 || l.storeys < 2) return l;
  const heights = l.heights.slice(0, -1), sorted = [...heights].sort((a, b) => a - b);
  return { ...l, levels: l.levels.slice(0, -1), storeys: l.storeys - 1, heights, height: sorted[Math.floor((sorted.length - 1) / 2)], roofRooms: l.levels[l.levels.length - 1] };
}

/** The same, told by the level written on the roof's own plan: what is over it is the rooms' ceiling. The levels as they are when it is not written. */
export function storeysUnderRoof(l: StoreyLevels, roofMarks: number[]): StoreyLevels & { roofRooms?: number } {
  const on = l.levels.map((v, i) => (roofMarks.some((m) => Math.abs(m - v) <= 0.05) ? i : -1)), at = Math.max(...on);
  if (at < 2 || at !== l.levels.length - 2) return l;
  const heights = l.heights.slice(0, at), sorted = [...heights].sort((a, b) => a - b);
  return { ...l, levels: l.levels.slice(0, at + 1), storeys: at, heights, height: sorted[Math.floor((sorted.length - 1) / 2)], roofRooms: l.levels[at + 1] };
}

/** What the file's own sheets say of the storeys, where it is not what was entered. Never applied: the engineer is asked. */
export interface StoreyDoubt { from: "levels" | "plans"; storeys: number; /** metres, from the levels */ height?: number }
export function storeyDoubt(entered: { floors: number; floorHeight: number; storeyHeights?: number[]; site?: unknown }, levels: StoreyLevels | null, floors: FloorPlan[]): StoreyDoubt | null {
  if (levels) {
    // with the site's works the lowest storey (in its yard) is one of them, and each has its own height (siteInputs.ts)
    const own = entered.site ? entered.storeyHeights ?? [] : [];
    if (own.length === levels.heights.length + 1 && levels.heights.every((h, i) => Math.abs(h * 1000 - own[i + 1]) <= 50)) return null;
    const l = withoutRoofRooms(levels, floors);
    return l.storeys !== entered.floors || Math.abs(l.height * 1000 - entered.floorHeight) > 50 ? { from: "levels", storeys: l.storeys, height: l.height } : null;
  }
  const shown = storeysShown(floors);
  return namedOneByOne(floors) && shown >= 2 && shown < entered.floors ? { from: "plans", storeys: shown } : null;
}

/**
 * Plans whose titles and written levels go against each other: "first floor" marked +7.30 and "second" +4.10. Each plan's
 * level is the storey level written on it most often. Which of the two is right is the engineer's to say.
 */
export function titlesAgainstLevels(d: ParsedDrawing, sheets: Sheet[], floors: FloorPlan[], levels: StoreyLevels | null): { below: string; above: string; levels: [number, number] }[] {
  if (!levels) return [];
  const at = floors.filter((f) => f.level !== null && (f.kind === "ground" || f.kind === "upper") && sheets[f.sheet]).flatMap((f) => {
    const n = new Map<number, number>();
    for (const m of levelMarks(cropToSheet(d, sheets[f.sheet]))) { const l = levels.levels.find((v) => Math.abs(v - m) <= 0.1); if (l !== undefined) n.set(l, (n.get(l) ?? 0) + 1); }
    const by = [...n].sort((p, q) => q[1] - p[1]);
    return by.length && by[0][1] !== by[1]?.[1] ? [{ title: f.title, floor: f.level!, level: by[0][0] }] : [];
  });
  return at.flatMap((p) => at.filter((q) => q.floor > p.floor && q.level < p.level - 0.1).map((q) => ({ below: p.title, above: q.title, levels: [p.level, q.level] as [number, number] })));
}

/** two floors with this share of common walls are built the same (a tenth of the walls differing changes the wall loads) */
export const SAME_FLOOR = 0.9;

const PARTS = new WeakMap<ParsedDrawing, Map<string, { walls: Wall[]; doors: number; cols: Pt[] }>>();
/** what a sheet's plan is made of; read once for each sheet of a drawing */
export function planParts(d: ParsedDrawing, s: Pick<Sheet, "min" | "max">): { walls: Wall[]; doors: number; cols: Pt[] } {
  let of = PARTS.get(d);
  if (!of) PARTS.set(d, (of = new Map()));
  const key = [s.min.x, s.min.y, s.max.x, s.max.y].join();
  let p = of.get(key);
  if (!p) {
    const crop = cropToSheet(d, s);
    of.set(key, (p = { walls: detectWalls(crop), doors: detectDoors(crop).length, cols: findArchColumns(crop).map((c) => c.at) }));
  }
  return p;
}

/**
 * The floor plans of a file, bottom to top, each marked with the first floor
 * it is the same as. Sheets without a readable storey keep the file's order,
 * after the ground floor and before the roof.
 */
export function listFloors(d: ParsedDrawing, sheets: Sheet[], planSheets?: number[], base?: number | null): FloorPlan[] {
  // the engineer confirmed which sheets are floor plans: exactly those
  const chosen = planSheets ? new Set(planSheets) : null;
  let cands = sheets
    .map((s, i) => ({ s, i }))
    .filter(({ s, i }) => (chosen ? chosen.has(i) : !NOT_A_FLOOR.test(s.title)))
    .map(({ s, i }) => ({ i, title: s.title, ...planParts(d, s) }))
    .filter((c) => c.walls.length >= (chosen ? 3 : 20));
  // an elevation with an unreadable title has "walls" but no door swings
  if (!chosen && cands.some((c) => c.doors > 0)) cands = cands.filter((c) => c.doors > 0);
  // One storey, one slab: a file often shows the same floor several times (the
  // plan, the furniture layout, the finishes, the electrical layout — all
  // titled "ground floor"). Only one of them is the floor: the one titled as a
  // plan, else the one with the most door swings (the architectural plan).
  {
    const best = new Map<string, (typeof cands)[number]>();
    // (the base floor — the plan the columns start from — is always the one kept for its storey)
    const score = (c: (typeof cands)[number]) => (c.i === base ? 1e9 : 0) + (PLAN_TITLE.test(c.title) ? 1e6 : 0) + c.doors * 100 + c.walls.length;
    for (const c of cands) {
      const f = floorOfTitle(c.title);
      if (f.level === null) continue;
      const k = `${f.kind}:${f.level}`;
      const b = best.get(k);
      if (!b || score(c) > score(b)) best.set(k, c);
    }
    cands = cands.filter((c) => {
      const f = floorOfTitle(c.title);
      return f.level === null || best.get(`${f.kind}:${f.level}`) === c;
    });
  }

  const rank = (c: (typeof cands)[number], n: number) => {
    const f = floorOfTitle(c.title);
    // unknown and typical floors sit above the ground floor, in file order
    return f.level ?? 0.9 + n / 1000;
  };
  const ordered = cands.map((c, n) => ({ c, r: rank(c, n) })).sort((p, q) => p.r - q.r).map((x) => x.c);

  const out: FloorPlan[] = [];
  ordered.forEach((c, k) => {
    const f = floorOfTitle(c.title);
    let sameAs = k, likeness = 1;
    for (let j = 0; j < k; j++) {
      if (out[j].sameAs !== j) continue; // compare with the first of each kind only
      const like = floorLikeness(c.walls, ordered[j].walls, c.cols, ordered[j].cols);
      if (like >= SAME_FLOOR && (sameAs === k || like > likeness)) {
        sameAs = j;
        likeness = like;
      }
    }
    out.push({ sheet: c.i, title: c.title, kind: f.kind, level: f.level, walls: c.walls.length, doors: c.doors, sameAs, likeness: Math.round(likeness * 100) / 100 });
  });
  // a plan with no title that carries the level of a named one is that storey drawn again
  const own = out.map((f) => ownLevel(d, sheets[f.sheet]));
  out.forEach((f, k) => {
    if (f.kind !== "unknown" || f.sameAs !== k || !own[k] || own[k]!.tie) return;
    const of = out.findIndex((g, j) => j !== k && g.level !== null && g.kind !== "roof" && own[j] && !own[j]!.tie && Math.abs(own[j]!.level - own[k]!.level) <= 0.05);
    if (of >= 0) f.repeats = of;
  });
  return out;
}

/**
 * The floor designed from: the one on the sheet that was opened, by the sheet's own number. Looked for by its title, two
 * plans titled alike (or not at all) were taken for each other, and a storey was built on another's plan (RD-01).
 * `key`: the number of the sheet opened (absent in projects saved before it was kept: its title then).
 */
export const openedFloor = (floors: FloorPlan[], key: string | undefined, title: string): number =>
  floors.findIndex((f) => (key !== undefined ? String(f.sheet) === key : f.title === title));

/**
 * A storey taken for a repeat of another because its walls are the same, and what is not the same in it: a light well, a
 * stair, the architect's columns. Only walls were compared, and the slab went over the well (RD-02). Said, not decided.
 */
export function repeatsThatDiffer(d: ParsedDrawing, sheets: Sheet[], floors: FloorPlan[]): { title: string; of: string; sheet: number; wells: [number, number]; stairs: [number, number]; columns: [number, number] }[] {
  const seen = new Map<number, { wells: number; stairs: number; columns: number }>();
  const inside = (i: number) => {
    let v = seen.get(i);
    if (!v) { const crop = cropToSheet(d, sheets[i]); seen.set(i, (v = { wells: findOpenings(crop).length, stairs: findStairs(crop).length, columns: findArchColumns(crop).length })); }
    return v;
  };
  return floors.flatMap((f, k) => {
    const of = floors[f.sameAs];
    if (f.sameAs === k || !of || !sheets[f.sheet] || !sheets[of.sheet]) return [];
    const a = inside(f.sheet), b = inside(of.sheet);
    return a.wells === b.wells && a.stairs === b.stairs && a.columns === b.columns ? [] : [{ title: f.title, of: of.title, sheet: f.sheet, wells: [a.wells, b.wells], stairs: [a.stairs, b.stairs], columns: [a.columns, b.columns] }];
  });
}

/**
 * The level a plan's own rooms are at, m: the mark written on it most often (`tie`: another is written as often; the
 * highest of them is given). Null: no level is written on it.
 */
export function ownLevel(d: ParsedDrawing, s: Pick<Sheet, "min" | "max"> | undefined): { level: number; times: number; tie: boolean } | null {
  if (!s) return null;
  const count = new Map<number, number>();
  for (const v of levelMarks(cropToSheet(d, s))) count.set(v, (count.get(v) ?? 0) + 1);
  const by = [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  return by.length ? { level: by[0][0], times: by[0][1], tie: by[1]?.[1] === by[0][1] } : null;
}

/**
 * The floor whose plan the slabs left over have, when the columns start from the ground floor's plan. A slab is made
 * for what stands on it; the ground floor's walls, garage and entrance stand on the ground. With an upper floor drawn,
 * repeating the ground floor's plan above it is wrong (P-131): the highest floor with a plan of its own is the one that
 * repeats — a typical one first. Null: nothing changes (no such floor, or an upper floor is the same as the ground's).
 */
export function repeatedFloor(floors: Pick<FloorPlan, "kind" | "sameAs">[], design: number): number | null {
  const d = floors[design];
  const above = (f: Pick<FloorPlan, "kind">) => f.kind === "upper" || f.kind === "typical";
  // (a basement's plan is no upper floor either: its garage may run on past the building above it)
  if (!d || (d.kind !== "ground" && d.kind !== "basement") || floors.some((f) => above(f) && f.sameAs === d.sameAs)) return null;
  const own = floors.map((f, i) => (f.sameAs === i && above(f) ? i : -1)).filter((i) => i >= 0);
  return own.find((i) => floors.some((f) => f.sameAs === i && f.kind === "typical")) ?? own[own.length - 1] ?? null;
}

// ─── columns through the floors ───────────────────────────────────────────

export type ColumnIssue =
  /** stands in a room, a shop, a lobby on that floor */
  | "space"
  /** stands in a door */
  | "door"
  /** the floor does not reach it: the column stops below (a set-back) — fine */
  | "ends"
  /** it is on an upper floor but a floor below does not reach it: a planted column on a transfer beam */
  | "planted";

export interface FloorColumnCheck {
  /** index of the floor in the list */
  floor: number;
  title: string;
  /** null: the plan could not be laid over the design floor with confidence */
  check: GroundCheck | null;
  /** how many storeys of the building it stands for (a basement: none); absent: not known */
  storeys?: number;
  problems: { id: string; issue: ColumnIssue }[];
}

export interface ColumnsThroughFloors {
  floors: FloorColumnCheck[];
  /** columns that start in mid-air: need a transfer beam designed by the engineer */
  planted: string[];
  /** columns standing in a room or a door on some floor */
  conflicts: string[];
  /** floors that could not be checked */
  unchecked: string[];
}

/** A floor whose drawn columns are not the model's: drawn there and missing, or standing there and not drawn. */
export interface FloorColumnsDiffer { title: string; /** drawn on the floor's plan, and no column of the model there */ missing: Pt[]; /** in the model on this floor, and not drawn on its plan */ undrawn: string[] }
/**
 * Each floor's own drawn columns against the ones the model stands on it. Said, never applied: a column the architect
 * moved, dropped or added between two plans is his mistake or his intention, and only he knows which.
 */
export function columnsAgainstPlans(layout: Layout, floors: FloorColumnCheck[]): FloorColumnsDiffer[] {
  const SAME = 350;
  return floors.flatMap((f) => {
    const c = f.check, drawn = c?.drawn;
    // (only where the plan draws the building's columns: many plans leave them out altogether)
    if (!c || !drawn || c.method !== "columns" || drawn.length < 4 || c.matched < 0.6 * Math.min(drawn.length, layout.columns.length)) return [];
    // (a post under the rooms on the roof stands on none of these floors)
    const at = new Map(layout.columns.filter((k) => !k.roofPost).map((k) => [k.id, k.at])), here = c.columns.filter((k) => k.status !== "outside" && at.has(k.id)).map((k) => ({ id: k.id, at: at.get(k.id)! }));
    const near = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) <= SAME;
    const undrawn = here.filter((k) => !drawn.some((p) => near(p, k.at))).map((k) => k.id), missing = drawn.filter((p) => !here.some((k) => near(p, k.at)));
    return undrawn.length || missing.length ? [{ title: f.title, missing, undrawn }] : [];
  });
}

const present = (s: GroundStatus | undefined) => s !== undefined && s !== "outside";

/**
 * The design floor's columns on every other floor of the building.
 * `floors`: bottom to top, with the drawing of each one that differs from the
 * design floor (floors that are the same as it need no check: pass `same`).
 */
export function columnsThroughFloors(
  layout: Layout,
  designWalls: Wall[],
  floors: { title: string; drawing: ParsedDrawing | null; same: boolean }[],
  /** the plot's boundary wall, read on the design floor's plan: every plan draws it, and it is no wall of any floor (P-235) */
  site?: Pick<SiteInputs, "outer" | "inner">,
): ColumnsThroughFloors {
  const checks = floors.map((f) => {
    if (f.same || !f.drawing) return null;
    const c = checkGroundFloor(f.drawing, layout, designWalls);
    if (!c || !site) return c;
    const bare = withoutPlotWall(c.drawing, site);
    return bare.segments.length === c.drawing.segments.length ? c : checkGroundFloor(bare, layout, designWalls) ?? c;
  });
  // status of each column on each floor; on the design floor (and its twins) every column is there
  const status = (k: number, id: string): GroundStatus | undefined =>
    floors[k].same ? "column" : checks[k]?.columns.find((c) => c.id === id)?.status;

  const planted = new Set<string>(), conflicts = new Set<string>();
  const out: FloorColumnCheck[] = floors.map((f, k) => ({ floor: k, title: f.title, check: checks[k], problems: [] }));
  for (const c of layout.columns) {
    // the highest floor where the column is known to stand
    let top = -1;
    for (let k = 0; k < floors.length; k++) if (present(status(k, c.id))) top = k;
    for (let k = 0; k < floors.length; k++) {
      const s = status(k, c.id);
      if (s === undefined) continue; // that floor could not be checked
      if (s === "space" || s === "door") {
        out[k].problems.push({ id: c.id, issue: s });
        conflicts.add(c.id);
      } else if (s === "outside") {
        if (k < top) {
          out[k].problems.push({ id: c.id, issue: "planted" });
          planted.add(c.id);
        } else out[k].problems.push({ id: c.id, issue: "ends" });
      }
    }
  }
  return {
    floors: out,
    planted: [...planted],
    conflicts: [...conflicts],
    unchecked: floors.filter((f, k) => !f.same && !checks[k]).map((f) => f.title),
  };
}
