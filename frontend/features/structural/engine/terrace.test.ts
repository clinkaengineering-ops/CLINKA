// Beams in the air. Found on a real mosque: the ground floor has rooms beside the mezzanine, which the mezzanine's own
// walls do not enclose. They got beams and no slab; the hall of the mezzanine, not crossed with an X on that copy of
// the drawing, was poured as a slab in silence; and nobody looked for a beam without a slab above the design floor.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { layoutOnFloor } from "./floorDesign";
import { openHall } from "./openHalls";
import { beamsWithoutSlab } from "./beamsWithoutSlab";
import { beamRuns } from "./slopedBeams";
import { realFloors } from "./floorSet";
import { buildModel } from "./buildingModel";
import { removeVoidPanels } from "./openings";
import { TEST_INPUTS } from "./testInputs";
import type { GroundCheck } from "./groundCheck";
import type { DesignInputs, Layout, ParsedDrawing, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const lines = (ws: Wall[]): Segment[] => ws.map((w) => ({ a: w.a, b: w.b, layer: "WALL" }));
const drawing = (ws: Wall[]) => ({ segments: lines(ws), arcs: [], circles: [], texts: [], fills: [], layers: ["WALL"], unitScale: 1, unitSource: "content", bounds: { min: { x: 0, y: 0 }, max: { x: 20000, y: 15000 } } }) as unknown as ParsedDrawing;
const xs = [0, 5000, 10000, 15000, 20000], ys = [0, 5000, 10000, 15000];
const inputs = { ...TEST_INPUTS, floors: 2, system: "solid", maxSpan: 5500 } as DesignInputs;

// the ground floor is 4 × 3 bays of 5 m; the floor above covers the three on the right
const ground: Wall[] = [wall(0, 0, 20000, 0), wall(0, 15000, 20000, 15000), wall(0, 0, 0, 15000), wall(20000, 0, 20000, 15000), wall(5000, 0, 5000, 15000)];
const upper: Wall[] = [wall(5000, 0, 20000, 0), wall(5000, 15000, 20000, 15000), wall(5000, 0, 5000, 15000), wall(20000, 0, 20000, 15000), wall(10000, 0, 10000, 15000)];
const base = proposeLayout(ground, [], inputs, { edges: lines(ground), gridX: xs, gridY: ys });
const check: GroundCheck = {
  dx: 0, dy: 0, method: "outline", matched: 0, drawing: drawing(upper), walls: upper,
  columns: base.columns.map((c) => ({ id: c.id, at: c.at, status: c.at.x < 4000 ? "outside" : "wall" })) as GroundCheck["columns"],
};
const under = { walls: ground, edges: lines(ground), offAxis: [] };
const areaOf = (l: Layout) => l.slabs.reduce((s, p) => s + ((p.max.x - p.min.x) * (p.max.y - p.min.y)) / 1e6, 0);

describe("the slab on which a smaller floor stands is the ceiling of every room below it", () => {
  const alone = layoutOnFloor(base, check, inputs);
  const full = layoutOnFloor(base, check, inputs, { under });

  it("covers the rooms beside the upper floor, and says how much of it is terrace", () => {
    expect(areaOf(alone.layout)).toBeCloseTo(225, 0);
    expect(alone.terrace).toBeUndefined();
    expect(areaOf(full.layout)).toBeCloseTo(300, 0);
    expect(full.terrace).toBeCloseTo(75, 0);
  });
  it("the columns under the terrace carry it and stop there; the roof is over the upper floor only", () => {
    expect(full.layout.columns).toHaveLength(base.columns.length);
    expect(full.ended).toEqual([]);
    expect(areaOf(full.top!.layout)).toBeCloseTo(225, 0);
    expect(full.top!.ended.length).toBeGreaterThan(0);
  });
  it("a column the upper plan still shows under the terrace's parapet stops there all the same", () => {
    const shown: GroundCheck = { ...check, columns: base.columns.map((c) => ({ id: c.id, at: c.at, status: "wall" })) as GroundCheck["columns"] };
    const f = layoutOnFloor(base, shown, inputs, { under });
    expect(f.layout.columns).toHaveLength(base.columns.length);
    expect(f.top!.layout.columns.every((c) => c.at.x > 4000)).toBe(true);
    const outer = base.columns.filter((c) => c.at.x < 4000).map((c) => c.id).sort();
    expect([...f.top!.ended].sort()).toEqual(outer);
    const m = buildModel(base, designStructure(base, inputs, { otherFloors: [{ title: "first floor", count: 1, ...f }] }), inputs);
    expect(m.members.filter((q) => q.kind === "column" && q.storey === 1 && outer.includes(q.ref))).toEqual([]);
  });
  it("a floor as large as the one below it is as before", () => {
    const same: GroundCheck = { ...check, walls: ground, drawing: drawing(ground), columns: base.columns.map((c) => ({ id: c.id, at: c.at, status: "wall" })) as GroundCheck["columns"] };
    const a = layoutOnFloor(base, same, inputs), b = layoutOnFloor(base, same, inputs, { under });
    expect(b.top).toBeUndefined();
    expect(b.layout).toEqual(a.layout);
  });
  it("the building is designed so: the floor's slab with its terrace, the roof without it, no beam without a slab", () => {
    const r = designStructure(base, inputs, { otherFloors: [{ title: "first floor", count: 1, ...full }] });
    const floors = realFloors(base, r, inputs);
    expect(floors.map((f) => Math.round(areaOf(f.layout)))).toEqual([300, 225]);
    for (const f of floors) expect(beamsWithoutSlab(f.layout, f.design.slopedBeams ?? [])).toEqual([]);
    expect(r.geometry!.items.find((i) => i.id === "floors-beam-slab")!.status).toBe("pass");
    const model = buildModel(base, r, inputs);
    expect(model.storeys).toHaveLength(2);
    // the plan the roof is built on is not one more floor of the building
    expect(r.otherFloors!.map((f) => f.count)).toEqual([1, 0]);
  });
});

describe("a beam with no slab beside it", () => {
  const cut: Layout = { ...base, slabs: base.slabs.filter((s) => s.min.x > 4000), inside: base.inside.map((r, i) => r.map((v) => v && i > 0)) };
  it("is found when the slab and its cells are not there", () => {
    expect(beamsWithoutSlab(base)).toEqual([]);
    const bare = beamsWithoutSlab(cut);
    expect(bare.length).toBeGreaterThan(0);
    for (const id of bare) expect(Math.min(cut.beams.find((b) => b.id === id)!.a.x, cut.beams.find((b) => b.id === id)!.b.x)).toBeLessThan(5000);
  });
  it("is not said of the beams at the edge of an opening", () => {
    const hall = removeVoidPanels({ ...base, openings: [{ at: { x: 12500, y: 7500 }, w: 14500, h: 14500 }] });
    expect(hall.slabs.length).toBeLessThan(base.slabs.length);
    expect(beamsWithoutSlab(hall)).toEqual([]);
  });
});

describe("the hall of a mezzanine that the drawing does not cross", () => {
  const mezz: Wall[] = [...ground];
  it("is found by the walls round it", () => {
    const h = openHall(base, lines(mezz))!;
    expect(h).toMatchObject({ w: 15000, h: 15000, at: { x: 12500, y: 7500 } });
  });
  it("is not taken where the drawing already crosses one, where a wall divides it, or where nothing encloses it", () => {
    expect(openHall({ ...base, openings: [{ at: { x: 12500, y: 7500 }, w: 14500, h: 14500 }] }, lines(mezz))).toBeNull();
    expect(openHall(base, lines([...mezz, wall(12500, 0, 12500, 15000), wall(10000, 0, 10000, 15000), wall(15000, 0, 15000, 15000)]))).toBeNull();
    expect(openHall(base, lines(mezz.slice(0, 2)))).toBeNull();
  });
  it("a mezzanine that is all one hall is not taken as nothing", () => {
    expect(openHall(base, lines(mezz.slice(0, 4)))).toBeNull();
  });
});

describe("the beam under a sloped wall that goes on beyond the floor", () => {
  const w = { a: { x: 2000, y: 2000 }, b: { x: 27000, y: 9000 }, thickness: 250 };
  it("ends where the floor ends", () => {
    const [r] = beamRuns(base, [w]);
    expect(Math.max(r.a.x, r.b.x)).toBeGreaterThan(19000);
    expect(Math.max(r.a.x, r.b.x)).toBeLessThan(20700);
    expect(Math.min(r.a.x, r.b.x)).toBeCloseTo(2000, 0);
  });
  it("a short tail past the edge stays", () => {
    const [r] = beamRuns(base, [{ ...w, b: { x: 21000, y: 7320 } }]);
    expect(Math.max(r.a.x, r.b.x)).toBeGreaterThan(20900);
  });
});
