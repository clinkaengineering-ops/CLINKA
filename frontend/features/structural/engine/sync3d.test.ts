// What the plan has, the 3-D views have: the pieces of slab outside the grid at a sloped wall, and a beam under a
// sloped wall that reaches the column it ends on.
import { describe, expect, it } from "vitest";
import { concreteSolids, edgePieces } from "./solids";
import { beamRuns, designSlopedBeams } from "./slopedBeams";
import { fitBeamsToEdges } from "./slabEdges";
import { TEST_INPUTS } from "./testInputs";
import type { BuildingModel } from "./buildingModel";
import type { Beam, DesignInputs, DesignResult, Layout, Pt } from "./types";

const P = (x: number, y: number): Pt => ({ x, y });
const tri = [P(5000, 5000), P(10000, 5000), P(5000, 10000)];
const line = { a: P(10000, 5000), nx: -Math.SQRT1_2, ny: -Math.SQRT1_2 };
const layout = {
  grid: { x: [], y: [] }, inside: [], beams: [], columns: [{ id: "C1", at: P(-200, -200) }, { id: "C2", at: P(5300, 5300) }, { id: "C3", at: P(9000, 9000) }], slabs: [], warnings: [],
  edgeCells: [
    { xi: 1, yi: 1, inside: false, poly: tri, area: 12.5, cutPoly: [], cut: 12.5, panel: "S2", line },
    { xi: 0, yi: 0, inside: true, poly: tri, area: 12.5, cutPoly: tri, cut: 12.5, line },
  ],
} as unknown as Layout;
const design = {} as DesignResult;

describe("the pieces of slab outside the grid", () => {
  it("only the pieces that are real slab, with the panel that carries them", () => {
    expect(edgePieces(layout, design, undefined)).toEqual([{ panel: "S2", poly: tri }]);
  });
  it("a different floor has its own", () => {
    const d = { otherFloors: [{ layout: { ...layout, edgeCells: [] } }] } as unknown as DesignResult;
    expect(edgePieces(layout, d, 0)).toEqual([]);
  });
  it("each stands in the concrete view, at its storey's level, on its own outline", () => {
    const model = { nodes: [], members: [], panels: [], storeys: [{ z: 3, slabThickness: 160 }, { z: 6, slabThickness: 160 }] } as unknown as BuildingModel;
    const s = concreteSolids(model, [], null, [], (f) => edgePieces(layout, design, f));
    expect(s.map((x) => [x.kind, x.storey, x.label])).toEqual([["slab", 0, "S2 160 mm"], ["slab", 1, "S2 160 mm"]]);
    expect(s[0].poly).toEqual([{ x: 5, y: 5 }, { x: 10, y: 5 }, { x: 5, y: 10 }]);
  });
});

describe("a beam under a sloped wall reaches its columns", () => {
  const bare = { ...layout, edgeCells: [] } as Layout;
  it("runs on along its own line to the column just beyond each end — and no farther", () => {
    const [r] = beamRuns(bare, [{ a: P(0, 0), b: P(5000, 5000), thickness: 250 }]);
    expect(r.a.x).toBeCloseTo(-200, 3);
    expect(r.b.x).toBeCloseTo(5300, 3); // C2, not C3 more than 60 cm on
    expect(r.a.y).toBeCloseTo(r.a.x, 3); // the line itself did not turn
    expect(r.length).toBeCloseTo(5500 * Math.SQRT2, 3);
  });
  it("a column off the wall's line does not pull it", () => {
    const off = { ...bare, columns: [{ id: "C1", at: P(5800, 4800) }] } as unknown as Layout;
    expect(beamRuns(off, [{ a: P(0, 0), b: P(5000, 5000), thickness: 250 }])[0].b.x).toBeCloseTo(5000, 3);
  });
});

// The grid ends a beam at an axis; the building ends at the wall. Found on a mosque: four beams on each floor hung in
// the air at the sloped walls, past them or short of them.
describe("a grid beam meeting a sloped edge", () => {
  const inputs = { ...TEST_INPUTS, floors: 2, system: "solid" } as DesignInputs;
  const beam = (id: string, axis: "X" | "Y", line: number, from: number, to: number, a: Pt, b: Pt): Beam => ({ id, axis, line, from, to, a, b, length: Math.hypot(b.x - a.x, b.y - a.y), carriesWall: false, wallThickness: 0, contStart: false, contEnd: false });
  const slab = { id: "S1", xi: 0, yi: 0, xi2: 2, yi2: 2, min: P(0, 0), max: P(10000, 10000), poly: [P(0, 0), P(10000, 0), P(0, 10000)], cont: { left: false, right: false, bottom: false, top: false } };
  const grid = { x: [0, 5000, 10000].map((pos, k) => ({ id: `${k}`, pos })), y: [0, 5000, 10000].map((pos, k) => ({ id: `${k}`, pos })) };
  // the sloped edge from (10, 0) to (0, 10), a column at each end
  const run = { a: P(10000, 0), b: P(0, 10000) };
  const cols = [{ id: "C1", at: P(3000, 0) }, { id: "C2", at: P(10000, 0) }, { id: "C3", at: P(0, 10000) }];
  const L = (beams: Beam[], columns = cols) => ({ grid, inside: [[true, true], [true, true]], columns, beams, slabs: [slab], warnings: [], edgeCells: [] }) as unknown as Layout;

  it("one that runs past it is cut back to it, and rests there", () => {
    const f = fitBeamsToEdges(L([beam("B1", "Y", 1, 0, 2, P(3000, 0), P(3000, 10000))]), [run]);
    expect(f.fitted).toEqual(["B1"]);
    expect(f.beams[0].b.y).toBeCloseTo(7005, 0);
    expect(f.beams[0].onSloped).toEqual({ b: "rests" });
  });
  it("one that stops just short of it is run on to it", () => {
    const f = fitBeamsToEdges(L([beam("B1", "Y", 1, 0, 2, P(3000, 0), P(3000, 6200))]), [run]);
    expect(f.beams[0].b.y).toBeCloseTo(7005, 0);
  });
  it("where the sloped beam ends with no column, the grid beam holds it: a bracket", () => {
    const f = fitBeamsToEdges(L([beam("B1", "Y", 1, 0, 2, P(3000, 0), P(3000, 9000))]), [{ a: P(10000, 0), b: P(2900, 7100) }]);
    expect(f.beams[0].onSloped).toEqual({ b: "holds" });
  });
  it("a beam between two columns is not touched, nor one the engineer switched on", () => {
    const b = beam("B1", "X", 0, 0, 2, P(3000, 0), P(10000, 0)), own = beam("B2", "Y", 1, 0, 2, P(3000, 0), P(3000, 10000));
    const f = fitBeamsToEdges(L([b, own]), [run], { "Y:1,0": true });
    expect(f.beams).toEqual([b, own]);
  });
  it("a line that touches the floor with one end only is not its wall: no beam", () => {
    expect(designSlopedBeams(L([]), 150, inputs, [{ a: P(9800, 9800), b: P(17000, 17000), thickness: 120 }])).toEqual([]);
  });
  it("a beam resting on the sloped beam loads it and is no support of it", () => {
    const off = [{ a: run.a, b: run.b, thickness: 250 }];
    const bare = designSlopedBeams(L([]), 150, inputs, off)[0];
    const fit = L(fitBeamsToEdges(L([beam("B1", "Y", 1, 0, 2, P(3000, 0), P(3000, 10000))]), [run]).beams);
    const with1 = designSlopedBeams(fit, 150, inputs, off)[0];
    expect(with1.carries?.map((c) => c.ref)).toEqual(["B1"]);
    expect(with1.supports.some((s) => s.ref === "B1")).toBe(false);
    expect(with1.wu).toBeGreaterThan(bare.wu);
  });
});
