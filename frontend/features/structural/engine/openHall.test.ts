// A hall the architect left free of columns, and the landing of an entrance's steps.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { proposeWithSystems } from "./systemChoice";
import { TEST_INPUTS } from "./testInputs";
import type { Segment, Wall } from "./types";

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" }) as Wall;
const col = (x: number, y: number) => ({ at: { x, y }, w: 500, h: 500 });
/** a square hall of side 4p walled round, columns on its walls every p, and four inside that leave 2p × 2p free in the middle */
function hall(p: number) {
  const L = 4 * p, walls = [wall(0, 0, L, 0), wall(0, L, L, L), wall(0, 0, 0, L), wall(L, 0, L, L)];
  const cols = [];
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) if (i % 4 === 0 || j % 4 === 0 || (i % 2 && j % 2)) cols.push(col(i * p, j * p));
  const edges = walls.map((w) => ({ a: w.a, b: w.b, layer: "wall" })) as Segment[];
  return { walls, cols, edges, mid: { x: 2 * p, y: 2 * p } };
}
const inputs = { ...TEST_INPUTS, maxSpan: 5500, minSpan: 2500 };

describe("a hall the architect left free", () => {
  it("gets no column in the middle: beams run between his columns and carry the ones that cross them", () => {
    const h = hall(4750), L = proposeLayout(h.walls, [], inputs, { archColumns: h.cols, edges: h.edges });
    expect(L.columns.length).toBe(h.cols.length);
    expect(L.columns.some((c) => c.added)).toBe(false);
    // every end of every beam is on a column or on a beam running through
    for (const b of L.beams) for (const e of [b.a, b.b]) {
      const onCol = L.columns.some((c) => Math.hypot(c.at.x - e.x, c.at.y - e.y) < 10);
      const onBeam = L.beams.some((o) => o !== b && o.axis !== b.axis && (o.axis === "X" ? Math.abs(o.a.y - e.y) < 10 && e.x > o.a.x + 100 && e.x < o.b.x - 100 : Math.abs(o.a.x - e.x) < 10 && e.y > o.a.y + 100 && e.y < o.b.y - 100));
      expect(onCol || onBeam, `${b.id} at ${e.x},${e.y}`).toBe(true);
    }
    expect(L.warnings.some((w) => w.startsWith("hall-long-beams:"))).toBe(true);
  });
  it("keeps the columns he stood inside it when the platform chooses the system: a mosque's four hold its dome", () => {
    const h = hall(4750), L = proposeWithSystems(h.walls, [], { ...inputs, system: "auto", buildingType: "assembly" }, { archColumns: h.cols, edges: h.edges });
    expect(L.columns.length).toBe(h.cols.length);
    expect(L.halls).toBeUndefined();
  });
  it("over 10 m a column is still proposed, and marked", () => {
    const h = hall(6000), L = proposeLayout(h.walls, [], inputs, { archColumns: h.cols, edges: h.edges });
    expect(L.columns.some((c) => c.added)).toBe(true);
    expect(L.warnings.some((w) => w.startsWith("column-added:"))).toBe(true);
  });
});

describe("the landing before a door", () => {
  // a building 8 × 8 m, and east of it a landing closed by two parapets and the steps' own lines
  const walls = [wall(0, 0, 8000, 0), wall(0, 8000, 8000, 8000), wall(0, 0, 0, 8000), wall(8000, 0, 8000, 8000), wall(8000, 4000, 11000, 4000), wall(11000, 4000, 11000, 8000), wall(8000, 8000, 11000, 8000)];
  const cols = [col(0, 0), col(4000, 0), col(8000, 0), col(0, 4000), col(4000, 4000), col(8000, 4000), col(0, 8000), col(4000, 8000), col(8000, 8000), col(11000, 4000), col(11000, 8000)];
  const parapet = [{ a: { x: 8000, y: 0 }, b: { x: 11000, y: 0 }, layer: "window" }, { a: { x: 11000, y: 0 }, b: { x: 11000, y: 4000 }, layer: "window" }] as Segment[];
  const edges = [...walls.map((w) => ({ a: w.a, b: w.b, layer: "wall" })), ...parapet] as Segment[];
  const at = (steps?: { min: { x: number; y: number }; max: { x: number; y: number } }[]) => proposeLayout(walls, [], inputs, { archColumns: cols, edges, steps });
  const over = (L: ReturnType<typeof at>) => L.slabs.some((s) => s.min.x < 9500 && s.max.x > 9500 && s.min.y < 2000 && s.max.y > 2000);
  it("is floor when nothing says otherwise, and none when steps stand in it", () => {
    expect(over(at())).toBe(true);
    const L = at([{ min: { x: 9000, y: 500 }, max: { x: 10500, y: 3500 } }]);
    expect(over(L)).toBe(false);
    expect(L.outsideStrips?.length).toBe(1);
    expect(L.warnings.some((w) => w.startsWith("outside-strips:"))).toBe(true);
    // the room beyond it, on its own walls, keeps its slab
    expect(L.slabs.some((s) => s.min.x < 9500 && s.max.x > 9500 && s.min.y < 6000 && s.max.y > 6000)).toBe(true);
  });
});
