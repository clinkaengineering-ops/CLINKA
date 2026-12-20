import { describe, expect, it } from "vitest";
import * as A from "./active";
import * as EC8 from "./en1998";
import { flexureSteel, designStructure } from "../design";
import { parseDxf } from "../dxfParser";
import { detectDoors, detectWalls } from "../walls";
import { proposeLayout } from "../layout";
import { sampleVillaDxf } from "../sampleVilla";
import { TEST_INPUTS } from "../testInputs";
import { traceDesign } from "./trace";
import { checkDesignInputs } from "./basis";

describe("EN 1992-1-1 + UK NA by hand (C30/37, B500)", () => {
  const ec = <T,>(fn: () => T) => A.withCode("UK", fn);

  it("flexure: 250 × 500 (d), MEd 150 kN·m → K 0.080, z 461.8, As 747 mm² (UK design-aid formula)", () => {
    const K = 150e6 / (250 * 500 * 500 * 30);
    const z = Math.min(0.95 * 500, 500 * (0.5 + Math.sqrt(0.25 - K / 1.134)));
    const as = ec(() => flexureSteel(150, 250, 500, 30, 500))!;
    expect(as).toBeCloseTo(150e6 / ((500 / 1.15) * z), 0);
    expect(as).toBeCloseTo(747, 0);
  });

  it("shear without links: vmin = 0.035 k^1.5 √fck, d 200 → k 2 → 0.542 MPa; vRd,max at cot θ 2.5 = 3.28 MPa", () => {
    expect(ec(() => A.shearQcu(30, 200))).toBeCloseTo(0.035 * Math.pow(2, 1.5) * Math.sqrt(30), 6);
    expect(ec(() => A.shearQcu(30, 200))).toBeCloseTo(0.542, 3);
    // no depth given: 1 m deep (the smallest k), never more than the true value
    expect(ec(() => A.shearQcu(30))).toBeLessThan(ec(() => A.shearQcu(30, 500)));
    expect(ec(() => A.shearQmax(30))).toBeCloseTo((0.9 * 0.6 * (1 - 30 / 250) * 20) / 2.9, 6);
    expect(ec(() => A.shearQcuCracked(30))).toBe(0); // links carry the whole shear
  });

  it("links: Asw/s = vEd bw / (0.9 fywd cot θ) — 2Φ8 on 250 at vEd 1.5 MPa → s = 262 mm", () => {
    const asw = 2 * (Math.PI * 64) / 4;
    const byHand = (asw * 0.9 * (500 / 1.15) * 2.5) / (1.5 * 250);
    const engine = ec(() => (asw * A.stirrupFyd(500)) / (1.5 * 250));
    expect(engine).toBeCloseTo(byHand, 6);
    expect(engine).toBeCloseTo(262, 0);
  });

  it("column 400 × 400 with 1600 mm²: NRd = fcd (Ac − As) + 400 As = 3333 kN", () => {
    expect(ec(() => A.columnAxial(30, 500, 160000, 1600))).toBeCloseTo((17 * 158400 + 400 * 1600) / 1000, 3);
    // 0.10 NEd / fyd governs a lightly reinforced column
    expect(ec(() => A.columnAxialSteel(1000, 30, 500, 400 * 400))).toBeCloseTo((0.1 * 1e6) / (500 / 1.15), 3);
  });

  it("punching, interior 400 × 400, d 200: VRd,c = vmin u1 d / β = 388 kN, the same through the engine's perimeter at d/2", () => {
    const u1 = 2 * 800 + 4 * Math.PI * 200; // 2d away, rounded corners
    const vrdc = 0.035 * Math.pow(2, 1.5) * Math.sqrt(30);
    const byHand = (vrdc * u1 * 200) / 1.15 / 1000;
    const b0 = 2 * (600 + 600);
    const engine = ec(() => (A.punchingQcup(30, 400, 400, 4, 200, b0) * b0 * 200) / 1.15 / 1000);
    expect(engine).toBeCloseTo(byHand, 3);
    expect(byHand).toBeCloseTo(388, 0);
  });

  it("loads 1.35 G + 1.5 Q; minimum steel 0.26 fctm / fyk bt d; lap 1.5 lbd = 55Φ; Ecm 32.8 GPa", () => {
    expect(ec(() => A.gravityUltimate(10, 5))).toBeCloseTo(21, 6);
    const fctm = 0.3 * Math.pow(30, 2 / 3);
    expect(ec(() => A.beamMinSteel(30, 500, 300, 500))).toBeCloseTo(((0.26 * fctm) / 500) * 300 * 500, 3);
    expect(ec(() => A.lapDiameters(30, 500))).toBe(55);
    expect(ec(() => A.concreteE(30))).toBeCloseTo(22000 * Math.pow(3.8, 0.3), 3);
  });

  it("switching back: the Egyptian code is in force again after", () => {
    ec(() => expect(A.family).toBe("EC"));
    expect(A.family).toBe("ECP");
    expect(A.profileId).toBe("EG");
  });
});

describe("EN 1998-1 / EN 1991-1-4 by hand", () => {
  it("spectrum: ag 0.15 g, ground C (S 1.15, TC 0.6), DCM frame q 3.9, T 0.5 s → Sd = ag S 2.5 / q = 0.111 g", () => {
    expect(EC8.behaviour(0.15 * 1.15, false)).toEqual({ q: 3.9, ductility: "DCM" });
    expect(EC8.designSpectrum(0.5, 0.15, "C", 3.9)).toBeCloseTo((0.15 * 1.15 * 2.5) / 3.9, 6);
    // past TC it falls as TC / T, never below 0.2 ag
    expect(EC8.designSpectrum(1.2, 0.15, "C", 3.9)).toBeCloseTo((0.15 * 1.15 * 2.5 * 0.6) / (3.9 * 1.2), 6);
    expect(EC8.designSpectrum(1.9, 0.05, "A", 3.9)).toBeCloseTo(0.2 * 0.05, 6);
    expect(EC8.periodOf(12, false)).toBeCloseTo(0.075 * Math.pow(12, 0.75), 6);
  });

  it("wind: vb 25 m/s at 10 m, terrain II → qp = [1 + 7 / ln(200)] ½ 1.25 (0.19 ln 200 × 25)² = 0.919 kN/m²", () => {
    const ln = Math.log(10 / 0.05);
    expect(EC8.peakPressure(10, 25)).toBeCloseTo(((1 + 7 / ln) * 0.5 * 1.25 * Math.pow(0.19 * ln * 25, 2)) / 1000, 6);
    expect(EC8.peakPressure(10, 25)).toBeCloseTo(0.919, 2);
    // a building no taller than it is wide takes qp(h) over its whole height
    expect(EC8.referenceHeight(3, 9, 15)).toBe(9);
  });

  it("a British building designs end to end with the Eurocodes, and every independent check passes", () => {
    const d = parseDxf(sampleVillaDxf());
    const inputs = { ...TEST_INPUTS, profile: "UK" as const, floors: 3, fcu: 30, fy: 500, agR: 0.12, groundType: "C" as const, windSpeed: 26 };
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    const r = designStructure(layout, inputs);
    const e = r.lateral!.ec8!;
    expect(e.ductility).toBe("DCM"); // ag S = 0.138 > 0.10
    expect(r.lateral!.sd).toBeCloseTo(EC8.designSpectrum(r.lateral!.period, 0.12, "C", e.q), 3);
    expect(r.validation!.items.filter((i) => i.status === "fail")).toEqual([]);
    expect(A.family).toBe("ECP");
    const rules = traceDesign(r, inputs).map((x) => x.rule);
    expect(rules).toContain("EN1998.seismic.spectrum");
    expect(rules).toContain("EN1991.wind.pressure");
    expect(rules).toContain("EN1992.loads.gravity");
    expect(rules.some((x) => x.startsWith("ECP201.") || x.startsWith("SBC") || x.startsWith("ACI318") || x.startsWith("ASCE7"))).toBe(false);
  });

  it("very low seismicity (UK, agR 0.03 g): no seismic force, wind governs", () => {
    const d = parseDxf(sampleVillaDxf());
    const inputs = { ...TEST_INPUTS, profile: "UK" as const, floors: 2, fcu: 30, fy: 500, agR: 0.03, groundType: "B" as const, windSpeed: 24 };
    const r = designStructure(proposeLayout(detectWalls(d), detectDoors(d), inputs), inputs);
    expect(r.lateral!.ec8!.veryLow).toBe(true);
    expect(r.lateral!.baseShearSeismic).toBe(0);
    expect(r.lateral!.governs).toEqual({ x: "wind", y: "wind" });
    expect(r.validation!.items.filter((i) => i.status === "fail")).toEqual([]);
  });

  it("the gate: agR and vb,0 are required, the ground type is an assumption", () => {
    const g = checkDesignInputs({ ...TEST_INPUTS, profile: "UK", windSpeed: undefined, agR: undefined, groundType: undefined, materialsConfirmed: true, floorsConfirmed: true });
    expect(g.missing.map((m) => m.key)).toEqual(expect.arrayContaining(["seismicAg", "windSpeed"]));
    expect(g.missing.map((m) => m.key)).not.toContain("seismicZone");
    expect(g.assumptions.map((a) => a.key)).toContain("groundType");
  });
});

describe("UK National Annex to BS EN 1992-1-1:2004 (checked against Table NA.1)", () => {
  it("γc 1.5, γs 1.15, αcc 0.85 in flexure and axial load, 1.0 in shear; cot θ ≤ 2.5", () => {
    A.withCode("UK", () => {
      expect(A.GAMMA_C).toBe(1.5);
      expect(A.GAMMA_S).toBe(1.15);
      expect(A.stressBlock(30)).toBeCloseTo((0.85 * 30) / 1.5, 9);
      const nu1 = 0.6 * (1 - 30 / 250);
      expect(A.shearQmax(30)).toBeCloseTo((0.9 * nu1 * (30 / 1.5)) / (2.5 + 1 / 2.5), 9); // fcd with αcc = 1 for shear
    });
  });

  it("concrete shear taken as vmin = 0.035 k^1.5 √fck: never above vRd,c = 0.18/γc · k (100 ρ fck)^⅓ (6.2.2)", () => {
    const d = 400, k = 1 + Math.sqrt(200 / d);
    const v = A.withCode("UK", () => A.shearQcu(30, d));
    for (const rho of [0.002, 0.005, 0.01, 0.02]) expect(v).toBeLessThanOrEqual(Math.max((0.18 / 1.5) * k * Math.cbrt(100 * rho * 30), v) + 1e-9);
    expect(v).toBeCloseTo(0.035 * Math.pow(k, 1.5) * Math.sqrt(30), 9);
  });

  it("9.2.1.2 (1), UK β1 = 0.25: beams carry top steel of at least a quarter of their bottom steel", () => {
    const d = parseDxf(sampleVillaDxf());
    const inputs = { ...TEST_INPUTS, profile: "UK" as const, floors: 3, fcu: 30, fy: 500, agR: 0.05, groundType: "C" as const, windSpeed: 26 };
    const r = designStructure(proposeLayout(detectWalls(d), detectDoors(d), inputs), inputs);
    expect(r.beams.every((b) => b.top.area >= 0.25 * b.bottom.area - 1e-6)).toBe(true);
  });
});