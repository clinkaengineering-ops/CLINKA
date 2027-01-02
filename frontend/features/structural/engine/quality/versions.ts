// The versions of a project: what each stage was made from, so that nothing old is taken for the result of now, and an
// earlier state of the engineer's work can be gone back to.
import type { DrawingSet } from "../drawings";
import type { LayoutEdits } from "../edits";
import type { DesignInputs, DesignResult, Layout, Wall } from "../types";
import { hash } from "./defects";
import type { GateStatus } from "./types";

export const STAGES = ["input", "inputs", "edits", "model", "analysis", "design", "drawings"] as const;
export type StageId = (typeof STAGES)[number];
/** what each stage is made from */
const FROM: Record<StageId, StageId[]> = { input: [], inputs: [], edits: [], model: ["input", "inputs", "edits"], analysis: ["model"], design: ["analysis"], drawings: ["design"] };

export type StageHashes = Record<StageId, string>;
export interface Version {
  project: string;
  n: number;
  at: number;
  hashes: StageHashes;
  overall: GateStatus;
  open: number;
  /** the engineer's own work, to go back to; the rest is made again from it */
  edits: LayoutEdits;
  inputs: DesignInputs;
}
/** versions kept for each project */
export const KEEP_VERSIONS = 20;

const of = (v: unknown) => hash(JSON.stringify(v) ?? "");
export function stageHashes(p: { walls: Wall[]; segments: number; inputs: DesignInputs; edits: LayoutEdits; layout: Layout; design: DesignResult; set?: DrawingSet | null }): StageHashes {
  const { design: d } = p;
  return {
    input: of([p.segments, p.walls]),
    inputs: of(p.inputs),
    edits: of(p.edits),
    model: of([p.layout.columns, p.layout.beams, p.layout.slabs, p.layout.openings]),
    analysis: of(d.model3d ? [d.model3d.equilibrium, d.model3d.comparison] : null),
    design: of([d.columns, d.beams, d.slabs, d.slopedBeams]),
    drawings: of(p.set ? [p.set.sheets.map((s) => [s.no, s.items]), p.set.quantities] : null),
  };
}

/** The rules the sheets and the schedules are made by: written anew whenever one of them changes, so that two sets that differ never have one number. */
export const RULES_VERSION = "2027.01.02";

/**
 * The name of a design: the same on every sheet, report and file made from it, and another as soon as anything that was
 * designed is not what it was (P-279: a file taken down yesterday said nothing of the design it was made from). Made from
 * the data given, the model and every part of the result; the date is beside it on the outputs, not in it.
 */
export function revisionOf(p: { inputs: DesignInputs; layout: Layout; design: DesignResult }): string {
  const d = p.design as unknown as Record<string, unknown>, part = (v: unknown) => { try { return of(v); } catch { return "-"; } };
  // (the 3D analysis is a result of the same data, and large: its checks stand for it)
  const result = Object.keys(d).sort().filter((k) => k !== "model3d" && k !== "otherFloors").map((k) => k + part(d[k]));
  const floors = (p.design.otherFloors ?? []).map((f) => [f.title, f.count, f.slabThickness, part(f.beams), part(f.slabs), part(f.cantilevers), part(f.slopedBeams)]);
  const model3d = p.design.model3d ? part([p.design.model3d.equilibrium, p.design.model3d.comparison]) : "";
  return `R-${hash([RULES_VERSION, of(p.inputs), of([p.layout.columns, p.layout.beams, p.layout.slabs, p.layout.openings]), result.join(), of(floors), model3d].join("|")).toUpperCase()}`;
}
/** A table for Excel with the design it was made from in its first row. */
export function withRevision(csv: string, revision: string, date: string): string {
  const bom = csv.startsWith("\uFEFF") ? "\uFEFF" : "";
  return `${bom}CLINKA design revision,${revision},${date}\r\n${csv.slice(bom.length)}`;
}

/** the stages that are not what they were */
export const changedStages = (a: StageHashes, b: StageHashes): StageId[] => STAGES.filter((s) => a[s] !== b[s]);
/** Everything made, directly or not, from a stage that changed: none of it may be shown as current until it is made again. */
export function invalidated(changed: StageId[]): StageId[] {
  const old = new Set<StageId>();
  for (const s of STAGES) if (FROM[s].some((f) => old.has(f) || changed.includes(f))) old.add(s); // (STAGES is in order)
  return [...old];
}

/** The list with this design on it; a design that is the last one again adds nothing. The oldest go beyond KEEP_VERSIONS. */
export function addVersion(list: Version[], v: Omit<Version, "n">): Version[] {
  const last = list[list.length - 1];
  if (last && !changedStages(last.hashes, v.hashes).length) return last.overall === v.overall && last.open === v.open ? list : [...list.slice(0, -1), { ...last, overall: v.overall, open: v.open }];
  return [...list, { ...v, n: (last?.n ?? 0) + 1 }].slice(-KEEP_VERSIONS);
}
