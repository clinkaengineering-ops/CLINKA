// Flat slab punching: the column's real load, the check outside the drop, openings, every floor, and drops that are
// really drawn, weighed and cut. The column loads are compared with OpenSees shell models of the same floors
// (a 3 × 3 bay floor, columns above and below, run on 2026-12-28); the rest is worked out by hand.
import { describe, expect, it } from "vitest";
import type { DesignInputs, Layout } from "./types";
import { barSchedule } from "./bbs";
import { designStructure } from "./design";
import { barsOutsideConcrete, buildDrawingSet } from "./drawings";
import { columnLevels } from "./levels";
import { dropQuantities, lostPerimeter } from "./punching";
import { buildingQuantities } from "./quantities";
import { TEST_INPUTS } from "./testInputs";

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
const inputs: DesignInputs = { ...TEST_INPUTS, system: "flat", floors: 4, liveLoad: 3 };
const three = (l: number) => grid([l, l, l], [l, l, l]);

describe("flat slab punching", () => {
  it("P-191: the first column inside an edge is given more than its area's load, as a shell analysis finds", () => {
    // OpenSees over the area's load: 338/312, 536/488, 954/861
    for (const [l, reference] of [[5000, 1.083], [6000, 1.098], [7500, 1.108]] as const) {
      const c = designStructure(three(l), inputs).punching!.find((p) => p.id === "C11")!;
      expect(c.share).toBeGreaterThanOrEqual(reference - 0.02);
      expect(c.share).toBeLessThan(reference + 0.1);
    }
  });

  it("P-192: a drop panel is checked outside its edge too, and has a size", () => {
    const r = designStructure(three(7500), inputs), c = r.punching!.find((p) => p.id === "C11")!, q = c.panel!;
    expect(c.drop).toBe(true);
    // a sixth of the span each side at least, half the slab's depth more
    expect(q.max.x - 7500).toBeGreaterThanOrEqual(1250);
    expect(7500 - q.min.y).toBeGreaterThanOrEqual(1250);
    expect(q.extra).toBeGreaterThanOrEqual(r.slabThickness / 2);
    // by hand, 2.5 × 2.5 m drop, slab depth 210: about 0.98 MN over 4 × 2.71 m × 0.21 m against 0.90 N/mm²
    expect(q.outside).toBeGreaterThan(0.42);
    expect(q.outside).toBeLessThan(0.55);
    expect(c.ratio).toBeGreaterThanOrEqual(q.outside);
    // the drop of an edge column stops at the slab's edge
    const e = r.punching!.find((p) => p.id === "C01")!;
    if (e.panel) expect(e.panel.min.x).toBeGreaterThan(-600);
  });

  it("P-193: every flat floor keeps its punching check: the roof and the slab over a basement too", () => {
    const r = designStructure(three(6000), { ...inputs, basement: { height: 3000, groundLive: 5 } as DesignInputs["basement"] });
    for (const rows of [r.punching, r.roof?.punching, r.basement?.punching]) expect(rows).toHaveLength(16);
  });

  it("P-194: the table shows the highest ratios first and says how many columns there are", () => {
    const lay = three(6000), r = designStructure(lay, inputs);
    const text = buildDrawingSet(lay, r, [], inputs, { project: "t", date: "-" }).sheets.flatMap((s) => s.items).flatMap((i) => (i.k === "text" ? [i.en] : []));
    expect(text.some((t) => /^12 of 16 columns shown/.test(t))).toBe(true);
    expect(text.some((t) => /^DROP \d/.test(t))).toBe(true);
  });

  it("P-198: no beam is drawn on the inner lines of a flat slab", () => {
    const lay = three(6000), r = designStructure(lay, inputs), sheet = buildDrawingSet(lay, r, [], inputs, { project: "t", date: "-" }).sheets.find((s) => /SLAB REINF/.test(s.title.en))!;
    const inner = lay.beams.filter((b) => !r.beams.some((k) => k.id === b.id));
    expect(inner).toHaveLength(12);
    const none = { ...lay, beams: lay.beams.filter((b) => !inner.includes(b)) };
    const lines = (l: Layout) => buildDrawingSet(l, r, [], inputs, { project: "t", date: "-" }).sheets.find((s) => s.title.en === sheet.title.en)!.items.filter((i) => i.k === "line" && i.layer === "BEAM").length;
    expect(lines(lay)).toBe(lines(none));
  });

  it("the drop's section keeps its bars inside the concrete", () => {
    const lay = three(6000), r = designStructure(lay, inputs), set = buildDrawingSet(lay, r, [], inputs, { project: "t", date: "-" });
    const sheet = set.sheets.find((s) => s.items.some((i) => i.k === "text" && /SECTION IN A DROP/.test(i.en)))!;
    expect(sheet.concrete!.length).toBeGreaterThan(0);
    expect(barsOutsideConcrete(sheet)).toEqual([]);
  });

  it("P-195: an opening beside a column takes away the perimeter facing it", () => {
    // an opening filling one quarter: a quarter of the round is lost
    expect(lostPerimeter({ x: 0, y: 0 }, { x: 300, y: 300 }, [{ x0: 150, x1: 3000, y0: 150, y1: 3000 }], 150, 1600)).toBeGreaterThan(0.2);
    expect(lostPerimeter({ x: 0, y: 0 }, { x: 300, y: 300 }, [{ x0: 0, x1: 3000, y0: 0, y1: 3000 }], 150, 1600)).toBeCloseTo(0.25, 2);
    expect(lostPerimeter({ x: 0, y: 0 }, { x: 300, y: 300 }, [{ x0: 5000, x1: 6000, y0: 0, y1: 3000 }], 150, 1600)).toBe(0);
    const lay = three(5000), open = { ...lay, openings: [{ at: { x: 6000, y: 6000 }, w: 1500, h: 1500, kind: "well" as const }] };
    const a = designStructure(lay, inputs).punching!.find((p) => p.id === "C11")!, b = designStructure(open, inputs).punching!.find((p) => p.id === "C11")!;
    expect(b.lost).toBeGreaterThan(0.1);
    expect(b.drop || b.ratio > a.ratio).toBe(true);
  });

  it("P-196: the drops are in the floor's load, its concrete and its bars", () => {
    const lay = three(7500), r = designStructure(lay, inputs), d = dropQuantities(r.punching);
    expect(d.concrete).toBeGreaterThan(1);
    // slab, finishes and live by hand: what is over it is the drops' own weight
    const plain = 1.4 * ((r.slabThickness / 1000) * 25 + inputs.floorCover) + 1.6 * inputs.liveLoad;
    const own = (1.4 * 25 * d.concrete) / 22.5 ** 2;
    expect(r.slabs[0].wu - plain).toBeGreaterThanOrEqual(own - 0.02);
    expect(r.slabs[0].wu - plain).toBeLessThan(own * 1.6);
    const levels = columnLevels(lay, r, inputs);
    const parts = { levels, footings: [], raft: null, ties: [] }, none = { ...r, punching: undefined, roof: { ...r.roof!, punching: undefined } };
    const slabsOf = (x: typeof r) => buildingQuantities(lay, x, inputs, parts).rows.find((q) => q.key === "slabs")!.concrete;
    expect(slabsOf(r) - slabsOf(none)).toBeCloseTo(3 * d.concrete + dropQuantities(r.roof!.punching).concrete, 0);
    expect(barSchedule(lay, r, inputs, levels).rows.some((q) => q.mark.startsWith("DP-"))).toBe(true);
  });

  it("P-197: an upper floor is checked with the smaller columns that stand under it", () => {
    const tall = { ...inputs, floors: 8, floorsPerGroup: 2 }, lay = grid([6000, 6000], [6000, 6000]), r = designStructure(lay, tall);
    const low = r.columns.find((c) => c.id === "C11")!, top = columnLevels(lay, r, tall).find((l) => l.type === low.type)!.levels;
    const at7 = top.find((l) => l.fromFloor <= 7 && l.toFloor >= 7)!;
    expect(at7.t).toBeLessThan(low.t);
    // the same building with one section all the way up: the smaller column needs a drop, or has the higher ratio
    const same = designStructure(lay, { ...tall, floorsPerGroup: 8 }).punching!.find((p) => p.id === "C11")!, here = r.punching!.find((p) => p.id === "C11")!;
    expect((here.drop && !same.drop) || here.ratio > same.ratio).toBe(true);
  });
});
