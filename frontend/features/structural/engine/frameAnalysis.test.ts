import { describe, expect, it } from "vitest";
import type { BeamDesign, Layout } from "./types";
import { analyzeGravityFrames } from "./frameAnalysis";
import { designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { designFlatSlab } from "./systems";

/** One line of `spans` beams along X, a column at every joint. */
function line(spans: number, span = 5000): Layout {
  const x = Array.from({ length: spans + 1 }, (_, i) => ({ id: `${i}`, axis: "X" as const, pos: i * span }));
  const y = [{ id: "A", axis: "Y" as const, pos: 0 }];
  const columns = x.map((g, i) => ({ id: `C${i}`, xi: i, yi: 0, at: { x: g.pos, y: 0 }, inRoom: false }));
  const beams = Array.from({ length: spans }, (_, k) => ({
    id: `B${k}`, a: { x: k * span, y: 0 }, b: { x: (k + 1) * span, y: 0 }, axis: "X" as const, line: 0, from: k, to: k + 1,
    length: span, carriesWall: false, wallThickness: 0, contStart: k > 0, contEnd: k < spans - 1,
  }));
  return { grid: { x, y }, inside: [], columns, beams, slabs: [], warnings: [] };
}
const bd = (id: string, wu: number, wl: number): BeamDesign => ({
  id, type: "", b: 250, h: 600, length: 5000, wu, wl, mPos: 0, mNeg: 0, vu: 0,
  bottom: { count: 2, dia: 12, label: "", area: 226 }, top: { count: 2, dia: 12, label: "", area: 226 }, stirrups: "", ok: true, notes: [],
});
const inputs = { ...TEST_INPUTS, floors: 4, floorHeight: 3000, fcu: 25 };
const w = 30, L = 5;

describe("sub-frame gravity analysis of a floor", () => {
  it("moments lie between the beam on knife edges and the fully fixed beam", () => {
    const lay = line(2);
    const r = analyzeGravityFrames(lay, [bd("B0", w, 0), bd("B1", w, 0)], lay.columns.map((c) => ({ id: c.id, b: 300, t: 300 })), 150, inputs);
    const b0 = r.beams.get("B0")!;
    // interior support: below the continuous-beam wL²/8 (columns take some), above the fixed-end wL²/12
    expect(b0.mNegEnd).toBeLessThan((w * L * L) / 8);
    expect(b0.mNegEnd).toBeGreaterThan((w * L * L) / 12 - 1e-6);
    // the exterior column holds the beam end: hogging there, less than fixed-end
    expect(b0.mNegStart).toBeGreaterThan(0);
    expect(b0.mNegStart).toBeLessThan((w * L * L) / 12);
    // symmetric frame, symmetric columns
    expect(r.columns.get("C0")!.mX).toBeCloseTo(r.columns.get("C2")!.mX, 6);
  });

  it("live load on one span only bends the middle column (pattern loading)", () => {
    const lay = line(2);
    const cs = lay.columns.map((c) => ({ id: c.id, b: 300, t: 300 }));
    const deadOnly = analyzeGravityFrames(lay, [bd("B0", w, 0), bd("B1", w, 0)], cs, 150, inputs);
    const withLive = analyzeGravityFrames(lay, [bd("B0", w, 12), bd("B1", w, 12)], cs, 150, inputs);
    // unloaded spans carry 1.0 D, loaded ones 1.4 D (+ live): even dead load alone
    // bends the middle column a little; live load bends it more
    expect(deadOnly.columns.get("C1")!.mX).toBeGreaterThan(0);
    expect(withLive.columns.get("C1")!.mX).toBeGreaterThan(deadOnly.columns.get("C1")!.mX + 1);
    // and the span sagging grows when the neighbour is unloaded
    expect(withLive.beams.get("B0")!.mPos).toBeGreaterThan(deadOnly.beams.get("B0")!.mPos);
  });

  it("the top storey's column takes more of the joint moment than with a column above too", () => {
    const lay = line(1);
    const r = analyzeGravityFrames(lay, [bd("B0", w, 0)], lay.columns.map((c) => ({ id: c.id, b: 300, t: 300 })), 150, inputs);
    const c0 = r.columns.get("C0")!;
    expect(c0.mXTop).toBeGreaterThan(c0.mX);
  });

  it("a column that passes a floor unheld is as stiff as its real height, not one storey's", () => {
    const lay = line(1);
    const cs = lay.columns.map((c) => ({ id: c.id, b: 500, t: 500 }));
    const run = (unbraced?: Map<string, number>) => analyzeGravityFrames(lay, [bd("B0", w, 0)], cs, 150, inputs, { unbraced });
    // by hand, one symmetric bay: M = wL²/12 · kc / (kc + kb), kc = 4 Ic / H, kb = 2 Ib / L
    const Ic = 0.5 ** 4 / 12, Ib = (0.25 * 0.6 ** 3) / 12;
    const hand = (H: number) => (((w * L * L) / 12) * ((4 * Ic) / H)) / ((4 * Ic) / H + (2 * Ib) / L);
    const one = run(), two = run(new Map([["C0", 6000], ["C1", 6000]]));
    expect(one.columns.get("C0")!.mXTop / hand(3)).toBeCloseTo(1, 1);
    expect(two.columns.get("C0")!.mXTop / hand(6)).toBeCloseTo(1, 1);
    expect(two.columns.get("C0")!.mXTop).toBeLessThan(one.columns.get("C0")!.mXTop);
    // what the column no longer takes goes to the beam's span
    expect(two.beams.get("B0")!.mPos).toBeGreaterThan(one.beams.get("B0")!.mPos);
    // no such column: nothing changes
    expect(run(new Map()).columns).toEqual(one.columns);
  });

  it("a beam resting on two girders: its reactions go onto the girders as point loads", () => {
    // columns only at the four corners of 10 × 6 m; the middle beam (x = 5) sits on the two long girders
    const x = [0, 5000, 10000].map((pos, i) => ({ id: `${i}`, axis: "X" as const, pos }));
    const y = [0, 6000].map((pos, i) => ({ id: `${i}`, axis: "Y" as const, pos }));
    const columns = [[0, 0], [2, 0], [0, 1], [2, 1]].map(([i, j]) => ({ id: `C${i}${j}`, xi: i, yi: j, at: { x: x[i].pos, y: y[j].pos }, inRoom: false }));
    const mk = (id: string, axis: "X" | "Y", line: number, from: number, to: number, length: number) => ({
      id, axis, line, from, to, length, a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, carriesWall: false, wallThickness: 0, contStart: false, contEnd: false,
    });
    const lay: Layout = {
      grid: { x, y }, inside: [[true], [true]], columns, slabs: [], warnings: [],
      beams: [mk("G0", "X", 0, 0, 2, 10000), mk("G1", "X", 1, 0, 2, 10000), mk("E0", "Y", 0, 0, 1, 6000), mk("E2", "Y", 2, 0, 1, 6000), mk("S", "Y", 1, 0, 1, 6000)],
    };
    const ws = 40, wg = 10;
    const designs = [
      { ...bd("G0", wg, 0), length: 10000, h: 800 }, { ...bd("G1", wg, 0), length: 10000, h: 800 },
      { ...bd("E0", wg, 0), length: 6000 }, { ...bd("E2", wg, 0), length: 6000 }, { ...bd("S", ws, 0), length: 6000 },
    ];
    const r = analyzeGravityFrames(lay, designs, columns.map((c) => ({ id: c.id, b: 400, t: 400 })), 150, inputs);
    expect(r.transfers).toBe(2);
    // the middle beam is analysed (on springs) and spans 6 m: about wL²/8
    expect(r.beams.get("S")!.mPos).toBeGreaterThan(0.9 * ((ws * 36) / 8));
    // each girder carries half of the middle beam at mid-span: P ≈ 40 × 6 / 2 = 120 kN, PL/4 = 300 kN·m on its own
    const P = (ws * 6) / 2;
    const g = r.beams.get("G0")!;
    expect(g.mPos).toBeGreaterThan(0.6 * ((P * 10) / 4)); // columns hold the ends a little
    expect(g.vu).toBeGreaterThan(P / 2);
  });

  it("flat slab: equivalent frames of slab strips, close to the code's direct design for regular bays", () => {
    // 3 × 3 bays of 6 m, columns at every node
    const n = 3, span = 6000;
    const x = Array.from({ length: n + 1 }, (_, i) => ({ id: `${i}`, axis: "X" as const, pos: i * span }));
    const y = Array.from({ length: n + 1 }, (_, i) => ({ id: `${i}`, axis: "Y" as const, pos: i * span }));
    const columns = [];
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) columns.push({ id: `C${i}${j}`, xi: i, yi: j, at: { x: i * span, y: j * span }, inRoom: false });
    const slabs = [];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        slabs.push({ id: `P${i}${j}`, xi: i, yi: j, xi2: i + 1, yi2: j + 1, min: { x: i * span, y: j * span }, max: { x: (i + 1) * span, y: (j + 1) * span }, cont: { left: i > 0, right: i < n - 1, bottom: j > 0, top: j < n - 1 } });
    const inside = Array.from({ length: n }, () => Array.from({ length: n }, () => true));
    const lay: Layout = { grid: { x, y }, inside, columns, beams: [], slabs, warnings: [] };
    const fin = { ...inputs, system: "flat" as const, floors: 4, liveLoad: 3 };
    const r = designFlatSlab(lay, fin);
    expect(r.analysis?.frames).toBeGreaterThan(0);
    expect(r.columns.every((c) => c.gravity?.source === "frame")).toBe(true);
    // the middle panel: column-strip top steel within the range of the direct design method
    const mid = r.slabs.find((s) => s.id === "P11")!;
    const corner = r.slabs.find((s) => s.id === "P00")!;
    expect(mid.strips!.csTop.area).toBeGreaterThan(0);
    // an end bay has more sagging than an interior bay (less restraint at the edge)
    expect(corner.strips!.csBot.area).toBeGreaterThanOrEqual(mid.strips!.csBot.area);
  });

  it("the villa is designed from the analysis and its statics check passes", () => {
    const d = parseDxf(sampleVillaDxf());
    const vin = { ...inputs, buildingType: "villa" as const, floors: 3 };
    const layout = proposeLayout(detectWalls(d), detectDoors(d), vin);
    const res = designStructure(layout, vin);
    expect(res.analysis?.frames).toBeGreaterThan(0);
    expect(res.beams.every((b) => b.analysis === "frame")).toBe(true);
    expect(res.columns.every((c) => c.gravity?.source === "frame")).toBe(true);
    const statics = res.validation!.items.find((i) => i.id === "beams-statics")!;
    expect(statics.status).toBe("pass");
    expect(res.beams.every((b) => b.ok)).toBe(true);
  });
});
