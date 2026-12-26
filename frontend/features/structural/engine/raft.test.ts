import { describe, expect, it } from "vitest";
import { designFootings, designRaft, rectUnion } from "./footings";
import { TEST_INPUTS } from "./testInputs";
import type { DesignResult, Layout } from "./types";

/** A building on a grid: `inside[i][j]` cells, a 300×600 column at every grid node that touches a cell. */
function building(xs: number[], ys: number[], inside: boolean[][], pu: number) {
  const columns: Layout["columns"] = [];
  for (let i = 0; i < xs.length; i++)
    for (let j = 0; j < ys.length; j++) {
      const touches = [inside[i - 1]?.[j - 1], inside[i - 1]?.[j], inside[i]?.[j - 1], inside[i]?.[j]].some(Boolean);
      if (touches) columns.push({ id: `c${i}-${j}`, xi: i, yi: j, at: { x: xs[i], y: ys[j] } } as Layout["columns"][number]);
    }
  const layout = { grid: { x: xs.map((pos) => ({ pos })), y: ys.map((pos) => ({ pos })) }, inside, columns, beams: [] } as unknown as Layout;
  const design = { columns: columns.map((c) => ({ id: c.id, b: 300, t: 600, pu })) } as unknown as DesignResult;
  return { layout, design };
}

describe("raft", () => {
  it("hand calculation: 3 × 3 bays of 6 m, 16 columns of 5000 kN", () => {
    const g = [0, 6000, 12000, 18000];
    const { layout, design } = building(g, g, [[true, true, true], [true, true, true], [true, true, true]], 5000);
    const r = designRaft(layout, design, TEST_INPUTS);
    // raft 1 m beyond the column lines: 20 × 20 = 400 m²
    expect(r.area).toBeCloseTo(400, 6);
    // qu = 80000 / 400 = 200 kN/m²; working 1.1 × 80000 / 1.45 / 400
    expect(r.qAverage).toBeCloseTo((1.1 * 80000) / 1.45 / 400, 6);
    // a regular building with equal loads: the resultant is at the centre
    expect(r.eccentricity.factor).toBeCloseTo(1, 6);
    expect(r.qWork).toBeCloseTo(r.qAverage, 6);
    // punching (by hand, fcu 25): h 800 gives 1.40 > 1.29 N/mm², h 850 gives 1.25 ≤ 1.29
    // wide beam at 850: 200 × (3 − 0.15 − 0.77) / 0.77 = 540 ≤ 653 kN/m²
    // that is the least depth; the edge columns are loaded like the middle ones here, which bends the raft up
    // between them, and it is thickened until its meshes need no more than 0.6 % steel
    expect(r.h).toBeGreaterThanOrEqual(850);
    expect(r.h).toBeLessThanOrEqual(1000);
    expect(r.top.area).toBeLessThanOrEqual(1.15 * 0.006 * 1000 * (r.h - 80));
  });

  it("an L building: the raft follows it, not the rectangle around it", () => {
    const g = [0, 6000, 12000, 18000];
    const L = [[true, true, true], [true, false, false], [true, false, false]]; // 5 cells of 36 m²
    const { layout, design } = building(g, g, L, 2000);
    const r = designRaft(layout, design, TEST_INPUTS);
    // the L grown by 1 m: 5 × 36 + the 1 m band
    const expected = 20 * 8 + 8 * 12; // (−1…19) × (−1…7) + (−1…7) × (7…19)
    expect(r.area).toBeCloseTo(expected, 6);
    expect(r.area).toBeLessThan(0.7 * ((r.x1 - r.x0) / 1000) * ((r.y1 - r.y0) / 1000));
    // the edges outline the L: six of them
    expect(r.outline.length).toBe(6);
    expect(r.qAverage).toBeCloseTo((1.1 * design.columns.length * 2000) / 1.45 / expected, 6);
    // the edge pressure is never below the average, and tells how far the loads sit from the centre
    expect(r.qWork).toBeCloseTo(r.qAverage * r.eccentricity.factor, 6);
    expect(r.eccentricity.factor).toBeGreaterThanOrEqual(1);
  });

  it("every column stands on the raft, even one outside the floor", () => {
    const g = [0, 6000, 12000];
    const { layout, design } = building(g, g, [[true, false], [false, false]], 2000);
    layout.columns.push({ id: "far", xi: 2, yi: 2, at: { x: 12000, y: 12000 } } as Layout["columns"][number]);
    (design.columns as unknown[]).push({ id: "far", b: 300, t: 600, pu: 2000 });
    const r = designRaft(layout, design, TEST_INPUTS);
    for (const c of layout.columns) {
      expect(c.at.x - r.projection).toBeGreaterThanOrEqual(r.x0);
      expect(c.at.x + r.projection).toBeLessThanOrEqual(r.x1);
    }
    // the far column has its own square of raft: 2 × projection each side
    expect(r.area).toBeCloseTo(((6000 + 2 * r.projection) / 1000) ** 2 + ((2 * r.projection) / 1000) ** 2, 6);
  });

  it("two columns 1.2 m apart share a combined footing; the rest stay isolated (no raft)", () => {
    const xs = [0, 1200, 7200, 13200], ys = [0, 6000, 12000];
    const inside = [[true, true], [true, true], [true, true]];
    const { layout, design } = building(xs, ys, inside, 800);
    const { footings, warnings } = designFootings(layout, design, TEST_INPUTS, () => "X");
    expect(warnings).not.toContain("raft-recommended");
    const cf = footings.filter((f) => f.parts);
    expect(cf.length).toBe(3); // one per Y line: the columns at x = 0 and x = 1.2 m
    for (const f of cf) {
      expect(f.parts!.map((p) => Math.round(p.dx)).sort((a, b) => a - b)).toEqual([-600, 600]);
      const need = (1.1 * f.pWork) / TEST_INPUTS.soilBearing; // m²
      expect((f.L / 1000) * (f.B / 1000)).toBeGreaterThanOrEqual(need - 1e-9);
      expect(f.top).toBeDefined();
      expect(f.type).toMatch(/^CF\d$/);
    }
    // every column is carried exactly once
    const carried = footings.flatMap((f) => (f.parts ? f.parts.map((p) => p.id) : [f.id]));
    expect(carried.sort()).toEqual(layout.columns.map((c) => c.id).sort());
  });

  it("a light well inside the building is part of the raft", () => {
    const u = rectUnion([
      { x0: 0, y0: 0, x1: 9000, y1: 3000 },
      { x0: 0, y0: 6000, x1: 9000, y1: 9000 },
      { x0: 0, y0: 0, x1: 3000, y1: 9000 },
      { x0: 6000, y0: 0, x1: 9000, y1: 9000 },
    ]);
    expect(u.area).toBeCloseTo(81, 6); // the 3 × 3 well filled
    expect(u.edges.length).toBe(4);
  });
});
