import { describe, expect, it } from "vitest";
import { crackWidth } from "./crackWidth";
import { designRaft } from "./footings";
import { TEST_INPUTS } from "./testInputs";
import type { DesignResult, Layout } from "./types";

describe("crack width of a section in bending (EN 1992-1-1, 7.3.4)", () => {
  // a metre of slab 600 deep, d 520, 8Φ20 under 70 mm, C25, 300 kN·m working — by hand:
  // Ecm = 22000 · 3.3^0.3 = 31476, n = 3 · 6.354 = 19.06, As = 2513, r = 47.91, x = −47.91 + √(47.91² + 2 · 47.91 · 520) = 180.4
  // σ = 300e6 / (2513 · (520 − 60.1)) = 259.6 ; hc,ef = min(200, 139.9, 300) → ρ = 0.01797
  // sr = 3.4 · 70 + 0.17 · 20 / 0.01797 = 427 ; fctm = 2.565 ; ε = (259.6 − 0.4 · 142.7 · 1.114) / 200000 = 0.000980
  it("equals the hand calculation", () => {
    const c = crackWidth(300, 1000, 600, 520, 2513.3, 20, 70, 25);
    expect(c.stress).toBeCloseTo(259.6, 0);
    expect(c.spacing / 427).toBeCloseTo(1, 2);
    expect(c.w).toBeCloseTo(0.418, 2);
    expect(c.whole).toBe(false);
  });
  it("more steel, thinner bars and a smaller moment close it", () => {
    const w = (m: number, as: number, dia: number) => crackWidth(m, 1000, 600, 520, as, dia, 70, 25).w;
    expect(w(300, 4000, 20)).toBeLessThan(w(300, 2513, 20));
    expect(w(300, 2513, 16)).toBeLessThan(w(300, 2513, 25));
    expect(w(200, 2513, 20)).toBeLessThan(w(300, 2513, 20));
    expect(w(-300, 2513, 20)).toBe(w(300, 2513, 20));
  });
  it("under the cracking moment the section is said to be whole", () => {
    expect(crackWidth(100, 1000, 600, 520, 2513, 20, 70, 25).whole).toBe(true);
  });
});

describe("the raft's widest crack", () => {
  it("is worked out on the raft's own steel and working moments, and changes neither", () => {
    const xs = [0, 6000, 12000, 18000], columns = xs.flatMap((x, i) => xs.map((y, j) => ({ id: `C${i}${j}`, xi: i, yi: j, at: { x, y }, inRoom: false })));
    const layout = { grid: { x: xs.map((pos, i) => ({ id: `${i + 1}`, axis: "X", pos })), y: xs.map((pos, i) => ({ id: "ABCD"[i], axis: "Y", pos })) }, inside: [0, 1, 2].map(() => [true, true, true]), columns, beams: [], slabs: [], warnings: [] } as unknown as Layout;
    const design = { columns: columns.map((c) => ({ id: c.id, b: 400, t: 800, pu: 4400, axial: 4000 })) } as unknown as DesignResult;
    const r = designRaft(layout, design, { ...TEST_INPUTS, soilBearing: 150 }), s = r.springs!;
    expect(r.crack).toBeDefined();
    const field = crackWidth(s.field / 1.45, 1000, r.h, r.h - 80, r.bottom.area, r.bottom.dia, 70, 0.8 * TEST_INPUTS.fcu), top = crackWidth(s.top / 1.45, 1000, r.h, r.h - 80, r.top.area, r.top.dia, 70, 0.8 * TEST_INPUTS.fcu);
    for (const c of [field, top]) if (!c.whole) expect(r.crack!.w).toBeGreaterThanOrEqual(Math.floor(c.w * 100) / 100);
  }, 30000);
});
