// No beam is left weaker than the whole building's 3-D analysis asks for (buildingModel.ts).
import { expect, it } from "vitest";
import type { ArchColumn } from "./archColumns";
import { noLessThan } from "./buildingModel";
import { designStructure } from "./design";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { Wall } from "./types";

it("P-174: sections that attract more moment as they grow are raised until the design covers the 3-D forces", () => {
  // six storeys of hourdi, four inner columns missing: the longer beams took more than three passes
  const X = [0, 7000, 13000, 17000], Y = [0, 4000, 10500, 17000], inputs = { ...TEST_INPUTS, floors: 6, system: "hourdi" as const, soilBearing: 150 };
  const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 200, orientation: y0 === y1 ? "H" : "V" }) as Wall;
  const walls = [...Y.map((y) => wall(0, y, 17000, y)), ...X.map((x) => wall(x, 0, x, 17000))];
  const columns = X.flatMap((x, i) => Y.filter((_, j) => i % 3 === 0 || j % 3 === 0).map((y) => ({ at: { x, y }, w: 250, h: 250 }) as ArchColumn));
  const m = designStructure(proposeLayout(walls, [], inputs, { archColumns: columns, edges: walls.map((w) => ({ a: w.a, b: w.b, layer: "A" })) }), inputs).model3d!;
  expect(columns).toHaveLength(12);
  expect(m.failed).toEqual([]);
  // (0.79 and 0.89 before)
  for (const k of ["columns", "beamsPos", "beamsNeg", "beamsShear"] as const) expect(m.after[k].min, k).toBeGreaterThanOrEqual(0.95);
});

it("P-188: a beam raised for a moment near nothing is not left short of it by the rounding", () => {
  // the comparison shows two decimals and asks for 95 % of the number it had before rounding
  let left = 0;
  for (let m = 0.01; m < 5; m += 0.001) {
    const shown = Math.round(m * 100) / 100;
    expect(noLessThan(shown) / m, m.toFixed(3)).toBeGreaterThanOrEqual(0.95);
    if (shown / m < 0.95) left++;
  }
  expect(left).toBeGreaterThan(0); // …which the shown number alone does not reach
});
