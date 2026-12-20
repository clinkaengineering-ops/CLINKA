import { describe, expect, it } from "vitest";
import { findOpenings, removeVoidPanels } from "./openings";
import type { Layout, ParsedDrawing, Segment } from "./types";

const seg = (ax: number, ay: number, bx: number, by: number): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, layer: "PDF" });
const drawing = (segments: Segment[]): ParsedDrawing => ({ segments, texts: [], layers: ["PDF"], bounds: { min: { x: 0, y: 0 }, max: { x: 10000, y: 10000 } } } as unknown as ParsedDrawing);

/** a dashed line from a to b: dashes of 200 mm with 100 mm gaps, coordinates rounded like a PDF */
function dashed(ax: number, ay: number, bx: number, by: number): Segment[] {
  const len = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / len, uy = (by - ay) / len;
  const out: Segment[] = [];
  for (let t = 0; t < len; t += 300) {
    const e = Math.min(len, t + 200);
    out.push(seg(Math.round(ax + ux * t), Math.round(ay + uy * t), Math.round(ax + ux * e), Math.round(ay + uy * e)));
  }
  return out;
}
const box = (x0: number, y0: number, x1: number, y1: number) => [seg(x0, y0, x1, y0), seg(x1, y0, x1, y1), seg(x1, y1, x0, y1), seg(x0, y1, x0, y0)];

describe("openings drawn with an X", () => {
  it("finds a light well whose X is dashed (a PDF's pieces)", () => {
    const d = drawing([...box(1000, 1000, 3000, 4000), ...dashed(1000, 1000, 3000, 4000), ...dashed(1000, 4000, 3000, 1000)]);
    const o = findOpenings(d);
    expect(o).toHaveLength(1);
    expect(o[0].w).toBeCloseTo(2000, -2);
    expect(o[0].h).toBeCloseTo(3000, -2);
  });

  it("finds a well whose X lies on the same line as longer diagonals (a stair beside it)", () => {
    // the X of a 1.3 m box drawn as part of longer lines on the same diagonals (a stair's
    // break lines continuing past one corner each)
    const d = drawing([...box(5000, 5000, 6300, 6300), seg(4000, 4000, 6300, 6300), seg(5000, 6300, 6800, 4500)]);
    const o = findOpenings(d);
    expect(o).toHaveLength(1);
    expect(o[0].at.x).toBeCloseTo(5650, -2);
    expect(o[0].w).toBeCloseTo(1300, -2);
  });

  it("ignores a single diagonal (a stair break line) and tiny crossings", () => {
    expect(findOpenings(drawing([...box(0, 0, 2000, 2000), seg(0, 0, 2000, 2000)]))).toHaveLength(0);
    expect(findOpenings(drawing([...box(0, 0, 300, 300), seg(0, 0, 300, 300), seg(0, 300, 300, 0)]))).toHaveLength(0);
  });

  it("a panel the opening fills is no slab; a small opening stays inside its panel", () => {
    const panel = (id: string, x0: number, x1: number) => ({ id, xi: 0, yi: 0, xi2: 1, yi2: 1, min: { x: x0, y: 0 }, max: { x: x1, y: 3000 }, cont: { left: false, right: false, bottom: false, top: false } });
    const l = { slabs: [panel("S1", 0, 2000), panel("S2", 2000, 6000)], warnings: [], openings: [{ at: { x: 1000, y: 1500 }, w: 2000, h: 3000, kind: "well" as const }, { at: { x: 4000, y: 1500 }, w: 800, h: 800, kind: "well" as const }] } as unknown as Layout;
    const r = removeVoidPanels(l);
    expect(r.slabs.map((s) => s.id)).toEqual(["S2"]);
    expect(r.warnings).toContain("void-panels:1");
  });
});
