// The result maps against closed-form answers: S. Timoshenko & S. Woinowsky-Krieger, Theory of Plates and Shells, tables 8 and 35.
import { describe, expect, it } from "vitest";
import type { BuildingModel } from "./buildingModel";
import { concreteE } from "./codes/active";
import { designRaft } from "./footings";
import { extremes, mapBands, mapLevels, raftMap, sampleAt, slabMap, SOILS, type ResultMap } from "./resultMaps";
import { TEST_INPUTS } from "./testInputs";
import type { DesignResult, Layout, SlabPanel } from "./types";

const NONE = { left: false, right: false, bottom: false, top: false }, ALL = { left: true, right: true, bottom: true, top: true };
const panel = (id: string, x0: number, y0: number, x1: number, y1: number, cont: Partial<SlabPanel["cont"]> = {}, more: Partial<SlabPanel> = {}): SlabPanel => ({ id, xi: 0, yi: 0, xi2: 1, yi2: 1, min: { x: x0, y: y0 }, max: { x: x1, y: y1 }, cont: { ...NONE, ...cont }, ...more });
/** 10 kN/m² on slabs 200 thick */
const model = (panels: SlabPanel[], kind?: "solid" | "ribbed" | "flat") => ({ storeys: [{ slabThickness: 200 }], panels: panels.map((p) => ({ storey: 0, panel: p, dead: 5, sdl: 2, live: 3, mode: "two-way", slab: { id: p.id, thickness: 200, kind } })) }) as unknown as BuildingModel;
const ONE = { DEAD: 1, SDL: 1, LIVE: 1 }, q = 10;
const D = (concreteE(TEST_INPUTS.fcu) * 1000 * 0.2 ** 3) / (12 * (1 - 0.04));
const off = (a: number, b: number) => Math.abs(a / b - 1);
const at = (m: ResultMap, x: number, y: number) => sampleAt(m, { x, y })!.values;

describe("the slabs' map", () => {
  it("a square simply supported slab: Navier's deflection and moments", () => {
    const m = slabMap(model([panel("S1", 0, 0, 5000, 5000)]), TEST_INPUTS, 0, ONE), c = at(m, 2500, 2500);
    expect(off(c.w!, ((0.00406 * q * 5 ** 4) / D) * 1000)).toBeLessThan(0.03);
    // 0.0479 for ν = 0.3 is 0.0442 for ν = 0.2
    expect(off(c.mx!, 0.0442 * q * 25)).toBeLessThan(0.04);
    expect(off(c.my!, 0.0442 * q * 25)).toBeLessThan(0.04);
    expect(m.equilibrium).toBeCloseTo(1, 6);
  });
  it("a square slab fixed all round: the hogging at the middle of its sides is read at the side", () => {
    const m = slabMap(model([panel("S1", 0, 0, 5000, 5000, ALL)]), TEST_INPUTS, 0, ONE);
    expect(off(at(m, 0, 2500).mx!, -0.0513 * q * 25)).toBeLessThan(0.05);
    expect(off(at(m, 2500, 5000).my!, -0.0513 * q * 25)).toBeLessThan(0.05);
    expect(off(at(m, 2500, 2500).w!, ((0.001265 * q * 5 ** 4) / D) * 1000)).toBeLessThan(0.05);
  });
  it("two long bays run on over the beam between them: qL²/8 over it, 9qL²/128 in the bays", () => {
    const m = slabMap(model([panel("S1", 0, 0, 4000, 20000, { right: true }), panel("S2", 4000, 0, 8000, 20000, { left: true })]), TEST_INPUTS, 0, ONE);
    expect(off(at(m, 4000, 10000).mx!, (-q * 16) / 8)).toBeLessThan(0.03);
    expect(off(at(m, 1500, 10000).mx!, (9 * q * 16) / 128)).toBeLessThan(0.03);
    expect(at(m, 4000, 10000).w!).toBeCloseTo(0, 6);
  });
  it("an outline of its own gives what the grid gives: the same square, as a polygon", () => {
    const poly = [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 5000 }, { x: 0, y: 5000 }];
    const m = slabMap(model([panel("S1", 0, 0, 5000, 5000, ALL, { poly, irregular: true, edgeCont: [true, true, true, true], edgeFree: [false, false, false, false] })]), TEST_INPUTS, 0, ONE);
    expect(m.panels).toHaveLength(1);
    // the rectangle with no free side is solved on the grid; an L is not
    const L = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 3000 }, { x: 3000, y: 3000 }, { x: 3000, y: 6000 }, { x: 0, y: 6000 }];
    const l = slabMap(model([panel("S1", 0, 0, 6000, 6000, {}, { poly: L, irregular: true, edgeCont: L.map(() => false) })]), TEST_INPUTS, 0, ONE);
    expect(l.tris.length).toBeGreaterThan(100);
    expect(sampleAt(l, { x: 5000, y: 5000 })).toBeNull();
    expect(l.equilibrium).toBeCloseTo(1, 3);
  });
  it("a sloped fixed side: the moment across it is on the map there", () => {
    // the square turned 45°: the hogging across its sides is 0.0513 qa², whichever way it lies
    const h = 5000 / Math.SQRT2, poly = [{ x: 0, y: -h }, { x: h, y: 0 }, { x: 0, y: h }, { x: -h, y: 0 }];
    const m = slabMap(model([panel("S1", -h, -h, h, h, {}, { poly, irregular: true, edgeCont: [true, true, true, true] })]), TEST_INPUTS, 0, ONE);
    const v = at(m, h / 2 - 1, h / 2 - 1), across = (v.mx! + v.my!) / 2 + v.mxy!;
    expect(off(across, -0.0513 * q * 25)).toBeLessThan(0.08);
  });
  it("each panel's load is its patterns times their factors", () => {
    const m = slabMap(model([panel("S1", 0, 0, 5000, 5000)]), TEST_INPUTS, 0, { DEAD: 1.4, SDL: 1.4, LIVE: 1.6 });
    expect(m.panels[0].load).toBeCloseTo(1.4 * 7 + 1.6 * 3, 9);
  });
  it("ribbed and flat slabs are left out, and named; so is a slab whose outline is not known", () => {
    for (const kind of ["ribbed", "flat"] as const) expect(slabMap(model([panel("S1", 0, 0, 5000, 5000)], kind), TEST_INPUTS, 0, ONE)).toMatchObject({ tris: [], skipped: [{ id: "S1", why: kind }] });
    expect(slabMap(model([panel("S1", 0, 0, 5000, 5000, {}, { irregular: true })]), TEST_INPUTS, 0, ONE).skipped).toEqual([{ id: "S1", why: "outline" }]);
  });
  it("a well leaves the slab free at its edge, a lift's walls hold it", () => {
    const well = (kind: "well" | "shaft") => slabMap(model([panel("S1", 0, 0, 6000, 6000)]), TEST_INPUTS, 0, ONE, [{ at: { x: 3000, y: 3000 }, w: 1500, h: 1500, kind }]);
    expect(sampleAt(well("well"), { x: 3000, y: 3000 })).toBeNull();
    expect(at(well("well"), 2250, 3000).w!).toBeGreaterThan(1);
    expect(at(well("shaft"), 2250, 3000).w!).toBeCloseTo(0, 6);
  });
});

describe("the colours", () => {
  const m = slabMap(model([panel("S1", 0, 0, 5000, 5000, ALL)]), TEST_INPUTS, 0, ONE);
  const area = (p: { x: number; y: number }[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2e6;
  it("the levels are even, hold every value, and pass by zero where the result has two signs", () => {
    for (const k of ["w", "mx", "my", "mxy"] as const) {
      const l = mapLevels(m, k), e = extremes(m, k)!;
      expect(l[0]).toBeLessThanOrEqual(e.min + 1e-6);
      expect(l[l.length - 1]).toBeGreaterThanOrEqual(e.max - 1e-6);
      expect(l).toContain(0);
      expect(l.length).toBeLessThanOrEqual(11);
    }
  });
  it("the pieces cover the slab once", () => {
    for (const k of ["w", "mx", "mxy"] as const) expect(mapBands(m, k, mapLevels(m, k)).reduce((s, b) => s + area(b.pts), 0)).toBeCloseTo(25, 6);
  });
});

describe("the raft's map", () => {
  const xs = [0, 5000, 10000], ys = [0, 5000, 10000];
  const columns = xs.flatMap((x, i) => ys.map((y, j) => ({ id: `C${i * 3 + j + 1}`, at: { x, y }, xi: i, yi: j })));
  const layout = { grid: { x: xs.map((pos, i) => ({ id: `${i}`, pos })), y: ys.map((pos, i) => ({ id: `${i}`, pos })) }, inside: [[true, true], [true, true]], columns, beams: [], slabs: [], warnings: [] } as unknown as Layout;
  const design = { columns: columns.map((c) => ({ id: c.id, b: 400, t: 600, pu: 2500 })), slabs: [], beams: [], warnings: [] } as unknown as DesignResult;
  const raft = designRaft(layout, design, TEST_INPUTS);
  it("shows the pressure the foundation's card gives, on the soil that gives it", () => {
    const peak = Math.max(...SOILS.map((s) => extremes(raftMap(raft, s)!, "q")!.max));
    expect(off(peak, raft.springs!.qPeak)).toBeLessThan(0.001);
  });
  it("bends most under a column, with tension at the bottom, and no less than its design strip there", () => {
    const m = raftMap(raft, 0.5)!, e = extremes(m, "mx")!;
    expect(columns.some((c) => Math.abs(c.at.x - e.maxAt.x) <= 1000 && Math.abs(c.at.y - e.maxAt.y) <= 1000)).toBe(true);
    expect(e.max).toBeGreaterThan(raft.springs!.under * 0.8);
  });
  it("a raft read back from a file has no map, and nothing fails", () => {
    expect(raftMap(JSON.parse(JSON.stringify(raft)), 1)).toBeNull();
  });
});
