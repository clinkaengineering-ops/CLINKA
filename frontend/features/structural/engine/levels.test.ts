import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { columnLevels } from "./levels";

const d = parseDxf(sampleVillaDxf());
const walls = detectWalls(d);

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
