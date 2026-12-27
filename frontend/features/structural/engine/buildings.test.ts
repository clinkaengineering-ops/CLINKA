// A file that holds plans of several buildings, with nothing on the sheets naming them.
import { describe, expect, it } from "vitest";
import { planBuildings } from "./buildings";
import type { Sheet } from "./sheets";
import type { ParsedDrawing, Segment } from "./types";

const seg = (x1: number, y1: number, x2: number, y2: number): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer: "WALL" });
type Door = ParsedDrawing["arcs"][number];

/** a plan w × h (mm) at x0: walls of two faces, rooms of `cols` × `rows`, and doors */
function plan(x0: number, w: number, h: number, cols: number, rows: number, doors = 3): { segs: Segment[]; doors: Door[]; w: number; h: number; x0: number } {
  const segs: Segment[] = [];
  for (let k = 0; k <= cols; k++) { const x = x0 + (k * (w - 200)) / cols; segs.push(seg(x, 0, x, h), seg(x + 200, 0, x + 200, h)); }
  for (let k = 0; k <= rows; k++) {
    const y = (k * (h - 200)) / rows;
    for (let c = 0; c < cols; c++) { const a = x0 + (c * (w - 200)) / cols + 200, b = x0 + ((c + 1) * (w - 200)) / cols; segs.push(seg(a, y, b, y), seg(a, y + 200, b, y + 200)); }
  }
  return { segs, w, h, x0, doors: Array.from({ length: doors }, (_, k) => ({ c: { x: x0 + 1500 + k * 1500, y: 1500 }, r: 900, start: 0, end: 90, layer: "DOOR" }) as Door) };
}
function file(parts: (ReturnType<typeof plan> & { title?: string })[]): [ParsedDrawing, Sheet[], number[]] {
  const segments = parts.flatMap((p) => p.segs);
  const sheets = parts.map((p, id) => ({ id, min: { x: p.x0 - 500, y: -500 }, max: { x: p.x0 + p.w + 500, y: p.h + 500 }, title: p.title ?? "", segments: p.segs.length, plan: true }) as Sheet);
  const last = parts[parts.length - 1];
  const d = { segments, arcs: parts.flatMap((p) => p.doors), texts: [], layers: ["WALL", "DOOR"], unitScale: 1, unitSource: "header", bounds: { min: { x: -500, y: -500 }, max: { x: last.x0 + last.w + 500, y: Math.max(...parts.map((p) => p.h)) + 500 } } } as unknown as ParsedDrawing;
  return [d, sheets, parts.map((_, i) => i)];
}

describe("plans of several buildings in one file", () => {
  it("P-168: unnamed plans of two sizes, with other walls, are two buildings: the engineer is asked", () => {
    expect(planBuildings(...file([plan(0, 12000, 11000, 4, 4), plan(20000, 12000, 11000, 4, 4), plan(40000, 30000, 18000, 6, 3)]))).toEqual([[0, 1], [2]]);
  });
  it("P-168: floors of one size are one building, whatever their rooms", () => {
    expect(planBuildings(...file([plan(0, 12000, 11000, 4, 4), plan(20000, 12000, 11000, 3, 5)]))).toEqual([]);
  });
  it("P-168: named floors are one building though their sizes differ (a wide ground floor under a narrow tower)", () => {
    expect(planBuildings(...file([{ ...plan(0, 30000, 18000, 6, 3), title: "GROUND FLOOR PLAN" }, { ...plan(50000, 12000, 11000, 4, 4), title: "FIRST FLOOR PLAN" }]))).toEqual([]);
  });
  it("P-168: a floor named twice with different plans is two buildings (a villa and a block, each with its ground floor)", () => {
    const villa = (title: string, x0: number) => ({ ...plan(x0, 12000, 11000, 4, 4), title }), block = (title: string, x0: number) => ({ ...plan(x0, 30000, 18000, 6, 3), title });
    expect(planBuildings(...file([villa("GROUND FLOOR PLAN", 0), villa("FIRST FLOOR PLAN", 20000), block("GROUND FLOOR PLAN", 40000)]))).toEqual([[0, 1], [2]]);
    // the same floor drawn twice, for the furniture say, is still one building
    expect(planBuildings(...file([villa("GROUND FLOOR PLAN", 0), villa("GROUND FLOOR PLAN", 20000), block("FIRST FLOOR PLAN", 40000)]))).toEqual([]);
  });
  it("P-168: a part of a plan without doors asks nothing, and only the plans in use count", () => {
    expect(planBuildings(...file([plan(0, 12000, 11000, 4, 4), plan(20000, 30000, 18000, 6, 3, 0)]))).toEqual([]);
    const [d, sheets] = file([plan(0, 12000, 11000, 4, 4), plan(20000, 30000, 18000, 6, 3)]);
    expect(planBuildings(d, sheets, [0, 1])).toHaveLength(2);
    expect(planBuildings(d, sheets, [0])).toEqual([]);
  });
});
