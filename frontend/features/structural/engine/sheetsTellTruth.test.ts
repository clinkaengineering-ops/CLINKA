// What leaves the platform says what the design is (audit of January 2027: DL-02 to DL-05).
import { describe, expect, it } from "vitest";
import { barSchedule } from "./bbs";
import { buildModel, lateralCombos } from "./buildingModel";
import { layoutLine } from "./cadArabic";
import { withCode } from "./codes/active";
import { coreOf } from "./coreShapes";
import { designStructure } from "./design";
import { buildDrawingSet, type DrawingSet } from "./drawings";
import { proposeLayout } from "./layout";
import { toE2k, toS2k, withLateralCombos } from "./modelExport";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, DesignResult, Layout, Pt, Wall } from "./types";
import { wallBarPlaces, wallBars } from "./wallSheets";

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const walls = [...[0, 5000, 10000, 15000, 20000].map((x) => wall(x, 0, x, 15000)), ...[0, 5000, 10000, 15000].map((y) => wall(0, y, 20000, y))];
const U = coreOf([[6000, 6000], [8600, 6000], [8600, 8400], [8400, 8400], [8400, 6200], [6200, 6200], [6200, 8400], [6000, 8400]].map(([x, y]): Pt => ({ x, y })))!;
const inputs = { ...TEST_INPUTS, floors: 4, soilBearing: 200 } as DesignInputs;
const plain = proposeLayout(walls, [], inputs), cored: Layout = { ...plain, cores: [U] };
const core = designStructure(cored, inputs), bare = designStructure(plain, inputs);
const draw = (l: Layout, d: DesignResult) => buildDrawingSet(l, d, walls, inputs, { project: "t", date: "-" });
const schedule = (l: Layout, d: DesignResult, s: DrawingSet) => barSchedule(l, d, inputs, s.levels, { footings: s.raft ? [] : s.footings, ties: s.ties, raft: s.raft });
const texts = (s: DrawingSet["sheets"][number]) => s.items.flatMap((i) => (i.k === "text" ? [i] : []));
const RED = /^NOT ADEQUATE, NOT FOR CONSTRUCTION: /;
const coreSet = draw(cored, core), bareSet = draw(plain, bare);

describe("DL-02: the analysis files of a building with concrete walls have its earthquake's and wind's combinations", () => {
  it("the same ones the analysis itself was run for", () => {
    const model = buildModel(cored, core, inputs)!, out = withLateralCombos(model, core, inputs), used = withCode(inputs.profile, () => lateralCombos(core, model.walled));
    expect(model.walled).toBe(true);
    expect(used.length).toBeGreaterThan(10);
    expect(out.combos.slice(model.combos.length).map((c) => c.factors)).toEqual(used);
    for (const text of [toE2k(out, "t"), toS2k(out, "t")]) expect(text).toContain(`LAT${used.length}`);
  });
});

describe("DL-04: every concrete wall has its section and its elevation", () => {
  const sheets = coreSet.sheets.filter((s) => s.title.en.startsWith("CONCRETE WALLS DETAILS"));
  it("each wall by name, with the numbers of its bars in the schedule", () => {
    const said = sheets.flatMap(texts).map((t) => t.en), rows = schedule(cored, core, coreSet).rows.filter((r) => r.element === "core-wall");
    expect(core.lateral!.walls.length).toBeGreaterThan(0);
    for (const w of core.lateral!.walls) {
      expect(said.some((t) => t.startsWith("WALL ") && new RegExp(`\\b${w.id}\\b`).test(t)), w.id).toBe(true);
      const b = wallBars(w)!;
      expect(said.some((t) => t.includes(`${b.n}Φ${b.d}`))).toBe(true);
    }
    expect(rows.length).toBeGreaterThan(0);
    expect(said.some((t) => t.includes("Numbers in the bar bending schedule: "))).toBe(true);
  });
  it("as many bars in the section as the schedule orders, all inside the concrete and clear of each other", () => {
    const rows = schedule(cored, core, coreSet).rows;
    for (const w of core.lateral!.walls) {
      const at = wallBarPlaces(w), of = (bar: string) => rows.find((r) => r.element === "core-wall" && r.mark === w.id && r.bar === bar)?.perMember ?? 0;
      expect(at.filter((p) => p.end)).toHaveLength(of("end-vertical"));
      expect(at.filter((p) => !p.end)).toHaveLength(of("vertical"));
      for (const p of at) { expect(Math.min(p.at.x, w.length - p.at.x, p.at.y, w.thickness - p.at.y)).toBeGreaterThanOrEqual(25 + p.dia / 2); for (const q of at) if (q !== p) expect(Math.hypot(p.at.x - q.at.x, p.at.y - q.at.y)).toBeGreaterThan((p.dia + q.dia) / 2); }
    }
  });
  it("none in a building without them, and every sheet has its own number", () => {
    expect(bareSet.sheets.some((s) => s.title.en.startsWith("CONCRETE WALLS DETAILS"))).toBe(false);
    expect(new Set(coreSet.sheets.map((s) => s.no)).size).toBe(coreSet.sheets.length);
  });
});

describe("DL-03: an element that does not carry its load is not drawn as one that does", () => {
  const bar = { count: 2, dia: 12, area: 226, label: "2Φ12" };
  const weak = { id: "SB1", a: { x: 1000, y: 2500 }, b: { x: 4000, y: 2500 }, length: 3000, spans: 1, b0: 200, h: 250, wu: 40, mPos: 49.2, mNeg: 0, vu: 60, bottom: bar, top: bar, stirrups: "—", ok: false, slab: 1, deflection: { total: 0, allowed: 0, ok: false }, supports: [] };
  const set = (b: object) => { const d = { ...bare, slopedBeams: [{ ...weak, ...b }] } as unknown as DesignResult, s = draw(plain, d); return { s, rows: schedule(plain, d, s).rows.filter((r) => r.mark === "SB1"), sheet: s.sheets.find((q) => q.title.en.startsWith("BEAMS UNDER SLOPED WALLS"))! }; };
  it("a drawn beam with no design: in red on its sheet, no bars in its table, none in the schedule", () => {
    const r = set({}), said = texts(r.sheet);
    expect(said.filter((t) => RED.test(t.en)).map((t) => t.en)).toEqual(["NOT ADEQUATE, NOT FOR CONSTRUCTION: SB1"]);
    expect(said.some((t) => t.en === "NOT ADEQUATE")).toBe(true);
    expect(said.some((t) => t.en === "2Φ12")).toBe(false);
    expect(r.rows).toEqual([]);
  });
  it("the same beam when it holds: its bars, and nothing in red", () => {
    const r = set({ ok: true, stirrups: "5Φ8/m'" });
    expect(texts(r.sheet).some((t) => RED.test(t.en))).toBe(false);
    expect(r.rows.length).toBeGreaterThanOrEqual(3);
  });
  it("a roof truss past its strength", () => {
    const given = { ...inputs, special: { truss: { span: 40, depth: 1.5, spacing: 8, dead: 1, live: 1.5 } } } as DesignInputs, d = designStructure(plain, given), s = buildDrawingSet(plain, d, walls, given, { project: "t", date: "-" });
    expect(d.special!.truss!.ok).toBe(false);
    expect(s.sheets.filter((q) => texts(q).some((t) => RED.test(t.en) && t.en.endsWith("TRUSS"))).map((q) => q.title.en)).toEqual(["SPECIAL ELEMENTS: DOME, MINARET, TRUSS"]);
  });
  it("nothing in red on the sheets of a sound building", () => {
    for (const s of [...bareSet.sheets]) expect(texts(s).some((t) => RED.test(t.en)), s.no).toBe(false);
  });
});

describe("DL-05: the beam titles in the Arabic CAD file are read as they are written", () => {
  /** the pieces from right to left */
  const order = (s: string) => layoutLine(s, 3, "rtl").runs.sort((a, b) => a.rightOffset - b.rightOffset).map((r) => r.text).join(" ");
  it("the mark keeps its number, the count stays in its bracket and the scale at the end", () => {
    expect(order("ك١ ٢٥×٦٠ سم (عدد ٤)  ١:١٥")).toBe("ك ١ ٦٠ × ٢٥ سم ) عدد ٤ ( ١٥ : ١");
    expect(order("قطاع في الميدة م١ ٢٥×٥٠")).toBe("قطاع في الميدة م ١ ٥٠ × ٢٥");
  });
  it("the pieces do not stand on each other, and a space stays between the mark and the size", () => {
    const r = layoutLine("ك١ ٢٥×٦٠ سم", 3, "rtl").runs.sort((a, b) => a.rightOffset - b.rightOffset);
    for (let i = 1; i < r.length; i++) expect(r[i].rightOffset).toBeGreaterThanOrEqual(r[i - 1].rightOffset + r[i - 1].width - 1e-9);
    const one = r.findIndex((q) => q.text === "١");
    expect(r[one + 1].rightOffset - (r[one].rightOffset + r[one].width)).toBeGreaterThan(0.5);
  });
});
