// The CAD file's objects, the foundation sheet's dimensions, and the check of the package before it is closed.
import { beforeAll, describe, expect, it } from "vitest";
import { packageProblems } from "../components/deliverable";
import { designStructure } from "./design";
import { buildDrawingSet, type DrawingSet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { drawingSetDxf } from "./sheetRender";
import { TEST_INPUTS } from "./testInputs";
import { detectDoors, detectWalls } from "./walls";

let set: DrawingSet, dxf: string;
beforeAll(() => {
  const d = parseDxf(sampleVillaDxf()), inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 3, soilBearing: 200 };
  const w = detectWalls(d), l = proposeLayout(w, detectDoors(d), inputs), r = designStructure(l, inputs);
  set = buildDrawingSet(l, r, w, inputs, { project: "t", date: "-" });
  dxf = drawingSetDxf(set.sheets, { lang: "en" });
});
const count = (type: string) => dxf.split(`\n0\n${type}\n`).length - 1;

describe("DL-09: the CAD file is drawn with CAD's own objects", () => {
  it("an outline is one closed polyline, not four lines", () => {
    const rects = set.sheets.flatMap((s) => s.items).filter((i) => i.k === "rect" && !i.paper && !i.ds).length;
    expect(rects).toBeGreaterThan(50);
    expect(count("POLYLINE")).toBe(rects);
    expect(count("VERTEX")).toBe(4 * rects);
    expect(count("SEQEND")).toBe(rects);
  });
  it("a dashed line is one line of a dashed type, and every type named is in the file", () => {
    const all = set.sheets.flatMap((s) => s.items).filter((i) => !i.paper), lines = all.filter((i) => i.k === "line").length + 4 * all.filter((i) => i.k === "rect" && i.ds).length;
    const body = dxf.slice(dxf.indexOf("\nENTITIES\n"));
    expect(body.split("\n0\nLINE\n").length - 1).toBe(lines);
    const used = new Set([...body.matchAll(/\n6\n(DASHED-[\d.]+)\n/g)].map((m) => m[1])), made = new Set([...dxf.matchAll(/\nLTYPE\n2\n(DASHED-[\d.]+)\n/g)].map((m) => m[1]));
    expect(used.size).toBeGreaterThan(0);
    expect(made).toEqual(used);
  });
});

describe("DL-22: the foundation sheet can be read on site", () => {
  it("no axis dimension runs through a footing, and a footing's own are past its plain concrete", () => {
    const s = set.sheets.find((q) => q.no === "S-02")!, rects = s.items.filter((i) => i.k === "rect" && (i.layer === "FOOTING" || i.layer === "PC")) as { x: number; y: number; w: number; h: number; layer: string }[];
    const plain = rects.filter((r) => r.layer === "PC");
    expect(plain.length).toBeGreaterThan(3);
    const box = { x0: Math.min(...plain.map((r) => r.x)), x1: Math.max(...plain.map((r) => r.x + r.w)), y0: Math.min(...plain.map((r) => r.y)), y1: Math.max(...plain.map((r) => r.y + r.h)) };
    const axes = s.dims!.filter((d) => d.h > 3), own = s.dims!.filter((d) => d.h <= 3);
    expect(axes.length).toBeGreaterThan(4);
    for (const d of axes) expect(d.way === "H" ? d.at < box.y0 || d.at > box.y1 : d.at < box.x0 || d.at > box.x1).toBe(true);
    for (const d of own) {
      expect(d.h).toBeGreaterThanOrEqual(2.5); // 1.8 mm letters
      // not on the line of the plain concrete round it
      expect(plain.some((r) => (d.way === "H" ? Math.abs(d.at - r.y) < 0.5 && d.a.x >= r.x && d.b.x <= r.x + r.w : Math.abs(d.at - r.x) < 0.5 && d.a.y >= r.y && d.b.y <= r.y + r.h))).toBe(false);
    }
  });
});

describe("DL-18: the package is checked before it is closed", () => {
  const files = () => [
    { name: "a.dxf", data: "0\nEOF\n" }, { name: "a.pdf", data: "%PDF" }, { name: "a-calc-report.html", data: "<html></html>" },
    { name: "a.e2k", data: "x" }, { name: "a.s2k", data: "x" }, { name: "S-01.svg", data: "<svg/>" },
  ];
  it("a whole one passes; an empty, a missing and a cut file are named", () => {
    expect(packageProblems(files(), 1)).toEqual([]);
    expect(packageProblems(files().map((f) => (f.name === "a.pdf" ? { ...f, data: "" } : f)), 1)).toEqual(["empty: a.pdf"]);
    expect(packageProblems(files().filter((f) => f.name !== "a.e2k"), 1)).toEqual(["missing: .e2k"]);
    expect(packageProblems(files().map((f) => (f.name === "a.dxf" ? { ...f, data: "0\nLINE" } : f)), 2)).toEqual(["sheets: 1 of 2", "cut short: a.dxf"]);
  });
});
