// The load of a planted column goes to the ground through its transfer beam: in the 3-D model, on the columns that
// hold the beam, and on their footings. (Found by the benchmark of December 2026: the model stood the column on the
// foundations, and its load was on no other column.)
import { describe, expect, it } from "vitest";
import { analyzeModel, buildModel } from "./buildingModel";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { designFootings } from "./footings";
import { proposeLayout } from "./layout";
import { checkModelsAgree } from "./modelAgreement";
import { concreteSolids } from "./solids";
import { TEST_INPUTS } from "./testInputs";
import { toS2k, toE2k, withLateralCombos } from "./modelExport";
import type { Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const walls = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const inputs = { ...TEST_INPUTS, floors: 4, system: "solid" as const };
const L = proposeLayout(walls, [], inputs, { edges: walls.map((w) => ({ a: w.a, b: w.b, layer: "WALL" })) });
const at = (x: number, y: number) => L.columns.find((c) => c.at.x === x && c.at.y === y)!.id;
const mid = at(4000, 0), left = at(0, 0), right = at(8000, 0);
const before = designStructure(L, inputs), d = designStructure(L, inputs, { planted: [{ id: mid, share: 0.75 }] });
const model = buildModel(L, d, inputs), res = analyzeModel(model);
const uls = res.combine(model.combos[0].factors);

describe("a planted column's load path", () => {
  it("the model has no column under the beam, and the beam's own section in the slab it stands on", () => {
    expect(model.members.filter((m) => m.ref === mid).map((m) => model.storeys[m.storey].name)).toEqual(["F2", "F3", "ROOF"]);
    const tb = d.transfers![0], ms = model.members.filter((m) => m.ref === tb.id);
    expect(tb.below).toBe(1);
    expect(ms).toHaveLength(2);
    expect(ms.every((m) => m.b === tb.b0 && m.h === tb.h && model.storeys[m.storey].name === "F1")).toBe(true);
    expect(model.notes.some((n) => n.startsWith("floating"))).toBe(false);
  });

  it("nothing is lost on the way: the feet carry the whole building", () => {
    expect(d.model3d!.equilibrium).toBeCloseTo(1, 3);
    expect(d.model3d!.stability!.worstPattern).toBeLessThan(0.005);
    expect(d.model3d!.stability!.worstStorey).toBeLessThan(0.01);
  });

  it("the columns that hold the beam, and their footings, are designed for its reactions", () => {
    const col = (q: typeof d, id: string) => q.columns.find((c) => c.id === id)!;
    const foot = (id: string) => uls.ends[model.members.findIndex((m) => m.ref === id && m.storey === 0)].i[0];
    for (const id of [left, right]) {
      expect(col(d, id).pu).toBeGreaterThan(col(before, id).pu + 0.35 * d.transfers![0].P);
      expect(col(d, id).pu).toBeGreaterThanOrEqual(0.95 * foot(id));
      expect(col(d, id).transferM!.strong + col(d, id).transferM!.weak).toBeGreaterThan(0);
      expect(col(d, id).ok || d.warnings.some((w) => w.startsWith("transfer-column-failed"))).toBe(true);
    }
    const f = designFootings(L, d, inputs, () => "X", { keepIsolated: true }).footings;
    expect(f.flatMap((x) => (x.parts ? x.parts.map((p) => p.id) : [x.id]))).not.toContain(mid);
    const soil = f.reduce((s, x) => s + x.pWork, 0) * 1.5, all = L.columns.filter((c) => c.id !== mid).reduce((s, c) => s + foot(c.id), 0);
    expect(soil).toBeGreaterThanOrEqual(0.99 * all);
  });

  it("the beam is sized for no less than the 3-D analysis finds in it", () => {
    const tb = d.transfers![0], f = d.model3d!.transfers!.get(mid)!;
    expect(tb.mu).toBeGreaterThanOrEqual(f.pos);
    expect(tb.vu).toBeGreaterThanOrEqual(f.v);
    expect(tb.ok).toBe(true);
  });

  it("the sheets, the 3-D view and the load balance follow", () => {
    expect(d.validation!.items.filter((i) => i.status === "fail").map((i) => i.id + ": " + i.detail)).toEqual([]);
    expect(checkModelsAgree(L, d, model, concreteSolids(model)).items.filter((i) => i.kind === "column" && i.status !== "agree")).toEqual([]);
    // the setting-out plan and the foundations have one column fewer, and say where it starts
    const set = (q: typeof d) => buildDrawingSet(L, q, walls, inputs, { project: "t", date: "-" }).sheets;
    const [a, b] = [set(before), set(d)];
    const columnsOn = (s: (typeof a)[number]) => s.items.filter((i) => i.layer === "COLUMN" && i.k === "rect").length;
    expect(b.length).toBeGreaterThan(5);
    for (const k of [0, 1]) expect(columnsOn(b[k])).toBe(columnsOn(a[k]) - 1);
    expect(JSON.stringify(b[0].items)).toContain(`العمود ${mid} غير موقّع هنا`);
    expect(JSON.stringify(a[0].items)).not.toContain("غير موقّع هنا");
  });

  it("a building with no planted column is designed as it was", () => {
    expect(designStructure(L, inputs, { planted: [] })).toEqual(before);
  });
});

describe("the export files", () => {
  const turned = { ...L, columns: L.columns.map((c) => (c.id === left ? { ...c, arch: { w: 600, h: 300, angle: 30 } as never } : c)) };
  const r = designStructure(turned, inputs), m = withLateralCombos(buildModel(turned, r, inputs), r, inputs);
  it("a turned column is turned in the SAP2000 file as in the ETABS one", () => {
    const rows = toS2k(m, "t").split("\r\n").filter((l) => l.includes("AdvanceAxes="));
    expect(rows).toHaveLength(inputs.floors);
    expect(rows.every((l) => l.includes(`Frame=${left}-`) && l.includes("Angle=30 "))).toBe(true);
    expect(toE2k(m, "t").split("\r\n").filter((l) => l.includes("LINEASSIGN") && l.endsWith("ANG 30"))).toHaveLength(inputs.floors);
  });
  it("the earthquake's and the wind's combinations are in both files", () => {
    expect(m.combos.length).toBeGreaterThan(10);
    for (const text of [toS2k(m, "t"), toE2k(m, "t")]) for (const c of m.combos) expect(text).toContain(c.name);
    expect(m.combos.some((c) => c.factors.EQX && c.factors.TQX)).toBe(true);
  });
});
