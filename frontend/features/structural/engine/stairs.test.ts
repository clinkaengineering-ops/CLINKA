import { describe, expect, it } from "vitest";
import type { ParsedDrawing, Segment } from "./types";
import { designStair, findFlights, findStairs } from "./stairs";
import { CONCRETE_UNIT } from "./codes/ecp203";
import { TEST_INPUTS } from "./testInputs";

const drawing = (segments: Segment[]): ParsedDrawing => ({
  segments, arcs: [], texts: [], layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "header",
  bounds: { min: { x: 0, y: 0 }, max: { x: 10000, y: 10000 } },
});
/** a flight running along X: `n` tread lines `w` long, `going` apart, starting at x0, y0 */
const flightX = (x0: number, y0: number, n: number, going = 280, w = 1200, layer = "3"): Segment[] =>
  Array.from({ length: n }, (_, k) => ({ a: { x: x0 + k * going, y: y0 }, b: { x: x0 + k * going, y: y0 + w }, layer }));

describe("stairs on the plan", () => {
  it("a dog-leg stair: two flights side by side become one stair", () => {
    const d = drawing([...flightX(2000, 1000, 9), ...flightX(2000, 2500, 9)]);
    const st = findStairs(d);
    expect(st).toHaveLength(1);
    expect(st[0].flights).toHaveLength(2);
    expect(st[0].flights[0]).toMatchObject({ dir: "X", treads: 9, going: 280, width: 1200 });
  });

  it("a tile grid (lines both ways) is not a stair, nor are a few lines", () => {
    const grid: Segment[] = [];
    for (let k = 0; k < 8; k++) {
      grid.push({ a: { x: 5000 + k * 300, y: 5000 }, b: { x: 5000 + k * 300, y: 6200 }, layer: "1" });
      grid.push({ a: { x: 5000, y: 5000 + k * 300 }, b: { x: 6200, y: 5000 + k * 300 }, layer: "1" });
    }
    expect(findFlights(drawing([...grid, ...flightX(100, 100, 3)]))).toHaveLength(0);
  });

  it("the same flight drawn twice counts once", () => {
    expect(findFlights(drawing([...flightX(2000, 1000, 9, 280, 1200, "3"), ...flightX(2000, 1000, 9, 280, 1200, "STAIR")]))).toHaveLength(1);
  });

  it("waist slab by hand: span, thickness, risers and the moment", () => {
    const st = findStairs(drawing([...flightX(2000, 1000, 9), ...flightX(2000, 2500, 9)]))[0];
    const inputs = { ...TEST_INPUTS, floorHeight: 3000, liveLoad: 2, floorCover: 1.5 };
    const r = designStair(st, inputs);
    // 9 treads × 280 = 2520 run + 1200 landing = 3720 mm; t = 3720/25 → 150 mm; 2 × 10 risers → 150 mm each
    expect(r.span).toBe(9 * 280 + 1200); // 9 treads (the full run, on the safe side) + the landing
    expect(r.t).toBe(Math.max(140, Math.ceil(r.span / 25 / 10) * 10));
    expect(r.risers).toBe(20);
    expect(r.riser).toBe(150);
    const slope = Math.hypot(150, 280) / 280;
    const dead = (r.t / 1000) * CONCRETE_UNIT * slope + 0.075 * CONCRETE_UNIT + 1.5;
    const wu = 1.4 * dead + 1.6 * 3; // stair live load at least 3 kN/m²
    expect(r.wu).toBeCloseTo(wu, 1);
    expect(r.mu).toBeCloseTo((wu * (r.span / 1000) ** 2) / 8, 0);
    expect(r.ok).toBe(true);
    expect(r.main.area).toBeGreaterThan(r.distribution.area);
  });
});
