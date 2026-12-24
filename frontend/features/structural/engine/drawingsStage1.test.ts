// The sheet as Egyptian offices issue it (drawings stage 1): each column's faces from its axes, a level table, top
// steel at the slab's outer edges — the same on the sheet and in the bar schedule — and the notes of each sheet.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { designStructure, slabBars } from "./design";
import { buildDrawingSet, levelRows, type DrawingSheet } from "./drawings";
import { barSchedule } from "./bbs";
import { edgeTops, edgeTopBars, EDGE_TOP_REACH } from "./slabDetailing";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const hall = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const edges = hall.map(seg);
type Item = { k: string; en?: string; layer?: string };
const texts = (s: DrawingSheet) => (s.items as Item[]).filter((i) => i.k === "text").map((i) => i.en ?? "");

function build(inputs: DesignInputs) {
  const L = applySlabEdges(proposeLayout(hall, [], inputs, { edges }), [], edges, inputs);
  const r = designStructure(L, inputs);
  const set = buildDrawingSet(L, r, hall, inputs, { project: "t", date: "-" });
  return { L, r, set, slab: set.sheets.find((s) => s.title.en.startsWith("TYPICAL FLOOR SLAB"))!, cols: set.sheets[0] };
}
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 4 };
const c = build(inputs);

describe("each column's faces from its axes are written on the setting-out sheet", () => {
  it("one line a column, and the two faces along each axis add up to the column's size", () => {
    const lines = texts(c.cols).filter((t) => /^X [\d.]+\+[\d.]+ {2}Y [\d.]+\+[\d.]+$/.test(t));
    expect(lines.length).toBe(c.L.columns.length);
    const sizes = new Set(c.r.columns.map((k) => [k.b / 10, k.t / 10].sort((a, b) => a - b).join("x")));
    for (const l of lines) {
      const [, xa, xb, ya, yb] = /^X ([\d.]+)\+([\d.]+) {2}Y ([\d.]+)\+([\d.]+)$/.exec(l)!.map(Number);
      expect(sizes.has([xa + xb, ya + yb].sort((a, b) => a - b).join("x"))).toBe(true);
    }
  });
});

describe("the level table", () => {
  it("storeys of one height in a row are one line; the levels are the slabs' own", () => {
    expect(levelRows({ ...inputs, floorHeight: 3000, groundHeight: undefined, storeyHeights: undefined })).toEqual([{ from: 1, to: 4, h: 3000, lo: 3, hi: 12 }]);
    const mixed = levelRows({ ...inputs, floors: 3, storeyHeights: [4000, 3000, 3000] });
    expect(mixed).toEqual([{ from: 1, to: 1, h: 4000, lo: 4, hi: 4 }, { from: 2, to: 3, h: 3000, lo: 7, hi: 10 }]);
  });
  it("is on the columns sheet, and says what its datum is and what it does not know", () => {
    const t = texts(c.cols);
    expect(t).toContain("LEVELS (above the top of the footings)");
    expect(t.some((x) => x.startsWith("Datum 0.00 = top of the reinforced footings") && x.includes("not known to this design"))).toBe(true);
  });
});

describe("top steel along the slab's outer edges", () => {
  it("half the bottom steel across the edge, never under the slab's minimum; a fifth of the span", () => {
    const b = slabBars(900);
    expect(edgeTopBars(b).area).toBeGreaterThanOrEqual(0.5 * b.area);
    expect(edgeTopBars(slabBars(100)).count).toBeGreaterThanOrEqual(5);
    expect(EDGE_TOP_REACH).toBe(0.2);
  });
  it("an outer panel has it on its outer sides only; an inner side has none", () => {
    const corner = c.L.slabs.find((p) => p.min.x === 0 && p.min.y === 0)!;
    const s = c.r.slabs.find((x) => x.id === corner.id)!;
    const sides = edgeTops(corner, s).map((e) => e.side).sort();
    expect(sides).toEqual((["left", "right", "bottom", "top"] as const).filter((k) => !corner.cont[k]).sort());
    expect(sides).toContain("left");
    expect(sides).not.toContain("right");
  });
  it("is drawn on the slab sheet with its steel and length, and ordered in the bar schedule", () => {
    const want = c.L.slabs.flatMap((p) => { const s = c.r.slabs.find((x) => x.id === p.id)!; return p.poly ? [] : edgeTops(p, s).map((e) => `${e.bars.label} TOP EDGE L=${(e.reach / 1000).toFixed(2)}`); });
    expect(want.length).toBeGreaterThan(0);
    const drawn = texts(c.slab).filter((t) => t.includes(" TOP EDGE L="));
    expect(drawn.sort()).toEqual(want.sort());
    const bbs = barSchedule(c.L, c.r, inputs, c.set.levels);
    // the typical floor's own rows (the roof has its own, under its own marks)
    const ids = new Set(c.L.slabs.map((p) => p.id));
    const rows = bbs.rows.filter((r) => r.bar === "top-outer" && ids.has(r.mark));
    expect(rows.length).toBe(want.length);
    for (const r of rows) expect(r.length).toBeLessThan(3);
  });
  it("ribbed panels have none (their own top mesh)", () => {
    const h = build({ ...inputs, system: "hourdi" });
    expect(texts(h.slab).some((t) => t.includes(" TOP EDGE L="))).toBe(false);
  });
});

describe("the notes of the sheets", () => {
  it("say how many floors the design is for, on the columns and the foundation sheets", () => {
    expect(texts(c.cols).some((t) => t.includes("Designed for 4 floor slabs only"))).toBe(true);
    expect(texts(c.set.sheets[1]).some((t) => t.includes("Foundations designed to carry 4 floor slabs only"))).toBe(true);
  });
  it("say that a reducing column keeps its centre, and that a fixed face is the engineer's to set", () => {
    expect(texts(c.cols).some((t) => t.includes("reduces equally about its axes") && t.includes("the engineer fixes that face"))).toBe(true);
  });
  it("the slab sheet names its loads and points to the level table", () => {
    const t = texts(c.slab);
    expect(t.some((x) => x.includes(`live load of ${inputs.liveLoad} kN/m²`))).toBe(true);
    expect(t.some((x) => x.includes("level table on sheet S-01"))).toBe(true);
  });
});
