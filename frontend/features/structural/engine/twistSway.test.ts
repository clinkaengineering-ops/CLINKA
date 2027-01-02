// AN-08: what SBC 301 and ASCE 7 ask for in categories C and D: the redundancy factor, the raised accidental torque, the drift at the edges.
import { describe, expect, it } from "vitest";
import { analyzeModel, buildModel, lateralCombos } from "./buildingModel";
import { withCode } from "./codes/active";
import { designStructure } from "./design";
import { proposeLayout } from "./layout";
import { storeyDrifts } from "./modelDrift";
import { TEST_INPUTS } from "./testInputs";
import { amplification } from "./twistSway";
import type { DesignInputs, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
/** `n` bays of 5 m along X by `m` along Y */
const bays = (n: number, m: number) => [...Array.from({ length: m + 1 }, (_, k) => wall(0, k * 5000, n * 5000, k * 5000)), ...Array.from({ length: n + 1 }, (_, k) => wall(k * 5000, 0, k * 5000, m * 5000))];
const inputsOf = (sds: number, sd1: number) => ({ ...TEST_INPUTS, profile: "SA", floors: 3, windSpeed: 40, sds, sd1 }) as DesignInputs;
const C = inputsOf(0.4, 0.15), D = inputsOf(0.8, 0.4);
const build = (inputs: DesignInputs, n = 3, m = 3) => { const L = proposeLayout(bays(n, m), [], inputs); return { L, r: designStructure(L, inputs), inputs }; };
const solve = (b: ReturnType<typeof build>) => withCode(b.inputs.profile, () => analyzeModel(buildModel(b.L, b.r, b.inputs)));
const most = (b: ReturnType<typeof build>) => withCode(b.inputs.profile, () => Math.max(...lateralCombos(b.r, true).map((f) => Math.abs(f.EQX ?? 0))));

describe("AN-08: the earthquake of seismic design categories C and D", () => {
  const c = build(C), d = build(D);
  it("category D multiplies the earthquake by 1.3 for strength, C does not", () => {
    expect([c.r.lateral!.sbc!.sdc, d.r.lateral!.sbc!.sdc]).toEqual(["C", "D"]);
    expect(most(c)).toBeCloseTo(c.r.lateral!.secondOrder?.x ?? 1, 6);
    expect(most(d)).toBeCloseTo(1.3 * (d.r.lateral!.secondOrder?.x ?? 1), 6);
  });
  it("Ax by hand: edges 10 and 5 give (10 / (1.2 × 7.5))² = 1.235; never under 1 nor over 3", () => {
    expect(amplification(10, 5)).toBeCloseTo(1.2346, 3);
    expect(amplification(10, 9)).toBe(1);
    expect(amplification(10, -6)).toBe(3);
  });
  it("a square building's torque stays as it is", () => {
    expect(solve(d).model.twistUp).toEqual({});
  });
  it("columns stiff at one end turn the building: the torque is raised and the drift is the edge's", () => {
    const b = build(C, 5, 2);
    // the columns of the first line made far stiffer than the others
    const model = withCode("SA", () => buildModel(b.L, b.r, b.inputs));
    model.members.forEach((m) => { if (m.kind === "column" && model.nodes[m.i].x < 0.5) { m.Iy *= 12; m.Iz *= 12; } });
    const before = [...model.loads.TQY.nodal.values()].map((v) => v[5]);
    const res = withCode("SA", () => analyzeModel(model)), up = model.twistUp!.Y!;
    expect(Math.max(...up)).toBeGreaterThan(1);
    [...model.loads.TQY.nodal.values()].forEach((v, k) => expect(v[5] / before[k]).toBeCloseTo(up[model.diaphragms.findIndex((q) => q.master === [...model.loads.TQY.nodal.keys()][k])], 6));
    const edge = storeyDrifts(res, 1).filter((q) => q.way === "Y"), centre = storeyDrifts({ ...res, model: { ...model, twistUp: {} } }, 1).filter((q) => q.way === "Y");
    edge.forEach((q, k) => expect(q.drift).toBeGreaterThan(centre[k].drift));
    // asked again, the same model is not raised twice
    const again = withCode("SA", () => analyzeModel(model));
    expect(again.byPattern.TQY.disp[model.diaphragms[0].master][5]).toBeCloseTo(res.byPattern.TQY.disp[model.diaphragms[0].master][5], 12);
  });
});
