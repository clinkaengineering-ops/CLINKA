// A building outside the simple earthquake method's limits is designed for its modes too (ECP 201-2012 §8-7-3-3, AN-04)
import { describe, expect, it } from "vitest";
import { analyzeModel, buildModel } from "./buildingModel";
import { designStructure } from "./design";
import { detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, ParsedDrawing } from "./types";

const plan = (lines: [number, number, number, number][]): ParsedDrawing => {
  const segments = lines.flatMap(([x1, y1, x2, y2]) => [-125, 125].map((o) => (x1 === x2 ? { a: { x: x1 + o, y: y1 }, b: { x: x2 + o, y: y2 }, layer: "WALL" } : { a: { x: x1, y: y1 + o }, b: { x: x2, y: y2 + o }, layer: "WALL" })));
  return { segments, arcs: [], texts: [], layers: ["WALL"], unitScale: 1, unitSource: "content", bounds: { min: { x: 0, y: 0 }, max: { x: 14000, y: 10000 } } } as unknown as ParsedDrawing;
};
const inputs = { ...TEST_INPUTS, buildingType: "residential", system: "solid", floors: 5, seismicZone: "3", spectrum: 1 } as unknown as DesignInputs;
const of = (lines: [number, number, number, number][], more: Partial<DesignInputs> = {}) => {
  const i = { ...inputs, ...more }, layout = proposeLayout(detectWalls(plan(lines)), [], i), design = designStructure(layout, i), model = buildModel(layout, design, i);
  return { design, model, res: analyzeModel(model) };
};
const L = of([[0, 0, 14000, 0], [0, 5000, 14000, 5000], [0, 10000, 9000, 10000], [0, 0, 0, 10000], [4500, 0, 4500, 10000], [9000, 0, 9000, 10000], [14000, 0, 14000, 5000]]);
const box = of([[0, 0, 13500, 0], [0, 5000, 13500, 5000], [0, 10000, 13500, 10000], [0, 0, 0, 10000], [4500, 0, 4500, 10000], [9000, 0, 9000, 10000], [13500, 0, 13500, 10000]]);

describe("AN-04: the modes of a building that is not regular", () => {
  it("AN-04: an L-shaped building's members carry no less than its modes give them, and no less than the simple method", () => {
    expect(L.design.lateral!.reasons).toContain("plan-shape");
    expect(L.model.dynamic!.periods.length).toBe(15);
    expect(L.model.dynamic!.scale.x).toBeGreaterThanOrEqual(1);
    const plain = analyzeModel({ ...L.model, dynamicAsked: undefined });
    let raised = 0;
    for (const p of ["EQX", "EQY"] as const) L.res.byPattern[p].ends.forEach((e, k) => [...e.i, ...e.j].forEach((v, d) => {
      const s = [...plain.byPattern[p].ends[k].i, ...plain.byPattern[p].ends[k].j][d];
      expect(Math.abs(v)).toBeGreaterThanOrEqual(Math.abs(s) - 1e-9);
      if (Math.abs(s) > 1) expect(Math.sign(v)).toBe(Math.sign(s));
      if (Math.abs(v) > Math.abs(s) + 1) raised++;
    }));
    expect(raised).toBeGreaterThan(0);
    // gravity and wind are as they were
    expect(L.res.byPattern.DEAD.ends).toEqual(plain.byPattern.DEAD.ends);
    expect(L.res.byPattern.WX.ends).toEqual(plain.byPattern.WX.ends);
  });
  it("a regular building is left to the simple method, and so is one with no earthquake", () => {
    expect(box.design.lateral!.reasons).toEqual([]);
    expect([box.model.dynamicAsked, box.model.dynamic]).toEqual([undefined, undefined]);
  });
});