// Filled shapes of a column's size that are no columns (archColumns.ts).
import { describe, expect, it } from "vitest";
import { findArchColumns } from "./archColumns";
import { readPlan } from "./planLayout";
import type { DrawingText, ParsedDrawing, Pt, Segment } from "./types";

const seg = (x0: number, y0: number, x1: number, y1: number): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer: "A" });
const XS = [0, 4000, 8000, 12000], YS = [0, 4500, 9000];
const walls = [...YS.flatMap((y) => [seg(125, y - 125, 11875, y - 125), seg(125, y + 125, 11875, y + 125)]), ...XS.flatMap((x) => [seg(x - 125, 125, x - 125, 8875), seg(x + 125, 125, x + 125, 8875)])];
const fill = (x: number, y: number, w = 300, h = 400) => ({ layer: "1", pts: [{ x: x - w / 2, y: y - h / 2 }, { x: x + w / 2, y: y - h / 2 }, { x: x + w / 2, y: y + h / 2 }, { x: x - w / 2, y: y + h / 2 }] });
const drawing = (fills: ReturnType<typeof fill>[], texts: DrawingText[] = []) => ({ segments: walls, arcs: [], texts, fills, layers: ["A", "1"], unitScale: 1, unitSource: "header", bounds: { min: { x: -4000, y: -4000 }, max: { x: 16000, y: 13000 } } }) as unknown as ParsedDrawing;
const columns = XS.flatMap((x) => YS.map((y) => ({ x, y })));
const word = (p: Pt): DrawingText => ({ at: { x: p.x - 100, y: p.y - 100 }, text: "D1", height: 200, layer: "T" }) as DrawingText;

describe("filled shapes that are no columns", () => {
  it("columns filled on an unnamed layer are read, a number written over one of them or not", () => {
    const f = columns.map((p) => fill(p.x, p.y));
    expect(findArchColumns(drawing(f))).toHaveLength(12);
    expect(findArchColumns(drawing(f, [word(columns[0]), word(columns[5])]))).toHaveLength(12);
  });
  it("P-165: the plates behind the texts are not", () => {
    const plates = columns.map((p) => ({ x: p.x + 1800, y: p.y + 1500 }));
    expect(findArchColumns(drawing(plates.map((p) => fill(p.x, p.y)), plates.map(word)))).toEqual([]);
    // columns on the same layer stay
    const more = [...plates, { x: 1800, y: 3000 }, { x: 5800, y: 3000 }];
    expect(findArchColumns(drawing([...columns, ...more].map((p) => fill(p.x, p.y)), more.map(word)))).toHaveLength(12);
  });
  it("P-165: seats round a table are not, nor what else is on the furniture's layer", () => {
    const seats = [1500, 2050, 2600].flatMap((x) => [2000, 3000].map((y) => fill(x, y, 400, 400))), rest = [fill(4300, 1000, 400, 900), fill(11000, 8600, 900, 400), fill(4300, 8000, 400, 900), fill(11000, 400, 900, 400)];
    expect(findArchColumns(drawing([...seats, ...rest]))).toEqual([]);
  });
  it("P-165: the marks of the sections outside go, the columns stay", () => {
    const marks = [[-2500, 4000], [14500, 4000], [6000, -2500]].flatMap(([x, y]) => [fill(x, y), fill(x + 350, y + 200)]);
    expect(findArchColumns(drawing([...columns.map((p) => fill(p.x, p.y)), ...marks]))).toHaveLength(12);
  });
  it("two columns side by side in a wall stay", () => {
    expect(findArchColumns(drawing([...columns, ...XS.slice(0, 3).flatMap((x) => [{ x: x + 600, y: 4500 }, { x: x + 1200, y: 4500 }])].map((p) => fill(p.x, p.y))))).toHaveLength(18);
  });
  it("P-165: the reading before is kept for a project edited on it", () => {
    const plates = columns.map((p) => ({ x: p.x + 1800, y: p.y + 1500 })), ld = readPlan("x", "", drawing(plates.map((p) => fill(p.x, p.y)), plates.map(word)));
    expect(ld.archColumns).toEqual([]);
    expect(ld.archBefore).toHaveLength(12);
    expect(readPlan("x", "", drawing(columns.map((p) => fill(p.x, p.y)))).archBefore).toBeUndefined();
  });

  it("P-166: a concrete wall longer than a column, on the columns' layer, is read; an open outline or a lift's core is not", () => {
    const box = (x: number, y: number, w: number, h: number, sides = 4) => [seg(x, y, x + w, y), seg(x + w, y, x + w, y + h), seg(x + w, y + h, x, y + h), seg(x, y + h, x, y)].slice(0, sides).map((s) => ({ ...s, layer: "COLUMN" }));
    const small = columns.flatMap((p) => box(p.x - 150, p.y - 200, 300, 400)), on = (more: Segment[]) => ({ ...drawing([]), segments: [...walls, ...small, ...more], layers: ["A", "COLUMN"] }) as ParsedDrawing;
    const sizes = (more: Segment[]) => findArchColumns(on(more)).filter((c) => Math.max(c.w, c.h) > 1200).map((c) => `${c.w}x${c.h}`);
    expect(findArchColumns(on([]))).toHaveLength(12);
    expect(sizes(box(1000, 2000, 400, 2600))).toEqual(["400x2600"]);
    expect(sizes(box(1000, 2000, 2140, 200))).toEqual(["2140x200"]);
    expect(sizes(box(1000, 2000, 3250, 600, 3))).toEqual([]);
    expect(sizes(box(1000, 2000, 3000, 2800))).toEqual([]);
    // as it was read before, for a project edited on that reading
    expect(findArchColumns(on(box(1000, 2000, 400, 2600)), true)).toHaveLength(12);
  });
  it("P-166: on a sheet of two plans, the columns of one alone are offered, not taken for both", () => {
    const right = walls.map((s) => ({ ...s, a: { x: s.a.x + 20000, y: s.a.y }, b: { x: s.b.x + 20000, y: s.b.y } })), bounds = { min: { x: -4000, y: -4000 }, max: { x: 60000, y: 13000 } };
    const one = drawing(columns.map((p) => fill(p.x, p.y)));
    const two = readPlan("x", "", { ...one, segments: [...walls, ...right], bounds } as ParsedDrawing);
    expect([two.archColumns.length, two.partColumns]).toEqual([12, true]);
    // …where seats were read before them too (a real sheet)
    const seats = [1500, 2050, 2600, 21500, 22050, 22600].flatMap((x) => [2000, 3000].map((y) => ({ ...fill(x, y, 400, 400), layer: "F" }))), more = [[30000, 8000], [31800, 400]].map(([x, y]) => ({ ...fill(x, y, 400, 900), layer: "F" }));
    const seated = readPlan("x", "", { ...one, segments: [...walls, ...right], fills: [...one.fills!, ...seats, ...more], layers: ["A", "1", "F"], bounds } as ParsedDrawing);
    expect([seated.archColumns.length, seated.archBefore?.length, seated.partColumns]).toEqual([12, 14, true]);
    expect(readPlan("x", "", { ...one, bounds } as ParsedDrawing).partColumns).toBe(false);
  });
  it("P-166: filled columns in one corner of a sheet with two plans are read where they stand in the walls", () => {
    const wide = { min: { x: -4000, y: -4000 }, max: { x: 60000, y: 13000 } }, f = columns.map((p) => fill(p.x, p.y));
    expect(findArchColumns({ ...drawing(f), bounds: wide } as ParsedDrawing)).toHaveLength(12);
    // …a layer named for the columns with none on it says nothing
    expect(findArchColumns({ ...drawing(f), bounds: wide, layers: ["A", "1", "COLUMN"] } as ParsedDrawing)).toHaveLength(12);
    const free = columns.map((p) => fill(p.x + 1900, p.y + 2200));
    expect(findArchColumns({ ...drawing(free), bounds: wide } as ParsedDrawing)).toEqual([]);
  });
});
