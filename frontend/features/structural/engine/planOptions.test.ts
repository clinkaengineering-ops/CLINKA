// VR-02 (audit of January 2027): the walk over real drawings goes the page's own way from the plan to the layout, so that
// its figures are the product's. It had a way of its own, and read a plan drawn at an angle as no plan at all.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { testBlockDxf } from "./corpus/testBlock";
import { walkDrawing } from "./corpus/walkDrawing";
import { parseDxf } from "./dxfParser";
import { firstOptions, openPlan, usesArchitectsColumns } from "./planOptions";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs } from "./types";

const inputs = { ...TEST_INPUTS, floors: 4 } as DesignInputs;
const plan = openPlan("block", "", parseDxf(testBlockDxf()));
const column = (x: number) => ({ at: { x, y: 0 }, w: 250, h: 250 }) as (typeof plan.archColumns)[number];

describe("VR-02: one path from the plan to the layout", () => {
  it("a block drawn at an angle is walked as the page opens it: turned onto the axes", () => {
    const still = walkDrawing(testBlockDxf(), "block", { only: "layout" }), turned = walkDrawing(testBlockDxf({ turn: 20 }), "block", { only: "layout" });
    for (const k of ["walls", "columns", "beams", "slabs"]) expect(turned[k], k).toBe(still[k]);
  });

  it("three drawn columns, or those of a part of the building, are not taken for the building's", () => {
    const three = { ...plan, archColumns: [0, 5000, 10000].map(column) };
    const four = { ...plan, archColumns: [0, 5000, 10000, 15000].map(column), partColumns: false };
    expect(usesArchitectsColumns(three)).toBe(false);
    expect(firstOptions(three, inputs).archColumns).not.toBe(three.archColumns);
    expect(firstOptions(four, inputs).archColumns).toBe(four.archColumns);
    expect(usesArchitectsColumns({ ...four, partColumns: true })).toBe(false);
  });

  it("the checks are given what was read of the plan: none of those that compare with it is left unmade", () => {
    const row = walkDrawing(testBlockDxf(), "block"), left = String(row.notRun).split(",").filter(Boolean);
    // (one is left, and rightly: the columns from floor to floor, in a file of one plan)
    expect(left.filter((id) => /^(in|rd|geo|plan|floor)-/.test(id))).toEqual(["geo-not-0"]);
  });

  it("the page and the walk both take their options from here", () => {
    const at = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
    expect(at("../components/StructuralAssistantPage.tsx")).toContain("proposalOptions(loaded,");
    expect(at("./corpus/walkDrawing.ts")).toContain("firstOptions(loaded, inputs)");
    expect(at("./corpus/walkDrawing.ts")).toContain("designWhole(plans, NO_EDITS, options, inputs)");
    expect(at("./corpus/walkDrawing.ts")).not.toMatch(/runQuality\([^)]*as any/);
  });
});
