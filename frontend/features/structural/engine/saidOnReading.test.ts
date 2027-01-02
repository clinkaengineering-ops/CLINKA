// What the reading could not keep of the architect's plans is said: a floor built with another's plan, a column moved
import { describe, expect, it } from "vitest";
import { listFloors } from "./buildingFloors";
import { finishLayout, readPlan } from "./planLayout";
import { firstOptions } from "./planOptions";
import { cropToSheet, type Sheet } from "./sheets";
import { proposeWithSystems } from "./systemChoice";
import { TEST_INPUTS } from "./testInputs";
import { builtOnAnother, throughFloors, type BuildingPlans } from "./wholeBuilding";
import type { DesignInputs, ParsedDrawing, Segment } from "./types";

const inputs = { ...TEST_INPUTS, buildingType: "residential", system: "solid", floors: 2 } as unknown as DesignInputs;
const box = (x0: number, y0: number, x1: number, y1: number, layer: string): Segment[] =>
  ([[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]] as const).map(([a, b, c, d]) => ({ a: { x: a, y: b }, b: { x: c, y: d }, layer }));
/** walls along the given lines, `w` by `h`, its corner at `ox` */
const floor = (ox: number, xs: number[], ys: number[]) => {
  const w = Math.max(...xs), h = Math.max(...ys);
  return [...xs.flatMap((x) => box(ox + x - 100, 0, ox + x + 100, h, "WALL")), ...ys.flatMap((y) => box(ox, y - 100, ox + w, y + 100, "WALL"))];
};
const drawing = (segments: Segment[]): ParsedDrawing => ({ segments, arcs: [], texts: [], layers: ["WALL", "COLUMNS"], unitScale: 1, unitSource: "header", bounds: { min: { x: -1000, y: -1000 }, max: { x: 80000, y: 30000 } } });
const lay = (d: ParsedDrawing) => { const ld = readPlan("p.dxf", "", d), opts = firstOptions(ld, inputs); return { ld, l: finishLayout(proposeWithSystems(ld.walls, ld.doors, inputs, opts), ld, inputs) }; };

describe("MS-19: a floor whose plan could not be laid over the building", () => {
  /** a ground floor of 15 × 12 m, and the first floor given */
  const two = (xs: number[], ys: number[]) => {
    const d = drawing([...floor(0, [0, 5000, 10000, 15000], [0, 4000, 8000, 12000]), ...floor(40000, xs, ys)]);
    const sheets = [["GROUND FLOOR PLAN", 0, 15000, 12000], ["FIRST FLOOR PLAN", 40000, Math.max(...xs), Math.max(...ys)]].map(([title, ox, w, h], id): Sheet =>
      ({ id, min: { x: +ox - 1000, y: -1000 }, max: { x: +ox + +w + 1000, y: +h + 1000 }, title: String(title), segments: 40, plan: true }));
    const floors = listFloors(d, sheets, [0, 1]), { ld, l } = lay(cropToSheet(d, sheets[0]));
    const p: BuildingPlans = { loaded: ld, raw: { drawing: d, sheets }, floors, designFloor: 0, answers: {}, floorCounts: {}, hallSlab: {} };
    return builtOnAnother(p, throughFloors(p, l, inputs));
  };
  it("MS-19: is named, with the plan that was used for it", () => {
    expect(two([0, 3100, 9100], [0, 5300, 9700, 16100, 21300])).toEqual({ titles: ["FIRST FLOOR PLAN"], used: "GROUND FLOOR PLAN" });
  });
  it("one that could, or is the same plan, is not", () => {
    expect(two([0, 5000, 10000, 15000], [0, 4000, 8000, 12000])).toBeNull();
    expect(two([0, 5000, 7500, 10000, 15000], [0, 4000, 8000, 12000])).toBeNull();
  });
});

describe("MS-15: the architect's columns that do not stand where he drew them", () => {
  const plan = (off: number) => drawing([...floor(0, [0, 5000, 10000], [0, 5000, 10000]),
    ...[0, 5000, 10000].flatMap((x) => [0, 5000, 10000].flatMap((y) => { const dx = x === 5000 && y === 5000 ? off : 0; return box(x + dx - 150, y - 150, x + dx + 150, y + 150, "COLUMNS"); }))]);
  const said = (off: number) => lay(plan(off)).l.warnings.filter((w) => w.startsWith("arch-columns-moved"));
  it("MS-15: one drawn 30 cm off its row is said, with how far it went", () => {
    expect(said(300)).toEqual([expect.stringMatching(/^arch-columns-moved:1 \((20|30)\)$/)]);
  });
  it("columns drawn on their rows are not", () => { expect(said(0)).toEqual([]); expect(said(60)).toEqual([]); });
});
