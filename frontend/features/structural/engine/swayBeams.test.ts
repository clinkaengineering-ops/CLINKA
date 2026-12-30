// A building whose sway multiplies the earthquake: its beams carry the larger moments too, as its columns do (design.ts).
import { describe, expect, it } from "vitest";
import { analyzeModel, buildModel, compareWithDesign } from "./buildingModel";
import { designStructure } from "./design";
import { TEST_INPUTS } from "./testInputs";
import type { Layout } from "./types";

/** a regular building: bays dx by dy (mm), a column at every crossing */
function regular(dx: number[], dy: number[]): Layout {
  const along = (a: number[]) => a.reduce((s, v) => [...s, s[s.length - 1] + v], [0]);
  const xs = along(dx), ys = along(dy), nx = dx.length, ny = dy.length;
  const columns: unknown[] = [], slabs: unknown[] = [], beams: unknown[] = [];
  const beam = { carriesWall: false, wallThickness: 0 };
  xs.forEach((px, i) => ys.forEach((py, j) => {
    columns.push({ id: `C${i}${j}`, xi: i, yi: j, at: { x: px, y: py }, inRoom: false });
    if (i < nx) beams.push({ ...beam, id: `BX${i}${j}`, a: { x: px, y: py }, b: { x: xs[i + 1], y: py }, axis: "X", line: j, from: i, to: i + 1, length: dx[i], contStart: i > 0, contEnd: i < nx - 1 });
    if (j < ny) beams.push({ ...beam, id: `BY${i}${j}`, a: { x: px, y: py }, b: { x: px, y: ys[j + 1] }, axis: "Y", line: i, from: j, to: j + 1, length: dy[j], contStart: j > 0, contEnd: j < ny - 1 });
    if (i < nx && j < ny) slabs.push({ id: `P${i}${j}`, xi: i, yi: j, xi2: i + 1, yi2: j + 1, min: { x: px, y: py }, max: { x: xs[i + 1], y: ys[j + 1] }, cont: { left: i > 0, right: i < nx - 1, bottom: j > 0, top: j < ny - 1 } });
  }));
  return {
    grid: { x: xs.map((pos, i) => ({ id: `${i + 1}`, axis: "X", pos })), y: ys.map((pos, i) => ({ id: "ABCDEFGH"[i], axis: "Y", pos })) },
    inside: dx.map(() => dy.map(() => true)), columns, beams, slabs, warnings: [],
  } as unknown as Layout;
}

// (eight floors where the earthquake is least: since P-298, P-300 and P-313 the columns of others are stiff enough to need no factor)
const inputs = { ...TEST_INPUTS, system: "hourdi" as const, floors: 8, seismicZone: 1 as const };

describe("P-189: the sway's factor on the earthquake reaches the beams", () => {
  for (const dx of [[5000, 1000, 5000], [6000, 1200, 6000], [5000, 4000, 5000]])
    it(`P-189: no beam is short of the multiplied earthquake (bays ${dx.join(" + ")})`, () => {
      const layout = regular(dx, [5000, 5000]), d = designStructure(layout, inputs), so = d.lateral?.secondOrder;
      expect(Math.max(so?.x ?? 1, so?.y ?? 1)).toBeGreaterThan(1.1); // the case this is about
      // the final design in a model made afresh, with the factor in its combinations (0.84–0.86 before)
      const c = compareWithDesign(analyzeModel(buildModel(layout, d, inputs)), d);
      for (const k of ["columns", "beamsPos", "beamsNeg", "beamsShear"] as const)
        for (const x of c[k]) expect(x.ratio, `${k} ${x.id} ${x.design}/${x.model}`).toBeGreaterThanOrEqual(0.95);
      // and what the design says of itself is of this design, not of the one before the factor
      const said = d.model3d!.after, min = (l: { ratio: number }[]) => Math.min(...l.map((x) => x.ratio));
      expect(said.beamsPos.min).toBeCloseTo(min(c.beamsPos), 2);
      expect(said.beamsNeg.min).toBeCloseTo(min(c.beamsNeg), 2);
      // the factor given covers the sway of the final sections
      const s = d.model3d!.stability!;
      for (const [k, th] of [["x", "thetaX"], ["y", "thetaY"]] as const) {
        const theta = Math.max(...s.storeys.map((q) => q[th]));
        if (theta > s.limits.ignore) expect(so![k]).toBeGreaterThanOrEqual(Math.round((1 / (1 - theta)) * 100) / 100);
      }
    });
});
