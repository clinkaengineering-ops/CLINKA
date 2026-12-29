import { describe, expect, it } from "vitest";
import { stairTrimmers, withStairTrimmers } from "./stairTrimmers";
import type { Layout } from "./types";

// one panel of 5 × 8 m between beams, a stair of 3 × 3.4 m against its lower beam
const beam = (id: string, axis: "X" | "Y", x0: number, y0: number, x1: number, y1: number) => ({ id, axis, a: { x: x0, y: y0 }, b: { x: x1, y: y1 } });
const layout = (min: { x: number; y: number }, max: { x: number; y: number }) => ({
  grid: { x: [0, 5000].map((pos) => ({ pos })), y: [0, 8000].map((pos) => ({ pos })) }, inside: [[true]], warnings: [], columns: [],
  slabs: [{ id: "S1", min: { x: 0, y: 0 }, max: { x: 5000, y: 8000 } }],
  beams: [beam("B1", "X", 0, 0, 5000, 0), beam("B2", "X", 0, 8000, 5000, 8000), beam("B3", "Y", 0, 0, 0, 8000), beam("B4", "Y", 5000, 0, 5000, 8000)],
  stairs: [{ id: "ST1", min, max, flights: [{ dir: "X", min, max: { x: max.x, y: min.y + 1100 }, treads: 9, going: 300, width: 1100 }] }],
}) as unknown as Layout;

describe("a stair in the middle of a slab", () => {
  it("P-259: each side of its well with no beam near it gets one, run to the beams it meets", () => {
    const got = stairTrimmers(layout({ x: 1700, y: 200 }, { x: 4700, y: 3600 }));
    // the top side from beam to beam; the left one from the lower beam up to it; the other two have beams of their own
    expect(got.map((b) => [b.uid, b.a, b.b])).toEqual([
      ["stair:ST1:top", { x: 0, y: 3600 }, { x: 5000, y: 3600 }],
      ["stair:ST1:left", { x: 1700, y: 0 }, { x: 1700, y: 3600 }],
    ]);
  });
  it("a stair between beams, and a flat slab, are left as they were", () => {
    const between = layout({ x: 200, y: 200 }, { x: 4800, y: 7800 });
    expect(stairTrimmers(between)).toEqual([]);
    expect(withStairTrimmers(between)).toBe(between);
    const flat = layout({ x: 1700, y: 200 }, { x: 4700, y: 3600 });
    expect(withStairTrimmers(flat, "flat")).toBe(flat);
    expect(withStairTrimmers(flat).warnings).toEqual(["stair-trimmers:2"]);
  });
});
