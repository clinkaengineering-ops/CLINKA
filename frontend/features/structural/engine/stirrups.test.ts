import { describe, expect, it } from "vitest";
import { withCode } from "./codes/active";
import { beamStirrups, leastStirrupRatio, mostStirrups, parseStirrups, shearCapacity, stirrupArea, stirrupLegs } from "./stirrups";
import { standardizeBeams, beamBars } from "./design";
import type { BeamDesign } from "./types";

describe("stirrups", () => {
  it("whatever the shear, the stirrups given carry it — or the section is refused", () => {
    for (const profile of ["EG", "SA", "US", "UK"] as const) withCode(profile, () => {
      for (const b of [250, 300, 600, 1000, 1600]) for (const d of [207, 457, 657]) for (let qu = 0.1; qu <= 4; qu += 0.1) {
        const s = beamStirrups(qu, b, d, 30);
        if (s === null) continue;
        expect(shearCapacity(s, b, d, 30), `${profile} ${b}×${d} qu ${qu}: ${s}`).toBeGreaterThanOrEqual((qu * b * d) / 1000 - 1e-6);
        expect(stirrupArea(s) / 1000 / b).toBeGreaterThanOrEqual(leastStirrupRatio(30) - 1e-9);
      }
    });
  });

  it("a shear past the closest Φ12 is refused, not given 5Φ8", () => {
    expect(withCode("EG", () => beamStirrups(2.8, 250, 457, 25))).toBeNull();
  });

  it("legs no more than 25 cm apart, and the label says how many", () => {
    expect([250, 390, 400, 1000, 2000].map(stirrupLegs)).toEqual([2, 2, 4, 4, 8]);
    expect(parseStirrups("8Φ10/m' (4 legs)")).toEqual({ perM: 8, dia: 10, legs: 4 });
    expect(parseStirrups("5Φ8/m'")).toEqual({ perM: 5, dia: 8, legs: 2 });
    expect(parseStirrups("—")).toBeNull();
  });

  it("a type takes the stirrups with the most steel, not the most in number", () => {
    expect(mostStirrups(["8Φ8/m'", "7Φ10/m'"])).toBe("7Φ10/m'");
    const beam = (id: string, stirrups: string): BeamDesign => ({ id, type: "", b: 250, h: 600, length: 5000, wu: 1, mPos: 1, mNeg: 1, vu: 1, bottom: beamBars(300, 250), top: beamBars(300, 250), stirrups, ok: true, notes: [], hidden: false });
    const beams = [beam("a", "8Φ8/m'"), beam("b", "7Φ10/m'")];
    standardizeBeams(beams);
    expect(beams.map((b) => b.stirrups)).toEqual(["7Φ10/m'", "7Φ10/m'"]);
  });
});