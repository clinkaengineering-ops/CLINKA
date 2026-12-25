// A column the engineer draws changes the plan where it stands — and nowhere else.
import { describe, expect, it } from "vitest";
import { hostLines } from "./guestAxes";
import { bakeFreeAxes } from "./freeElements";
import { layoutWithEdits, type Loaded, finishLayout } from "./planLayout";
import { proposeWithSystems } from "./systemChoice";
import { designSlopedBeams } from "./slopedBeams";
import { TEST_INPUTS } from "./testInputs";
import type { LayoutEdits } from "./edits";
import type { Layout, ParsedDrawing, Pt, Segment, Wall } from "./types";

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" }) as Wall;
const col = (x: number, y: number) => ({ at: { x, y }, w: 400, h: 400 });
// 20 × 15 m, columns every 5 m, its right side sloped from (20, 0) to (17, 15); half a wall in one bay
const sloped = { a: { x: 20000, y: 0 }, b: { x: 17000, y: 15000 }, thickness: 250 };
const walls = [wall(0, 0, 20000, 0), wall(0, 0, 0, 15000), wall(0, 15000, 17000, 15000), wall(5000, 0, 5000, 15000), wall(10000, 5000, 12800, 5000)];
const archColumns = [0, 5000, 10000, 15000].flatMap((x) => [0, 5000, 10000, 15000].map((y) => col(x, y))).concat([col(20000, 0)]);
const edges = [...walls, sloped].map((w) => ({ a: w.a, b: w.b, layer: "wall" })) as Segment[];
const drawing = { segments: edges, texts: [], arcs: [], bounds: { min: { x: 0, y: 0 }, max: { x: 20000, y: 15000 } }, layers: [], unitScale: 1, unitSource: "header" } as unknown as ParsedDrawing;
const loaded = { name: "t", sheetTitle: "t", drawing, walls, doors: [], archColumns, edges, offAxis: [sloped], openings: [], stairs: [], roundStairs: [], rooms: [], axes: null } as unknown as Loaded;
const inputs = { ...TEST_INPUTS, maxSpan: 6000, minSpan: 3000 };

const p = (q: Pt) => `${Math.round(q.x)},${Math.round(q.y)}`;
const beams = (l: Layout) => l.beams.map((b) => `${p(b.a)}>${p(b.b)}`).sort();
const slabs = (l: Layout) => l.slabs.map((s) => `${p(s.min)}>${p(s.max)} ${(s.area ?? 0).toFixed(1)} ${(s.poly ?? []).length}`).sort();

for (const [name, opts] of [["the architect's columns", { archColumns }], ["the platform's columns", {}]] as const)
  describe(`a column drawn off the axes, on ${name}`, () => {
    const base = { ...opts, edges, offAxisWalls: [sloped] };
    const auto = finishLayout(proposeWithSystems(walls, [], inputs, base), loaded, inputs);
    const withColumn = (at: Pt, more: Partial<LayoutEdits> = {}) => layoutWithEdits(loaded, auto, { columns: {}, ...more, free: { columns: [{ uid: "fc-1", at, w: 300, h: 600 }] } }, inputs, base);

    it("in the middle of a room: the same beams and slabs everywhere, and one column more", () => {
      const l = withColumn({ x: 7300, y: 7300 });
      expect(l.columns.length).toBe(auto.columns.length + 1);
      expect(l.columns.find((c) => c.freeUid === "fc-1")!.at).toEqual({ x: 7300, y: 7300 });
      expect(beams(l)).toEqual(beams(auto));
      expect(slabs(l)).toEqual(slabs(auto));
    });
    it("the beam under the sloped edge keeps its share of the slab", () => {
      const share = (l: Layout) => designSlopedBeams(l, 160, inputs, [sloped]).map((b) => b.slab);
      // (on the platform's own columns the edge beam is a beam of the grid, moved onto the wall)
      if ("archColumns" in opts) expect(share(auto)[0]).toBeGreaterThan(0);
      expect(share(withColumn({ x: 7300, y: 7300 }))).toEqual(share(auto));
    });
    it("on a beam: that beam becomes two, and nothing else changes", () => {
      const on = auto.beams.find((b) => b.axis === "X" && b.a.y === 0 && b.length >= 4000)!, x = on.a.x + 2300;
      const l = withColumn({ x, y: 0 });
      const gone = beams(auto).filter((b) => !beams(l).includes(b)), made = beams(l).filter((b) => !beams(auto).includes(b));
      expect(gone).toEqual([`${p(on.a)}>${p(on.b)}`]);
      expect(made.sort()).toEqual([`${p(on.a)}>${x},0`, `${x},0>${p(on.b)}`].sort());
      expect(slabs(l)).toEqual(slabs(auto));
    });
    it("the axes stay the column's own when another edit writes them down, and after it is deleted", () => {
      const e: LayoutEdits = { columns: {}, free: { columns: [{ uid: "fc-1", at: { x: 7300, y: 7300 }, w: 300, h: 600 }] } };
      const baked = bakeFreeAxes(e, auto.grid.x.map((g) => g.pos), auto.grid.y.map((g) => g.pos));
      expect(baked.guests).toEqual({ x: [7300], y: [7300] });
      const after = layoutWithEdits(loaded, auto, { ...baked, free: {} }, inputs, base);
      expect(beams(after)).toEqual(beams(auto));
      expect(slabs(after)).toEqual(slabs(auto));
    });
  });

it("cells between guest axes belong to the cell of the building's own axes", () => {
  const h = hostLines([0, 100, 200, 300], [100]);
  expect(h.pos).toEqual([0, 200, 300]);
  expect(h.of).toEqual([0, 0, 1]);
  // the outermost axes are the building's whatever is said
  expect(hostLines([0, 100], [0, 100]).pos).toEqual([0, 100]);
});
