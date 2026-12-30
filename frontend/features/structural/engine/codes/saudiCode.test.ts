// The Saudi (and American) codes' own rules, in the place of the Egyptian ones they used to borrow. Every number here is
// worked out by hand from the clause named beside it: SBC 301-CR-18 for the loads, ACI 318-19 under the section numbers
// SBC 304 sends to for the concrete.
import { describe, expect, it } from "vitest";
import * as A from "./active";
import { ruleById } from "./index";
import { designRetainingWall, checkUplift } from "../basement";
import { beamDeflection } from "../deflection";
import { crossTieAt, tieZones } from "../columnDetailing";
import { designCantilever } from "../cantilevers";
import { designStructure } from "../design";
import { parseDxf } from "../dxfParser";
import { detectDoors, detectWalls } from "../walls";
import { proposeLayout } from "../layout";
import { sampleVillaDxf } from "../sampleVilla";
import { TEST_INPUTS } from "../testInputs";
import type { DesignInputs } from "../types";

const sa = <T,>(fn: () => T) => A.withCode("SA", fn);
const us = <T,>(fn: () => T) => A.withCode("US", fn);
const eg = <T,>(fn: () => T) => A.withCode("EG", fn);
const uk = <T,>(fn: () => T) => A.withCode("UK", fn);

describe("P-123: the Saudi loads, SBC 301-CR-18 Eq. 2-1", () => {
  it("P-123: gravity is 1.4 D + 1.7 L — 1.2 D + 1.6 L is only for buildings under special inspection", () => {
    expect(sa(() => A.gravityUltimate(5, 2))).toBeCloseTo(7 + 3.4, 9);
    expect(sa(() => A.gravityUltimate(5, 0))).toBeCloseTo(7, 9);
    expect(us(() => A.gravityUltimate(5, 2))).toBeCloseTo(6 + 3.2, 9); // ASCE 7
    expect(eg(() => A.gravityUltimate(5, 2))).toBeCloseTo(7 + 3.2, 9);
    // the working load found back from the ultimate one is not less than it was, D : L = 5 : 2
    expect(sa(() => 10.4 / A.WORKING_DIVISOR)).toBeGreaterThanOrEqual(7);
  });

  it("the axial load with the earthquake covers (1.2 + 0.2 SDS) D + L and (0.9 − 0.2 SDS) D, live 0.2 – 0.6 of dead, SDS to 0.5", () => {
    for (const [run, d, l] of [[sa, 1.4, 1.7], [us, 1.2, 1.6]] as const) {
      const share = run(() => A.seismicAxial());
      let most = 0, least = 9;
      for (let r = 0.2; r <= 0.601; r += 0.05) for (let s = 0; s <= 0.501; s += 0.05) {
        const pu = Math.max(d + l * r, 1.4);
        most = Math.max(most, (1.2 + 0.2 * s + r) / pu);
        least = Math.min(least, (0.9 - 0.2 * s) / pu);
      }
      expect(share.high).toBeGreaterThanOrEqual(most - 0.005);
      expect(share.low).toBeLessThanOrEqual(least + 0.005);
      // and not wastefully beyond them
      expect(share.high - most).toBeLessThan(0.03);
      expect(least - share.low).toBeLessThan(0.03);
    }
    expect(eg(() => A.seismicAxial())).toEqual({ high: 0.75, low: 0.55 });
  });
});

describe("P-121: slender columns by moment magnification (6.2.5, 6.6.4)", () => {
  // 300 (bends) × 500, lu 3.6 m, fc' 28: Ec = 4700 √28 = 24 870; Ig = 500·300³/12 = 1.125e9;
  // EI = 0.4·24 870·1.125e9 / 1.6 = 6.995e12; Pc = π² EI / 3600² = 5327 kN; 1 − 900 / (0.75·5327) = 0.7747
  const m = (first: number, pu = 900) => sa(() => A.columnMoment(pu, 3600, 300, 500, first, 28, false));
  it("P-121: a small moment: the least one, 900 (15 + 0.03·300) = 21.6, times 1 / 0.7747", () => {
    expect(m(0)).toBeCloseTo(21.6 / 0.77472, 2);
    expect(m(20)).toBeCloseTo(27.88, 1);
  });
  it("a large one: Cm = 0.6, 0.6 / 0.7747 < 1, stays as it is", () => {
    expect(m(40)).toBeCloseTo(40, 9);
  });
  it("k lu / r = 34 is the edge: lu = 10.2 h", () => {
    const at = (lu: number) => sa(() => A.columnMoment(900, lu, 300, 500, 5, 28, true));
    expect(at(3060)).toBe(5);
    expect(at(3070)).toBeGreaterThan(21.6);
  });
  it("second-order moments past 1.4 × the first-order ones, or a load past 0.75 Pc: the section will not do", () => {
    // δ = 1.4 at Pu = 0.75·5327·(1 − 1/1.4) = 1141 kN
    expect(m(0, 1135)).toBeLessThan(1000);
    expect(m(0, 1150)).toBe(Infinity);
    expect(m(0, 4100)).toBe(Infinity);
  });
  it("the Egyptian and the British columns keep theirs", () => {
    // ECP: λ = 0.85·5000/250 = 17 > 15: Pu λ² b / 2000 = 800·289·0.25/2000 = 28.9
    expect(eg(() => A.columnMoment(800, 5000, 250, 400, 10, 25, false))).toBeCloseTo(38.9, 6);
    // λ = 0.85·3000/250 = 10.2 > 6: 800·104.04·0.25/2000 = 10.404
    expect(uk(() => A.columnMoment(800, 3000, 250, 400, 10, 30, false))).toBeCloseTo(20.404, 6);
  });
});

describe("P-121: column ties (25.7.2)", () => {
  it("P-121: 16 bars, 48 ties, the least side — to the 25 mm under, never past 20 cm", () => {
    expect(sa(() => A.columnTieSpacing(12, 300))).toBe(175); // 192
    expect(sa(() => A.columnTieSpacing(10, 300))).toBe(150); // 160
    expect(eg(() => A.columnTieSpacing(10, 300))).toBe(150);
    expect(sa(() => A.columnTieSpacing(16, 300))).toBe(200);
  });
  it("the end zones are within what an intermediate frame asks (18.4.3.3: 8 bars, 24 ties, half the least side, 300)", () => {
    for (const bar of [12, 16, 20, 25]) for (const side of [200, 250, 300, 400]) {
      const s = sa(() => A.columnTieSpacing(bar, side));
      expect(tieZones(3200, 600, s).sEnd).toBeLessThanOrEqual(Math.min(8 * bar, 24 * 8, side / 2, 300));
      expect(tieZones(3200, 600, s).lo).toBeGreaterThanOrEqual(600);
    }
  });
  it("a bar farther than 150 mm clear from a held one is held too", () => {
    // 700 long: (700 − 130)/3 − 16 = 174 > 150: both bars between the corners; 4 bars on 600: 141: every other one
    expect(sa(() => crossTieAt(4, { side: 700, dia: 16 }))).toEqual([1, 2]);
    expect(sa(() => crossTieAt(4, { side: 600, dia: 16 }))).toEqual([1]);
    // the Egyptian code asks the same (ECP 203-2025, 6-4-7; P-301)
    expect(eg(() => crossTieAt(4, { side: 700, dia: 16 }))).toEqual([1, 2]);
    expect(eg(() => crossTieAt(4, { side: 550, dia: 16 }))).toEqual([1]); // (550 - 100)/3 - 16 = 134
  });
});

describe("P-121: deflection (24.2)", () => {
  // uncracked by the smallness of its load: Ie = Ig, so every part is in proportion to its load
  const p = { b: 250, h: 600, d: 535, as: 900, L: 6000, wd: 4, wl: 1, m1: 0, m2: 0, fcu: 28 };
  const EI = ((4700 * Math.sqrt(28) * 250 * 600 ** 3) / 12) / 1e9;
  const mm = (w: number) => ((5 * w * 6 ** 4) / (384 * EI)) * 1000;
  it("P-121: what comes after the partitions — 2 × the sustained part and the live load — against L/480 under walls, L/240 elsewhere", () => {
    const wall = sa(() => beamDeflection({ ...p, brittle: true })), none = sa(() => beamDeflection(p));
    expect(wall.total).toBeCloseTo(2 * mm(4.25) + mm(1), 6);
    expect(wall.allowed).toBe(12.5);
    expect(none.allowed).toBe(25);
    expect(none.liveAllowed).toBeCloseTo(6000 / 360, 9);
    const e = eg(() => beamDeflection({ ...p, brittle: true }));
    expect(e.allowed).toBe(24); // L / 250 on the whole, as it was
    const mmEg = (w: number) => mm(w) * (4700 / 4400); // the Egyptian modulus: 4400 √fcu
    expect(e.total).toBeCloseTo(mmEg(5) + 2 * mmEg(4.25), 6);
  });
  it("the American profile takes 318-19's effective inertia, the Saudi one Branson's", () => {
    // Ig 10, Icr 4, Mcr 60, Ma 80: (⅔·60/80)² = 0.25 → 4 / (1 − 0.25·0.6) = 4.706 ; Branson 4 + 6·(0.75)³ = 6.531
    expect(us(() => A.effectiveInertia(10, 4, 60, 80))).toBeCloseTo(4.7059, 4);
    expect(sa(() => A.effectiveInertia(10, 4, 60, 80))).toBeCloseTo(6.53125, 9);
    expect(us(() => A.effectiveInertia(10, 4, 60, 39))).toBe(10); // under ⅔ Mcr: not cracked
  });
});

describe("P-121: stairs and balconies", () => {
  it("P-121: span / 20 and span / 10 for fy 420 (Table 7.3.1.1), × (0.4 + fy/700) for another", () => {
    expect(sa(() => A.stairSpanDepth(420))).toBeCloseTo(20, 9);
    expect(sa(() => A.stairSpanDepth(500))).toBeCloseTo(20 / (0.4 + 5 / 7), 9);
    expect(eg(() => A.stairSpanDepth(420))).toBe(25);
    expect(sa(() => A.balconySpanDepth(420))).toBeCloseTo(10, 9);
  });
  it("live loads of SBC 301 Table 4-1: stairs 2 in a house, 5 elsewhere; a balcony 1.5 × its floor, not past 5", () => {
    expect(sa(() => [A.stairLiveMin("villa", 3), A.stairLiveMin("residential", 5)])).toEqual([2, 5]);
    expect(us(() => A.stairLiveMin("residential", 5))).toBe(4.8);
    expect(eg(() => A.stairLiveMin("residential", 5))).toBe(3);
    expect(sa(() => [2, 3, 4, 6].map(A.balconyLive))).toEqual([3, 4.5, 5, 6]);
    expect(eg(() => A.balconyLive(2))).toBe(3);
  });
  it("a balcony of 1.5 m over a floor of 3 kN/m², by hand", () => {
    const inputs = { ...TEST_INPUTS, profile: "SA", fcu: 28, fy: 420, liveLoad: 3, floorCover: 1.5 } as DesignInputs;
    const c = sa(() => designCantilever({ id: "K1", beamId: "B1", projection: 1500, length: 4000 } as never, 150, inputs));
    expect(c.t).toBe(150);
    expect(c.wu).toBeCloseTo(1.4 * (0.15 * 24 + 1.5) + 1.7 * 4.5, 6);
  });
});

describe("P-121: basement walls and uplift (SBC 301 3.2, 2.4.1)", () => {
  const b = { height: 3000, groundLive: 5, water: false };
  const inputs = { ...TEST_INPUTS, profile: "SA", fcu: 28, fy: 420, soilSource: "sand" } as DesignInputs;
  it("P-121: 9.5 kN/m² per metre of depth in sand behind a wall the floors hold, 16 in clay", () => {
    expect(sa(() => designRetainingWall(b, inputs, 40)).pBase).toBeCloseTo(1.6 * 9.5 * 3, 1);
    expect(sa(() => designRetainingWall(b, { ...inputs, soilSource: "clay" }, 40)).pBase).toBeCloseTo(1.6 * 16 * 3, 1);
    expect(eg(() => designRetainingWall(b, inputs, 40)).pBase).toBeCloseTo(1.6 * 0.5 * 18 * 3, 1);
  });
  it("the weight at 0.6 must hold the water at 1.0", () => {
    const layout = { slabs: [{ min: { x: 0, y: 0 }, max: { x: 10000, y: 10000 } }], grid: { x: [{ pos: 0 }, { pos: 5000 }, { pos: 10000 }], y: [{ pos: 0 }, { pos: 5000 }, { pos: 10000 }] } } as never;
    const wet = { ...b, water: true };
    const run = () => { const wall = designRetainingWall(wet, inputs, 40); return checkUplift(wet, { ...inputs, floors: 3, floorCover: 1.5 }, layout, { floors: 120, wall })!; };
    const s = sa(run), e = eg(run);
    expect(s.ok && s.weight * 0.6 < s.uplift - 1).toBe(false);
    expect(s.floorT).toBeGreaterThan(e.floorT);
  });
});

describe("P-121: the calculations are said to be the project's own code's", () => {
  const d = parseDxf(sampleVillaDxf());
  const design = (over: object) => {
    const inputs = { ...TEST_INPUTS, floors: 4, fcu: 28, fy: 420, windSpeed: 45, basement: { height: 3000, groundLive: 5, water: true }, ...over } as unknown as DesignInputs;
    return designStructure(proposeLayout(detectWalls(d), detectDoors(d), inputs), inputs);
  };
  it("P-121: SBC and ACI rules for deflection, basement and uplift; the British project still says the Egyptian method", () => {
    const rules = (over: object) => design(over).records!.map((r) => r.rule);
    const s = rules({ profile: "SA", ss: 0.2, s1: 0.08, siteClass: "D" }), u = rules({ profile: "US", sds: 0.21, sd1: 0.13 });
    for (const id of ["SBC304.serviceability.deflection", "SBC301.soil.basementWall", "SBC301.soil.uplift"]) { expect(s).toContain(id); expect(ruleById(id)).toBeDefined(); }
    for (const id of ["ACI318.serviceability.deflection", "ASCE7.soil.basementWall", "ASCE7.soil.uplift"]) { expect(u).toContain(id); expect(ruleById(id)).toBeDefined(); }
    expect(rules({ profile: "UK", fcu: 30, fy: 500, agR: 0.04, groundType: "C", windSpeed: 25 })).toContain("METHOD.serviceability.deflection");
  });
});
