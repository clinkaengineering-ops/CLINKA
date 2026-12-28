// P-104: a combined footing whose columns' loads do not meet at its middle presses one side of the soil harder. The
// pressure under each corner is worked out here from the columns' own loads, apart from the design's arithmetic.
import { describe, expect, it } from "vitest";
import { WORKING_DIVISOR } from "./codes/active";
import { designStructure } from "./design";
import { parseDxf } from "./dxfParser";
import { designFootings, load, type FootingDesign } from "./footings";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, DesignResult } from "./types";
import { detectDoors, detectWalls } from "./walls";

const d = parseDxf(sampleVillaDxf()), walls = detectWalls(d);
const inputs = { ...TEST_INPUTS, floors: 4, soilBearing: 150 } as DesignInputs, layout = proposeLayout(walls, detectDoors(d), inputs), design = designStructure(layout, inputs);

/** the largest pressure under the footing's corners, working loads and 10 % for its own weight, kN/m² */
function corner(f: FootingDesign, r: DesignResult): number {
  const P = f.parts!.map((p) => ({ ...p, n: (1.1 * load(r.columns.find((c) => c.id === p.id)!)) / WORKING_DIVISOR })), L = f.L / 1000, B = f.B / 1000;
  const N = P.reduce((s, p) => s + p.n, 0), mx = P.reduce((s, p) => s + (p.n * p.dx) / 1000, 0), my = P.reduce((s, p) => s + (p.n * p.dy) / 1000, 0);
  return Math.max(...[-1, 1].flatMap((i) => [-1, 1].map((j) => N / (L * B) + (i * mx * (L / 2)) / ((B * L ** 3) / 12) + (j * my * (B / 2)) / ((L * B ** 3) / 12))));
}
/** two columns of the building alone, 2 m apart, with these ultimate loads */
function pair(a: number, b: number) {
  const two = layout.columns.slice(0, 2).map((c, i) => ({ ...c, at: { x: 5000 + 2000 * i, y: 5000 } }));
  const r = { ...design, lateral: undefined, columns: two.map((c, i) => ({ ...design.columns.find((k) => k.id === c.id)!, pu: [a, b][i], axial: [a, b][i] })) } as DesignResult;
  const { footings } = designFootings({ ...layout, columns: two }, r, inputs, () => "X", { keepIsolated: true });
  return { f: footings, r };
}

describe("P-104: a combined footing under loads that do not meet at its middle", () => {
  it("a heavy column joined with a light one: no corner presses the soil beyond what it allows", () => {
    const { f, r } = pair(2000, 500);
    expect(f).toHaveLength(1);
    expect(f[0].parts).toHaveLength(2);
    expect(corner(f[0], r)).toBeLessThanOrEqual(1.01 * inputs.soilBearing);
  });
  it("two equal columns: it stays centred between them", () => {
    const { f, r } = pair(1200, 1200);
    expect(f).toHaveLength(1);
    expect(f[0].at.x).toBeCloseTo(6000, 0);
    expect(corner(f[0], r)).toBeLessThanOrEqual(1.01 * inputs.soilBearing);
  });
  it("every combined footing of a building, at three soils and three heights", { timeout: 60_000 }, () => {
    let seen = 0;
    for (const floors of [2, 4, 6]) for (const soilBearing of [100, 150, 250]) {
      const given = { ...inputs, floors, soilBearing }, r = designStructure(layout, given);
      for (const f of designFootings(layout, r, given, () => "X", { keepIsolated: true }).footings) if (f.parts && !f.core) { seen++; expect(corner(f, r), `${floors} floors, ${soilBearing}: ${f.type}`).toBeLessThanOrEqual(1.01 * soilBearing); }
    }
    expect(seen).toBeGreaterThan(3);
  });
});
