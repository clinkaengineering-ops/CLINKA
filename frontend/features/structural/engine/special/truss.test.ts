import { describe, expect, it } from "vitest";
import { compressionCapacity, designTruss, solveTruss, tensionCapacity } from "./truss";

describe("steel roof truss", () => {
  it("the solver: a two-bar truss under a point load matches statics", () => {
    // apex at (2, 1.5) on supports (0,0) and (4,0), 10 kN down: each bar −10 / (2 sin θ), sin θ = 0.6
    const r = solveTruss([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 1.5 }], [{ i: 0, j: 2, EA: 1e5 }, { i: 1, j: 2, EA: 1e5 }], [true, true, true, true, false, false], [0, 0, 0, 0, 0, -10]);
    expect(r.forces[0]).toBeCloseTo(-10 / (2 * 0.6), 6);
    expect(r.forces[1]).toBeCloseTo(-10 / (2 * 0.6), 6);
  });

  it("a Pratt truss: mid-span chords ≈ M / h, end diagonal ≈ V / sin θ", () => {
    const i = { span: 20, depth: 2, spacing: 5, dead: 0.5, live: 0.6, fy: 275 };
    const d = designTruss(i);
    const wu = (1.4 * 0.5 + 1.6 * 0.6) * 5; // ECP factors, kN/m
    const M = (wu * 20 * 20) / 8;
    const top = d.groups.find((g) => g.group === "top")!;
    const bottom = d.groups.find((g) => g.group === "bottom")!;
    // the top chord carries M / h at mid-span; the bottom chord peaks one panel short of it
    // (the Pratt diagonals meet the mid-span top joint): M at x = L/2 − p over h
    const p = 20 / d.panels, x = 10 - p;
    expect(-top.compression).toBeCloseTo(M / 2, 0);
    expect(bottom.tension).toBeCloseTo((wu * x * (20 - x)) / 2 / 2, 0);
    expect(d.reaction).toBeCloseTo((wu * 20) / 2, 0);
    expect(d.groups.every((g) => g.ratio <= 1.0001)).toBe(true);
    expect(d.deflection).toBeLessThanOrEqual(d.deflectionAllowed);
    expect(d.kgPerM2).toBeGreaterThan(5);
    expect(d.kgPerM2).toBeLessThan(40);
  });

  it("AISC E3 compression: a stocky member near the squash load, a slender one far below", () => {
    const stocky = compressionCapacity(1836, 38.3, 0.5, 275);
    const slender = compressionCapacity(1836, 38.3, 6, 275);
    expect(stocky).toBeGreaterThan(0.95 * tensionCapacity(1836, 275));
    expect(slender).toBeLessThan(0.4 * tensionCapacity(1836, 275));
  });

  it("a shallow truss is flagged", () => {
    expect(designTruss({ span: 30, depth: 1.5, spacing: 6, dead: 0.5, live: 0.6, fy: 355 }).notes).toContain("truss-shallow");
  });
});
