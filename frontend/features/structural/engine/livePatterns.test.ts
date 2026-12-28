// P-102: the live load of the 3-D analysis on the bays that make each force largest, against the tables for equal
// continuous spans (the moment coefficients of w·L² every handbook gives for the worst arrangement of a live load).
import { describe, expect, it } from "vitest";
import { analyzeModel, buildModel, type BuildingModel, type ModelResults } from "./buildingModel";
import { designStructure } from "./design";
import { parseDxf } from "./dxfParser";
import { SpaceFrame, type Member3, type Node3 } from "./frame3d";
import { proposeLayout } from "./layout";
import { bayGroup, liveByBays, livePatternForces } from "./livePatterns";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs } from "./types";
import { detectDoors, detectWalls } from "./walls";

/** `spans` equal spans of 5 m on pins, dead 10 and live 10 kN/m */
function line(spans: number): ModelResults {
  const L = 5, w = 10, gx = Array.from({ length: spans + 1 }, (_, i) => i * L * 1000);
  const nodes: Node3[] = gx.map((x, i) => ({ x: x / 1000, y: 0, z: 0, fix: [i === 0, true, true, true, false, true] }));
  const members: Member3[] = Array.from({ length: spans }, (_, i) => ({ i, j: i + 1, E: 22e6, G: 9e6, A: 0.15, Iy: 0.003, Iz: 0.003, J: 0.002 }));
  const strips = new Map(members.map((_, i) => [i, [{ a: 0, b: L, wa: w, wb: w, bay: bayGroup({ min: { x: gx[i], y: 0 } }, gx, [0]) }]]));
  const model = { nodes, members, combos: [{ name: "U", factors: { DEAD: 1, LIVE: 1 } }], loads: { LIVE: { strips, nodal: new Map() } } } as unknown as BuildingModel;
  const frame = new SpaceFrame(nodes, members), full = frame.solve({ strips }), none = frame.solve({});
  return { model, byPattern: { DEAD: full, SDL: none, LIVE: full }, live: () => liveByBays(model, frame) } as unknown as ModelResults;
}

describe("P-102: live load on the bays that make each force largest", () => {
  // the dead load's coefficient (every span loaded) and the live load's (its worst arrangement)
  const wl2 = 10 * 25;
  it("three equal spans: the handbook's coefficients", () => {
    const at = livePatternForces(line(3))!, end = at(0), middle = at(1);
    expect(end.pos / wl2).toBeCloseTo(0.08 + 0.101, 2);
    expect(middle.pos / wl2).toBeCloseTo(0.025 + 0.075, 3);
    expect(end.neg / wl2).toBeCloseTo(0.1 + 0.117, 2);
    // shear beside the first inner support: 0.600 and 0.617 of w·L
    expect(end.v / 50).toBeCloseTo(0.6 + 0.617, 2);
  });
  it("five equal spans: the handbook's coefficients", () => {
    const at = livePatternForces(line(5))!;
    expect(at(0).pos / wl2).toBeCloseTo(0.078 + 0.1, 2);
    expect(at(1).pos / wl2).toBeCloseTo(0.033 + 0.079, 2);
    expect(at(2).pos / wl2).toBeCloseTo(0.046 + 0.0855, 2);
    expect(at(0).neg / wl2).toBeCloseTo(0.105 + 0.1196, 2);
    expect(at(2).neg / wl2).toBeCloseTo(0.079 + 0.111, 2);
  });
  it("a building: the groups together are the whole live load, and no force comes out smaller than with every bay loaded", () => {
    const inputs = { ...TEST_INPUTS, floors: 3, system: "solid", liveLoad: 5 } as DesignInputs, d = parseDxf(sampleVillaDxf());
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs), model = buildModel(layout, designStructure(layout, inputs), inputs), res = analyzeModel(model);
    const bays = res.live(), at = livePatternForces(res)!, full = model.combos.map((c) => res.combine(c.factors));
    expect(bays.length).toBeGreaterThan(3);
    let more = 0;
    model.members.forEach((m, k) => {
      for (const n of [0, 1, 5]) expect(bays.reduce((s, b) => s + b[k].i[n], 0)).toBeCloseTo(res.byPattern.LIVE.ends[k].i[n], 5);
      if (m.kind !== "beam") return;
      const w = at(k), v = Math.max(...full.map((e) => Math.max(Math.abs(e.ends[k].i[1]), Math.abs(e.ends[k].j[1]))));
      expect(w.v).toBeGreaterThanOrEqual(v - 1e-6);
      if (w.v > 1.01 * v) more++;
    });
    expect(more).toBeGreaterThan(0);
  });
});
