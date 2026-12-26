// A plan plotted from a CAD program to PDF: its layers, its dimension lines, its true scale, and what the engineer can
// do when a wall is still missed. Every fault here was found on two real ground and typical floors (AutoCAD, A3, "fit").
import { describe, expect, it } from "vitest";
import { detectPdfScale, pdfToDxf, readPdfPage, scaleFromSpans, type PdfPage, type PdfPathOps } from "./pdfReader";
import { parseDxf } from "./dxfParser";
import { dimensionLines } from "./paperLines";
import { findSheets } from "./sheets";
import { addedWall, applyAnswers, reviewReading } from "./readingReview";
import { detectWalls, missedOuterWalls, outlineEdges, wallAt, wallCandidateSegments, wallReading } from "./walls";
import { offAxisWalls } from "./unread";
import type { ParsedDrawing, Pt, Segment } from "./types";

const seg = (x0: number, y0: number, x1: number, y1: number, layer: string): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer });
const draw = (segments: Segment[]): ParsedDrawing => ({ segments, arcs: [], texts: [], layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "header", bounds: { min: { x: -2000, y: -2000 }, max: { x: 12000, y: 12000 } } });
/** a closed box, its four sides */
const box = (x0: number, y0: number, x1: number, y1: number, layer: string) => [seg(x0, y0, x1, y0, layer), seg(x1, y0, x1, y1, layer), seg(x1, y1, x0, y1, layer), seg(x0, y1, x0, y0, layer)];
/** a dimension drawn as plain lines: the line on one layer, a small cross at each end on another */
const dimension = (a: Pt, b: Pt, line: string, tick: string): Segment[] => [seg(a.x, a.y, b.x, b.y, line), ...[a, b].flatMap((e) => [seg(e.x - 80, e.y, e.x + 80, e.y, tick), seg(e.x, e.y - 80, e.x, e.y + 80, tick)])];
/** two rooms, walls of 120: outer faces, and the inner faces of each room */
const rooms = (layer: string) => [...box(0, 0, 9000, 6000, layer), ...box(120, 120, 4940, 5880, layer), ...box(5060, 120, 8880, 5880, layer)];

const OPS = { save: 1, restore: 2, transform: 3, constructPath: 4, moveTo: 5, lineTo: 6, curveTo: 7, curveTo2: 8, curveTo3: 9, closePath: 10, rectangle: 11, paintFormXObjectBegin: 12, paintFormXObjectEnd: 13, paintImageXObject: 14, beginMarkedContent: 15, beginMarkedContentProps: 16, endMarkedContent: 17, setLineWidth: 18, setStrokeRGBColor: 19, setFillRGBColor: 20, stroke: 21, closeStroke: 22, fill: 23, eoFill: 24, fillStroke: 25, eoFillStroke: 26, closeFillStroke: 27, closeEOFillStroke: 28, endPath: 29 } satisfies PdfPathOps;
const page = (list: [number, unknown[]][]) => ({ getOperatorList: async () => ({ fnArray: list.map((q) => q[0]), argsArray: list.map((q) => q[1]) }), getTextContent: async () => ({ items: [] }), getViewport: () => ({ width: 800, height: 600 }) });
const path = (...at: number[]): [number, unknown[]] => [OPS.constructPath, [[OPS.moveTo, OPS.lineTo], at]];
const on = (id: string): [number, unknown[]] => [OPS.beginMarkedContentProps, ["OC", { type: "OCG", id }]];
const end: [number, unknown[]] = [OPS.endMarkedContent, []], stroke: [number, unknown[]] = [OPS.stroke, []];

describe("a PDF plotted from a CAD program", () => {
  it("P-125: every line keeps the CAD layer it was plotted from; a layer that is off is not read, nor a path that only clips", async () => {
    const layers = (id: string) => ({ "1R": { name: "0", visible: true }, "2R": { name: "أبواب", visible: true }, "3R": { name: "old", visible: false } })[id] ?? null;
    const pg = await readPdfPage(page([on("1R"), path(0, 0, 100, 0), stroke, end, on("2R"), path(0, 50, 100, 50), stroke, end, on("3R"), path(0, 90, 100, 90), stroke, end, path(0, 200, 100, 200), [OPS.endPath, []]]), OPS, layers);
    expect(pg.lines.map((l) => l.layer)).toEqual(["0", "أبواب"]);
    expect(parseDxf(pdfToDxf([pg], 100), { trustHeader: true }).segments.map((s) => s.layer)).toEqual(["0", "أبواب"]);
  });

  it("without layers the pens tell the lines apart; one pen for the whole page says nothing", async () => {
    const red: [number, unknown[]] = [OPS.setStrokeRGBColor, ["#ff0000"]], thick: [number, unknown[]] = [OPS.setLineWidth, [3]];
    const two = await readPdfPage(page([path(0, 0, 100, 0), stroke, red, thick, path(0, 50, 100, 50), stroke]), OPS);
    expect(new Set(two.lines.map((l) => l.layer)).size).toBe(2);
    const one = await readPdfPage(page([path(0, 0, 100, 0), stroke, path(0, 50, 100, 50), stroke]), OPS);
    expect(one.lines.every((l) => l.layer === undefined)).toBe(true);
  });
});

describe("dimension lines drawn as plain lines", () => {
  it("P-126: one beside a wall does not make a second, thicker wall with its face", () => {
    const d = draw([...rooms("0"), ...dimension({ x: 420, y: 120 }, { x: 420, y: 5880 }, "0", "COL-DIM")]);
    expect(dimensionLines(d.segments).size).toBe(3); // the line, and the tick across it at each end
    expect(new Set(detectWalls(d).map((w) => w.thickness))).toEqual(new Set([120]));
  });

  it("a wall that ends in the middle of a column's side is no dimension: the side goes on into the column", () => {
    const col = (x: number) => box(x - 200, -100, x + 200, 100, "A");
    const wall = [seg(200, 0, 4800, 0, "A"), seg(200, 200, 4800, 200, "A")];
    expect(dimensionLines([...col(0), ...col(5000), ...wall]).size).toBe(0);
  });
});

describe("the walls' layer", () => {
  it("P-127: walls on a layer nobody would call walls are read from it alone when it holds nearly all the double lines", () => {
    // cars, on a layer of their own, drawn in short double lines
    const cars = [0, 1, 2].flatMap((i) => [...box(1000 + 900 * i, 1000, 1400 + 900 * i, 2200, "cad-block"), ...box(1100 + 900 * i, 1100, 1300 + 900 * i, 2100, "cad-block")]);
    const d = draw([...rooms("0"), ...cars]);
    // the platform's layer model is sure of neither: it calls both furniture, as it did on the real plan
    const judge = wallReading.judge;
    try {
      wallReading.judge = (q) => new Map(q.layers.map((n) => [n, { role: "furniture", sure: 0.52, wall: 0.18 }]));
      expect(new Set(wallCandidateSegments(d).map((q) => q.layer))).toEqual(new Set(["0"]));
      expect(detectWalls(d)).toEqual(detectWalls(draw(rooms("0"))));
    } finally {
      wallReading.judge = judge;
    }
  });
});

describe("the sheets of a plotted plan", () => {
  it("P-129: the building's overall dimension beside it, its digits drawn as strokes, is no sheet of its own", () => {
    const digits = Array.from({ length: 60 }, (_, i) => seg(-1900 + 5 * (i % 10), 2900 + 5 * i, -1890 + 5 * (i % 10), 2904 + 5 * i, "text 2"));
    const plan = [...rooms("0"), ...Array.from({ length: 40 }, (_, i) => seg(1000 + 90 * i, 2000, 1000 + 90 * i, 4000, "step"))];
    const s = findSheets(draw([...plan, ...dimension({ x: -2000, y: 0 }, { x: -2000, y: 6000 }, "0", "T"), ...digits]));
    expect(s).toHaveLength(1);
    expect(s[0].max.x - s[0].min.x).toBeGreaterThan(8000);
  });
});

describe("the scale of a sheet printed to fit its page", () => {
  // a building in true millimetres, plotted at 1:86.4, its dimensions' digits only strokes
  const sheet = (scale: number): PdfPage => {
    const across = [3620, 2000, 2800, 8500, 1200, 1500, 4500], up = [4130, 3000, 6250, 2400, 9500, 10500, 20000];
    const segs = [...box(0, 0, 9000, 20240, "0"), ...box(120, 120, 4940, 9000, "0"), ...box(5060, 120, 8880, 9000, "0"), ...box(120, 9120, 4940, 20120, "0"), ...box(5060, 9120, 8880, 20120, "0"),
      ...across.flatMap((l, i) => dimension({ x: 0, y: -1000 - 700 * i }, { x: l, y: -1000 - 700 * i }, "0", "T")), ...up.flatMap((l, i) => dimension({ x: -1000 - 700 * i, y: 0 }, { x: -1000 - 700 * i, y: l }, "0", "T"))];
    return { lines: segs.map((s) => ({ a: { x: s.a.x / scale + 100, y: s.a.y / scale + 80 }, b: { x: s.b.x / scale + 100, y: s.b.y / scale + 80 }, layer: s.layer })), arcs: [], texts: [], width: 420, height: 297, images: 0 };
  };

  it("P-128: is found from the lengths of the dimension lines and the walls' thickness, to a millimetre or two in ten metres", () => {
    const s = scaleFromSpans([sheet(86.4)], 100)!;
    expect(s.sure).toBe(true);
    expect(Math.abs(s.scale / 86.4 - 1)).toBeLessThan(0.0003);
    expect(detectPdfScale([sheet(86.4)])).toMatchObject({ source: "spans", sure: true });
  });

  it("a sheet plotted at 1:100 stays at 1:100", () => {
    expect(Math.abs(detectPdfScale([sheet(100)]).scale - 100)).toBeLessThan(0.05);
  });

  it("nothing is said from a few dimensions", () => {
    const pg = sheet(86.4);
    expect(scaleFromSpans([{ ...pg, lines: pg.lines.slice(0, 40) }], 100)).toBeNull();
  });
});

describe("a wall that was not read", () => {
  const read = (d: ParsedDrawing) => ({ drawing: d, walls: detectWalls(d), offAxis: offAxisWalls(d), archColumns: [], openings: [] });
  // the left side drawn on a layer of furniture: never read as a wall
  const partly = draw([...rooms("0").filter((s) => !(s.a.x === s.b.x && s.a.x < 200)), seg(0, 0, 0, 6000, "furniture"), seg(120, 120, 120, 5880, "furniture")]);
  const left = (d: ParsedDrawing) => detectWalls(d).filter((w) => w.orientation === "V" && w.a.x < 200);

  it("the engineer points at it, and it is read: in the walls and in the outline; taken back, the drawing is as it was", () => {
    expect(left(partly)).toHaveLength(0);
    const w = wallAt(partly, { x: 60, y: 3000 })!;
    expect(w).toMatchObject({ orientation: "V", thickness: 120 });
    const m = addedWall(w), d = applyAnswers(partly, { [m.id]: { mark: m, is: true, added: true } });
    expect(left(d)).toHaveLength(1);
    expect(left(d)[0].thickness).toBe(120);
    expect(outlineEdges(d).length).toBe(outlineEdges(partly).length + 2);
    expect(detectWalls(d).length).toBe(detectWalls(partly).length + 1);
    expect(applyAnswers(partly, {})).toBe(partly);
  });

  it("nothing is drawn where the engineer points: no wall is made up", () => {
    expect(wallAt(partly, { x: 2500, y: 3000 })).toBeNull();
  });

  it("a side of the building that was missed is asked about, not said to be clear", () => {
    // the same walls, the left side on another layer: read without it
    const d = draw([...rooms("0").filter((s) => !(s.a.x === s.b.x && s.a.x < 200)), seg(0, 0, 0, 6000, "x9"), seg(120, 120, 120, 5880, "x9")]);
    const without = detectWalls(d).filter((w) => !(w.orientation === "V" && w.a.x < 200));
    expect(missedOuterWalls(d, without).map((w) => [w.orientation, w.a.x])).toEqual([["V", 60]]);
    const asks = reviewReading({ ...read(d), walls: without }).asks;
    expect(asks.map((a) => a.reason)).toEqual(["missed"]);
    expect(missedOuterWalls(d, detectWalls(draw(rooms("0"))))).toEqual([]);
  });
});
