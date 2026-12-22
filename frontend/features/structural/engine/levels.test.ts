import { describe, expect, it } from "vitest";
import { columnBars, designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { columnLevels } from "./levels";

const d = parseDxf(sampleVillaDxf());
const walls = detectWalls(d);

describe("column bars", () => {
  it("are never more than 25 cm apart along a face", () => {
    for (const [b, t] of [[250, 450], [300, 900], [350, 1400], [650, 1100], [250, 500], [400, 400]]) {
      const bars = columnBars(0, b, t);
      const perLong = Math.ceil((Math.max(b, t) - 80) / 250) + 1;
      expect(bars.count, `${b}×${t}`).toBeGreaterThanOrEqual(2 * perLong);
      expect(bars.area).toBeGreaterThanOrEqual(0.008 * b * t - 1);
    }
    expect(columnBars(0, 300, 900).count).toBeGreaterThanOrEqual(10);
  });
  it("take the diameter closest above the steel needed", () => {
    const bars = columnBars(4500, 250, 500);
    expect(bars.area).toBeGreaterThanOrEqual(4500);
    expect(bars.area).toBeLessThan(0.04 * 250 * 500); // 12Φ22, not 16Φ20
  });
});

describe("column types", () => {
  it("one heavy column does not give its steel to the whole type", () => {
    for (const system of ["solid", "hourdi"] as const) {
      const inputs = { ...TEST_INPUTS, buildingType: "residential" as const, floors: 6, system };
      const layout = proposeLayout(walls, detectDoors(d), inputs);
      const design = designStructure(layout, inputs);
      for (const type of new Set(design.columns.map((c) => c.type))) {
        const members = design.columns.filter((c) => c.type === type);
        // one section and one reinforcement per type
        expect(new Set(members.map((c) => `${c.b}x${c.t} ${c.bars.label}`)).size).toBe(1);
        expect(type).toMatch(/^C\d+a?$/);
      }
      expect(new Set(design.columns.map((c) => c.type)).size).toBeLessThanOrEqual(9);
    }
  });
});

describe("the column schedule, storey by storey", () => {
  for (const system of ["solid", "hourdi", "flat", "hidden"] as const) {
    for (const floors of [1, 3, 6, 10]) {
      it(`${system}, ${floors} floors: the lowest storeys are the design's own columns`, () => {
        const inputs = { ...TEST_INPUTS, buildingType: "residential" as const, floors, system };
        const layout = proposeLayout(walls, detectDoors(d), inputs);
        const design = designStructure(layout, inputs);
        const rows = columnLevels(layout, design, inputs);
        for (const row of rows) {
          const cols = design.columns.filter((c) => c.type === row.type);
          const low = row.levels[0];
          expect(row.count).toBe(cols.length);
          // same section and the same steel as the plan tags and the design tables show
          expect([low.b, low.t]).toEqual([cols[0].b, cols[0].t]);
          expect(low.bars.label).toBe(cols[0].bars.label);
          // the storeys cover the building once, bottom to top
          expect(low.fromFloor).toBe(1);
          expect(row.levels[row.levels.length - 1].toFloor).toBe(floors);
          for (let k = 1; k < row.levels.length; k++) {
            expect(row.levels[k].fromFloor).toBe(row.levels[k - 1].toFloor + 1);
            // going up the section never grows, and it shrinks only when that needs no more steel
            expect(row.levels[k].t).toBeLessThanOrEqual(row.levels[k - 1].t);
            if (row.levels[k].t < row.levels[k - 1].t) expect(row.levels[k].bars.area).toBeLessThanOrEqual(row.levels[k - 1].bars.area + 1);
          }
          for (const l of row.levels) {
            const ratio = l.bars.area / (l.b * l.t);
            expect(ratio).toBeGreaterThanOrEqual(0.008 - 1e-9);
            expect(ratio).toBeLessThanOrEqual(0.04 + 1e-9);
          }
        }
      });
    }
  }
});
