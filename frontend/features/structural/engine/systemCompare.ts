// Which floor system suits this building: not a rule of spans, but the whole building designed with each system —
// slabs, beams, columns, earthquake and foundations — and measured. The platform keeps no prices: they differ by
// place and by month, so the engineer gives them. Without them a system is proposed only when no price could change
// the answer: it needs no more of anything than every other system whose checks hold.
import type { DesignInputs, SlabSystem } from "./types";
import type { LayoutEdits } from "./edits";
import type { LayoutOptions } from "./layout";
import { MissingDataError } from "./codes/basis";
import { designWhole, type BuildingPlans, type WholeDesign } from "./wholeBuilding";
import { runQuality } from "./quality/run";
import type { QualityCheck } from "./quality/types";

export const COMPARED: readonly SlabSystem[] = ["auto", "solid", "hourdi", "hidden", "flat"];

/** what is paid for: m³ of reinforced concrete, tonnes of steel, m² of formwork, hollow blocks */
export interface Amounts { rc: number; steel: number; formwork: number; blocks: number }
export type Prices = Partial<Record<keyof Amounts, number>>;

export interface SystemResult extends Amounts {
  system: SlabSystem;
  /** false: it could not be designed at all */
  made: boolean;
  /** the checks of the analysis, the design and the steel that do not hold */
  fails: { id: string; title: { en: string; ar: string }; /** its figures, as the quality report writes them */ detail: string; elements: string[] }[];
}

/** A failure of the structure, not of how the drawing was read or how a sheet looks: those are the same in every system. */
const structural = (c: QualityCheck) => c.verdict === "fail" && (c.gate === "analysis" || c.gate === "design" || c.gate === "reinforcement");

const nothing = (system: SlabSystem): SystemResult => ({ system, made: false, rc: 0, steel: 0, formwork: 0, blocks: 0, fails: [] });

/** What one designed building needs, and which of its checks do not hold. */
export function measure(system: SlabSystem, w: WholeDesign, p: BuildingPlans, inputs: DesignInputs): SystemResult {
  const q = w.set.quantities;
  const run = runQuality({
    layout: w.layout, design: w.design, inputs, set: w.set, bbs: w.bbs,
    read: { drawing: p.loaded.drawing, walls: p.loaded.walls, doors: p.loaded.doors, archColumns: p.loaded.archColumns, traced: false },
    openAsks: 0, openNotices: 0, doubt: null, stale: false, approved: false,
  });
  const fails: SystemResult["fails"] = run.report.checks.filter(structural).map((c) => ({ id: c.id, title: c.title, detail: c.detail, elements: c.elements }));
  // the design's own check lets the soil's pressure pass by 2 %: not enough to propose a system over another that is within it
  const soil = w.set.raft?.qWork ?? 0, over = run.report.checks.find((c) => c.id === "ds-soil");
  if (over && !w.set.piles && soil > inputs.soilBearing && !fails.some((f) => f.id === over.id)) fails.push({ id: over.id, title: over.title, detail: over.detail, elements: over.elements });
  return { system, made: true, rc: q.rc, steel: w.bbs.totalKg / 1000, formwork: q.formwork, blocks: q.blocks, fails };
}

/** The building designed with one system. The engineer's choices for single slabs are left out: each system is taken whole. */
export function trySystem(p: BuildingPlans, edits: LayoutEdits, opts: LayoutOptions, given: DesignInputs, system: SlabSystem): SystemResult {
  const inputs = { ...given, system };
  try {
    const w = designWhole(p, { ...edits, systems: {} }, opts, inputs);
    return w ? measure(system, w, p, inputs) : nothing(system);
  } catch (e) {
    if (e instanceof MissingDataError) return nothing(system);
    throw e;
  }
}

const KEYS = ["rc", "steel", "formwork", "blocks"] as const;

/** the cost, when every item this system uses has a price; null otherwise */
export function costOf(r: Amounts, prices: Prices): number | null {
  let sum = 0;
  for (const k of KEYS) {
    if (!r[k]) continue;
    const v = prices[k];
    if (v === undefined || !(v > 0)) return null;
    sum += r[k] * v;
  }
  return sum;
}

export type Verdict =
  /** `by` "only": no other system's checks all hold; "cost": the cheapest at the prices given; "all": it needs no more of anything than any other */
  | { best: SlabSystem; by: "only" | "cost" | "all" }
  /** "none": no system's checks all hold; "prices": it depends on prices that were not given */
  | { best: null; why: "none" | "prices" };

/** needs no more of anything than `o` */
const noMore = (r: Amounts, o: Amounts) => KEYS.every((k) => r[k] <= o[k] + 1e-9);

/**
 * The systems some prices could make the cheapest: their checks hold, and no other sound one needs no more of
 * anything. Of two that need the same, the one named by its system stays, not "auto".
 */
export function contenders(results: SystemResult[]): SystemResult[] {
  const sound = results.filter((r) => r.made && !r.fails.length).sort((a, b) => Number(a.system === "auto") - Number(b.system === "auto"));
  return sound.filter((r, i) => !sound.some((o, j) => o !== r && noMore(o, r) && (!noMore(r, o) || j < i)));
}

/** The system to propose. One whose checks do not all hold is never proposed, however little it needs. */
export function bestSystem(results: SystemResult[], prices: Prices = {}): Verdict {
  const sound = results.filter((r) => r.made && !r.fails.length);
  if (!sound.length) return { best: null, why: "none" };
  if (sound.length === 1 && results.length > 1) return { best: sound[0].system, by: "only" };
  // (one that needs more of everything than another is never the cheapest: its price is not asked)
  const left = contenders(results);
  if (left.length === 1) return { best: left[0].system, by: "all" };
  const costs = left.map((r) => costOf(r, prices));
  if (costs.every((c): c is number => c !== null)) return { best: left[costs.indexOf(Math.min(...costs))].system, by: "cost" };
  return { best: null, why: "prices" };
}
