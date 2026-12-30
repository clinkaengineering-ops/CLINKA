// The slab over a buried basement is the floor the ground storey stands on: it is made from the ground floor's own plan,
// whatever plan the columns start from (P-317). The file here is made up: the ground floor is the left half of the
// building alone, so which plan a slab was made from shows in the loads of the columns on the right.
import { describe, expect, it } from "vitest";
import type { DesignInputs, ParsedDrawing, Segment } from "./types";
import { listFloors } from "./buildingFloors";
import { cropToSheet, type Sheet } from "./sheets";
import { finishLayout, readPlan } from "./planLayout";
import { proposeWithSystems } from "./systemChoice";
import { designExtras, groundPlanOf, otherPlans, throughFloors, type BuildingPlans } from "./wholeBuilding";
import { applyFloorEdits } from "./floorEdits";
import { NO_EDITS } from "./edits";
import { layoutWithEdits } from "./planLayout";
import { designStructure } from "./design";
import { buildModel } from "./buildingModel";
import { realFloors } from "./floorSet";
import { buildDrawingSet } from "./drawings";
import { barSchedule } from "./bbs";
import { TEST_INPUTS } from "./testInputs";

const seg = (ax: number, ay: number, bx: number, by: number, layer: string): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, layer });
const WIDE = 10000, H = 6000, PITCH = 20000;
function sheetOf(k: number, title: string, wallX: number, W = WIDE) {
  const ox = k * PITCH, s: Segment[] = [];
  const wallH = (y: number) => s.push(seg(ox, y - 125, ox + W, y - 125, "WALL"), seg(ox, y + 125, ox + W, y + 125, "WALL"));
  const wallV = (x: number) => s.push(seg(ox + x - 125, 0, ox + x - 125, H, "WALL"), seg(ox + x + 125, 0, ox + x + 125, H, "WALL"));
  wallH(0); wallH(H); wallV(0); wallV(W); wallV(wallX);
  for (const x of [0, 5000, 10000].filter((v) => v <= W)) for (const y of [0, H]) { const c = 150; s.push(seg(ox + x - c, y - c, ox + x + c, y - c, "COLUMN"), seg(ox + x + c, y - c, ox + x + c, y + c, "COLUMN"), seg(ox + x + c, y + c, ox + x - c, y + c, "COLUMN"), seg(ox + x - c, y + c, ox + x - c, y - c, "COLUMN")); }
  const sheet: Sheet = { id: k, min: { x: ox - 1000, y: -1000 }, max: { x: ox + W + 1000, y: H + 1000 }, title, segments: s.length, plan: true };
  return { s, sheet };
}
const LEFT = 2500, RIGHT = 7500;
// (the ground floor is the left half of the building alone: 5 m of the 10)
const made = [sheetOf(0, "BASEMENT PLAN", RIGHT), sheetOf(1, "GROUND FLOOR PLAN", LEFT, 5000), sheetOf(2, "FIRST FLOOR PLAN", RIGHT), sheetOf(3, "SECOND FLOOR PLAN", RIGHT)];
const d = { segments: made.flatMap((m) => m.s), arcs: [], texts: [], layers: ["WALL", "COLUMN"], unitScale: 1, unitSource: "header", bounds: { min: { x: -1000, y: -1000 }, max: { x: made.length * PITCH, y: H + 1000 } } } as unknown as ParsedDrawing;
const sheets = made.map((m) => m.sheet), floors = listFloors(d, sheets, sheets.map((_, i) => i));
const BASEMENT = { height: 3000, groundLive: 4, water: false };

/** the building as the page makes it, the columns started from `from` */
function built(from: string, inputs: DesignInputs) {
  const at = sheets.findIndex((s) => s.title === from), loaded = readPlan("made-up.dxf", from, cropToSheet(d, sheets[at]));
  const opts = { archColumns: loaded.archColumns, edges: loaded.edges, offAxisWalls: loaded.offAxis, steps: loaded.steps };
  const auto = finishLayout(proposeWithSystems(loaded.walls, loaded.doors, inputs, opts), loaded, inputs), layout = layoutWithEdits(loaded, auto, NO_EDITS, inputs, opts);
  const p: BuildingPlans = { loaded, raw: { drawing: d, sheets }, floors, designFloor: floors.findIndex((f) => f.title === from), answers: {}, floorCounts: {}, hallSlab: {} };
  const through = throughFloors(p, layout, inputs), others = otherPlans(p, through, layout, inputs);
  const fl = applyFloorEdits(inputs.floors, layout, others, NO_EDITS, (e) => layoutWithEdits(loaded, auto, NO_EDITS, inputs, opts, e), undefined);
  const ground = groundPlanOf(p, through, layout, inputs);
  return { layout, ground, walls: loaded.walls, design: designStructure(layout, inputs, designExtras(fl, through, inputs.floors, ground)), legacy: designStructure(layout, inputs, designExtras(fl, through, inputs.floors)) };
}
const IN: DesignInputs = { ...TEST_INPUTS, floors: 3, floorHeight: 3200, basement: BASEMENT };
const total = (loads: Record<string, number>) => Object.values(loads).reduce((a, b) => a + b, 0);

describe("the slab over a buried basement (P-317)", () => {
  const r = built("FIRST FLOOR PLAN", IN);

  it("G: is made from the ground floor's own plan when the columns start from an upper floor", () => {
    expect(r.ground.ground?.title).toBe("GROUND FLOOR PLAN");
    const b = r.design.basement!, was = r.legacy.basement!;
    expect(b.plan).toBe("GROUND FLOOR PLAN");
    expect(was.plan).toBeUndefined();
    const x0 = Math.min(...r.layout.columns.map((c) => c.at.x)), x1 = Math.max(...r.layout.columns.map((c) => c.at.x));
    const on = (loads: Record<string, number>, x: number) => r.layout.columns.filter((c) => Math.abs(c.at.x - x) < 300).reduce((s, c) => s + (loads[c.id] ?? 0), 0);
    // the upper floor's plan put a slab over the whole basement: every column carried some of it
    expect(on(was.columnLoads, x1)).toBeGreaterThan(100);
    // the ground floor stands on the left half alone: no slab, so no load, on the columns of the right side;
    // the left ones carry what they carried (within 15 %), and the slab weighs about half (5 × 6 m of 10 × 6)
    expect(on(b.columnLoads, x1)).toBe(0);
    expect(Math.abs(on(b.columnLoads, x0) - on(was.columnLoads, x0))).toBeLessThan(0.15 * on(was.columnLoads, x0));
    expect(total(b.columnLoads)).toBeGreaterThan(0.35 * total(was.columnLoads));
    expect(total(b.columnLoads)).toBeLessThan(0.65 * total(was.columnLoads));
    expect(r.ground.ground!.ended.length).toBe(2);
  });

  it("the floors above keep their own plans, and the columns carry the ground floor's slab as it is", () => {
    // every other slab is as it was: only the slab over the basement changed
    expect(r.design.slabs).toEqual(r.legacy.slabs);
    expect(r.design.roof?.slabs).toEqual(r.legacy.roof?.slabs);
    // all of that slab's load is on the building's columns: none is lost with the columns' other names
    expect(total(r.design.basement!.columnLoads)).toBe(r.design.basement!.floorLoad === 0 ? 0 : total(r.design.basement!.columnLoads));
    expect(Math.abs(total(r.design.basement!.columnLoads) - r.design.basement!.floorLoad)).toBeLessThanOrEqual(r.layout.columns.length);
  });

  it("is that plan in the analysis model, on the sheets and in the bar schedule", () => {
    const b = r.design.basement!, model = buildModel(r.layout, r.design, IN);
    expect(model.storeys[0]).toMatchObject({ name: "GF", kind: "ground", floor: b.floor });
    expect(r.design.otherFloors![b.floor!]).toMatchObject({ title: "GROUND FLOOR PLAN", count: 0 });
    expect(model.members.some((m) => m.kind === "beam" && m.id.includes("-GF"))).toBe(true);
    const gf = realFloors(r.layout, r.design, IN).find((f) => f.key === "GF")!;
    expect(gf.layout).toBe(b.layout);
    expect(gf.plan).toBe("GROUND FLOOR PLAN");
    const set = buildDrawingSet(r.layout, r.design, r.walls, IN, { project: "T" } as never);
    const notes = set.sheets.flatMap((s) => s.items.flatMap((i) => (i.k === "text" && typeof i.en === "string" ? [i.en] : []))).filter((t) => t.includes("over the basement"));
    expect(notes.some((t) => t.includes("from the ground floor's own plan (GROUND FLOOR PLAN)"))).toBe(true);
    const bbs = barSchedule(r.layout, r.design, IN, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft });
    expect(bbs.rows.some((q) => q.mark.startsWith("BS-") && q.times === 1)).toBe(true);
    // the plan with no floor slab to its name adds no bars of its own: the basement's rows are its bars
    expect(bbs.rows.filter((q) => q.mark.startsWith(`F${b.floor! + 1}-`)).every((q) => q.times === 0)).toBe(true);
  });

  it("A, B: nothing changes without a basement, or when the columns start from the ground floor's plan itself", () => {
    const none = built("FIRST FLOOR PLAN", { ...IN, basement: undefined });
    expect(none.ground).toEqual({});
    expect(none.design.basement).toBeUndefined();
    const own = built("GROUND FLOOR PLAN", IN);
    expect(own.ground).toEqual({});
    expect(own.design.basement!.layout).toBeUndefined();
    expect(own.design.basement).toEqual(own.legacy.basement);
  });

  it("says so when the ground floor's plan could not be laid over the building", () => {
    const said = designStructure(r.layout, IN, { groundUnlaid: true });
    expect(said.warnings).toContain("ground-plan-unlaid");
    expect(r.design.warnings).not.toContain("ground-plan-unlaid");
  });
});
