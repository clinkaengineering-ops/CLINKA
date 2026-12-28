// A pocket balcony in the corner of the upper floors, over a ground floor that is whole there: found on a real house,
// where a column and two beams stood round an open yard on every floor, and the garage under it was left without a roof.
import { describe, expect, it } from "vitest";
import { buildModel } from "./buildingModel";
import { designStructure } from "./design";
import { designFootings, load } from "./footings";
import { buildDrawingSet } from "./drawings";
import { NO_EDITS } from "./edits";
import { layoutOnFloor } from "./floorDesign";
import { checkGroundFloor } from "./groundCheck";
import type { LayoutOptions } from "./layout";
import { checkModelsAgree } from "./modelAgreement";
import { finishLayout, layoutWithEdits, optionsWithPockets, type Loaded } from "./planLayout";
import { standingPockets } from "./pocketCorner";
import { concreteSolids, edgePieces, floorDetail } from "./solids";
import { proposeWithSystems } from "./systemChoice";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, ParsedDrawing, Pt, Wall } from "./types";
import type { Door } from "./walls";

const inputs = { ...TEST_INPUTS, floors: 3, floorHeight: 3000, buildingType: "residential", system: "solid", maxSpan: 5500, minSpan: 2500 } as DesignInputs;
const H = (y: number, x0: number, x1: number): Wall => ({ orientation: "H", a: { x: x0, y }, b: { x: x1, y }, thickness: 120 }) as Wall;
const V = (x: number, y0: number, y1: number): Wall => ({ orientation: "V", a: { x, y: y0 }, b: { x, y: y1 }, thickness: 120 }) as Wall;
const segs = (ws: Wall[]) => ws.map((w) => ({ a: w.a, b: w.b, layer: "A-WALL" }));
/** each wall by its two faces, as an architect draws it */
const faces = (ws: Wall[]) => ws.flatMap((w) => [-60, 60].map((o) => (w.orientation === "H"
  ? { a: { x: w.a.x, y: w.a.y + o }, b: { x: w.b.x, y: w.b.y + o }, layer: "A-WALL" }
  : { a: { x: w.a.x + o, y: w.a.y }, b: { x: w.b.x + o, y: w.b.y }, layer: "A-WALL" })));
const drawing = (ws: Wall[]) => ({ segments: faces(ws), arcs: [], circles: [], texts: [], fills: [], layers: ["A-WALL"], unitScale: 1, unitSource: "content", bounds: { min: { x: 0, y: 0 }, max: { x: 8000, y: 10000 } } }) as unknown as ParsedDrawing;

const xs = [0, 4000, 8000], ys = [0, 3000, 6500, 10000];
const ground = [...ys.map((y) => H(y, 0, 8000)), ...xs.map((x) => V(x, 0, 10000))];
// above: 1 × 1 m open to the sky at the corner, and behind it a balcony 1 m wide between the yard's wall and the façade
const upper = [H(0, 1000, 8000), H(3000, 0, 8000), H(6500, 0, 8000), H(10000, 0, 8000), H(1000, 0, 1000), V(1000, 0, 3000), V(0, 1000, 10000), V(4000, 0, 10000), V(8000, 0, 10000)];
/** the same plans with X and Y changed over */
const turn = (ws: Wall[]) => ws.map((w) => ({ ...w, orientation: w.orientation === "H" ? "V" : "H", a: { x: w.a.y, y: w.a.x }, b: { x: w.b.y, y: w.b.x } }) as Wall);
const at = (l: Layout, p: Pt) => l.columns.find((c) => Math.hypot(c.at.x - p.x, c.at.y - p.y) < 5);

function house(g: Wall[], u: Wall[], given = inputs, doors: Door[] = []) {
  const loaded = { name: "h", sheetTitle: "", drawing: drawing(g), walls: g, doors, archColumns: [], edges: segs(g), offAxis: [], openings: [], stairs: [], roundStairs: [], rooms: [], axes: null } as unknown as Loaded;
  const plain = proposeWithSystems(g, [], given, { edges: segs(g) });
  // the platform's own columns, placed in the walls
  const opts = { edges: segs(g), archColumns: plain.columns.map((c) => ({ at: c.at, w: 250, h: 500 })), settled: { moved: 0 } } as unknown as LayoutOptions;
  const pocket = optionsWithPockets(loaded, drawing(u), given, opts);
  const layout = finishLayout(proposeWithSystems(g, [], given, pocket), loaded, given);
  const check = checkGroundFloor(drawing(u), layout, g)!;
  return { loaded, opts, pocket, layout, check, first: layoutOnFloor(layout, check, given, { under: { walls: g, edges: segs(g), offAxis: [] } }), above: layoutOnFloor(layout, check, given) };
}

describe("a pocket balcony in the corner of the upper floors", () => {
  const h = house(ground, upper);

  it("P-144: the corner column stops under the first upper floor, and one on the front beam holds the floors above", () => {
    expect(h.pocket.pockets).toHaveLength(1);
    expect(at(h.layout, { x: 1000, y: 0 })).toBeDefined();
    expect(at(h.layout, { x: 0, y: 0 })).toBeDefined();
    expect(at(h.above.layout, { x: 0, y: 0 })).toBeUndefined();
    expect(at(h.above.layout, { x: 1000, y: 0 })).toBeDefined();
    // nothing hangs round the yard
    expect(h.above.layout.beams.filter((b) => Math.min(b.a.x, b.b.x) < 900 && Math.min(b.a.y, b.b.y) < 900)).toEqual([]);
    // the balcony is a slab carried from the beam on the yard's wall, with its wall on the outer side
    const k = h.above.layout.cantilevers!.find((c) => c.side === "-X")!;
    expect([k.min, k.max]).toEqual([{ x: 0, y: 1000 }, { x: 1000, y: 3000 }]);
    expect(k.wall!.t).toBe(120);
  });

  it("P-145: the ceiling of the room under the yard is whole", () => {
    const over = (l: Layout) => l.slabs.some((s) => s.min.x < 500 && s.max.x > 500 && s.min.y < 500 && s.max.y > 500) && !(l.openings ?? []).some((o) => Math.abs(o.at.x - 500) < 600 && Math.abs(o.at.y - 500) < 600);
    expect(over(h.first.layout)).toBe(true);
    expect(over(h.above.layout)).toBe(false);
    // and where the engineer's own columns stand, so that no pocket is proposed
    const plain = finishLayout(proposeWithSystems(ground, [], inputs, h.opts), h.loaded, inputs), check = checkGroundFloor(drawing(upper), plain, ground)!;
    const f = layoutOnFloor(plain, check, inputs, { under: { walls: ground, edges: segs(ground), offAxis: [] } });
    expect(f.closedYard).toBe(true);
    expect(over(f.layout)).toBe(true);
    expect(over(layoutOnFloor(plain, check, inputs).layout)).toBe(false);
  });

  it("P-153: that column goes down to the foundations inside the ground floor's front wall, with no transfer beam", () => {
    const c = at(h.layout, { x: 1000, y: 0 })!;
    for (const floors of [2, 3, 5]) {
      const given = { ...inputs, floors }, r = designStructure(h.layout, given, { otherFloors: [{ title: "first", count: 1, ...h.first }] });
      expect(r.transfers ?? []).toEqual([]);
      expect(r.warnings).toContain(`pocket-corner-down:${c.id}`);
      expect(r.warnings.filter((w) => /^(pocket-corner|transfer-beams):/.test(w))).toEqual([]);
      const model = buildModel(h.layout, r, given);
      expect(model.members.filter((m) => m.kind === "column" && m.ref === c.id).map((m) => m.storey)).toContain(0);
      // it and the corner column, a metre apart, stand on one footing, centred under their loads
      const { footings } = designFootings(h.layout, r, given, () => "Y", { keepIsolated: true }), corner = at(h.layout, { x: 0, y: 0 })!;
      const own = footings.filter((f) => f.id === c.id || f.id === corner.id || f.parts?.some((k) => k.id === c.id || k.id === corner.id));
      expect(own).toHaveLength(1);
      expect(own[0].parts!.map((k) => k.id)).toEqual(expect.arrayContaining([c.id, corner.id]));
      const pu = (id: string) => load(r.columns.find((k) => k.id === id)!), all = own[0].parts!.reduce((s, k) => s + pu(k.id), 0);
      expect(Math.abs(own[0].parts!.reduce((s, k) => s + pu(k.id) * k.dx, 0) / all)).toBeLessThan(30);
      expect(own[0].quake?.ok ?? true).toBe(true);
    }
  });

  it("P-153: over a door or a gap in the ground floor's front wall it stays on the beam", () => {
    const door = { c: { x: 1500, y: 0 }, r: 900 } as Door;
    expect(house(ground, upper, inputs, [door]).pocket.pockets![0].down).toBeUndefined();
    const gap = [H(0, 0, 800), H(0, 3000, 8000), ...ground.slice(1)];
    const open = house(gap, upper).pocket.pockets;
    expect(open).toHaveLength(1);
    expect(open![0].down).toBeUndefined();
    // a door further along the wall is no reason
    expect(house(ground, upper, inputs, [{ ...door, c: { x: 2500, y: 0 } }]).pocket.pockets![0].down).toBe(true);
  });

  it("P-144: the beam under that column is designed, in every model, and on its slab's sheet", () => {
    // (a door of the ground floor is where the column would come down)
    const h = house(ground, upper, inputs, [{ c: { x: 1000, y: 0 }, r: 900 } as Door]);
    const r = designStructure(h.layout, inputs, { otherFloors: [{ title: "first", count: 1, ...h.first }] });
    const c = at(h.layout, { x: 1000, y: 0 })!;
    expect(r.transfers).toHaveLength(1);
    expect(r.transfers![0]).toMatchObject({ column: c.id, ok: true, below: 1 });
    expect(r.warnings).toContain(`pocket-corner:${c.id}`);
    const model = buildModel(h.layout, r, inputs);
    expect(model.members.filter((m) => m.kind === "column" && m.ref === c.id && m.storey === 0)).toEqual([]);
    const agree = checkModelsAgree(h.layout, r, model, concreteSolids(model, [], null, h.layout.openings ?? [], (f) => edgePieces(h.layout, r, f), floorDetail(h.layout, r, inputs), h.layout));
    expect(agree.items.filter((i) => i.status === "missing" || i.status === "differs")).toEqual([]);
    const set = buildDrawingSet(h.layout, r, ground, inputs, { project: "p", date: "2026-01-01" } as never);
    expect(set.sheets.filter((s) => JSON.stringify(s).includes("is a TRANSFER BEAM"))).toHaveLength(1); // named on its slab's sheet
    expect(set.sheets.filter((s) => s.title.en.startsWith("TRANSFER BEAMS DETAILS"))).toHaveLength(1); // and detailed once (P-105)
  });

  it("P-144: the same in a corner the other way round", () => {
    const t = house(turn(ground), turn(upper));
    expect(t.pocket.pockets).toHaveLength(1);
    expect(t.above.layout.columns).toHaveLength(t.layout.columns.length - 1);
    expect(t.above.layout.cantilevers!.length).toBeGreaterThan(0);
  });

  it("no pocket: the engineer's or the architect's columns, too many storeys on the beam, or no yard", () => {
    expect(optionsWithPockets(h.loaded, drawing(upper), inputs, { ...h.opts, settled: undefined }).pockets).toBeUndefined();
    expect(house(ground, upper, { ...inputs, floors: 9 }).pocket.pockets).toBeUndefined();
    expect(house(ground, ground).pocket.pockets).toBeUndefined();
  });

  it("P-144: edits saved before keep their places, and taking the column away makes the corner whole", () => {
    const auto = h.layout, old = finishLayout(proposeWithSystems(ground, [], inputs, h.opts), h.loaded, inputs);
    const on = { x: old.grid.x.map((g) => g.pos), y: old.grid.y.map((g) => g.pos) };
    const gone = { x: 4000, y: 3000 }, key = `${on.x.indexOf(4000)},${on.y.indexOf(3000)}`;
    // a column deleted on the axes of that day is the one that stays deleted
    const kept = layoutWithEdits(h.loaded, auto, { ...NO_EDITS, on, columns: { [key]: false } }, inputs, h.pocket);
    expect(at(kept, gone)).toBeUndefined();
    expect(at(kept, { x: 0, y: 0 })).toBeDefined();
    expect(kept.columns).toHaveLength(auto.columns.length - 1);
    // axes saved with the edits have no place for the pocket's column: the corner as it was
    const axes = layoutWithEdits(h.loaded, auto, { ...NO_EDITS, on, gridX: on.x, columns: { [key]: false } }, inputs, h.pocket);
    expect(axes.pockets).toBeUndefined();
    expect(axes.columns.map((c) => c.at)).toEqual(old.columns.map((c) => c.at).filter((p) => p.x !== gone.x || p.y !== gone.y));
    // the pocket's column taken away
    const i = auto.grid.x.findIndex((g) => g.pos === 1000), off = layoutWithEdits(h.loaded, auto, { ...NO_EDITS, columns: { [`${i},0`]: false } }, inputs, h.pocket);
    expect(standingPockets(off)).toEqual([]);
    expect(at(layoutOnFloor(off, checkGroundFloor(drawing(upper), off, ground)!, inputs).layout, { x: 0, y: 0 })).toBeDefined();
  });
});
