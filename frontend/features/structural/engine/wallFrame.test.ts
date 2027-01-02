// The concrete walls in the 3-D frame (P-106): only when asked, joined round their corners, and as OpenSees finds them
import { describe, expect, it } from "vitest";
import { analyzeModel, buildModel, compareWithDesign, type BuildingModel } from "./buildingModel";
import { ECP201 } from "./codes/ecp201";
import { coreOf } from "./coreShapes";
import { designStructure } from "./design";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import { wallFramePlan } from "./wallFrame";
import type { DesignInputs, Layout, Pt, Wall } from "./types";

const ring = (dx: number, dy: number, ...p: [number, number][]): Pt[] => p.map(([x, y]) => ({ x: x + dx, y: y + dy }));
/** 3.00 × 2.00 m, 250 thick, open at the top */
const U = coreOf(ring(6000, 4000, [0, 0], [3000, 0], [3000, 2000], [2750, 2000], [2750, 250], [250, 250], [250, 2000], [0, 2000]))!;
const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const walls = [...[0, 5000, 10000, 15000].map((x) => wall(x, 0, x, 10000)), ...[0, 5000, 10000].map((y) => wall(0, y, 15000, y))];
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 8, soilBearing: 200 };
const held: Layout = { ...proposeLayout(walls, [], inputs), cores: [U] };
const design = designStructure(held, inputs);
const plain = buildModel(held, design, { ...inputs, wallsInFrame: false }), walled = buildModel(held, design, inputs);

/** the walls and their arms alone, uncracked, under the same loads */
function coreAlone(): BuildingModel {
  const members = walled.members.filter((m) => m.kind === "wall" || m.kind === "arm").map((m) => ({ ...m, Iy: m.Iy / m.iMod, Iz: m.Iz / m.iMod }));
  const used = new Set(members.flatMap((m) => [m.i, m.j]));
  return {
    ...walled, members,
    nodes: walled.nodes.map((n, i) => (n.master || used.has(i) ? n : { ...n, fix: [true, true, true, true, true, true] })),
    diaphragms: walled.diaphragms.map((g) => ({ ...g, slaves: g.slaves.filter((s) => used.has(s)) })),
  };
}

describe("concrete walls in the 3-D frame", () => {
  it("stand in the model with the columns, unless a comparison asks for the frames alone", () => {
    expect(plain.walled).toBeUndefined();
    expect(plain.members.every((m) => m.kind === "column" || m.kind === "beam")).toBe(true);
    expect(walled.members.filter((m) => m.kind === "wall")).toHaveLength(3 * 8);
  });
  it("a U's three legs meet at two corners, each corner counted once", () => {
    const p = wallFramePlan(design.lateral!.walls);
    expect(p.corners).toHaveLength(2);
    expect(p.legs.map((l) => Math.round(l.length)).sort((a, b) => a - b)).toEqual([1875, 1875, 2750]);
  });
  it("P-394: a short return beside the door keeps its length, and the core with it is not said to carry nothing", () => {
    // a lift's walls with a return of 0.20 m past its corner, each side of the door: shorter than the wall is thick
    const C = coreOf(ring(6000, 4000, [0, 0], [2200, 0], [2200, 450], [1950, 450], [1950, 250], [250, 250], [250, 1850], [1950, 1850], [1950, 1650], [2200, 1650], [2200, 2100], [0, 2100]))!;
    const d = designStructure({ ...held, cores: [C] }, { ...inputs, floors: 2 }), L = d.lateral!, p = wallFramePlan(L.walls);
    expect(L.walls).toHaveLength(5);
    for (const l of p.legs) expect(l.length, l.id).toBeGreaterThanOrEqual(300);
    expect(p.legs.filter((l) => l.length < 400)).toHaveLength(2);
    for (const c of L.cores!) expect(Number.isFinite(c.use) && c.use > 0).toBe(true);
  });
  it("legs that nobody drew as one piece are not joined", () => {
    expect(wallFramePlan(design.lateral!.walls, new Set()).corners).toHaveLength(0);
  });
  it("the core alone sways and turns as a mesh of plates does in OpenSees, within 5 %", () => {
    // OpenSees 3.x, ShellMITC4 of 0.25 m, same loads: top floor, m and radians. The model is linear: the plates were run
    // under the earthquake of R = 5, and move with the force since it is taken with 85 % of R (P-300) and of the whole
    // weight, the core's own and the grown columns' with it (P-312): 1531 kN at the base when the plates were run.
    const plates = { EQX: [0.1926737, 0, -0.0713311], EQY: [0, 0.2590854, 0], TQX: [-0.0356656, 0, 0.0221559] } as const;
    const m = coreAlone(), r = analyzeModel(m), top = m.diaphragms[m.diaphragms.length - 1].master;
    for (const p of ["EQX", "EQY", "TQX"] as const) [0, 1, 5].forEach((k, n) => {
      const ref = (plates[p][n] / ECP201.undetailed) * (design.lateral!.baseShearSeismic / 1531), got = r.byPattern[p].disp[top][k];
      if (ref) expect(Math.abs(got / ref - 1)).toBeLessThan(0.05);
      else expect(Math.abs(got)).toBeLessThan(1e-4);
    });
  });
  it("every load gives a number everywhere, and the gravity loads are all found at the base", () => {
    const r = analyzeModel(walled);
    for (const q of Object.values(r.byPattern)) for (const e of q.ends) for (const v of [...e.i, ...e.j]) expect(Number.isFinite(v)).toBe(true);
    const c = compareWithDesign(r, design);
    expect(c.beamsShear.length).toBeGreaterThan(0);
    expect(c.equilibrium).toBeCloseTo(1, 3);
  });
  it("walls and columns together carry the whole earthquake", () => {
    const r = analyzeModel(walled);
    const base = walled.members.reduce((s, m, k) => s + ((m.kind === "column" || m.kind === "wall") && m.storey === 0 ? r.byPattern.EQX.ends[k].i[1] : 0), 0);
    const push = walled.diaphragms.reduce((s, g) => s + (walled.loads.EQX.nodal.get(g.master)?.[0] ?? 0), 0);
    expect(Math.abs(Math.abs(base) / push - 1)).toBeLessThan(0.01);
  });
});
