// P-328: the grid of a plan is the same grid wherever the plan sits on the sheet.
// Grid lines were rounded to 5 mm, and the architect's axes to 1 mm, counted from the drawing's zero: a plan moved
// by 137 mm had every line up to 2.5 mm elsewhere relative to its walls, and a wall exactly one span from the next
// was one span from it or a hair less by the last digits. Real drawings came out with one column more or less.
import { describe, expect, it } from "vitest";
import { chooseLines, clusterPositions } from "./layout";
import { findAxes } from "./axes";
import type { ParsedDrawing, Segment } from "./types";

const MOVES = [0, 1_000_000, 137.3, -61.7, -2_500_000.4, 55555.5, 2.5, 1.2];

/** wall lines of a plan at positions off every round number, with their lengths as weights */
const WALLS = [0.3, 412.8, 3712.3, 3961.1, 7424.9, 9003.2, 12850.7, 16001.4, 19333.6, 19700.2, 24111.9].map((pos, i) => ({ pos, weight: 3000 + 700 * (i % 4) }));

describe("the grid is the same wherever the plan sits (P-328)", () => {
  it("the lines chosen keep their distances from the walls when the plan is moved", () => {
    const still = chooseLines(WALLS, 2500, 6000);
    expect(still.length).toBeGreaterThan(3);
    for (const d of MOVES) {
      const there = chooseLines(WALLS.map((w) => ({ ...w, pos: w.pos + d })), 2500, 6000);
      expect(there.length, `moved ${d}`).toBe(still.length);
      there.forEach((p, i) => expect(p - d, `line ${i} moved ${d}`).toBeCloseTo(still[i], 4));
    }
  });

  it("the lines are on the 5 mm module counted from a wall of the plan", () => {
    const lines = chooseLines(WALLS.map((w) => ({ ...w, pos: w.pos + 137.3 })), 2500, 6000);
    for (const p of lines) {
      const steps = (p - (0.3 + 137.3)) / 5;
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
    }
  });

  it("a plan drawn on whole numbers keeps the grid it had", () => {
    // (walls on multiples of 5: the module counted from a wall is the module counted from zero)
    const on = [0, 250, 4000, 4250, 8000, 12000, 12250, 16500].map((pos, i) => ({ pos, weight: 4000 + 500 * (i % 3) }));
    const lines = chooseLines(on, 2500, 6000);
    for (const p of lines) expect(p % 5).toBe(0);
    expect(lines[0]).toBe(130); // the two faces at 0 and 250, weighed by their lengths, to the module: as before
  });

  it("walls exactly one span apart, as a file drawn in metres gives them, make the same grid at every place", () => {
    const m = (mm: number) => Number((mm / 1000).toFixed(5)) * 1000; // 2.5 m read as 2500.0000000000005 and the like
    const base = [0, 2500, 5000, 7500, 13500, 16000].map((v) => m(v + 40942.37));
    const still = chooseLines(base.map((pos) => ({ pos, weight: 5000 })), 2500, 6000);
    for (const d of MOVES) {
      const there = chooseLines(base.map((pos) => ({ pos: pos + d, weight: 5000 })), 2500, 6000);
      expect(there.map((p) => Math.round((p - d) * 100) / 100), `moved ${d}`).toEqual(still.map((p) => Math.round(p * 100) / 100));
    }
  });

  it("a wide bay with wall lines exactly 600 either side of its middle gets the same line at every place", () => {
    // P-329: the filler line of a bay wider than the span goes to a wall line nearer than 600 to the ideal spot.
    // Two wall lines at exactly 600 were near or not by the last digits: one drawing got three different grids at three places.
    // (several wall faces on one line, as drawn: their weighted middle carries the last digits)
    const faces: [number, number[]][] = [[0, [1620, 1620, 580, 580, 4560]], [1200, [1740]], [2400, [1620, 1620, 2940, 1500]], [3600, [1740]], [4800, [1620, 1620]], [6000, [2940, 1500]], [9600, [4800]]];
    const base = faces.flatMap(([v, ws]) => ws.map((weight) => ({ pos: v - 148498.331, weight })));
    const still = chooseLines(base, 2500, 5500);
    expect(still.map((p) => Math.round(p + 148498.331) + 0)).toEqual([0, 3000, 6000, 9600]);
    for (const d of [...MOVES, ...Array.from({ length: 400 }, (_, i) => i * 13.371 - 2000)]) {
      const there = chooseLines(base.map((w) => ({ ...w, pos: w.pos + d })), 2500, 5500);
      expect(there.map((p) => Math.round(p - d + 148498.331) + 0), `moved ${d}`).toEqual([0, 3000, 6000, 9600]);
    }
  });

  it("columns exactly one grouping distance apart share a line at every place", () => {
    // P-330: the architect's columns within 450 mm of one another share a grid line. Two rows exactly 450 apart
    // were one line or two by the last digits: real drawings got a grid line, a beam and a slab more at one place than at another.
    const rows = [57503.337, 57953.337, 61878.337, 66120.337, 66570.337, 71004.337];
    for (const reach of [Infinity, 1000]) {
      const still = clusterPositions(rows, 450, reach);
      expect(still.length, `reach ${reach}`).toBe(4);
      for (const d of [...MOVES, ...Array.from({ length: 400 }, (_, i) => i * 13.371 - 2000)]) {
        const there = clusterPositions(rows.map((v) => v + d), 450, reach);
        expect(there.map((p) => Math.round(p - d)), `moved ${d} reach ${reach}`).toEqual(still.map((p) => Math.round(p)));
      }
    }
  });
  it("the architect's axes keep their distances from one another when the plan is moved", () => {
    const xs = [100.4, 4310.9, 8725.5, 13140.2], ys = [50.6, 5275.5, 9900.1];
    const plan = (dx: number, dy: number): ParsedDrawing => {
      const segments: Segment[] = [
        ...xs.map((x) => ({ a: { x: x + dx, y: -2000 + dy }, b: { x: x + dx, y: 12000 + dy }, layer: "AXIS" })),
        ...ys.map((y) => ({ a: { x: -2000 + dx, y: y + dy }, b: { x: 15000 + dx, y: y + dy }, layer: "AXIS" })),
      ];
      return { segments, arcs: [], texts: [], layers: ["AXIS"], unitScale: 1, unitSource: "header", bounds: { min: { x: -2000 + dx, y: -2000 + dy }, max: { x: 15000 + dx, y: 12000 + dy } } };
    };
    const still = findAxes(plan(0, 0))!;
    expect(still.x.length).toBe(4);
    expect(still.y.length).toBe(3);
    for (const d of MOVES) {
      const there = findAxes(plan(d, -d))!;
      there.x.forEach((p, i) => expect(p - d, `x axis ${i} moved ${d}`).toBeCloseTo(still.x[i], 4));
      there.y.forEach((p, i) => expect(p + d, `y axis ${i} moved ${d}`).toBeCloseTo(still.y[i], 4));
    }
  });
});
