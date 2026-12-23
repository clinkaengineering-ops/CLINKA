import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { designSlopedBeams } from "./slopedBeams";
import { TEST_INPUTS } from "./testInputs";
import type { Segment, Wall } from "./types";
import type { OffAxisWall } from "./unread";

const seg = (x0: number, y0: number, x1: number, y1: number): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer: "WALL" });
const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });

describe("columns at a sloped edge", () => {
  const inputs = { ...TEST_INPUTS, floors: 2 };
  // a hall 12 × 8 m whose lower right corner is cut by a wall from (8, 0) to (12, 3)
  const walls = [wall(0, 0, 8000, 0), wall(12000, 3000, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
  const sloped: OffAxisWall = { a: { x: 8000, y: 0 }, b: { x: 12000, y: 3000 }, thickness: 250 } as OffAxisWall;
  const edges = [...walls.map((w) => seg(w.a.x, w.a.y, w.b.x, w.b.y)), seg(sloped.a.x, sloped.a.y, sloped.b.x, sloped.b.y)];
  const L = proposeLayout(walls, [], inputs, { edges, offAxisWalls: [sloped] });
  const near = (x: number, y: number) => L.columns.find((c) => Math.hypot(c.at.x - x, c.at.y - y) < 100);

  it("the column of the corner the wall cuts off stands on the wall, on its own axis", () => {
    expect(near(12000, 0)).toBeUndefined();
    const c = near(12000, 3000)!;
    expect(c).toBeDefined();
    expect(c.onSloped).toBe(true);
    expect(L.warnings.some((w) => w.startsWith("column-on-sloped:"))).toBe(true);
  });

  it("a column on a straight wall is left where it is", () => {
    expect(near(8000, 0)?.onSloped).toBeFalsy();
    expect(near(0, 0)?.onSloped).toBeFalsy();
  });

  it("the edge beam runs along the sloped wall and carries it; its length is the real one", () => {
    const b = L.beams.find((m) => m.skew && Math.min(m.a.x, m.b.x) === 8000)!;
    expect(b).toBeDefined();
    expect([b.a.y, b.b.y].sort((p, q) => p - q)).toEqual([0, 3000]);
    expect(b.length).toBe(5000);
    expect(b.carriesWall).toBe(true);
    expect(b.wallThickness).toBe(250);
    // every beam still ends on a column or a grid node: none is left at the corner outside
    expect(L.beams.some((m) => [m.a, m.b].some((p) => p.x === 12000 && p.y === 0))).toBe(false);
  });

  it("no second beam is designed under that wall, and its weight is not put on the slab as well", () => {
    expect(designSlopedBeams(L, 150, inputs, [sloped])).toHaveLength(0);
    expect(L.warnings.some((w) => w.startsWith("offaxis-loaded:"))).toBe(false);
  });

  it("the architect's own columns are never moved", () => {
    const arch = [[0, 0], [4000, 0], [8000, 0], [12000, 0], [0, 8000], [4000, 8000], [8000, 8000], [12000, 8000]].map(([x, y]) => ({ at: { x, y }, w: 300, h: 300 }));
    const A = proposeLayout(walls, [], inputs, { edges, offAxisWalls: [sloped], archColumns: arch });
    expect(A.columns.some((c) => c.onSloped)).toBe(false);
    expect(A.beams.some((b) => b.skew)).toBe(false);
  });
});
