// A lift named by the architect, or drawn as a box on his columns' layer, is asked about: a word is no proof of concrete (RD-03)
import { describe, expect, it } from "vitest";
import { DEFAULT_INPUTS, PRESETS, designStructure } from "./design";
import { parseDxf } from "./dxfParser";
import { setLiftCore } from "./editOps";
import { NO_EDITS, onOldPlacing, onPlacing } from "./edits";
import { layoutOnFloor } from "./floorDesign";
import { checkGroundFloor } from "./groundCheck";
import { coreWalls } from "./lateral";
import { liftsToAsk } from "./liftCore";
import { finishLayout, layoutWithEdits, readPlan, withAssumedShafts, type Loaded } from "./planLayout";
import { proposeWithSystems } from "./systemChoice";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, ParsedDrawing } from "./types";

const inputs = { ...DEFAULT_INPUTS, ...PRESETS.villa, ...TEST_INPUTS, buildingType: "villa", system: "solid", floors: 6 } as DesignInputs;
const C = { x: 6100, y: 8300 }, W = 1800, H = 2000;
/** the villa with a crossed box in it, and the word in it or not */
const plan = (word?: string): ParsedDrawing => {
  const d = parseDxf(sampleVillaDxf()), x0 = C.x - W / 2, x1 = C.x + W / 2, y0 = C.y - H / 2, y1 = C.y + H / 2;
  const s = (x: number, y: number, u: number, v: number) => ({ a: { x, y }, b: { x: u, y: v }, layer: "elv" });
  const text = { ...d.texts[0], at: { ...C }, text: word ?? "" };
  return { ...d, segments: [...d.segments, s(x0, y0, x1, y0), s(x0, y1, x1, y1), s(x0, y0, x0, y1), s(x1, y0, x1, y1), s(x0, y0, x1, y1), s(x0, y1, x1, y0)], texts: word ? [...d.texts, text] : d.texts };
};
const read = (word?: string) => readPlan("v.dxf", "الدور المتكرر", plan(word));
const opts = (l: Loaded) => ({ edges: l.edges, offAxisWalls: l.offAxis, archAxes: l.axes ?? undefined });
const lay = (l: Loaded) => finishLayout(proposeWithSystems(l.walls, l.doors, inputs, opts(l)), l, inputs);
const hole = (l: { openings?: { at: { x: number; y: number } }[] }) => l.openings!.find((o) => Math.hypot(o.at.x - C.x, o.at.y - C.y) < 50)!;
const named = read("ELEVATOR"), auto = lay(named), plain = lay(read());

describe("RD-03: a lift known by its name alone", () => {
  it("RD-03: the word gives no concrete wall and the same columns as the box without it, and the engineer is asked", () => {
    expect(hole(auto)).toMatchObject({ kind: "well", lift: true, marked: true });
    expect(coreWalls(auto, 250)).toEqual([]);
    const size = (l: typeof auto) => designStructure(l, inputs).columns.map((c) => [c.id, c.b, c.t]);
    expect(size(auto)).toEqual(size(plain));
    for (const floors of [2, 6]) expect(liftsToAsk(auto, undefined, floors)).toHaveLength(1);
    expect(liftsToAsk(plain, undefined, 6)).toEqual([]);
  });
  it("a no leaves the plan as it was, a yes stands three walls with the door open", () => {
    const say = (concrete: boolean) => setLiftCore(NO_EDITS, hole(auto).at, concrete ? { concrete, open: "E", t: 250 } : { concrete });
    expect(layoutWithEdits(named, auto, say(false), inputs, opts(named))).toEqual(auto);
    const yes = layoutWithEdits(named, auto, say(true), inputs, opts(named));
    expect(coreWalls(yes, 250)).toHaveLength(3);
    expect(hole(yes)).toMatchObject({ kind: "shaft" });
    expect(liftsToAsk(yes, say(true).free!.cores, 6)).toEqual([]);
  });
  it("a closed box on the columns' layer is asked about too", () => {
    // (among the columns drawn on that layer)
    const ring = (x: number, y: number, w: number, h: number) => ([[x, y, x + w, y], [x + w, y, x + w, y + h], [x + w, y + h, x, y + h], [x, y + h, x, y]]).map(([a, b, c, e]) => ({ a: { x: a, y: b }, b: { x: c, y: e }, layer: "COLUMNS" }));
    const d = plan(), cols = [[0, 0], [4900, 0], [0, 6900], [4900, 11000]].flatMap(([x, y]) => ring(x, y, 250, 600));
    const l = readPlan("v.dxf", "", { ...d, layers: [...d.layers, "COLUMNS"], segments: [...d.segments.filter((s) => s.layer !== "elv"), ...cols, ...ring(C.x - W / 2, C.y - H / 2, W, H)] });
    expect(l.openings.filter((o) => Math.hypot(o.at.x - C.x, o.at.y - C.y) < 50)).toMatchObject([{ kind: "well", marked: true }]);
  });
  it("a floor above is read the same way as the design floor", () => {
    const check = checkGroundFloor(plan("مصعد"), auto, named.walls)!;
    expect(hole(layoutOnFloor(auto, check, inputs).layout)).toMatchObject({ kind: "well", marked: true });
    const old = lay(withAssumedShafts(named));
    expect(hole(layoutOnFloor(old, check, inputs).layout)).toMatchObject({ kind: "shaft" });
  });
  it("a project edited before the question keeps the walls it was designed with", () => {
    const old = lay(withAssumedShafts(named)), cut = { columns: { "1,1": false } };
    expect(coreWalls(old, 250)).toHaveLength(4);
    expect(liftsToAsk(old, undefined, 6)).toEqual([]);
    for (const placing of [undefined, 2, 5, 8] as const) expect(onOldPlacing({ ...cut, ...(placing ? { placing } : {}) }, 9)).toBe(true);
    expect(onOldPlacing(onPlacing(NO_EDITS, cut), 9)).toBe(false);
  });
});
