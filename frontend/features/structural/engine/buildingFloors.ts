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
import { cropToSheet, type Sheet } from "./sheets";
import { detectDoors, detectWalls, distToWall } from "./walls";
import { alignByColumns, checkGroundFloor, type GroundCheck, type GroundStatus } from "./groundCheck";
import { findArchColumns } from "./archColumns";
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
}

/** not a floor plan at all: elevations, sections, site, details, tables, other trades, structural sheets */
const NOT_A_FLOOR = /واجه|قطاع|موقع عام|لوحة الموقع|تفاصيل|تفصيل|جدول|جول|تسليح|صحي|صحى|كهرب|أحمال|احمال|أساسات|اساسات|كمر|ملاحظات|محاور|اعمد|أعمد|elevation|section|site|detail|schedule|title|reinforcement|electric|plumbing|sanitary|foundation|beam|notes|axes|grid|column|\barea\b|مساحات|المساحة|قواعد|جسر|سور|finish|تشطيب|فرش|furnitur|أثاث|اثاث/i;
const TYPICAL = /متكرر|المتكرر|نموذجي|typical|repeated|typ\.?\s*floor/i;
const BASEMENT = /بدروم|بدرون|قبو|basement/i;
const GROUND = /أرضي|ارضي|الأرضى|ارضى|ground/i;
const MEZZANINE = /ميزاني|مسروق|mezzanin/i; // "ميزاني%%168" (a coded ن) and "MEZZANINIE" are real titles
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
  for (const s of shifts) {
    const ab = overlap(a, b, s.dx, s.dy);
    if (ab <= best) continue;
    // b's walls against a, with a moved the other way
    const ba = overlap(b, a, -s.dx, -s.dy);
    best = Math.max(best, Math.min(ab, ba));
  }
  return best;
}

/** two floors with this share of common walls are built the same (a tenth of the walls differing changes the wall loads) */
export const SAME_FLOOR = 0.9;

/**
 * The floor plans of a file, bottom to top, each marked with the first floor
 * it is the same as. Sheets without a readable storey keep the file's order,
 * after the ground floor and before the roof.
 */
export function listFloors(d: ParsedDrawing, sheets: Sheet[]): FloorPlan[] {
  let cands = sheets
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => !NOT_A_FLOOR.test(s.title))
    .map(({ s, i }) => {
      const crop = cropToSheet(d, s);
      return { i, title: s.title, walls: detectWalls(crop), doors: detectDoors(crop).length, cols: findArchColumns(crop).map((c) => c.at) };
    })
    .filter((c) => c.walls.length >= 20);
  // an elevation with an unreadable title has "walls" but no door swings
  if (cands.some((c) => c.doors > 0)) cands = cands.filter((c) => c.doors > 0);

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
  return out;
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
): ColumnsThroughFloors {
  const checks = floors.map((f) => (f.same || !f.drawing ? null : checkGroundFloor(f.drawing, layout, designWalls)));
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
