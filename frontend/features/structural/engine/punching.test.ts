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
import { punchingStirrups, stirrupPieces, stirrupVolume, type StirrupAsk } from "./punchingStirrups";
import { TEST_INPUTS } from "./testInputs";
import { withCode } from "./codes/active";
import { ECP203_RULES } from "./codes/ecp203";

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
/** columns small enough for drops: where the earthquake is stronger the drift asks for larger ones (P-313) */
const mild: DesignInputs = { ...inputs, floors: 3, seismicZone: 1 };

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
    const lay = three(6000), r = designStructure(lay, mild);
    const text = buildDrawingSet(lay, r, [], mild, { project: "t", date: "-" }).sheets.flatMap((s) => s.items).flatMap((i) => (i.k === "text" ? [i.en] : []));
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
    const lay = three(6000), r = designStructure(lay, mild), set = buildDrawingSet(lay, r, [], mild, { project: "t", date: "-" });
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
    // (sized for their loads alone: for the drift they would keep one section all the way up, P-313)
    const tall = { ...inputs, floors: 8, floorsPerGroup: 2, columnsFromModel: false }, lay = grid([6000, 6000], [6000, 6000]), r = designStructure(lay, tall);
    const low = r.columns.find((c) => c.id === "C11")!, top = columnLevels(lay, r, tall).find((l) => l.type === low.type)!.levels;
    const at7 = top.find((l) => l.fromFloor <= 7 && l.toFloor >= 7)!;
    expect(at7.t).toBeLessThan(low.t);
    // the same building with one section all the way up: the smaller column needs a drop, or has the higher ratio
    const same = designStructure(lay, { ...tall, floorsPerGroup: 8 }).punching!.find((p) => p.id === "C11")!, here = r.punching!.find((p) => p.id === "C11")!;
    expect((here.drop && !same.drop) || here.ratio > same.ratio).toBe(true);
  });
});

describe("P-293: stirrups carry the punching where the slab and its drop panel do not (ECP 203-2025, Eq. 4-47)", () => {
  // a stair well along one long side of an inner column: 44 % of its perimeter is lost
  const well = (l: number) => ({ ...three(l), openings: [{ at: { x: l, y: l + 1010 }, w: 2400, h: 1500, kind: "well" as const }] }) as Layout;
  const two = { ...inputs, floors: 2, liveLoad: 5 } as DesignInputs;
  const lay = well(8000), r = designStructure(lay, two), row = r.punching!.find((q) => q.id === "C11")!, s = row.stirrups!;
  /** an inner column 400 × 400 in bays of 8 m, d = 270, nothing in the way */
  const ask = (x: Partial<StirrupAsk> = {}): StirrupAsk => ({
    half: { x: 200, y: 200 }, at: { x: 0, y: 0 }, t: 300, d: 270, q: 1.5, vu: (1.5 * 4 * 670 * 270) / 1000, b0: 4 * 670, alpha: 4, fcu: 25, counted: () => true, free: () => true,
    sides: { left: true, right: true, up: true, down: true }, bays: { left: 8000, right: 8000, up: 8000, down: 8000 }, ...x,
  });
  const area = (d: number) => (Math.PI * d * d) / 4, root = Math.sqrt(25 / 1.5);

  it("a column that failed with its drop stands with stirrups, and no other column has any", () => {
    expect(row.ok).toBe(true);
    expect(row.ratio).toBeLessThanOrEqual(1);
    expect(s.q).toBeGreaterThan(0.316 * root); // more than concrete alone may ever carry
    expect(r.punching!.filter((q) => q.stirrups).map((q) => q.id)).toEqual(["C11"]);
    expect(r.warnings).toContain("flat-punching-stirrups");
  });

  it("DL-12: the cage at a column has its bars' numbers on the slab sheet", () => {
    const set = buildDrawingSet(lay, r, [], two, { project: "t", date: "-" }), rows = barSchedule(lay, r, two, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft }).rows.filter((q) => q.mark === "PS-C11");
    const said = set.sheets.flatMap((q) => { const t = q.items.filter((i) => i.k === "text"); return t.flatMap((i, k) => (i.k === "text" && i.en.startsWith("PS-C11:") ? [t[k + 1]] : [])); });
    expect(rows.length).toBeGreaterThan(0);
    expect(said.map((i) => (i.k === "text" ? i.en : ""))).toContain(`[${rows[0].no}–${rows[rows.length - 1].no}]`);
  });

  it("the strength by hand: 0.12 of the concrete and the legs that cross, never over 0.45", () => {
    const b0 = 4 * 670, k = withCode("EG", () => punchingStirrups(ask()))!;
    const legs = k.arms.reduce((n, a) => n + a.legs, 0), qs = (legs * area(k.dia) * (240 / 1.15)) / (k.s * b0);
    expect(k.crossing).toBe(legs);
    expect(k.qu).toBeCloseTo(Math.min(0.45 * root, 0.12 * root + qs), 6);
    expect(k.qu).toBeGreaterThanOrEqual(1.5);
    expect(k.qMax).toBeCloseTo(1.837, 3);
    // over the most the code allows, no steel is enough
    expect(withCode("EG", () => punchingStirrups(ask({ q: 1.84 })))).toBeNull();
  });

  it("the cages keep the figure's rules: rows, legs, reach", () => {
    const k = withCode("EG", () => punchingStirrups(ask()))!;
    expect(k.arms).toHaveLength(4);
    expect(k.s).toBeLessThanOrEqual(270 / 2);
    for (const a of k.arms) {
      expect(a.rows).toBeGreaterThanOrEqual(2);
      expect(a.legs % 2).toBe(0);
      expect(a.width / (a.legs - 1)).toBeLessThanOrEqual(2 * 270);
      expect(a.reach).toBeGreaterThanOrEqual(8000 / 6 - 1e-6);
      expect(a.reach).toBeLessThanOrEqual(8000 / 4 + 1e-6);
      expect(a.reach).toBeCloseTo(a.face + k.s / 2 + (a.rows - 1) * k.s, 6);
    }
    // outside the last row, by hand: the eight-sided line of the figure with the concrete alone
    const e = k.arms[0].reach + 135, line = 4 * 400 + 4 * Math.SQRT2 * (e - 200);
    expect(k.outside).toBeCloseTo((1.5 * 4 * 670) / line / Math.min(0.316 * root, 0.8 * ((4 * 270) / line + 0.2) * root), 2);
  });

  it("where the code's rules leave no room there are none: a thin slab, a short bay beside a long one, a side with no cage", () => {
    expect(withCode("EG", () => punchingStirrups(ask({ t: 249 })))).toBeNull();
    // a sixth of 8 m is past a quarter of 2.7 m
    expect(withCode("EG", () => punchingStirrups(ask({ bays: { left: 8000, right: 8000, up: 2700, down: 8000 } })))).toBeNull();
    // something stands in the way of one cage while that side is still counted: never a bare side
    expect(withCode("EG", () => punchingStirrups(ask({ free: (b) => b.x1 <= 300 })))).toBeNull();
    // the side the opening takes whole needs none, the other three have theirs
    expect(s.arms.map((a) => a.side).sort()).toEqual(["down", "left", "right"]);
  });

  it("only the Egyptian code's rules are written: another code's project has none", () => {
    for (const profile of ["US", "SA", "UK"] as const) expect(withCode(profile, () => punchingStirrups(ask())), profile).toBeNull();
    const us = designStructure(lay, { ...two, profile: "US", fcu: 28, fy: 420, sds: 0.21, sd1: 0.13, windSpeed: 45 } as DesignInputs);
    expect(us.punching!.some((q) => q.stirrups)).toBe(false);
  });

  it("a cage stays inside its drop panel, with the section outside it", () => {
    const q = row.panel!, d = Math.round(r.slabThickness * 1.5) - 30, room = { left: 8000 - q.min.x, right: q.max.x - 8000, up: q.max.y - 8000, down: 8000 - q.min.y };
    for (const a of s.arms) expect(a.reach + d / 2).toBeLessThanOrEqual(room[a.side] + 1e-6);
  });

  it("they are in the bar schedule, the quantities, the sheets and the calculation records", () => {
    const pieces = stirrupPieces(s), rows = barSchedule(lay, r, two, columnLevels(lay, r, two)).rows.filter((q) => q.mark === "PS-C11");
    expect(rows.reduce((n, q) => n + q.perMember, 0)).toBeGreaterThanOrEqual(pieces.reduce((n, q) => n + q.count, 0));
    expect(rows.every((q) => q.dia === s.dia || q.dia === 10)).toBe(true);
    // legs: every row of a cage is closed stirrups, one outer and the inner ones
    const closed = pieces.filter((q) => q.kind !== "bar").reduce((n, q) => n + q.count, 0);
    expect(closed).toBe(s.arms.reduce((n, a) => n + (a.rows * a.legs) / 2, 0));
    const without = r.punching!.map((q) => (q.id === "C11" ? { ...q, stirrups: undefined } : q));
    expect(dropQuantities(r.punching).steel - dropQuantities(without).steel).toBeCloseTo(stirrupVolume(s), 9);
    expect(stirrupVolume(s) * 7850).toBeGreaterThan(50);
    const set = buildDrawingSet(lay, r, [], two, { project: "t", date: "-" });
    const sheet = set.sheets.find((q) => q.items.some((i) => i.k === "text" && /PUNCHING STIRRUPS/.test(i.en)))!;
    expect(sheet.items.some((i) => i.k === "text" && i.en.startsWith("PS-C11: "))).toBe(true);
    expect(barsOutsideConcrete(sheet)).toEqual([]);
    const rec = r.records!.find((q) => q.rule === ECP203_RULES.punchingSteel.id)!;
    expect(rec.subject.en).toContain("C11");
    expect(rec.check!.ok).toBe(true);
  });

  it("a floor that stood with its drops alone is as it was", () => {
    const plain = designStructure(three(8000), two);
    expect(plain.punching!.some((q) => q.drop)).toBe(true);
    expect(plain.punching!.some((q) => q.stirrups)).toBe(false);
    expect(plain.warnings).not.toContain("flat-punching-stirrups");
  });
});
