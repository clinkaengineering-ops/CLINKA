// The CAD file (drawings stage 5): a detail drawn on a sheet at a scale of its own measures TRUE in the file.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { designStructure } from "./design";
import { buildDrawingSet, type DrawingSheet, type Item } from "./drawings";
import { drawingSetDxf, sheetSvg } from "./sheetRender";
import { beamSchedule } from "./schedules";
import { columnOrientation, columnRect } from "./orientation";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const hall = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const edges = hall.map(seg);
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 4, foundation: "isolated" };
const L = applySlabEdges(proposeLayout(hall, [], inputs, { edges }), [], edges, inputs);
const r = designStructure(L, inputs);
const set = buildDrawingSet(L, r, hall, inputs, { project: "t", date: "-" });

/** the LINE entities of a DXF on one layer, as [x1, y1, x2, y2] */
function lines(dxf: string, layer: string): number[][] {
  const re = new RegExp(`\\nLINE\\n8\\n${layer}\\n10\\n(-?[\\d.]+)\\n20\\n(-?[\\d.]+)\\n30\\n0\\n11\\n(-?[\\d.]+)\\n21\\n(-?[\\d.]+)`, "g");
  return [...dxf.matchAll(re)].map((m) => m.slice(1, 5).map(Number));
}
const horizontal = (ls: number[][]) => ls.filter((l) => Math.abs(l[1] - l[3]) < 0.2).map((l) => Math.abs(l[2] - l[0]));
const has = (lengths: number[], want: number, tol = 1) => lengths.some((v) => Math.abs(v - want) <= tol);

describe("a beam detail sheet in the CAD file", () => {
  const sheet = set.sheets.find((s) => s.title.en.startsWith("BEAMS DETAILS"))!;
  const dxf = drawingSetDxf([sheet], { lang: "en" });
  const types = beamSchedule(r).filter((t) => t.ok).slice(0, 4);
  it("every elevation is the beam's true length, whatever scale it was drawn at", () => {
    const beamLines = horizontal(lines(dxf, "BEAM"));
    // its concrete is seen between the faces of its columns: the axis length less what the two columns at its ends take of it
    for (const t of types) {
      const clear = L.beams.filter((b) => r.beams.find((d) => d.id === b.id)?.type === t.type && Math.abs(b.length - t.maxLength) < 1).map((b) => {
        const k = b.axis === "X" ? "x" : "y", [p, q] = [b.a, b.b].sort((u, v) => u[k] - v[k]);
        const box = (at: Pt) => { const c = L.columns.find((z) => Math.hypot(z.at.x - at.x, z.at.y - at.y) < 400)!, d = r.columns.find((z) => z.id === c.id)!; return columnRect(c, d.b, d.t, columnOrientation(c, hall)); };
        return k === "x" ? box(q).minX - box(p).maxX : box(q).minY - box(p).maxY;
      });
      expect(clear.length, t.type).toBeGreaterThan(0);
      expect(clear.some((v) => v < t.maxLength && has(beamLines, v)), `${t.type} ${clear}`).toBe(true);
    }
  });
  it("every section's stirrup is the true size: the beam's width less the cover each side", () => {
    const steel = horizontal(lines(dxf, "STEEL"));
    for (const t of types) expect(has(steel, t.b - 60), `${t.type} ${t.b}`).toBe(true);
  });
  it("the sheet is laid out at the largest of its details' scales, so none grows over its neighbour", () => {
    const scales = (sheet.items as Item[]).map((i) => i.ds).filter((x): x is number => !!x);
    expect(scales.length).toBeGreaterThan(0);
    expect(sheet.scale).toBeGreaterThanOrEqual(Math.max(...scales));
  });
});

describe("tie beam sections on a plan sheet", () => {
  it("are their true size in the file, though the plan is at another scale", () => {
    const sheet = set.sheets[1]; // the foundation plan
    expect(set.ties.length).toBeGreaterThan(0);
    const dxf = drawingSetDxf([sheet], { lang: "en" });
    const beam = horizontal(lines(dxf, "BEAM"));
    const t = [...new Map(set.ties.map((x) => [x.type, x])).values()][0];
    expect(sheet.scale).not.toBe(20);
    expect(has(beam, t.b)).toBe(true);
  });
});

describe("what does not change", () => {
  it("the plan itself is still at true size", () => {
    const dxf = drawingSetDxf([set.sheets[0]], { lang: "en" });
    // the overall dimension line of the grid: 12 m
    expect(has(horizontal(lines(dxf, "DIM")), 12000, 2)).toBe(true);
  });
  it("the sheet on paper (SVG) is as it was: a detail's scale moves nothing there", () => {
    const sheet = set.sheets.find((s) => s.title.en.startsWith("BEAMS DETAILS"))!;
    const plain: DrawingSheet = { ...sheet, items: (sheet.items as Item[]).map((i) => { const c = { ...i }; delete c.ds; delete c.dorg; return c; }) };
    expect(sheetSvg(sheet, "en")).toBe(sheetSvg(plain, "en"));
  });
  it("every sheet is named in the file with its scale", () => {
    const dxf = drawingSetDxf(set.sheets, { lang: "en" });
    for (const s of set.sheets) expect(dxf).toContain(`${s.no}  ${s.title.en.replace(/—/g, "\\U+2014")}`);
    expect(dxf).toContain("(details at their own scale, true size)");
  });
});
