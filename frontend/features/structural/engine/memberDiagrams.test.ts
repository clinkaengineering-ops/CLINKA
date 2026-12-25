import { describe, expect, it } from "vitest";
import { analyzeSpaceFrame, type Member3, type Node3 } from "./frame3d";
import { memberDiagram, peak } from "./memberDiagrams";

const fixed = [true, true, true, true, true, true] as Node3["fix"];
const m = (i: number, j: number): Member3 => ({ i, j, E: 22e6, G: 9e6, A: 0.15, Iy: 0.0003, Iz: 0.003, J: 0.001 });

describe("force diagrams along a member, against statics by hand", () => {
  it("a beam on two supports: w L² / 8 at midspan, w L / 2 at the ends", () => {
    const r = analyzeSpaceFrame([{ x: 0, y: 0, z: 0, fix: [true, true, true, true, false, false] }, { x: 6, y: 0, z: 0, fix: [false, true, true, true, false, false] }], [m(0, 1)], { strips: new Map([[0, [{ a: 0, b: 6, wa: 20, wb: 20 }]]]) });
    const M = memberDiagram(r.ends[0], "M", false)[0].pts, V = memberDiagram(r.ends[0], "V", false)[0].pts;
    expect(M.find((p) => p.x === 3)!.v).toBeCloseTo(90, 3);
    expect(M[0].v).toBeCloseTo(0, 3);
    expect(V[0].v).toBeCloseTo(60, 3);
    expect(V.find((p) => p.x === 3)!.v).toBeCloseTo(0, 3);
    expect(V[V.length - 1].v).toBeCloseTo(-60, 3);
  });
  it("a cantilever hogs at its support under a triangular load", () => {
    const r = analyzeSpaceFrame([{ x: 0, y: 0, z: 0, fix: fixed }, { x: 3, y: 0, z: 0 }], [m(0, 1)], { strips: new Map([[0, [{ a: 0, b: 3, wa: 0, wb: 30 }]]]) });
    expect(peak(memberDiagram(r.ends[0], "M", false))).toBeCloseTo(-90, 3); // 45 kN at 2 m
    expect(peak(memberDiagram(r.ends[0], "V", false))).toBeCloseTo(45, 3);
  });
  it("a column: compression positive, and each push bends it about its own axis, nothing at its free top", () => {
    const r = analyzeSpaceFrame([{ x: 0, y: 0, z: 0, fix: fixed }, { x: 0, y: 0, z: 4 }], [m(0, 1)], { nodal: new Map([[1, [10, 5, -500, 0, 0, 0]]]) });
    const e = r.ends[0], M = memberDiagram(e, "M", true);
    expect(peak(memberDiagram(e, "N", true))).toBeCloseTo(500, 3);
    expect(M.map((l) => Math.round(Math.abs(l.pts[0].v) * 1000) / 1000).sort((a, b) => a - b)).toEqual([20, 40]);
    for (const l of M) expect(l.pts[l.pts.length - 1].v).toBeCloseTo(0, 3);
  });
});
