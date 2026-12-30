// The drift of a building its frames hold is the 3-D analysis', and is brought within the code's limit (P-313).
import { describe, expect, it } from "vitest";
import { analyzeModel, buildModel } from "./buildingModel";
import { designStructure } from "./design";
import { proposeLayout } from "./layout";
import { columnLevels } from "./levels";
import { stiffenForDrift, storeyDrifts, withModelDrift } from "./modelDrift";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const xs = [0, 5000, 10000, 15000], ys = [0, 5000, 10000];
const walls: Wall[] = [...ys.map((y) => wall(0, y, 15000, y)), ...xs.map((x) => wall(x, 0, x, 10000))];
const inputs = { ...TEST_INPUTS, floors: 6, floorHeight: 3200, buildingType: "residential", system: "solid", profile: "EG" } as DesignInputs;
const layout = proposeLayout(walls, [], inputs, { gridX: xs, gridY: ys });
const design = designStructure(layout, inputs), L = design.lateral!;
const results = analyzeModel(buildModel(layout, design, inputs));
const most = (way: "X" | "Y") => Math.max(...storeyDrifts(results, L.driftAmp!).filter((q) => q.way === way).map((q) => q.drift));

describe("the drift between storeys of a building held by its frames", () => {
  it("is the one the 3-D analysis finds in the final sections, and within the limit", () => {
    expect(L.walls).toHaveLength(0);
    for (const [way, said] of [["X", L.drift.x], ["Y", L.drift.y]] as const) {
      expect(most(way)).toBeLessThanOrEqual(L.drift.limit);
      expect(Math.abs(most(way) / said - 1)).toBeLessThan(0.02);
    }
    expect(L.drift.ok).toBe(true);
    expect(design.warnings.some((w) => w.startsWith("columns-stiffened-drift:"))).toBe(true);
  });

  it("is the storey's own movement over its height, with the code's factor", () => {
    const { model } = results, disp = results.byPattern.EQY.disp, s = 2;
    const by = Math.abs(disp[model.diaphragms[s].master][1] - disp[model.diaphragms[s - 1].master][1]) / 3.2;
    expect(storeyDrifts(results, 1.5).find((q) => q.way === "Y" && q.storey === s)!.drift).toBeCloseTo(1.5 * by, 8);
  });

  it("columns kept stiff do not get smaller going up", () => {
    const full = new Set(design.columns.filter((c) => c.full).map((c) => c.type));
    expect(full.size).toBeGreaterThan(0);
    for (const row of columnLevels(layout, design, inputs)) if (full.has(row.type)) expect(new Set(row.levels.map((l) => `${l.b}x${l.t}`)).size).toBe(1);
  });

  it("past the limit the design says it, and what may not grow is not grown", () => {
    const soft = { ...L, driftAmp: L.driftAmp! * 3 }, said = withModelDrift(soft, results);
    expect(said.drift.ok).toBe(false);
    expect(said.warnings).toContain("drift");
    expect(said.reasons).toContain("inadequate");
    const start = new Map(design.columns.map((c) => [c.type, { b: c.b, t: c.t }]));
    const more = stiffenForDrift(results, design.columns, soft, start, 300)!;
    for (const [type, s] of more) {
      const was = start.get(type)!;
      expect(Math.max(s.b - was.b, s.t - was.t)).toBeLessThanOrEqual(300);
      expect(Math.min(s.b - was.b, s.t - was.t)).toBeGreaterThanOrEqual(0);
    }
    expect(stiffenForDrift(results, design.columns.map((c) => ({ ...c, full: true })), soft, start, 0)).toBeNull();
    expect(stiffenForDrift(results, design.columns, L, start, 300)).toBeNull();
  });
});
