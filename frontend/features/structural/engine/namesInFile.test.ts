// What the architect's file says of itself: axes by their bubbles, symbols by their blocks' names, doors by their leaf.
import { describe, expect, it } from "vitest";
import { findAxes } from "./axes";
import { parseDxf } from "./dxfParser";
import { NO_EDITS, onOldPlacing, onPlacing } from "./edits";
import { proposeLayout } from "./layout";
import { DEFAULT_INPUTS } from "./design";
import { rotateDrawing } from "./level";
import { shiftDrawing } from "./groundCheck";
import { cropToSheet } from "./sheets";
import { namedWindows, symbolKind } from "./symbols";
import { combineDrawings } from "./multiFile";
import { detectDoors } from "./walls";
import type { Arc, DrawingText, ParsedDrawing, Segment, Wall } from "./types";

const seg = (x0: number, y0: number, x1: number, y1: number, layer = "7"): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer });
const ring = (x: number, y: number, r = 300): Arc => ({ c: { x, y }, r, start: 0, end: 360, layer: "7" });
const word = (x: number, y: number, text: string): DrawingText => ({ at: { x: x - 60, y: y - 80 }, text, height: 200, layer: "7" });
const drawing = (segments: Segment[], arcs: Arc[] = [], texts: DrawingText[] = []): ParsedDrawing => ({
  segments, arcs, texts, layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "header", bounds: { min: { x: -3000, y: -3000 }, max: { x: 15000, y: 12000 } },
});

/** axes at 0, 4000, 9000 (A B C) and 0, 5000, 8000 (1 2 3), each run into a circle, all on a layer that says nothing */
const X = [0, 4000, 9000], Y = [0, 5000, 8000];
const sheet = (names = true) => drawing(
  [...X.map((x) => seg(x, -1500, x, 9500)), ...Y.map((y) => seg(-1500, y, 10500, y))],
  [...X.map((x) => ring(x, -1800)), ...Y.map((y) => ring(-1800, y))],
  names ? [...X.map((x, i) => word(x, -1800, "ABC"[i])), ...Y.map((y, i) => word(-1800, y, String(i + 1)))] : [],
);

describe("axes on a layer whose name says nothing", () => {
  it("P-154: are read by their bubbles, with their names", () => {
    expect(findAxes(sheet())).toEqual({ x: X, y: Y, names: { x: ["A", "B", "C"], y: ["1", "2", "3"] } });
  });
  it("circles with nothing written in them are not axes", () => expect(findAxes(sheet(false))).toBeNull());
  it("a layer that names the axes still has the first word", () => {
    const d = sheet(), own = [0, 6000].flatMap((v) => [seg(v, -1000, v, 9000, "AXIS"), seg(-1000, v, 9000, v, "AXIS")]);
    expect(findAxes({ ...d, segments: [...d.segments, ...own], layers: ["7", "AXIS"] })).toEqual({ x: [0, 6000], y: [0, 6000] });
  });
  const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 200, orientation: y0 === y1 ? "H" : "V" });
  const house = [...X.map((x) => wall(x, 0, x, 8000)), ...Y.map((y) => wall(0, y, 9000, y))];
  it("P-154: the engineer is told which axes the columns start from", () => {
    const warn = (o: object) => proposeLayout(house, [], DEFAULT_INPUTS, o).warnings;
    expect(warn({ archAxes: findAxes(sheet())! })).toContain("axes-by-bubbles:3 × 3 (A B C / 1 2 3)");
    expect(warn({ keptAxes: true })).toContain("axes-kept");
    expect(warn({ archAxes: { x: X, y: Y } }).some((w) => w.startsWith("axes-"))).toBe(false);
  });
  it("P-154: a project edited before keeps the axes its edits were made on", () => {
    const cut = { ...NO_EDITS, columns: { "1,1": false } };
    for (const placing of [undefined, 2, 3] as const) {
      const saved = { ...cut, ...(placing ? { placing } : {}) };
      expect(onOldPlacing(saved, 4)).toBe(true);
      expect(onOldPlacing(onPlacing(saved, { ...saved, columns: { "2,1": false } }), 4)).toBe(true);
    }
    expect(onOldPlacing(NO_EDITS, 4)).toBe(false);
    expect(onOldPlacing(onPlacing(NO_EDITS, cut), 4)).toBe(false);
  });
});

describe("a door swing", () => {
  const swing = (x: number, y: number, layer = "1", side = false): Arc => ({ c: { x, y }, r: 900, start: 0, end: 90, layer, ...(side ? { side } : {}) });
  it("P-155: needs a leaf: a rounded corner of the same size is no door", () => {
    const room = [seg(0, 0, 5000, 0), seg(0, 0, 0, 5000)];
    expect(detectDoors(drawing(room, [swing(3000, 3000, "1", true)]))).toHaveLength(0);
    expect(detectDoors(drawing([...room, seg(3000, 3000, 3000, 3900)], [swing(3000, 3000)]))).toHaveLength(1);
    // the leaf drawn as a thin box, its near side a little off the hinge
    expect(detectDoors(drawing([...room, seg(3040, 3020, 3040, 3900)], [swing(3000, 3000)]))).toHaveLength(1);
    // a line of that length that goes elsewhere is no leaf
    expect(detectDoors(drawing([...room, seg(3000, 3000, 2360, 2360)], [swing(3000, 3000)]))).toHaveLength(0);
  });
  it("P-155: the architect's own word is enough: his door layer, or a block he called a door", () => {
    expect(detectDoors(drawing([seg(0, 0, 5000, 0)], [swing(3000, 3000, "A-DOOR")]))).toHaveLength(1);
    const d = { ...drawing([seg(0, 0, 5000, 0)], [swing(3000, 3000)]), symbols: [{ kind: "door" as const, name: "DOOR90", min: { x: 3000, y: 3000 }, max: { x: 3900, y: 3900 } }] };
    expect(detectDoors(d)).toHaveLength(1);
  });
});

describe("the names of the blocks", () => {
  const dxf = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "4", "0", "ENDSEC", "0", "SECTION", "2", "BLOCKS",
    "0", "BLOCK", "2", "WIN1500", "10", "0", "20", "0", "0", "LINE", "8", "0", "10", "0", "20", "0", "11", "1500", "21", "0", "0", "LINE", "8", "0", "10", "0", "20", "200", "11", "1500", "21", "200", "0", "ENDBLK",
    "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES", "0", "INSERT", "8", "7", "2", "WIN1500", "10", "4000", "20", "1000", "0", "INSERT", "8", "7", "2", "WIN1500", "10", "9000", "20", "1000", "50", "90",
    "0", "LINE", "8", "7", "10", "0", "20", "0", "11", "12000", "21", "0", "0", "ENDSEC", "0", "EOF"].join("\n");
  const d = parseDxf(dxf, { trustHeader: true });
  it("P-156: are kept, with the place of every copy, turned ones too", () => {
    const w = namedWindows(d);
    expect(w.map((s) => [s.min.x, s.min.y, s.max.x, s.max.y].map(Math.round))).toEqual([[4000, 1000, 5500, 1200], [8800, 1000, 9000, 2500]]);
  });
  it("P-156: follow the drawing when it is cropped, moved, turned or put beside another", () => {
    expect(namedWindows(cropToSheet(d, { min: { x: -10, y: -10 }, max: { x: 7000, y: 5000 } }))).toHaveLength(1);
    expect(namedWindows(shiftDrawing(d, 100, 50))[0].min).toEqual({ x: 4100, y: 1050 });
    const t = namedWindows(rotateDrawing(d, 90))[0];
    expect([Math.round(t.max.x - t.min.x), Math.round(t.max.y - t.min.y)]).toEqual([200, 1500]);
    expect(namedWindows(combineDrawings([{ title: "a", drawing: d }, { title: "b", drawing: d }]).drawing)).toHaveLength(4);
  });
  it("say what a symbol is only when they are sure of it", () => {
    expect(["DOOR90", "D-100", "باب 90", "WIN1500", "W120", "شباك", "COL-1", "عمود"].map(symbolKind)).toEqual(["door", "door", "door", "window", "window", "window", "column", "column"]);
    expect(["D1", "W2", "TWIN BED", "WINDOW & DOOR", "*U12", "COLOR", "Drawing tag"].map(symbolKind)).toEqual(Array(7).fill(null));
  });
});