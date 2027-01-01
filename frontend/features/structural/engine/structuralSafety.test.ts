// Four places where a part was called sound and was not (audit of January 2027: AN-01, AN-02, AN-03, DS-02), each held
// to statics worked out here.
import { describe, expect, it } from "vitest";
import { analyzeModel, buildModel } from "./buildingModel";
import { designCantilever, type Cantilever } from "./cantilevers";
import { swayUseSafe } from "./columnSway";
import { cantileverDeflection } from "./deflection";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { faceForces, forStrength, strengthPressure, strengthShare } from "./footingQuake";
import { designFootings, load } from "./footings";
import { proposeLayout } from "./layout";
import { independentChecks } from "./quality/independent";
import { designMinaret } from "./special/minaret";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const walls = [0, 5000, 10000, 15000, 20000].map((x) => wall(x, 0, x, 15000)).concat([0, 5000, 10000, 15000].map((y) => wall(0, y, 20000, y)));
const edges: Segment[] = walls.map((w) => ({ a: w.a, b: w.b, layer: "WALL" }));
const make = (more: Partial<DesignInputs>) => {
  const inputs = { ...TEST_INPUTS, buildingType: "residential", floors: 5, seismicZone: "3", soilBearing: 250, ...more } as DesignInputs, layout = proposeLayout(walls, [], inputs, { edges });
  return { inputs, layout, design: designStructure(layout, inputs) };
};

describe("AN-03: foundations are designed for the earthquake at 60 % of the building's R (ECP 201-2011, 8-8-2-6, p. 152)", () => {
  it("the earthquake's forces ÷ 0.6, the wind's as they are", () => {
    expect(strengthShare({ baseShearSeismic: 1000, baseShearWind: { x: 100, y: 200 } })).toBeCloseTo(1 / 0.6, 9);
    expect(strengthShare({ baseShearSeismic: 0, baseShearWind: { x: 100, y: 200 } })).toBe(1);
    expect(strengthShare({ baseShearSeismic: 100, baseShearWind: { x: 500, y: 200 } })).toBe(1); // raised or not, the wind is the larger
    expect(forStrength({ mL: 60, mB: 30, n: 12, storey: 3, up: 1 / 0.6 })).toMatchObject({ mL: 100, mB: 50, n: 20 });
    expect(strengthPressure({ L: 3000, B: 2000 }, 0, { mL: 0, mB: 0, n: 600, storey: 3 })).toBeCloseTo(100, 6); // 600 kN on 6 m²
  });

  it("a footing that rocks on its edge is pressed by the soil's strength and no more", () => {
    // 300 kN at e = 2 m on 3 × 2 m: outside it. Soil 100 allowed, 300 at failure: a strip 300/(2 × 300) = 0.5 m at the edge
    const f = faceForces(300, 600, 3, 2, 1.2, 0.4, 100);
    expect(f.m).toBeCloseTo(300 * 0.5 * (1.2 - 0.25), 9); // 142.5 kN·m a metre
    expect(f.v).toBeCloseTo(300 * 0.5, 9);
    expect(faceForces(300, 60, 3, 2, 1.2, 0.4, 100)).toEqual(faceForces(300, 60, 3, 2, 1.2, 0.4)); // well inside: as before
  });

  it("the steel of every isolated footing carries the soil's push under the raised moment, and would not with the old one", () => {
    const m = make({}), set = designFootings(m.layout, m.design, m.inputs, () => "X", { keepIsolated: true });
    const of = new Map(m.design.columns.map((c) => [c.id, c])), moments = new Map(m.design.lateral!.columnMoments.map((k) => [k.id, k]));
    let asked = 0, short = 0;
    for (const f of set.footings) {
      const c = of.get(f.id), k = moments.get(f.id);
      if (!c || !k || !f.type.startsWith("F")) continue;
      const L = f.L / 1000, B = f.B / 1000, reach = (L - c.t / 1000) / 2, bars = (/(\d+)Φ(\d+)/.exec(f.meshL.label) ?? []).map(Number), as = (bars[1] * Math.PI * bars[2] ** 2) / 4;
      const T = (as * m.inputs.fy) / 1.15, a = T / (((0.67 * m.inputs.fcu) / 1.5) * 1000), carries = (T * (f.h - 70 - a / 2)) / 1e6;
      // the trapezoid of pressure from the edge to the column's face, per metre of width
      const needs = (share: number) => {
        const M = (c.t >= c.b ? k.strong : k.weak) * share, N = 0.8 * load(c), e = M / N; // 0.8: no more than the load present with the earthquake
        if (e > L / 6) return 0; // a part lifts: the code's own routine, not this one
        const edge = (N / (L * B)) * (1 + (6 * e) / L), fall = ((12 * e * N) / (L * B)) / (L * L);
        return (edge * reach * reach) / 2 - (fall * reach ** 3) / 6;
      };
      asked++;
      expect(carries, `${f.id}: ${f.meshL.label}`).toBeGreaterThanOrEqual(needs(1 / 0.6) * 0.99);
      if (needs(1 / 0.6) > needs(1) * 1.02) short++;
    }
    expect(asked).toBeGreaterThan(5);
    expect(short).toBeGreaterThan(0);
  });
});

describe("AN-02: a minaret's raft", () => {
  // the six of the audit: height, diameter, wall, Cs, soil
  it.each([[30, 3000, 250, 0.21, 150], [30, 3000, 250, 0.15, 200], [30, 3000, 250, 0.3, 200], [40, 3500, 300, 0.2, 250], [40, 3500, 300, 0.3, 300], [20, 2000, 200, 0.25, 200]])(
    "%d m, %d mm, %d mm, %d g on %d kN/m²: at least half of it on the soil, which carries it, and 1.5 against overturning", (height, diameter, wallT, cs, soilBearing) => {
      const r = designMinaret({ height, diameter, wall: wallT, topWeight: 100, windSpeed: 30, cs, soilBearing, fcu: 30, fy: 400 }), { B, t } = r.foundation;
      const P = r.weight + B * B * (t / 1000) * 25, M = Math.max(r.wind.moment, r.quake.moment / 1.4), e = M / P, touching = Math.min(B, 3 * (B / 2 - e));
      const q = e <= B / 6 ? (P / (B * B)) * (1 + (6 * e) / B) : (2 * P) / (B * touching);
      expect(touching / B).toBeGreaterThanOrEqual(0.499);
      expect(q).toBeLessThanOrEqual((4 / 3) * soilBearing * 1.005);
      expect((P * B) / 2 / M).toBeGreaterThanOrEqual(1.495);
      expect(Math.abs(q - r.foundation.qmax)).toBeLessThan(2);
      expect(r.foundation.bars).toMatch(/Φ/);
      expect(r.notes).not.toContain("minaret-raft");
    });
});

describe("DS-02: a balcony's tip", () => {
  const balcony = (projection: number, wallOn: boolean) => ({ id: "K1", beamId: "B1", side: "+X", min: { x: 0, y: 0 }, max: { x: projection, y: 4000 }, projection, length: 4000, ...(wallOn ? { wall: { t: 250, h: 3000 } } : {}) }) as unknown as Cantilever;
  it("uncracked, by hand: w L⁴ / 8EI + P L³ / 3EI", () => {
    // 1 m strip 400 thick, 1.5 m out, 12 kN/m and 5 kN at the tip: M = 21 kN·m, far from cracking. E = 4400 √25 = 22 000 N/mm², I = 5.333e9 mm⁴
    const EI = (22_000 * (1000 * 400 ** 3) / 12) / 1e9, short = ((12 * 1.5 ** 4) / (8 * EI) + (5 * 1.5 ** 3) / (3 * EI)) * 1000;
    const d = cantileverDeflection({ b: 1000, h: 400, d: 370, as: 2000, L: 1500, wd: 12, wl: 0, p: 5, fcu: 25, brittle: true });
    expect(d.total).toBeCloseTo(3 * short, 6); // and twice as much again in time
    expect(d.allowed).toBeCloseTo(1500 / 450, 9); // ECP 203 Eq. 4-75
  });
  it("with the façade's wall on its tip it is made thick enough for the code's limit, or is not called sound", () => {
    for (const projection of [1200, 1500, 2000, 2500]) {
      const d = designCantilever(balcony(projection, true), 140, TEST_INPUTS as DesignInputs);
      expect(d.deflection!.allowed).toBeCloseTo(projection / 450, 1);
      expect(d.ok).toBe(d.deflection!.total <= d.deflection!.allowed + 0.06);
      expect(d.t).toBeGreaterThan(140);
    }
  });
  it("an ordinary balcony keeps the thickness of the code's ratio", () => {
    expect(designCantilever(balcony(1500, false), 140, TEST_INPUTS as DesignInputs).t).toBe(150);
  });
});

describe("AN-01: columns through a basement", () => {
  const m = make({ basement: { height: 3000, groundLive: 2, water: false } } as never), model = buildModel(m.layout, m.design, m.inputs), res = analyzeModel(model);
  it("the basement's walls hold the ground floor's slab: it does not sway, and the building's shear reaches them and the ground", () => {
    const gi = model.storeys.findIndex((s) => s.kind === "ground"), eq = res.byPattern.EQX;
    expect(gi).toBe(0);
    for (const s of model.diaphragms[gi].slaves) expect(Math.abs(eq.disp[s][0])).toBeLessThan(1e-5);
    const pushed = [...model.loads.EQX.nodal.values()].reduce((s, v) => s + v[0], 0), held = eq.reactions.reduce((s, r) => s + r[0], 0);
    expect(pushed).toBeGreaterThan(0);
    expect(Math.abs(held / pushed + 1)).toBeLessThan(0.01);
  });
  it("the forces of the basement storey are among those the lowest columns are designed for, and their bars carry them", () => {
    const cases = m.design.lateral!.columnCases!;
    const member = (id: string, storey: number) => model.members.findIndex((q) => q.kind === "column" && q.ref === id && q.storey === storey);
    for (const c of m.design.columns) {
      const k = member(c.id, 0), least = -res.combine({ DEAD: 1, SDL: 1 }).ends[k].i[0];
      expect(k).toBeGreaterThanOrEqual(0);
      // the basement's column carries a floor more: the largest load of the list is its own
      expect(Math.max(...cases[c.id][0].map((q) => q.n))).toBeGreaterThan(Math.max(...cases[c.id][1].map((q) => q.n)));
      expect(Number.isFinite(least)).toBe(true);
      for (const q of cases[c.id][0]) expect(swayUseSafe(c.b, c.t, c.bars.area, q, m.inputs.fcu, m.inputs.fy), c.id).toBeLessThanOrEqual(1.07);
    }
    const set = buildDrawingSet(m.layout, m.design, walls, m.inputs, { project: "t", date: "-" });
    expect(independentChecks({ layout: m.layout, design: m.design, inputs: m.inputs, set }).find((c) => c.id === "an-column-sway")!.verdict).toBe("pass");
  });
});
