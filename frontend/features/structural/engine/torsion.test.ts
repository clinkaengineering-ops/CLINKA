// Torsion with shear, against hand calculations written out here.
import { describe, expect, it } from "vitest";
import { withCode } from "./codes/active";
import { parseStirrups, stirrupArea } from "./stirrups";
import { designTwist, twistEnds } from "./torsion";

describe("the torque of a balcony on its beam", () => {
  it("along the whole beam: half to each end; on a part of it: more to the nearer end", () => {
    expect(twistEnds(10, 0, 4, 4)).toEqual({ start: 20, end: 20 });
    // 10 kN·m/m over the first 2 m of 4: 20 in all, its middle at 1 m → 3/4 to the start
    const p = twistEnds(10, 0, 2, 4);
    expect(p.start).toBeCloseTo(15, 9);
    expect(p.end).toBeCloseTo(5, 9);
  });
});

describe("a section in torsion and shear", () => {
  it("Egyptian code: 300 × 600, 25 kN·m and 120 kN, by hand", () => {
    // x = 240, y = 540: Aoh = 129 600, ph = 1560, te = 83.08, Ao = 110 160 → qtu = 25e6 / (2 × 110 160 × 83.08) = 1.366
    // d = 550: qu = 0.727 → √(…) = 1.547; the most, fcu 30: 0.7 √20 = 3.13 → 0.494
    const r = designTwist(25, 120, 300, 600, 25, 30, 400);
    expect(r.needed).toBe(true);
    expect(r.ok).toBe(true);
    expect(r.strut).toBeCloseTo(0.494, 2);
    // a leg: 25e6 / (2 × 110 160 × 240/1.15) = 0.5437 mm²/mm; shear: (0.727 − 0.537) × 300 / 208.7 / 2 = 0.137
    const s = parseStirrups(r.stirrups)!;
    expect(stirrupArea(r.stirrups) / s.legs / 1000).toBeGreaterThanOrEqual(0.68);
    // the bars: 0.5437 × 1560 × 240 / 400 = 509 — the least, 0.4 √20 × 180 000 / 347.8 − 509 = 417, is less
    expect(r.along).toBeCloseTo(509, -1);
  });

  it("a torque the code lets be left out asks for nothing", () => {
    expect(designTwist(1, 60, 300, 600, 25, 30, 400)).toMatchObject({ needed: false, ok: true, along: 0 });
  });

  it("a section too small for it is refused, not given weaker stirrups", () => {
    expect(designTwist(90, 200, 250, 500, 25, 30, 400).ok).toBe(false);
  });

  it("the four profiles ask for stirrups and bars of the same order", () => {
    const all = (["EG", "SA", "US", "UK"] as const).map((profile) => withCode(profile, () => designTwist(25, 120, 300, 600, 25, 25, 420)));
    for (const r of all) {
      expect(r.needed).toBe(true);
      expect(r.ok).toBe(true);
      expect(r.along).toBeGreaterThan(200);
      expect(r.along).toBeLessThan(2500);
    }
  });
});
