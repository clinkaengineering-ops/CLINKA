// The structure fits the architect's plan: columns in the walls, slab edges on the façade, a well where the stair climbs,
// no slab over an open yard, and every wall's weight in the earthquake.
import { describe, expect, it } from "vitest";
import { buildModel } from "./buildingModel";
import { addAxisAt } from "./editOps";
import { designStructure } from "./design";
import { NO_EDITS, onOldPlacing, onPlacing } from "./edits";
import { proposeLayout } from "./layout";
import { bareColumns, openCorners, planFit, settledColumns } from "./planFit";
import { RULES } from "./quality/independent";
import { concreteSolids, floorDetail, stairSolids } from "./solids";
import { stairsWithin, type Flight, type Stair } from "./stairs";
import { TEST_INPUTS } from "./testInputs";
import type { Layout, Wall } from "./types";

const inputs = { ...TEST_INPUTS, floors: 3, floorHeight: 3000, buildingType: "residential" as const, maxSpan: 5500, minSpan: 2500 };
const H = (y: number, x0: number, x1: number): Wall => ({ orientation: "H", a: { x: x0, y }, b: { x: x1, y }, thickness: 120 }) as Wall;
const V = (x: number, y0: number, y1: number): Wall => ({ orientation: "V", a: { x, y: y0 }, b: { x, y: y1 }, thickness: 120 }) as Wall;
const segs = (ws: Wall[]) => ws.map((w) => ({ a: w.a, b: w.b, layer: "A-WALL" }));

// A block whose back part is half a metre narrower than its front, and divided elsewhere: the front's middle wall is at
// 4.8 m, the back's at 3.7 m with a light well beside it (3.8–5.8 × 16–19).
const block = [
  H(0, 0, 8900), H(3000, 0, 8900), H(6100, 0, 8900), H(10300, 0, 8900), H(15600, 0, 8400), H(19900, 0, 8400),
  V(0, 0, 19900), V(4800, 0, 10300), V(8900, 0, 10300), V(3700, 10300, 19900), V(8400, 10300, 19900), V(5900, 15600, 19900),
];
const well = { at: { x: 4800, y: 17600 }, w: 2000, h: 2800 };

describe("columns moved into the walls", () => {
  const straight = proposeLayout(block, [], inputs, { edges: segs(block) });
  const fit = settledColumns(block, [], inputs, { edges: segs(block) }, [well]);
  it("P-135: straight axes leave a column in the corridor, a beam across the light well and the slab past the façade; the columns go into the walls", () => {
    const was = planFit(straight, block, [well]);
    expect(was.off.length).toBeGreaterThan(0);
    expect(was.beyond.length).toBeGreaterThan(0);
    expect(fit).not.toBeNull();
    const l = proposeLayout(block, [], inputs, { edges: segs(block), ...fit! });
    expect(planFit({ ...l, columns: l.columns.map((c) => ({ ...c, arch: undefined })) }, block, [well])).toEqual({ off: [], across: [], beyond: [] });
    // the back's slab ends on its own wall
    expect(Math.max(...l.slabs.filter((s) => s.min.y > 10000).map((s) => s.max.x))).toBeLessThan(8500);
    // no column more than before, and the front as it was
    expect(l.columns.length).toBe(straight.columns.length);
    for (const c of straight.columns.filter((q) => q.at.y < 10000)) expect(l.columns.some((q) => Math.hypot(q.at.x - c.at.x, q.at.y - c.at.y) < 100)).toBe(true);
  });
  it("a plan the straight axes fit is left alone, and so is one with the architect's columns", () => {
    const plain = [H(0, 0, 9000), H(4500, 0, 9000), H(9000, 0, 9000), V(0, 0, 9000), V(4500, 0, 9000), V(9000, 0, 9000)];
    expect(settledColumns(plain, [], inputs, { edges: segs(plain) }, [])).toBeNull();
    expect(settledColumns(block, [], inputs, { edges: segs(block), archColumns: fit!.archColumns }, [well])).toBeNull();
  });
  it("P-135: no column is left without a beam, and the floor's outline is still known", () => {
    const l = proposeLayout(block, [], inputs, { edges: segs(block), ...fit! });
    expect(bareColumns(l)).toEqual([]);
    expect(!!l.floorLines).toBe(!!straight.floorLines);
    // the measure itself: take away the beams that come to one column
    const c = l.columns[0], cut = { ...l, beams: l.beams.filter((b) => ![b.a, b.b].some((p) => Math.hypot(p.x - c.at.x, p.y - c.at.y) < 200)) };
    expect(bareColumns(cut)).toContainEqual(c.at);
  });
  it("P-135: the quality report names a beam across an opening and a slab edge past the façade", () => {
    const rule = RULES.find((r) => r.id === "plan-fit")!;
    const read = { drawing: { segments: segs(block) }, walls: block, doors: [], archColumns: [] };
    const run = (layout: Layout) => rule.run({ layout, design: {} as never, inputs, read });
    expect(run({ ...straight, openings: [well] }).verdict).toBe("review");
    expect(run({ ...proposeLayout(block, [], inputs, { edges: segs(block), ...fit! }), openings: [well] }).verdict).toBe("pass");
  });
});

describe("a project edited before columns were moved into the walls", () => {
  const cut = { ...NO_EDITS, columns: { "1,1": false } };
  it("P-140: its columns stay on the placing its edits were made on, and a new project's edits are on the new one", () => {
    expect(onOldPlacing(cut)).toBe(true); // saved before: no mark
    expect(onOldPlacing(NO_EDITS)).toBe(false); // never edited: the new proposal
    // edited again, it is still the old one…
    expect(onOldPlacing(onPlacing(cut, { ...cut, columns: { "1,1": false, "2,1": false } }))).toBe(true);
    // …and a first edit made now takes the new one, and keeps it
    const first = onPlacing(NO_EDITS, cut);
    expect(onOldPlacing(first)).toBe(false);
    expect(onOldPlacing(onPlacing(first, { ...first, columns: {}, beams: { "X:1,0": false } }))).toBe(false);
    // an edit that only changes one floor counts as well
    expect(onOldPlacing({ ...NO_EDITS, floors: { "1": cut } })).toBe(true);
  });
  it("P-140: the engineer is told how many columns were left", () => {
    expect(proposeLayout(block, [], inputs, { edges: segs(block), keptPlaces: 3 }).warnings).toContain("columns-kept:3");
  });
});

describe("an axis added where columns were moved into the walls", () => {
  it("P-141: it gets a column at every beam it crosses, as on straight axes, and undoing it is one edit", () => {
    const fit = settledColumns(block, [], inputs, { edges: segs(block) }, [])!;
    const l = proposeLayout(block, [], inputs, { edges: segs(block), ...fit }), x = 2400;
    const e = addAxisAt(NO_EDITS, { auto: l, layout: l, floor: "", all: true, ofDesign: true }, "X", x)!;
    const out = proposeLayout(block, [], inputs, { edges: segs(block), ...fit, gridX: e.gridX, gridY: l.grid.y.map((g) => g.pos), columnOverrides: e.columns });
    const crossed = l.beams.filter((b) => Math.abs(b.a.y - b.b.y) < 1 && Math.min(b.a.x, b.b.x) < x && Math.max(b.a.x, b.b.x) > x);
    expect(crossed.length).toBeGreaterThan(3);
    expect(out.columns.filter((c) => Math.abs(c.at.x - x) < 1)).toHaveLength(crossed.length);
    expect(out.columns).toHaveLength(l.columns.length + crossed.length);
  });
});

describe("a yard set into the building's corner", () => {
  // the rooms' walls close off 1 × 1 m at the corner; the façades beside it have nothing drawn
  const yard = [H(1000, 0, 1000), V(1000, 0, 1000), H(0, 1000, 8000), H(5000, 0, 8000), H(10000, 0, 8000), V(0, 1000, 10000), V(4000, 0, 10000), V(8000, 0, 10000)];
  const l = proposeLayout(yard, [], inputs);
  it("P-136: the slab is left open there", () => {
    const o = openCorners({ ...l, inside: l.inside.map((r) => r.map(() => true)) }, yard, segs(yard));
    expect(o).toHaveLength(1);
    expect(o[0].at.x).toBeGreaterThan(300);
    expect(o[0].at.x).toBeLessThan(700);
    expect(o[0].kind).toBe("well");
  });
  it("a balcony there, its parapet drawn on the façade, is no yard; nor is a room", () => {
    const all = { ...l, inside: l.inside.map((r) => r.map(() => true)) };
    expect(openCorners(all, yard, [...segs(yard), ...segs([H(0, 0, 1000), V(0, 0, 1000)])])).toEqual([]);
    expect(openCorners(all, yard, segs(yard), [{ at: { x: 500, y: 500 }, w: 900, h: 900 }])).toEqual([]);
  });
});

describe("the stair's well", () => {
  const house = [H(0, 0, 8000), H(5000, 0, 8000), H(10000, 0, 8000), V(0, 0, 10000), V(4000, 0, 10000), V(8000, 0, 10000)];
  const flight = (y: number): Flight => ({ dir: "X", min: { x: 5300, y }, max: { x: 8000, y: y + 1200 }, treads: 9, going: 300, width: 1200 });
  const raw: Stair = { id: "ST1", flights: [flight(5300), flight(8500)], min: { x: 4100, y: 5300 }, max: { x: 9200, y: 9700 } };
  const lift = { at: { x: 6600, y: 7500 }, w: 1300, h: 1300, kind: "shaft" as const };
  const l0 = proposeLayout(house, [], inputs);
  const made = (stairs: Stair[]) => {
    const layout: Layout = { ...l0, stairs, openings: [lift] }, design = designStructure(layout, inputs);
    return { layout, design, solids: concreteSolids(buildModel(layout, design, inputs), [], null, layout.openings, undefined, floorDetail(layout, design, inputs), layout) };
  };
  it("P-137: a landing stops at the building's edge, and the steps are never cut", () => {
    const [s] = stairsWithin([raw], l0);
    expect(s.max.x).toBe(8000);
    expect(s.min.x).toBe(4100);
    expect(s.flights).toEqual(raw.flights);
  });
  it("P-137: a landing in a bay the walls build out past the last axis keeps its room", () => {
    const outer = [H(0, 0, 8000), V(0, 0, 10000), H(10000, 0, 9200), V(8000, 0, 5000), H(5000, 8000, 9200), V(9200, 5000, 10000)];
    expect(stairsWithin([raw], { ...l0, floorLines: segs(outer) })[0].max.x).toBeGreaterThan(9000);
    expect(stairsWithin([raw], { ...l0, floorLines: segs([H(0, 0, 8000), V(0, 0, 10000), H(10000, 0, 8000), V(8000, 0, 10000)]) })[0].max.x).toBeLessThan(8300);
  });
  it("P-137: the slab is open where the stair climbs, a lift in its eye or not — and the quality report says when it is not", () => {
    const good = made(stairsWithin([raw], l0)), rule = RULES.find((r) => r.id === "stair-well")!;
    const holes = good.solids.filter((s) => s.kind === "slab" && s.storey === 0).flatMap((s) => s.holes ?? []);
    expect(Math.max(...holes.map((h) => Math.max(...h.map((q) => q.y)) - Math.min(...h.map((q) => q.y))))).toBeGreaterThan(4);
    expect(rule.run({ ...good, inputs }).verdict).toBe("pass");
    expect(rule.run({ ...good, inputs, solids: good.solids.map((s) => ({ ...s, holes: undefined })) }).verdict).toBe("review");
    expect(rule.run({ ...made([raw]), inputs, solids: good.solids.map((s) => (s.kind === "stair" ? { ...s, cx: s.cx + 1.2 } : s)) }).detail).toContain("past the building's edge");
  });
});

describe("a stair of three flights round a well", () => {
  const f = (dir: "X" | "Y", x0: number, y0: number, x1: number, y1: number, treads: number): Flight => ({ dir, min: { x: x0, y: y0 }, max: { x: x1, y: y1 }, treads, going: 300, width: 1200 });
  // up the left side, along the top, down the plan on the right: 3.9 × 3.0 m
  const three: Stair = { id: "ST1", flights: [f("Y", 0, 0, 1200, 1800, 6), f("Y", 2700, 0, 3900, 1800, 6), f("X", 1200, 1800, 2700, 3000, 5)], min: { x: 0, y: 0 }, max: { x: 3900, y: 3000 } };
  it("P-139: its landings are in the corners, its steps climb one after the other, and nothing leaves its rectangle", () => {
    const s = stairSolids(three, 150, 0, 3, 0);
    for (const q of s) {
      expect(q.cx - q.sx / 2).toBeGreaterThanOrEqual(-1e-6);
      expect(q.cx + q.sx / 2).toBeLessThanOrEqual(3.9 + 1e-6);
      expect(q.cy - q.sy / 2).toBeGreaterThanOrEqual(-1e-6);
      expect(q.cy + q.sy / 2).toBeLessThanOrEqual(3 + 1e-6);
    }
    const landings = s.filter((q) => q.sx > 1 && q.sy > 1);
    expect(landings.map((q) => [q.cx, q.cy].map((v) => Math.round(v * 10) / 10))).toEqual([[0.6, 2.4], [3.3, 2.4]]);
    // one walks from step to step: never more than a landing's length apart on plan, always up
    for (let k = 1; k < s.length; k++) expect(Math.hypot(s[k].cx - s[k - 1].cx, s[k].cy - s[k - 1].cy)).toBeLessThan(1.3);
    const top = s.map((q) => q.cz + q.sz / 2);
    expect([...top].sort((a, b) => a - b)).toEqual(top);
  });
});

describe("the earthquake's weight", () => {
  it("P-138: a wall standing on the slab, on no beam, moves with the floor too", () => {
    const house = [H(0, 0, 9000), H(4500, 0, 9000), H(9000, 0, 9000), V(0, 0, 9000), V(4500, 0, 9000), V(9000, 0, 9000)];
    const l = proposeLayout(house, [], inputs), withWall: Layout = { ...l, slabs: l.slabs.map((s, k) => (k ? s : { ...s, wallLoad: 40 })) };
    const d = designStructure(l, inputs), w = (layout: Layout) => designStructure(layout, inputs).lateral!.storeys.map((s) => s.w);
    expect(d.lateral).toBeTruthy();
    const a = w(l), b = w(withWall);
    // the two floors take all of it, the roof the upper half of its storey's
    expect(b[0] - a[0]).toBeGreaterThan(39);
    expect(b[2] - a[2]).toBeGreaterThan(19);
    expect(b[2] - a[2]).toBeLessThan(b[0] - a[0]);
  });
});
