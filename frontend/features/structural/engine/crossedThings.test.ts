// A cross is a hole in the slab only where it can be one: not a cupboard, a tree, a revolving door or an ornament (RD-07)
import { describe, expect, it } from "vitest";
import { findOpenings } from "./openings";
import { readPlan, withAssumedShafts } from "./planLayout";
import type { ParsedDrawing, Segment } from "./types";

const seg = (x1: number, y1: number, x2: number, y2: number, layer: string): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer });
const crossed = (w: number, h: number, layer: string, box = layer) => [seg(0, 0, w, 0, box), seg(0, h, w, h, box), seg(0, 0, 0, h, box), seg(w, 0, w, h, box), seg(0, 0, w, h, layer), seg(0, h, w, 0, layer)];
const drawing = (segments: Segment[]): ParsedDrawing => ({ segments, arcs: [], texts: [], layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "content", bounds: { min: { x: 0, y: 0 }, max: { x: 9000, y: 9000 } } } as unknown as ParsedDrawing);
const holes = (s: Segment[]) => findOpenings(drawing(s)).length;

describe("RD-07: a cross that is no hole", () => {
  it.each(["furniture", "A-FURN-01", "TREES", "A-DOOR", "floor pattern", "أثاث"])("RD-07: on the layer %s is none", (layer) => {
    expect(holes(crossed(1800, 600, layer))).toBe(0);
  });
  it("more than two lines crossing at its middle are a tree, a door's wings or a star", () => {
    const at = (deg: number) => { const a = (deg * Math.PI) / 180; return seg(1000 - 1000 * Math.cos(a), 1000 - 1000 * Math.sin(a), 1000 + 1000 * Math.cos(a), 1000 + 1000 * Math.sin(a), "0"); };
    expect(holes([...crossed(2000, 2000, "0"), at(20), at(70)])).toBe(0);
    // an axis through the middle of a well is no bough of a tree
    expect(holes([...crossed(2000, 2000, "0"), seg(1000, -3000, 1000, 5000, "0")])).toBe(1);
  });
  it("a well stays a hole: beside walls, on any other layer, its cross in dashes", () => {
    for (const layer of ["0", "WALL", "elv", "VOID", "INDOOR COURT", "محاور"]) expect(holes(crossed(2000, 3000, layer, "WALL"))).toBe(1);
    const dashes = [0, 1].flatMap((k) => Array.from({ length: 10 }, (_, i) => { const p = (t: number): [number, number] => [2000 * t, k ? 2000 - 2000 * t : 2000 * t]; return seg(...p(i / 10), ...p(i / 10 + 0.06), "0"); }));
    expect(holes([...crossed(2000, 2000, "0").slice(0, 4), ...dashes])).toBe(1);
  });
  it("a project edited before keeps the holes it was edited on", () => {
    const l = readPlan("v.dxf", "", drawing(crossed(1800, 900, "furniture")));
    expect(l.openings).toEqual([]);
    expect(withAssumedShafts(l).openings).toHaveLength(1);
  });
});
