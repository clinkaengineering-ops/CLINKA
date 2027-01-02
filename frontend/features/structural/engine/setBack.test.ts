// A floor set back from the one under it, its outer wall between two axes: its slab stands out from the last axis that
// has columns; it does not run on to the axis whose columns stop below it, its beams ending on nothing.
import { describe, expect, it } from "vitest";
import { listFloors } from "./buildingFloors";
import { layoutOnFloor } from "./floorDesign";
import { finishLayout, readPlan } from "./planLayout";
import { firstOptions } from "./planOptions";
import { cropToSheet, type Sheet } from "./sheets";
import { proposeWithSystems } from "./systemChoice";
import { TEST_INPUTS } from "./testInputs";
import { throughFloors, type BuildingPlans } from "./wholeBuilding";
import type { DesignInputs, Layout, ParsedDrawing, Segment } from "./types";

const inputs = { ...TEST_INPUTS, buildingType: "residential", system: "solid", floors: 3 } as unknown as DesignInputs;
const H = 12000, AT = 40000;
/** a wall 200 mm thick along X or Y, drawn by its two faces and its ends */
const wall = (x0: number, y0: number, x1: number, y1: number): Segment[] => {
  const t = 100, [a, b, c, d] = x0 === x1 ? [x0 - t, y0, x1 + t, y1] : [x0, y0 - t, x1, y1 + t];
  return ([[a, b, c, b], [c, b, c, d], [c, d, a, d], [a, d, a, b]] as const).map(([p, q, r, s]) => ({ a: { x: p, y: q }, b: { x: r, y: s }, layer: "WALL" }));
};
/** the ground floor on axes at 0, 3, 7 and 12 m; the first floor with one wall more and its left wall `from` mm in, with side walls or a corner of glass */
function upper(from: number, glass = false) {
  const ys = [0, 4000, 8000, H];
  const ground = [...[0, 3000, 7000, 12000].flatMap((x) => wall(x, 0, x, H)), ...ys.flatMap((y) => wall(0, y, 12000, y))];
  const first = [...[from, 3000, 7000, 9500, 12000].flatMap((x) => wall(AT + x, 0, AT + x, H)), ...ys.flatMap((y) => wall(AT + (glass && y === H ? 3000 : from), y, AT + 12000, y))];
  const d: ParsedDrawing = { segments: [...ground, ...first], arcs: [], texts: [], layers: ["WALL"], unitScale: 1, unitSource: "header", bounds: { min: { x: -1000, y: -1000 }, max: { x: 60000, y: H + 1000 } } };
  const sheets = [["GROUND FLOOR PLAN", 0], ["FIRST FLOOR PLAN", AT]].map(([title, ox], id): Sheet => ({ id, min: { x: +ox - 1000, y: -1000 }, max: { x: +ox + 13000, y: H + 1000 }, title: String(title), segments: 40, plan: true }));
  const floors = listFloors(d, sheets, [0, 1]), ld = readPlan("p.dxf", "", cropToSheet(d, sheets[0]));
  const layout = finishLayout(proposeWithSystems(ld.walls, ld.doors, inputs, firstOptions(ld, inputs)), ld, inputs);
  const p: BuildingPlans = { loaded: ld, raw: { drawing: d, sheets }, floors, designFloor: 0, answers: {}, floorCounts: {}, hallSlab: {} };
  const check = throughFloors(p, layout, inputs)!.floors[1].check!;
  return { layout, lay: (l: Layout = layout) => layoutOnFloor(l, check, inputs).layout };
}
const hanging = (l: Layout) => l.beams.filter((b) => [b.a, b.b].some((q) => !l.columns.some((c) => Math.hypot(c.at.x - q.x, c.at.y - q.y) < 200) && !l.beams.some((o) => o !== b && o.axis !== b.axis && (o.axis === "X" ? Math.abs(o.a.y - q.y) < 200 && q.x > o.a.x + 200 && q.x < o.b.x - 200 : Math.abs(o.a.x - q.x) < 200 && q.y > o.a.y + 200 && q.y < o.b.y - 200)))).length;

describe("a floor whose outer wall stands between two axes", () => {
  it("is carried past the last axis that has columns, to its own wall and no farther", () => {
    const l = upper(1400).lay();
    expect(l.columns.some((c) => c.xi === 0)).toBe(false);
    expect(hanging(l)).toBe(0);
    expect(Math.min(...l.slabs.map((s) => s.min.x))).toBeGreaterThan(2900);
    const out = (l.cantilevers ?? []).filter((c) => c.side === "-X");
    expect(out.every((c) => Math.abs(c.projection - 1600) < 150 && !!c.wall)).toBe(true);
    expect(out.reduce((s, c) => s + c.length, 0)).toBeGreaterThan(0.95 * H);
  });
  it("…and where a corner of it is all glass, with no side wall drawn", () => {
    const l = upper(1400, true).lay();
    expect(hanging(l)).toBe(0);
    expect((l.cantilevers ?? []).some((c) => c.side === "-X")).toBe(true);
  });
  it("a floor as wide as the one under it keeps its slab to the last axis", () => {
    const l = upper(0).lay();
    expect(l.columns.some((c) => c.xi === 0)).toBe(true);
    expect(Math.min(...l.slabs.map((s) => s.min.x))).toBeLessThan(100);
  });
  it("a project saved before keeps the cells it was edited on", () => {
    const u = upper(1400);
    expect(Math.min(...u.lay({ ...u.layout, assumedShafts: true }).slabs.map((s) => s.min.x))).toBeLessThan(100);
  });
});