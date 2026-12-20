import { describe, expect, it } from "vitest";
import { designSpectrum, ECP201, coreWalls } from "./lateral";
import { pmOk, pmSteel } from "./columnPM";
import { parseDxf } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { TEST_INPUTS as DEFAULT_INPUTS } from "./testInputs";
import { sampleVillaDxf } from "./sampleVilla";
import { buildDrawingSet } from "./drawings";

describe("ECP 201 design spectrum", () => {
  const p: [number, number, number, number] = [1.5, 0.1, 0.25, 2.0];
  it("plateau = ag·γI·S·2.5/R", () => {
    expect(designSpectrum(0.2, 0.15, 1, 5, p)).toBeCloseTo((0.15 * 1.5 * 2.5) / 5, 6);
  });
  it("falls as TC/T after the plateau, never below 0.2·ag·γI", () => {
    expect(designSpectrum(0.5, 0.15, 1, 5, p)).toBeCloseTo(((0.15 * 1.5 * 2.5) / 5) * (0.25 / 0.5), 6);
    expect(designSpectrum(3.5, 0.15, 1, 5, p)).toBeCloseTo(0.2 * 0.15, 6);
  });
});

describe("columns under axial load + moment (ECP 203)", () => {
  // 300×600, fcu 25, fy 360, 1 % steel: pure bending ≈ As/2·fy/1.15·(d − d') ≈ 900·313·500 = 141 kN·m
  it("bending capacity is right with no axial load", () => {
    expect(pmOk(300, 600, 1800, 25, 360, 0, 130)).toBe(true);
    expect(pmOk(300, 600, 1800, 25, 360, 0, 200)).toBe(false);
  });
  it("respects the ECP axial limit 0.35·fcu·(Ac − As) + 0.67·fy·As (ECP 203-2025 Eq. 4-12-a)", () => {
    const pMax = (0.35 * 25 * (300 * 600 - 1800) + 0.67 * 360 * 1800) / 1000;
    expect(pmOk(300, 600, 1800, 25, 360, pMax - 1, 0)).toBe(true);
    expect(pmOk(300, 600, 1800, 25, 360, pMax + 1, 0)).toBe(false);
  });
  it("moderate axial load raises the moment capacity (compression-controlled side of the diagram)", () => {
    expect(pmOk(300, 600, 1800, 25, 360, 600, 200)).toBe(true);
  });
  it("finds more steel for a bigger moment", () => {
    const a = pmSteel(300, 600, 25, 360, [{ pu: 600, mu: 150 }])!;
    const b = pmSteel(300, 600, 25, 360, [{ pu: 600, mu: 300 }])!;
    expect(b).toBeGreaterThan(a);
  });
});

describe("drift of a frame building", () => {
  it("widens the columns of a 3-floor villa instead of asking for a dynamic analysis", () => {
    const d = parseDxf(sampleVillaDxf());
    const inputs = { ...DEFAULT_INPUTS, buildingType: "villa" as const, floors: 3 };
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    const r = designStructure(layout, inputs);
    expect(r.lateral!.drift.ok).toBe(true);
    expect(r.lateral!.needsDynamic).toBe(false);
    // with 50 cm columns (practice) the frame is stiff enough; if not, the columns were widened
    const enlarged = r.warnings.some((w) => w.startsWith("columns-enlarged-drift"));
    expect(enlarged || Math.min(...r.columns.map((c) => Math.max(c.b, c.t))) >= 500).toBe(true);
  });
});

describe("earthquake on the sample villa", () => {
  const d = parseDxf(sampleVillaDxf());
  const walls = detectWalls(d);
  const layout = proposeLayout(walls, detectDoors(d), { ...DEFAULT_INPUTS, floors: 3 });

  it("base shear = Sd·W·λ and storey forces add up to it", () => {
    const r = designStructure(layout, { ...DEFAULT_INPUTS, floors: 3, seismicZone: 3, soilSource: "sand" });
    const L = r.lateral!;
    expect(L.ag).toBe(0.15);
    expect(L.storeys).toHaveLength(3);
    const sum = L.storeys.reduce((s, f) => s + f.fx, 0);
    expect(Math.abs(sum - L.baseShearSeismic)).toBeLessThanOrEqual(3);
    // forces grow with height (inverted triangle)
    expect(L.storeys[2].fx).toBeGreaterThan(L.storeys[0].fx);
    expect(L.baseShearSeismic).toBeCloseTo(L.sd * L.weight * (L.period <= 2 * 0.6 ? 0.85 : 1), -1);
  });

  it("a higher zone gives a bigger base shear", () => {
    const z2 = designStructure(layout, { ...DEFAULT_INPUTS, floors: 3, seismicZone: 2 }).lateral!;
    const z5 = designStructure(layout, { ...DEFAULT_INPUTS, floors: 3, seismicZone: "5B" }).lateral!;
    expect(z5.baseShearSeismic).toBeGreaterThan(z2.baseShearSeismic);
    expect(ECP201.ag["5B"]).toBe(0.3);
  });

  it("puts core walls around a shaft and draws the lateral sheet", () => {
    const p = layout.slabs[0];
    const withShaft = { ...layout, openings: [{ at: { x: (p.min.x + p.max.x) / 2, y: (p.min.y + p.max.y) / 2 }, w: 1800, h: 2000 }] };
    expect(coreWalls(withShaft, 250)).toHaveLength(4);
    const inputs = { ...DEFAULT_INPUTS, floors: 6 };
    const r = designStructure(withShaft, inputs);
    expect(r.lateral!.walls).toHaveLength(4);
    const set = buildDrawingSet(withShaft, r, walls, inputs, { project: "x", date: "-" });
    expect(set.sheets.some((s) => /LATERAL/.test(s.title.en))).toBe(true);
  });

  it("stamps the sheets when the building is beyond the preliminary method", () => {
    const inputs = { ...DEFAULT_INPUTS, floors: 14 };
    const r = designStructure(layout, inputs);
    expect(r.lateral!.needsDynamic).toBe(true);
    const set = buildDrawingSet(layout, r, walls, inputs, { project: "x", date: "-" });
    expect(set.sheets.every((s) => s.items.some((i) => i.k === "text" && /FULL LATERAL ANALYSIS/.test(i.en)))).toBe(true);
  });
});
