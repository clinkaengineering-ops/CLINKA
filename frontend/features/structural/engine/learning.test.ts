import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { MIN_RECORDS, buildLearningRecord, learningRecordProblem, placeKind, summarizeLearning, type LearningRecord } from "./learning";
import type { Wall } from "./types";

const d = parseDxf(sampleVillaDxf());
const walls = detectWalls(d);
const proposed = proposeLayout(walls, detectDoors(d), TEST_INPUTS);
const design = designStructure(proposed, TEST_INPUTS);

describe("learning from the engineers' edits", () => {
  it("a record holds numbers and classes only — no coordinates, no names", () => {
    // the engineer removes one column
    const final = { ...proposed, columns: proposed.columns.slice(1) };
    const r = buildLearningRecord({ proposed, final, design, inputs: TEST_INPUTS, walls, colMode: "axes" });
    expect(learningRecordProblem(r)).toBeNull();
    expect(r.proposed.columns - r.final.columns).toBe(1);
    expect(Object.values(r.columns.removed).reduce((s, n) => s + (n ?? 0), 0)).toBe(1);
    const text = JSON.stringify(r);
    // no plan coordinates (mm values of the plan) and no column names
    expect(text).not.toMatch(/"x":|"y":|"at":/);
    expect(text).not.toMatch(/"C\d+"/);
  });

  it("places are classified like the column study", () => {
    const H = (y: number, x0: number, x1: number): Wall => ({ a: { x: x0, y }, b: { x: x1, y }, thickness: 250, orientation: "H" });
    const V = (x: number, y0: number, y1: number): Wall => ({ a: { x, y: y0 }, b: { x, y: y1 }, thickness: 250, orientation: "V" });
    const w = [H(0, 0, 10000), H(8000, 0, 10000), V(0, 0, 8000), V(10000, 0, 8000), V(5000, 0, 8000), H(4000, 0, 5000)];
    expect(placeKind({ x: 0, y: 0 }, w)).toBe("outline-corner");
    expect(placeKind({ x: 5000, y: 0 }, w)).toBe("outline-T");
    expect(placeKind({ x: 5000, y: 4000 }, w)).toBe("inner-T");
    expect(placeKind({ x: 7500, y: 4000 }, w)).toBe("free");
  });

  it("no suggestion before enough designs, then the evidence behind each", () => {
    const rec = (removedInnerEnd: number): LearningRecord => ({
      v: 1, profile: "EG", buildingType: "residential", floors: 5, system: "solid", colMode: "walls", planArea: 200,
      proposed: { columns: 30, beams: 40, axesX: 5, axesY: 7 },
      final: { columns: 30 - removedInnerEnd, beams: 40, axesX: 5, axesY: 7 },
      columns: { added: {}, removed: { "inner-end": removedInnerEnd }, kept: { "inner-end": 4 - removedInnerEnd, "outline-corner": 26 } },
      design: { slabT: 15, colSections: [], beamMaxDepth: 60, warnings: [] },
    });
    expect(summarizeLearning([rec(2), rec(2)]).suggestions).toEqual([]);
    const s = summarizeLearning(Array.from({ length: MIN_RECORDS }, () => rec(2)));
    const place = s.suggestions.find((q) => q.topic === "column-place");
    expect(place?.ar).toContain("inner-end");
    expect(place?.evidence).toContain("40 removed of 80 proposed");
  });

  it("a bad or oversized record is refused", () => {
    expect(learningRecordProblem(null)).toBe("not an object");
    expect(learningRecordProblem({ v: 1, profile: "EG", buildingType: "x".repeat(50), system: "solid", colMode: "a", floors: 1, planArea: 1 })).toBe("buildingType");
  });
});
