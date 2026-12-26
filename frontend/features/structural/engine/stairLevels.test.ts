// How many risers a stair has, and from where the ground floor's stair climbs: read from the lines drawn, and from the
// entrance's steps — no level is on the plan.
import { describe, expect, it } from "vitest";
import { buildModel } from "./buildingModel";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { proposeLayout } from "./layout";
import { concreteSolids, floorDetail } from "./solids";
import { climbingStairs, designStair, findStairs, flightRisers, groundRise } from "./stairs";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, ParsedDrawing, Segment, Wall } from "./types";

const H = (y: number, x0: number, x1: number): Wall => ({ orientation: "H", a: { x: x0, y }, b: { x: x1, y }, thickness: 120 }) as Wall;
const V = (x: number, y0: number, y1: number): Wall => ({ orientation: "V", a: { x, y: y0 }, b: { x, y: y1 }, thickness: 120 }) as Wall;
const house = [H(0, 0, 9000), H(5000, 0, 9000), H(12000, 0, 9000), V(0, 0, 12000), V(4500, 0, 12000), V(9000, 0, 12000)];
const drawing = (segments: Segment[]): ParsedDrawing => ({ segments, arcs: [], texts: [], layers: ["3"], unitScale: 1, unitSource: "header", bounds: { min: { x: 0, y: 0 }, max: { x: 9000, y: 12000 } } });
const up = (x0: number, y0: number, n: number, w: number): Segment[] => Array.from({ length: n }, (_, k) => ({ a: { x: x0 + k * 300, y: y0 }, b: { x: x0 + k * 300, y: y0 + w }, layer: "3" }));
const over = (x0: number, y0: number, n: number, w: number): Segment[] => Array.from({ length: n }, (_, k) => ({ a: { x: x0, y: y0 + k * 300 }, b: { x: x0 + w, y: y0 + k * 300 }, layer: "3" }));
// three flights of six lines round a lift, 1.2 m wide: the last line of each is the side of the next
const turning = [...up(5000, 6000, 6, 1200), ...over(6500, 7200, 6, 1200), ...up(5000, 8700, 6, 1200)];
// (as wide as this, a flight is known by its layer's name)
const entrance = over(5000, 1000, 8, 3600).map((s) => ({ ...s, layer: "stairs" }));
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 4, floorHeight: 3000, groundHeight: 4000 };
const read = (segs: Segment[], i = inputs) => climbingStairs(findStairs(drawing(segs)), Math.min(i.floorHeight, i.groundHeight ?? i.floorHeight));
const built = (i = inputs) => {
  const layout: Layout = { ...proposeLayout(house, [], i), ...read([...turning, ...entrance], i) }, design = designStructure(layout, i), model = buildModel(layout, design, i);
  return { layout, design, stairs: concreteSolids(model, [], null, [], undefined, floorDetail(layout, design, i), layout).filter((s) => s.kind === "stair"), z: model.storeys.map((s) => s.z) };
};

describe("the risers of a stair", () => {
  it("P-142: where the flights turn, every line drawn is a riser: 3 × 6 lines climb 3 m in 18 risers of 167 mm", () => {
    const [s] = read(turning).stairs;
    expect(s.flights.map((f) => f.treads)).toEqual([6, 6, 6]);
    expect(flightRisers(s)).toEqual([6, 6, 6]);
    const d = designStair(s, inputs);
    expect([d.risers, d.riser, d.storey, d.flightRisers]).toEqual([18, 167, 3000, 6]);
    // the slab still spans the full run it was designed for before: nothing is made weaker
    expect(d.span).toBe(6 * 300 + 1200);
  });
  it("two flights side by side, their landing's edge not known from them, keep one riser more than their lines", () => {
    const [s] = findStairs(drawing([...up(2000, 1000, 9, 1200), ...up(2000, 2500, 9, 1200)]));
    expect(flightRisers(s)).toEqual([10, 10]);
    expect(designStair(s, { ...inputs, groundHeight: 3000 }).flightRisers).toBeUndefined();
  });
  it("P-142: in 3-D each flight has a step for every going drawn, all risers alike", () => {
    const { stairs } = built(), one = stairs.filter((q) => q.storey === 1 && q.label.startsWith("ST") && !q.label.includes("entrance"));
    const tops = one.filter((q) => !(q.sx > 1 && q.sy > 1)).map((q) => q.cz + q.sz / 2);
    expect(tops).toHaveLength(15);
    expect(Math.max(...tops) + 3 / 18).toBeCloseTo(7, 3);
  });
});

describe("the ground floor's level", () => {
  const l = read([...turning, ...entrance]);
  it("P-143: a ground storey given from the street: what the stair cannot climb, the entrance's steps do", () => {
    expect(l.steps).toHaveLength(1);
    expect(groundRise(l, inputs)).toEqual({ rise: 1000, riser: 125, risers: 8 });
    expect(groundRise(l, { ...inputs, groundHeight: 4200 })).toEqual({ rise: 1200, riser: 150, risers: 8 });
  });
  it("nothing is assumed where the drawing does not say it", () => {
    expect(groundRise(l, { ...inputs, groundHeight: 3000 })).toBeNull(); // no height left over
    expect(groundRise(l, { ...inputs, groundHeight: 3300 })).toBeNull(); // the stair climbs it all
    expect(groundRise(l, { ...inputs, groundHeight: 5500 })).toBeNull(); // 31 cm a step
    expect(groundRise(read(turning), inputs)).toBeNull(); // no entrance steps
    expect(groundRise(l, { ...inputs, basement: { height: 3000 } as DesignInputs["basement"] })).toBeNull();
  });
  it("P-143: in 3-D the entrance ends where the ground floor's stair starts, and the floors above are as they were", () => {
    const { stairs, z } = built(), top = (q: { cz: number; sz: number }) => q.cz + q.sz / 2;
    const steps = stairs.filter((q) => q.label.includes("entrance")).map(top), of = (k: number) => stairs.filter((q) => q.storey === k && !q.label.includes("entrance")).map(top);
    expect(Math.max(...steps)).toBeCloseTo(1, 3);
    expect(Math.min(...of(0))).toBeCloseTo(1 + 3 / 18, 3);
    expect(Math.min(...of(1))).toBeCloseTo(4 + 3 / 18, 3);
    expect(z.slice(0, 2)).toEqual([4, 7]);
  });
  it("P-143: the assumption is written on the stair's sheet", () => {
    const { layout, design } = built();
    const notes = (i: DesignInputs) => buildDrawingSet(layout, design, house, i, { project: "t", date: "-" }).sheets.flatMap((s) => s.items).map((q) => (q as { en?: string }).en ?? "").join(" ");
    expect(notes(inputs)).toContain("1.00 m above the foot of the entrance");
    expect(notes({ ...inputs, groundHeight: 3000 })).not.toContain("above the foot of the entrance");
  });
});
