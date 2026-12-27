// A porch on its own columns is no lift shaft (P-177).
import { describe, expect, it } from "vitest";
import { findShafts } from "./archColumns";
import type { ParsedDrawing, Segment } from "./types";

type Box = [number, number, number, number];
const line = (ax: number, ay: number, bx: number, by: number): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, layer: "COLUMN" });
const rect = ([x0, y0, x1, y1]: Box) => [line(x0, y0, x1, y0), line(x1, y0, x1, y1), line(x1, y1, x0, y1), line(x0, y1, x0, y0)];
const plan = (segments: Segment[]) => ({ segments, arcs: [], texts: [], layers: ["COLUMN"], unitScale: 1, unitSource: "header", bounds: { min: { x: 0, y: 0 }, max: { x: 6000, y: 6000 } } }) as unknown as ParsedDrawing;

describe("what is drawn on the columns' layer round a space", () => {
  it("P-177: three sides open to the building, with two columns on them, are a porch's edge", () => {
    expect(findShafts(plan([line(2000, 5600, 0, 5600), line(0, 5600, 0, 0), line(2000, 0, 0, 0), ...rect([700, 0, 1000, 1000]), ...rect([700, 4600, 1000, 5600])]))).toEqual([]);
  });
  it("a shaft stays one: its outline closed, with columns in its corners or none, or drawn from column to column", () => {
    const corners: Box[] = [[0, 0, 300, 300], [1700, 0, 2000, 300], [0, 1700, 300, 2000], [1700, 1700, 2000, 2000]];
    expect(findShafts(plan(rect([0, 0, 2000, 2000])))).toHaveLength(1);
    expect(findShafts(plan([...rect([0, 0, 2000, 2000]), ...corners.flatMap(rect)]))).toHaveLength(1);
    expect(findShafts(plan([...corners.flatMap(rect), line(300, 0, 1700, 0), line(0, 300, 0, 1700), line(2000, 300, 2000, 1700)]))).toHaveLength(1);
  });
});
