// Foundations on the sheets (drawings stage 2): a footing's detail shows the bars that were designed, the starter
// bars have a number and a length — the same in the bar schedule — a raft has its meshes on the plan and a detail
// sheet, and a tie beam says whether a wall stands on it.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { designStructure } from "./design";
import { buildDrawingSet, lapDiameters, type DrawingSheet } from "./drawings";
import { barSchedule } from "./bbs";
import { barsAcross, FOOTING_COVER, starterBars } from "./foundationDetailing";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const hall = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const edges = hall.map(seg);
type Item = { k: string; en?: string; layer?: string; c?: Pt; fill?: boolean };
const texts = (s: DrawingSheet) => (s.items as Item[]).filter((i) => i.k === "text").map((i) => i.en ?? "");

function build(inputs: DesignInputs) {
  const L = applySlabEdges(proposeLayout(hall, [], inputs, { edges }), [], edges, inputs);
  const r = designStructure(L, inputs);
  return { L, r, set: buildDrawingSet(L, r, hall, inputs, { project: "t", date: "-" }) };
}
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 3, foundation: "isolated" };
const iso = build(inputs);

describe("the detailing rules of foundations", () => {
  it("bars of a mesh across a width: one at each end", () => {
    expect(barsAcross(5, 1000)).toBe(6);
    expect(barsAcross(7, 1900)).toBe(15);
  });
  it("starter bars: the column's bars, a lap above the footing, a leg on the mesh, and the footing's depth between", () => {
    const st = starterBars({ count: 8, dia: 16 }, 600, 50);
    expect(st).toEqual({ count: 8, dia: 16, above: 800, leg: 300, length: 800 + (600 - FOOTING_COVER) + 300 });
    // a thick bar: the leg is 12 diameters
    expect(starterBars({ count: 4, dia: 32 }, 800, 40).leg).toBe(384);
  });
});

describe("a footing's detail shows what was designed", () => {
  const sheet = iso.set.sheets.find((s) => s.title.en.startsWith("FOOTINGS & TIE BEAMS DETAILS"))!;
  const f = [...new Map(iso.set.footings.map((x) => [x.type, x])).values()][0];
  it("the number of bars each way, with their steel a metre", () => {
    const nL = barsAcross(f.meshL.count, f.B - 100), nB = barsAcross(f.meshB.count, f.L - 100);
    expect(texts(sheet)).toContain(`∥L ${nL}Φ${f.meshL.dia} (${f.meshL.label})`);
    expect(texts(sheet)).toContain(`∥B ${nB}Φ${f.meshB.dia} (${f.meshB.label})`);
  });
  it("the starter bars with their number, their lap above the footing and their length", () => {
    const col = iso.r.columns.find((c) => c.id === f.id)!;
    const st = starterBars(col.bars, f.h, lapDiameters(inputs));
    expect(texts(sheet).some((t) => t.startsWith(`starters ${st.count}Φ${st.dia}: ${st.above / 10} cm above the footing (lap)`) && t.endsWith(`L=${(st.length / 1000).toFixed(2)} m`))).toBe(true);
  });
  it("the bar schedule orders the same starter bars, for every column", () => {
    const bbs = barSchedule(iso.L, iso.r, inputs, iso.set.levels, { footings: iso.set.footings, ties: iso.set.ties, raft: iso.set.raft });
    const rows = bbs.rows.filter((r) => r.bar === "starter");
    expect(rows.reduce((s, r) => s + r.members, 0)).toBe(iso.r.columns.length);
    for (const r of rows) expect(r.length).toBeGreaterThan(1);
  });
});

describe("a tie beam says what it is for", () => {
  it("under a wall, or a tie only — and the two are never one type", () => {
    expect(iso.set.ties.length).toBeGreaterThan(0);
    for (const t of iso.set.ties) expect(t.role).toBe(t.wall > 0 ? "wall" : "tie");
    const byType = new Map<string, Set<string>>();
    for (const t of iso.set.ties) byType.set(t.type, (byType.get(t.type) ?? new Set()).add(t.role));
    for (const roles of byType.values()) expect(roles.size).toBe(1);
    const sheet = iso.set.sheets.find((s) => s.title.en.startsWith("FOOTINGS & TIE BEAMS DETAILS"))!;
    expect(texts(sheet)).toContain("ROLE");
    expect(texts(sheet).some((t) => t.startsWith("under wall ") || t === "tie only")).toBe(true);
    // …and the sheet says which walls have no beam under them
    const said = texts(sheet).join(" ");
    expect(said).toContain("NOT on a column line");
    expect(said).toContain("not designed by the platform");
  });
});

describe("a raft is drawn", () => {
  const c = build({ ...inputs, floors: 6, foundation: "raft" });
  const raft = c.set.raft!;
  it("its two meshes are on the foundation plan", () => {
    expect(raft).toBeTruthy();
    const t = texts(c.set.sheets[1]);
    expect(t.filter((x) => x === `BOTTOM ${raft.bottom.label}`)).toHaveLength(2);
    expect(t.filter((x) => x === `TOP ${raft.top.label}`)).toHaveLength(2);
  });
  it("it has a detail sheet: a section with the designed spacing of the bars, the chairs, the starters, and where to lap", () => {
    const sheet = c.set.sheets.find((s) => s.title.en === "RAFT DETAILS")!;
    expect(sheet).toBeDefined();
    const t = texts(sheet);
    expect(t).toContain(`TOP MESH ${raft.top.label} each way`);
    expect(t).toContain(`BOTTOM MESH ${raft.bottom.label} each way`);
    expect(t.some((x) => x.startsWith("starters ") && x.includes("above the raft (lap)"))).toBe(true);
    expect(t.some((x) => x.includes("never under a column"))).toBe(true);
    // the bars added under the columns: every kind in the table, and every one on the plan at its column
    expect(raft.extra.length).toBeGreaterThan(0);
    for (const e of raft.extra) expect(t).toContain(`${e.mark} ×${raft.extra.filter((q) => q.mark === e.mark).length}`);
    const plan = texts(c.set.sheets[1]);
    for (const m of new Set(raft.extra.map((e) => e.mark))) expect(plan.filter((x) => x === m)).toHaveLength(raft.extra.filter((e) => e.mark === m).length);
    // the dots of the cut bars: more of them where the mesh is closer
    const dots = (sheet.items as Item[]).filter((i) => i.k === "circle" && i.layer === "STEEL" && i.fill).length;
    expect(dots).toBeGreaterThan(2 * raft.bottom.count);
  });
  it("a building on footings has no raft sheet", () => {
    expect(iso.set.sheets.some((s) => s.title.en === "RAFT DETAILS")).toBe(false);
  });
});

describe("stair starter bars are called for on the foundation sheet", () => {
  it("only when the building has a stair", () => {
    expect(texts(iso.set.sheets[1]).some((t) => t.startsWith("Stair starter bars"))).toBe((iso.r.stairs?.length ?? 0) > 0);
  });
});
