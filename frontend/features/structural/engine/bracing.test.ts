import { describe, expect, it } from "vitest";
import { NO_WALL, atStorey, bracing, meanAdded, swayAdded, swayOf, swaySlenderness } from "./bracing";
import { eccentricFactor, slenderLeast, withCode } from "./codes/active";
import { crossTieAt } from "./columnDetailing";
import { pmCapacity, pmCapacitySafe, sideShare } from "./columnPM";
import { swayUse, swayUseSafe } from "./columnSway";
import { designStructure } from "./design";
import { parseDxf } from "./dxfParser";
import { gravityColumnSteel } from "./gravityMoments";
import { proposeLayout } from "./layout";
import { biaxialShareSafe, fibreMomentSafe } from "./quality/independent";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { ColumnDesign, DesignInputs, Layout } from "./types";
import { detectDoors, detectWalls } from "./walls";

const inputs = { ...TEST_INPUTS, floors: 5, buildingType: "residential" } as DesignInputs;
const plan = (i: DesignInputs) => { const d = parseDxf(sampleVillaDxf()); return proposeLayout(detectWalls(d), detectDoors(d), i); };
const none = { columns: [], beams: [], slabs: [] } as unknown as Layout;

describe("P-298: a building of columns and beams alone is not braced (ECP 203-2025, 6-4-2 to 6-4-5)", () => {
  const layout = plan(inputs), r = designStructure(layout, inputs);
  it("P-298: a building of columns and beams alone is not braced, and its columns carry the storey's displacement", () => {
    expect(r.sway?.X).toBeDefined(); expect(r.sway?.Y).toBeDefined();
    expect(r.sway!.alpha.X).toBe(NO_WALL); expect(r.sway!.alpha.limit).toBe(0.6);
    const s = r.sway!, c = r.columns.reduce((a, k) => (k.pu > a.pu ? k : a)), low = atStorey({ ...inputs, sway: s }, "low");
    const col = layout.columns.find((k) => k.id === c.id);
    const held = gravityColumnSteel(col, c.b, c.t, c.pu, undefined, 0.5, inputs), free = gravityColumnSteel(col, c.b, c.t, c.pu, undefined, 0.5, low);
    expect(free.mX).toBeCloseTo((c.pu * swayAdded({ ...s, storey: "low" }, s.X!, inputs.floorHeight)) / 1000, 6); // Eq. 6-41: P·δav
    expect(free.mX).toBeGreaterThan(held.mX);
  });
  it("the record of the calculation says it, and the interior columns are in it", () => {
    expect(r.records!.some((k) => k.output.X === "unbraced")).toBe(true);
    expect(r.records!.some((k) => /interior/.test(k.subject.en))).toBe(true);
  });
  it("worked by hand: He, the displacement and the mean of the storey", () => {
    // 300 × 600 along X, 3.2 m storey under 700 beams: Ho 2500; both sides no deeper than the beams → He = 1.2 Ho
    const cols = [{ id: "A", b: 300, t: 600, axial: 1000, pu: 1500 }] as unknown as ColumnDesign[];
    const l = { ...none, columns: [{ id: "A", at: { x: 0, y: 0 }, arch: { w: 600, h: 300 } }] } as unknown as Layout;
    const s = swayOf(l, cols, 700, 3200, inputs, { height: 16000, storeys: 5, service: 5000 })!;
    expect(swaySlenderness(s, s.X!, 3200, 600)).toBeCloseTo((1.2 * 2500) / 600, 9);
    expect(swaySlenderness(s, s.Y!, 3200, 300)).toBeCloseTo(10, 9);
    expect(s.X!.addTypical).toBeCloseTo((5 * 5 * 600) / 2000, 6); // 7.5 mm
    expect(s.Y!.addTypical).toBeCloseTo((10 * 10 * 300) / 2000, 6); // 15 mm
    // a side deeper than the beams: 1.5 Ho over a typical storey, 1.3 on the foundation (Table 6-10-b)
    const deep = swayOf(l, cols, 500, 3200, inputs, { height: 16000, storeys: 5, service: 5000 })!;
    expect(swaySlenderness({ ...deep, storey: "typical" }, deep.X!, 3200, 600)).toBeCloseTo((1.5 * 2700) / 600, 9);
    expect(swaySlenderness({ ...deep, storey: "low" }, deep.X!, 3200, 600)).toBeCloseTo((1.3 * 2700) / 600, 9);
    // 10, 10, 10 and 50: 50 is more than twice their mean of 20 and is left out
    expect(meanAdded([10, 10, 10, 50])).toBeCloseTo(10, 9);
  });
  it("Eq. 6-31: no wall is past every limit, and the limit is the code's by the storeys", () => {
    expect(bracing(none, 16000, 5, 20000, 30)).toEqual({ X: NO_WALL, Y: NO_WALL, limit: 0.6 });
    expect(bracing(none, 9000, 3, 20000, 30).limit).toBeCloseTo(0.5, 9);
  });
  it("the other codes' columns are what they were", () => {
    for (const p of ["SA", "US", "UK"] as const) withCode(p, () => { expect(eccentricFactor(0.1)).toBe(1); expect(slenderLeast(20)).toBe(0); });
  });
});

describe("the earthquake's details (ECP 203-2025, 6-8-2-1 and 6-4-7)", () => {
  it("P-300: with no ductile details drawn the earthquake is taken with 85 % of R", () => {
    const l = designStructure(plan(inputs), inputs).lateral!;
    expect(l.R).toBeCloseTo(4.25, 9);
    expect(l.warnings).toContain("detailing-not-drawn");
  });
  it("P-301: a column's bar farther than 150 mm from a held one has its cross-tie", () => {
    // 900 mm face, 5 bars: about 200 mm apart — all three between the corners; 300 less with 5: every other one
    expect(crossTieAt(5, { side: 900, dia: 18 })).toEqual([1, 2, 3]);
    expect(crossTieAt(5, { side: 600, dia: 18 })).toEqual([1, 3]);
  });
});

describe("P-299: Eq. 3-16 and Eq. 6-49", () => {
  it("the factor is 7/6 at no eccentricity and 1 from e/t = 0.5", () => {
    expect(eccentricFactor(0)).toBeCloseTo(7 / 6, 9);
    expect(eccentricFactor(0.05)).toBeCloseTo(1.15, 9);
    expect(eccentricFactor(0.5)).toBeCloseTo(1, 9);
    expect(eccentricFactor(2)).toBe(1);
    expect(slenderLeast(15)).toBeCloseTo(0.0103, 9);
  });
  it("P-299: Eq. 3-16 — the design's section and the independent cut agree with the raised factors", () => {
    for (const [b, t, count, dia] of [[250, 600, 12, 16], [300, 300, 8, 18], [300, 700, 14, 18]]) {
      const area = (count * Math.PI * dia * dia) / 4;
      for (const n of [50, 400, 900]) for (const [strong, weak] of [[80, 0], [0, 40], [80, 25], [40, 40]]) {
        const q = { n, strong, weak }, a = biaxialShareSafe(b, t, { count, area }, 25, 420, q), c = swayUseSafe(b, t, area, q, 25, 420);
        expect(Math.abs(a / c - 1), `${b}×${t} n${n} ${strong}/${weak}: ${a.toFixed(3)} ${c.toFixed(3)}`).toBeLessThan(0.1);
        expect(c).toBeGreaterThanOrEqual(swayUse(b, t, area, q, 25, 420) - 1e-9);
      }
    }
  });
  it("a strongly bent column is as it was, a lightly bent one carries less", () => {
    const as = 2413, side = sideShare(as, 250, 600), at = (n: number) => [pmCapacity(250, 600, as, 25, 420, n, side)!, pmCapacitySafe(250, 600, as, 25, 420, n, side)!];
    const [a, b] = at(100);
    expect(b).toBeCloseTo(a, 6);
    const [c, d] = at(1400);
    expect(d).toBeLessThan(0.95 * c);
    expect(fibreMomentSafe(250, 600, { count: 12, area: as }, 25, 420, 1400)! / d).toBeGreaterThan(0.85);
  });
});
