// A hollow-block floor's ribs and beams solved together, against OpenSees 3.8: the same floors as beam elements every
// 50 cm, no twisting, on columns 3 m over and under. The sections are written here, so that a change of the design does
// not move what is compared.
import { describe, expect, it } from "vitest";
import { buildModel } from "./buildingModel";
import { designStructure } from "./design";
import { columnsInRibs, moreOf, ribChecks, ribFloor, ribForces, ribGridOf, settleRibs, solveRibs, type RibFloor } from "./grillage";
import { solidFrom, solidShare } from "./hourdi";
import { TEST_INPUTS } from "./testInputs";
import type { BeamDesign, ColumnDesign, DesignInputs, Layout, SlabDesign } from "./types";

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
const inputs = { ...TEST_INPUTS, system: "hourdi" as const, floors: 4, liveLoad: 3 };
const ok = (f: ReturnType<typeof ribFloor>): RibFloor => { if ("why" in f) throw new Error(f.why); return f; };
const long = () => { const lay = grid([4000, 4000, 4000], [6000, 6000, 6000]), r = designStructure(lay, inputs); return { lay, r }; };
const again = (lay: Layout, r: ReturnType<typeof designStructure>, slabs = r.slabs) => ok(solveRibs(ribGridOf(lay, r, slabs, inputs, { t: r.slabThickness, panelWu: (p) => slabs.find((s) => s.id === p.id)!.wu })));

/** three bays each way of a × b, the sections by size, and OpenSees's largest sagging moment and hogging one at the beams' faces, kN·m a rib */
const FLOORS: { a: number; b: number; t: number; beams: Record<string, string>; columns: Record<string, string>; slabs: Record<string, string>; opensees: Record<string, [number, number]> }[] = [
  {
    a: 4000, b: 6000, t: 250,
    beams: { "250x500": "BX00 BX10 BX20 BX03 BX13 BX23 BY00 BY01 BY02 BY30 BY31 BY32", "450x250": "BX01 BX21 BX02 BX22", "400x250": "BX11 BX12", "1250x250": "BY10 BY12 BY20 BY22", "1200x250": "BY11 BY21" },
    columns: { "300x500": "C00 C01 C02 C03 C30 C31 C32 C33", "350x500": "C10 C13 C20 C23", "300x600": "C11 C12 C21 C22" },
    slabs: { "14.4814 both 200 1000": "P00 P02 P20 P22", "14.4658 both 200 1000": "P01 P21", "12.9123 both 200 300": "P10 P12", "12.8756 both 200 300": "P11" },
    opensees: { "P00X": [8.68, 3.2], "P00Y": [8.4, 12.23], "P01X": [8.39, 3.75], "P01Y": [6.86, 11.8], "P10X": [6.26, 3.3], "P10Y": [7.95, 11.37], "P11X": [6.06, 3.69], "P11Y": [6.54, 10.99] },
  },
  {
    a: 4000, b: 7000, t: 250,
    beams: { "250x500": "BX00 BX10 BX20 BX03 BX13 BX23 BY01 BY31", "400x250": "BX01 BX11 BX21 BX02 BX12 BX22", "250x600": "BY00 BY02 BY10 BY11 BY12 BY20 BY21 BY22 BY30 BY32" },
    columns: { "300x500": "C00 C01 C02 C03 C30 C31 C32 C33", "350x500": "C10 C13 C20 C23", "300x650": "C11 C12 C21 C22" },
    slabs: { "12.2721 X 200 300": "P00 P02 P20 P22", "12.2337 X 200 300": "P01 P21", "12.2017 X 200 300": "P10 P12", "12.1625 X 200 300": "P11" },
    opensees: { "P00X": [8.5, 8.05], "P01X": [8.09, 7.8], "P10X": [3.53, 8.29], "P11X": [3.19, 8.07] },
  },
  {
    a: 6000, b: 8000, t: 300,
    beams: { "250x550": "BX00 BX10 BX20 BX03 BX13 BX23", "1250x300": "BX01 BX21 BX02 BX22", "1200x300": "BX11 BX12", "300x700": "BY00 BY02 BY30 BY32", "300x600": "BY01 BY31", "300x900": "BY10 BY12 BY20 BY22", "300x850": "BY11 BY21" },
    columns: { "400x500": "C00 C03 C30 C33", "350x800": "C01 C02 C31 C32", "400x800": "C10 C13 C20 C23", "350x1100": "C11 C12 C21 C22" },
    slabs: { "19.2886 both 250 1500": "P00 P02 P20 P22", "18.4810 both 250 1000": "P01 P21", "18.8138 both 250 1200": "P10 P12", "18.2701 both 250 900": "P11" },
    opensees: { "P00X": [22.38, 24.93], "P00Y": [13.68, 12.97], "P01X": [16.21, 20.19], "P01Y": [9.61, 12.89], "P10X": [10.25, 25.35], "P10Y": [6.64, 8.04], "P11X": [9.04, 20.03], "P11Y": [6.39, 7.77] },
  },
];
const each = <T,>(o: Record<string, string>, f: (id: string, key: string) => T): T[] => Object.entries(o).flatMap(([key, ids]) => ids.split(" ").map((id) => f(id, key)));

describe("a hollow-block floor's ribs and beams solved together", () => {
  it.each(FLOORS)("$a × $b mm bays: every panel's moments are OpenSees's, from 2 % less to 7 % more", (q) => {
    const size = (k: string) => k.split("x").map(Number), lay = grid([q.a, q.a, q.a], [q.b, q.b, q.b]);
    const beams = each(q.beams, (id, k) => ({ id, b: size(k)[0], h: size(k)[1] }) as BeamDesign), columns = each(q.columns, (id, k) => ({ id, b: size(k)[0], t: size(k)[1] }) as ColumnDesign);
    const slabs = each(q.slabs, (id, k) => { const [wu, dir, blockH, solidStrip] = k.split(" "); return { id, kind: "ribbed", wu: +wu, rib: { dir, blockH: +blockH, solidStrip: +solidStrip } } as unknown as SlabDesign; });
    const f = ok(solveRibs(ribGridOf(lay, { beams, columns }, slabs, inputs, { t: q.t, panelWu: (p) => slabs.find((s) => s.id === p.id)!.wu })));
    expect(f.equilibrium).toBeCloseTo(1, 6);
    for (const [id, moments] of Object.entries(q.opensees)) {
      const l = f.lines.filter((r) => r.panel + r.dir === id).map((r) => ribForces(r));
      [Math.max(...l.map((r) => r.pos)), Math.max(...l.map((r) => r.neg))].forEach((m, k) => {
        expect(m / moments[k], `${id} ${k ? "hogging" : "sagging"}`).toBeGreaterThan(0.98);
        expect(m / moments[k], `${id} ${k ? "hogging" : "sagging"}`).toBeLessThan(1.07);
      });
    }
  });

  it("the columns hold the whole of the storey's load, in the building's model too", () => {
    const { lay, r } = long(), model = buildModel(lay, r, inputs), f = ok(ribFloor(model, inputs, 1, model.combos[0].factors));
    expect(f.equilibrium).toBeCloseTo(1, 6);
    // the load is all of the storey's: its panels', and what stands on its beams
    let all = 0;
    for (const [p, k] of Object.entries(model.combos[0].factors) as [keyof typeof model.loads, number][]) model.members.forEach((m, i) => { if (m.kind === "beam" && m.storey === 1) for (const s of model.loads[p].strips.get(i) ?? []) all += (k * (s.wa + s.wb) * (s.b - s.a)) / 2; });
    expect(f.load / all).toBeGreaterThan(0.99);
    expect(f.load / all).toBeLessThan(1.01);
  }, 20000);

  it("P-190, P-199: the ribs along the long side are given the steel, and the solid zone for their shear, that the floor's analysis asks for", () => {
    const { lay, r } = long();
    const now = ribChecks(again(lay, r), r.slabs, inputs);
    expect(now.length).toBeGreaterThan(9);
    for (const c of now) expect(Math.max(c.bottom, c.top, c.web)).toBeLessThanOrEqual(1.005);
    // with the blocks 30 cm from every beam, as they were, the long ribs' webs took more shear than they can
    const was = r.slabs.map((s) => ({ ...s, rib: { ...s.rib!, solidStrip: 300 } })), before = ribChecks(again(lay, r, was), was, inputs);
    expect(Math.max(...before.filter((c) => c.dir === "Y").map((c) => c.web))).toBeGreaterThan(1);
    expect(Math.max(...r.slabs.map((s) => s.rib!.solidStrip!))).toBeGreaterThan(300);
  }, 20000);

  it("P-200: ribs that ask for more once the building is finished are given back to the design, and named if it cannot help", () => {
    const { lay, r } = long(), thin = { ...r, slabs: r.slabs.map((x) => ({ ...x, rib: { ...x.rib!, solidStrip: 300 } })) }, asked: DesignInputs["ribNeeds"][] = [];
    // a design that answers once it is asked
    const good = settleRibs(lay, inputs, (i) => { asked.push(i.ribNeeds); return i.ribNeeds ? r : thin; });
    expect(asked.length).toBe(2);
    expect(Math.max(...Object.values(asked[1]!).map((n) => n.strip))).toBeGreaterThan(300);
    expect(good.warnings.some((w) => w.startsWith("rib-analysis"))).toBe(false);
    // one that never does
    const bad = settleRibs(lay, inputs, () => thin);
    expect(bad.warnings.find((w) => w.startsWith("rib-analysis:"))).toContain("P0");
  }, 20000);

  it("P-306: the blocks stop far from the beams only where ribs end on them: beside the ribs they come to 30 cm", () => {
    // ribs one way, along the 4 m: they end on the left and the right beams, and run beside the other two
    const lay = grid([4000, 4000, 4000], [7000, 7000, 7000]), heavy = { ...inputs, liveLoad: 10 }, r = designStructure(lay, heavy);
    const wide = r.slabs.filter((s) => s.rib!.dir === "X" && s.rib!.solidStrip! > 300);
    expect(wide.length).toBeGreaterThan(0);
    for (const s of wide) {
      const p = lay.slabs.find((q) => q.id === s.id)!;
      expect([solidFrom(s.rib!, "bottom"), solidFrom(s.rib!, "top")]).toEqual([300, 300]);
      expect(Math.max(solidFrom(s.rib!, "left"), solidFrom(s.rib!, "right"))).toBe(s.rib!.solidStrip);
      // its weight is of what is really solid
      expect(s.rib!.solidShare!).toBeLessThan(solidShare(p, s.rib!.solidStrip!) - 0.02);
    }
    // and every rib still has what it needs
    const f = ok(solveRibs(ribGridOf(lay, r, r.slabs, heavy, { t: r.slabThickness, panelWu: (p) => r.slabs.find((s) => s.id === p.id)!.wu })));
    for (const c of ribChecks(f, r.slabs, heavy)) expect(Math.max(c.bottom, c.top, c.web), c.panel + c.dir).toBeLessThanOrEqual(1.005);
    // a design saved before the sides were told apart reads as it did
    expect(solidFrom({ ...wide[0].rib!, zones: undefined }, "top")).toBe(wide[0].rib!.solidStrip);
  }, 20000);

  it("P-306: a rib's solid zone is held by its own length, and a column standing inside a hollow-block panel is named", () => {
    const { lay, r } = long(), p = lay.slabs.find((q) => q.id === "P11")!, need = moreOf(undefined, { pos: 0, neg: 0, strip: 9000, sides: { left: 9000, top: 9000 } }, p);
    expect(need.sides).toEqual({ left: 1600, right: 0, bottom: 0, top: 2400 });
    expect(columnsInRibs(lay, r.slabs)).toEqual([]);
    const inside = { ...lay, columns: [...lay.columns, { ...lay.columns[0], id: "C99", at: { x: p.min.x + 1500, y: p.min.y + 2000 } }] };
    expect(columnsInRibs(inside, r.slabs)).toEqual(["C99 (P11)"]);
    expect(settleRibs(inside, inputs, () => r).warnings).toContain("rib-column-inside:C99 (P11)");
  }, 20000);

  it("P-306: what one floor's ribs ask for is not given to another floor's panel of the same name", () => {
    const { lay } = long(), need = { pos: 0, neg: 0, strip: 1200 }, at = (r: ReturnType<typeof designStructure>) => [r.slabs, r.roof!.slabs].map((l) => l.find((s) => s.id === "P11")!.rib!.solidStrip!);
    const plain = at(designStructure(lay, inputs)), floor = at(designStructure(lay, { ...inputs, ribNeeds: { P11: need } })), roof = at(designStructure(lay, { ...inputs, ribNeedsOf: { roof: { P11: need } } }));
    expect(Math.max(...plain)).toBeLessThan(1200);
    expect(floor).toEqual([1200, plain[1]]);
    expect(roof).toEqual([plain[0], 1200]);
  }, 30000);

  it("an L-shaped slab is solved on its own outline: no load and no rib where there is no floor", () => {
    const { lay, r } = long(), P = lay.slabs[0], flat = (poly: { x: number; y: number }[]) => ({ ...lay, slabs: lay.slabs.map((p, k) => (k ? p : { ...p, irregular: true, poly })) });
    const whole = again(lay, r), box = again(flat([P.min, { x: P.max.x, y: P.min.y }, P.max, { x: P.min.x, y: P.max.y }]), r);
    expect(box.lines).toEqual(whole.lines); // the whole rectangle, said as an outline, is the same floor
    // its corner, 2 × 3 m, taken away
    const L = again(flat([{ x: 2000, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 6000 }, { x: 0, y: 6000 }, { x: 0, y: 3000 }, { x: 2000, y: 3000 }]), r), wu = r.slabs.find((s) => s.id === P.id)!.wu;
    expect(L.equilibrium).toBeCloseTo(1, 6);
    expect(whole.load - L.load).toBeCloseTo(6 * wu, 3);
    for (const l of L.lines.filter((q) => q.panel === P.id)) expect(l.at < (l.dir === "X" ? 2999 : 1999) ? l.m[0].x : 1e9).toBeGreaterThanOrEqual(l.dir === "X" ? 2000 : 3000);
  }, 20000);

  it("a floor it is not made for is not solved, and says why", () => {
    const { lay, r } = long(), slabs = r.slabs, o = { t: r.slabThickness, panelWu: () => 10 };
    const cut = { ...lay, slabs: lay.slabs.map((p, k) => (k ? p : { ...p, irregular: true })) };
    expect(solveRibs(ribGridOf(cut, r, slabs, inputs, o))).toEqual({ why: "outline" });
    const sloped = { ...lay, beams: lay.beams.map((b, k) => (k ? b : { ...b, b: { x: b.b.x, y: b.b.y + 900 } })) };
    expect(solveRibs(ribGridOf(sloped, r, slabs, inputs, o))).toEqual({ why: "sloped" });
    expect(solveRibs(ribGridOf(lay, r, slabs.map((s) => ({ ...s, kind: "solid" as const, rib: undefined })), inputs, o))).toEqual({ why: "none" });
  }, 20000);

  it("a line over a column that no beam runs over is marked, and no panel is designed for it", () => {
    const { lay, r } = long(), beams = lay.beams.filter((b) => b.id !== "BX01" && b.id !== "BX11");
    const f = again({ ...lay, beams }, r), over = f.lines.filter((l) => l.dir === "X" && l.at === 6000 && l.panel !== "P20" && l.panel !== "P21");
    expect(over.length).toBeGreaterThan(0);
    expect(over.every((l) => l.point)).toBe(true);
  }, 20000);
});
