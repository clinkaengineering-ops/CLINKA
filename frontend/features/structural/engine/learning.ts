// Learning from the engineers: what each engineer did to the platform's
// proposal before taking the drawings, as an anonymous record of numbers —
// no drawing, no coordinates, no names — and the analysis that turns many
// records into suggestions for the people who maintain the rules.
//
// The platform never changes its own design rules from these records: a
// suggestion is read, checked against the code and approved by a structural
// engineer before anything changes. Code values are never "learned".

import type { DesignInputs, DesignResult, Layout, Pt, Wall } from "./types";
import { wallNodes } from "./autoColumns";
import { distToWall, wallRuns } from "./walls";

export const LEARNING_VERSION = 1;

/** Where a column stands relative to the walls (the classes of the column study). */
export type PlaceKind = "outline-corner" | "outline-T" | "outline-mid" | "outline-end" | "inner-corner" | "inner-T" | "inner-cross" | "inner-mid" | "inner-end" | "free";
export const PLACE_KINDS: PlaceKind[] = ["outline-corner", "outline-T", "outline-mid", "outline-end", "inner-corner", "inner-T", "inner-cross", "inner-mid", "inner-end", "free"];

export interface LearningRecord {
  v: number;
  profile: string;
  buildingType: string;
  floors: number;
  system: string;
  /** how the columns were proposed: regular axes, following the walls, axes on the walls, the architect's */
  colMode: string;
  /** floor plan area, m², rounded to 10 m² */
  planArea: number;
  proposed: { columns: number; beams: number; axesX: number; axesY: number };
  final: { columns: number; beams: number; axesX: number; axesY: number };
  /** columns the engineer added, removed and kept, by where they stand */
  columns: { added: Partial<Record<PlaceKind, number>>; removed: Partial<Record<PlaceKind, number>>; kept: Partial<Record<PlaceKind, number>> };
  design: {
    slabT: number;
    /** column sections used, cm, with their count (largest five) */
    colSections: { b: number; t: number; n: number }[];
    beamMaxDepth: number;
    warnings: string[];
  };
}

/** The class of a point: on the outline or inside, at which kind of wall meeting. */
export function placeKind(p: Pt, walls: Wall[]): PlaceKind {
  const runs = wallRuns(walls.filter((w) => w.thickness >= 100));
  if (!runs.length) return "free";
  const nodes = wallNodes(runs, 100);
  const near = nodes.map((n) => ({ n, d: Math.hypot(n.at.x - p.x, n.at.y - p.y) })).sort((a, b) => a.d - b.d)[0];
  const inWall = runs.some((w) => distToWall(p, w) <= w.thickness / 2 + 150);
  const xs = runs.flatMap((w) => [w.a.x, w.b.x]), ys = runs.flatMap((w) => [w.a.y, w.b.y]);
  const outline = Math.abs(p.x - Math.min(...xs)) < 600 || Math.abs(p.x - Math.max(...xs)) < 600 || Math.abs(p.y - Math.min(...ys)) < 600 || Math.abs(p.y - Math.max(...ys)) < 600;
  const side = outline ? "outline" : "inner";
  if (near && near.d < 500) {
    const arms = near.n.arms.filter(Boolean).length;
    if (arms === 1) return `${side}-end` as PlaceKind;
    if (arms === 2) return near.n.arms[0] !== near.n.arms[1] ? (`${side}-corner` as PlaceKind) : (`${side}-mid` as PlaceKind);
    if (arms === 3) return `${side}-T` as PlaceKind;
    if (arms === 4) return outline ? "outline-T" : "inner-cross";
  }
  if (inWall) return `${side}-mid` as PlaceKind;
  return "free";
}

const round10 = (v: number) => Math.round(v / 10) * 10;
const count = (m: Partial<Record<PlaceKind, number>>, k: PlaceKind) => ((m[k] = (m[k] ?? 0) + 1), m);

/**
 * The record of one design: the proposal the platform made, the layout the
 * engineer kept (after his edits), and the design that came out of it.
 */
export function buildLearningRecord(o: {
  proposed: Layout; final: Layout; design: DesignResult; inputs: DesignInputs; walls: Wall[]; colMode: string;
}): LearningRecord {
  const { proposed, final, design, inputs, walls } = o;
  const xs = walls.flatMap((w) => [w.a.x, w.b.x]), ys = walls.flatMap((w) => [w.a.y, w.b.y]);
  const area = xs.length ? ((Math.max(...xs) - Math.min(...xs)) / 1000) * ((Math.max(...ys) - Math.min(...ys)) / 1000) : 0;
  const same = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) < 300;
  const added: Partial<Record<PlaceKind, number>> = {}, removed: Partial<Record<PlaceKind, number>> = {}, kept: Partial<Record<PlaceKind, number>> = {};
  for (const c of final.columns) {
    const k = placeKind(c.at, walls);
    if (proposed.columns.some((q) => same(q.at, c.at))) count(kept, k);
    else count(added, k);
  }
  for (const c of proposed.columns) if (!final.columns.some((q) => same(q.at, c.at))) count(removed, placeKind(c.at, walls));
  const sections = new Map<string, { b: number; t: number; n: number }>();
  for (const c of design.columns) {
    const key = `${c.b}×${c.t}`;
    const s = sections.get(key) ?? { b: c.b / 10, t: c.t / 10, n: 0 };
    s.n++;
    sections.set(key, s);
  }
  const stats = (l: Layout) => ({ columns: l.columns.length, beams: l.beams.length, axesX: l.grid.x.length, axesY: l.grid.y.length });
  return {
    v: LEARNING_VERSION,
    profile: inputs.profile ?? "EG",
    buildingType: inputs.buildingType ?? "residential",
    floors: inputs.floors,
    system: design.system ?? inputs.system ?? "solid",
    colMode: o.colMode,
    planArea: round10(area),
    proposed: stats(proposed),
    final: stats(final),
    columns: { added, removed, kept },
    design: {
      slabT: design.slabThickness / 10,
      colSections: [...sections.values()].sort((a, b) => b.n - a.n).slice(0, 5),
      beamMaxDepth: Math.max(0, ...design.beams.map((b) => b.h / 10)),
      // only the kind of each warning, never the element names
      warnings: [...new Set(design.warnings.map((w) => w.split(":")[0]))].slice(0, 30),
    },
  };
}

/** Fewer records than this per profile: no suggestion, only "more data needed". */
export const MIN_RECORDS = 20;

export interface LearningSuggestion {
  /** what it is about */
  topic: "column-place" | "column-count" | "edits" | "system";
  ar: string;
  en: string;
  /** the numbers behind it */
  evidence: string;
}

export interface LearningSummary {
  records: number;
  edited: number;
  byKind: { kind: PlaceKind; proposed: number; removed: number; added: number }[];
  columnRatio: number; // median final / proposed columns
  suggestions: LearningSuggestion[];
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

/**
 * Many records → what the engineers keep changing. Each suggestion carries
 * its evidence; below MIN_RECORDS records there is none.
 */
export function summarizeLearning(records: LearningRecord[]): LearningSummary {
  const recs = records.filter((r) => r.v === LEARNING_VERSION);
  const edited = recs.filter((r) => Object.keys(r.columns.added).length || Object.keys(r.columns.removed).length || r.final.axesX !== r.proposed.axesX || r.final.axesY !== r.proposed.axesY);
  const byKind = PLACE_KINDS.map((kind) => {
    const sum = (f: (r: LearningRecord) => number | undefined) => recs.reduce((s, r) => s + (f(r) ?? 0), 0);
    const kept = sum((r) => r.columns.kept[kind]), removed = sum((r) => r.columns.removed[kind]), added = sum((r) => r.columns.added[kind]);
    return { kind, proposed: kept + removed, removed, added };
  });
  const columnRatio = median(recs.filter((r) => r.proposed.columns > 0).map((r) => r.final.columns / r.proposed.columns));
  const suggestions: LearningSuggestion[] = [];
  if (recs.length >= MIN_RECORDS) {
    for (const k of byKind) {
      if (k.proposed >= 30 && k.removed / k.proposed >= 0.35)
        suggestions.push({
          topic: "column-place",
          ar: `المهندسين بيشيلوا ${Math.round((100 * k.removed) / k.proposed)}% من الأعمدة اللي المنصة بتحطها في "${k.kind}" — نقلل أولوية المكان ده.`,
          en: `Engineers remove ${Math.round((100 * k.removed) / k.proposed)}% of the columns the platform puts at "${k.kind}" — lower that place's priority.`,
          evidence: `${k.removed} removed of ${k.proposed} proposed, ${recs.length} designs`,
        });
      const totalProposed = byKind.reduce((s, q) => s + q.proposed, 0);
      if (k.added >= 20 && k.added / Math.max(1, totalProposed) >= 0.05)
        suggestions.push({
          topic: "column-place",
          ar: `المهندسين بيضيفوا أعمدة كتير في "${k.kind}" (${k.added} عمود) — نرفع أولوية المكان ده.`,
          en: `Engineers add many columns at "${k.kind}" (${k.added}) — raise that place's priority.`,
          evidence: `${k.added} added, ${totalProposed} proposed in all, ${recs.length} designs`,
        });
    }
    if (columnRatio <= 0.85 || columnRatio >= 1.15)
      suggestions.push({
        topic: "column-count",
        ar: `المهندسين بيخلّوا عدد الأعمدة ${columnRatio.toFixed(2)} من اللي المنصة بتقترحه — ${columnRatio < 1 ? "المنصة بتحط أعمدة زيادة" : "المنصة بتحط أعمدة أقل من اللازم"}.`,
        en: `Engineers keep ${columnRatio.toFixed(2)} × the proposed column count — the platform proposes ${columnRatio < 1 ? "too many" : "too few"}.`,
        evidence: `median of ${recs.length} designs`,
      });
    if (edited.length / recs.length >= 0.6)
      suggestions.push({
        topic: "edits",
        ar: `${Math.round((100 * edited.length) / recs.length)}% من المهندسين عدّلوا الأعمدة قبل التحميل — الاقتراح الأول لسه بعيد عن شغلهم.`,
        en: `${Math.round((100 * edited.length) / recs.length)}% of engineers edited the columns before downloading — the first proposal is still far from their work.`,
        evidence: `${edited.length} of ${recs.length} designs`,
      });
  }
  return { records: recs.length, edited: edited.length, byKind, columnRatio, suggestions };
}

/**
 * Checks a record before it is sent or stored: the right shape, numbers only
 * where numbers belong, and small. Returns the problem, or null when it is fine.
 */
export function learningRecordProblem(r: unknown): string | null {
  if (!r || typeof r !== "object") return "not an object";
  const o = r as Record<string, unknown>;
  if (o.v !== LEARNING_VERSION) return "version";
  for (const k of ["profile", "buildingType", "system", "colMode"]) if (typeof o[k] !== "string" || (o[k] as string).length > 40) return k;
  for (const k of ["floors", "planArea"]) if (typeof o[k] !== "number" || !Number.isFinite(o[k] as number)) return k;
  if (JSON.stringify(o).length > 16_000) return "too big";
  return null;
}
