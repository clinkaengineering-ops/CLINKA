// A slab the engineer draws where the platform read none enters the model through the grid, so that its load has
// a path to the ground; its outline is the one drawn, and its sides on no axis are free edges.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { applySlabCuts } from "./slabCuts";
import { designStructure } from "./design";
import { buildModel } from "./buildingModel";
import { buildDrawingSet } from "./drawings";
import { concreteSolids, slabSolidArea } from "./solids";
import { checkModelsAgree } from "./modelAgreement";
import { polygonArea } from "./polygon";
import { TEST_INPUTS } from "./testInputs";
import type { FreeSlab } from "./freeSlabs";
import type { FreeBeam } from "./freeElements";
import type { DesignInputs, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
// an L-shaped building: 8 × 8 m, and a 4 × 4 m wing; the 4 × 4 m corner above the wing is outside
const ell = [
  wall(0, 0, 12000, 0), wall(12000, 0, 12000, 4000), wall(8000, 4000, 12000, 4000), wall(8000, 4000, 8000, 8000), wall(0, 8000, 8000, 8000), wall(0, 0, 0, 8000),
  wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 4000), wall(0, 4000, 8000, 4000),
];
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 2 };
const edges = ell.map(seg);
const grid = { gridX: [0, 4000, 8000, 12000], gridY: [0, 4000, 8000] };

function build(slabs: FreeSlab[] = [], freeBeams: FreeBeam[] = []) {
  const base = proposeLayout(ell, [], inputs, { edges, ...grid, ...(slabs.length ? { freeSlabs: slabs } : {}), ...(freeBeams.length ? { freeBeams } : {}) });
  const L = applySlabCuts(applySlabEdges(base, [], edges, inputs), undefined);
  const r = designStructure(L, inputs);
  const model = buildModel(L, r, inputs);
  const set = buildDrawingSet(L, r, ell, inputs, { project: "t", date: "-" });
  const solids = concreteSolids(model, set.footings, set.raft, L.openings ?? []);
  return { L, r, model, solids, agree: checkModelsAgree(L, r, model, solids) };
}
const inCorner = (s: { min: Pt; max: Pt }) => s.min.x >= 8000 && s.min.y >= 4000;
const colAt = (L: { columns: { at: Pt }[] }, x: number, y: number) => L.columns.some((c) => c.at.x === x && c.at.y === y);
const beamOn = (L: { beams: { a: Pt; b: Pt }[] }, ax: number, ay: number, bx: number, by: number) =>
  L.beams.some((b) => Math.min(b.a.x, b.b.x) <= Math.min(ax, bx) && Math.max(b.a.x, b.b.x) >= Math.max(ax, bx) && Math.min(b.a.y, b.b.y) <= Math.min(ay, by) && Math.max(b.a.y, b.b.y) >= Math.max(ay, by) && (ax === bx ? b.a.x === ax && b.b.x === ax : b.a.y === ay && b.b.y === ay));

const plain = build();
const total = (r: typeof plain.r) => r.columns.reduce((s, x) => s + (x.perFloor ?? 0), 0);

describe("nothing drawn", () => {
  it("the corner above the wing is outside: no slab, no column at its far corner", () => {
    expect(plain.L.slabs.some(inCorner)).toBe(false);
    expect(colAt(plain.L, 12000, 8000)).toBe(false);
    expect(plain.L.freeSlabs).toBeUndefined();
    expect(plain.L.forcedCells).toBeUndefined();
  });
});

describe("a rectangle drawn over the whole empty corner", () => {
  const sq: FreeSlab = { uid: "fs-1", poly: [{ x: 8000, y: 4000 }, { x: 12000, y: 4000 }, { x: 12000, y: 8000 }, { x: 8000, y: 8000 }] };
  const c = build([sq]);
  it("is a slab there, 16 m², with a column at its far corner and beams on its outer edges", () => {
    const p = c.L.slabs.find(inCorner)!;
    expect(p).toBeDefined();
    expect(((p.max.x - p.min.x) * (p.max.y - p.min.y)) / 1e6).toBe(16);
    expect(p.edgeFree).toBeUndefined();
    expect(colAt(c.L, 12000, 8000)).toBe(true);
    expect(beamOn(c.L, 12000, 4000, 12000, 8000)).toBe(true);
    expect(beamOn(c.L, 8000, 8000, 12000, 8000)).toBe(true);
    expect(c.L.forcedCells).toEqual([[2, 1]]);
    expect(c.L.warnings).toContain("free-slab:1");
  });
  it("its load reaches the columns: the building carries more than before, and balances", () => {
    expect(total(c.r)).toBeGreaterThan(total(plain.r) + 50);
    expect(Math.abs(c.r.model3d!.equilibrium - 1)).toBeLessThan(0.001);
    expect(c.r.geometry!.counts.fail).toBe(0);
    expect(c.agree.ok).toBe(true);
  });
  it("the other slabs are as they were", () => {
    for (const s of plain.L.slabs) expect(c.L.slabs.find((x) => x.min.x === s.min.x && x.min.y === s.min.y)).toMatchObject({ min: s.min, max: s.max });
  });
});

describe("a triangle drawn in the empty corner", () => {
  const tri: FreeSlab = { uid: "fs-2", poly: [{ x: 8000, y: 4000 }, { x: 12000, y: 4000 }, { x: 8000, y: 8000 }] };
  const c = build([tri]);
  const p = c.L.slabs.find(inCorner)!;
  it("is a three-sided slab of 8 m², its sloped side a free edge", () => {
    expect(p.poly).toHaveLength(3);
    expect(polygonArea(p.poly!) / 1e6).toBeCloseTo(8, 2);
    expect(p.area).toBeCloseTo(8, 2);
    expect(p.shape).toBe("triangle");
    expect(p.edgeFree?.filter(Boolean)).toHaveLength(1);
    expect(c.L.warnings).toContain(`slab-free-edge:${p.id}`);
    expect(c.L.freeSlabVoids).toHaveLength(1);
  });
  it("no column at the corner it does not reach, and no beam on the two edges it does not run along", () => {
    expect(colAt(c.L, 12000, 8000)).toBe(false);
    expect(beamOn(c.L, 12000, 4000, 12000, 8000)).toBe(false);
    expect(beamOn(c.L, 8000, 8000, 12000, 8000)).toBe(false);
    // the two edges it lies on keep their beams, and the columns at their ends stand
    expect(beamOn(c.L, 8000, 4000, 12000, 4000)).toBe(true);
    expect(beamOn(c.L, 8000, 4000, 8000, 8000)).toBe(true);
    expect(colAt(c.L, 12000, 4000)).toBe(true);
    expect(colAt(c.L, 8000, 8000)).toBe(true);
  });
  it("is designed on its own outline by plate analysis, in equilibrium; the 3-D slab is that triangle", () => {
    const d = c.r.slabs.find((s) => s.id === p.id)!;
    expect(d.plate).toBeDefined();
    expect(Math.abs(d.plate!.equilibrium - 1)).toBeLessThan(0.01);
    const solid = c.solids.find((s) => s.kind === "slab" && s.label.startsWith(`${p.id} `))!;
    expect(slabSolidArea(solid)).toBeCloseTo(8, 1);
    expect(c.agree.ok).toBe(true);
    expect(Math.abs(c.r.model3d!.equilibrium - 1)).toBeLessThan(0.001);
    expect(c.r.geometry!.counts.fail).toBe(0);
  });
  it("carries more than nothing and less than the whole corner", () => {
    const sq = build([{ uid: "fs-1", poly: [{ x: 8000, y: 4000 }, { x: 12000, y: 4000 }, { x: 12000, y: 8000 }, { x: 8000, y: 8000 }] }]);
    expect(total(c.r)).toBeGreaterThan(total(plain.r));
    expect(total(c.r)).toBeLessThan(total(sq.r));
  });
  it("a beam drawn along the sloped side holds it: no free edge", () => {
    const along: FreeBeam = { uid: "fb-1", a: { x: 12000, y: 4000 }, b: { x: 8000, y: 8000 } };
    const h = build([tri], [along]);
    expect(h.L.slabs.find(inCorner)!.edgeFree).toBeUndefined();
  });
});

describe("drawn slabs that cannot be made as drawn", () => {
  it("over slabs that are already there: nothing changes, and said", () => {
    const over: FreeSlab = { uid: "fs-3", poly: [{ x: 500, y: 500 }, { x: 3500, y: 500 }, { x: 3500, y: 3500 }, { x: 500, y: 3500 }] };
    const c = build([over]);
    expect(c.L.slabs).toEqual(plain.L.slabs);
    expect(c.L.warnings).toContain("free-slab-nothing:1");
    expect(c.L.columns).toEqual(plain.L.columns);
  });
  it("partly beyond the last axis: only the part within the axes is slab, and said — no axis is added", () => {
    const out: FreeSlab = { uid: "fs-4", poly: [{ x: 8000, y: 4000 }, { x: 14000, y: 4000 }, { x: 14000, y: 8000 }, { x: 8000, y: 8000 }] };
    const c = build([out]);
    expect(c.L.grid.x.map((g) => g.pos)).toEqual([0, 4000, 8000, 12000]);
    expect(c.L.warnings).toContain("free-slab-beyond-axes:1");
    expect(c.L.slabs.find(inCorner)!.max.x).toBe(12000);
  });
  it("an island touching no side of its cell: nothing carries it — not made, and said", () => {
    const isl: FreeSlab = { uid: "fs-5", poly: [{ x: 9000, y: 5000 }, { x: 11000, y: 5000 }, { x: 11000, y: 7000 }, { x: 9000, y: 7000 }] };
    const c = build([isl]);
    expect(c.L.slabs.some(inCorner)).toBe(false);
    expect(c.L.warnings).toContain("free-slab-island:1");
  });
  it("an outline that crosses itself: not made, and said", () => {
    const bow: FreeSlab = { uid: "fs-6", poly: [{ x: 8000, y: 4000 }, { x: 12000, y: 8000 }, { x: 12000, y: 4000 }, { x: 8000, y: 8000 }] };
    const c = build([bow]);
    expect(c.L.slabs.some(inCorner)).toBe(false);
    expect(c.L.warnings).toContain("free-slab-invalid:1");
  });
});

describe("a drawn slab whose corners are a millimetre or two off the axes (caught on lines of the drawing)", () => {
  it("is the same clean triangle: its corners are taken onto the axes", () => {
    const tri: FreeSlab = { uid: "fs-7", poly: [{ x: 7998, y: 4001 }, { x: 12002, y: 3999 }, { x: 8001, y: 8002 }] };
    const c = build([tri]);
    const p = c.L.slabs.find(inCorner)!;
    expect(p.poly).toHaveLength(3);
    expect(p.poly).toEqual(expect.arrayContaining([{ x: 8000, y: 4000 }, { x: 12000, y: 4000 }, { x: 8000, y: 8000 }]));
    expect(p.area).toBeCloseTo(8, 2);
    expect(p.edgeFree?.filter(Boolean)).toHaveLength(1);
    expect(c.r.geometry!.counts.fail).toBe(0);
    // what the engineer drew is kept as he drew it
    expect(c.L.freeSlabs).toEqual([tri]);
  });
});
