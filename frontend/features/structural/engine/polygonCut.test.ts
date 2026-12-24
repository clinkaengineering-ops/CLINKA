import { describe, expect, it } from "vitest";
import { subtractPolygon } from "./polygonCut";
import { polygonArea, polygonIssues } from "./polygon";
import type { Pt } from "./types";

const P = (...xy: number[]): Pt[] => Array.from({ length: xy.length / 2 }, (_, k) => ({ x: xy[2 * k], y: xy[2 * k + 1] }));
const sq = P(0, 0, 6000, 0, 6000, 4000, 0, 4000); // a slab 6 × 4 m: 24 m²
const m2 = (p: Pt[]) => polygonArea(p) / 1e6;
const one = (r: ReturnType<typeof subtractPolygon>) => { if (r.kind !== "pieces" || r.polys.length !== 1) throw new Error(`expected one piece, got ${JSON.stringify(r).slice(0, 120)}`); return r.polys[0]; };

describe("a piece cut out of a slab's outline", () => {
  it("a triangle off a corner, its points exactly on the outline: a five-sided slab", () => {
    // the corner at (6, 4): 2 m along one side, 1.5 m along the other
    const left = one(subtractPolygon(sq, P(4000, 4000, 6000, 2500, 6000, 4000)));
    expect(left).toHaveLength(5);
    expect(m2(left)).toBeCloseTo(24 - 1.5, 3);
    expect(polygonIssues(left)).toEqual([]);
    // the new side runs between the two points the engineer clicked
    expect(left).toEqual(expect.arrayContaining([{ x: 4000, y: 4000 }, { x: 6000, y: 2500 }]));
  });

  it("the same triangle drawn the other way round, or reaching beyond the slab: the same slab", () => {
    const a = one(subtractPolygon(sq, P(6000, 4000, 6000, 2500, 4000, 4000)));
    expect(m2(a)).toBeCloseTo(22.5, 3);
    // drawn generously past the corner
    const b = one(subtractPolygon(sq, P(4000, 4000, 6000, 2500, 7000, 2500, 7000, 5000, 4000, 5000)));
    expect(m2(b)).toBeCloseTo(22.5, 3);
  });

  it("a notch from one side, flush with it: an eight-sided slab", () => {
    const left = one(subtractPolygon(sq, P(2000, 0, 3500, 0, 3500, 1500, 2000, 1500)));
    expect(left).toHaveLength(8);
    expect(m2(left)).toBeCloseTo(24 - 2.25, 3);
    expect(polygonIssues(left)).toEqual([]);
  });

  it("a rectangle off one end: a smaller rectangle", () => {
    const left = one(subtractPolygon(sq, P(4500, 0, 6000, 0, 6000, 4000, 4500, 4000)));
    expect(left).toHaveLength(4);
    expect(m2(left)).toBeCloseTo(18, 3);
  });

  it("an irregular cut (not convex) from a corner", () => {
    // an L-shaped piece out of the corner at the origin
    const left = one(subtractPolygon(sq, P(0, 0, 3000, 0, 3000, 1000, 1000, 1000, 1000, 2500, 0, 2500)));
    expect(m2(left)).toBeCloseTo(24 - (3 + 1.5), 3);
    expect(polygonIssues(left)).toEqual([]);
  });

  it("a second cut out of what the first left", () => {
    const first = one(subtractPolygon(sq, P(4000, 4000, 6000, 2500, 6000, 4000)));
    const second = one(subtractPolygon(first, P(0, 0, 1500, 0, 0, 1500)));
    expect(m2(second)).toBeCloseTo(24 - 1.5 - 1.125, 3);
    expect(second).toHaveLength(6);
  });

  it("a cut out of a slab that is itself not a rectangle (an L)", () => {
    const L = P(0, 0, 6000, 0, 6000, 2000, 2000, 2000, 2000, 5000, 0, 5000); // 12 + 6 = 18 m²
    const left = one(subtractPolygon(L, P(5000, 0, 6000, 0, 6000, 1000)));
    expect(m2(left)).toBeCloseTo(18 - 0.5, 3);
  });
});

describe("cuts that do not leave one outline", () => {
  it("wholly inside: a hole — the outline is not changed", () => {
    expect(subtractPolygon(sq, P(2000, 1000, 3000, 1000, 3000, 2000, 2000, 2000))).toEqual({ kind: "inside" });
  });
  it("right across: two pieces", () => {
    const r = subtractPolygon(sq, P(2500, -500, 3500, -500, 3500, 4500, 2500, 4500));
    expect(r.kind).toBe("pieces");
    if (r.kind === "pieces") {
      expect(r.polys).toHaveLength(2);
      expect(r.polys.map(m2).sort()).toEqual([10, 10]);
    }
  });
  it("over all of it: nothing left", () => {
    expect(subtractPolygon(sq, P(-500, -500, 6500, -500, 6500, 4500, -500, 4500))).toEqual({ kind: "empty" });
    // exactly the slab itself
    expect(subtractPolygon(sq, sq)).toEqual({ kind: "empty" });
  });
  it("away from it, or only touching a side from outside: nothing changes", () => {
    expect(subtractPolygon(sq, P(7000, 0, 8000, 0, 8000, 1000))).toEqual({ kind: "same" });
    expect(subtractPolygon(sq, P(6000, 0, 8000, 0, 8000, 4000, 6000, 4000)).kind).toBe("same");
  });
  it("a cut that is not a polygon: nothing changes", () => {
    expect(subtractPolygon(sq, P(0, 0, 1000, 1000))).toEqual({ kind: "same" });
  });
});
