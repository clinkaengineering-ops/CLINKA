// The walls round the lifts and stairs, designed from the 3-D analysis (P-106, P-211)
import { describe, expect, it } from "vitest";
import { analyzeModel, buildModel } from "./buildingModel";
import { coreOf } from "./coreShapes";
import { designStructure } from "./design";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import { designSection, sectionUse, type SectionLeg } from "./wallSection";
import type { DesignInputs, Layout, Pt, Wall } from "./types";

const ring = (dx: number, dy: number, ...p: [number, number][]): Pt[] => p.map(([x, y]) => ({ x: x + dx, y: y + dy }));
const U = coreOf(ring(5250, 5500, [0, 0], [4500, 0], [4500, 4000], [4250, 4000], [4250, 250], [250, 250], [250, 4000], [0, 4000]))!;
const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const X = [0, 5000, 10000, 15000, 20000], Y = [0, 5000, 10000, 15000];
const walls = [...X.map((x) => wall(x, 0, x, 15000)), ...Y.map((y) => wall(0, y, 20000, y))];
const run = (floors: number, extra: Partial<Layout>) => {
  const inputs: DesignInputs = { ...TEST_INPUTS, floors, soilBearing: 200 }, layout: Layout = { ...proposeLayout(walls, [], inputs), ...extra };
  return { inputs, layout, design: designStructure(layout, inputs) };
};
const four = run(4, { cores: [U] });

const leg = (x1: number, y1: number, x2: number, y2: number, t: number, endLength: number, web: number): SectionLeg => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, t, endLength, web });
const M = 1000;
const strength = (legs: SectionLeg[], bars: { n: number; d: number }[], n: number, deg: number) => M / sectionUse(legs, bars, { n, mx: M * Math.cos((deg * Math.PI) / 180), my: M * Math.sin((deg * Math.PI) / 180) }, 25, 360);

describe("walls joined into one section", () => {
  it("are as strong as OpenSees' fibre sections find them, within 4 %", () => {
    // OpenSees, Concrete01 + ElasticPP, bare numbers in kN·m; [axial load, direction of the moment, strength]
    const u = [leg(0, 0, 4250, 0, 250, 650, 1047), leg(4250, 0, 4250, 3875, 250, 600, 785), leg(0, 0, 0, 3875, 250, 600, 785)], ub = [{ n: 12, d: 25 }, { n: 12, d: 25 }, { n: 12, d: 25 }];
    for (const [n, deg, ref] of [[0, 0, 28489], [0, 90, 29367], [0, 270, 17352], [1500, 225, 25644], [4000, 45, 32697], [4000, 270, 22150]]) expect(Math.abs(strength(u, ub, n, deg) / ref - 1)).toBeLessThan(0.04);
    const l = [leg(0, 0, 2500, 0, 200, 400, 785), leg(0, 0, 0, 2500, 200, 400, 785)], lb = [{ n: 8, d: 16 }, { n: 8, d: 16 }];
    for (const [n, deg, ref] of [[0, 0, 2962], [0, 180, 1872], [1500, 45, 3089], [4000, 270, 4017]]) expect(Math.abs(strength(l, lb, n, deg) / ref - 1)).toBeLessThan(0.04);
    const one = [leg(0, 0, 3000, 0, 250, 500, 785)];
    for (const [n, ref] of [[0, 2716], [1500, 4204], [4000, 5109]]) expect(Math.abs(strength(one, [{ n: 8, d: 20 }], n, 0) / ref - 1)).toBeLessThan(0.04);
  });
  it("say so when the most bars that fit are not enough", () => {
    const l = [leg(0, 0, 2500, 0, 200, 400, 785), leg(0, 0, 0, 2500, 200, 400, 785)];
    expect(designSection(l, [{ n: 500, mx: 1500, my: 0 }], 25, 360).ok).toBe(true);
    expect(designSection(l, [{ n: 500, mx: 30000, my: 0 }], 25, 360).ok).toBe(false);
    expect(designSection(l, [{ n: 1e6, mx: 1, my: 0 }], 25, 360).ok).toBe(false);
  });
});

describe("concrete walls designed from the 3-D analysis", () => {
  it("pushes, pulls and moments of walls and columns together turn back the whole earthquake", () => {
    // the signs wallDesign.ts reads the ends with: N·x − i5 along X, N·y + i4 along Y
    const m = buildModel(four.layout, four.design, four.inputs), r = analyzeModel(m);
    for (const [p, d] of [["EQX", 0], ["EQY", 1]] as const) {
      const over = m.diaphragms.reduce((s, g) => s + (m.loads[p].nodal.get(g.master)?.[d] ?? 0) * (m.nodes[g.master].z - m.nodes[m.members.find((q) => q.kind === "wall" && q.storey === 0)!.i].z), 0);
      const back = m.members.reduce((s, q, k) => {
        if ((q.kind !== "wall" && q.kind !== "column") || q.storey !== 0) return s;
        const f = r.byPattern[p].ends[k].i, n = m.nodes[q.i];
        return s + (d === 0 ? f[0] * n.x - f[5] : f[0] * n.y + f[4]);
      }, 0);
      expect(over).toBeGreaterThan(0);
      expect(Math.abs(back / over - 1)).toBeLessThan(0.01);
    }
  });
  it("a U core is designed as one section, and carries most of the shear at the ground", () => {
    const L = four.design.lateral!;
    expect(L.analysed).toBe(true);
    expect(L.cores).toHaveLength(1);
    expect(L.cores![0].legs).toHaveLength(3);
    expect(L.frameShare.x).toBeLessThan(0.5);
    expect(L.walls.every((w) => w.ok)).toBe(true);
    expect(L.drift.ok).toBe(true);
  });
  it("a tall building's walls are not left with a hundredth of the earthquake, and the ones that fail are said", () => {
    const { design } = run(12, { cores: [U] }), L = design.lateral!;
    expect(Math.max(...L.walls.map((w) => w.vu))).toBeGreaterThan(0.3 * L.baseShearSeismic);
    expect(L.walls.every((w) => w.ok) && L.drift.ok).toBe(false);
    expect(design.warnings).toContain("lateral-inadequate");
    expect(L.needsDynamic).toBe(true);
  });
  it("the beams beside them are raised for the earthquake too", () => {
    const { design } = run(8, { cores: [U] });
    for (const q of [design.model3d!.after.beamsPos, design.model3d!.after.beamsNeg, design.model3d!.after.beamsShear]) expect(q.min).toBeGreaterThan(0.94);
  });
});
