import { describe, expect, it } from "vitest";
import { DEFLECTION, concreteE, ribShearQcu, shearQcu, shearQcuCracked, shearQmax, stressBlock } from "./ecp203";

// values cross-checked against published sources (see قائمة-مراجعة-قيم-الكود.md);
// a change here must come with a source
describe("ECP 203 values cross-checked", () => {
  const root = Math.sqrt(25 / 1.5);
  it("concrete shear: 0.16 without shear steel, 0.12 its share with stirrups (not 0.24)", () => {
    expect(shearQcu(25)).toBeCloseTo(0.16 * root, 9);
    expect(shearQcuCracked(25)).toBeCloseTo(0.12 * root, 9);
    expect(ribShearQcu(25)).toBeCloseTo(1.1 * 0.16 * root, 9);
  });
  it("shear maximum stays at 4.0 N/mm² (sources say 4.4; the lower is kept until the printed code)", () => {
    expect(shearQmax(60)).toBe(4);
  });
  it("Ec = 4400 √fcu and the stress block 0.67 fcu / 1.5", () => {
    expect(concreteE(25)).toBe(22000);
    expect(stressBlock(30)).toBeCloseTo(13.4, 9);
  });
  it("deflection limits L/250 total and L/360 live", () => {
    expect(DEFLECTION.limit).toBe(250);
    expect(DEFLECTION.liveLimit).toBe(360);
  });
});
