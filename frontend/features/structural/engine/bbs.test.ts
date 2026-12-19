import { describe, expect, it } from "vitest";
import { barSchedule, barScheduleCsv, kgPerM } from "./bbs";
import { designStructure } from "./design";
import { columnLevels } from "./levels";
import { lapDiameters } from "./drawings";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";

const inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 3 };
const villa = () => {
  const d = parseDxf(sampleVillaDxf());
  const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
  const r = designStructure(layout, inputs);
  return { layout, r, levels: columnLevels(layout, r, inputs) };
};

describe("bar bending schedule", () => {
  it("unit weights: Φ²/162 (Φ16 = 1.58 kg/m, Φ12 = 0.888)", () => {
    expect(kgPerM(16)).toBeCloseTo(1.58, 2);
    expect(kgPerM(12)).toBeCloseTo(0.889, 3);
  });

  it("a beam's bottom bars by hand: span + one lap + two hooks, × bars × members", () => {
    const { layout, r, levels } = villa();
    const s = barSchedule(layout, r, inputs, levels);
    const row = s.rows.find((k) => k.element === "beam" && k.bar === "bottom")!;
    const beam = r.beams.find((b) => b.type === row.mark)!;
    const lap = lapDiameters(inputs);
    // one of the spans of this type
    const spans = r.beams.filter((b) => b.type === row.mark).map((b) => b.length / 1000);
    const L = spans.find((x) => Math.abs(x + (lap * beam.bottom.dia) / 1000 + (20 * beam.bottom.dia) / 1000 - row.length) < 0.01);
    expect(L).toBeDefined();
    expect(row.weight).toBeCloseTo(row.perMember * row.members * row.length * kgPerM(row.dia), 6);
  });

  it("column bars per group of floors: storeys × height + one lap; ties at their spacing", () => {
    const { layout, r, levels } = villa();
    const s = barSchedule(layout, r, inputs, levels);
    const v = s.rows.find((k) => k.element === "column" && k.bar === "vertical")!;
    const l = levels[0].levels[0];
    const storeys = l.toFloor - l.fromFloor + 1;
    expect(v.length).toBeCloseTo(storeys * 3 + (lapDiameters(inputs) * l.bars.dia) / 1000, 2);
    expect(v.members).toBe(levels[0].count);
  });

  it("totals add up and land near the design's own steel quantity", () => {
    const { layout, r, levels } = villa();
    const s = barSchedule(layout, r, inputs, levels);
    const sum = s.byDiameter.reduce((a, d) => a + d.kg, 0);
    expect(Math.abs(sum - s.totalKg)).toBeLessThanOrEqual(s.byDiameter.length);
    // the floor quantity (t) counts columns of one storey; the schedule adds laps, hooks, ties:
    // the same order of magnitude, a little more
    const floorDesignKg = r.quantities.steel * 1000;
    expect(s.floorKg).toBeGreaterThan(0.6 * floorDesignKg);
    expect(s.floorKg).toBeLessThan(2 * floorDesignKg);
    const csv = barScheduleCsv(s, (k) => k, 3);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain("st.bbs.total");
  });
});
