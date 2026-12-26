// The raft on soil springs: against closed-form answers, and against OpenSees (ShellMITC4 on springs, 25 cm mesh:
// مقارنة-ETABS-SAFE/قياس-2026-12-25/solve_rafts.py — the reference figures below are its output).
import { describe, expect, it } from "vitest";
import { solveRaft, stripMoment, raftMoments, type RaftColumn } from "./raftSprings";
import { designRaft } from "./footings";
import { flexureSteel } from "./design";
import { barSchedule } from "./bbs";
import { TEST_INPUTS } from "./testInputs";
import type { DesignResult, Layout } from "./types";

const E = 4400 * Math.sqrt(30) * 1000;
const step = (n: number, s: number) => Array.from({ length: n }, (_, i) => i * s);
const edge = (n: number, k: number) => (k === 0 || k === n - 1 ? 0.55 : 1);
const columns = (xs: number[], ys: number[], p: (i: number, j: number) => number, w = 700, d = 400): RaftColumn[] =>
  xs.flatMap((x, i) => ys.map((y, j) => ({ id: `c${i}-${j}`, at: { x, y }, w, d, p: p(i, j) })));
const round = (xs: number[], ys: number[], g: number) => [{ x0: xs[0] - g, y0: ys[0] - g, x1: xs[xs.length - 1] + g, y1: ys[ys.length - 1] + g }];
const faces = (rects: ReturnType<typeof round>, h: number, ks: number, cols: RaftColumn[], half: (c: RaftColumn) => number) => {
  const f = solveRaft(rects, h, E, ks, cols)!;
  return Math.max(...cols.flatMap((c) => [-1, 1].flatMap((s) => [stripMoment(f, "X", c.at.x + (s * c.w) / 2, c.at.y, half(c))!, stripMoment(f, "Y", c.at.y + (s * c.d) / 2, c.at.x, half(c))!])));
};

describe("a raft on soil springs", () => {
  it("a long strip under a line of columns is the beam on an elastic foundation (Hetényi)", () => {
    // 1 m wide, one load in the middle of 30 m: M0 = P/4λ, w0 = Pλ/2k — an infinitely long beam (λL > 2π).
    // Hetényi's soil pulls too, so an even load holds the whole strip down: it adds an even pressure and no moment.
    const P = 1000, h = 600, ks = 20000, len = 30000, even = 100;
    const rect = [{ x0: 0, y0: 0, x1: len, y1: 1000 }], load: RaftColumn = { id: "a", at: { x: len / 2, y: 500 }, w: 200, d: 1000, p: P };
    const held = step(50, 600).map((x, k) => ({ id: `h${k}`, at: { x: x + 300, y: 500 }, w: 600, d: 1000, p: even * 0.6 }));
    const f = solveRaft(rect, h, E, ks, [load, ...held])!;
    const I = 0.6 ** 3 / 12, lam = (ks / (4 * E * I)) ** 0.25;
    expect((lam * len) / 1000).toBeGreaterThan(2 * Math.PI);
    expect(f.lifted).toBe(0);
    // at x from the load: M = P/4λ · e^(−λx)(cos λx − sin λx)
    for (const x of [0.1, 0.9, 2.7, 4.5]) {
      const m = (P / 4 / lam) * Math.exp(-lam * x) * (Math.cos(lam * x) - Math.sin(lam * x));
      expect(Math.abs(stripMoment(f, "X", len / 2 + x * 1000, 500, 500)! - m) / (P / 4 / lam), `${x} m`).toBeLessThan(0.035);
    }
    expect(Math.abs((f.qMax - even) / ((P * lam) / 2) - 1)).toBeLessThan(0.03);
    expect(f.equilibrium).toBeCloseTo(1, 6);
  });

  it("a spring pushes only: with one load the far ends leave the soil, which still gives the whole load back", () => {
    const f = solveRaft([{ x0: 0, y0: 0, x1: 30000, y1: 1000 }], 600, E, 20000, [{ id: "a", at: { x: 15000, y: 500 }, w: 200, d: 1000, p: 1000 }])!;
    expect(f.lifted).toBeGreaterThan(0.2);
    expect(f.qMin).toBe(0);
    expect(f.equilibrium).toBeCloseTo(1, 4);
  });

  it("OpenSees: a regular raft of 5 × 4.6 m bays, and one of long spans", () => {
    const x = step(5, 5000), y = step(4, 4600), a = columns(x, y, (i, j) => 3400 * edge(5, i) * edge(4, j));
    const got = faces(round(x, y, 1000), 700, 24000, a, () => 1150);
    expect(Math.abs(got / 358 - 1)).toBeLessThan(0.03);
    const X = step(4, 7500), Y = step(4, 7000), b = columns(X, Y, (i, j) => 7000 * edge(4, i) * edge(4, j));
    const long = faces(round(X, Y, 1200), 1000, 18000, b, () => 1750);
    expect(Math.abs(long / 790.2 - 1)).toBeLessThan(0.03);
  });

  it("loads in pairs of equal columns give a symmetrical answer, whatever way the cells' diagonals run", () => {
    const x = step(3, 5000), y = step(3, 5000), c = columns(x, y, () => 1500, 500, 500);
    const r = raftMoments(round(x, y, 1000), 144, 600, E, 100, c, 5000)!;
    const m = (id: string, d: "X" | "Y") => r.under.find((u) => u.id === id && u.dir === d)!.m;
    expect(m("c0-1", "Y") / m("c1-0", "X")).toBeCloseTo(1, 1);
    expect(m("c0-1", "Y") / m("c2-1", "Y")).toBeCloseTo(1, 1);
    expect(r.equilibrium).toBeCloseTo(1, 6);
    expect(r.ks).toEqual([6000, 12000, 24000]);
  });
});

function building(xs: number[], ys: number[], pu: (i: number, j: number) => number) {
  const cols: Layout["columns"] = xs.flatMap((x, i) => ys.map((y, j) => ({ id: `c${i}-${j}`, xi: i, yi: j, at: { x, y } }) as Layout["columns"][number]));
  const layout = { grid: { x: xs.map((pos) => ({ pos })), y: ys.map((pos) => ({ pos })) }, inside: xs.slice(1).map(() => ys.slice(1).map(() => true)), columns: cols, beams: [], slabs: [], openings: [] } as unknown as Layout;
  const design = { columns: cols.map((c) => ({ id: c.id, type: "C1", b: 400, t: 700, pu: pu(c.xi, c.yi), bars: { count: 8, dia: 20, label: "8Φ20", area: 2513 } })), slabs: [], beams: [] } as unknown as DesignResult;
  return { layout, design };
}

describe("the raft's steel", () => {
  const xs = step(5, 5000), ys = step(4, 4600);
  const { layout, design } = building(xs, ys, (i, j) => 3400 * edge(5, i) * edge(4, j));
  const r = designRaft(layout, design, TEST_INPUTS, () => "X");

  it("carries every column's strip: the mesh, and the bars added where it is not enough", () => {
    expect(r.springs).toBeTruthy();
    const need = flexureSteel(r.springs!.under, 1000, r.h - 80, TEST_INPUTS.fcu, TEST_INPUTS.fy)!;
    const most = Math.max(...r.extra.map((e) => e.bars.area));
    expect(r.bottom.area + most).toBeGreaterThanOrEqual(need - 1);
    expect(r.top.area).toBeGreaterThanOrEqual(flexureSteel(r.springs!.top, 1000, r.h - 80, TEST_INPUTS.fcu, TEST_INPUTS.fy)! - 1);
    // the hand rule q·L²/10 was below what the strip under the heaviest column needs
    const rule = ((design.columns.reduce((s, c) => s + c.pu, 0) / r.area) * 5 ** 2) / 10;
    expect(r.springs!.under).toBeGreaterThan(rule);
  });

  it("the added bars stay on the raft, in the mesh's gaps, and reach past the column's face", () => {
    expect(r.extra.length).toBeGreaterThan(0);
    for (const e of r.extra) {
      const c = layout.columns.find((k) => k.id === e.id)!, at = e.dir === "X" ? c.at.x : c.at.y;
      expect(at - e.back).toBeGreaterThanOrEqual(e.dir === "X" ? r.x0 : r.y0);
      expect(at + e.fore).toBeLessThanOrEqual(e.dir === "X" ? r.x1 : r.y1);
      expect(e.bars.count).toBeLessThanOrEqual(r.bottom.count);
      expect(Math.min(e.back, e.fore)).toBeGreaterThan(350);
      expect(e.mark).toMatch(/^E\d+$/);
    }
  });

  it("they are in the bar schedule, once each", () => {
    const rows = barSchedule(layout, design, TEST_INPUTS, [], { footings: [], ties: [], raft: r }).rows.filter((k) => /^RAFT E\d+$/.test(k.mark));
    expect(rows.reduce((s, k) => s + k.members, 0)).toBe(r.extra.length);
    const length = rows.reduce((s, k) => s + k.members * k.perMember * k.length, 0);
    expect(length).toBeCloseTo(r.extra.reduce((s, e) => s + (e.count * (e.back + e.fore)) / 1000, 0), 6);
  });
});
