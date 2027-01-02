// Where a file of several, a title block or a column's outline says one thing and the drawing another: asked, not decided
// in silence (audit of January 2027: RD-06, RD-08, RD-09, RD-10, MS-22).
import { describe, expect, it } from "vitest";
import { findArchColumns, findShafts } from "./archColumns";
import { parseDxf } from "./dxfParser";
import { combineDrawings } from "./multiFile";
import { detectPdfScale, type PdfPage } from "./pdfReader";
import { reviewReading } from "./readingReview";
import { sampleVillaDxf } from "./sampleVilla";
import type { ParsedDrawing, Pt, Segment } from "./types";

const villa = parseDxf(sampleVillaDxf());

describe("RD-08: a file that holds several titled plans is not one plan", () => {
  // two floors side by side in one file, each with its title under it
  const floor: ParsedDrawing = { ...villa, segments: [...villa.segments, ...Array.from({ length: 31 }, (_, k): Segment => ({ a: { x: 500 * k, y: 0 }, b: { x: 500 * k, y: 12000 }, layer: "TILES" }))] };
  const pair = combineDrawings([{ title: "a", drawing: floor }, { title: "b", drawing: floor }]);
  const titled = (names: string[]): ParsedDrawing => ({
    ...pair.drawing,
    texts: [...pair.drawing.texts, ...names.map((text, i) => ({ at: { x: (pair.sheets[i].min.x + pair.sheets[i].max.x) / 2, y: pair.sheets[i].min.y - 1000 }, text, height: 900 }))],
  });
  it("its plans are sheets of their own, beside the other file's one", () => {
    const { sheets, drawing } = combineDrawings([{ title: "السطح", drawing: villa }, { title: "الأدوار", drawing: titled(["مسقط الدور الأرضي", "مسقط الدور الأول"]) }]);
    expect(sheets.map((s) => s.title)).toEqual(["السطح", "مسقط الدور الأرضي", "مسقط الدور الأول"]);
    expect(sheets.map((s) => s.id)).toEqual([0, 1, 2]);
    expect(sheets[2].min.x).toBeGreaterThan(sheets[1].max.x - 1);
    expect(sheets[1].min.x).toBeGreaterThan(sheets[0].max.x);
    expect(drawing.segments).toHaveLength(villa.segments.length + 2 * floor.segments.length);
  });
  it("parts without titles of their own stay one plan, under the file's name", () => {
    expect(combineDrawings([{ title: "السطح", drawing: villa }, { title: "الأول", drawing: pair.drawing }]).sheets.map((s) => s.title)).toEqual(["السطح", "الأول"]);
  });
});

describe("RD-09: the doubt about one file's size is not lost when files are read together", () => {
  const odd: ParsedDrawing = { ...villa, scaleDoubt: { door: 1800, factor: 0.5 } };
  it("it is kept with the file's name, and goes when the engineer has answered", () => {
    const files = [{ title: "الأرضي", drawing: villa }, { title: "الأول", drawing: odd }];
    expect(combineDrawings(files).drawing.scaleDoubt).toEqual({ door: 1800, factor: 0.5, file: "الأول" });
    expect(combineDrawings(files.map((f) => ({ ...f, said: true }))).drawing.scaleDoubt).toBeUndefined();
  });
  it("two in doubt are asked about one after the other", () => {
    const files = [{ title: "الأرضي", drawing: odd, said: true }, { title: "الأول", drawing: odd }];
    expect(combineDrawings(files).drawing.scaleDoubt?.file).toBe("الأول");
  });
});

describe("RD-10: a PDF's written scale is compared with its doors", () => {
  const sheet = (r: number): PdfPage => ({ lines: [], arcs: Array.from({ length: 8 }, (_, k) => ({ c: { x: 50 + k * 30, y: 50 }, r, start: 0, end: 90 })), texts: [{ at: { x: 200, y: 20 }, h: 3, text: "SCALE 1:50" }], width: 420, height: 297, images: 0 });
  it("doors of 1:100 under a title of 1:50 are asked about", () => {
    expect(detectPdfScale([sheet(9)])).toMatchObject({ title: 50, sure: false, against: 100 });
  });
  it("doors that agree with the title leave it sure", () => {
    const s = detectPdfScale([sheet(18)]);
    expect(s).toMatchObject({ scale: 50, source: "title", sure: true });
    expect(s.against).toBeUndefined();
  });
});

describe("RD-06, MS-22: a column whose outline does not say its size is asked about", () => {
  const path = (pts: [number, number][], close = true): Segment[] => pts.slice(0, close ? undefined : -1).map(([x, y], i) => { const [u, v] = pts[(i + 1) % pts.length]; return { a: { x, y }, b: { x: u, y: v }, layer: "columns" }; });
  const rect = (x: number, y: number) => path([[x, y], [x + 300, y], [x + 300, y + 500], [x, y + 500]]);
  const plain = [rect(0, 0), rect(5000, 0), rect(0, 5000)].flat();
  const draw = (more: Segment[], arcs: ParsedDrawing["arcs"] = []): ParsedDrawing => ({ ...villa, segments: [...plain, ...more], arcs, texts: [], fills: [], layers: ["columns"] }) as ParsedDrawing;
  const asks = (d: ParsedDrawing) => reviewReading({ drawing: d, walls: [], offAxis: [], archColumns: findArchColumns(d), openings: findShafts(d) }).asks.map((a) => [a.reason, a.mark.kind]);
  it("plain rectangles are not asked about", () => expect(asks(draw([]))).toEqual([]));
  it("a side missing", () => {
    expect(asks(draw(path([[9000, 9000], [9300, 9000], [9300, 9500], [9000, 9500]], false)))).toEqual([["outline", "column"]]);
  });
  it("an L taken as its whole box", () => {
    expect(asks(draw(path([[9000, 9000], [9800, 9000], [9800, 9250], [9250, 9250], [9250, 9800], [9000, 9800]])))).toEqual([["part", "column"]]);
  });
  it("a circle of 1.2 m is read and asked about; one of 60 cm is a column", () => {
    const circle = (r: number, c: Pt) => ({ c, r, start: 0, end: 360, layer: "columns" }) as ParsedDrawing["arcs"][number];
    expect(asks(draw([], [circle(600, { x: 9000, y: 9000 })]))).toEqual([["size", "column"]]);
    expect(asks(draw([], [circle(300, { x: 9000, y: 9000 })]))).toEqual([]);
  });
});
