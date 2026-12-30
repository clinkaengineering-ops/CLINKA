// Which plan is which storey (P-314). The files here are made up: every level and title is set by hand, so what is
// expected is known before the platform reads anything.
import { describe, expect, it } from "vitest";
import type { DesignInputs, ParsedDrawing, Segment } from "./types";
import { listFloors, storeyLevels, withoutRoofRooms, type StoreyLevels } from "./buildingFloors";
import { cropToSheet, type Sheet } from "./sheets";
import { storeyMap } from "./storeyMap";
import { finishLayout, readPlan } from "./planLayout";
import { proposeWithSystems } from "./systemChoice";
import { otherPlans, throughFloors, type BuildingPlans } from "./wholeBuilding";
import { floorSequence } from "./floorDesign";
import { TEST_INPUTS } from "./testInputs";

const seg = (ax: number, ay: number, bx: number, by: number, layer: string): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, layer });
const W = 10000, H = 6000, PITCH = 20000;
/** one sheet: a box of 10 × 6 m with columns at its corners and middles, a wall across at `wallX`, its title and the levels written in it */
function sheetOf(k: number, title: string, marks: string[], wallX: number) {
  const ox = k * PITCH, s: Segment[] = [];
  const wallH = (y: number) => s.push(seg(ox, y - 125, ox + W, y - 125, "WALL"), seg(ox, y + 125, ox + W, y + 125, "WALL"));
  const wallV = (x: number) => s.push(seg(ox + x - 125, 0, ox + x - 125, H, "WALL"), seg(ox + x + 125, 0, ox + x + 125, H, "WALL"));
  wallH(0); wallH(H); wallV(0); wallV(W); wallV(wallX);
  for (const x of [0, 5000, 10000]) for (const y of [0, H]) { const c = 150; s.push(seg(ox + x - c, y - c, ox + x + c, y - c, "COLUMN"), seg(ox + x + c, y - c, ox + x + c, y + c, "COLUMN"), seg(ox + x + c, y + c, ox + x - c, y + c, "COLUMN"), seg(ox + x - c, y + c, ox + x - c, y - c, "COLUMN")); }
  const texts = marks.map((text, i) => ({ at: { x: ox + 2000 + 600 * i, y: 3000 }, text, height: 200 }));
  const sheet: Sheet = { id: k, min: { x: ox - 1000, y: -1000 }, max: { x: ox + W + 1000, y: H + 1000 }, title, segments: s.length, plan: true };
  return { s, texts, sheet };
}
/** a file of plans, in the order given */
function file(list: [title: string, marks: string[], wallX?: number][]) {
  const made = list.map(([title, marks, wallX], k) => sheetOf(k, title, marks, wallX ?? 2000 + 700 * k));
  const d = { segments: made.flatMap((m) => m.s), arcs: [], texts: made.flatMap((m) => m.texts), layers: ["WALL", "COLUMN"], unitScale: 1, unitSource: "header", bounds: { min: { x: -1000, y: -1000 }, max: { x: list.length * PITCH, y: H + 1000 } } } as unknown as ParsedDrawing;
  const sheets = made.map((m) => m.sheet);
  return { d, sheets, floors: listFloors(d, sheets, sheets.map((_, i) => i)) };
}
const LEVELS = (levels: number[]): StoreyLevels => { const heights = levels.slice(1).map((v, i) => Math.round((v - levels[i]) * 100) / 100); return { levels, storeys: levels.length - 1, height: heights[0], groundHeight: heights[0], heights }; };
const twiceMark = (m: string) => [m, m];

describe("the storeys a file's plans show (P-314)", () => {
  it("A: titles and levels that agree leave nothing to ask, and each plan keeps its title and its drawing", () => {
    const { d, sheets, floors } = file([["GROUND FLOOR PLAN", twiceMark("+0.90")], ["FIRST FLOOR PLAN", twiceMark("+4.10")], ["SECOND FLOOR PLAN", twiceMark("+7.30")]]);
    const m = storeyMap(d, sheets, floors, LEVELS([0.9, 4.1, 7.3, 10.5]));
    expect(m.askOrder).toBe(false);
    expect(m.swapped).toEqual([]);
    expect(m.basement).toBeNull();
    expect(m.plans.map((p) => [p.sheet, p.title, p.named, p.level, p.proof])).toEqual([[0, "GROUND FLOOR PLAN", 0, 0.9, "title-and-level"], [1, "FIRST FLOOR PLAN", 1, 4.1, "title-and-level"], [2, "SECOND FLOOR PLAN", 2, 7.3, "title-and-level"]]);
  });

  it("F: a first floor marked over a second one is found, asked about, and neither plan is renamed", () => {
    const { d, sheets, floors } = file([["GROUND FLOOR PLAN", twiceMark("+0.90")], ["FIRST FLOOR PLAN", ["+7.30"]], ["SECOND FLOOR PLAN", ["+4.10"]]]);
    const m = storeyMap(d, sheets, floors, LEVELS([0.9, 4.1, 7.3, 10.5]));
    expect(m.swapped).toEqual([{ below: "FIRST FLOOR PLAN", above: "SECOND FLOOR PLAN", levels: [7.3, 4.1] }]);
    expect(m.askOrder).toBe(true);
    // what was read stays as read: the titles, the levels, and that the two no longer prove each other
    expect(m.plans.map((p) => [p.title, p.level, p.proof])).toEqual([["GROUND FLOOR PLAN", 0.9, "title-and-level"], ["FIRST FLOOR PLAN", 7.3, "title"], ["SECOND FLOOR PLAN", 4.1, "title"]]);
  });

  it("H: a storey with no level beside a level with no plan is asked about; a storey with none in a file of none is not", () => {
    const some = file([["GROUND FLOOR PLAN", twiceMark("+0.90")], ["FIRST FLOOR PLAN", ["+4.10"]], ["SECOND FLOOR PLAN", ["+10.50"]], ["THIRD FLOOR PLAN", []]]);
    const m = storeyMap(some.d, some.sheets, some.floors, LEVELS([0.9, 4.1, 7.3, 10.5, 13.7]));
    expect(m.unmarked).toEqual(["THIRD FLOOR PLAN"]);
    expect(m.unplanned).toEqual([7.3, 13.7]);
    expect(m.askOrder).toBe(true);
    expect(m.plans[3].proof).toBe("title");
    const none = file([["GROUND FLOOR PLAN", []], ["FIRST FLOOR PLAN", []]]);
    expect(storeyMap(none.d, none.sheets, none.floors, null)).toMatchObject({ unmarked: [], unplanned: [], askOrder: false });
  });

  it("a ground floor drawn again with no title is that storey, not one more; a plan with a title of its own is never taken so", () => {
    // (its wall stands elsewhere: by its walls alone it is another floor)
    const { d, sheets, floors } = file([["GROUND FLOOR PLAN", twiceMark("+0.90"), 3000], ["", twiceMark("+0.90"), 7000], ["FIRST FLOOR PLAN", twiceMark("+0.90"), 5000]]);
    const again = floors.find((f) => f.title === "")!, first = floors.find((f) => f.title === "FIRST FLOOR PLAN")!;
    expect(again.sameAs).toBe(floors.indexOf(again));
    expect(floors[again.repeats!].title).toBe("GROUND FLOOR PLAN");
    expect(first.repeats).toBeUndefined();
    expect(storeyMap(d, sheets, floors, null).twice).toEqual([{ title: "", of: "GROUND FLOOR PLAN", level: 0.9 }]);
  });

  it("C: two basements are two storeys under the ground, with the lowest level written on them", () => {
    const { d, sheets, floors } = file([["SECOND BASEMENT PLAN", twiceMark("-6.00")], ["BASEMENT PLAN", twiceMark("-3.00")], ["GROUND FLOOR PLAN", twiceMark("+0.90")], ["FIRST FLOOR PLAN", twiceMark("+4.10")]]);
    const m = storeyMap(d, sheets, floors, null);
    expect(m.basement).toEqual({ storeys: 2, titles: ["SECOND BASEMENT PLAN", "BASEMENT PLAN"], level: -6 });
    expect(m.plans.filter((p) => p.kind === "basement").map((p) => p.named)).toEqual([-2, -1]);
    expect(m.askOrder).toBe(false);
  });

  it("the ceiling of rooms on the roof is no storey, and a ground floor drawn twice does not hide that", () => {
    const { d, sheets, floors } = file([["GROUND FLOOR PLAN", twiceMark("+0.90")], ["", twiceMark("+0.90"), 7000], ["FIRST FLOOR PLAN", twiceMark("+4.10")], ["ROOF PLAN", twiceMark("+7.30")]]);
    const levels = LEVELS([0.9, 4.1, 7.3, 10.0]);
    expect(storeyMap(d, sheets, floors, levels).roofRooms).toBe(10);
    // two storeys (ground, first) and rooms on the roof: not three
    expect(withoutRoofRooms(levels, floors)).toMatchObject({ storeys: 2, roofRooms: 10 });
    expect(withoutRoofRooms(levels, floors.map((f) => ({ ...f, repeats: undefined }))).storeys).toBe(3);
  });

  it("reads the levels from sections as before", () => {
    const { d, sheets } = file([["SECTION A-A", ["+0.90", "+4.10", "+7.30", "+0.90", "+4.10", "+7.30"]]]);
    expect(storeyLevels(d, sheets, [0])?.levels).toEqual([0.9, 4.1, 7.3]);
  });
});

describe("which plan makes which slab (P-314)", () => {
  const INPUTS: DesignInputs = { ...TEST_INPUTS, floors: 5, floorHeight: 3200 };
  /** the building as the page makes it: the columns start from `from` */
  function built(list: Parameters<typeof file>[0], from: string, said: Partial<DesignInputs> = {}) {
    const inputs = { ...INPUTS, ...said };
    const { d, sheets, floors } = file(list), at = sheets.findIndex((s) => s.title === from);
    const loaded = readPlan("made-up.dxf", from, cropToSheet(d, sheets[at]));
    const opts = { archColumns: loaded.archColumns, edges: loaded.edges, offAxisWalls: loaded.offAxis, steps: loaded.steps };
    const layout = finishLayout(proposeWithSystems(loaded.walls, loaded.doors, inputs, opts), loaded, inputs);
    const p: BuildingPlans = { loaded, raw: { drawing: d, sheets }, floors, designFloor: floors.findIndex((f) => f.title === from), answers: {}, floorCounts: {}, hallSlab: {} };
    const others = otherPlans(p, throughFloors(p, layout, inputs), layout, inputs);
    return floorSequence(inputs.floors, others).map((k) => (k === null ? from : others[k].title));
  }
  const SWAPPED: Parameters<typeof file>[0] = [["GROUND FLOOR PLAN", twiceMark("+0.90")], ["", twiceMark("+0.90"), 7000], ["FIRST FLOOR PLAN", ["+7.30"]], ["SECOND FLOOR PLAN", ["+4.10"]], ["THIRD FLOOR PLAN", ["+10.50"]], ["FOURTH FLOOR PLAN", ["+13.70"]]];

  it("I: with the columns started from an upper floor, the ground floor drawn twice makes no slab", () => {
    // four slabs under the roof: the first, the second, the third, the fourth — never the untitled plan
    expect(built(SWAPPED, "FOURTH FLOOR PLAN")).toEqual(["FIRST FLOOR PLAN", "SECOND FLOOR PLAN", "THIRD FLOOR PLAN", "FOURTH FLOOR PLAN"]);
  });
  it("F: the engineer's word that the levels are right puts the plan marked +4.10 under the one marked +7.30; that the titles are, leaves them", () => {
    expect(built(SWAPPED, "FOURTH FLOOR PLAN", { storeyOrder: "levels" })).toEqual(["SECOND FLOOR PLAN", "FIRST FLOOR PLAN", "THIRD FLOOR PLAN", "FOURTH FLOOR PLAN"]);
    expect(built(SWAPPED, "FOURTH FLOOR PLAN", { storeyOrder: "titles" })).toEqual(["FIRST FLOOR PLAN", "SECOND FLOOR PLAN", "THIRD FLOOR PLAN", "FOURTH FLOOR PLAN"]);
  });
});
