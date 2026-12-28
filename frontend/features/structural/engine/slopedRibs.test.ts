// A hollow-block floor with a sloped side. Against OpenSees with every rib a bar of its own, 50 cm apart, ending on the
// sloped beam itself: the ribs' and the straight beams' largest sagging moments (kN·m).
import { describe, expect, it } from "vitest";
import { solveRibs, type RibGrid } from "./grillage";

/** two bays of 5 m, 6 m deep at one end and 6 m + `rise` at the other, columns that do not resist turning; 12 kN/m², 5 kN/m on the beams */
function floor(rise: number, dir: string): RibGrid {
  const X = [0, 5000, 10000], top = (x: number) => 6000 + (rise * x) / 10000, post = (x: number, y: number) => ({ at: { x, y }, kx: 0, ky: 0, held: true });
  const beam = (id: string, x0: number, y0: number, x1: number, y1: number) => ({ id, a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, w: 800, h: 300, on: [{ a: 0, b: Math.hypot(x1 - x0, y1 - y0) / 1000, wa: 5, wb: 5 }] });
  return {
    panels: [0, 1].map((i) => { const a = X[i], b = X[i + 1]; return { panel: { id: `S${i}`, min: { x: a, y: 0 }, max: { x: b, y: top(b) }, poly: [{ x: a, y: 0 }, { x: b, y: 0 }, { x: b, y: top(b) }, { x: a, y: top(a) }], irregular: true }, slab: { id: `S${i}`, kind: "ribbed", thickness: 300, rib: { blockH: 250, dir } }, q: 12 } as never; }),
    beams: [...[0, 1].flatMap((i) => [beam(`B${i}`, X[i], 0, X[i + 1], 0), beam(`T${i}`, X[i], top(X[i]), X[i + 1], top(X[i + 1]))]), ...X.map((x, i) => beam(`V${i}`, x, 0, x, top(x)))],
    posts: X.flatMap((x) => [post(x, 0), post(x, top(x))]), E: 22e6, thickness: 300, openings: [],
  };
}
const ribs = (f: { lines: { panel: string; dir: string; m: { v: number }[] }[] }, k: string) => Math.max(0, ...f.lines.filter((l) => l.panel + l.dir === k).flatMap((l) => l.m.map((m) => m.v)));

describe("P-201: the ribs of a hourdi floor with a sloped side are analysed", () => {
  const reference: [number, string, number, Record<string, number>, Record<string, number>][] = [
    [1000, "both", 977.7, { S0X: 9.23, S0Y: 27.74, S1X: 10.54, S1Y: 28.12 }, { B0: 48.7, V0: 71, V1: 122, V2: 98.9 }],
    [3000, "both", 1114.7, { S0X: 9.69, S0Y: 35.54, S1X: 11.82, S1Y: 37.24 }, { B0: 50.7, V0: 69, V1: 157.9, V2: 161.1 }],
    [6000, "both", 1323.3, { S0X: 10.83, S0Y: 51.66, S1X: 14.21, S1Y: 59.21 }, { B0: 56.2, V0: 73.1, V1: 230.9, V2: 261.7 }],
    [3000, "Y", 1114.7, { S0Y: 34.12, S1Y: 50.74 }, { B0: 71.9, T0: 74.6, T1: 100.2, V1: 130.5, V2: 118 }],
    [6000, "Y", 1323.3, { S0Y: 43.66, S1Y: 75.27 }, { B0: 73.9, T0: 85, T1: 137.9, V1: 204.1, V2: 231.6 }],
  ];
  it.each(reference)("a side that climbs %i mm in 10 m, ribs %s", (rise, dir, load, R, B) => {
    const f = solveRibs(floor(rise, dir), true);
    if ("why" in f) throw new Error(f.why);
    expect(f.load / load).toBeCloseTo(1, 3);
    for (const [k, v] of Object.entries(R)) { expect(ribs(f, k) / v).toBeGreaterThan(0.97); expect(ribs(f, k) / v).toBeLessThan(1.1); }
    for (const [k, v] of Object.entries(B)) { expect(f.beams.get(k)!.pos / v).toBeGreaterThan(0.97); expect(f.beams.get(k)!.pos / v).toBeLessThan(1.03); }
  });
  it("a sloped side with no beam on it is refused: its ribs would hang", () => {
    const g = floor(3000, "Y");
    expect(solveRibs({ ...g, beams: g.beams.filter((b) => b.id !== "T1") }, true)).toEqual({ why: "outline" });
  });
});
