// A beam between columns that are not on one line spans its real length: its moments are worked out on that length,
// not on its projection on the axis (found by the statics check on the roof of an office project).
import { expect, it } from "vitest";
import { analyzeGravityFrames } from "./frameAnalysis";
import { TEST_INPUTS } from "./testInputs";
import type { BeamDesign, Layout } from "./types";

const plan = (dy: number): Layout => {
  const a = { x: 0, y: 0 }, b = { x: 4000, y: dy };
  return {
    grid: { x: [{ name: "1", pos: 0 }, { name: "2", pos: 4000 }], y: [{ name: "A", pos: 0 }] },
    columns: [{ id: "C1", at: a, xi: 0, yi: 0 }, { id: "C2", at: b, xi: 1, yi: 0 }],
    beams: [{ id: "B1", a, b, axis: "X", line: 0, from: 0, to: 1, length: Math.hypot(4000, dy), contStart: false, contEnd: false, ...(dy ? { skew: true } : {}) }],
    slabs: [], inside: [[]],
  } as unknown as Layout;
};
const forces = (dy: number) => {
  const l = plan(dy);
  const beams = [{ id: "B1", b: 250, h: 600, wu: 30, wl: 0 }] as unknown as BeamDesign[];
  return analyzeGravityFrames(l, beams, [{ id: "C1", b: 300, t: 300 }, { id: "C2", b: 300, t: 300 }], 160, TEST_INPUTS).beams.get("B1")!;
};

it("span and support moments of a slanting beam carry wL²/8 of its real length", () => {
  const f = forces(3000); // 4 m along the axis, 5 m long
  const free = (30 * 5 * 5) / 8;
  expect(f.mPos + Math.max(f.mNegStart, f.mNegEnd)).toBeGreaterThanOrEqual(free * 0.995);
  expect(f.vu).toBeCloseTo((30 * 5) / 2, 0);
});
it("a beam on its axis is as before", () => {
  const f = forces(0);
  expect(f.vu).toBeCloseTo((30 * 4) / 2, 0);
});
