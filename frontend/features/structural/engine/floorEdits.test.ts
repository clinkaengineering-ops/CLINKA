import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { DEFAULT_INPUTS, PRESETS, designStructure } from "./design";
import { proposeWithSystems } from "./systemChoice";
import { finishLayout, layoutWithEdits, readPlan } from "./planLayout";
import { applyFloorEdits, freeOn, hasFloorEdits, TO_ROOF, type FloorSource } from "./floorEdits";
import { addAxisAt, deleteElements, drawColumnOn, drawElement, moveAxisTo, patchElement, setColumnTop, toggleColumnAt, type EditContext } from "./editOps";
import { NO_EDITS, isEdited, type LayoutEdits } from "./edits";
import { columnsThroughFloors } from "./buildingFloors";
import { layoutOnFloor } from "./floorDesign";
import { columnsStanding, realFloors } from "./floorSet";
import { buildModel } from "./buildingModel";
import { concreteSolids, edgePieces, floorDetail } from "./solids";
import { beamUid } from "./freeElements";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, DesignResult, Layout, Pt } from "./types";

const inputs = { ...DEFAULT_INPUTS, ...PRESETS.villa, ...TEST_INPUTS, buildingType: "villa", system: "solid", floors: 4 } as DesignInputs;
const loaded = readPlan("villa.dxf", "الدور الأرضي", parseDxf(sampleVillaDxf()));

/** the page's own path: reading → proposal → the edits → the floors → the design */
function build(edits: LayoutEdits, o: { inputs?: DesignInputs; mezzanine?: boolean } = {}) {
  const inp = o.inputs ?? inputs;
  const opts = { edges: loaded.edges, offAxisWalls: loaded.offAxis, archAxes: loaded.axes ?? undefined };
  const auto = finishLayout(proposeWithSystems(loaded.walls, loaded.doors, inp, opts), loaded, inp);
  const layout = layoutWithEdits(loaded, auto, edits, inp, opts);
  const sources: FloorSource[] = [];
  if (o.mezzanine) {
    const check = columnsThroughFloors(layout, loaded.walls, [{ title: "m", same: false, drawing: loaded.drawing }]).floors[0].check!;
    const make = (e?: LayoutEdits) => layoutOnFloor(layout, check, inp, { edits: e });
    sources.push({ title: "ميزانين", count: 1, below: true, lay: make(), make });
  }
  const floors = applyFloorEdits(inp.floors, layout, sources, edits, (e) => layoutWithEdits(loaded, auto, edits, inp, opts, e));
  const design = designStructure(layout, inp, { otherFloors: floors.others, ...(floors.roof ? { roof: floors.roof } : {}) });
  const ctx = (floor = "", all = false): EditContext => ({ auto, layout, floor, all, ofDesign: !floor || !(o.mezzanine && floor === "1") });
  return { auto, layout, floors, design, ctx, real: realFloors(layout, design, inp), inp };
}
const slab = (b: ReturnType<typeof build>, k: number) => b.real.find((f) => f.slabs.includes(k))!;
const hasBeam = (l: Layout, uid: string) => l.beams.some((q) => beamUid(q) === uid);
const near = (a: Pt, b: Pt, d = 5) => Math.hypot(a.x - b.x, a.y - b.y) < d;
/** the concrete the 3-D view draws, one storey's */
const solidsOf = (b: ReturnType<typeof build>) => {
  const m = buildModel(b.layout, b.design, b.inp)!;
  return concreteSolids(m, [], null, b.layout.openings ?? [], (f) => edgePieces(b.layout, b.design, f), floorDetail(b.layout, b.design, b.inp));
};
const beamInSolids = (b: ReturnType<typeof build>, at: Pt, storey: number) => solidsOf(b).some((s) => s.kind === "beam" && s.storey === storey && Math.hypot(s.cx - at.x / 1000, s.cy - at.y / 1000) < Math.max(s.sx, s.sy) / 2 + 0.05 && Math.min(Math.abs(s.cx - at.x / 1000), Math.abs(s.cy - at.y / 1000)) < 0.2);

const plain = build(NO_EDITS);
/** an inner beam with a slab on both sides */
const inner = plain.layout.beams.find((b) => (b.axis === "X" ? b.line > 0 && b.line < plain.layout.grid.y.length - 1 : b.line > 0 && b.line < plain.layout.grid.x.length - 1) && !b.carriesWall) ?? plain.layout.beams[0];
const uid = beamUid(inner), mid = { x: (inner.a.x + inner.b.x) / 2, y: (inner.a.y + inner.b.y) / 2 };
const delBeam = { t: "beam" as const, axis: inner.axis, line: inner.line, from: inner.from, to: inner.to };

describe("the engineer's edits, floor by floor", () => {
  it("with no edits the floors are exactly what they were", () => {
    expect(plain.floors.others).toEqual([]);
    expect(plain.floors.roof).toBeUndefined();
    const m = build(NO_EDITS, { mezzanine: true });
    expect(m.floors.others[0].levels).toBeUndefined();
  });

  it("a beam deleted on one floor is gone there, in 3-D too, and stays on the others", () => {
    const e = deleteElements(NO_EDITS, plain.ctx("2"), [delBeam]);
    const b = build(e);
    expect(hasBeam(slab(b, 2).layout, uid)).toBe(false);
    for (const k of [1, 3, 4]) expect(hasBeam(slab(b, k).layout, uid)).toBe(true);
    expect(b.real.flatMap((f) => f.slabs).sort()).toEqual([1, 2, 3, 4]);
    expect(beamInSolids(b, mid, 1)).toBe(false);
    for (const st of [0, 2, 3]) expect(beamInSolids(b, mid, st)).toBe(true);
  });

  it("a beam deleted on every floor is on none — a floor with a plan of its own included", () => {
    const m = build(NO_EDITS, { mezzanine: true });
    expect(hasBeam(slab(m, 1).layout, uid)).toBe(true);
    // on the design floor alone the mezzanine keeps it: the old fault, now something the engineer chooses
    const one = build(deleteElements(NO_EDITS, m.ctx(""), [delBeam]), { mezzanine: true });
    expect(hasBeam(slab(one, 1).layout, uid)).toBe(true);
    const all = build(deleteElements(NO_EDITS, m.ctx("", true), [delBeam]), { mezzanine: true });
    for (const k of [1, 2, 3, 4]) expect(hasBeam(slab(all, k).layout, uid)).toBe(false);
    for (const st of [0, 1, 2, 3]) expect(beamInSolids(all, mid, st)).toBe(false);
  });

  it("saved, reopened and laid out again it stays deleted — with other design data too", () => {
    const e = deleteElements(NO_EDITS, plain.ctx("", true), [delBeam]);
    const back = JSON.parse(JSON.stringify(e)) as LayoutEdits;
    expect(isEdited(back) && hasFloorEdits({ ...back })).toBe(true);
    expect(hasBeam(build(back).layout, uid)).toBe(false);
    // axes added in front of it by the engineer: its number changes, its place does not
    const b1 = build(back);
    const e2 = addAxisAt(back, b1.ctx(), inner.axis === "X" ? "Y" : "X", (inner.axis === "X" ? b1.layout.grid.y : b1.layout.grid.x)[0].pos + 900)!;
    const b2 = build(e2);
    for (const k of [1, 2, 3, 4]) expect(hasBeam(slab(b2, k).layout, uid)).toBe(false);
  });

  it("the axes proposed again for another span do not move a deletion to another beam", () => {
    const e = deleteElements(NO_EDITS, plain.ctx(), [delBeam]);
    // the proposal as another reading would give it: one axis more, before the beam
    const extra = { ...e, on: { x: e.on?.x ?? [], y: e.on?.y ?? [] } };
    expect(extra.on.x.length).toBeGreaterThan(1);
    const shifted: LayoutEdits = { ...e, on: { x: extra.on.x.slice(1), y: extra.on.y }, beams: Object.fromEntries(Object.entries(e.beams ?? {}).map(([k, v]) => { const m = /^([XY]):(\d+),(\d+)$/.exec(k)!; return m[1] === "X" ? [`X:${m[2]},${+m[3] - 1}`, v] : [`Y:${+m[2] - 1},${m[3]}`, v]; })) };
    const onX = Object.keys(shifted.beams!).every((k) => !/-/.test(k));
    if (onX) expect(hasBeam(build(shifted).layout, uid)).toBe(false);
  });

  it("an axis moved takes the floors' edits with it", () => {
    const e = deleteElements(NO_EDITS, plain.ctx("2"), [delBeam]);
    const key = inner.axis === "X" ? "y" : "x", pos = plain.layout.grid[key][inner.line].pos;
    const b = build(moveAxisTo(e, build(e).ctx(), inner.axis === "X" ? "Y" : "X", inner.line, pos + 400));
    const at = (l: Layout) => l.beams.some((q) => q.axis === inner.axis && Math.abs((inner.axis === "X" ? q.a.y : q.a.x) - pos - 400) < 2 && Math.min(q.from, q.to) <= inner.from && Math.max(q.from, q.to) >= inner.to);
    expect(at(slab(b, 1).layout)).toBe(true);
    expect(at(slab(b, 2).layout)).toBe(false);
  });

  it("a column added stands in every storey, at its place, in 3-D", () => {
    const p = plain.layout.slabs.map((s) => ({ x: Math.round((s.min.x + s.max.x) / 2), y: Math.round((s.min.y + s.max.y) / 2) }))[0];
    const b = build(drawColumnOn(NO_EDITS, { uid: "fc-1", at: p, w: 300, h: 300 }));
    const c = b.layout.columns.find((q) => q.freeUid === "fc-1")!;
    expect(near(c.at, p, 300)).toBe(true);
    for (const k of [1, 2, 3, 4]) expect(slab(b, k).layout.columns.some((q) => near(q.at, c.at))).toBe(true);
    const cols = solidsOf(b).filter((s) => s.kind === "column" && Math.hypot(s.cx - c.at.x / 1000, s.cy - c.at.y / 1000) < 0.31);
    expect(new Set(cols.map((s) => s.storey)).size).toBe(4);
  });

  it("a column taken out on the third slab stops under it: it is on no slab above, and in no storey above", () => {
    const c = plain.layout.columns.find((q) => q.xi > 0 && q.yi > 0) ?? plain.layout.columns[0];
    const e = deleteElements(NO_EDITS, plain.ctx("3"), [{ t: "col", xi: c.xi, yi: c.yi }]);
    const b = build(e);
    const on = (k: number) => slab(b, k).layout.columns.some((q) => near(q.at, c.at));
    expect([1, 2, 3, 4].map(on)).toEqual([true, true, false, false]);
    expect(columnsStanding(b.layout, b.design, b.inp).map((s) => s.has(c.id))).toEqual([true, true, false, false]);
    // clicked again on that floor it goes on up
    const up = toggleColumnAt(e, { ...b.ctx("3") }, c.xi, c.yi, undefined);
    expect(slab(build(up), 4).layout.columns.some((q) => near(q.at, c.at))).toBe(true);
    expect(setColumnTop(e, c.at, undefined).columnTops).toBeUndefined();
  });

  it("a column the plan above does not reach goes up to the roof when the engineer says so, and only then", { timeout: 20_000 }, () => {
    // the upper floor is a set-back: its plan is the part of the villa left of the axis at 10 m
    const c = plain.layout.columns.reduce((a, q) => (q.at.x + q.at.y > a.at.x + a.at.y ? q : a));
    const small = { ...loaded.drawing, segments: loaded.drawing.segments.filter((s) => Math.max(s.a.x, s.b.x) <= 10500).concat([{ a: { x: 9875, y: 0 }, b: { x: 9875, y: 12000 }, layer: "A-WALL" }, { a: { x: 10125, y: 0 }, b: { x: 10125, y: 12000 }, layer: "A-WALL" }, { a: { x: 0, y: -125 }, b: { x: 10125, y: -125 }, layer: "A-WALL" }, { a: { x: 0, y: 125 }, b: { x: 10125, y: 125 }, layer: "A-WALL" }, { a: { x: 0, y: 11875 }, b: { x: 10125, y: 11875 }, layer: "A-WALL" }, { a: { x: 0, y: 12125 }, b: { x: 10125, y: 12125 }, layer: "A-WALL" }]) };
    const run = (edits: LayoutEdits) => {
      const two = { ...inputs, floors: 3 } as DesignInputs, base = build(edits, { inputs: two });
      const check = columnsThroughFloors(base.layout, loaded.walls, [{ title: "u", same: false, drawing: small }]).floors[0].check!;
      const make = (e?: LayoutEdits) => layoutOnFloor(base.layout, check, two, { edits: e });
      const floors = applyFloorEdits(3, base.layout, [{ title: "علوي", count: 1, lay: make(), make }], edits, (e) => layoutWithEdits(loaded, base.auto, edits, two, { edges: loaded.edges, offAxisWalls: loaded.offAxis, archAxes: loaded.axes ?? undefined }, e));
      const design = designStructure(base.layout, two, { otherFloors: floors.others, ...(floors.roof ? { roof: floors.roof } : {}) });
      const real = realFloors(base.layout, design, two);
      return { ctx: base.ctx, design, standing: columnsStanding(base.layout, design, two).map((s) => s.has(c.id)), on: [1, 2, 3].map((k) => real.find((f) => f.slabs.includes(k))!.layout.columns.some((q) => near(q.at, c.at))) };
    };
    const before = run(NO_EDITS);
    expect(before.on).toEqual([true, false, false]);
    const up = run(setColumnTop(NO_EDITS, c.at, TO_ROOF));
    expect(up.on).toEqual([true, true, true]);
    expect(up.standing).toEqual([true, true, true]);
    expect(run(setColumnTop(NO_EDITS, c.at, 2)).on).toEqual([true, true, false]);
    // clicked on the roof, where the plan has none: the same
    expect(run(toggleColumnAt(NO_EDITS, before.ctx("3"), c.xi, c.yi, undefined)).on).toEqual([true, true, true]);
    expect(run(setColumnTop(NO_EDITS, c.at, undefined)).on).toEqual(before.on);
  });

  it("P-246: an edit on all the floors leaves the ceiling of the rooms on the roof as it is; one made on that slab changes it", () => {
    const rooms = { lay: { layout: { ...plain.layout, slabs: plain.layout.slabs.slice(0, 1) }, ids: {}, ended: [] }, make: (e: LayoutEdits) => ({ layout: plain.layout, ids: { own: Object.keys(e.beams ?? {}).join() }, ended: [] }) };
    const run = (edits: LayoutEdits) => applyFloorEdits(3, plain.layout, [], edits, () => plain.layout, rooms).roof;
    const off = { columns: {}, beams: { "X:0,0": false } };
    expect(run(NO_EDITS)).toBe(rooms.lay);
    expect(run({ ...NO_EDITS, floors: { "*": off } })).toBe(rooms.lay);
    expect(run({ ...NO_EDITS, floors: { "1": off } })).toBe(rooms.lay);
    expect(run({ ...NO_EDITS, floors: { "3": off } })?.ids).toEqual({ own: "X:0,0" });
  });

  it("an opening and a cut on the roof are on the roof only", () => {
    const s = [...plain.layout.slabs].sort((a, b) => (b.max.x - b.min.x) * (b.max.y - b.min.y) - (a.max.x - a.min.x) * (a.max.y - a.min.y))[0];
    const at = { x: Math.round((s.min.x + s.max.x) / 2), y: Math.round((s.min.y + s.max.y) / 2) };
    const e = drawElement(NO_EDITS, plain.ctx("4"), "openings", { uid: "fo-1", at, w: 900, h: 900 });
    const b = build(e);
    const open = (k: number) => (slab(b, k).layout.openings ?? []).some((o) => near(o.at, at));
    expect([1, 2, 3, 4].map(open)).toEqual([false, false, false, true]);
    expect(b.design.roof?.slabs.length).toBeGreaterThan(0);
  });

  it("a beam drawn for the building can be changed or taken out on one floor, and stays as drawn on the others", () => {
    const s = plain.layout.slabs[0], y = (s.min.y + s.max.y) / 2;
    const drawn = drawElement(NO_EDITS, plain.ctx(), "beams", { uid: "fb-1", a: { x: s.min.x, y }, b: { x: s.max.x, y } });
    const gone = deleteElements(drawn, plain.ctx("2"), [{ t: "free", uid: "fb-1" }]);
    const b = build(gone);
    const there = (k: number) => (slab(b, k).layout.freeBeams ?? []).some((q) => q.uid === "fb-1");
    expect([1, 2, 3].map(there)).toEqual([true, false, true]);
    const wide = patchElement(drawn, plain.ctx("2"), "beams", "fb-1", { width: 400 });
    expect(freeOn(wide, "2", true).beams).toEqual([expect.objectContaining({ uid: "fb-1", width: 400 })]);
    expect(freeOn(wide, "1", true).beams![0].width).toBeUndefined();
    expect(slab(build(wide), 2).design.slopedBeams?.find((q) => q.freeUid === "fb-1")?.b0).toBe(400);
  });

  it("the loads still balance with a floor of its own in the middle", () => {
    const b = build(deleteElements(NO_EDITS, plain.ctx("2"), [delBeam]));
    const fails = (d: DesignResult) => (d.validation?.items ?? []).filter((v) => v.status === "fail").map((v) => v.id);
    expect(fails(b.design).filter((id) => !fails(plain.design).includes(id))).toEqual([]);
    const sum = (d: DesignResult) => d.columns.reduce((t, c) => t + c.pu, 0);
    expect(Math.abs(sum(b.design) / sum(plain.design) - 1)).toBeLessThan(0.05);
  });
});
