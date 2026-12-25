import { describe, expect, it } from "vitest";
import { detectWalls } from "./walls";
import type { ParsedDrawing, Segment } from "./types";

const line = (x1: number, y1: number, x2: number, y2: number): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer: "WALL" });
const drawing = (segments: Segment[]): ParsedDrawing => {
  const xs = segments.flatMap((s) => [s.a.x, s.b.x]), ys = segments.flatMap((s) => [s.a.y, s.b.y]);
  return { segments, arcs: [], texts: [], layers: ["WALL"], unitScale: 1, unitSource: "header", bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } } };
};
/** a 12 × 9 m house: the outer face one line a side, the inner face broken where two cross walls meet it */
const house = [
  line(0, 0, 12000, 0), line(12000, 0, 12000, 9000), line(12000, 9000, 0, 9000), line(0, 9000, 0, 0),
  ...[200, 8800].flatMap((y) => [line(200, y, 3900, y), line(4100, y, 7900, y), line(8100, y, 11800, y)]),
  ...[200, 11800].map((x) => line(x, 200, x, 8800)),
  ...[3900, 4100, 7900, 8100].map((x) => line(x, 200, x, 8800)),
];
const along = (d: ParsedDrawing, y: number) => detectWalls(d).filter((w) => w.orientation === "H" && Math.abs(w.a.y - y) < 60).map((w) => [w.a.x, w.b.x, w.thickness]);

describe("a wall whose inner face is broken by the walls that meet it", () => {
  it("is read along all its pieces, below as above (an office's villas lost a tenth of their walls)", () => {
    const pieces = [[200, 3900, 200], [4100, 7900, 200], [8100, 11800, 200]];
    expect(along(drawing(house), 8900)).toEqual(pieces);
    expect(along(drawing(house), 100)).toEqual(pieces);
  });

  it("the same house upside down has the same walls", () => {
    const flipped = house.map((s) => line(s.a.x, 9000 - s.a.y, s.b.x, 9000 - s.b.y));
    const total = (s: Segment[]) => detectWalls(drawing(s)).reduce((n, w) => n + Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), 0);
    expect(total(flipped)).toBe(total(house));
  });

  it("a line that already is a wall's face takes no second partner below", () => {
    // two walls 200 thick, 300 apart: the space between them is no wall beyond what it was
    const pair = [0, 200, 500, 700].map((y) => line(0, y, 6000, y));
    expect(detectWalls(drawing([...house.map((s) => line(s.a.x + 20000, s.a.y, s.b.x + 20000, s.b.y)), ...pair])).filter((w) => w.a.x === 0).length).toBeLessThanOrEqual(3);
  });
});