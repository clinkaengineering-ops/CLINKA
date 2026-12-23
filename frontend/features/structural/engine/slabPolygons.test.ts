import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { designStructure } from "./design";
import { cellsOutline, polygonArea, regionArea } from "./polygon";
import { TEST_INPUTS } from "./testInputs";
import type { Segment, Wall } from "./types";
import type { OffAxisWall } from "./unread";

const seg = (x0: number, y0: number, x1: number, y1: number): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer: "WALL" });
const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });

describe("the outline of a set of grid cells", () => {
  const xs = [0, 4000, 8000, 12000], ys = [0, 3000, 8000];
  it("an L: six corners, the area of its cells", () => {
    // all three cells of the bottom row and the left cell of the top row
    const has = (i: number, j: number) => j === 0 || i === 0;
    const r = cellsOutline(xs, ys, has, 0, 3, 0, 2)!;
    expect(r.outer).toHaveLength(6);
    expect(r.holes).toHaveLength(0);
    expect(polygonArea(r.outer)).toBe(12000 * 3000 + 4000 * 5000);
  });
  it("a ring of cells round a core has a hole", () => {
    const x4 = [0, 3000, 6000, 9000], y4 = [0, 3000, 6000, 9000];
    const r = cellsOutline(x4, y4, (i, j) => !(i === 1 && j === 1), 0, 3, 0, 3)!;
    expect(r.outer).toHaveLength(4);
    expect(r.holes).toHaveLength(1);
    expect(regionArea(r)).toBe(8 * 9e6);
  });
  it("cells that touch only at a corner have no single outline", () => {
    expect(cellsOutline(xs, ys, (i, j) => (i === 0 && j === 0) || (i === 1 && j === 1), 0, 2, 0, 2)).toBeNull();
  });
});

describe("a slab a sloped wall cuts", () => {
  const inputs = { ...TEST_INPUTS, floors: 2 };
  // a hall 12 × 8 m; its lower right corner cut by a wall from (8, 0) to (12, 3): a triangle of 6 m² is outside
  const walls = [wall(0, 0, 8000, 0), wall(12000, 3000, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
  const sloped: OffAxisWall = { a: { x: 8000, y: 0 }, b: { x: 12000, y: 3000 }, thickness: 250 } as OffAxisWall;
  const edges = [...walls.map((w) => seg(w.a.x, w.a.y, w.b.x, w.b.y)), seg(sloped.a.x, sloped.a.y, sloped.b.x, sloped.b.y)];
  const plain = proposeLayout(walls, [], inputs, { edges, offAxisWalls: [sloped] });
  const L = applySlabEdges(plain, [sloped], edges, inputs);
  const cut = L.slabs.find((p) => p.max.x === 12000 && p.min.y === 0)!;
  const rectArea = ((cut.max.x - cut.min.x) * (cut.max.y - cut.min.y)) / 1e6;

  it("has its real area, the share of its cells that is slab, and its outline", () => {
    expect(cut.area).toBe(rectArea - 6); // its rectangle less the triangle ½ · 4 · 3
    expect(cut.cutFactor).toBeCloseTo((rectArea - 6) / rectArea, 3);
    expect(polygonArea(cut.poly!) / 1e6).toBeCloseTo(rectArea - 6, 6);
    // the wall leaves the panel's lower left corner and meets its right side: two parallel sides are left
    expect(cut.shape).toBe(cut.max.y > 3000 ? "trapezoid" : "triangle");
    // the panels the wall does not touch stay as they are
    expect(L.slabs.filter((p) => p !== cut).every((p) => p.area === undefined && p.poly === undefined)).toBe(true);
  });

  it("the floor's area by the panels is the area inside the walls by the raster", () => {
    const panels = L.slabs.reduce((s, p) => s + (p.area ?? ((p.max.x - p.min.x) * (p.max.y - p.min.y)) / 1e6), 0);
    expect(panels).toBe(90); // 96 − 6
    expect(L.insideArea).toBeGreaterThan(90 * 0.95);
    expect(L.insideArea).toBeLessThan(90 * 1.05);
  });

  it("the design carries the real slab only: less load on the columns, less concrete — and the checks hold", () => {
    const full = designStructure(plain, inputs), real = designStructure(L, inputs);
    const sum = (r: typeof full) => r.columns.reduce((s, c) => s + c.pu, 0);
    expect(sum(real)).toBeLessThan(sum(full));
    expect(real.quantities.concrete).toBeLessThan(full.quantities.concrete);
    expect(real.slabs.find((s) => s.id === cut.id)!.area).toBe(rectArea - 6);
    const item = (id: string) => real.validation!.items.find((i) => i.id === id)!;
    expect(item("load-balance").status).toBe("pass");
    expect(item("slab-area").status).toBe("pass");
    expect(real.validation!.items.filter((i) => i.status === "fail")).toHaveLength(0);
  });
});
