// Everything the platform designs in reinforced concrete has its bars in the schedule, and as the sheets draw them (P-232 to P-234)
import { describe, expect, it } from "vitest";
import { barSchedule, type BbsRow } from "./bbs";
import { coreOf } from "./coreShapes";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { proposeLayout } from "./layout";
import { independentChecks } from "./quality/independent";
import { flatStrips, openingTrimmers } from "./slabDetailing";
import { storeyHeights } from "./storeys";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, Pt, Wall } from "./types";

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const grid = (X: number[], Y: number[]) => [...X.map((x) => wall(x, Y[0], x, Y[Y.length - 1])), ...Y.map((y) => wall(X[0], y, X[X.length - 1], y))];
const run = (walls: Wall[], more: Partial<DesignInputs>, extra: Partial<Layout> = {}) => {
  const inputs = { ...TEST_INPUTS, floors: 3, soilBearing: 200, ...more } as DesignInputs, layout: Layout = { ...proposeLayout(walls, [], inputs), ...extra };
  const design = designStructure(layout, inputs), set = buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" });
  const bbs = barSchedule(layout, design, inputs, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft });
  return { inputs, layout, design, set, bbs };
};
type Run = ReturnType<typeof run>;
const check = (r: Run, rows = r.bbs.rows) => independentChecks({ ...r, bbs: { ...r.bbs, rows } } as never).find((c) => c.id === "rf-schedule")!;
const texts = (r: Run) => r.set.sheets.flatMap((s) => (s.items as { k: string; en?: string }[]).flatMap((i) => (i.k === "text" ? [i.en ?? ""] : [])));
const kg = (d: number) => (Math.PI * d * d * 7850) / 4e6;
const bars = (r: BbsRow) => r.perMember * r.members;

const flat = run(grid([0, 5000, 10000, 15000], [0, 5000, 10000, 15000]), { system: "flat" });

describe("P-232: a flat slab's four steels are in the schedule, both ways", () => {
  const rows = flat.bbs.rows.filter((r) => r.element === "slab" && /(^|-)S\d+$/.test(r.mark));
  it("mesh on top and at the bottom, and the column strips' own bars", () => {
    for (const bar of ["bottom-x", "bottom-y", "top-x", "top-y", "strip-top", "strip-bottom"]) expect(rows.some((r) => r.bar === bar), bar).toBe(true);
  });
  it("weighs no less than a hand count of the bare steel areas, and at most an eighth more", () => {
    // the design floor alone: areas of steel × lengths, with no bar counted one by one
    const { design: d, layout: l } = flat, own = rows.filter((r) => !r.mark.includes("-"));
    const got = own.reduce((s, r) => s + bars(r) * r.length * kg(r.dia), 0);
    let hand = 0;
    const lap = own.length ? 1 : 0;
    expect(lap).toBe(1);
    for (const s of d.slabs) {
      const p = l.slabs.find((q) => q.id === s.id)!, wx = (p.max.x - p.min.x) / 1000, wy = (p.max.y - p.min.y) / 1000, st = s.strips!, half = Math.min(wx, wy) / 2;
      const over = (dia: number, run: number) => { const r = own.find((q) => q.mark === s.id && q.dia === dia && q.bar.startsWith("bottom"))?.length; return r ? Math.max(run, r) : run; };
      for (const [run, across] of [[wx, wy], [wy, wx]]) {
        for (const m of [st.msBot, st.msTop]) hand += (m.area / 1e6) * 7850 * across * over(m.dia, run);
        hand += (st.csBot.area / 1e6) * 7850 * half * over(st.csBot.dia, run);
      }
      for (const t of flatStrips(p, l.slabs).tops) hand += (st.csTop.area / 1e6) * 7850 * half * (t.length / 1000);
    }
    expect(got / hand).toBeGreaterThan(0.97);
    expect(got / hand).toBeLessThan(1.12); // whole bars and end hooks are always a little more than the bare area
  });
  it("the sheet says how wide the strip is and how long its top bars are", () => {
    const st = flatStrips(flat.layout.slabs[0], flat.layout.slabs);
    expect(st.reach.x).toBeCloseTo(0.33 * 5000, 0);
    expect(texts(flat).some((t) => t.includes(`strip ${(st.width / 1000).toFixed(2)} m`) && t.includes(`${(st.reach.x / 1000).toFixed(2)} (X)`))).toBe(true);
  });
  it("each line of columns has its top bars listed once", () => {
    const tops = flat.layout.slabs.flatMap((p) => flatStrips(p, flat.layout.slabs).tops);
    // 9 panels: 4 lines each way × 3 panels long = 24 sides, each once
    expect(tops.length).toBe(24);
    expect(tops.filter((t) => t.hooked).length).toBe(12);
  });
  it("and the check fails to pass when they are taken out", () => {
    expect(check(flat).verdict).toBe("pass");
    const without = check(flat, flat.bbs.rows.filter((r) => r.bar !== "top-x" && r.bar !== "top-y"));
    expect(without.verdict).toBe("review");
    expect(without.detail).toContain("top mesh");
  });
});

describe("P-233: the concrete walls round lifts and stairs are in the schedule", () => {
  const ring = (dx: number, dy: number, ...p: [number, number][]): Pt[] => p.map(([x, y]) => ({ x: x + dx, y: y + dy }));
  const U = coreOf(ring(5250, 5500, [0, 0], [4500, 0], [4500, 4000], [4250, 4000], [4250, 250], [250, 250], [250, 4000], [0, 4000]))!;
  const r = run(grid([0, 5000, 10000, 15000, 20000], [0, 5000, 10000, 15000]), { floors: 4 }, { cores: [U] });
  const rows = r.bbs.rows.filter((q) => q.element === "core-wall");
  it("every wall, with its end bars, web bars and ties for every storey", () => {
    const storeys = storeyHeights(r.inputs).length;
    expect(r.design.lateral!.walls.length).toBeGreaterThan(0);
    for (const w of r.design.lateral!.walls) {
      const n = Number(/^\d+/.exec(w.ends)![0]), of = (bar: string) => rows.filter((q) => q.mark === w.id && q.bar === bar);
      expect(of("end-vertical").reduce((s, q) => s + bars(q), 0)).toBe(2 * n * storeys);
      for (const bar of ["vertical", "horizontal", "tie"]) expect(of(bar).length, `${w.id} ${bar}`).toBeGreaterThan(0);
      // a storey's end bars are its height and a lap
      expect(Math.min(...of("end-vertical").map((q) => q.length))).toBeGreaterThan(Math.min(...storeyHeights(r.inputs)) / 1000);
    }
  });
  it("counts their concrete and their forms", () => {
    const H = storeyHeights(r.inputs).reduce((s, v) => s + v, 0) / 1000, c = r.set.quantities!.rows.find((q) => q.key === "core-walls")!;
    expect(c.concrete).toBeCloseTo(r.design.lateral!.walls.reduce((s, w) => s + (w.length * w.thickness * H) / 1e6, 0), 0);
  });
  it("and the check names them when their rows are not there", () => {
    expect(check(r).verdict).toBe("pass");
    const one = r.design.lateral!.walls[0].id;
    expect(check(r, r.bbs.rows.filter((q) => q.mark !== one)).detail).toContain("concrete walls");
  });
});

describe("P-234: the bars round an opening are drawn and counted from one rule", () => {
  const walls = grid([0, 5000, 10000], [0, 5000, 10000]);
  const r = run(walls, { system: "solid" }, { openings: [{ at: { x: 2500, y: 2500 }, w: 1200, h: 900, kind: "well" }] as never });
  it("on the sheet and in the schedule, the same number and size", () => {
    const t = openingTrimmers(r.layout, r.design.slabs);
    expect(t.length).toBe(4);
    for (const q of t) expect(texts(r)).toContain(`${q.count}Φ${q.dia} TRIMMER`);
    const rows = r.bbs.rows.filter((q) => q.bar === "trimmer");
    expect(rows.length).toBeGreaterThan(0);
    // half of what the opening cuts, on each side
    const cut = (r.design.slabs[0].bottomShort.area * 1.2) / 2;
    expect(t[0].count * (Math.PI * t[0].dia ** 2) / 4).toBeGreaterThanOrEqual(Math.max(cut, 226) * 0.99);
    expect(check(r, r.bbs.rows.filter((q) => q.bar !== "trimmer")).detail).toContain("round the openings");
  });
});
