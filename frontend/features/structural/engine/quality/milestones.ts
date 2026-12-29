// Where a project stands, in thirteen steps an engineer asks about one by one — read from the gates and their checks,
// never judged again. That the software finished a step is one thing; that the step was verified is another, and each
// has its own line. The last is not the software's to give.
import type { CheckVerdict, GateId, GateStatus, QualityReport } from "./types";

export const MILESTONES = [
  "interpretation", "geometry", "model", "analysis-made", "analysis-verified", "design-made", "design-checks",
  "reinforcement", "drawings-made", "drawings-consistent", "solid-3d", "review-required", "construction",
] as const;
export type MilestoneId = (typeof MILESTONES)[number];
/** required: an engineer's review is asked for; not-given: only a qualified engineer gives it, outside the software */
export type MilestoneStatus = GateStatus | "required" | "not-given";
export interface Milestone {
  id: MilestoneId;
  /** made: the step was carried out (a fact); verified: its checks hold */
  kind: "made" | "verified" | "review" | "approval";
  status: MilestoneStatus;
  /** the checks behind it that do not hold or were not made */
  open: number;
}

const ORDER: GateStatus[] = ["pass", "warn", "review", "not-validated", "blocked"];
const OF: Record<CheckVerdict, GateStatus> = { pass: "pass", warn: "warn", review: "review", fail: "blocked", "not-run": "not-validated" };

/** The thirteen steps of a project. `sheets`: how many sheets were made of the design as it is. */
export function milestones(report: QualityReport, made: { sheets: number }): Milestone[] {
  const gate = (id: GateId) => report.gates.find((g) => g.id === id), status = (id: GateId): GateStatus => gate(id)?.status ?? "not-validated";
  const worst = (...ids: GateId[]) => ids.map(status).reduce<GateStatus>((w, s) => (ORDER.indexOf(s) > ORDER.indexOf(w) ? s : w), "pass");
  const open = (...ids: GateId[]) => ids.reduce((n, id) => n + (gate(id)?.checks.filter((c) => !c.notNeeded && c.verdict !== "pass").length ?? 0), 0);
  const check = (id: string): GateStatus => { const c = report.checks.find((q) => q.id === id); return c ? OF[c.verdict] : "not-validated"; };
  const wasMade = (id: GateId): GateStatus => (gate(id)?.checks.some((c) => c.verdict !== "not-run") ? "pass" : "not-validated");
  const all = report.checks.filter((c) => !c.notNeeded && (c.verdict === "review" || c.verdict === "fail" || c.verdict === "not-run")).length;
  const verified = (id: MilestoneId, ...ids: GateId[]): Milestone => ({ id, kind: "verified", status: worst(...ids), open: open(...ids) });
  return [
    verified("interpretation", "input", "recognition"),
    verified("geometry", "geometry"),
    verified("model", "model"),
    { id: "analysis-made", kind: "made", status: check("an-made"), open: check("an-made") === "pass" ? 0 : 1 },
    verified("analysis-verified", "analysis"),
    { id: "design-made", kind: "made", status: wasMade("design"), open: 0 },
    verified("design-checks", "design"),
    verified("reinforcement", "reinforcement"),
    { id: "drawings-made", kind: "made", status: made.sheets > 0 ? "pass" : "not-validated", open: 0 },
    verified("drawings-consistent", "drawings"),
    { id: "solid-3d", kind: "verified", status: gate("drawings")?.heldBy ? "not-validated" : check("dr-volume"), open: check("dr-volume") === "pass" ? 0 : 1 },
    // a design made by software is a draft: an engineer's review is always asked for, with what is open behind it
    { id: "review-required", kind: "review", status: "required", open: all },
    // never given here, whatever the checks say and whoever pressed "approve" on the page
    { id: "construction", kind: "approval", status: "not-given", open: all },
  ];
}
