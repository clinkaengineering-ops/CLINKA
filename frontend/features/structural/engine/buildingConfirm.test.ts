// What must be said of the building before it is designed (P-316). The readings here are written by hand: what is
// open is known from them alone.
import { describe, expect, it } from "vitest";
import { basementHeight, buildingQuestions, groundApart, poolOnRoof, type BuildingRead } from "./buildingConfirm";
import type { StoreyMap, StoreyPlan } from "./storeyMap";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, ParsedDrawing, Segment } from "./types";

const plan = (title: string, kind: StoreyPlan["kind"], named: number | null, level: number | null): StoreyPlan => ({ sheet: 0, title, kind, named, level, written: level === null ? 0 : 2, proof: "title-and-level" });
const MAP = (more: Partial<StoreyMap> = {}): StoreyMap => ({ plans: [plan("GROUND FLOOR PLAN", "ground", 0, 0.9), plan("FIRST FLOOR PLAN", "upper", 1, 4.1)], swapped: [], unmarked: [], unplanned: [], twice: [], basement: null, roofRooms: null, askOrder: false, ...more });
const READ = (more: Partial<BuildingRead> = {}): BuildingRead => ({ map: MAP(), groundApart: false, pool: null, ...more });
const BASEMENT = { storeys: 1, titles: ["BASEMENT PLAN"], level: -2.45 };
const IN: DesignInputs = { ...TEST_INPUTS, floors: 3 };
const POOL = { min: { x: 0, y: 0 }, max: { x: 5000, y: 4000 }, depth: 1200 };

describe("what the engineer says of the building before the design (P-316)", () => {
  it("A: a building whose plans show no basement, no pool and no disagreement is asked nothing", () => {
    expect(buildingQuestions(READ(), IN)).toEqual([]);
    expect(buildingQuestions({ map: null, groundApart: false, pool: null }, IN)).toEqual([]);
  });

  it("a basement drawn and not answered about stops the design", () => {
    const read = READ({ map: MAP({ basement: BASEMENT }) });
    expect(buildingQuestions(read, IN)).toEqual(["basement"]);
    // answered either way, it is asked no more: "there is none" is the engineer's to say, not the platform's
    expect(buildingQuestions(read, { ...IN, basementSaid: true })).toEqual([]);
    expect(buildingQuestions(read, { ...IN, basementSaid: true, basement: { height: 3350, groundLive: 4, water: false } })).toEqual([]);
    // a lowest storey designed in its open yard is the answer itself
    expect(buildingQuestions(read, { ...IN, site: { outer: [], inner: [], t: 250, yard: 2450 } })).toEqual([]);
  });

  it("B: a basement with the columns started from another floor's plan is no question: its slab is made from the ground floor's own (P-317)", () => {
    const bm = { height: 3000, groundLive: 4, water: false };
    expect(buildingQuestions(READ({ groundApart: true }), { ...IN, basement: bm })).toEqual([]);
    expect(buildingQuestions(READ({ groundApart: false }), { ...IN, basement: bm })).toEqual([]);
    // without a basement the ground floor's walls stand on the ground: nothing to ask
    expect(buildingQuestions(READ({ groundApart: true }), IN)).toEqual([]);
  });

  it("I: the ground floor's plan is apart when the columns start from another floor, and not when they start from it or its like", () => {
    const floors = [{ kind: "ground" as const, sameAs: 0 }, { kind: "unknown" as const, sameAs: 1, repeats: 0 }, { kind: "upper" as const, sameAs: 2 }, { kind: "upper" as const, sameAs: 2 }];
    expect(groundApart(floors, 3)).toBe(true);
    expect(groundApart(floors, 0)).toBe(false);
    expect(groundApart([{ kind: "ground" as const, sameAs: 0 }, { kind: "upper" as const, sameAs: 0 }], 1)).toBe(false);
    expect(groundApart([{ kind: "upper" as const, sameAs: 0 }], 0)).toBe(false);
  });

  it("D: a pool drawn on the roof is in the design or left out by the engineer's word, never by silence", () => {
    const read = READ({ pool: { lx: 5000, ly: 4000 } });
    expect(buildingQuestions(read, IN)).toEqual(["pool"]);
    expect(buildingQuestions(read, { ...IN, poolSaid: "none" })).toEqual([]);
    expect(buildingQuestions(read, { ...IN, poolSaid: { depth: 1500 } })).toEqual([]);
    expect(buildingQuestions(read, { ...IN, pool: POOL })).toEqual([]);
    expect(buildingQuestions(read, { ...IN, site: { outer: [], inner: [], t: 250, yard: 2450, pool: POOL } })).toEqual([]);
  });

  it("F: storeys whose titles and levels disagree are asked about once, and the answer either way closes it", () => {
    const read = READ({ map: MAP({ askOrder: true, swapped: [{ below: "FIRST FLOOR PLAN", above: "SECOND FLOOR PLAN", levels: [7.3, 4.1] }] }) });
    expect(buildingQuestions(read, IN)).toEqual(["storey-order"]);
    expect(buildingQuestions(read, { ...IN, storeyOrder: "levels" })).toEqual([]);
    expect(buildingQuestions(read, { ...IN, storeyOrder: "titles" })).toEqual([]);
  });

  it("P-319: a drawing whose size is in doubt is asked about before anything else, and the engineer's word closes it", () => {
    const read = READ({ map: MAP({ basement: BASEMENT }), scale: { doubt: true, said: false } });
    expect(buildingQuestions(read, IN)).toEqual(["drawing-scale", "basement"]);
    expect(buildingQuestions({ ...read, scale: { doubt: true, said: true } }, IN)).toEqual(["basement"]);
    expect(buildingQuestions(READ({ scale: { doubt: false, said: false } }), IN)).toEqual([]);
    // one plan alone, with no storeys to map: asked all the same
    expect(buildingQuestions({ map: null, groundApart: false, pool: null, scale: { doubt: true, said: false } }, IN)).toEqual(["drawing-scale"]);
  });

  it("asks everything that is open, in one list", () => {
    const read = READ({ map: MAP({ askOrder: true, basement: BASEMENT }), pool: { lx: 5000, ly: 4000 } });
    expect(buildingQuestions(read, IN)).toEqual(["storey-order", "basement", "pool"]);
  });

  it("takes a drawn basement's height from the levels written: +0.90 over −2.45 is 3.35 m; and none where one is not written", () => {
    expect(basementHeight(MAP({ basement: BASEMENT }))).toBe(3350);
    expect(basementHeight(MAP({ basement: { ...BASEMENT, level: null } }))).toBeNull();
    // (a figure no storey has is not offered: −12.00 under +0.90)
    expect(basementHeight(MAP({ basement: { ...BASEMENT, level: -12 } }))).toBeNull();
  });

  it("finds the pool on the roof's own sheet by its name", () => {
    const seg = (x1: number, y1: number, x2: number, y2: number): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer: "POOL" }) as Segment;
    const ring = [seg(1000, 1000, 6000, 1000), seg(6000, 1000, 6000, 5000), seg(6000, 5000, 1000, 5000), seg(1000, 5000, 1000, 1000)];
    const d = { segments: ring, arcs: [], texts: [{ at: { x: 3500, y: 3000 }, text: "s.pool", height: 200 }], layers: ["POOL"], unitScale: 1, unitSource: "header", bounds: { min: { x: 0, y: 0 }, max: { x: 30000, y: 8000 } } } as unknown as ParsedDrawing;
    expect(poolOnRoof(d, { min: { x: 0, y: 0 }, max: { x: 8000, y: 8000 } })).toEqual({ lx: 5000, ly: 4000 });
    // another sheet of the same file has none
    expect(poolOnRoof(d, { min: { x: 10000, y: 0 }, max: { x: 30000, y: 8000 } })).toBeNull();
  });
});
