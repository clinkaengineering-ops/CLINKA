// The design's name on everything made from it.
import { describe, expect, it } from "vitest";
import { parseDxf } from "../dxfParser";
import { sampleVillaDxf } from "../sampleVilla";
import { detectDoors, detectWalls } from "../walls";
import { proposeLayout } from "../layout";
import { designStructure } from "../design";
import { buildDrawingSet } from "../drawings";
import { buildCalcReport } from "../codes/report";
import { TEST_INPUTS } from "../testInputs";
import { revisionOf, withRevision } from "./versions";

describe("the revision of a design", () => {
  const d = parseDxf(sampleVillaDxf()), walls = detectWalls(d), inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 2 };
  const layout = proposeLayout(walls, detectDoors(d), inputs), design = designStructure(layout, inputs), rev = revisionOf({ inputs, layout, design });
  it("P-279: the same design has the same name every time, and a design that differs has another", () => {
    expect(rev).toMatch(/^R-[0-9A-F]{8}$/);
    expect(revisionOf({ inputs, layout, design: designStructure(layout, inputs) })).toBe(rev);
    const other = { ...inputs, fcu: inputs.fcu + 5 };
    expect(revisionOf({ inputs: other, layout, design: designStructure(layout, other) })).not.toBe(rev);
    // the same data with one bar of the result changed is another design too
    const touched = { ...design, columns: design.columns.map((c, i) => (i ? c : { ...c, b: c.b + 50 })) };
    expect(revisionOf({ inputs, layout, design: touched })).not.toBe(rev);
  });
  it("P-279: every sheet carries it in its title block, the report beside its date, a table in its first row", () => {
    const meta = { project: "T", date: "2026-12-30", revision: rev }, set = buildDrawingSet(layout, design, walls, inputs, meta);
    for (const s of set.sheets) expect(s.items.some((i) => i.k === "text" && i.en === rev), s.no).toBe(true);
    // and none without one: the sheets are as they were
    const plain = buildDrawingSet(layout, design, walls, inputs, { project: "T", date: "2026-12-30" });
    expect(plain.sheets.every((s) => !s.items.some((i) => i.k === "text" && i.en === "DESIGN REVISION"))).toBe(true);
    expect(plain.sheets.length).toBe(set.sheets.length);
    expect(buildCalcReport(design, inputs, meta, { warnings: [], assumptions: [] }, "en")).toContain(rev);
    expect(withRevision("\uFEFFa,b\r\n1,2", rev, "2026-12-30")).toBe(`\uFEFFCLINKA design revision,${rev},2026-12-30\r\na,b\r\n1,2`);
    expect(withRevision("a,b", rev, "2026-12-30").split("\r\n")[0]).toBe(`CLINKA design revision,${rev},2026-12-30`);
  });
});
