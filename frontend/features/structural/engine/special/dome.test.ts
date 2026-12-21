import { describe, expect, it } from "vitest";
import { designDome } from "./dome";

const base = { finishes: 1.5, live: 0.75, fcu: 25, fy: 360, supports: 8 };

describe("concrete dome by the membrane theory", () => {
  it("a hemisphere has no thrust: the ring carries no hoop tension", () => {
    const d = designDome({ ...base, span: 10000, rise: 5000 });
    expect(d.R).toBe(5000);
    expect(d.phi0).toBeCloseTo(90, 1);
    // Nφ(90°) = −w R / (1 + 0) = −5 wu ; Nθ(90°) = w R (1 − 0) = +5 wu (tension at the base)
    expect(d.nPhi).toBeCloseTo(-5 * d.wu, 0);
    expect(d.nTheta).toBeCloseTo(5 * d.wu, 0);
    expect(d.ring.T).toBe(0);
    expect(d.hoopSteel).toBeGreaterThan(d.mesh - 1);
  });

  it("a shallow cap, 12 m span 3 m rise: R = 7.5 m, φ0 = 53.13°, ring tension 16.9 wu", () => {
    const d = designDome({ ...base, span: 12000, rise: 3000 });
    expect(d.R).toBe(7500);
    expect(d.phi0).toBeCloseTo(53.1, 1);
    // Nφ = −7.5 wu / 1.6 ; H = 4.6875 wu × 0.6 ; T = H × 6 m
    expect(d.nPhi).toBeCloseTo((-7.5 * d.wu) / 1.6, 0);
    expect(d.ring.T).toBeCloseTo(16.875 * d.wu, -1);
    expect(d.ring.as).toBeGreaterThan(0);
  });

  it("buckling decides the thickness: wu ≤ 0.05 E (t / R)²", () => {
    const d = designDome({ ...base, span: 30000, rise: 6000 });
    expect(d.buckling.ok).toBe(true);
    expect(d.buckling.load).toBeLessThanOrEqual(d.buckling.allowed);
    expect(d.t).toBeGreaterThanOrEqual(100);
    // the hoop is in tension only below about 51.8° from the crown
    expect(d.tensionFrom).toBeCloseTo(51.8, 1);
  });

  it("a nearly flat dome is refused (it is not a membrane shell)", () => {
    const d = designDome({ ...base, span: 20000, rise: 1000 });
    expect(d.ok).toBe(false);
    expect(d.notes).toContain("dome-flat");
  });
});
