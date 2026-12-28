// A flat slab floor as one plate on its columns, against OpenSees 3.8 (the same floors as shells of 25 cm on the columns
// over and under) and against plain statics. The sections are written here, so that a change of the design does not move
// what is compared.
import { describe, expect, it } from "vitest";
import { buildModel } from "./buildingModel";
import { designStructure } from "./design";
import { flatChecks, flatDeflection, flatGridOf, flatMoments, punchingOf, settleFlat, solveFlat, type FlatFloor, type FlatGrid } from "./flatPlate";
import { stripMoment, type RaftField } from "./raftSprings";
import { slabMap } from "./resultMaps";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, SlabDesign } from "./types";

const steps = (a: number[]) => a.reduce((s, v) => [...s, s[s.length - 1] + v], [0]);
function grid(a: number[], b: number[]): Layout {
  const xs = steps(a), ys = steps(b), nx = a.length, ny = b.length, columns = [], slabs = [], beams = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) columns.push({ id: `C${i}${j}`, xi: i, yi: j, at: { x: xs[i], y: ys[j] }, inRoom: false });
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) slabs.push({ id: `P${i}${j}`, xi: i, yi: j, xi2: i + 1, yi2: j + 1, min: { x: xs[i], y: ys[j] }, max: { x: xs[i + 1], y: ys[j + 1] }, cont: { left: i > 0, right: i < nx - 1, bottom: j > 0, top: j < ny - 1 } });
  const wall = { carriesWall: false, wallThickness: 0 };
  for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) beams.push({ id: `BX${i}${j}`, a: { x: xs[i], y: ys[j] }, b: { x: xs[i + 1], y: ys[j] }, axis: "X" as const, line: j, from: i, to: i + 1, length: a[i], ...wall, contStart: i > 0, contEnd: i < nx - 1 });
  for (let i = 0; i <= nx; i++) for (let j = 0; j < ny; j++) beams.push({ id: `BY${i}${j}`, a: { x: xs[i], y: ys[j] }, b: { x: xs[i], y: ys[j + 1] }, axis: "Y" as const, line: i, from: j, to: j + 1, length: b[j], ...wall, contStart: j > 0, contEnd: j < ny - 1 });
  return { grid: { x: xs.map((pos, i) => ({ id: `${i + 1}`, axis: "X" as const, pos })), y: ys.map((pos, i) => ({ id: "ABCD"[i], axis: "Y" as const, pos })) }, inside: a.map(() => b.map(() => true)), columns, beams, slabs, warnings: [] } as unknown as Layout;
}
const inputs = { ...TEST_INPUTS, system: "flat" as const, floors: 4, liveLoad: 3 };
const ok = (f: ReturnType<typeof solveFlat>): FlatFloor => { if ("why" in f) throw new Error(f.why); return f; };
const E = 22e6;

/** three bays each way of a × b on columns 3 m over and under: sections by size, OpenSees's column loads (kN) and strip moments (kN·m/m: column strip top, bottom, middle strip top, bottom) */
const FLOORS: { a: number; b: number; t: number; q: number; beams: Record<string, string>; columns: Record<string, string>; loads: Record<string, number>; strips: Record<string, [number, number, number, number]> }[] = [
  {
    a: 6000, b: 6000, t: 190, q: 13.921604938271605,
    beams: {"250x500":"BX00 BX10 BX20 BX03 BX13 BX23 BY00 BY01 BY02 BY30 BY31 BY32"},
    columns: {"500x400":"C00 C03 C30 C33","500x350":"C01 C02 C10 C13 C20 C23 C31 C32","850x300":"C11 C12 C21 C22"},
    loads: { C00: 121, C10: 249, C01: 257, C11: 550 },
    strips: { P00: [65.1, 23, 11.1, 23.9], P10: [64.3, 31.6, 16.9, 28.2], P01: [60.4, 28.7, 12.2, 24.7], P11: [59.1, 22.4, 17.2, 16.2] },
  },
  {
    a: 5000, b: 7000, t: 220, q: 14.913866666666667,
    beams: {"250x500":"BX00 BX10 BX20 BX03 BX13 BX23 BY01 BY31","250x600":"BY00 BY02 BY30 BY32"},
    columns: {"500x400":"C00 C03 C10 C13 C20 C23 C30 C33","500x300":"C01 C02 C31 C32","900x300":"C11 C12 C21 C22"},
    loads: { C00: 127, C10: 257, C01: 268, C11: 573 },
    strips: { P00: [85.9, 29.2, 25.2, 30.4], P10: [85.8, 41.4, 37.1, 39.8], P01: [78.2, 24.7, 25.3, 22], P11: [77.4, 30, 37, 27.2] },
  },
];
const bars = { count: 0, dia: 0, label: "", area: 1000 };
function floorOf(f: (typeof FLOORS)[number]): FlatGrid {
  const lay = grid([f.a, f.a, f.a], [f.b, f.b, f.b]), size = (of: Record<string, string>) => new Map(Object.entries(of).flatMap(([s, ids]) => ids.split(" ").map((id) => [id, s.split("x").map(Number)] as const)));
  const beams = size(f.beams), columns = size(f.columns), slab = { kind: "flat", strips: { csTop: bars, csBot: bars, msTop: bars, msBot: bars } } as unknown as SlabDesign;
  return {
    panels: lay.slabs.map((panel) => ({ panel, slab: { ...slab, id: panel.id }, q: f.q })),
    columns: lay.columns.map((c) => { const [w, d] = columns.get(c.id)!, k = (2 * 4 * E) / 3 / 12e12; return { id: c.id, at: c.at, w, d, kx: k * d * w ** 3, ky: k * w * d ** 3 }; }),
    beams: lay.beams.filter((b) => beams.has(b.id)).map((b) => { const [w, h] = beams.get(b.id)!, own = (1.4 * 25 * w * (h - f.t)) / 1e6; return { a: b.a, b: b.b, w, h, built: true, on: [{ a: 0, b: b.length / 1000, wa: own, wb: own }] }; }),
    drops: [], openings: [], t: f.t, E,
  };
}

describe("a flat slab floor as one plate", () => {
  it("its column loads and its strips' moments are OpenSees's", () => {
    for (const f of FLOORS) {
      const g = floorOf(f), r = ok(solveFlat(g)), checks = flatChecks(g, r, inputs);
      expect(r.equilibrium).toBeCloseTo(1, 6);
      for (const [id, v] of Object.entries(f.loads)) expect(Math.abs(r.reactions.get(id)! / v - 1), id).toBeLessThan(0.065);
      for (const [id, m] of Object.entries(f.strips)) {
        const own = checks.filter((c) => c.panel === id), most = (["csTop", "csBot", "msTop", "msBot"] as const).map((k) => Math.max(...own.map((c) => c[k])));
        // (a middle strip's small top moment is a difference of large ones: within 1.5 kN·m/m)
        most.forEach((v, k) => expect(Math.abs(v - m[k]), `${id} ${k}`).toBeLessThan(Math.max(0.085 * m[k], 1.5)));
      }
    }
  });

  it("the moments of an inner panel add up to w ln² / 8, and a finer mesh gives the same", () => {
    const f = FLOORS[0], g = floorOf(f), c = g.columns.find((k) => k.id === "C11")!, face: number[] = [];
    for (const fine of [1, 2]) {
      const r = ok(solveFlat(g, undefined, fine)), field = { xs: r.xs, ys: r.ys, ...flatMoments(r) } as RaftField;
      for (const [dir, size] of [["X", c.w], ["Y", c.d]] as const) {
        const m = (s: number) => stripMoment(field, dir, s, 1.5 * f.a, f.a / 2)!, ends = (m(f.a + size / 2) + m(2 * f.a - size / 2)) / 2;
        expect((m(1.5 * f.a) - ends) / ((f.q * (f.a - size) ** 2) / 8e6)).toBeCloseTo(1, 1);
        face.push(ends);
      }
    }
    expect(face[2] / face[0]).toBeCloseTo(1, 1);
    expect(face[3] / face[1]).toBeCloseTo(1, 1);
  });

  it("the long-term deflection is several times the elastic one, and a slab too thin for its span is over the limit", () => {
    const f = FLOORS[0], live = 3, dead = 7.5;
    const at = (t: number) => (k: Partial<Record<string, number>>): FlatGrid => { const g = floorOf({ ...f, t }); return { ...g, panels: g.panels.map((p) => ({ ...p, q: dead * (k.DEAD ?? 0) + live * (k.LIVE ?? 0) })) }; };
    const elastic = Math.max(...ok(solveFlat(at(f.t)({ DEAD: 1, LIVE: 1 }))).result.w), sag = flatDeflection(at(f.t), inputs, true), thin = flatDeflection(at(110), inputs, true);
    if ("why" in sag || "why" in thin) throw new Error("not solved");
    const worst = Math.max(...sag.map((s) => s.total));
    expect(worst).toBeGreaterThan(2.5 * elastic);
    expect(worst).toBeLessThan(8 * elastic);
    expect(sag.every((s) => s.ok)).toBe(true);
    expect(thin.some((s) => !s.ok)).toBe(true);
  });

  it("P-202: a wall inside a flat slab floor is in the building's model once", () => {
    const bare = grid([4000, 4000, 4000], [4000, 4000, 4000]), walls = { ...bare, beams: bare.beams.map((b) => (b.id === "BX11" ? { ...b, carriesWall: true, wallThickness: 250 } : b)) };
    const loadOf = (lay: Layout) => {
      const r = designStructure(lay, inputs), m = buildModel(lay, r, inputs);
      return { r, load: ok(solveFlat(flatGridOf(m, inputs, 1, { DEAD: 1, SDL: 1 }, r.punching))).load };
    };
    const a = loadOf(bare), b = loadOf(walls), t = b.r.slabThickness;
    expect(b.r.slabThickness).toBe(a.r.slabThickness);
    expect([...a.r.punching!, ...b.r.punching!].some((p) => p.drop)).toBe(false); // (their weight is on the floor too)
    const wall = 0.25 * (inputs.floorHeight / 1000 - t / 1000) * 4 * inputs.wallUnitWeight;
    expect((b.load - a.load) / wall).toBeGreaterThan(0.9);
    expect((b.load - a.load) / wall).toBeLessThan(1.1);
  }, 30000);

  it("P-203: what the plate asks beyond the strips is given back to the design, and named if it cannot help", () => {
    const lay = grid([5000, 5000, 5000], [5000, 5000, 5000]), asked: DesignInputs[] = [];
    const weak = (always: boolean) => (i: DesignInputs) => {
      asked.push(i);
      const r = designStructure(lay, i);
      return i.flatNeeds && !always ? r : { ...r, slabs: r.slabs.map((s) => (s.id === "P11" ? { ...s, strips: { ...s.strips!, csTop: { ...s.strips!.csTop, area: 100 } } } : s)) };
    };
    const good = settleFlat(lay, inputs, weak(false)), need = asked[1].flatNeeds!.strips.P11.csTop;
    expect(asked).toHaveLength(2);
    expect(good.slabs.find((s) => s.id === "P11")!.strips!.csTop.area).toBeGreaterThanOrEqual(need * 0.995);
    expect(good.warnings.some((w) => w.startsWith("flat-analysis"))).toBe(false);
    expect(settleFlat(lay, inputs, weak(true)).warnings.find((w) => w.startsWith("flat-analysis:"))).toContain("P11");
  }, 60000);

  it("P-203, P-204: an uneven floor ends with enough steel, enough depth and its inner columns checked for the plate's load", () => {
    const lay = grid([3000, 7000, 4000], [6500, 3500, 6000]), r = designStructure(lay, inputs), m = buildModel(lay, r, inputs);
    for (const top of [0, m.storeys.length - 1]) {
      const rows = punchingOf(r, m.storeys[top].kind), at = (k: Parameters<typeof flatGridOf>[3]) => flatGridOf(m, inputs, top, k, rows), g = at(m.combos[0].factors), f = ok(solveFlat(g));
      expect(Math.max(...flatChecks(g, f, inputs).map((c) => c.use))).toBeLessThanOrEqual(1.005);
      for (const p of rows.filter((q) => q.kind === "interior")) expect(f.reactions.get(p.id)! / p.v, p.id).toBeLessThanOrEqual(1.011);
      const sag = flatDeflection(at, inputs, false);
      if ("why" in sag) throw new Error(sag.why);
      expect(sag.every((s) => s.ok)).toBe(true);
    }
    // its map: the whole floor, and nothing over a column's own section
    const map = slabMap(m, inputs, 1, m.combos[0].factors, [], r.punching), c = m.members.find((q) => q.kind === "column" && q.ref === "C11" && q.storey === 1)!;
    expect(map.flat).toBe(true);
    expect(map.panels.every((p) => p.range.mx)).toBe(true);
    const inside = map.tris.some((t) => { const x = t.reduce((s, n) => s + map.nodes[n].x, 0) / 3, y = t.reduce((s, n) => s + map.nodes[n].y, 0) / 3; return Math.abs(x - 3000) < c.b / 2 - 1 && Math.abs(y - 6500) < c.h / 2 - 1; });
    expect(inside).toBe(false);
  }, 60000);

  it("P-205: a floor with a sloped side is not analysed, and says why", () => {
    const g = floorOf(FLOORS[0]), p = g.panels[0].panel;
    p.irregular = true; p.poly = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 6000 }, { x: 2000, y: 6000 }];
    expect(solveFlat(g)).toEqual({ why: "outline" });
  });
});
