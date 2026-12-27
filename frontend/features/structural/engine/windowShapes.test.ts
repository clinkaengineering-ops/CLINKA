// Windows known by their shape on a plan whose blocks have no name that says so (windowShapes.ts).
import { describe, expect, it } from "vitest";
import type { ParsedDrawing, PlanSymbol, Pt, Segment } from "./types";
import type { Door } from "./walls";
import { windowMarks, windowsByShape } from "./windowShapes";

const seg = (x0: number, y0: number, x1: number, y1: number): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer: "0" });
const drawing = (segments: Segment[], symbols?: PlanSymbol[]): ParsedDrawing => ({
  segments, arcs: [], texts: [], layers: ["0"], unitScale: 1, unitSource: "header", bounds: { min: { x: 0, y: 0 }, max: { x: 9000, y: 6000 } }, ...(symbols ? { symbols } : {}),
});
/** a 200 mm wall from 0 to 9000 with an opening from 4000 to 5500: its faces stop at the jambs */
const wall = [seg(0, 0, 4000, 0), seg(0, 200, 4000, 200), seg(5500, 0, 9000, 0), seg(5500, 200, 9000, 200)];
const jambs = [seg(4000, 0, 4000, 200), seg(5500, 0, 5500, 200)];
const glass = [seg(4000, 80, 5500, 80), seg(4000, 120, 5500, 120)];
const read = [{ a: { x: 0, y: 100 }, b: { x: 9000, y: 100 }, thickness: 200 }];
const box = (m: { min: Pt; max: Pt }) => [m.min.x, m.min.y, m.max.x, m.max.y].map(Math.round);
const WINDOW = [4000, 0, 5500, 200];

describe("a window no block's name tells", () => {
  it("P-160: is known by its two jambs and the glass between them", () => {
    expect(windowsByShape(drawing([...wall, ...jambs, ...glass]), read, []).map(box)).toEqual([WINDOW]);
  });
  it("is known by three lines with the same two ends", () => {
    expect(windowsByShape(drawing([...wall, seg(4000, 0, 5500, 0), seg(4000, 100, 5500, 100), seg(4000, 200, 5500, 200)]), read, []).map(box)).toEqual([WINDOW]);
  });
  it("is found where the wall was not read, by the faces that go on past it", () => {
    expect(windowsByShape(drawing([...wall, ...jambs, ...glass]), [], [])).toHaveLength(1);
  });
  it("is found in a sloped wall", () => {
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), turn = (p: Pt): Pt => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c });
    const more = [seg(0, 3000, 9000, 3000), seg(0, 3200, 9000, 3200)];
    const d = drawing([...wall, ...jambs, ...glass, ...more].map((q) => ({ ...q, a: turn(q.a), b: turn(q.b) })));
    const at = windowsByShape(d, read.map((w) => ({ ...w, a: turn(w.a), b: turn(w.b) })), []), mid = turn({ x: 4750, y: 100 });
    expect(at.map((m) => [(m.min.x + m.max.x) / 2, (m.min.y + m.max.y) / 2].map(Math.round))).toEqual([[mid.x, mid.y].map(Math.round)]);
  });
  it("is not a doorway, a stair's treads, a plain wall, or lines away from any wall", () => {
    const door = { c: { x: 4000, y: 100 }, r: 1500 } as unknown as Door;
    expect(windowsByShape(drawing([...wall, ...jambs, ...glass]), read, [door])).toEqual([]);
    expect(windowsByShape(drawing(Array.from({ length: 10 }, (_, i) => seg(4000, i * 100, 5500, i * 100))), read, [])).toEqual([]);
    expect(windowsByShape(drawing([seg(0, 0, 9000, 0), seg(0, 200, 9000, 200), ...jambs]), read, [])).toEqual([]);
    expect(windowsByShape(drawing([...jambs, ...glass]), [], [])).toEqual([]);
  });
  it("is marked once, and as named where the architect named it", () => {
    const named = { kind: "window", name: "WIN1500", min: { x: 4000, y: 0 }, max: { x: 5500, y: 200 } } as PlanSymbol;
    const lines = [...wall, ...jambs, ...glass];
    expect(windowMarks(drawing(lines, [named]), read, []).map((m) => [box(m), !!m.named])).toEqual([[WINDOW, true]]);
    expect(windowMarks(drawing(lines), read, []).map((m) => !!m.named)).toEqual([false]);
  });
});
