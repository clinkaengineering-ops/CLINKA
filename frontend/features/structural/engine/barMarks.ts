// Bar marks on the sheets: every reinforcement table of the drawing set carries, for each of its elements, the
// numbers of that element's rows in the bar bending schedule (bbs.ts numbers its rows 1, 2, 3 …). The steel fixer
// goes from a beam or a footing on the sheet straight to its bars in the schedule, and back.
// The numbers are read from the schedule itself, never written twice: a table cannot name a row that is not there.
import type { BbsRow } from "./bbs";

export type MarkCell = string | { en: string; ar: string };

/** the head of the column the tables get */
export const BAR_MARK_HEAD = { en: "BBS No.", ar: "رقم التفريد" };

/** numbers as they are read on site: 3, 4, 5, 9 → "3–5, 9" */
export function markRanges(nos: number[]): string {
  const s = [...new Set(nos)].sort((a, b) => a - b), out: string[] = [];
  for (let i = 0; i < s.length; ) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j === i ? String(s[i]) : `${s[i]}–${s[j]}`);
    i = j + 1;
  }
  return out.join(", ");
}

// the schedule the sheets being drawn belong to, and the floor being drawn (its marks' prefix in the schedule)
let schedule: BbsRow[] = [];
let floor = "";

/** draws the sheets of a building with its bar schedule at hand */
export function withBarSchedule<T>(rows: BbsRow[], draw: () => T): T {
  const was = schedule, wasFloor = floor;
  schedule = rows; floor = "";
  try { return draw(); } finally { schedule = was; floor = wasFloor; }
}

/** draws one floor's sheets: `prefix` is what its marks begin with in the schedule ("" the design floor, "R-", "F1-", "BS-") */
export function onFloor<T>(prefix: string, draw: () => T): T {
  const was = floor;
  floor = prefix;
  try { return draw(); } finally { floor = was; }
}

/** what the marks of the floor being drawn begin with in the schedule */
export const floorPrefix = () => floor;

/** the schedule numbers of the rows picked, as ranges; "" when the schedule has none of them */
export function barMarks(pick: (r: BbsRow) => boolean): string {
  return markRanges(schedule.filter(pick).flatMap((r) => (r.no ? [r.no] : [])));
}

/** the numbers of a floor element's rows: its mark behind the prefix of the floor being drawn */
export const floorBarMarks = (element: BbsRow["element"], mark: string, also?: (m: string) => boolean) =>
  barMarks((r) => r.element === element && (r.mark === floor + mark || (!!also && r.mark.startsWith(floor) && also(r.mark.slice(floor.length)))));

/**
 * A bar's own number beside its label in a section — " [12]" — read from the schedule like the tables' column. Nothing
 * when the schedule has no such bar, or when its numbers are too many to stand beside a label: the table has them.
 */
export function barTag(pick: (r: BbsRow) => boolean): string {
  const m = barMarks(pick);
  return m && m.length <= 12 ? ` [${m}]` : "";
}

/** the same for bars of an element of the floor being drawn */
export const floorBarTag = (element: BbsRow["element"], mark: string, bar: string, also: (r: BbsRow) => boolean = () => true) =>
  barTag((r) => r.element === element && r.mark === floor + mark && r.bar === bar && also(r));

/** what the square brackets are, for the sheets that have them */
export const BAR_TAG_NOTE = { en: "[ ] = the bar's number in the bar bending schedule", ar: "[ ] = رقم السيخ في جدول تفريد الحديد" };

/**
 * A table with the bar marks as its last column: the other columns give up the room it needs, so the table keeps its
 * width. `marks` has one text per row of the body. With no schedule at hand the table is returned as it was.
 * `from`: the columns that give up the room (all of them when not said) — a column of long words keeps its width.
 */
export function withMarks<H>(cols: number[], head: H[], body: MarkCell[][], marks: string[], from?: number[]): [number[], (H | typeof BAR_MARK_HEAD)[], MarkCell[][]] {
  if (!schedule.length) return [cols, head, body];
  const W = cols.reduce((a, b) => a + b, 0), longest = Math.max(0, ...marks.map((m) => m.length));
  const gives = (i: number) => !from || from.includes(i), room = cols.reduce((a, c, i) => a + (gives(i) ? c : 0), 0);
  const w = Math.min(room * 0.3, Math.max(20, longest * 1.8 + 5)), k = (room - w) / room;
  return [[...cols.map((c, i) => (gives(i) ? c * k : c)), w], [...head, BAR_MARK_HEAD], body.map((r, i) => [...r, marks[i] || "—"])];
}
