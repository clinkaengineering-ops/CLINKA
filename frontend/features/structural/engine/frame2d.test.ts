import { describe, expect, it } from "vitest";
import { analyzeFrame, endHogging, maxSagging, type FrameNode } from "./frame2d";

// textbook cases solved by hand
const EI = 50_000, EA = 5e6, w = 20, L = 6;
const FIXED: [boolean, boolean, boolean] = [true, true, true];
const PIN: [boolean, boolean, boolean] = [true, true, false];
const ROLLER: [boolean, boolean, boolean] = [false, true, false];

describe("plane frame, stiffness method", () => {
  it("fixed-ended beam: wL²/12 at the ends, wL²/24 at mid-span", () => {
    const r = analyzeFrame([{ x: 0, y: 0, fix: FIXED }, { x: L, y: 0, fix: FIXED }], [{ i: 0, j: 1, EI, EA, w }]);
    const e = r.members[0];
    expect(endHogging(e).i).toBeCloseTo((w * L * L) / 12, 6);
    expect(endHogging(e).j).toBeCloseTo((w * L * L) / 12, 6);
    expect(maxSagging(e)).toBeCloseTo((w * L * L) / 24, 6);
  });

  it("propped cantilever: wL²/8 at the fixed end, 9wL²/128 in the span", () => {
    const r = analyzeFrame([{ x: 0, y: 0, fix: FIXED }, { x: L, y: 0, fix: ROLLER }], [{ i: 0, j: 1, EI, EA, w }]);
    const e = r.members[0];
    expect(endHogging(e).i).toBeCloseTo((w * L * L) / 8, 6);
    expect(endHogging(e).j).toBeCloseTo(0, 6);
    expect(maxSagging(e)).toBeCloseTo((9 * w * L * L) / 128, 6);
  });

  it("two equal continuous spans: wL²/8 over the middle support, reactions 3/8 – 10/8 – 3/8 wL", () => {
    const nodes: FrameNode[] = [{ x: 0, y: 0, fix: PIN }, { x: L, y: 0, fix: ROLLER }, { x: 2 * L, y: 0, fix: ROLLER }];
    const r = analyzeFrame(nodes, [{ i: 0, j: 1, EI, EA, w }, { i: 1, j: 2, EI, EA, w }]);
    expect(endHogging(r.members[0]).j).toBeCloseTo((w * L * L) / 8, 6);
    expect(r.members[0].Vi).toBeCloseTo((3 / 8) * w * L, 6);
    expect(r.members[0].Vj + r.members[1].Vi).toBeCloseTo((10 / 8) * w * L, 6);
  });

  it("portal with fixed bases (no sway, equal EI, h = L): joint moment wL²/18", () => {
    // moment distribution: FEM wL²/12 × 4k/(4k + 2k) with the beam's symmetric stiffness 2EI/L
    const nodes: FrameNode[] = [
      { x: 0, y: 0, fix: FIXED }, { x: L, y: 0, fix: FIXED },
      { x: 0, y: L, fix: [true, false, false] }, { x: L, y: L, fix: [true, false, false] },
    ];
    const r = analyzeFrame(nodes, [{ i: 0, j: 2, EI, EA: 1e9 }, { i: 1, j: 3, EI, EA: 1e9 }, { i: 2, j: 3, EI, EA, w }]);
    expect(endHogging(r.members[2]).i).toBeCloseTo((w * L * L) / 18, 4);
    // the column takes the same moment at its top (joint equilibrium)
    expect(Math.abs(r.members[0].Mj)).toBeCloseTo((w * L * L) / 18, 4);
  });

  it("vertical equilibrium: the supports carry the whole load", () => {
    const nodes: FrameNode[] = [{ x: 0, y: 0, fix: PIN }, { x: 4, y: 0, fix: ROLLER }, { x: 11, y: 0, fix: ROLLER }];
    const r = analyzeFrame(nodes, [{ i: 0, j: 1, EI, EA, w: 10 }, { i: 1, j: 2, EI: 2 * EI, EA, w: 30 }]);
    const total = r.members.reduce((s, m) => s + m.Vi + m.Vj, 0);
    expect(total).toBeCloseTo(10 * 4 + 30 * 7, 6);
  });

  it("a mechanism is reported, not solved", () => {
    expect(() => analyzeFrame([{ x: 0, y: 0, fix: ROLLER }, { x: L, y: 0, fix: ROLLER }], [{ i: 0, j: 1, EI, EA, w }])).toThrow();
  });
});
