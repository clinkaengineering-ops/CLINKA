import { describe, expect, it } from "vitest";
import { outsideMap } from "./outside";
import { proposeLayout } from "./layout";
import { offAxisWalls } from "./unread";
import { dropLadders } from "./walls";
import { TEST_INPUTS } from "./testInputs";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import type { ParsedDrawing, Segment, Wall } from "./types";

const seg = (x0: number, y0: number, x1: number, y1: number, layer = "WALL"): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer });
/** a rectangle's four sides; `gap`: an opening this wide in the middle of the bottom side */
const box = (x0: number, y0: number, x1: number, y1: number, gap = 0): Segment[] => {
  const m = (x0 + x1) / 2;
  return [
    ...(gap ? [seg(x0, y0, m - gap / 2, y0), seg(m + gap / 2, y0, x1, y0)] : [seg(x0, y0, x1, y0)]),
    seg(x1, y0, x1, y1), seg(x1, y1, x0, y1), seg(x0, y1, x0, y0),
  ];
};

describe("inside and outside of the outline", () => {
  it("what the outside cannot reach is inside", () => {
    const m = outsideMap(box(0, 0, 10000, 8000))!;
    expect(m.inside({ x: 5000, y: 4000 })).toBe(true);
    expect(m.inside({ x: 300, y: 300 })).toBe(true); // right up to the wall
    expect(m.inside({ x: -600, y: 4000 })).toBe(false);
    expect(m.inside({ x: 5000, y: 9000 })).toBe(false);
    expect(m.insideShare({ x: 0, y: 0 }, { x: 10000, y: 8000 })).toBeGreaterThan(0.9);
    expect(m.insideShare({ x: 0, y: 8200 }, { x: 10000, y: 10500 })).toBeLessThan(0.1);
  });

  it("a door or a window left open in the wall does not let it in; a wide opening does", () => {
    expect(outsideMap(box(0, 0, 10000, 8000, 1800))!.inside({ x: 5000, y: 4000 })).toBe(true);
    const open = outsideMap(box(0, 0, 10000, 8000, 5000))!;
    expect(open.inside({ x: 5000, y: 4000 })).toBe(false);
    expect(open.insideShare({ x: 0, y: 0 }, { x: 10000, y: 8000 })).toBeLessThan(0.3);
  });

  it("the corner a sloped wall cuts off is outside", () => {
    // a square with its lower right corner cut by a wall at 45°
    const m = outsideMap([seg(0, 0, 6000, 0), seg(6000, 0, 10000, 4000), seg(10000, 4000, 10000, 10000), seg(10000, 10000, 0, 10000), seg(0, 10000, 0, 0)])!;
    expect(m.inside({ x: 9300, y: 700 })).toBe(false);
    expect(m.inside({ x: 5000, y: 5000 })).toBe(true);
  });

  it("nothing to pour round gives no map", () => {
    expect(outsideMap([seg(0, 0, 1000, 0)])).toBeNull();
  });
});

describe("the layout keeps to the building", () => {
  const inputs = { ...TEST_INPUTS, floors: 2 };
  const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
  // a hall 12 × 8 m; before its front, 4 m out, a short wall (a fence, a planter) — nearer than 2.5 m it would
  // close onto the façade like a porch, which is the price of closing the doors and windows;
  // and round it all the plot's boundary, a line like any other
  const hall = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
  const front = wall(4500, -4000, 7500, -4000);
  const plot = box(-3000, -7000, 15000, 11000).map((s) => ({ ...s, layer: "PLOT" }));
  const edges = [...hall, front].map((w) => seg(w.a.x, w.a.y, w.b.x, w.b.y)).concat(plot);

  it("puts no column in the strip before the façade, though a plot line encloses it", () => {
    const L = proposeLayout([...hall, front], [], inputs, { edges });
    expect(L.grid.y.some((g) => g.pos < -3000)).toBe(true); // the grid does reach the short wall
    expect(L.columns.length).toBeGreaterThanOrEqual(4);
    expect(L.columns.filter((c) => c.at.y < -500)).toHaveLength(0);
    expect(L.beams.filter((b) => b.a.y < -500 || b.b.y < -500)).toHaveLength(0);
  });

  it("is not heard when the walls are open: a shopfront across the whole front", () => {
    // the front wall gone: the outside comes in everywhere, the four-sides test alone decides as before
    const open = hall.filter((w) => !(w.orientation === "H" && w.a.y === 0));
    const open2 = [...open, wall(0, 0, 500, 0), wall(11500, 0, 12000, 0)];
    const L = proposeLayout(open2, [], inputs, { edges: open2.map((w) => seg(w.a.x, w.a.y, w.b.x, w.b.y)).concat(plot) });
    expect(L.inside.flat().some(Boolean)).toBe(true);
    expect(L.columns.length).toBeGreaterThanOrEqual(4);
  });
});

describe("what feeds it", () => {
  const villa = parseDxf(sampleVillaDxf());
  const drawing = (segments: Segment[]): ParsedDrawing => ({ ...villa, segments, arcs: [], texts: [], fills: [] });

  it("a sloped wall whose other face is drawn in pieces is read along its whole length", () => {
    // 12 m at 30°: one face in one line, the other broken at two windows into three pieces
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const at = (t: number, off: number) => ({ x: t * c - off * s, y: t * s + off * c });
    const line = (t0: number, t1: number, off: number): Segment => ({ a: at(t0, off), b: at(t1, off), layer: "WALL" });
    const pieces = offAxisWalls(drawing([line(0, 12000, 0), line(0, 3000, 250), line(4200, 7800, 250), line(9000, 12000, 250)]));
    expect(pieces).toHaveLength(3);
    const length = pieces.reduce((t, p) => t + Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y), 0);
    expect(length).toBeCloseTo(3000 + 3600 + 3000, -2);
  });

  it("the wide steps before an entrance are steps, not walls", () => {
    const steps = Array.from({ length: 6 }, (_, k) => ({ c: k * 300, lo: 0, hi: 4000 }));
    const walls = [{ c: 5000, lo: 0, hi: 4000 }, { c: 5250, lo: 0, hi: 4000 }];
    expect(dropLadders([...steps, ...walls])).toHaveLength(2);
  });
});
