// Faults found in the sheets by the gap analysis against a reference set, and put right (drawings stage 0):
// what the design holds is on the sheets, every type has its detail, and no sheet is lost in the CAD file.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { applySlabCuts, type SlabCut } from "./slabCuts";
import { designStructure } from "./design";
import { buildDrawingSet, type DrawingSheet } from "./drawings";
import { drawingSetDxf } from "./sheetRender";
import { TEST_INPUTS } from "./testInputs";
import type { FreeBeam } from "./freeElements";
import type { DesignInputs, Layout, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const hall = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 3 };
const edges = hall.map(seg);
type Item = { k: string; en?: string; ar?: string; layer?: string; a?: Pt; b?: Pt; dash?: boolean; x?: number; y?: number; w?: number; h?: number };
const texts = (s: DrawingSheet) => (s.items as Item[]).filter((i) => i.k === "text").map((i) => i.en ?? "");
const slabSheetOf = (sheets: DrawingSheet[]) => sheets.find((s) => s.title.en.startsWith("TYPICAL FLOOR SLAB"))!;

function build(o: { cuts?: SlabCut[]; freeBeams?: FreeBeam[]; mutate?: (l: Layout) => Layout; inputs?: DesignInputs } = {}) {
  const inp = o.inputs ?? inputs;
  const base = applySlabEdges(proposeLayout(hall, [], inp, { edges, ...(o.freeBeams ? { freeBeams: o.freeBeams } : {}) }), [], edges, inp);
  const cut = applySlabCuts(base, o.cuts);
  const L = o.mutate ? o.mutate(cut) : cut;
  const r = designStructure(L, inp);
  return { L, r, set: buildDrawingSet(L, r, hall, inp, { project: "t", date: "-" }) };
}

describe("a balcony is on the slab sheet", () => {
  // a balcony 1.2 m out from the top façade, 4 m long
  const withBalcony = (l: Layout): Layout => {
    const beam = l.beams.find((b) => b.axis === "X" && b.a.y === 8000 && Math.min(b.a.x, b.b.x) === 4000)!;
    return { ...l, cantilevers: [{ id: "K1", beamId: beam.id, side: "+Y", min: { x: 4000, y: 8000 }, max: { x: 8000, y: 9200 }, projection: 1200, length: 4000 }] };
  };
  const c = build({ mutate: withBalcony });
  const cd = c.r.cantilevers![0];
  const sheet = slabSheetOf(c.set.sheets);
  it("its main top bars are drawn, labelled with the designed steel and their whole length (out and back)", () => {
    expect(cd).toBeDefined();
    const lab = texts(sheet).find((t) => t.startsWith(`${cd.top.label} TOP L=`))!;
    expect(lab).toBe(`${cd.top.label} TOP L=${((1200 + cd.anchorBack) / 1000).toFixed(2)}`);
    // …and the bar line itself, on the top-steel layer, that long on paper
    const want = (1200 - 50 + cd.anchorBack) / sheet.scale;
    const bars = (sheet.items as Item[]).filter((i) => i.k === "line" && i.layer === "SLAB-TOP" && Math.abs(Math.hypot(i.b!.x - i.a!.x, i.b!.y - i.a!.y) - want) < 0.05);
    expect(bars.length).toBeGreaterThanOrEqual(1);
  });
  it("its distribution steel, its name and its thickness are written", () => {
    expect(texts(sheet)).toContain(cd.bottom.label);
    expect(texts(sheet).some((t) => t.startsWith(`K1 t=${cd.t / 10}`))).toBe(true);
  });
  it("a building with no balcony has none on the sheet", () => {
    expect(texts(slabSheetOf(build().set.sheets)).some((t) => / TOP L=/.test(t) && !t.includes("EXTRA"))).toBe(false);
  });
});

describe("a beam off the grid is on the slab sheet, in its place", () => {
  const drawn: FreeBeam = { uid: "fb-1", a: { x: 4000, y: 0 }, b: { x: 8000, y: 8000 } };
  const c = build({ freeBeams: [drawn] });
  it("with its name and its section", () => {
    const sb = c.r.slopedBeams![0];
    expect(texts(slabSheetOf(c.set.sheets))).toContain(`${sb.id} (${sb.b0 / 10}×${sb.h / 10})`);
  });
});

describe("a free edge is marked on the slab sheet", () => {
  const corner: SlabCut = { uid: "sc-1", poly: [{ x: 10000, y: 8000 }, { x: 12000, y: 6500 }, { x: 12000, y: 8000 }] };
  it("on the edge, with the edge steel in a note", () => {
    const t = texts(slabSheetOf(build({ cuts: [corner] }).set.sheets));
    expect(t).toContain("FREE EDGE");
    expect(t.some((x) => x.startsWith("FREE EDGE (1):") && x.includes("U-bars"))).toBe(true);
  });
  it("a slab with no free edge has no such mark", () => {
    expect(texts(slabSheetOf(build().set.sheets)).some((x) => x.startsWith("FREE EDGE"))).toBe(false);
  });
});

describe("hollow blocks are drawn only inside the slab's own outline", () => {
  const hourdi: DesignInputs = { ...inputs, system: "hourdi" };
  const corner: SlabCut = { uid: "sc-1", poly: [{ x: 9000, y: 8000 }, { x: 12000, y: 5000 }, { x: 12000, y: 8000 }] };
  const blocksIn = (c: ReturnType<typeof build>) => {
    const sheet = slabSheetOf(c.set.sheets);
    const all = (sheet.items as Item[]).filter((i) => i.k === "rect" && i.layer === "SLAB-BOT");
    return { all: all.length, sheet };
  };
  it("a cut panel has fewer blocks than the whole one, and none in the piece cut away", () => {
    const whole = build({ inputs: hourdi });
    // the same solid zones in both, so that the blocks counted differ by the cut alone
    const zones = Object.fromEntries(whole.r.slabs.filter((s) => s.rib).map((s) => [s.id, { pos: 0, neg: 0, strip: s.rib!.solidStrip ?? 0 }]));
    const cut = build({ inputs: { ...hourdi, ribNeeds: zones }, cuts: [corner] });
    const ribbed = whole.r.slabs.some((s) => s.kind === "ribbed");
    expect(ribbed).toBe(true);
    expect(blocksIn(cut).all).toBeLessThan(blocksIn(whole).all);
  });
});

describe("the beam schedule on the sheets says what the design holds", () => {
  const c = build();
  it("no column of it is a fixed dash, and the hangers are the bar schedule's", () => {
    const sheet = slabSheetOf(c.set.sheets);
    const t = texts(sheet);
    expect(t).toContain("HANGERS b");
    expect(t).toContain("SIDE");
    expect(t).not.toContain("BOTTOM b");
    expect(t).not.toContain("TOP d");
  });
});

describe("every sheet is in the CAD file at a real size", () => {
  const c = build();
  it("a sheet with no scale of its own is not shrunk to a point", () => {
    const notes = c.set.sheets.find((s) => s.scale <= 1)!;
    expect(notes).toBeDefined();
    const dxf = drawingSetDxf([c.set.sheets[0], notes], { lang: "en" });
    // the X of every LINE start: the second sheet's lie beyond the first sheet's width, spread over a sheet's width
    const xs = [...dxf.matchAll(/\nLINE\n8\n[^\n]+\n10\n(-?[\d.]+)/g)].map((m) => Number(m[1]));
    const k = c.set.sheets[0].scale, first = 841 * k;
    const second = xs.filter((x) => x > first);
    expect(second.length).toBeGreaterThan(10);
    expect(Math.max(...second) - Math.min(...second)).toBeGreaterThan(300 * k);
  });
});

describe("every type has its detail", () => {
  it("footing details go on as many sheets as the types need, six a sheet", () => {
    const c = build();
    const types = new Set(c.set.footings.map((f) => f.type)).size;
    const sheets = c.set.sheets.filter((s) => s.title.en.startsWith("FOOTINGS & TIE BEAMS DETAILS"));
    if (c.set.raft) return;
    expect(sheets.length).toBe(Math.max(1, Math.ceil(types / 6)));
    expect(sheets.flatMap(texts).some((t) => t.includes("first 6 footing types"))).toBe(false);
  });
});
