// P-326: the walls read from a drawing must not depend on where the drawing sits.
// Two faces 450 mm apart (the thickest wall read) were a wall or not by the last digits of their
// coordinates: 158 of 329 real drawings read differently after being moved, with nothing else changed.
import { describe, expect, it } from "vitest";
import { detectWalls } from "./walls";
import type { ParsedDrawing, Segment } from "./types";

/** a length in mm as it comes from a file drawn in metres */
const M = (mm: number) => Number((mm / 1000).toFixed(5)) * 1000;

/** walls one above the other, each two faces `gap` apart, starting at heights with awkward fractions */
function stack(gap: number, at: { x: number; y: number }, length = 3000): ParsedDrawing {
  const fr = [0.37, 0.1, 0.7, 0.13, 0.29, 0.61, 0.83, 0.97, 0.03, 0.45, 0.59, 0.71];
  const segments: Segment[] = [];
  fr.forEach((f, i) => {
    // each face written in metres as its own number and turned into mm, as a drawing file read in metres gives it
    const base = i * 5000 + 40942 + f, lo = M(base), hi = M(base + gap), y = at.y + lo, y2 = at.y + hi;
    segments.push({ a: { x: at.x, y }, b: { x: at.x + length, y }, layer: "WALL" });
    segments.push({ a: { x: at.x, y: y2 }, b: { x: at.x + length, y: y2 }, layer: "WALL" });
  });
  return { segments, arcs: [], texts: [], layers: ["WALL"], unitScale: 1, unitSource: "header", bounds: { min: { x: at.x, y: at.y }, max: { x: at.x + length, y: at.y + 12 * 5000 + 50000 } } };
}
const PLACES = [{ x: 0, y: 0 }, { x: 1_000_000, y: 1_000_000 }, { x: 137.3, y: -61.7 }, { x: -2_500_000.4, y: 730_000.9 }, { x: 0.1, y: 0.2 }];

describe("walls read the same wherever the drawing sits (P-326)", () => {
  it("a wall of the thickest size read is a wall at every place", () => {
    for (const at of PLACES) {
      const walls = detectWalls(stack(450, at));
      expect(walls.length, `at ${at.x}, ${at.y}`).toBe(12);
      expect(walls.every((w) => w.thickness === 450)).toBe(true);
    }
  });
  it("a wall of the thinnest size read is a wall at every place", () => {
    for (const at of PLACES) expect(detectWalls(stack(60, at)).length, `at ${at.x}, ${at.y}`).toBe(12);
  });
  it("faces that overlap by just the least length are a wall at every place", () => {
    for (const at of PLACES) expect(detectWalls(stack(200, at, 300)).length, `at ${at.x}, ${at.y}`).toBe(12);
  });
  it("past the sizes read, no wall at any place", () => {
    for (const at of PLACES) {
      expect(detectWalls(stack(450.5, at)).length, `at ${at.x}, ${at.y}`).toBe(0);
      expect(detectWalls(stack(59.5, at)).length, `at ${at.x}, ${at.y}`).toBe(0);
    }
  });
  it("a face with two partners equally far takes the same one at every place", () => {
    const read = (at: { x: number; y: number }) => {
      const segments: Segment[] = [];
      [0.37, 0.13, 0.71, 0.29].forEach((f, i) => {
        const base = i * 7000 + 3281 + f, x = at.x, y = at.y + M(base), y1 = at.y + M(base + 125), y2 = at.y + M(base + 250);
        // a face between two others, 125 mm from each: the lower one first in the drawing, the upper one longer
        segments.push({ a: { x, y }, b: { x: x + 2500, y }, layer: "WALL" });
        segments.push({ a: { x, y: y1 }, b: { x: x + 5500, y: y1 }, layer: "WALL" });
        segments.push({ a: { x, y: y2 }, b: { x: x + 5500, y: y2 }, layer: "WALL" });
      });
      const d: ParsedDrawing = { segments, arcs: [], texts: [], layers: ["WALL"], unitScale: 1, unitSource: "header", bounds: { min: at, max: { x: at.x + 5500, y: at.y + 30000 } } };
      return detectWalls(d).map((w) => [w.a.x - at.x, w.a.y - at.y, w.b.x - at.x, w.b.y - at.y, w.thickness].map((v) => Math.round(v * 10) / 10).join(",")).sort();
    };
    const first = read(PLACES[0]);
    for (const at of PLACES.slice(1)) expect(read(at), `at ${at.x}, ${at.y}`).toEqual(first);
  });
});
