import { describe, expect, it } from "vitest";
import { checkStability } from "./stability";
import { analyzeModel, buildModel } from "./buildingModel";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { designLateral } from "./lateral";
import { family } from "./codes/active";
import { TEST_INPUTS } from "./testInputs";
import type { Segment, Wall } from "./types";

describe("equilibrium and second-order stability of the 3-D results", () => {
  // the lowest seismic zone: the drift limit is met with slender columns, and the storeys' own weight counts for more
  // the simple method for the columns: the lateral design's own moments carry the factor there (from the 3-D analysis it is in the columns' cases: columnSway.test.ts)
const inputs = { ...TEST_INPUTS, floors: 4, seismicZone: 1 as const, columnsFromModel: false };
  const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
  const walls = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
  const edges: Segment[] = walls.map((w) => ({ a: w.a, b: w.b, layer: "WALL" }));
  const L = proposeLayout(walls, [], inputs, { edges });
  const r = designStructure(L, inputs);
  const sb = r.model3d!.stability!;

  it("every load pattern balances on its own: gravity upwards, earthquake and wind sideways", () => {
    expect(sb.patterns.map((p) => p.pattern)).toEqual(expect.arrayContaining(["DEAD", "SDL", "LIVE", "EQX", "EQY"]));
    for (const p of sb.patterns) expect(p.ratio).toBeCloseTo(1, 3);
    expect(sb.patterns.find((p) => p.pattern === "EQX")!.direction).toBe("X");
    expect(sb.worstPattern).toBeLessThan(0.001);
  });

  it("every storey's columns hold what stands at and above its slab", () => {
    expect(sb.storeys).toHaveLength(4);
    for (const s of sb.storeys) expect(s.axialBalance).toBeCloseTo(1, 2);
    // the weight grows downwards, the shear too
    for (let k = 1; k < sb.storeys.length; k++) {
      expect(sb.storeys[k].P).toBeLessThan(sb.storeys[k - 1].P);
      expect(sb.storeys[k].Vx).toBeLessThanOrEqual(sb.storeys[k - 1].Vx);
    }
  });

  it("the stability coefficient is P·Δ / (V·h) with the code's drift, storey by storey", () => {
    const res = analyzeModel(buildModel(L, r, inputs));
    const again = checkStability(res, r.lateral, family, 0.5);
    const s = again.storeys[0];
    expect(s.Ptheta).toBeLessThan(s.P); // half the live load left out
    const byHand = (s.Ptheta * (s.dx / 1000) * again.driftFactor) / (s.Vx * s.height);
    expect(s.thetaX).toBeCloseTo(byHand, 2);
    expect(again.theta).toBe(Math.max(...again.storeys.flatMap((x) => [x.thetaX, x.thetaY])));
    expect(["none", "amplify", "second-order", "unstable"]).toContain(again.verdict);
  });

  it("the validation carries the verdict with the rule it was judged by", () => {
    const item = r.validation!.items.find((i) => i.id === "second-order")!;
    // the factor is applied by the design, so "amplify" passes; past its range a true second-order analysis is still asked for
    expect(item.status).toBe(sb.verdict === "none" || sb.verdict === "amplify" ? "pass" : sb.verdict === "unstable" ? "fail" : "review");
    expect(sb.amplification).toBe(sb.verdict === "none" ? 1 : Math.round((1 / (1 - sb.theta)) * 100) / 100);
    expect(item.detail).toContain(sb.rule);
    expect(r.validation!.items.find((i) => i.id === "equilibrium")!.status).toBe("pass");
  });

  it("the factor 1/(1 − θ) is applied: seismic shears and moments of the lateral design are multiplied by it", () => {
    // this frame's θ is past the limit that may be ignored in one direction at least
    expect(sb.verdict).toBe("amplify");
    const so = r.lateral!.secondOrder!;
    const factor = (theta: number) => (theta > sb.limits.ignore ? Math.round((1 / (1 - theta)) * 100) / 100 : 1);
    expect(so.x).toBe(factor(Math.max(...sb.storeys.map((s) => s.thetaX))));
    expect(so.y).toBe(factor(Math.max(...sb.storeys.map((s) => s.thetaY))));
    expect(Math.max(so.x, so.y)).toBeGreaterThan(1.05);
    expect(r.warnings).toContain(`p-delta-applied:${Math.max(so.x, so.y)}`);
    expect(r.warnings.some((w) => w.startsWith("p-delta-amplify"))).toBe(false);
    expect(r.validation!.items.find((i) => i.id === "second-order")!.detail).toContain("applied to the columns and walls");
  });

  it("the columns' frame moments grow by the factor of their direction, and no column loses steel", () => {
    // the same design without the factor: the lateral design made on the final columns, factor 1
    const plain = designLateral(L, r, inputs, { zone: inputs.seismicZone ?? 1, soil: inputs.soilClass ?? "C", windSpeed: inputs.windSpeed ?? 33 });
    const so = r.lateral!.secondOrder!;
    expect(plain.secondOrder).toBeUndefined();
    const big = Math.max(so.x, so.y), small = Math.min(so.x, so.y);
    for (const m of r.lateral!.columnMoments) {
      const p = plain.columnMoments.find((q) => q.id === m.id)!;
      if (p.strong > 20) { expect(m.strong / p.strong).toBeGreaterThan(small - 0.03); expect(m.strong / p.strong).toBeLessThan(big + 0.03); }
      expect(m.strong).toBeGreaterThanOrEqual(p.strong);
      expect(m.weak).toBeGreaterThanOrEqual(p.weak);
    }
    // the drift θ was worked out from is not multiplied
    expect(r.lateral!.drift.x).toBe(plain.drift.x);
    expect(r.lateral!.baseShearSeismic).toBe(plain.baseShearSeismic);
    // every column still carries at least the steel its moments need (none failing)
    expect(r.columns.every((c) => c.ok)).toBe(true);
  });

  it("a stiff building needs no factor and gets none", () => {
    const one = { ...inputs, floors: 1 };
    const d = designStructure(proposeLayout(walls, [], one, { edges }), one);
    expect(d.model3d!.stability!.verdict).toBe("none");
    expect(d.lateral!.secondOrder).toBeUndefined();
    expect(d.warnings.some((w) => w.startsWith("p-delta-"))).toBe(false);
  });

  it("a soft storey is told: amplify, then a second-order analysis, then unstable — by the limits of the rule", () => {
    const res = analyzeModel(buildModel(L, r, inputs));
    // the same results with the drift of a frame ten, thirty and a hundred times softer
    const soft = (k: number) => checkStability({ ...res, byPattern: { ...res.byPattern, EQX: { ...res.byPattern.EQX, disp: res.byPattern.EQX.disp.map((d) => d.map((v) => v * k)) } } }, r.lateral, family);
    const need = (target: number) => soft(target / Math.max(1e-9, soft(1).storeys.reduce((m, s) => Math.max(m, s.thetaX), 0)));
    const lim = sb.limits;
    expect(need(lim.ignore * 0.5).verdict === "none" || need(lim.ignore * 0.5).theta > lim.ignore).toBe(true); // stiff in X: no effect, unless Y already governs
    expect(need((lim.ignore + lim.amplify) / 2 || 0.15).verdict).toBe(lim.amplify > lim.ignore ? "amplify" : "unstable");
    expect(need(lim.max + 0.1).verdict).toBe("unstable");
    expect(need((lim.ignore + lim.amplify) / 2 || 0.15).amplification).toBeGreaterThan(1.1);
  });
});
