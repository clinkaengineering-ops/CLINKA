import { describe, expect, it } from "vitest";
import * as A from "./active";
import { designAccelerations, designCategory, periodOf, responseCoefficient, systemFactors } from "./sbc301";
import { flexureSteel } from "../design";
import { designStructure } from "../design";
import { parseDxf } from "../dxfParser";
import { detectDoors, detectWalls } from "../walls";
import { proposeLayout } from "../layout";
import { sampleVillaDxf } from "../sampleVilla";
import { TEST_INPUTS } from "../testInputs";
import { traceDesign } from "./trace";

describe("SBC 304 / ACI 318 by hand (fc' 28 MPa, fy 420 MPa)", () => {
  const aci = <T,>(fn: () => T) => A.withCode("SA", fn);

  it("flexure: 250 × 500 (d), Mu 150 kN·m → As 844 mm² (ρ formula)", () => {
    // Rn = Mu / (φ b d²) = 2.667 MPa; ρ = 0.85 fc'/fy (1 − √(1 − 2Rn / 0.85 fc')) = 0.00675
    const rho = ((0.85 * 28) / 420) * (1 - Math.sqrt(1 - (2 * (150e6 / (0.9 * 250 * 500 * 500))) / (0.85 * 28)));
    const as = aci(() => flexureSteel(150, 250, 500, 28, 420))!;
    expect(as).toBeCloseTo(rho * 250 * 500, 0);
    expect(as).toBeCloseTo(844, 0);
  });

  it("shear: φVc = 0.75 × 0.17 √fc' b d = 84.3 kN on 250 × 500", () => {
    expect(aci(() => (A.shearQcu(28) * 250 * 500) / 1000)).toBeCloseTo(0.75 * 0.17 * Math.sqrt(28) * 250 * 500 / 1000, 6);
    expect(aci(() => (A.shearQcu(28) * 250 * 500) / 1000)).toBeCloseTo(84.3, 1);
  });

  it("column 300 × 600 with 8Φ16: φPn,max = 0.65 × 0.8 [0.85 fc' (Ag − Ast) + fy Ast] = 2559 kN", () => {
    const ast = 8 * (Math.PI * 16 * 16) / 4;
    expect(aci(() => A.columnAxial(28, 420, 300 * 600, ast))).toBeCloseTo((0.52 * (0.85 * 28 * (180000 - ast) + 420 * ast)) / 1000, 6);
    expect(aci(() => A.columnAxial(28, 420, 300 * 600, ast))).toBeCloseTo(2559, 0);
  });

  it("punching, interior 400 × 400 column, d 200: φ 0.33 √fc' = 1.31 MPa governs", () => {
    expect(aci(() => A.punchingQcup(28, 400, 400, 4, 200, 4 * 600))).toBeCloseTo(0.75 * 0.33 * Math.sqrt(28), 6);
  });

  it("load combinations of ASCE 7: 1.2 D + 1.6 L, never below 1.4 D (SBC 301's own: saudiCode.test.ts)", () => {
    expect(A.withCode("US", () => A.gravityUltimate(5, 2))).toBeCloseTo(9.2, 9);
    expect(A.withCode("US", () => A.gravityUltimate(5, 0))).toBeCloseTo(7, 9);
  });

  it("minimum steel: beams max(0.25 √fc', 1.4)/fy b d, slabs 0.0018 b h", () => {
    expect(aci(() => A.beamMinSteel(28, 420, 250, 500))).toBeCloseTo((1.4 / 420) * 250 * 500, 6);
    expect(aci(() => A.slabMinSteel(420, 1000, 120, 150))).toBeCloseTo(270, 6);
  });

  it("switching back: the Egyptian code is in force again after", () => {
    aci(() => 0);
    expect(A.family).toBe("ECP");
    expect(A.gravityUltimate(5, 2)).toBeCloseTo(1.4 * 5 + 1.6 * 2, 9);
  });
});

describe("SBC 301 / ASCE 7 earthquake by hand", () => {
  it("SS 0.5, S1 0.2, site D: Fa 1.4, Fv 2.0 → SDS 0.467, SD1 0.267, category D", () => {
    const a = designAccelerations(0.5, 0.2, "D");
    expect(a.fa).toBeCloseTo(1.4, 9);
    expect(a.fv).toBeCloseTo(2.0, 9);
    expect(a.sds).toBeCloseTo(0.4667, 3);
    expect(a.sd1).toBeCloseTo(0.2667, 3);
    expect(designCategory(a.sds, a.sd1)).toBe("D");
  });

  it("12 m moment frame: Ta = 0.0466 × 12^0.9 = 0.436 s, special frame R 8 → Cs = SDS / 8 = 0.058", () => {
    const T = periodOf(12, false);
    expect(T).toBeCloseTo(0.0466 * Math.pow(12, 0.9), 9);
    const { R } = systemFactors("D", false);
    expect(R).toBe(8);
    expect(responseCoefficient(0.4667, 0.2667, 0.2, T, R, 1)).toBeCloseTo(0.4667 / 8, 4);
  });

  it("an American building with SDS / SD1 typed: the tables are bypassed, ACI 318 / ASCE 7 are cited", () => {
    const d = parseDxf(sampleVillaDxf());
    const inputs = { ...TEST_INPUTS, profile: "US" as const, floors: 3, fcu: 28, fy: 420, sds: 0.3, sd1: 0.12, windSpeed: 50 };
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    const r = designStructure(layout, inputs);
    // SDS 0.30 → category B (< 0.33), SD1 0.12 → B (< 0.133): ordinary frame R 3, Cs = SDS / R unless SD1/(T R) is less
    expect(r.lateral?.sbc?.sdc).toBe("B");
    expect(r.lateral?.sbc?.given).toBe(true);
    const T = r.lateral!.period;
    expect(r.lateral!.sbc!.cs).toBeCloseTo(Math.max(Math.min(0.3 / 3, 0.12 / (T * 3)), 0.044 * 0.3, 0.01), 3);
    expect(r.validation!.items.filter((i) => i.status === "fail")).toEqual([]);
    const rules = traceDesign(r, inputs).map((x) => x.rule);
    expect(rules).toContain("ASCE7.seismic.given");
    expect(rules).toContain("ACI318.loads.gravity");
    expect(rules.some((x) => x.startsWith("SBC") || x.startsWith("ECP201."))).toBe(false);
  });

  it("a Saudi villa designs end to end with SBC, and every independent check passes", () => {
    const d = parseDxf(sampleVillaDxf());
    const inputs = { ...TEST_INPUTS, profile: "SA" as const, floors: 2, fcu: 28, fy: 420, ss: 0.15, s1: 0.06, siteClass: "D" as const, windSpeed: 45, system: "hourdi" as const };
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    const r = designStructure(layout, inputs);
    expect(r.lateral?.sbc?.sdc).toBe("B");
    expect(r.validation!.items.filter((i) => i.status === "fail")).toEqual([]);
    expect(A.family).toBe("ECP"); // put back after the design
    // the calculation records cite the Saudi rules, not the Egyptian ones
    const rules = traceDesign(r, inputs).map((x) => x.rule);
    expect(rules).toContain("SBC301.seismic.cs");
    expect(rules).toContain("SBC304.loads.gravity");
    expect(rules.some((x) => x.startsWith("ECP201."))).toBe(false);
  });
});

describe("ACI 318-19 (the American profile) against SBC 304-2018 (the Saudi profile): the size effect", () => {
  it("one-way shear without stirrups: 0.66 λs ρw^⅓ √fc' for US, 0.17 √fc' for SA (Table 22.5.5.1)", () => {
    const d = 600, rho = 0.003;
    const lambdaS = Math.sqrt(2 / (1 + 0.004 * d));
    const us = A.withCode("US", () => A.shearQcu(28, d, rho));
    const sa = A.withCode("SA", () => A.shearQcu(28, d, rho));
    expect(us).toBeCloseTo(0.75 * 0.66 * lambdaS * Math.cbrt(rho) * Math.sqrt(28), 9);
    expect(sa).toBeCloseTo(0.75 * 0.17 * Math.sqrt(28), 9);
    expect(us / sa).toBeLessThan(0.5); // a 60 cm footing with ordinary steel: less than half
    // never above φ 0.42 √fc' (22.5.5.1.1)
    expect(A.withCode("US", () => A.shearQcu(28, 100, 0.05))).toBeLessThanOrEqual(0.75 * 0.42 * Math.sqrt(28) + 1e-9);
  });

  it("punching: every term times λs in US, nothing in SA (Table 22.6.5.2)", () => {
    const lambdaS = Math.sqrt(2 / (1 + 0.004 * 700));
    const us = A.withCode("US", () => A.punchingQcupFooting(28, 500, 500, 700));
    const sa = A.withCode("SA", () => A.punchingQcupFooting(28, 500, 500, 700));
    expect(us).toBeCloseTo(lambdaS * sa, 9);
    expect(A.withCode("US", () => A.punchingQcupFooting(28, 500, 500, 200))).toBeCloseTo(sa, 9); // d ≤ 250 mm: no effect
  });

  it("a nested switch comes back to the outer profile with its edition", () => {
    const v = A.withCode("US", () => {
      A.withCode("EG", () => A.shearQcu(25));
      return A.shearQcu(28, 600, 0.003);
    });
    expect(v).toBeCloseTo(A.withCode("US", () => A.shearQcu(28, 600, 0.003)), 12);
    expect(A.profileId).toBe("EG");
  });
});
describe("SBC 301-CR-18 against the printed tables", () => {
  it("Tables 11-1, 11-2: Fa and Fv", () => {
    expect(designAccelerations(0.25, 0.1, "D").fa).toBeCloseTo(1.6, 9);
    expect(designAccelerations(0.75, 0.3, "C").fa).toBeCloseTo(1.1, 9);
    expect(designAccelerations(0.75, 0.3, "C").fv).toBeCloseTo(1.5, 9);
    expect(designAccelerations(1.25, 0.5, "E").fv).toBeCloseTo(2.4, 9);
  });

  it("Tables 11-3, 11-4: risk category IV goes one step up (B to C, C to D)", () => {
    expect(designCategory(0.2, 0.05)).toBe("B");
    expect(designCategory(0.2, 0.05, true)).toBe("C");
    expect(designCategory(0.4, 0.1, true)).toBe("D");
    expect(designCategory(0.1, 0.05, true)).toBe("A");
  });

  it("Table 12-1: the Saudi R values are lower than ASCE 7's", () => {
    expect(systemFactors("D", false, true).R).toBe(6.5);
    expect(systemFactors("D", false).R).toBe(8);
    expect(systemFactors("C", false, true).R).toBe(4);
    expect(systemFactors("B", false, true).R).toBe(2.5);
    expect(systemFactors("D", true, true).R).toBe(5);
    expect(systemFactors("C", true, true).R).toBe(4);
  });
});

describe("ASCE 7-22 against the printed text", () => {
  it("11.4.3: the American profile takes SDS, SD1 from the USGS geodatabase — Ss, S1 alone are not enough", async () => {
    const { checkDesignInputs } = await import("./basis");
    const base = { ...TEST_INPUTS, windSpeed: 50, floorsConfirmed: true, materialsConfirmed: true, soilSource: "sand" as const };
    const onlyMaps = checkDesignInputs({ ...base, profile: "US", ss: 1.0, s1: 0.4 });
    expect(onlyMaps.missing.some((m) => m.key === "seismicSite")).toBe(true);
    const direct = checkDesignInputs({ ...base, profile: "US", sds: 0.8, sd1: 0.4 });
    expect(direct.missing.some((m) => m.key === "seismicSite")).toBe(false);
    // the Saudi profile keeps its Fa / Fv tables
    const sa = checkDesignInputs({ ...base, profile: "SA", ss: 0.3, s1: 0.1 });
    expect(sa.missing.some((m) => m.key === "seismicSite")).toBe(false);
  });

  it("Table 12.2-1: special 8, intermediate 5, ordinary 3; walls 6 / 5", () => {
    expect(systemFactors("D", false).R).toBe(8);
    expect(systemFactors("C", false).R).toBe(5);
    expect(systemFactors("B", false).R).toBe(3);
    expect(systemFactors("D", true).R).toBe(6);
    expect(systemFactors("C", true).R).toBe(5);
  });
});

describe("hourdi depth under ACI 318 / SBC 304 (Table 9.3.1.1)", () => {
  it("ribs follow the beam limits L/16 – L/21: a 6 m simple rib needs 37.5 cm, more than the deepest block", () => {
    const d = parseDxf(sampleVillaDxf());
    const layout = proposeLayout(detectWalls(d), detectDoors(d), { ...TEST_INPUTS, system: "hourdi" });
    // one panel 6 × 9 m, simply supported on all sides
    const one = { ...layout, slabs: [{ ...layout.slabs[0], min: { x: 0, y: 0 }, max: { x: 6000, y: 9000 }, cont: { left: false, right: false, top: false, bottom: false } }] };
    const eg = designStructure(one, { ...TEST_INPUTS, system: "hourdi" });
    const sa = designStructure(one, { ...TEST_INPUTS, system: "hourdi", profile: "SA", fcu: 28, fy: 420, ss: 0.2, s1: 0.08, siteClass: "D", windSpeed: 45 });
    // 6000 / 20 = 300 by span/depth, deepened when the long-term deflection asks for it
    expect(eg.slabThickness).toBeGreaterThanOrEqual(300);
    // 6000 / 16 = 375 > 30 cm block + 5 cm topping: the deepest hourdi, flagged
    expect(sa.slabThickness).toBe(350);
    expect(sa.warnings).toContain("thick-slab");
    expect(eg.warnings).not.toContain("thick-slab");
  });
});
describe("deflection of a hourdi rib (T-section)", () => {
  it("gross inertia of the T about its centroid, by hand", async () => {
    const { beamDeflection } = await import("../deflection");
    // rib 100 wide, 300 deep, flange 500 × 50: centroid from the top
    // Af = 400·50 = 20 000 at 25, Aw = 100·300 = 30 000 at 150 → ȳ = (500 000 + 4 500 000) / 50 000 = 100
    // Ig = 400·50³/12 + 20 000·75² + 100·300³/12 + 30 000·50² = 4.17e6 + 112.5e6 + 225e6 + 75e6 = 416.7e6 mm⁴
    // a load far below cracking: Ie = Ig, δ = 5wL⁴/384EI
    const r = beamDeflection({ b: 100, h: 300, d: 270, as: 226, L: 4000, wd: 0.5, wl: 0, m1: 0, m2: 0, fcu: 25, flange: { bf: 500, hf: 50 } });
    expect(r.ieRatio).toBeCloseTo(1, 6);
    const { concreteE } = await import("./active");
    const EI = (concreteE(25) * 416.67e6) / 1e9; // kN·m²
    const immediate = ((5 * 0.5 * 4 ** 4) / (384 * EI)) * 1000; // mm
    expect(r.total).toBeCloseTo(immediate * (1 + 2), 1); // all dead: immediate + 2 × creep
  });
  it("brick walls inside a panel make its ribs deeper", () => {
    const d = parseDxf(sampleVillaDxf());
    const layout = proposeLayout(detectWalls(d), detectDoors(d), { ...TEST_INPUTS, system: "hourdi" });
    const one = { ...layout, slabs: [{ ...layout.slabs[0], min: { x: 0, y: 0 }, max: { x: 5200, y: 9000 }, cont: { left: true, right: true, top: false, bottom: false }, wallLoad: 0 }] };
    const bare = designStructure(one, { ...TEST_INPUTS, system: "hourdi" });
    const walled = designStructure({ ...one, slabs: [{ ...one.slabs[0], wallLoad: 60 }] }, { ...TEST_INPUTS, system: "hourdi" });
    expect(walled.slabThickness).toBeGreaterThanOrEqual(bare.slabThickness);
    expect(walled.slabs[0].wu).toBeGreaterThan(bare.slabs[0].wu);
  });
});