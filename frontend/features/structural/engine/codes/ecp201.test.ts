// Values checked against the text of ECP 201-2012 (loads), chapters 7 and 8.
import { describe, expect, it } from "vitest";
import { ECP201, designSpectrum, windExposure } from "./ecp201";
import { buildModel } from "../buildingModel";
import { designStructure } from "../design";
import { parseDxf } from "../dxfParser";
import { detectDoors, detectWalls } from "../walls";
import { proposeLayout } from "../layout";
import { sampleVillaDxf } from "../sampleVilla";
import { TEST_INPUTS } from "../testInputs";
import { rectSection } from "../frame3d";

describe("ECP 201-2012, checked against the printed text", () => {
  it("Table 8-2 (a): design ground acceleration of the zones", () => {
    expect(ECP201.ag).toEqual({ 1: 0.1, 2: 0.125, 3: 0.15, 4: 0.2, "5A": 0.25, "5B": 0.3 });
  });

  it("Table 8-3: S, TB, TC, TD of both spectrum types", () => {
    expect(ECP201.spectrum[1]).toEqual({ A: [1.0, 0.05, 0.25, 1.2], B: [1.35, 0.05, 0.25, 1.2], C: [1.5, 0.1, 0.25, 1.2], D: [1.8, 0.1, 0.3, 1.2] });
    expect(ECP201.spectrum[2]).toEqual({ A: [1.0, 0.15, 0.4, 2.0], B: [1.2, 0.15, 0.5, 2.0], C: [1.15, 0.2, 0.6, 2.0], D: [1.35, 0.2, 0.8, 2.0] });
  });

  it("Eq. 8-11 to 8-14: the design spectrum and its 0.20 ag γI floor", () => {
    const p = ECP201.spectrum[1].C;
    expect(designSpectrum(0.2, 0.15, 1, 5, p)).toBeCloseTo((0.15 * 1.5 * 2.5) / 5, 9); // plateau
    expect(designSpectrum(1.0, 0.15, 1, 5, p)).toBeCloseTo(Math.max(((0.15 * 1.5 * 2.5) / 5) * (0.25 / 1.0), 0.2 * 0.15), 9);
    expect(designSpectrum(3.0, 0.15, 1, 5, p)).toBeCloseTo(0.2 * 0.15, 9); // floor governs past TD
  });

  it("Tables 8-9, 8-7, Annex 8-A, 8-B: importance, live mass, R, Ct", () => {
    expect(ECP201.importance.hospital).toBe(1.4);
    expect(ECP201.importance.residential).toBe(1.0);
    expect(ECP201.liveMass.residential).toBe(0.25);
    expect(ECP201.liveMass.hospital).toBe(0.5);
    expect(ECP201.R).toBe(5); // frames / dual systems of limited ductility
    expect(ECP201.Ct).toEqual({ frame: 0.075, walls: 0.05 });
  });

  it("Table 7-3: the exposure factor by height band and zone", () => {
    expect(windExposure(8, "A")).toBe(1.0);
    expect(windExposure(25, "A")).toBe(1.4);
    expect(windExposure(25, "B")).toBe(1.0);
    expect(windExposure(40, "B")).toBe(1.05);
    expect(windExposure(60, "C")).toBe(1.0);
    expect(windExposure(100, "C")).toBe(1.15);
    expect(windExposure(300, "A")).toBe(2.5);
  });

  it("§8-7-1 (3): the 3-D model uses cracked sections — columns 0.70, beams 0.50", () => {
    const inputs = { ...TEST_INPUTS, floors: 3, system: "solid" as const };
    const d = parseDxf(sampleVillaDxf());
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    const m = buildModel(layout, designStructure(layout, inputs), inputs);
    const col = m.members.find((x) => x.kind === "column")!;
    const beam = m.members.find((x) => x.kind === "beam")!;
    expect(col.iMod).toBe(0.7);
    expect(beam.iMod).toBe(0.5);
    expect(col.Iz).toBeCloseTo(0.7 * rectSection(col.h / 1000, col.b / 1000).Iz, 12);
  });
});

describe("which of the two spectra a site takes", () => {
  const d = parseDxf(sampleVillaDxf()), base = { ...TEST_INPUTS, buildingType: "residential" as const, floors: 6, seismicZone: 3 as const, soilClass: "C" as const };
  const layout = proposeLayout(detectWalls(d), detectDoors(d), base);
  const of = (spectrum?: 1 | 2) => designStructure(layout, { ...base, ...(spectrum ? { spectrum } : {}) }).lateral!;
  it("said by the engineer, that spectrum alone is used; not said, the larger of the two as before", () => {
    const both = of(), one = of(1), two = of(2);
    const sd = (k: 1 | 2, l: typeof both) => designSpectrum(l.period, l.ag, l.importance, l.R, ECP201.spectrum[k][l.soil]);
    // (the result is kept to three decimals, and its period to two)
    const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.0015);
    near(one.sd, sd(1, one));
    near(two.sd, sd(2, two));
    near(both.sd, Math.max(sd(1, both), sd(2, both)));
    // never more than the larger of the two, and the two differ at this period: the choice is a real one
    near(Math.max(one.sd, two.sd), both.sd);
    expect(Math.abs(one.sd - two.sd)).toBeGreaterThan(0.004);
  });
});

