// A wall whose two faces are drawn on two layers, filling a line of columns.
import { describe, expect, it } from "vitest";
import { detectWalls, wallReading } from "./walls";
import type { ParsedDrawing, Segment } from "./types";

const seg = (x1: number, y1: number, x2: number, y2: number, layer: string): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer }) as Segment;
const box = (x: number, y: number, w: number, h: number) => [seg(x, y, x + w, y, "COL"), seg(x + w, y, x + w, y + h, "COL"), seg(x + w, y + h, x, y + h, "COL"), seg(x, y + h, x, y, "COL")];
const plan = (outer: string, inner = "WALL"): ParsedDrawing => {
  // columns 500 × 250 at 0, 5 and 10 m; the façade between them with a window 2 – 3.5 m
  const segments = [
    ...box(0, 0, 500, 250), ...box(5000, 0, 500, 250), ...box(10000, 0, 500, 250),
    seg(500, 0, 2000, 0, outer), seg(3500, 0, 5000, 0, outer), seg(5500, 0, 10000, 0, outer),
    seg(500, 250, 2000, 250, inner), seg(3500, 250, 5000, 250, inner), seg(5500, 250, 10000, 250, inner),
    // the façade's layer holds much else besides: lone lines far from any wall, so it does not complete the walls' layer by itself
    ...(outer === "WALL" ? [] : [0, 1, 2, 3, 4, 5].map((i) => seg(0, 8000 + 900 * i, 10000, 8000 + 900 * i, outer))),
    // two walls of the inside, both faces on the walls' layer
    seg(2900, 250, 2900, 6000, "WALL"), seg(3020, 250, 3020, 6000, "WALL"), seg(7000, 250, 7000, 6000, "WALL"), seg(7120, 250, 7120, 6000, "WALL"),
  ];
  return { segments, arcs: [], circles: [], texts: [], polylines: [], inserts: [], layers: ["WALL", "COL", outer], unitScale: 1, bounds: { min: { x: 0, y: 0 }, max: { x: 10500, y: 13000 } } } as unknown as ParsedDrawing;
};
const front = (d: ParsedDrawing) => detectWalls(d).filter((w) => w.orientation === "H").map((w) => [w.a.x, w.b.x, w.a.y, w.thickness]).sort((a, b) => a[0] - b[0]);

describe("a façade drawn on two layers", () => {
  it("P-275: the wall between the columns is read by their faces, and its window is left open", () => {
    expect(front(plan("gr"))).toEqual([[500, 2000, 125, 250], [3500, 5000, 125, 250], [5500, 10000, 125, 250]]);
    // without the rule the façade was not read at all
    wallReading.betweenColumns = false;
    try { expect(front(plan("gr"))).toEqual([]); } finally { wallReading.betweenColumns = true; }
  });
  it("P-275: a wall already read is not read twice, and lines none of which is the walls' are no wall", () => {
    expect(front(plan("WALL"))).toHaveLength(3);
    expect(front(plan("gr", "gr2"))).toEqual([]);
    // a glazed front stays open: the windows' layer is no face of a wall
    expect(front(plan("WINDOW"))).toEqual([]);
  });
  it("P-275: a window whose sills are on the walls' layer stays open", () => {
    const d = plan("gr");
    d.segments.push(seg(5600, 90, 9900, 90, "WINDOW"), seg(5600, 160, 9900, 160, "WINDOW"));
    expect(front(d)).toEqual([[500, 2000, 125, 250], [3500, 5000, 125, 250]]);
  });
});
