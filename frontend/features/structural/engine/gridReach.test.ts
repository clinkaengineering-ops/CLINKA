// Rooms past the last of the architect's columns (RD-13)
import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { finishLayout, layoutWithEdits, readPlan, withAssumedShafts } from "./planLayout";
import { firstOptions, proposalOptions } from "./planOptions";
import { NO_EDITS } from "./edits";
import { proposeWithSystems } from "./systemChoice";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, ParsedDrawing, Segment } from "./types";

type Line = [number, number, number, number];
const box = (x0: number, y0: number, x1: number, y1: number, layer: string): Segment[] =>
  ([[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]] as Line[]).map(([a, b, c, d]) => ({ a: { x: a, y: b }, b: { x: c, y: d }, layer }));
const wall = ([x0, y0, x1, y1]: Line) => (x0 === x1 ? box(x0 - 100, y0, x0 + 100, y1, "WALL") : box(x0, y0 - 100, x1, y0 + 100, "WALL"));
/** 10 × 10 m on nine columns drawn by the architect, its walls, and what is given */
const plan = (more: Line[]): ParsedDrawing => {
  const house: Line[] = [0, 5000, 10000].flatMap((v): Line[] => [[v, 0, v, 10000], [0, v, 10000, v]]);
  const segments = [...[...house, ...more].flatMap(wall), ...[0, 5000, 10000].flatMap((x) => [0, 5000, 10000].flatMap((y) => box(x - 150, y - 150, x + 150, y + 150, "COLUMNS")))];
  return { segments, arcs: [], texts: [], layers: ["WALL", "COLUMNS"], unitScale: 1, unitSource: "header", bounds: { min: { x: -6000, y: -6000 }, max: { x: 20000, y: 20000 } } };
};
const inputs = { ...TEST_INPUTS, buildingType: "residential", system: "solid", floors: 4 } as unknown as DesignInputs;
const of = (more: Line[], old = false) => {
  const read = readPlan("p.dxf", "", plan(more)), ld = old ? withAssumedShafts(read) : read, opts = firstOptions(ld, inputs);
  return { ld, opts, l: finishLayout(proposeWithSystems(ld.walls, ld.doors, inputs, opts), ld, inputs) };
};
/** rooms standing `d` beyond the last columns on the right, divided at the middle */
const rooms = (d: number): Line[] => [[10000 + d, 0, 10000 + d, 10000], [10000, 0, 10000 + d, 0], [10000, 5000, 10000 + d, 5000], [10000, 10000, 10000 + d, 10000]];
const area = (l: { slabs: { min: { x: number; y: number }; max: { x: number; y: number } }[] }) => l.slabs.reduce((s, p) => s + (p.max.x - p.min.x) * (p.max.y - p.min.y), 0) / 1e6;

describe("RD-13: rooms past the last of the architect's columns", () => {
  it("RD-13: rooms 3.5 m past them get an axis, a slab and columns proposed, and the engineer is told", () => {
    const { l } = of(rooms(3500));
    expect(l.grid.x.map((g) => g.pos)).toEqual([0, 5000, 10000, 13500]);
    expect(area(l)).toBeCloseTo(135, 0);
    expect(l.columns.filter((c) => c.at.x > 13000).length).toBeGreaterThanOrEqual(2);
    expect(l.warnings).toContain("grid-reached-walls:1");
    const d = designStructure(l, inputs);
    expect(JSON.stringify(d.geometry).includes("slab-gaps") ? d.geometry!.items.find((g) => g.id === "slab-gaps")!.status : "pass").toBe("pass");
  });
  it("RD-13: rooms 1.5 m past them are a slab carried out from the outer beams, with the wall on its tip", () => {
    const { l } = of(rooms(1500));
    expect(l.grid.x).toHaveLength(3);
    const out = (l.cantilevers ?? []).filter((c) => c.projects);
    expect(out.map((c) => [c.side, c.projection])).toEqual([["+X", 1500], ["+X", 1500]]);
    expect(out.reduce((s, c) => s + c.length, 0)).toBeGreaterThan(9500);
    expect(out[0].wall?.h).toBe(inputs.floorHeight);
  });
  it("RD-13: a ring of rooms all round nine columns is floor to its outer walls", () => {
    const ring: Line[] = [[-3000, -3000, -3000, 13000], [13000, -3000, 13000, 13000], [-3000, -3000, 13000, -3000], [-3000, 13000, 13000, 13000], [-3000, 5000, 0, 5000], [10000, 5000, 13000, 5000], [5000, -3000, 5000, 0], [5000, 10000, 5000, 13000]];
    const { l } = of(ring);
    expect([l.grid.x, l.grid.y].map((g) => g.map((v) => v.pos))).toEqual([[-3000, 0, 5000, 10000, 13000], [-3000, 0, 5000, 10000, 13000]]);
    expect(area(l)).toBeCloseTo(256, 0);
  });
  it("RD-13: a bay whose corner is a window is a bay", () => {
    const { l } = of([[700, -1500, 4600, -1500], [0, -800, 0, 0], [5000, -1500, 5000, 0]]);
    expect((l.cantilevers ?? []).filter((c) => c.projects).map((c) => [c.side, c.projection, c.length])).toEqual([["-Y", 1500, 5000]]);
  });
  it("a fence 4 m round the building, and a yard between its two side walls, are no rooms", () => {
    const ring: Line[] = [[-4000, -4000, -4000, 14000], [14000, -4000, 14000, 14000], [-4000, -4000, 14000, -4000], [-4000, 14000, 14000, 14000]];
    for (const more of [ring, rooms(3500).filter((w) => w[1] !== 5000 || w[0] === w[2])]) {
      const { l } = of(more);
      expect(l.grid.x).toHaveLength(3);
      expect(l.warnings.some((w) => w.startsWith("grid-reached-walls"))).toBe(false);
    }
  });
  it("a project edited before keeps its axes, and one edited since keeps the new one", () => {
    const old = of(rooms(3500), true);
    expect(old.l.grid.x).toHaveLength(3);
    expect(of(rooms(1500), true).l.cantilevers?.some((c) => c.projects) ?? false).toBe(false);
    const now = of(rooms(3500)), edits = { ...NO_EDITS, columns: { "1,1": false } };
    const l = layoutWithEdits(now.ld, now.l, edits, inputs, proposalOptions(now.ld, {}, { archColumns: now.ld.archColumns }));
    expect(l.grid.x.map((g) => g.pos)).toEqual([0, 5000, 10000, 13500]);
    expect(l.warnings).toContain("grid-reached-walls:1");
  });
});