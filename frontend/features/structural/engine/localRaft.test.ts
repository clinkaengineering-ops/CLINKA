// A large group of joined footings on an otherwise open floor (P-212), and a column that stands clear of the building (P-213)
import { describe, expect, it } from "vitest";
import { buildModel } from "./buildingModel";
import { designStructure } from "./design";
import { standsApart } from "./floorDesign";
import { designFootings } from "./footings";
import { proposeLayout } from "./layout";
import { raftMoments, type RaftColumn } from "./raftSprings";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, DesignResult, Layout, Wall } from "./types";

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const X = [0, 5000, 10000, 15000, 20000, 25000, 30000], Y = [0, 5000, 10000, 15000, 20000];
const walls = [...X.map((x) => wall(x, 0, x, 20000)), ...Y.map((y) => wall(0, y, 30000, y))];
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 2, soilBearing: 150 };
const layout: Layout = proposeLayout(walls, [], inputs), design = designStructure(layout, inputs);

/** eight light columns in two rows 0.9 m apart, in the middle of a bay */
const crowd = (() => {
  const c0 = layout.columns[0], d0 = design.columns.find((c) => c.id === c0.id)!;
  const at = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ id: `P${k}`, at: { x: 11000 + 1200 * (k % 4), y: 11900 + 900 * (k >> 2) } }));
  return {
    layout: { ...layout, columns: [...layout.columns, ...at.map((p) => ({ ...c0, ...p }))] } as Layout,
    design: { ...design, lateral: undefined, columns: [...design.columns, ...at.map((p) => ({ ...d0, id: p.id }))] } as DesignResult,
    ids: at.map((p) => p.id),
  };
})();

describe("a large group of joined footings", () => {
  const { footings, warnings } = designFootings(crowd.layout, crowd.design, inputs, () => "X");
  const pad = footings.find((f) => (f.parts?.length ?? 0) > 6);
  it("P-212: has a small raft of its own where the rest of the floor is open, and the building none", () => {
    expect(warnings).not.toContain("raft-recommended");
    expect(pad).toBeDefined();
    for (const id of crowd.ids) expect(pad!.parts!.some((p) => p.id === id)).toBe(true);
    expect(footings.filter((f) => !f.parts).length).toBeGreaterThan(15);
  });
  it("the soil carries it at its harder corner, and every column stands on it", () => {
    const w = pad!.pWork, on = pad!.parts!.map((p) => ({ ...p, n: footingLoad(p.id) })), sum = on.reduce((s, p) => s + p.n, 0);
    const ex = Math.abs(on.reduce((s, p) => s + p.n * p.dx, 0) / sum), ey = Math.abs(on.reduce((s, p) => s + p.n * p.dy, 0) / sum);
    const q = ((1.1 * w) / ((pad!.L / 1000) * (pad!.B / 1000))) * (1 + (6 * ex) / pad!.L + (6 * ey) / pad!.B);
    expect(q).toBeLessThanOrEqual(inputs.soilBearing * 1.01);
    for (const p of pad!.parts!) { expect(Math.abs(p.dx) + p.w / 2).toBeLessThanOrEqual(pad!.L / 2); expect(Math.abs(p.dy) + p.d / 2).toBeLessThanOrEqual(pad!.B / 2); }
    expect(pad!.top).toBeDefined();
  });
  it("its cells are small enough: half their size changes its moments by less than 8 %", () => {
    const cols: RaftColumn[] = crowd.ids.map((id, k) => ({ id, at: { x: 1000 + 1200 * (k % 4), y: 1000 + 1200 * (k >> 2) }, w: 300, d: 600, p: 500 }));
    const solve = (cell: number) => raftMoments([{ x0: 0, y0: 0, x1: 5600, y1: 3200 }], 5.6 * 3.2, 500, 22e6, 150, cols, 1200, undefined, cell)!;
    const a = solve(300), b = solve(150), most = (r: typeof a) => Math.max(r.bottomField, ...r.under.map((u) => u.m));
    expect(Math.abs(most(a) / most(b) - 1)).toBeLessThan(0.08);
    expect(a.equilibrium).toBeCloseTo(1, 2);
  });
});
const footingLoad = (id: string) => crowd.design.columns.find((c) => c.id === id)!.pu;

describe("a column that stands clear of the building", () => {
  const far = { ...layout.columns[0], id: "FAR", xi: 99, yi: 99, at: { x: 60000, y: 10000 } };
  const lay: Layout = { ...layout, columns: [...layout.columns, far] }, r = designStructure(lay, inputs);
  it("is told from the building's own, edge columns included", () => {
    expect(lay.columns.filter((c) => standsApart(lay, c.at)).map((c) => c.id)).toEqual(["FAR"]);
  });
  it("P-213: takes none of the building's earthquake, does not move its centre of stiffness, and is named", () => {
    const m = (d: DesignResult, id: string) => d.lateral!.columnMoments.find((c) => c.id === id)!;
    expect(m(r, "FAR")).toMatchObject({ strong: 0, weak: 0 });
    expect(r.lateral!.torsion?.cr.x).toBe(design.lateral!.torsion?.cr.x);
    expect(r.lateral!.torsion!.worst.id).not.toBe("FAR");
    expect(r.warnings.some((w) => w === "lateral-column-apart:FAR")).toBe(true);
    expect(design.warnings.some((w) => w.startsWith("lateral-column-apart"))).toBe(false);
  });
  it("the slab does not hold it in the 3-D model", () => {
    const model = buildModel(lay, r, inputs), at = model.nodes.flatMap((n, i) => (Math.abs(n.x - 60) < 0.01 ? [i] : []));
    expect(at.length).toBeGreaterThan(0);
    for (const d of model.diaphragms) for (const i of at) expect(d.slaves).not.toContain(i);
  });
});
