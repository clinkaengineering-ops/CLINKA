// The thirteen steps of a project: each read from its own checks, none taken for another.
import { describe, expect, it } from "vitest";
import { parseDxf } from "../dxfParser";
import { sampleVillaDxf } from "../sampleVilla";
import { detectDoors, detectWalls } from "../walls";
import { proposeLayout } from "../layout";
import { designStructure } from "../design";
import { buildDrawingSet } from "../drawings";
import { TEST_INPUTS } from "../testInputs";
import { overallStatus, runGates } from "./gates";
import { MILESTONES, milestones } from "./milestones";
import { runQuality } from "./run";
import { GATES, type CheckVerdict, type GateId, type QualityCheck, type QualityReport } from "./types";

const check = (id: string, gate: GateId, verdict: CheckVerdict): QualityCheck => ({ id, gate, verdict, title: { en: id, ar: id }, detail: "", elements: [], at: [], floor: 0, by: "independent" });
/** a report with one check in every stage, all passing but those named */
const report = (but: Record<string, CheckVerdict> = {}): QualityReport => {
  const checks = [...GATES.map((g) => check(`${g}-1`, g, "pass")), check("an-made", "analysis", "pass"), check("dr-volume", "drawings", "pass")].map((c) => (but[c.id] ? { ...c, verdict: but[c.id] } : c));
  const gates = runGates(checks);
  return { gates, checks, overall: overallStatus(gates), ms: 0 };
};
const of = (r: QualityReport, sheets = 30) => Object.fromEntries(milestones(r, { sheets }).map((m) => [m.id, m.status]));

describe("the thirteen steps of a project", () => {
  it("every step is there once, in order", () => {
    expect(milestones(report(), { sheets: 1 }).map((m) => m.id)).toEqual([...MILESTONES]);
    expect(MILESTONES).toHaveLength(13);
  });
  it("with every check holding, eleven steps hold, a review is still asked for and construction is not approved", () => {
    const m = of(report());
    for (const id of MILESTONES.slice(0, 11)) expect(m[id], id).toBe("pass");
    expect(m["review-required"]).toBe("required");
    expect(m.construction).toBe("not-given");
  });
  it("an analysis that was made but does not hold is made, and not verified: the two are not one", () => {
    const m = of(report({ "analysis-1": "fail" }));
    expect(m["analysis-made"]).toBe("pass");
    expect(m["analysis-verified"]).toBe("blocked");
    // what is made from it is not validated, however well it does by itself — and is not shown as holding
    for (const id of ["design-checks", "reinforcement", "drawings-consistent", "solid-3d"]) expect(m[id], id).toBe("not-validated");
    // the sheets exist all the same: that they were made is a fact
    expect(m["drawings-made"]).toBe("pass");
    expect(m["design-made"]).toBe("pass");
  });
  it("a step not carried out is not shown as done", () => {
    expect(of(report({ "an-made": "not-run" }))["analysis-made"]).toBe("not-validated");
    expect(of(report({ "design-1": "not-run" }))["design-made"]).toBe("not-validated");
    expect(of(report(), 0)["drawings-made"]).toBe("not-validated");
    expect(of(report({ "dr-volume": "fail" }))["solid-3d"]).toBe("blocked");
    expect(of(report({ "recognition-1": "review" })).interpretation).toBe("review");
  });
  it("what is open is counted behind the review, and no check gives the approval for construction", () => {
    const r = report({ "design-1": "review", "reinforcement-1": "not-run" }), m = milestones(r, { sheets: 5 });
    expect(m.find((q) => q.id === "review-required")!.open).toBe(2);
    expect(m.find((q) => q.id === "design-checks")!.open).toBe(1);
    // the engineer's approval on the page is a check of the review stage: it does not approve construction
    const approved = report({ "review-1": "pass" });
    expect(of(approved).construction).toBe("not-given");
  });
  it("a real design: thirteen steps, and never an approval for construction", () => {
    const d = parseDxf(sampleVillaDxf()), walls = detectWalls(d), inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 2 };
    const layout = proposeLayout(walls, detectDoors(d), inputs), design = designStructure(layout, inputs), set = buildDrawingSet(layout, design, walls, inputs, { project: "T", date: "-" });
    const run = runQuality({ layout, design, inputs, set, read: { drawing: d, walls, doors: detectDoors(d), archColumns: [], traced: false }, doubt: null, stale: false, approved: true } as never);
    const m = milestones(run.report, { sheets: set.sheets.length });
    expect(m).toHaveLength(13);
    expect(m.find((q) => q.id === "drawings-made")!.status).toBe("pass");
    expect(m.find((q) => q.id === "analysis-made")!.status).toBe("pass");
    expect(m.find((q) => q.id === "review-required")!.status).toBe("required");
    expect(m.find((q) => q.id === "construction")!.status).toBe("not-given");
  });
});
