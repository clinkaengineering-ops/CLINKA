// Balconies with no slab behind their beam: the beam in torsion, and the columns at its ends. And the balcony's moment
// in the slab behind, where there is one.
import { describe, expect, it } from "vitest";
import { barSchedule } from "./bbs";
import type { Cantilever } from "./cantilevers";
import { designStructure } from "./design";
import { columnLevels } from "./levels";
import { parseStirrups, stirrupArea } from "./stirrups";
import { TEST_INPUTS } from "./testInputs";
import { designTwist, twistEnds } from "./torsion";
import type { DesignInputs, Layout } from "./types";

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
const inputs: DesignInputs = { ...TEST_INPUTS, system: "solid", floors: 4 };
/** a balcony along the middle bay of the front, and a well behind its beam or not */
const front = (projection: number, well: boolean): Layout => {
  const l = grid([4000, 4000, 4000], [5000, 5000]);
  const k: Cantilever = { id: "K1", beamId: "BX10", side: "-Y", min: { x: 4000, y: -projection }, max: { x: 8000, y: 0 }, projection, length: 4000 };
  return { ...l, cantilevers: [k], ...(well ? { openings: [{ at: { x: 6000, y: 1200 }, w: 3800, h: 2000, kind: "well" as const }] } : {}) };
};

describe("a balcony with no slab behind its beam", () => {
  it("P-207: its beam is given closed stirrups and bars for the whole torque, on its final section and shear", () => {
    const r = designStructure(front(1200, true), inputs), k = r.cantilevers![0], b = r.beams.find((q) => q.id === "BX10")!;
    expect(k.backed).toBe(false);
    expect(k.twisted).toBe(true);
    // by hand: the balcony's moment along 4 m, half to each end
    const T = (k.mu * 4) / 2;
    expect(twistEnds(k.mu, 0, 4, 4).start).toBeCloseTo(T, 9);
    expect(b.twist!.t).toBeCloseTo(T, 0);
    const w = designTwist(T, b.vu, b.b, b.h, 25, inputs.fcu, inputs.fy);
    expect(w.ok).toBe(true);
    expect(stirrupArea(b.stirrups)).toBeGreaterThanOrEqual(stirrupArea(w.stirrups) * 0.999);
    expect(b.side!.count * b.side!.dia ** 2 * (Math.PI / 4)).toBeGreaterThan(0.3 * w.along);
    expect(r.warnings).toContain("balcony-torsion-designed:K1 (BX10)");
    expect(r.warnings.some((q) => q.startsWith("balcony-torsion:"))).toBe(false);
    // written in the calculations, with the clause that is still to be read on the printed code
    expect(r.records!.find((q) => q.rule === "ECP203.torsion.beam")!.check!.ok).toBe(true);
    // and ordered: the side bars are in the bar schedule
    const L = front(1200, true), rows = barSchedule(L, r, inputs, columnLevels(L, r, inputs)).rows;
    expect(rows.some((q) => q.element === "beam" && q.mark === b.type && q.bar === "side" && q.dia === b.side!.dia)).toBe(true);
    expect(parseStirrups(b.stirrups)!.perM).toBeGreaterThanOrEqual(5);
  }, 30000);

  it("P-207: the columns at the beam's ends take the torque by bending across it", () => {
    const a = designStructure(front(1200, false), inputs), r = designStructure(front(1200, true), inputs), T = (r.cantilevers![0].mu * 4) / 2;
    for (const id of ["C10", "C20"]) {
      const was = a.columns.find((c) => c.id === id)!.gravity!, now = r.columns.find((c) => c.id === id)!.gravity!;
      // half to the storey under the floor, half to the one over it
      expect(Math.abs(now.mY) - Math.abs(was.mY)).toBeGreaterThan(0.75 * (T / 2));
    }
    const far = (d: typeof r) => Math.abs(d.columns.find((c) => c.id === "C12")!.gravity!.mY);
    expect(Math.abs(far(r) - far(a))).toBeLessThan(0.1 * T);
  }, 30000);

  it("a longer balcony makes the beam bigger; one no section takes is named, not passed", () => {
    const b = (d: ReturnType<typeof designStructure>) => { const q = d.beams.find((x) => x.id === "BX10")!; return q.b * q.h; };
    expect(b(designStructure(front(2000, true), inputs))).toBeGreaterThan(b(designStructure(front(1000, true), inputs)));
    const l = front(1200, true), off: Layout = { ...l, columns: l.columns.filter((c) => c.id !== "C10") };
    expect(designStructure(off, inputs).warnings.some((w) => w.startsWith("balcony-torsion:K1"))).toBe(true);
  }, 60000);

  it("with a slab behind it the design is the one it was: no torsion", () => {
    const r = designStructure(front(1200, false), inputs);
    expect(r.beams.some((b) => b.twist || b.side)).toBe(false);
    expect(r.warnings.some((w) => w.startsWith("balcony-torsion"))).toBe(false);
  }, 30000);
});

describe("a balcony's moment in the slab behind", () => {
  it("P-208: its top bars run back past the point where the slab's own weight has turned the moment", () => {
    const l = front(1800, false), r = designStructure(l, inputs), k = r.cantilevers![0], s = r.slabs.find((q) => q.id === "P10")!;
    // m (1 − x/S) − g x (S − x)/2 at the bars' end, a slab 4 × 5 m: 4⁴ / (4⁴ + 5⁴) of its load goes this way
    const S = 5, g = 0.9 * (4 ** 4 / (4 ** 4 + 5 ** 4)) * ((s.thickness / 1000) * 25 + inputs.floorCover), x = k.anchorBack / 1000;
    const left = x >= S ? 0 : k.mu * (1 - x / S) - (g * x * (S - x)) / 2;
    expect(left).toBeLessThanOrEqual(0);
    // the rule of a length and a half of the balcony alone stopped where the top is still in tension
    const rule = 2.7;
    expect(k.mu * (1 - rule / S) - (g * rule * (S - rule)) / 2).toBeGreaterThan(0);
  }, 30000);
});
