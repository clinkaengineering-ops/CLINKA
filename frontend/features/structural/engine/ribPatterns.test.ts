// P-209: hourdi ribs under the live load's arrangements. One-way ribs over beams that do not bend are continuous beams of
// equal spans: every handbook gives their largest moments for a dead load on all spans and the worst arrangement of a live load.
import { describe, expect, it } from "vitest";
import { ribChecks, solveRibs, type RibFloor, type RibGrid } from "./grillage";
import { TEST_INPUTS } from "./testInputs";
import type { SlabDesign } from "./types";

const D = 8, W = 6, SPAN = 5;
/** `bays` bays of 5 m along X with their ribs along X, 8 m wide, on very stiff beams along Y */
function floor(bays: number, live = W): RibGrid {
  const X = Array.from({ length: bays + 1 }, (_, i) => i * SPAN * 1000), Y = 8000;
  return {
    panels: Array.from({ length: bays }, (_, i) => ({ panel: { id: `S${i}`, min: { x: X[i], y: 0 }, max: { x: X[i + 1], y: Y } }, slab: { id: `S${i}`, kind: "ribbed", thickness: 300, rib: { blockH: 250, dir: "X" } }, q: D + W, live }) as never),
    beams: X.map((x, i) => ({ id: `V${i}`, a: { x, y: 0 }, b: { x, y: Y }, w: 100, h: 9000, on: [] })),
    posts: X.flatMap((x) => [0, Y].map((y) => ({ at: { x, y }, kx: 0, ky: 0, held: true }))), E: 22e6, thickness: 300, openings: [],
  };
}
const solved = (g: RibGrid): RibFloor => { const f = solveRibs(g); if ("why" in f) throw new Error(f.why); return f; };
/** the largest sagging and hogging moment of a middle rib of a bay, per metre width and m² of span */
function worst(f: RibFloor, id: string) {
  const v = [...f.lines, ...(f.arranged ?? [])].filter((l) => l.panel === id && Math.abs(l.at - 4000) < 1100).flatMap((l) => l.m.map((m) => m.v / 0.5 / SPAN ** 2));
  return { pos: Math.max(...v), neg: -Math.min(...v) };
}

describe("P-209: the live load on the bays that make a rib's forces largest", () => {
  it("three equal bays: the handbook's coefficients", () => {
    const f = solved(floor(3)), end = worst(f, "S0"), middle = worst(f, "S1");
    expect(end.pos / (0.08 * D + 0.101 * W)).toBeCloseTo(1, 1);
    expect(middle.pos / (0.025 * D + 0.075 * W)).toBeCloseTo(1, 1);
    expect(end.neg / (0.1 * D + 0.117 * W)).toBeCloseTo(1, 1);
    for (const [is, was] of [[end.pos, 0.08 * D + 0.101 * W], [middle.pos, 0.025 * D + 0.075 * W], [end.neg, 0.1 * D + 0.117 * W]]) expect(Math.abs(is / was - 1)).toBeLessThan(0.03);
  });
  it("five equal bays: the handbook's coefficients", () => {
    const f = solved(floor(5)), pairs = [
      [worst(f, "S0").pos, 0.078 * D + 0.1 * W], [worst(f, "S1").pos, 0.033 * D + 0.079 * W], [worst(f, "S2").pos, 0.046 * D + 0.0855 * W],
      [worst(f, "S0").neg, 0.105 * D + 0.1196 * W], [worst(f, "S2").neg, 0.079 * D + 0.111 * W],
    ];
    for (const [is, was] of pairs) expect(Math.abs(is / was - 1)).toBeLessThan(0.04);
  });
  it("the checks take them, and a load that does not come and go has none", () => {
    const slabs = Array.from({ length: 3 }, (_, i) => ({ id: `S${i}`, kind: "ribbed", thickness: 300, bottomShort: { area: 226 }, rib: { blockH: 250, dir: "X", solidStrip: 300 } }) as unknown as SlabDesign);
    const now = ribChecks(solved(floor(3)), slabs, TEST_INPUTS), still = ribChecks(solved(floor(3, 0)), slabs, TEST_INPUTS), of = (l: typeof now) => l.find((c) => c.panel === "S1")!.pos;
    expect(solved(floor(3, 0)).arranged).toBeUndefined();
    expect(of(now)).toBeGreaterThan(1.3 * of(still));
  });
});
