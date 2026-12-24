// A section through the structure, the quantities of the whole building, and bar marks (drawings stage 4).
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { designStructure } from "./design";
import { buildDrawingSet, type DrawingSheet } from "./drawings";
import { barSchedule, barScheduleCsv } from "./bbs";
import { buildingQuantities, slabConcretePerM2 } from "./quantities";
import { slabLevels } from "./storeys";
import { PC_PROJECTION, PC_THICKNESS } from "./footings";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Pt, Segment, SlabDesign, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const hall = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const edges = hall.map(seg);
type Item = { k: string; en?: string; layer?: string };
const texts = (s: DrawingSheet) => (s.items as Item[]).filter((i) => i.k === "text").map((i) => i.en ?? "");
function build(inputs: DesignInputs) {
  const L = applySlabEdges(proposeLayout(hall, [], inputs, { edges }), [], edges, inputs);
  const r = designStructure(L, inputs);
  return { L, r, set: buildDrawingSet(L, r, hall, inputs, { project: "t", date: "-" }) };
}
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 4, foundation: "isolated" };
const c = build(inputs);

describe("concrete in a square metre of slab", () => {
  const base = { thickness: 250 } as SlabDesign;
  it("a solid slab: its thickness", () => {
    expect(slabConcretePerM2({ ...base, kind: "solid" })).toBeCloseTo(0.25, 6);
  });
  it("a ribbed slab: the topping and the ribs — less than solid, more than the topping", () => {
    const oneWay = slabConcretePerM2({ ...base, kind: "ribbed", rib: { dir: "X", bars: "", blockH: 200, spacing: 500, width: 100 } });
    expect(oneWay).toBeCloseTo(0.05 + 0.2 * 0.2, 6);
    const twoWay = slabConcretePerM2({ ...base, kind: "ribbed", rib: { dir: "both", bars: "", blockH: 200, spacing: 500, width: 100 } });
    expect(twoWay).toBeCloseTo(0.05 + 0.2 * (1 - 0.8 * 0.8), 6);
    expect(twoWay).toBeGreaterThan(oneWay);
  });
});

describe("the quantities of the building", () => {
  const q = c.set.quantities;
  it("the columns by hand: section × height of the storeys, every column", () => {
    const hand = c.set.levels.reduce((s, t) => s + t.levels.reduce((a, l) => a + t.count * (l.b / 1000) * (l.t / 1000) * (l.toFloor - l.fromFloor + 1) * (inputs.floorHeight / 1000), 0), 0);
    expect(q.rows.find((r) => r.key === "columns")!.concrete).toBeCloseTo(hand, 0);
  });
  it("the footings and the plain concrete under them, by hand", () => {
    const rc = c.set.footings.reduce((s, f) => s + (f.L * f.B * f.h) / 1e9, 0);
    const pc = c.set.footings.reduce((s, f) => s + ((f.L + 2 * PC_PROJECTION) * (f.B + 2 * PC_PROJECTION) * PC_THICKNESS) / 1e9, 0);
    expect(q.rows.find((r) => r.key === "footings")!.concrete).toBeCloseTo(rc, 0);
    expect(q.pc).toBeCloseTo(pc, 0);
  });
  it("the slabs of every floor: the plan area × thickness × the number of slabs", () => {
    const area = c.r.slabs.reduce((s, x) => s + (x.area ?? (x.la * x.lb) / 1e6), 0);
    const slabs = q.rows.find((r) => r.key === "slabs")!;
    // the roof may be a little thinner or thicker: within a tenth
    expect(slabs.concrete / (area * (c.r.slabThickness / 1000) * 4)).toBeGreaterThan(0.9);
    expect(slabs.concrete / (area * (c.r.slabThickness / 1000) * 4)).toBeLessThan(1.1);
    expect(slabs.formwork).toBeCloseTo(area * 4, 0);
  });
  it("totals add up, and the steel is the bar schedule's", () => {
    expect(q.rc).toBeCloseTo(q.rows.filter((r) => r.key !== "plain").reduce((s, r) => s + r.concrete, 0), 0);
    const bbs = barSchedule(c.L, c.r, inputs, c.set.levels, { footings: c.set.footings, ties: c.set.ties, raft: c.set.raft });
    expect(q.steel!.totalKg).toBe(Math.round(bbs.totalKg));
    // a building of this kind: tens of kilograms of steel a cubic metre, not units and not thousands
    expect(q.steel!.perM3).toBeGreaterThan(40);
    expect(q.steel!.perM3).toBeLessThan(250);
    expect(q.blocks).toBe(0);
  });
  it("more floors, more of everything above the ground", () => {
    const tall = build({ ...inputs, floors: 6 }).set.quantities;
    expect(tall.rows.find((r) => r.key === "slabs")!.concrete).toBeGreaterThan(q.rows.find((r) => r.key === "slabs")!.concrete * 1.4);
  });
  it("a ribbed floor has hollow blocks, and less slab concrete than its thickness alone would give", () => {
    const h = build({ ...inputs, system: "hourdi" });
    expect(h.r.slabs.some((s) => s.kind === "ribbed")).toBe(true);
    expect(h.set.quantities.blocks).toBeGreaterThan(100);
    const area = h.r.slabs.reduce((s, x) => s + (x.area ?? (x.la * x.lb) / 1e6), 0);
    expect(h.set.quantities.rows.find((r) => r.key === "slabs")!.concrete).toBeLessThan(area * (h.r.slabThickness / 1000) * 4);
  });
  it("standalone, it is the same as on the set", () => {
    const again = buildingQuantities(c.L, c.r, inputs, c.set);
    expect(again.rows).toEqual(q.rows);
    expect(again.steel).toBeNull();
  });
});

describe("the quantities sheet and the section sheet are in the set", () => {
  it("the quantities sheet lists every item, the totals and the rule", () => {
    const s = c.set.sheets.find((x) => x.title.en === "QUANTITIES")!;
    const t = texts(s);
    expect(t).toContain(c.set.quantities.rc.toFixed(1));
    expect(t.some((x) => x.includes("not a contractor's bill"))).toBe(true);
    expect(t.some((x) => x.includes("kg of steel per m³"))).toBe(true);
  });
  it("the section shows every slab's level, the datum, and says what it does not show", () => {
    const s = c.set.sheets.find((x) => x.title.en.startsWith("STRUCTURAL SECTION ALONG AXIS"))!;
    expect(s).toBeDefined();
    const t = texts(s);
    for (const m of slabLevels(inputs)) expect(t).toContain(`+${m.toFixed(2)}`);
    expect(t).toContain("0.00");
    expect(t.some((x) => x.includes("not known to the design and are not drawn"))).toBe(true);
    // a footing and a column of the axis are named on it
    expect(t.some((x) => /^F\d/.test(x))).toBe(true);
    expect(t.some((x) => /^C\d/.test(x))).toBe(true);
  });
  it("on a raft the section shows the raft", () => {
    const r = build({ ...inputs, floors: 6, foundation: "raft" });
    const s = r.set.sheets.find((x) => x.title.en.startsWith("STRUCTURAL SECTION ALONG AXIS"))!;
    expect(texts(s).some((x) => x.startsWith("RAFT t="))).toBe(true);
    expect(r.set.quantities.rows.some((q) => q.key === "raft")).toBe(true);
    expect(r.set.quantities.rows.some((q) => q.key === "footings")).toBe(false);
  });
});

describe("bar marks", () => {
  const bbs = barSchedule(c.L, c.r, inputs, c.set.levels, { footings: c.set.footings, ties: c.set.ties, raft: c.set.raft });
  it("every row has its own number, in order", () => {
    expect(bbs.rows.map((r) => r.no)).toEqual(bbs.rows.map((_, i) => i + 1));
  });
  it("stirrups and ties carry their two sides", () => {
    for (const r of bbs.rows.filter((x) => x.shape === "stirrup")) expect(r.dims).toMatch(/^\d+×\d+$/);
    expect(bbs.rows.some((x) => x.shape === "stirrup")).toBe(true);
  });
  it("the CSV has the mark and the sides", () => {
    const csv = barScheduleCsv(bbs, (k) => k, inputs.floors);
    expect(csv).toContain("No.,");
    expect(csv).toContain("a×b mm");
  });
});
