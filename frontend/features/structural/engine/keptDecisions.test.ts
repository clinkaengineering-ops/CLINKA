// What the engineer decided stays decided, or he is told (audit of January 2027: MS-01, MS-03).
import { describe, expect, it } from "vitest";
import { NO_EDITS, type LayoutEdits } from "./edits";
import { applyFloorEdits, gridOfLayout, onStoreys, staleFloorEdits } from "./floorEdits";
import { parseDxf } from "./dxfParser";
import { finishLayout, layoutWithEdits, readPlan } from "./planLayout";
import { sampleVillaDxf } from "./sampleVilla";
import { applySystemChoices, choiceOf, panelKey, proposeWithSystems } from "./systemChoice";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, PanelSystem, SlabPanel } from "./types";

const loaded = readPlan("villa.dxf", "", parseDxf(sampleVillaDxf())), edges = loaded.edges;
const inputs = { ...TEST_INPUTS, system: "solid", floors: 3 } as DesignInputs;
const auto = finishLayout(proposeWithSystems(loaded.walls, loaded.doors, inputs, { edges }), loaded, inputs), on = gridOfLayout(auto);
/** two beams of the plan, by their keys */
const keys = auto.beams.filter((b) => b.axis === "X").map((b) => `X:${b.line},${b.from}`);
const stale = (e: LayoutEdits) => layoutWithEdits(loaded, auto, e, inputs, { edges }).warnings.filter((w) => w.startsWith("edits-stale"));
const noBeam = (k: string): LayoutEdits => ({ ...NO_EDITS, on, beams: { [k]: false } });

describe("edits of one floor when the number of storeys changes", () => {
  const made: LayoutEdits = { ...NO_EDITS, floors: { "2": noBeam(keys[0]), "3": noBeam(keys[1]), "*": noBeam("Y:1,0") }, storeys: 3 };
  it("the roof's stay on the roof, and the others on their own slab", () => {
    const four = onStoreys(made, 4);
    expect(Object.keys(four.floors!).sort()).toEqual(["*", "2", "4"]);
    expect(four.floors!["4"]).toBe(made.floors!["3"]);
    const beams = (e: LayoutEdits, n: number) => { const f = applyFloorEdits(n, auto, [], e, (x) => layoutWithEdits(loaded, auto, e, inputs, { edges }, x)); return { roof: f.roof?.layout.beams.length, other: f.others.map((o) => [o.levels, o.layout.beams.length]) }; };
    const all = auto.beams.length;
    expect(beams(made, 3)).toEqual({ roof: all - 1, other: [[[2], all - 1]] });
    expect(beams(four, 4)).toEqual({ roof: all - 1, other: [[[2], all - 1]] }); // slab 3 is as the design floor
  });
  it("those of a storey taken away are put by and said, and come back with it", () => {
    const two = onStoreys(made, 2);
    expect(two.floors!["2"]).toBe(made.floors!["3"]); // the roof's
    expect(staleFloorEdits({ ...two, floors: { ...two.floors } }, on, new Set())).toBe(1);
    expect(stale(two)).toEqual(["edits-stale:1"]);
    const back = onStoreys(two, 3);
    expect(back.floors!["2"]).toBe(made.floors!["2"]);
    expect(back.floors!["3"]).toBe(made.floors!["3"]);
    expect(stale(back)).toEqual([]);
  });
  it("edits saved before the number was kept are taken as they are", () => {
    const old = { ...made, storeys: undefined };
    expect(onStoreys(old, 3).floors).toBe(old.floors);
    expect(onStoreys(NO_EDITS, 5)).toBe(NO_EDITS);
  });
});

describe("edits that find nothing on the plan are said", () => {
  it("of one floor, whose axis has gone; and a column stopped where no crossing is now", () => {
    const moved = { x: on.x.map((v, i) => (i === 1 ? v + 900 : v)), y: on.y };
    expect(stale({ ...NO_EDITS, floors: { "2": { ...NO_EDITS, on: moved, beams: { "Y:1,0": false } } }, storeys: 3 })).toEqual(["edits-stale:1"]);
    expect(stale({ ...NO_EDITS, columnTops: { [`${on.x[1] + 900},${on.y[1]}`]: 1 } })).toEqual(["edits-stale:1"]);
    expect(stale({ ...NO_EDITS, columnTops: { [`${on.x[1]},${on.y[1]}`]: 1 } })).toEqual([]);
  });
});

describe("a slab's own system when the axis beside it moves", () => {
  const first = auto.slabs[0], key = panelKey(first), choice = { [key]: "hourdi" as PanelSystem };
  const shifted = (by: number) => ({ ...auto, slabs: auto.slabs.map((s, i): SlabPanel => (i === 0 ? { ...s, max: { ...s.max, x: s.max.x + by } } : s)) });
  it.each([50, 100, 200, 500])("by %d mm: the slab keeps it, and no other slab takes it", (by) => {
    const out = applySystemChoices(shifted(by), choice).slabs;
    expect(out[0].system).toBe("hourdi");
    expect(out.slice(1).every((s, i) => s.system === auto.slabs[i + 1].system)).toBe(true);
  });
  it("a choice at no slab is given to none, and said", () => {
    const nowhere = { "99000,99000": "hourdi" as PanelSystem };
    expect(choiceOf(auto.slabs, nowhere).size).toBe(0);
    expect(stale({ ...NO_EDITS, on, systems: nowhere })).toEqual(["edits-stale:1"]);
    expect(stale({ ...NO_EDITS, on, systems: choice })).toEqual([]);
  });
});
