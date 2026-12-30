// The hollow-block floor weighs what is built, its ribs hold both ways, and a balcony in front of it is held.
// The expected numbers are worked out here by hand, not read back from the design.
import { describe, expect, it } from "vitest";
import type { DesignInputs, Layout } from "./types";
import { barSchedule } from "./bbs";
import { cantileverBeamLoads } from "./cantilevers";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { hollowWeight, ribGoesOn, runsOf } from "./hourdi";
import { ECP201 } from "./codes/ecp201";
import { TEST_INPUTS } from "./testInputs";
import { validateDesign } from "./validation";

function grid(dx: number[], dy: number[]): Layout {
  const at = (a: number[]) => a.reduce((s, v) => [...s, s[s.length - 1] + v], [0]);
  const xs = at(dx), ys = at(dy), nx = dx.length, ny = dy.length;
  const x = xs.map((pos, i) => ({ id: `${i + 1}`, axis: "X" as const, pos })), y = ys.map((pos, i) => ({ id: "ABCDEFGH"[i], axis: "Y" as const, pos }));
  const columns: unknown[] = [], slabs: unknown[] = [], beams: unknown[] = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) columns.push({ id: `C${i}${j}`, xi: i, yi: j, at: { x: xs[i], y: ys[j] }, inRoom: false });
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++)
    slabs.push({ id: `P${i}${j}`, xi: i, yi: j, xi2: i + 1, yi2: j + 1, min: { x: xs[i], y: ys[j] }, max: { x: xs[i + 1], y: ys[j + 1] }, cont: { left: i > 0, right: i < nx - 1, bottom: j > 0, top: j < ny - 1 } });
  for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++)
    beams.push({ id: `BX${i}${j}`, a: { x: xs[i], y: ys[j] }, b: { x: xs[i + 1], y: ys[j] }, axis: "X", line: j, from: i, to: i + 1, length: dx[i], carriesWall: false, wallThickness: 0, contStart: i > 0, contEnd: i < nx - 1 });
  for (let i = 0; i <= nx; i++) for (let j = 0; j < ny; j++)
    beams.push({ id: `BY${i}${j}`, a: { x: xs[i], y: ys[j] }, b: { x: xs[i], y: ys[j + 1] }, axis: "Y", line: i, from: j, to: j + 1, length: dy[j], carriesWall: false, wallThickness: 0, contStart: j > 0, contEnd: j < ny - 1 });
  return { grid: { x, y }, inside: dx.map(() => dy.map(() => true)), columns, beams, slabs, warnings: [] } as unknown as Layout;
}
const slabSheet = (lay: Layout, r: ReturnType<typeof designStructure>) =>
  buildDrawingSet(lay, r, [], inputs, { project: "t", date: "-" }).sheets.find((s) => s.title.en.startsWith("TYPICAL FLOOR SLAB"))!;
const inputs: DesignInputs = { ...TEST_INPUTS, system: "hourdi", floors: 4, liveLoad: 3 };

describe("the hourdi floor's own weight", () => {
  it("P-178: ribs both ways weigh more than ribs one way", () => {
    // 20 cm blocks, 5 cm topping. One way: 25 (0.05 + 0.2 × 0.2) + 8 × 0.8 × 0.2; both: blocks are 0.8 × 0.8 of the plan
    expect(hollowWeight(200, false)).toBeCloseTo(25 * 0.09 + 8 * 0.16, 6);
    expect(hollowWeight(200, true)).toBeCloseTo(25 * (0.05 + 0.36 * 0.2) + 8 * 0.64 * 0.2, 6);
  });

  it("P-179: the hidden beams' solid width is in the load: what the beams and slabs weigh is what is drawn", () => {
    for (const [dx, dy] of [[[5000, 5000, 5000], [5000, 5000, 5000]], [[4000, 4000, 4000], [7000, 7000, 7000]]]) {
      const lay = grid(dx, dy), r = designStructure(lay, inputs);
      const inner = r.beams.filter((b) => b.hidden);
      expect(inner.length).toBeGreaterThan(0);
      expect(inner.every((b) => (b.fill ?? 0) > 1)).toBe(true);
      const item = validateDesign(lay, r, inputs).items.find((i) => i.id === "hourdi-weight");
      expect(item?.status, item?.detail).toBe("pass");
    }
  });

  it("a solid slab's beams carry nothing of this", () => {
    const lay = grid([5000, 5000], [5000, 5000]), r = designStructure(lay, { ...inputs, system: "solid" });
    expect(r.beams.some((b) => b.fill)).toBe(false);
    expect(validateDesign(lay, r, inputs).items.some((i) => i.id === "hourdi-weight")).toBe(false);
  });

  it("P-186: the hollow blocks are in the building's weight for the earthquake", () => {
    // (the columns as the floor counts them: grown for the drift they would weigh more, P-313)
    const lay = grid([5000, 5000, 5000], [5000, 5000, 5000]), r = designStructure(lay, { ...inputs, columnsFromModel: false }), n = inputs.floors, A = 225;
    // what the weight holds beside the blocks: the floor's concrete, its finishes, and the code's share of the live load
    const rest = r.quantities.concrete * 25 + A * inputs.floorCover + ECP201.liveMass[inputs.buildingType] * inputs.liveLoad * A;
    // the blocks as drawn: 5 m less at least 30 cm at each side, 0.8 × 0.8 of the plan, the slab's depth less 5 cm
    const most = 9 * 4.4 * 4.4 * 0.64 * ((r.slabThickness - 50) / 1000) * 8;
    const blocks = r.lateral!.weight / n - rest;
    expect(blocks).toBeGreaterThan(0.6 * most);
    expect(blocks).toBeLessThan(1.02 * most);
  });

  it("P-180: no block is drawn inside a hidden beam's width", () => {
    const lay = grid([7000, 7000, 7000], [7000, 7000, 7000]), r = designStructure(lay, inputs);
    const widest = Math.max(...r.beams.filter((b) => b.hidden && b.id.startsWith("BY1")).map((b) => b.b));
    expect(widest).toBeGreaterThan(600); // wider than the 30 cm each side the blocks used to keep
    const sheet = slabSheet(lay, r);
    const blocks = sheet.items.flatMap((q) => (q.k === "rect" && q.layer === "SLAB-BOT" ? [[q.x, q.x + q.w]] : [])).sort((a, b) => a[0] - b[0]);
    expect(blocks.length).toBeGreaterThan(50);
    // the clear bands between the panels' blocks, on the building
    let reach = blocks[0][1];
    const gaps: number[] = [];
    for (const [a, b] of blocks) { if ((a - reach) * sheet.scale > 300) gaps.push((a - reach) * sheet.scale); reach = Math.max(reach, b); }
    expect(gaps.length).toBe(2);
    for (const g of gaps) expect(g).toBeGreaterThanOrEqual(widest);
  });
});

describe("the ribs", () => {
  it("P-181: the top bars over the long direction's beams are enough too", () => {
    const lay = grid([4000, 4000, 4000], [6000, 6000, 6000]), r = designStructure(lay, inputs);
    const s = r.slabs.find((q) => q.id === "P11")!;
    expect(s.rib!.dir).toBe("both");
    // 4 × 6 m: the long direction takes 1 / (1 + 1.5⁴) of the load over 6 m, hogging w L² / 10
    const m = (((1 / (1 + 1.5 ** 4)) * s.wu * 0.5 * 36) / 10) * 1e6, As = s.rib!.topBar!.area, d = s.thickness - 30;
    const T = (As * inputs.fy) / 1.15, a = T / (0.45 * inputs.fcu * 500);
    expect(T * (d - a / 2)).toBeGreaterThanOrEqual(0.95 * m);
    expect(validateDesign(lay, r, inputs).items.find((i) => i.id === "ribs")?.status).toBe("pass");
  });

  it("P-182: a rib does not go on into ribs that run across it", () => {
    // 4 × 7 m panels have ribs along X; the 7 × 4 m one beside them along Y
    const lay = grid([4000, 7000], [7000]);
    lay.slabs[1] = { ...lay.slabs[1], max: { x: 11000, y: 4000 } };
    const runs = runsOf([], lay.slabs), asRibs = (q: { id: string }) => (q.id === "P00" ? ("X" as const) : ("Y" as const));
    expect(runs(lay.slabs[1])).toBe("all");
    expect(ribGoesOn(lay.slabs[0], "X", 1, lay.slabs, asRibs)).toBe(false);
    expect(ribGoesOn(lay.slabs[0], "X", 1, lay.slabs, () => "X")).toBe(true);
    expect(ribGoesOn(lay.slabs[0], "X", 0, lay.slabs, () => "X")).toBe(false); // the façade
  });

  it("P-183: the bar schedule counts the ribs' top bars in both directions", () => {
    const lay = grid([5000, 5000, 5000], [5000, 5000, 5000]), r = designStructure(lay, inputs);
    const s = r.slabs.find((q) => q.id === "P11")!;
    const rows = barSchedule(lay, r, inputs, []).rows.filter((q) => q.element === "rib" && q.mark === "P11" && q.bar === "top");
    const bars = rows.reduce((n, q) => n + q.perMember * q.members, 0);
    expect(bars).toBe(2 * 10 * s.rib!.topBar!.count); // 5 m / 50 cm = 10 ribs each way
  });
});

describe("a balcony in front of a hourdi floor", () => {
  const balcony = (length: number): Layout => {
    const lay = grid([4000, 4000], [7000]); // ribs along X; the balcony on the bottom side, along Y
    lay.cantilevers = [{ id: "K1", beamId: "BX00", side: "-Y", min: { x: 2000 - length / 2, y: -1500 }, max: { x: 2000 + length / 2, y: 0 }, projection: 1500, length }];
    return lay;
  };

  it("P-184: ribs along the façade do not hold it: ribs are added across, drawn, and said", () => {
    const lay = balcony(3000), r = designStructure(lay, inputs), s = r.slabs.find((q) => q.id === "P00")!, k = r.cantilevers![0];
    expect(s.rib!.dir).toBe("X");
    expect(s.rib!.crossAt!.length).toBeGreaterThanOrEqual(7); // every 50 cm along 3 m
    expect(s.rib!.solidSides!.bottom).toBeGreaterThanOrEqual(300);
    expect(k.ribsAdded).toBe(true);
    expect(k.anchorBack).toBeGreaterThanOrEqual(7000); // to the next beam
    // the top bars take the balcony's moment in the 50 cm each rib stands for
    const d = s.thickness - 30, T = ((k.top.area * 0.5) * inputs.fy) / 1.15, a = T / (0.45 * inputs.fcu * 500);
    expect(T * (d - a / 2)).toBeGreaterThanOrEqual(0.95 * k.mu * 0.5 * 1e6);
    expect(r.warnings.some((w) => w.startsWith("balcony-ribs-added:K1"))).toBe(true);
    expect(JSON.stringify(slabSheet(lay, r).items)).toContain("RIBS BEHIND BALCONY");
  });

  it("P-187: a balcony of another floor is warned about like the design floor's", () => {
    const lay = grid([4000, 4000], [7000]), up = balcony(3000);
    const ids = Object.fromEntries(up.columns.map((c) => [c.id, c.id]));
    const r = designStructure(lay, inputs, { otherFloors: [{ layout: up, ids, ended: [], title: "upper", count: 1 }] });
    expect(r.cantilevers ?? []).toHaveLength(0);
    expect(r.otherFloors![0].cantilevers!).toHaveLength(1);
    expect(r.warnings.some((w) => w.startsWith("balcony-ribs-added:F1-K1"))).toBe(true);
    // with nothing behind its beam: torsion, said for that floor too
    const bare = { ...up, slabs: up.slabs.slice(1) };
    const q = designStructure(lay, inputs, { otherFloors: [{ layout: bare, ids, ended: [], title: "upper", count: 1 }] });
    expect(q.warnings.some((w) => w.startsWith("balcony-torsion-designed:F1-K1"))).toBe(true);
    // …and that floor's own beam is the one designed for it
    const k = q.otherFloors![0].cantilevers![0];
    expect(k.twisted).toBe(true);
    expect(q.otherFloors![0].beams.find((b) => b.id === k.beamId)!.twist!.t).toBeGreaterThan(0);
  });

  it("P-185: a short balcony in the middle of its beam loads it by where it stands, and the total is kept", () => {
    const lay = balcony(2000), full = balcony(4000), t = 250;
    const avg = cantileverBeamLoads(lay, t, inputs).get("BX00")!, worst = cantileverBeamLoads(lay, t, inputs, true).get("BX00")!;
    const w = cantileverBeamLoads(full, t, inputs).get("BX00")!;
    expect(avg).toBeCloseTo(w / 2, 6); // the same total, for the columns
    // half the span loaded, in the middle: M = w c (2L − c) / 8 = 0.75 of the full one, not a half
    expect(worst).toBeGreaterThanOrEqual(0.75 * w - 1e-6);
    expect(cantileverBeamLoads(full, t, inputs, true).get("BX00")!).toBeCloseTo(w, 1);
  });
});
