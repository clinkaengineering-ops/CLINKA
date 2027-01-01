import { describe, expect, it } from "vitest";
import { checkGeometry, type GeometryReport } from "./geometryCheck";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { designStructure } from "./design";
import { polygonArea } from "./polygon";
import { TEST_INPUTS } from "./testInputs";
import type { Beam, Column, Layout, Pt, Segment, SlabPanel, Wall } from "./types";
import type { OffAxisWall } from "./unread";

// ---- a model drawn by hand, in metres: the check must not care how a model was made
const P = (...xy: number[]): Pt[] => { const out: Pt[] = []; for (let i = 0; i < xy.length; i += 2) out.push({ x: xy[i] * 1000, y: xy[i + 1] * 1000 }); return out; };
const slab = (id: string, poly: Pt[], more: Partial<SlabPanel> = {}): SlabPanel => {
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
  return { id, xi: 0, yi: 0, xi2: 1, yi2: 1, min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) }, cont: { left: false, right: false, bottom: false, top: false }, poly, area: Math.round(polygonArea(poly) / 1e4) / 100, ...more };
};
const col = (id: string, p: Pt): Column => ({ id, xi: 0, yi: 0, at: p, inRoom: false });
const beam = (id: string, a: Pt, b: Pt, more: Partial<Beam> = {}): Beam => ({ id, a, b, axis: "X", line: 0, from: 0, to: 1, length: Math.hypot(b.x - a.x, b.y - a.y), carriesWall: false, wallThickness: 0, contStart: false, contEnd: false, ...more });
/** the outline as wall lines, each side in two pieces (as drawn walls are) */
const ring = (poly: Pt[]): Segment[] => poly.flatMap((p, i) => { const q = poly[(i + 1) % poly.length], m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; return [{ a: p, b: m, layer: "WALL" }, { a: m, b: q, layer: "WALL" }]; });
/** slabs with a column at every corner of the floor's outline and a beam along every side of every slab */
function model(slabs: SlabPanel[], floor: Pt[], more: Partial<Layout> = {}): Layout {
  const corners: Pt[] = [];
  for (const s of slabs) for (const p of s.poly!) if (!corners.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1)) corners.push(p);
  const beams: Beam[] = [];
  for (const s of slabs) s.poly!.forEach((p, i) => {
    const q = s.poly![(i + 1) % s.poly!.length];
    if (!beams.some((b) => (b.a === p && b.b === q) || (Math.hypot(b.a.x - q.x, b.a.y - q.y) < 1 && Math.hypot(b.b.x - p.x, b.b.y - p.y) < 1))) beams.push(beam(`B${beams.length + 1}`, p, q));
  });
  return { grid: { x: [], y: [] }, inside: [], columns: corners.map((p, i) => col(`C${i + 1}`, p)), beams, slabs, warnings: [], floorLines: ring(floor), ...more };
}
const of = (r: GeometryReport, id: string) => r.items.find((i) => i.id === id)!;
const statuses = (r: GeometryReport) => Object.fromEntries(r.items.map((i) => [i.id, i.status]));

describe("sound shapes that are not rectangles pass", () => {
  const cases: [string, Pt[][]][] = [
    ["a triangular slab", [P(0, 0, 9, 0, 0, 7)]],
    ["a trapezoidal slab", [P(0, 0, 10, 0, 8, 6, 2, 6)]],
    ["an L-shaped slab", [P(0, 0, 9, 0, 9, 4, 4, 4, 4, 8, 0, 8)]],
    ["a U-shaped slab", [P(0, 0, 12, 0, 12, 8, 8, 8, 8, 4, 4, 4, 4, 8, 0, 8)]],
    ["a six-sided slab", [P(0, 3, 4, 0, 9, 0, 12, 4, 8, 8, 2, 8)]],
    ["a rectangle and the trapezoid a sloped edge leaves beside it", [P(0, 0, 6, 0, 6, 6, 0, 6), P(6, 0, 9, 0, 11, 6, 6, 6)]],
    ["two slabs on axes of different directions", [P(0, 0, 6, 0, 6, 5, 0, 5), P(6, 0, 11, 1.5, 10, 6, 6, 5)]],
  ];
  for (const [name, polys] of cases)
    it(name, () => {
      // the floor is what the slabs cover: its outline is each slab's own outline
      const L = model(polys.map((p, i) => slab(`S${i + 1}`, p)), [], { floorLines: polys.flatMap(ring) });
      const r = checkGeometry(L, { inputs: TEST_INPUTS });
      expect(statuses(r)).toMatchObject({ "slab-outlines": "pass", "slab-overlaps": "pass", "slab-gaps": "pass", "slab-inside-floor": "pass", "slab-net-area": "pass", "beam-supports": "pass", "column-places": "pass", "levels": "pass", "units-scale": "pass" });
      expect(r.ok).toBe(true);
    });
});

describe("slabs", () => {
  const A = P(0, 0, 6, 0, 6, 6, 0, 6), B = P(6, 0, 12, 0, 12, 6, 6, 6), floor = P(0, 0, 12, 0, 12, 6, 0, 6);

  it("an outline that crosses itself fails, and is named", () => {
    const r = checkGeometry(model([slab("S1", P(0, 0, 6, 6, 6, 0, 0, 6))], floor));
    expect(of(r, "slab-outlines").status).toBe("fail");
    expect(of(r, "slab-outlines").elements).toEqual(["S1"]);
    expect(r.ok).toBe(false);
  });

  it("a stated area that is not the outline's fails", () => {
    const r = checkGeometry(model([slab("S1", A, { area: 20 }), slab("S2", B)], floor));
    expect(of(r, "slab-outlines").status).toBe("fail");
    expect(of(r, "slab-outlines").detail).toContain("S1(36 vs 20 m²)");
  });

  it("a slab two sloped walls cut, known by its area only, is for the engineer — no shape is made up for it", () => {
    const cut = { ...slab("S2", B), poly: undefined, area: 29.5, cutFactor: 0.82 };
    const r = checkGeometry(model([slab("S1", A)], floor, { slabs: [slab("S1", A), cut] }));
    expect(of(r, "slab-outlines").status).toBe("review");
    expect(of(r, "slab-outlines").elements).toEqual(["S2"]);
    expect(of(r, "slab-outlines").fix).toBeDefined();
  });

  it("two slabs lying on each other fail; a slab drawn twice is told apart", () => {
    const over = checkGeometry(model([slab("S1", A), slab("S2", P(4, 0, 12, 0, 12, 6, 4, 6))], floor));
    expect(of(over, "slab-overlaps").status).toBe("fail");
    expect(of(over, "slab-overlaps").detail).toContain("S1/S2(12 m²)");
    const twice = checkGeometry(model([slab("S1", A), slab("S2", B), slab("S3", A)], floor));
    expect(of(twice, "slab-overlaps").detail).toContain("repeated 1");
    expect(of(twice, "slab-overlaps").elements).toEqual(expect.arrayContaining(["S1", "S3"]));
    // neighbours sharing a side do not overlap
    expect(of(checkGeometry(model([slab("S1", A), slab("S2", B)], floor)), "slab-overlaps").status).toBe("pass");
  });

  it("floor under no slab is a gap, for review with where it is — never a stop: the walls may be a fence's", () => {
    const half = checkGeometry(model([slab("S1", A)], floor));
    expect(of(half, "slab-gaps").status).toBe("review");
    expect(Number(/= ([\d.]+)%/.exec(of(half, "slab-gaps").detail)![1])).toBeGreaterThan(40);
    expect(half.ok).toBe(true);
    expect(of(half, "slab-gaps").share).toBeGreaterThan(0.4); // what the engineer is asked about (anomalies.ts)
    expect(of(half, "slab-gaps").at.length).toBeGreaterThan(0);
    expect(of(half, "slab-gaps").at.every((p) => p.x > 6000)).toBe(true);
    const strip = checkGeometry(model([slab("S1", A), slab("S2", P(6, 0, 11, 0, 11, 6, 6, 6))], floor)); // a metre missing along one side
    expect(of(strip, "slab-gaps").status).toBe("review");
  });

  it("P-331: a closed shape apart from the building with no slab is not floor under no slab; it is named on its own", () => {
    // a schedule's box drawn 8 m beside the plan: closed lines like any room's
    const box = P(20, 0, 26, 0, 26, 4, 20, 4), both = [...ring(floor), ...ring(box)];
    const alone = checkGeometry(model([slab("S1", A), slab("S2", B)], floor));
    const r = checkGeometry(model([slab("S1", A), slab("S2", B)], floor, { floorLines: both }));
    expect(of(r, "slab-gaps").status).toBe("pass");
    expect(of(r, "slab-gaps").share).toBe(of(alone, "slab-gaps").share);
    expect(of(r, "slab-gaps").detail).toBe(of(alone, "slab-gaps").detail);
    // …and it is not hidden: its own item, for review, with where it is
    expect(of(r, "floor-apart").status).toBe("review");
    expect(of(r, "floor-apart").detail).toContain("in 1 places");
    expect(of(r, "floor-apart").at).toHaveLength(1);
    expect(of(r, "floor-apart").at[0].x).toBeGreaterThan(20000);
    expect(of(r, "floor-apart").title.ar).toBe("لا توجد مساحة مغلقة منفصلة عن دور المبنى بلا بلاطة");
    expect(of(r, "floor-apart").fix).toBeDefined();
    expect(r.ok).toBe(true);
    expect(of(alone, "floor-apart").status).toBe("pass");
    // a part of the building's own floor with no slab stays the gap it was, box or no box
    const half = checkGeometry(model([slab("S1", A)], floor)), halfBox = checkGeometry(model([slab("S1", A)], floor, { floorLines: both }));
    expect(of(halfBox, "slab-gaps").share).toBe(of(half, "slab-gaps").share);
    expect(of(halfBox, "slab-gaps").share).toBeGreaterThan(0.4);
    expect(of(halfBox, "slab-gaps").at.every((p) => p.x > 6000 && p.x < 12000)).toBe(true);
    // no part of the floor carries a slab: nothing tells the building, and all that is enclosed is measured
    const none = checkGeometry(model([slab("S1", P(40, 0, 46, 0, 46, 6, 40, 6))], floor, { floorLines: both }));
    expect(of(none, "slab-gaps").share).toBeGreaterThan(0.9);
    expect(of(none, "floor-apart").status).toBe("pass");
  });

  it("the same total area in the wrong place is caught: sums agree, coverage does not", () => {
    // 72 m² of floor, 72 m² of slabs — but one slab lies beside the building
    const r = checkGeometry(model([slab("S1", A), slab("S2", P(14, 0, 20, 0, 20, 6, 14, 6))], floor));
    expect(of(r, "slab-gaps").status).toBe("review");
    expect(of(r, "slab-inside-floor").status).toBe("review");
    expect(of(r, "slab-inside-floor").at.every((p) => p.x > 14000)).toBe(true);
  });

  it("a well inside a slab: the net area; a slab that is mostly well is for review", () => {
    const small = checkGeometry(model([slab("S1", A), slab("S2", B)], floor, { openings: [{ at: { x: 3000, y: 3000 }, w: 1500, h: 1500 }] }));
    expect(of(small, "slab-net-area").status).toBe("pass");
    expect(of(small, "slab-net-area").detail).toContain("openings inside slabs 2.3 m²");
    expect(of(small, "slab-gaps").status).toBe("pass"); // the well is not a gap
    const big = checkGeometry(model([slab("S1", A), slab("S2", B)], floor, { openings: [{ at: { x: 3000, y: 3000 }, w: 5000, h: 5000 }] }));
    expect(of(big, "slab-net-area").status).toBe("review");
    expect(of(big, "slab-net-area").elements).toEqual(["S1"]);
  });
});

describe("beams and columns", () => {
  const A = P(0, 0, 6, 0, 6, 6, 0, 6), floor = A;
  it("a beam with a free end, and a beam on nothing, are for review (the 3-D model leaves the second out and says so); a repeated beam fails", () => {
    const L = model([slab("S1", A)], floor);
    const free = checkGeometry({ ...L, beams: [...L.beams, beam("B9", { x: 3000, y: 0 }, { x: 3000, y: 3000 })] });
    expect(of(free, "beam-supports").status).toBe("review"); // one end on the edge beam running through, the other in the air
    expect(of(free, "beam-supports").elements).toEqual(["B9"]);
    const floating = checkGeometry({ ...L, beams: [...L.beams, beam("B9", { x: 2000, y: 2000 }, { x: 4000, y: 2000 })] });
    expect(of(floating, "beam-supports").status).toBe("review");
    expect(of(floating, "beam-supports").detail).toContain("in a frame standing on no column 1 [B9]");
    const twice = checkGeometry({ ...L, beams: [...L.beams, beam("B9", L.beams[0].b, L.beams[0].a)] });
    expect(of(twice, "beam-supports").detail).toContain("repeated 1");
    expect(of(twice, "beam-supports").status).toBe("fail");
  });
  it("a beam resting on a beam is supported", () => {
    const L = model([slab("S1", A)], floor);
    const r = checkGeometry({ ...L, beams: [...L.beams, beam("B9", { x: 3000, y: 0 }, { x: 3000, y: 6000 })] });
    expect(of(r, "beam-supports").status).toBe("pass");
  });
  it("a column drawn twice fails; one framed by no beam or outside the walls is for review", () => {
    const L = model([slab("S1", A)], floor);
    expect(of(checkGeometry({ ...L, columns: [...L.columns, col("C9", { x: 60, y: 40 })] }), "column-places").status).toBe("fail");
    const alone = checkGeometry({ ...L, columns: [...L.columns, col("C9", { x: 3000, y: 3000 })] });
    expect(of(alone, "column-places").status).toBe("review");
    const out = checkGeometry({ ...L, columns: [...L.columns, col("C9", { x: 9000, y: 3000 })] });
    expect(of(out, "column-places").detail).toContain("outside the walls 1 [C9]");
  });
});

describe("up the building, levels and units", () => {
  const A = P(0, 0, 6, 0, 6, 6, 0, 6), L = model([slab("S1", A)], A);
  it("a floor whose columns stand over this floor's passes; a planted column is for review; floors not laid over each other fail", () => {
    expect(of(checkGeometry(L, { floors: [{ title: "first", layout: L }] }), "column-continuity").status).toBe("pass");
    const planted = { ...L, columns: [...L.columns, col("C9", { x: 3000, y: 6000 })] };
    const r = checkGeometry(L, { floors: [{ title: "first", layout: planted }] });
    expect(of(r, "column-continuity").status).toBe("review");
    expect(of(r, "column-continuity").detail).toContain("first: 1 of 5");
    const shifted = { ...L, columns: L.columns.map((c) => ({ ...c, at: { x: c.at.x + 900, y: c.at.y } })) };
    expect(of(checkGeometry(L, { floors: [{ title: "first", layout: shifted }] }), "column-continuity").status).toBe("fail");
    expect(checkGeometry(L).notChecked.some((x) => x.startsWith("column continuity"))).toBe(true);
  });
  it("storey heights: an unusual one for review, an impossible one fails; split levels are said not to be modelled", () => {
    expect(of(checkGeometry(L, { inputs: { ...TEST_INPUTS, groundHeight: 8000 } }), "levels").status).toBe("review");
    expect(of(checkGeometry(L, { inputs: { ...TEST_INPUTS, floorHeight: 0 } }), "levels").status).toBe("fail");
    expect(of(checkGeometry(L, { inputs: TEST_INPUTS }), "levels").detail).toContain("split levels and sloped slabs are not modelled");
  });
  it("a drawing in the wrong unit fails; a guessed unit is for review", () => {
    const tiny = model([slab("S1", A.map((p) => ({ x: p.x / 1000, y: p.y / 1000 })), { area: 36 })], A);
    expect(of(checkGeometry(tiny), "units-scale").status).toBe("fail");
    expect(of(checkGeometry({ ...L, drawingUnits: { source: "guessed", scale: 1000 } }), "units-scale").status).toBe("review");
    expect(of(checkGeometry({ ...L, drawingUnits: { source: "header", scale: 1 } }), "units-scale").status).toBe("pass");
  });
  it("says what it could not check instead of passing it", () => {
    const r = checkGeometry({ ...L, floorLines: undefined });
    expect(r.items.some((i) => i.id === "slab-gaps")).toBe(false);
    expect(r.notChecked.some((x) => x.startsWith("coverage"))).toBe(true);
  });
});

describe("on the layout the platform itself makes", () => {
  const inputs = { ...TEST_INPUTS, floors: 2 };
  const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
  const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
  // a hall 12 × 8 m whose lower right corner a sloped wall cuts
  const walls = [wall(0, 0, 8000, 0), wall(12000, 3000, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
  const sloped = { a: { x: 8000, y: 0 }, b: { x: 12000, y: 3000 }, thickness: 250 } as OffAxisWall;
  const edges = [...walls.map(seg), seg(sloped)];
  const L = applySlabEdges(proposeLayout(walls, [], inputs, { edges, offAxisWalls: [sloped] }), [sloped], edges, inputs);

  it("the hall with a cut corner has no failure, and the cut slab's outline agrees with its area", () => {
    const r = checkGeometry(L, { inputs });
    expect(r.counts.fail).toBe(0);
    expect(statuses(r)).toMatchObject({ "slab-outlines": "pass", "slab-overlaps": "pass", "slab-gaps": "pass", "slab-inside-floor": "pass", "beam-supports": "pass" });
  });

  it("a model that fails is kept out of the 3-D analysis, and the design says why; a sound one is analysed", () => {
    const good = designStructure(L, inputs);
    expect(good.geometry!.ok).toBe(true);
    expect(good.model3d).toBeDefined();
    const broken = designStructure({ ...L, slabs: [...L.slabs, { ...L.slabs[0], id: "S99" }] }, inputs);
    expect(broken.geometry!.ok).toBe(false);
    expect(broken.model3d).toBeUndefined();
    expect(broken.warnings.some((w) => w.startsWith("geometry-failed:slab-overlaps"))).toBe(true);
  });
});
