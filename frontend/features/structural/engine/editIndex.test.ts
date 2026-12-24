// An element on the plan carries its index on the grid WITH the axes of the columns drawn off the axes. The stored
// edits do not have those axes. A column or a beam switched off by that index must still be the one the engineer
// picked — found on a real mosque, where after one drawn column 37 of 43 columns stayed when deleted and the
// neighbour went instead.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import { NO_EDITS, type LayoutEdits } from "./edits";
import { bakeFreeAxes, resolveFreeColumns } from "./freeElements";
import type { DesignInputs, Layout, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const hall = [wall(0, 0, 16000, 0), wall(16000, 0, 16000, 8000), wall(0, 8000, 16000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000), wall(12000, 0, 12000, 8000)];
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 2 };
const edges = hall.map(seg);
const auto = proposeLayout(hall, [], inputs, { edges });
const BX = auto.grid.x.map((g) => g.pos), BY = auto.grid.y.map((g) => g.pos);

/** the floor as the page builds it from the stored edits */
function build(edits: LayoutEdits): Layout {
  const res = resolveFreeColumns(edits, BX, BY);
  return proposeLayout(hall, [], inputs, { edges, gridX: res.edits.gridX ?? BX, gridY: res.edits.gridY ?? BY, columnOverrides: res.edits.columns, beamOverrides: res.edits.beams, columnSizes: res.sizes });
}
/** the page's delete of a column and of a beam: the key is the element's index on the plan, written on the baked edits */
const deleteColumn = (e0: LayoutEdits, c: { xi: number; yi: number }): LayoutEdits => { const e = bakeFreeAxes(e0, BX, BY); return { ...e, columns: { ...e.columns, [`${c.xi},${c.yi}`]: false } }; };
const at = (L: Layout, p: Pt) => L.columns.some((c) => Math.hypot(c.at.x - p.x, c.at.y - p.y) < 5);

// a column drawn inside the first bay, off both axes: an axis of its own is added through it in each direction
const drawn: LayoutEdits = { ...NO_EDITS, free: { columns: [{ uid: "fc-1", at: { x: 2000, y: 3000 }, w: 300, h: 300 }] } };

describe("an edit keyed by a grid index, after a column was drawn off the axes", () => {
  it("the drawn column adds an axis, so what is on the plan beyond it carries a moved index", () => {
    const L = build(drawn);
    expect(L.grid.x.length).toBe(BX.length + 1);
    expect(at(L, { x: 2000, y: 3000 })).toBe(true);
  });

  it("every column deleted by its index on the plan is the one that goes — and no other", () => {
    const L = build(drawn);
    for (const c of L.columns.filter((q) => !(Math.abs(q.at.x - 2000) < 5 && Math.abs(q.at.y - 3000) < 5))) {
      const after = build(deleteColumn(drawn, c));
      expect(at(after, c.at), `${c.id} at ${c.at.x},${c.at.y} still there`).toBe(false);
      const others = L.columns.filter((q) => q !== c && !at(after, q.at));
      expect(others.map((q) => q.id), `deleting ${c.id} took others`).toEqual([]);
    }
  });

  it("written on the stored edits as they are, the same delete misses: the fault this guards against", () => {
    const L = build(drawn);
    const far = L.columns.find((c) => c.at.x > 2000 + 5 && c.at.x < 16000 - 5)!;
    const wrong = build({ ...drawn, columns: { ...drawn.columns, [`${far.xi},${far.yi}`]: false } });
    expect(at(wrong, far.at)).toBe(true);
  });

  it("a beam switched off by its index on the plan is the one that goes", () => {
    const L = build(drawn);
    const gx = L.grid.x.map((g) => g.pos), gy = L.grid.y.map((g) => g.pos);
    const b = L.beams.find((q) => Math.abs(q.a.y - q.b.y) < 1 && Math.min(q.a.x, q.b.x) >= 8000 - 1)!;
    const line = gy.findIndex((v) => Math.abs(v - b.a.y) < 1), from = gx.findIndex((v) => Math.abs(v - Math.min(b.a.x, b.b.x)) < 1), to = gx.findIndex((v) => Math.abs(v - Math.max(b.a.x, b.b.x)) < 1);
    const e = bakeFreeAxes(drawn, BX, BY);
    const beams: Record<string, boolean> = { ...e.beams };
    for (let k = from; k < to; k++) beams[`X:${line},${k}`] = false;
    const after = build({ ...e, beams });
    const mid = { x: (b.a.x + b.b.x) / 2, y: b.a.y };
    expect(after.beams.some((q) => Math.abs(q.a.y - mid.y) < 1 && Math.abs(q.b.y - mid.y) < 1 && Math.min(q.a.x, q.b.x) < mid.x && Math.max(q.a.x, q.b.x) > mid.x)).toBe(false);
  });

  it("the drawn column is still the engineer's own after the axes are baked: deleting it leaves no column behind", () => {
    const baked = bakeFreeAxes(drawn, BX, BY);
    expect(at(build(baked), { x: 2000, y: 3000 })).toBe(true);
    const gone = build({ ...baked, free: { ...baked.free, columns: [] } });
    expect(at(gone, { x: 2000, y: 3000 })).toBe(false);
  });

  it("with no column drawn off the axes the edits are not touched", () => {
    const e: LayoutEdits = { ...NO_EDITS, columns: { "1,0": false } };
    expect(bakeFreeAxes(e, BX, BY)).toBe(e);
    const onAxis: LayoutEdits = { ...NO_EDITS, free: { columns: [{ uid: "fc-2", at: { x: BX[1] + 20, y: BY[0] + 10 }, w: 300, h: 300 }] } };
    expect(bakeFreeAxes(onAxis, BX, BY)).toBe(onAxis);
  });
});
