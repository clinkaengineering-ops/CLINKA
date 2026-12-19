import { describe, expect, it } from "vitest";
import { beamDeflection, crackedInertia, DEFLECTION } from "./deflection";
import { concreteE } from "./codes/ecp203";

describe("beam deflection (service)", () => {
  it("cracked inertia of a rectangle by hand", () => {
    // 250 × d 450, As 1000, n 8: x = 140.7 mm, Icr = b x³/3 + n As (d − x)² ≈ 9.97e8 mm⁴
    expect(crackedInertia(250, 450, 1000, 8) / 1e8).toBeCloseTo(9.97, 1);
  });

  it("uncracked simple span: 5wL⁴/384EIg, plus creep on the sustained load", () => {
    const b = 300, h = 700, L = 4000, wd = 5, fcu = 25;
    const r = beamDeflection({ b, h, d: 650, as: 600, L, wd, wl: 0, m1: 0, m2: 0, fcu });
    const EIg = (concreteE(fcu) * (b * h ** 3) / 12) / 1e9; // kN·m²
    const simple = ((5 * wd * 4 ** 4) / (384 * EIg)) * 1000; // mm
    expect(r.ieRatio).toBe(1); // not cracked
    expect(r.total).toBeCloseTo(simple * (1 + DEFLECTION.creep), 6);
  });

  it("fixed ends cut the deflection to a fifth", () => {
    const base = { b: 300, h: 700, d: 650, as: 600, L: 4000, wd: 5, wl: 0, fcu: 25 };
    const free = beamDeflection({ ...base, m1: 0, m2: 0 });
    const w = 5, L = 4;
    const fixed = beamDeflection({ ...base, m1: (w * L * L) / 12, m2: (w * L * L) / 12 });
    expect(fixed.total / free.total).toBeCloseTo(0.2, 6);
  });

  it("a shallow wide hidden beam over 6 m fails, the same beam dropped to 600 deep passes", () => {
    const load = { L: 6000, wd: 30, wl: 10, m1: 60, m2: 60, fcu: 25 };
    const hidden = beamDeflection({ b: 1200, h: 300, d: 257, as: 3000, ...load });
    const dropped = beamDeflection({ b: 250, h: 600, d: 557, as: 1500, ...load });
    expect(hidden.ok).toBe(false);
    expect(dropped.ok).toBe(true);
  });
});
