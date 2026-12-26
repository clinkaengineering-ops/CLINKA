// A building an engineer would recognise: the entrance's steps once and on the ground, the upper floors on their own
// plan, the floor that stands out over the street carried and drawn, its balconies seen in 3-D.
import { describe, expect, it } from "vitest";
import { barSchedule } from "./bbs";
import { buildModel } from "./buildingModel";
import { floorOfTitle, repeatedFloor } from "./buildingFloors";
import { designCantilever, findProjections } from "./cantilevers";
import { designStructure } from "./design";
import { proposeLayout } from "./layout";
import { columnLevels } from "./levels";
import { RULES } from "./quality/independent";
import { concreteSolids, floorDetail } from "./solids";
import { climbingStairs, type Flight, type Stair } from "./stairs";
import { TEST_INPUTS } from "./testInputs";
import type { Layout, Wall } from "./types";

const inputs = { ...TEST_INPUTS, floors: 3, floorHeight: 3000 };
const H = (y: number, x0: number, x1: number): Wall => ({ orientation: "H", a: { x: x0, y }, b: { x: x1, y }, thickness: 120 }) as Wall;
const V = (x: number, y0: number, y1: number): Wall => ({ orientation: "V", a: { x, y: y0 }, b: { x, y: y1 }, thickness: 120 }) as Wall;
const house = [H(0, 0, 8000), H(5000, 0, 8000), H(10000, 0, 8000), V(0, 0, 10000), V(4000, 0, 10000), V(8000, 0, 10000)];
const flight = (x: number, y: number, treads: number, width: number): Flight => ({ dir: "Y", min: { x, y }, max: { x: x + width, y: y + treads * 300 }, treads, going: 300, width });
const stair = (id: string, ...flights: Flight[]): Stair => ({
  id, flights,
  min: { x: Math.min(...flights.map((f) => f.min.x)), y: Math.min(...flights.map((f) => f.min.y)) - 1200 },
  max: { x: Math.max(...flights.map((f) => f.max.x)), y: Math.max(...flights.map((f) => f.max.y)) + 1200 },
});
const real = stair("ST2", flight(4500, 6500, 9, 1200), flight(5900, 6500, 9, 1200));
const eight = stair("ST1", flight(4200, 1500, 8, 3600));
const solidsOf = (layout: Layout) => {
  const design = designStructure(layout, inputs);
  return concreteSolids(buildModel(layout, design, inputs), [], null, [], undefined, floorDetail(layout, design, inputs), layout);
};

describe("the entrance's steps", () => {
  it("P-130: eight steps at the entrance, beside a stair that climbs the storey, are no second stair repeated on every floor", () => {
    const { stairs, steps } = climbingStairs([eight, real], 3000);
    expect(stairs.map((s) => s.id)).toEqual(["ST2"]);
    expect(steps).toMatchObject([{ treads: 8, entrance: "Y" }]);
    const s = solidsOf({ ...proposeLayout(house, [], inputs), stairs, steps }).filter((q) => q.kind === "stair");
    expect(new Set(s.filter((q) => q.label.includes("entrance")).map((q) => q.storey))).toEqual(new Set([0]));
    expect(new Set(s.filter((q) => q.label.startsWith("ST2")).map((q) => q.storey))).toEqual(new Set([0, 1, 2]));
  });
  it("a flight drawn alone may be half of a stair: with no whole stair beside it, it stays one", () => {
    expect(climbingStairs([eight], 3000)).toEqual({ stairs: [eight], steps: [] });
  });
});

describe("the plan of the floors above", () => {
  it("two files, one for each floor, are known by their names", () => {
    expect(["GROUND 01.pdf", "GROUND 01", "FIRST (1).pdf", "FIRST (1)"].map((t) => floorOfTitle(t).kind)).toEqual(["ground", "ground", "upper", "upper"]);
  });
  it("P-131: with the columns started from the ground floor, the floors above repeat the upper floor's plan, not the ground's", () => {
    const f = (kind: "ground" | "upper" | "typical" | "mezzanine", sameAs: number) => ({ kind, sameAs });
    expect(repeatedFloor([f("ground", 0), f("upper", 1)], 0)).toBe(1);
    expect(repeatedFloor([f("ground", 0), f("upper", 1), f("typical", 2), f("upper", 3)], 0)).toBe(2);
    // the first floor is the ground floor again; a mezzanine alone; the columns started from the upper floor: as before
    expect(repeatedFloor([f("ground", 0), f("upper", 0), f("upper", 2)], 0)).toBeNull();
    expect(repeatedFloor([f("ground", 0), f("mezzanine", 1)], 0)).toBeNull();
    expect(repeatedFloor([f("ground", 0), f("upper", 1)], 1)).toBeNull();
  });
});

describe("the bar schedule of a building whose start plan is no slab's", () => {
  it("P-134: the schedule is held against what is built, floor by floor — and a floor missing from it is caught", () => {
    const layout = proposeLayout(house, [], inputs), ids = Object.fromEntries(layout.columns.map((c) => [c.id, c.id]));
    const design = designStructure(layout, inputs, { otherFloors: [{ title: "first", count: 2, below: false, layout, ids }] });
    const bbs = barSchedule(layout, design, inputs, columnLevels(layout, design, inputs)), rule = RULES.find((r) => r.id === "rf-schedule")!;
    expect(bbs.rows.some((r) => r.mark === "S1")).toBe(false); // the start plan is no slab: no bars are cut for it
    expect(rule.run({ layout, design, inputs, bbs })).toMatchObject({ verdict: "pass", elements: [] });
    const cut = { ...bbs, rows: bbs.rows.filter((r) => !r.mark.startsWith("F1-S1")) };
    expect(rule.run({ layout, design, inputs, bbs: cut })).toMatchObject({ verdict: "fail", elements: ["F1-S1"] });
  });
});

describe("a floor that stands out past the one under it", () => {
  const layout = proposeLayout(house, [], inputs);
  const over = [H(-1000, 0, 8000), V(0, -1000, 10000), V(4000, -1000, 10000), V(8000, -1000, 10000), H(10000, 0, 8000)];
  it("P-132: the metre past the façade's axis is a slab carried from its beam, with the wall on its tip", () => {
    const k = findProjections(over, layout, 3000);
    expect(k.length).toBeGreaterThan(0);
    expect(k.every((c) => c.side === "-Y" && c.projection === 1000)).toBe(true);
    expect(k.reduce((a, c) => a + c.length, 0)).toBe(8000);
    // by hand: 1.4 × 0.12 × (3.00 − t) × the bricks' weight on the tip
    const d = designCantilever(k[0], 130, inputs);
    expect(d.parapet).toBeCloseTo(1.4 * 0.12 * (3 - d.t / 1000) * inputs.wallUnitWeight, 1);
    expect(d.mu).toBeCloseTo(d.wu / 2 + d.parapet, 1);
  });
  it("a wall alone in front of the building, with nothing closing its ends, is no floor", () => {
    expect(findProjections([H(-1000, 0, 8000), ...house], layout, 3000)).toEqual([]);
  });
  it("P-133: a balcony is seen in 3-D on the floors that have it, and what stands out is under the roof too", () => {
    const k = findProjections(over, layout, 3000).map((c, i) => ({ ...c, id: `K${i + 1}` }));
    const at = (l: Layout) => [...new Set(solidsOf(l).filter((s) => s.kind === "balcony").map((s) => s.storey))];
    expect(at({ ...layout, cantilevers: k })).toEqual([0, 1, 2]);
    expect(at({ ...layout, cantilevers: k.map((c) => ({ ...c, projects: undefined, wall: undefined })) })).toEqual([0, 1]);
  });
});
