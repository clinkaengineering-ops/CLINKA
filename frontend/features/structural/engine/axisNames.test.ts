// The sheets call an axis what the architect calls it (RD-14)
import { describe, expect, it } from "vitest";
import { arAxis, gridNames, readAxisNames } from "./axisNames";
import { DEFAULT_INPUTS, PRESETS, designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { columnName } from "./elementNames";
import { layoutOnFloor } from "./floorDesign";
import { checkGroundFloor } from "./groundCheck";
import { finishLayout, readPlan } from "./planLayout";
import { firstOptions } from "./planOptions";
import { sampleVillaDxf } from "./sampleVilla";
import { proposeWithSystems } from "./systemChoice";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, ParsedDrawing } from "./types";

const inputs = { ...DEFAULT_INPUTS, ...PRESETS.villa, ...TEST_INPUTS, buildingType: "villa", system: "solid", floors: 2 } as DesignInputs;
const villa = parseDxf(sampleVillaDxf());
const lay = (d: ParsedDrawing) => { const l = readPlan("v.dxf", "", d); return { l, lay: finishLayout(proposeWithSystems(l.walls, l.doors, inputs, firstOptions(l, inputs)), l, inputs) }; };
const bare = lay(villa).lay, gx = bare.grid.x.map((g) => g.pos), gy = bare.grid.y.map((g) => g.pos);
/** the plan with his axes drawn on it, each with its name in a circle at the far end */
const withAxes = (xs: [number, string][], ys: [number, string][], layer: string): ParsedDrawing => {
  const R = 400, far = -3000, d = { ...villa, segments: [...villa.segments], arcs: [...villa.arcs], texts: [...villa.texts] };
  const add = (c: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }, name: string) => { d.segments.push({ a, b, layer }); d.arcs.push({ c, r: R, start: 0, end: 360, layer } as never); d.texts.push({ ...villa.texts[0], at: { ...c }, text: name }); };
  for (const [x, n] of xs) add({ x, y: far }, { x, y: far + R }, { x, y: gy[gy.length - 1] + 1000 }, n);
  for (const [y, n] of ys) add({ x: far, y }, { x: far + R, y }, { x: gx[gx.length - 1] + 1000, y }, n);
  return { ...d, layers: [...new Set([...d.layers, layer])] };
};
// numbered across from the right, lettered from the top down: the other way round from the platform's own
const X = gx.map((p, i): [number, string] => [p, String(gx.length - i)]), Y = gy.map((p, i): [number, string] => [p, "ABCDEFGHIJKLMNOP"[gy.length - 1 - i]]);

describe("RD-14: the architect's names of his axes", () => {
  it.each([["an axis layer", "AXIS"], ["their circles alone", "0"]])("RD-14: are on the sheets, the axes known by %s", (_, layer) => {
    const { lay: l } = lay(withAxes(X, Y, layer));
    for (const [pos, name] of X) expect(l.grid.x.find((g) => Math.abs(g.pos - pos) < 300)?.id).toBe(name);
    for (const [pos, name] of Y) expect(l.grid.y.find((g) => Math.abs(g.pos - pos) < 300)?.id).toBe(name);
    const c = l.columns[0], d = designStructure(l, inputs), set = buildDrawingSet(l, d, lay(villa).l.walls, inputs, { project: "t", date: "-" });
    expect(columnName(l, c.id).en).toBe(`column ${l.grid.x[c.xi].id}-${l.grid.y[c.yi].id}`);
    const bubbles = set.sheets.flatMap((s) => s.items).filter((i) => i.k === "text" && i.layer === "GRID") as unknown as { en: string; ar: string }[];
    expect(bubbles.some((t) => t.en === "A" && t.ar === "أ")).toBe(true);
    expect(bubbles.some((t) => t.en === "1" && t.ar === "1")).toBe(true);
  });
  it("go up to the other floors too", () => {
    const d = withAxes(X, Y, "AXIS"), { l, lay: design } = lay(d), up = layoutOnFloor(design, checkGroundFloor(villa, design, l.walls)!, inputs).layout;
    expect([up.grid.x.map((g) => g.id), up.grid.y.map((g) => g.id)]).toEqual([design.grid.x.map((g) => g.id), design.grid.y.map((g) => g.id)]);
  });
  it("a line he has no axis for takes the one before it with a mark, and never one of his names", () => {
    const names = { x: [{ pos: 5000, name: "A" }, { pos: 10000, name: "B" }], y: [{ pos: 0, name: "1" }, { pos: 4000, name: "2" }] };
    expect(gridNames([0, 5100, 7000, 8000, 10000], [0, 4000, 6000], names)).toEqual({ x: ["A0", "A", "A'", "A''", "B"], y: ["1", "2", "2'"], named: true });
    // one name for an axis each way would say nothing: the platform's own
    expect(gridNames([0, 5000], [0, 4000], { x: [{ pos: 0, name: "1" }, { pos: 5000, name: "2" }], y: [{ pos: 0, name: "1" }, { pos: 4000, name: "2" }] })).toEqual({ x: ["A", "B"], y: ["1", "2"], named: false });
    // one direction lettered by him: the other is numbered
    expect(gridNames([0, 5000], [0, 4000], { x: [], y: [{ pos: 0, name: "B" }, { pos: 4000, name: "A" }] })).toEqual({ x: ["1", "2"], y: ["B", "A"], named: true });
  });
  it("Arabic letters come back as they were written; with no names the grid names itself as before", () => {
    const read = readAxisNames(withAxes(X, gy.map((p, i): [number, string] => [p, ["أ", "ب", "ج", "د", "ه", "و", "ز"][i % 7]]).slice(0, 7), "AXIS"))!;
    expect(read.y.map((a) => arAxis(a.name)).slice(0, 3)).toEqual(["أ", "ب", "ج"]);
    expect(readAxisNames(villa)).toBeNull();
    expect([bare.grid.x[0].id, bare.grid.y[0].id, bare.axisNames]).toEqual(["A", "1", undefined]);
  });
});
