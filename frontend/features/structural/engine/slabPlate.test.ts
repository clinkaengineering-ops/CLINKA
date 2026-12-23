import { describe, expect, it } from "vitest";
import { isPlatePanel, plateEdgeLoad, platePanel, widthAtInsideCorners } from "./slabPlate";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { designStructure } from "./design";
import { buildModel } from "./buildingModel";
import { polygonArea } from "./polygon";
import { TEST_INPUTS } from "./testInputs";
import type { Pt, Segment, SlabPanel, Wall } from "./types";
import type { OffAxisWall } from "./unread";

const P = (...xy: number[]): Pt[] => { const out: Pt[] = []; for (let i = 0; i < xy.length; i += 2) out.push({ x: xy[i] * 1000, y: xy[i + 1] * 1000 }); return out; };
const panel = (poly: Pt[], more: Partial<SlabPanel> = {}): SlabPanel => {
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
  return { id: "S1", xi: 0, yi: 0, xi2: 1, yi2: 1, min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) }, cont: { left: false, right: false, bottom: false, top: false }, poly, area: polygonArea(poly) / 1e6, cutFactor: 0.9, ...more };
};

describe("which panels are analysed as plates", () => {
  it("a cut or L-shaped panel with an outline that is not a rectangle", () => {
    expect(isPlatePanel(panel(P(0, 0, 6, 0, 6, 5, 2, 5)))).toBe(true); // trapezoid
    expect(isPlatePanel(panel(P(0, 0, 6, 0, 6, 5, 0, 5)))).toBe(false); // a rectangle keeps its coefficients
    expect(isPlatePanel({ ...panel(P(0, 0, 6, 0, 6, 5, 2, 5)), poly: undefined })).toBe(false); // no outline: nothing to analyse
  });
});

describe("a panel's plate analysis for a unit load", () => {
  it("a simply supported square: the book's moment, and a quarter of the load to each side", () => {
    // ν = 0.2: M = 0.0368 (1 + ν) q a² = 0.0442 q a² at the centre (Timoshenko, Table 8 by its ν-free terms)
    const pl = platePanel(panel(P(0, 0, 5, 0, 5, 5, 0, 5), { edgeCont: [false, false, false, false] }))!;
    expect(pl.shape).toBe("rectangle");
    expect(pl.sagX / 25).toBeGreaterThan(0.04);
    expect(pl.sagX / 25).toBeLessThan(0.05);
    expect(pl.sagY).toBeCloseTo(pl.sagX, 1);
    expect(pl.hog).toBe(0);
    for (const s of pl.sides) expect(s.share).toBeCloseTo(0.25, 2);
    expect(pl.equilibrium).toBeCloseTo(1, 3);
  });

  it("a trapezoid: the shares add up to the whole load, the long side takes most", () => {
    const pl = platePanel(panel(P(0, 0, 8, 0, 6, 4, 2, 4), { edgeCont: [false, false, false, false] }))!;
    expect(pl.shape).toBe("trapezoid");
    expect(pl.area).toBeCloseTo(24, 1);
    expect(pl.sides.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1, 3);
    expect(pl.sides[0].share).toBeGreaterThan(pl.sides[2].share); // the 8 m side against the 4 m side
    // the line load on a beam under the long side, per kN/m² of slab load: its share of 24 m² over 8 m
    expect(plateEdgeLoad(pl, { x: 4000, y: 0 })).toBeCloseTo((pl.sides[0].share * 24) / 8, 3);
    expect(plateEdgeLoad(pl, { x: 4000, y: 2000 })).toBeNull(); // not on a side
  });

  it("a triangular panel is analysed, and sags less than the rectangle round it", () => {
    const tri = platePanel(panel(P(0, 0, 6, 0, 0, 5), { edgeCont: [false, false, false] }))!;
    const rect = platePanel(panel(P(0, 0, 6, 0, 6, 5, 0, 5), { edgeCont: [false, false, false, false] }))!;
    expect(tri.shape).toBe("triangle");
    expect(tri.sagX).toBeGreaterThan(0);
    expect(tri.sagX).toBeLessThan(rect.sagX);
    expect(tri.sagY).toBeLessThan(rect.sagY);
  });

  it("continuous sides: hogging over them, less sagging; unknown continuity sags as simply supported and hogs as fixed all round", () => {
    const poly = P(0, 0, 8, 0, 6, 4, 2, 4);
    const simple = platePanel(panel(poly, { edgeCont: [false, false, false, false] }))!;
    const cont = platePanel(panel(poly, { edgeCont: [true, false, true, false] }))!;
    const unknown = platePanel(panel(poly))!;
    expect(cont.hog).toBeGreaterThan(0);
    expect(cont.sagX).toBeLessThan(simple.sagX);
    expect(cont.sides[0].support).toBe("fixed");
    expect(unknown.continuityKnown).toBe(false);
    expect(unknown.sagX).toBeCloseTo(simple.sagX, 6); // sagging as simply supported
    expect(unknown.hog).toBeGreaterThan(0); // hogging as fixed all round
    // …which is not an upper bound: two fixed sides out of four draw more moment to themselves than four do
    expect(cont.hog).toBeGreaterThan(unknown.hog);
  });

  it("a well inside the panel is a hole with free edges: less slab, more sagging beside it", () => {
    const poly = P(0, 0, 8, 0, 6, 5, 2, 5);
    const whole = platePanel(panel(poly, { edgeCont: [false, false, false, false] }))!;
    const holed = platePanel(panel(poly, { edgeCont: [false, false, false, false] }), [{ at: { x: 4000, y: 2500 }, w: 1500, h: 1500 }])!;
    expect(holed.area).toBeCloseTo(whole.area - 2.25, 1);
    expect(holed.equilibrium).toBeCloseTo(1, 3);
    expect(Math.max(holed.sagX, holed.sagY)).toBeGreaterThan(Math.max(whole.sagX, whole.sagY));
  });

  it("an outline that cannot be meshed gives nothing (the caller keeps the rectangle and says so)", () => {
    expect(platePanel(panel(P(0, 0, 4, 4, 4, 0, 0, 4)))).toBeNull();
  });
});

describe("in the design of a floor", () => {
  const inputs = { ...TEST_INPUTS, floors: 2 };
  const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
  const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
  // a hall 12 × 8 m whose lower right corner a sloped wall cuts
  const walls = [wall(0, 0, 8000, 0), wall(12000, 3000, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
  const sloped = { a: { x: 8000, y: 0 }, b: { x: 12000, y: 3000 }, thickness: 250 } as OffAxisWall;
  const edges = [...walls.map(seg), seg(sloped)];
  const L = applySlabEdges(proposeLayout(walls, [], inputs, { edges, offAxisWalls: [sloped] }), [sloped], edges, inputs);
  const cut = L.slabs.find((p) => p.cutFactor !== undefined)!;
  const r = designStructure(L, inputs);

  it("the cut panel knows which of its sides are continuous: not the one along the sloped wall", () => {
    expect(cut.edgeCont).toHaveLength(cut.poly!.length);
    cut.poly!.forEach((a, k) => {
      const b = cut.poly![(k + 1) % cut.poly!.length];
      const alongWall = Math.abs((b.x - a.x) * 3 - (b.y - a.y) * 4) < 1 && a.x >= 8000 && b.x >= 8000 && a.x !== b.x;
      if (alongWall) expect(cut.edgeCont![k]).toBe(false);
    });
    expect(cut.edgeCont!.some(Boolean)).toBe(true); // it has neighbours
  });

  it("its slab is designed from the plate analysis, and says so; the rectangles keep their coefficients", () => {
    const sd = r.slabs.find((s) => s.id === cut.id)!;
    expect(sd.notes).toContain("plate-analysis");
    expect(sd.plate!.shape).toBe(cut.shape);
    expect(sd.plate!.equilibrium).toBeCloseTo(1, 2);
    expect(sd.plate!.mX).toBeGreaterThan(0);
    expect(sd.plate!.mY).toBeGreaterThan(0);
    expect(sd.ok).toBe(true);
    for (const s of r.slabs.filter((x) => x.id !== cut.id)) expect(s.plate).toBeUndefined();
  });

  it("the beam under the sloped wall carries the share of the slab its side receives", () => {
    const skew = L.beams.find((b) => b.skew)!, d = r.beams.find((b) => b.id === skew.id)!;
    const pl = platePanel(cut, cut.wells)!;
    const mid = { x: (skew.a.x + skew.b.x) / 2, y: (skew.a.y + skew.b.y) / 2 };
    const perKn = plateEdgeLoad(pl, mid)!;
    expect(perKn).toBeGreaterThan(0);
    const slabWu = r.slabs.find((s) => s.id === cut.id)!.wu;
    expect(d.wu).toBeGreaterThan(perKn * slabWu); // its own weight and the wall on top of it
    expect(r.validation!.items.filter((i) => i.status === "fail")).toHaveLength(0);
    expect(r.validation!.items.find((i) => i.id === "load-balance")!.status).toBe("pass");
  });

  it("the 3-D model loads its beams the same way: the whole floor's load arrives, the sloped beam gets its side's share", () => {
    const model = buildModel(L, r, inputs);
    expect(model.notes).toContain("plate-loaded");
    const st = model.panels[0].storey, live = model.panels[0].live;
    let total = 0;
    for (const [m, strips] of model.loads.LIVE.strips) if (model.members[m].storey === st) for (const s of strips) total += ((s.wa + s.wb) / 2) * (s.b - s.a);
    const floor = L.slabs.reduce((s, q) => s + (q.area ?? ((q.max.x - q.min.x) * (q.max.y - q.min.y)) / 1e6), 0);
    expect(total / (live * floor)).toBeGreaterThan(0.97);
    expect(total / (live * floor)).toBeLessThan(1.03);
    // the member under the sloped wall, from (8, 0) to (12, 3) m
    const at = (i: number, x: number, y: number) => Math.abs(model.nodes[i].x - x) < 0.01 && Math.abs(model.nodes[i].y - y) < 0.01;
    const m = model.members.findIndex((q) => q.kind === "beam" && q.storey === st && ((at(q.i, 8, 0) && at(q.j, 12, 3)) || (at(q.i, 12, 3) && at(q.j, 8, 0))));
    expect(m).toBeGreaterThanOrEqual(0);
    const pl = platePanel(cut, cut.wells)!;
    const side = pl.sides.find((s) => s.a.x !== s.b.x && s.a.y !== s.b.y)!; // the only sloped side
    const want = live * ((side.share * pl.area) / (side.length / 1000));
    const got = model.loads.LIVE.strips.get(m)!.reduce((s, x) => s + ((x.wa + x.wb) / 2) * (x.b - x.a), 0) / 5;
    expect(got / want).toBeGreaterThan(0.95);
    expect(got / want).toBeLessThan(1.1); // a side with no beam of the model on it passes its share on
  });
});

describe("a slab with an inside corner is meshed by the width of its leg", () => {
  // an L 6 × 5 m with legs 2 m wide: the case compared with PyNite (an independent open-source program,
  // thick-plate element DKMQ, 6 cm mesh), t = 150 mm, q = 10 kN/m², E = 25 GPa: largest deflection 0.276 mm
  const L = P(0, 0, 6, 0, 6, 2, 2, 2, 2, 5, 0, 5);
  const D = (25e6 * 0.15 ** 3) / (12 * (1 - 0.2 ** 2));
  const reference = (0.276e-3 * D) / 10; // for a unit load on a slab of unit stiffness

  it("the width at an inside corner: the leg of an L, nothing for a slab without one", () => {
    expect(widthAtInsideCorners(L)).toBeCloseTo(2000, 3);
    expect(widthAtInsideCorners([...L].reverse())).toBeCloseTo(2000, 3); // either way round
    expect(widthAtInsideCorners(P(0, 0, 6, 0, 6, 6, 0, 6))).toBe(Infinity);
    expect(widthAtInsideCorners(P(0, 0, 8, 0, 6, 4, 2, 4))).toBe(Infinity);
  });

  it("the L is read within a fifth of the independent program, on the safe side (it was a half more)", () => {
    const r = platePanel(panel(L))!;
    expect(r.triangles).toBeGreaterThanOrEqual(1000); // eight divisions of the 2 m leg, not of the 5 m box
    expect(r.equilibrium).toBeCloseTo(1, 3);
    expect(r.wUnit).toBeGreaterThan(reference);
    expect(r.wUnit).toBeLessThan(1.2 * reference);
  });

  it("slabs without an inside corner keep their mesh", () => {
    expect(platePanel(panel(P(0, 0, 8, 0, 6, 4, 2, 4)))!.triangles).toBeLessThanOrEqual(900);
  });
});
