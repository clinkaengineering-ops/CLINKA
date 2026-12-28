// A flat slab with a sloped side as one plate: its cells step along the side. Against OpenSees (ShellDKGT, 20 736
// triangles whose edges lie on the side itself): what each column takes, and the moment across the floor at mid-bay.
import { describe, expect, it } from "vitest";
import { flatMoments, solveFlat, type FlatGrid } from "./flatPlate";

/** three bays of 6 m, 9 m deep at one end and 9 m + `rise` at the other; 22 cm, 15 kN/m², columns 50 × 50 that do not turn */
function floor(rise: number): FlatGrid {
  const X = [0, 6000, 12000, 18000], top = (x: number) => 9000 + (rise * x) / 18000, panels: FlatGrid["panels"] = [], columns: FlatGrid["columns"] = [];
  const add = (id: string, poly: { x: number; y: number }[], cut: boolean) => {
    const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
    panels.push({ panel: { id, min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) }, poly, ...(cut ? { irregular: true } : {}) }, slab: { kind: "flat" }, q: 15 } as never);
  };
  for (let i = 0; i < 3; i++) {
    const a = X[i], b = X[i + 1];
    add(`B${i}`, [{ x: a, y: 0 }, { x: b, y: 0 }, { x: b, y: 5000 }, { x: a, y: 5000 }], false);
    add(`T${i}`, [{ x: a, y: 5000 }, { x: b, y: 5000 }, { x: b, y: top(b) }, { x: a, y: top(a) }], true);
  }
  X.forEach((x, i) => { const cx = Math.min(17750, Math.max(250, x)); [250, 5000, top(cx) - 400].forEach((y, j) => columns.push({ id: `C${i}${j}`, at: { x: cx, y }, w: 500, d: 500, kx: 1e8, ky: 1e8 })); });
  return { panels, columns, beams: [], drops: [], openings: [], t: 220, E: 22e6 };
}

describe("P-205: a flat slab floor with a sloped side is analysed as one plate", () => {
  /** rise (mm), the whole load (kN), the columns' (kN), and at x (mm) the moment along X of the lower 5 m and of the rest (kN·m) */
  const reference: [number, number, Record<string, number>, [number, number, number][]][] = [
    [1500, 2632.5, { C00: 116.4, C01: 195.7, C02: 104.7, C10: 228.3, C11: 410.3, C12: 210.6, C20: 226.8, C21: 433.3, C22: 239.5, C30: 114.4, C31: 231.1, C32: 121.6 }, [[3000,106,86.2],[9000,106.9,100.7],[15000,106.7,113.6]]],
    [4000, 2970, { C00: 115.9, C01: 196.8, C02: 116.1, C10: 225.4, C11: 448, C12: 255, C20: 219.8, C21: 517.9, C22: 316.6, C30: 110.3, C31: 291, C32: 157.3 }, [[3000,106,94.6],[9000,106.3,127.8],[15000,103.9,168.3]]],
    [8000, 3510, { C00: 115.2, C01: 196.1, C02: 135.7, C10: 217.9, C11: 513, C12: 332.2, C20: 192.2, C21: 643.2, C22: 491.7, C30: 91.8, C31: 396, C32: 185 }, [[3000,105.1,102],[9000,102.1,150.6],[15000,93,257.8]]],
  ];
  it.each(reference)("a side that climbs %i mm in 18 m: loads, columns and moments", (rise, load, R, S) => {
    const f = solveFlat(floor(rise), undefined, 1, true);
    if ("why" in f) throw new Error(f.why);
    expect(f.load / load).toBeCloseTo(1, 3);
    for (const [id, v] of Object.entries(R)) { expect(f.reactions.get(id)! / v).toBeGreaterThan(0.94); expect(f.reactions.get(id)! / v).toBeLessThan(1.06); }
    const mx = flatMoments(f).mx as ArrayLike<number>, ny = f.ys.length - 1;
    const across = (x: number, low: boolean) => {
      let i = 0, m = 0;
      while (i < f.xs.length - 2 && f.xs[i + 1] <= x) i++;
      for (let j = 0; j < ny; j++) if (f.own[i * ny + j] >= 0 && (f.ys[j] + f.ys[j + 1]) / 2 < 5000 === low) m += (mx[i * ny + j] * (f.ys[j + 1] - f.ys[j])) / 1000;
      return m;
    };
    for (const [x, low, high] of S) for (const q of [across(x, true) / low, across(x, false) / high]) { expect(q).toBeGreaterThan(0.93); expect(q).toBeLessThan(1.1); }
  });
  it("an opening in a panel with a sloped side takes its load away: it is not thrown on the slab around it", () => {
    const g = floor(4000), whole = solveFlat(g, undefined, 1, true), hole = solveFlat({ ...g, openings: [{ at: { x: 9000, y: 7000 }, w: 2000, h: 1500, kind: "well" }] }, undefined, 1, true);
    if ("why" in whole || "why" in hole) throw new Error("not solved");
    // 2 × 1.5 m at 15 kN/m²
    expect((whole.load - hole.load) / 45).toBeGreaterThan(0.95);
    expect((whole.load - hole.load) / 45).toBeLessThan(1.05);
  });
  it("a floor whose sides are all square is the same with and without following sloped ones", () => {
    // (a beam over the opening too: what stands on it is not looked for further away)
    const beam = { a: { x: 6000, y: 7000 }, b: { x: 12000, y: 7000 }, w: 250, h: 220, built: false, on: [{ a: 0, b: 6, wa: 12, wb: 12 }] };
    const g = floor(0), L: FlatGrid = { ...g, beams: [beam], openings: [{ at: { x: 9000, y: 7000 }, w: 2000, h: 1500, kind: "well" }] }, a = solveFlat(L), b = solveFlat(L, undefined, 1, true);
    if ("why" in a || "why" in b) throw new Error("not solved");
    expect(b.load).toBe(a.load);
    expect([...b.reactions]).toEqual([...a.reactions]);
  });
  it("a panel with no outline of its own is still refused", () => {
    const g = floor(4000);
    delete (g.panels[1].panel as { poly?: unknown }).poly;
    expect(solveFlat(g, undefined, 1, true)).toEqual({ why: "outline" });
  });
});
