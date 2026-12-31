// P-327: line ends that meet are one corner wherever the drawing sits.
// The corners were found by sorting the ends into fixed 20 mm cells: two ends a fraction of a millimetre apart
// shared a cell or not by where the cell borders fell, so moving the whole drawing changed which lines made
// a closed outline — and with it what a layer was taken for, and which outlines were read as columns.
import { describe, expect, it } from "vitest";
import { clustersNear, countNear } from "./near";
import { drawingScale, layerFeatures, layerStats, LAYER_FEATURES } from "./layerFeatures";
import { findArchColumns } from "./archColumns";
import type { ParsedDrawing, Segment } from "./types";

const PLACES = [{ x: 0, y: 0 }, { x: 1_000_000, y: 1_000_000 }, { x: 137.3, y: -61.7 }, { x: -2_500_000.4, y: 730_000.9 }, { x: 7, y: 13 }];

/**
 * Boxes drawn as four separate lines whose ends miss one another by 0.4 mm at every corner (as drawn by hand).
 * The first box's corner sits on a border of the old 20 mm cells; the others are spread at awkward offsets.
 */
function boxes(at: { x: number; y: number }, layer: string, w = 300, h = 600, count = 12): ParsedDrawing {
  const segments: Segment[] = [], s = 0.2;
  for (let i = 0; i < count; i++) {
    const x0 = at.x + 10 + i * 4003.7, y0 = at.y + 10 + (i % 3) * 5001.3, x1 = x0 + w, y1 = y0 + h;
    segments.push({ a: { x: x0 + s, y: y0 - s }, b: { x: x1 - s, y: y0 - s }, layer });
    segments.push({ a: { x: x1 + s, y: y0 + s }, b: { x: x1 + s, y: y1 - s }, layer });
    segments.push({ a: { x: x1 - s, y: y1 + s }, b: { x: x0 + s, y: y1 + s }, layer });
    segments.push({ a: { x: x0 - s, y: y1 - s }, b: { x: x0 - s, y: y0 + s }, layer });
  }
  const xs = segments.flatMap((g) => [g.a.x, g.b.x]), ys = segments.flatMap((g) => [g.a.y, g.b.y]);
  return { segments, arcs: [], texts: [], layers: [layer], unitScale: 1, unitSource: "header", bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } } };
}

describe("line ends that meet are one corner wherever the drawing sits (P-327)", () => {
  it("two ends a fraction of a millimetre apart are near one another at every place", () => {
    for (const at of PLACES) {
      for (let k = 0; k < 40; k++) {
        const x = at.x + k * 0.5, y = at.y + k * 0.5; // walks the pair across a border of the old cells
        const pts = [{ x: x - 0.2, y: y - 0.2 }, { x: x + 0.2, y: y + 0.2 }, { x: x + 500, y }];
        expect(countNear(pts, 10), `at ${x}, ${y}`).toEqual([2, 2, 1]);
        const c = clustersNear(pts, 10);
        expect(c[0] === c[1] && c[2] !== c[0], `at ${x}, ${y}`).toBe(true);
      }
    }
  });

  it("ends farther apart than the reach are not one corner, at any place", () => {
    for (const at of PLACES) {
      const pts = [{ x: at.x, y: at.y }, { x: at.x + 10.5, y: at.y }, { x: at.x, y: at.y + 10.5 }];
      expect(countNear(pts, 10)).toEqual([1, 1, 1]);
      expect(new Set(clustersNear(pts, 10)).size).toBe(3);
    }
  });

  it("a chain of near ends is one corner", () => {
    const pts = [0, 8, 16, 24].map((x) => ({ x, y: 0 }));
    expect(new Set(clustersNear(pts, 10)).size).toBe(1);
  });

  it("a layer of closed boxes gives the layer model the same numbers at every place", () => {
    const joined = LAYER_FEATURES.indexOf("joined"), lonely = LAYER_FEATURES.indexOf("lonely");
    const numbers = PLACES.map((at) => {
      const d = boxes(at, "A-FURN");
      return layerFeatures(layerStats(d)[0], drawingScale(d));
    });
    for (const [i, f] of numbers.entries()) {
      expect(f[joined], `joined at ${PLACES[i].x}`).toBe(1); // every line of a closed box meets another at both ends
      expect(f[lonely], `lonely at ${PLACES[i].x}`).toBe(0);
      f.forEach((v, k) => expect(v, `${LAYER_FEATURES[k]} at ${PLACES[i].x}`).toBeCloseTo(numbers[0][k], 9));
    }
  });

  it("flat, upright and 300 mm lines that are off by their last digits count as what they are, at every place", () => {
    // a file's flat line is rarely flat to the last digit; which 15° step it fell in, and whether a 300 mm
    // line was "short", hung on those digits — and they change when the drawing is moved
    const layer = (at: { x: number; y: number }, off: number): ParsedDrawing => {
      const segments: Segment[] = [];
      for (let i = 0; i < 30; i++) {
        const x = at.x + i * 700.3, y = at.y + i * 410.7, lean = i % 2 ? off : -off;
        segments.push({ a: { x, y }, b: { x: x + 2500, y: y + lean }, layer: "L" }); // flat
        segments.push({ a: { x, y: y + 100 }, b: { x: x + lean, y: y + 1900 }, layer: "L" }); // upright
        segments.push({ a: { x: x + 50, y: y + 50 }, b: { x: x + 50 + 300 - Math.abs(off), y: y + 50 }, layer: "L" }); // 300 mm
      }
      const xs = segments.flatMap((g) => [g.a.x, g.b.x]), ys = segments.flatMap((g) => [g.a.y, g.b.y]);
      return { segments, arcs: [], texts: [], layers: ["L"], unitScale: 1, unitSource: "header", bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } } };
    };
    const of = (d: ParsedDrawing) => layerFeatures(layerStats(d)[0], drawingScale(d));
    const exact = of(layer(PLACES[0], 0));
    for (const at of PLACES) {
      const f = of(layer(at, 1e-9));
      f.forEach((v, k) => expect(v, `${LAYER_FEATURES[k]} at ${at.x}, ${at.y}`).toBeCloseTo(exact[k], 6));
    }
  });

  it("columns drawn as four separate lines are read, the same ones, at every place", () => {
    for (const at of PLACES) {
      const cols = findArchColumns(boxes(at, "COL"));
      expect(cols.length, `at ${at.x}, ${at.y}`).toBe(12);
      expect(cols.every((c) => Math.min(c.w, c.h) === 300 && Math.max(c.w, c.h) === 600), `sizes at ${at.x}`).toBe(true);
    }
  });
});
