import { describe, expect, it } from "vitest";
import { designMinaret } from "./minaret";
import { withCode } from "../codes/active";

const base = { height: 30, diameter: 3000, wall: 250, windSpeed: 33, cs: 0.15, topWeight: 100, fcu: 30, fy: 360, soilBearing: 200 };

describe("minaret as a vertical cantilever", () => {
  it("weight and the earthquake moment by hand", () => {
    const m = designMinaret(base);
    // wall area π/4 (3² − 2.5²) = 2.16 m²; weight 2.16 × 30 × 25 + 100 = 1720 kN
    expect(m.weight).toBeCloseTo(2.16 * 30 * 25 + 100, -1);
    // quake: 0.15 × 1620 × 20 m (2H/3) + 0.15 × 100 × 30 m
    expect(m.quake.moment).toBeCloseTo(0.15 * 1620 * 20 + 0.15 * 100 * 30, -2);
    expect(m.quake.shear).toBeCloseTo(0.15 * 1720, -1);
  });

  it("the ring steel carries the design moment: As fy 2r/π ≥ Mu", () => {
    const m = designMinaret(base);
    const r = (3000 - 250) / 2;
    expect(((m.as * 360) / 1.15) * ((2 * r) / Math.PI) / 1e6).toBeGreaterThanOrEqual(m.mu * 0.999);
    expect(m.ratio).toBeGreaterThanOrEqual(0.5);
    expect(m.ok).toBe(true);
  });

  it("a taller, thinner minaret: more steel, a bigger raft, flagged when too slender", () => {
    const a = designMinaret(base);
    const b = designMinaret({ ...base, height: 50, diameter: 3000 });
    expect(b.mu).toBeGreaterThan(a.mu);
    expect(b.foundation.B).toBeGreaterThanOrEqual(a.foundation.B);
    expect(designMinaret({ ...base, height: 50, diameter: 3000 }).notes).toContain("minaret-slender");
  });

  it("wind follows the code chosen", () => {
    const eg = designMinaret({ ...base, cs: 0 });
    const sa = withCode("SA", () => designMinaret({ ...base, cs: 0, windSpeed: 45 }));
    expect(eg.wind.moment).toBeGreaterThan(0);
    expect(sa.wind.moment).toBeGreaterThan(0);
    expect(eg.governs).toBe("wind");
  });
});
