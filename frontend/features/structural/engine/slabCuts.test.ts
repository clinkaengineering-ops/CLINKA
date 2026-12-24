// A piece the engineer cuts out of a slab becomes the slab's real outline: its area, its loads, its analysis, the
// 3-D view — and the side the cut makes is a free edge unless something is put under it.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { applySlabCuts, type SlabCut } from "./slabCuts";
import { designStructure } from "./design";
import { buildModel } from "./buildingModel";
import { buildDrawingSet } from "./drawings";
import { concreteSolids, slabSolidArea } from "./solids";
import { checkModelsAgree } from "./modelAgreement";
import { polygonArea } from "./polygon";
import { TEST_INPUTS } from "./testInputs";
import type { FreeBeam } from "./freeElements";
import type { DesignInputs, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
const hall = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 3 };
const edges = hall.map(seg);

function build(cuts: SlabCut[] = [], freeBeams: FreeBeam[] = []) {
  const base = applySlabEdges(proposeLayout(hall, [], inputs, { edges, ...(freeBeams.length ? { freeBeams } : {}) }), [], edges, inputs);
  const L = applySlabCuts(base, cuts);
  const r = designStructure(L, inputs);
  const model = buildModel(L, r, inputs);
  const set = buildDrawingSet(L, r, hall, inputs, { project: "t", date: "-" });
  const solids = concreteSolids(model, set.footings, set.raft, L.openings ?? []);
  return { base, L, r, model, solids, agree: checkModelsAgree(L, r, model, solids) };
}

const plain = build();
// the panel at the far corner of the hall, and its corner there
const target = plain.L.slabs.find((s) => s.max.x === 12000 && s.max.y === 8000)!;
const w = target.max.x - target.min.x, h = target.max.y - target.min.y;
/** a triangle off that corner: 2 m along the top side, 1.5 m down the end side */
const corner: SlabCut = { uid: "sc-1", poly: [{ x: 10000, y: 8000 }, { x: 12000, y: 6500 }, { x: 12000, y: 8000 }] };

describe("nothing cut: nothing changes", () => {
  it("the layout is the very same object", () => {
    expect(applySlabCuts(plain.base, [])).toBe(plain.base);
    expect(applySlabCuts(plain.base, undefined)).toBe(plain.base);
  });
});

describe("a triangle cut off a slab's corner", () => {
  const c = build([corner]);
  const p = c.L.slabs.find((s) => s.id === target.id)!;

  it("the slab's outline is what is left: five sides, 1.5 m² less", () => {
    expect(p.poly).toHaveLength(5);
    expect(polygonArea(p.poly!) / 1e6).toBeCloseTo((w * h) / 1e6 - 1.5, 2);
    expect(p.area).toBeCloseTo((w * h) / 1e6 - 1.5, 2);
    expect(p.cutFactor).toBeCloseTo(1 - 1.5 / ((w * h) / 1e6), 3);
    expect(c.L.slabCuts).toEqual([corner]);
    expect(c.L.warnings).toContain("slab-cut:1");
  });

  it("the side the cut made is a free edge, and the others are not", () => {
    const k = p.poly!.findIndex((a, i) => { const b = p.poly![(i + 1) % p.poly!.length]; return [a, b].every((q) => (q.x === 10000 && q.y === 8000) || (q.x === 12000 && q.y === 6500)); });
    expect(k).toBeGreaterThanOrEqual(0);
    expect(p.edgeFree).toEqual(p.poly!.map((_, i) => i === k));
    expect(c.L.warnings).toContain(`slab-free-edge:${p.id}`);
  });

  it("it is designed on that outline by its own plate analysis, in equilibrium", () => {
    const d = c.r.slabs.find((s) => s.id === p.id)!;
    expect(d.plate).toBeDefined();
    expect(d.plate!.shape).toBe("polygon");
    expect(Math.abs(d.plate!.equilibrium - 1)).toBeLessThan(0.01);
    expect(d.area).toBeCloseTo(p.area!, 2);
  });

  it("the other slabs are as they were, and the building still balances", () => {
    for (const s of plain.L.slabs.filter((x) => x.id !== target.id)) expect(c.L.slabs.find((x) => x.id === s.id)).toEqual(s);
    expect(Math.abs(c.r.model3d!.equilibrium - 1)).toBeLessThan(0.001);
    expect(c.r.geometry!.counts.fail).toBe(0);
  });

  it("the 3-D slab has the cut outline, and the models agree", () => {
    const solid = c.solids.find((s) => s.kind === "slab" && s.label.startsWith(`${p.id} `))!;
    expect(solid.poly).toHaveLength(5);
    expect(slabSolidArea(solid)).toBeCloseTo(p.area!, 1);
    expect(c.agree.ok).toBe(true);
  });

  it("less slab is carried: the building weighs less than before the cut", () => {
    const total = (r: typeof c.r) => r.columns.reduce((s, x) => s + (x.perFloor ?? 0), 0);
    expect(total(c.r)).toBeLessThanOrEqual(total(plain.r) + 1e-6);
  });
});

describe("the side a cut makes, with something under it", () => {
  it("a beam drawn along it holds it: no free edge", () => {
    const along: FreeBeam = { uid: "fb-e", a: { x: 10000, y: 8000 }, b: { x: 12000, y: 6500 } };
    const c = build([corner], [along]);
    const p = c.L.slabs.find((s) => s.id === target.id)!;
    expect(p.poly).toHaveLength(5);
    expect(p.edgeFree).toBeUndefined();
    expect(c.L.warnings.some((x) => x.startsWith("slab-free-edge:"))).toBe(false);
  });

  it("left free, the slab deflects at least as much as when it is held", () => {
    const along: FreeBeam = { uid: "fb-e", a: { x: 10000, y: 8000 }, b: { x: 12000, y: 6500 } };
    const free = build([corner]).r.slabs.find((s) => s.id === target.id)!, held = build([corner], [along]).r.slabs.find((s) => s.id === target.id)!;
    expect(free.plate!.wElastic).toBeGreaterThanOrEqual(held.plate!.wElastic - 1e-9);
  });
});

describe("a strip cut off one end leaves a rectangle with a free side", () => {
  // the last 1.2 m of the panel, across its whole height
  const strip: SlabCut = { uid: "sc-2", poly: [{ x: 10800, y: target.min.y }, { x: 12000, y: target.min.y }, { x: 12000, y: target.max.y }, { x: 10800, y: target.max.y }] };
  const c = build([strip]);
  const p = c.L.slabs.find((s) => s.id === target.id)!;
  it("it is not designed as the rectangle held on four sides", () => {
    expect(p.shape).toBe("rectangle");
    expect(p.edgeFree?.filter(Boolean)).toHaveLength(1);
    const d = c.r.slabs.find((s) => s.id === p.id)!;
    expect(d.plate).toBeDefined();
    expect(Math.abs(d.plate!.equilibrium - 1)).toBeLessThan(0.01);
  });
});

describe("cuts that are not made into an outline", () => {
  it("a cut right across a slab is not done, and said: the slab is as it was", () => {
    const across: SlabCut = { uid: "sc-3", poly: [{ x: 9500, y: target.min.y }, { x: 10500, y: target.min.y }, { x: 10500, y: target.max.y }, { x: 9500, y: target.max.y }] };
    const L = applySlabCuts(plain.base, [across]);
    expect(L.slabs.find((s) => s.id === target.id)).toEqual(target);
    expect(L.warnings).toContain("slab-cut-unsupported:1");
    // it stays on the layout, marked as not made
    expect(L.slabCuts).toEqual([across]);
    expect(L.slabCutsOff).toEqual(["sc-3"]);
  });
  it("a rectangle wholly inside a slab is an ordinary opening", () => {
    const hole: SlabCut = { uid: "sc-4", poly: [{ x: 9500, y: 5500 }, { x: 10500, y: 5500 }, { x: 10500, y: 6500 }, { x: 9500, y: 6500 }] };
    const L = applySlabCuts(plain.base, [hole]);
    expect(L.openings).toEqual([{ at: { x: 10000, y: 6000 }, w: 1000, h: 1000, kind: "well", uid: "sc-4" }]);
    expect(L.slabs.find((s) => s.id === target.id)!.poly).toBeUndefined();
  });
  it("a triangle wholly inside a slab is not done, and said", () => {
    const tri: SlabCut = { uid: "sc-5", poly: [{ x: 9500, y: 5500 }, { x: 10500, y: 5500 }, { x: 10000, y: 6500 }] };
    const L = applySlabCuts(plain.base, [tri]);
    expect(L.warnings).toContain("slab-cut-unsupported:1");
    expect(L.openings ?? []).toEqual([]);
  });
  it("a cut over a whole slab takes it away, and said", () => {
    const all: SlabCut = { uid: "sc-6", poly: [{ x: target.min.x - 100, y: target.min.y - 100 }, { x: target.max.x + 100, y: target.min.y - 100 }, { x: target.max.x + 100, y: target.max.y + 100 }, { x: target.min.x - 100, y: target.max.y + 100 }] };
    const L = applySlabCuts(plain.base, [all]);
    expect(L.slabs.some((s) => s.id === target.id)).toBe(false);
    expect(L.warnings).toContain(`slab-cut-gone:${target.id}`);
  });
  it("a cut that crosses itself, or touches no slab, is said and changes nothing", () => {
    const bow: SlabCut = { uid: "sc-7", poly: [{ x: 9000, y: 5000 }, { x: 11000, y: 7000 }, { x: 11000, y: 5000 }, { x: 9000, y: 7000 }] };
    const away: SlabCut = { uid: "sc-8", poly: [{ x: 30000, y: 30000 }, { x: 32000, y: 30000 }, { x: 32000, y: 32000 }] };
    const L = applySlabCuts(plain.base, [bow, away]);
    expect(L.slabs).toEqual(plain.base.slabs);
    expect(L.warnings).toContain("slab-cut-invalid:1");
    expect(L.warnings).toContain("slab-cut-missed:1");
  });
});

describe("a cut's corner clicked on the face of a beam", () => {
  it("is taken onto the slab's edge: no thin strip of slab is left beside the cut", () => {
    // 125 mm inside the top edge and 100 mm inside the end edge
    const near: SlabCut = { uid: "sc-9", poly: [{ x: 10000, y: 7875 }, { x: 11900, y: 6500 }, { x: 11900, y: 7900 }] };
    const p = applySlabCuts(plain.base, [near]).slabs.find((s) => s.id === target.id)!;
    expect(p.poly).toHaveLength(5);
    expect(p.area).toBeCloseTo((w * h) / 1e6 - 1.5, 2);
    expect(p.edgeFree?.filter(Boolean)).toHaveLength(1);
  });
});

describe("a cut inside a slab with one corner near its edge", () => {
  it("is not taken onto the edge (the outline would be pinched at a point): not made, and said", () => {
    const one: SlabCut = { uid: "sc-10", poly: [{ x: 9000, y: 6000 }, { x: 11000, y: target.min.y + 90 }, { x: 11000, y: 6200 }] };
    const L = applySlabCuts(plain.base, [one]);
    expect(L.slabs.find((s) => s.id === target.id)).toEqual(target);
    expect(L.warnings).toContain("slab-cut-unsupported:1");
  });
  it("touching the edge at exactly one point: the same", () => {
    const one: SlabCut = { uid: "sc-11", poly: [{ x: 9000, y: 6000 }, { x: 11000, y: target.min.y }, { x: 11000, y: 6200 }] };
    const L = applySlabCuts(plain.base, [one]);
    expect(L.slabs.find((s) => s.id === target.id)).toEqual(target);
    expect(L.warnings).toContain("slab-cut-unsupported:1");
  });
});
