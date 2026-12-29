// What the calculation sheet says is not met reaches the quality report (P-175).
import { describe, expect, it } from "vitest";
import { buildCalcReport } from "../codes/report";
import { traceDesign } from "../codes/trace";
import type { CalcRecord } from "../codes/types";
import { designStructure } from "../design";
import { parseDxf } from "../dxfParser";
import { finishLayout, readPlan } from "../planLayout";
import { sampleVillaDxf } from "../sampleVilla";
import type { Stair } from "../stairs";
import { proposeWithSystems } from "../systemChoice";
import { TEST_INPUTS } from "../testInputs";
import type { DesignInputs, DesignResult } from "../types";
import { findings, updateDefects } from "./defects";
import { heldBy, runQuality } from "./run";

const inputs = { ...TEST_INPUTS, floors: 3 } as DesignInputs, ld = readPlan("v.dxf", "", parseDxf(sampleVillaDxf()));
const layout = finishLayout(proposeWithSystems(ld.walls, ld.doors, inputs, { edges: ld.edges, steps: ld.steps }), ld, inputs);
const flight = (x: number, treads: number) => ({ dir: "Y" as const, min: { x, y: 0 }, max: { x: x + 1200, y: treads * 280 }, treads, going: 280, width: 1200 });
const stair = (treads: number): Stair => ({ id: "ST1", flights: [flight(0, treads), flight(1300, treads)], min: { x: 0, y: 0 }, max: { x: 2500, y: treads * 280 + 1200 } });
const withStair = (treads: number) => { const l = { ...layout, stairs: [stair(treads)] }; return { layout: l, design: designStructure(l, inputs), inputs }; };
const calc = (r: ReturnType<typeof runQuality>) => r.report.checks.filter((c) => c.by === "calc" && c.id !== "calc");
const rec = (more: object): CalcRecord => ({ rule: "ECP203.columns.axial", subject: { en: "column C3", ar: "العمود C3" }, inputs: {}, output: {}, check: { demand: 2, capacity: 1, unit: "kN", ok: false, ...more } });

describe("the calculation sheet and the quality report say the same", () => {
  it("P-175: steps of 125 mm are not met on the sheet, and the design is not said to have passed", () => {
    const g = withStair(11), q = runQuality(g), bad = calc(q);
    expect(bad.map((c) => [c.verdict, c.gate, c.elements])).toEqual([["review", "design", ["ST1"]]]);
    expect(bad[0].detail).toContain("125 < 140");
    expect(["pass", "warn"]).not.toContain(q.report.gates.find((x) => x.id === "design")!.status);
    expect(findings(q).find((f) => f.source === bad[0].id)).toMatchObject({ method: "calc", severity: "major" });
  });

  it("a stair whose steps suit the storey adds nothing", () => {
    const q = runQuality(withStair(8));
    expect(calc(q)).toEqual([]);
    expect(q.report.checks.find((c) => c.id === "calc")!.verdict).toBe("pass");
  });

  it("P-175: a member too weak on the sheet blocks the design, and is written on every output", () => {
    const g = withStair(8), design = { ...g.design, records: [...g.design.records!, rec({})] } as DesignResult, q = runQuality({ ...g, design });
    expect(q.report.gates.find((x) => x.id === "design")!.status).toBe("blocked");
    expect(heldBy(q.report).some((t) => /calculation sheet/.test(t.en))).toBe(true);
  });

  it("P-249: a rule met again on the sheet is resolved in the register, and a sheet that was not made resolves nothing", () => {
    const g = withStair(8), run = (records: CalcRecord[]) => runQuality({ ...g, design: { ...g.design, records } as DesignResult }), all = g.design.records!;
    const weak = updateDefects([], run([...all, rec({})]), "p", 1), of = (d: typeof weak) => d.find((x) => x.source === "calc-ECP203.columns.axial")!;
    expect(of(weak)).toMatchObject({ status: "open", severity: "critical" });
    expect(of(updateDefects(weak, run([]), "p", 2)).status).toBe("open");
    expect(of(updateDefects(weak, run([...all, rec({})]), "p", 2)).status).toBe("open");
    const mended = updateDefects(weak, run(all), "p", 2);
    expect(of(mended).status).toBe("resolved");
    expect(of(updateDefects(mended, run([...all, rec({})]), "p", 3)).status).toBe("reappeared");
  });

  it("a design with no calculation records is not one that passed", () => {
    const g = withStair(8), q = runQuality({ ...g, design: { ...g.design, records: [] } });
    expect(q.report.checks.find((c) => c.id === "calc")!.verdict).toBe("not-run");
  });

  it("the sheet writes a riser too low as less than the least, not as more than the most", () => {
    const g = withStair(11), row = traceDesign(g.design, inputs).find((r) => r.check?.unit === "mm riser")!;
    expect(row.check).toMatchObject({ demand: 125, capacity: 140, least: true, ask: true, ok: false });
    const html = buildCalcReport(g.design, inputs, { project: "t", date: "-" } as never, { warnings: [], assumptions: [] } as never, "en");
    expect(html).toContain("✘ 125 &lt; 140 mm riser");
  });
});
