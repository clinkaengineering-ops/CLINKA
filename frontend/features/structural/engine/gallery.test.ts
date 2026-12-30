// A floor that is a gallery round a hall open to the floor below — a mosque's mezzanine. Found on a real mosque:
// its plan crosses the 18.5 m hall with an X; the platform read no void (an X larger than 8 m was never a well), put
// a full slab there, loaded the columns as if it were floor, and gave the roof over the hall the gallery's plan.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { buildModel, isGallery } from "./buildingModel";
import { findOpenings, removeVoidPanels, MAX_WELL } from "./openings";
import { heldAt, unbracedHeights } from "./floorDesign";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, ParsedDrawing, Pt, Segment, Wall } from "./types";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const seg = (a: Pt, b: Pt, layer = "finish"): Segment => ({ a, b, layer });
const drawing = (segments: Segment[]) => ({ segments, arcs: [], texts: [], layers: [], unitScale: 1, unitSource: "content" }) as unknown as ParsedDrawing;
const cross = (x0: number, y0: number, x1: number, y1: number) => [seg({ x: x0, y: y0 }, { x: x1, y: y1 }), seg({ x: x0, y: y1 }, { x: x1, y: y0 })];

describe("the X of a hall open to the floor below", () => {
  it("is read as a void, though far larger than a well", () => {
    const found = findOpenings(drawing(cross(1000, 1000, 19500, 19500)));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ w: 18500, h: 18500, at: { x: 10250, y: 10250 } });
  });
  it("a well's X is read as before", () => {
    expect(findOpenings(drawing(cross(0, 0, 3000, 2000)))).toHaveLength(1);
  });
  it("an X beyond a well's size on one side only is not a void: it stood in every shop bay of an office's ground plan", () => {
    expect(findOpenings(drawing(cross(0, 0, 8200, 3700)))).toHaveLength(0);
    expect(findOpenings(drawing(cross(0, 0, 4600, 12200)))).toHaveLength(0);
  });
  it("two very long lines that cross far from square are not a void", () => {
    expect(findOpenings(drawing(cross(0, 0, 29000, 9000)))).toHaveLength(0);
  });
});

// a 4 × 3 bay floor of 5 m bays; the hall is the 3 × 3 bays on the right, the gallery the strip on the left
const xs = [0, 5000, 10000, 15000, 20000], ys = [0, 5000, 10000, 15000];
const walls: Wall[] = [wall(0, 0, 20000, 0), wall(0, 15000, 20000, 15000), wall(0, 0, 0, 15000), wall(20000, 0, 20000, 15000), wall(5000, 0, 5000, 15000)];
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 2, system: "solid", maxSpan: 5500 } as DesignInputs;
const edges = walls.map((w) => seg(w.a, w.b, "WALL"));
const base = proposeLayout(walls, [], inputs, { edges, gridX: xs, gridY: ys });
const hallVoid = { at: { x: 12500, y: 7500 }, w: 14500, h: 14500, kind: "well" as const };
const gallery: Layout = removeVoidPanels({ ...base, openings: [hallVoid] });

describe("a gallery floor: the hall's panels are no slab", () => {
  it("the panels in the void go, and the gallery's stay", () => {
    expect(gallery.slabs.length).toBeLessThan(base.slabs.length);
    expect(gallery.slabs.every((p) => p.max.x <= 5000 + 1)).toBe(true);
    expect(gallery.warnings.some((w) => w.startsWith("void-panels:"))).toBe(true);
  });
  it("a beam with the void on both its sides goes; the void's edge beam and the outer walls' beams stay", () => {
    const mid = (b: { a: Pt; b: Pt }) => ({ x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 });
    const inVoid = (p: Pt) => p.x > 5000 + 1 && p.x < 20000 - 1 && p.y > 1 && p.y < 15000 - 1;
    expect(base.beams.some((b) => inVoid(mid(b)))).toBe(true); // there were beams across the hall
    expect(gallery.beams.some((b) => inVoid(mid(b)))).toBe(false);
    expect(gallery.beams.some((b) => Math.abs(mid(b).x - 5000) < 1)).toBe(true); // the edge of the void
    expect(gallery.beams.some((b) => Math.abs(mid(b).x - 20000) < 1)).toBe(true); // the far outer wall
    expect(gallery.warnings.some((w) => w.startsWith("void-beams-out:"))).toBe(true);
  });
  it("the columns take the floor's load from where there is slab: the void loads none of them", () => {
    const one: DesignInputs = { ...inputs, floors: 1 };
    const full = designStructure(base, one).columns.reduce((s, c) => s + c.pu, 0);
    const part = designStructure(gallery, one).columns.reduce((s, c) => s + c.pu, 0);
    // a quarter of the floor is slab: with the beams and the columns' own weight, well under half the full floor's load
    expect(part).toBeLessThan(0.5 * full);
    expect(part).toBeGreaterThan(0.15 * full);
  });
});

describe("the building: a gallery under the roof", () => {
  const ids = Object.fromEntries(gallery.columns.map((c) => [c.id, base.columns.find((b) => b.xi === c.xi && b.yi === c.yi)!.id]));
  const r = designStructure(base, inputs, { otherFloors: [{ title: "mezzanine", count: 1, below: true, layout: gallery, ids, ended: [] }] });
  const model = buildModel(base, r, inputs);

  it("a floor with a hall-sized opening is a gallery; one with a well is not", () => {
    expect(isGallery(gallery)).toBe(true);
    expect(isGallery({ ...base, openings: [{ at: { x: 2500, y: 2500 }, w: 2000, h: MAX_WELL, kind: "well" }] })).toBe(false);
  });
  it("the roof over it is the building's own footprint, not the gallery's plan", () => {
    expect(model.storeys.map((s) => [s.name, s.kind, s.floor])).toEqual([["F1", "other", 0], ["ROOF", "roof", undefined]]);
    const beamsOf = (k: number) => new Set(model.members.filter((m) => m.kind === "beam" && m.storey === k).map((m) => m.ref)).size;
    expect(beamsOf(1)).toBe(base.beams.length);
    expect(beamsOf(0)).toBe(gallery.beams.length);
  });
  it("a set-back floor (no hall void) still gives its plan to the roof over it", () => {
    const setBack: Layout = { ...gallery, openings: [] };
    const r2 = designStructure(base, inputs, { otherFloors: [{ title: "top", count: 1, below: true, layout: setBack, ids, ended: [] }] });
    expect(buildModel(base, r2, inputs).storeys.map((s) => s.floor)).toEqual([0, 0]);
  });
  it("the columns carry the roof and the gallery — not two full floors", () => {
    const two = designStructure(base, inputs).columns.reduce((s, c) => s + c.pu, 0);
    const withGallery = r.columns.reduce((s, c) => s + c.pu, 0);
    expect(withGallery).toBeLessThan(0.85 * two);
    expect(r.validation?.items.find((i) => i.id === "load-balance")?.status).toBe("pass");
  });
  it("with one floor entered the gallery is not designed — and the design says so", () => {
    const r1 = designStructure(base, { ...inputs, floors: 1 }, { otherFloors: [{ title: "mezzanine", count: 1, below: true, layout: gallery, ids, ended: [] }] });
    expect(r1.otherFloors).toBeUndefined();
    expect(r1.warnings).toContain("other-floors-left:mezzanine");
    expect(r.warnings.some((w) => w.startsWith("other-floors-left"))).toBe(false);
  });
  it("the roof's beams are checked against the 3-D analysis and none is left short of it", () => {
    const cmp = r.model3d?.comparison;
    expect(cmp).toBeDefined();
    expect([...cmp!.beamsPos, ...cmp!.beamsNeg].filter((x) => x.ratio < 0.95)).toEqual([]);
  });
});

describe("the hall's columns pass the gallery's level unheld", () => {
  const ids = Object.fromEntries(gallery.columns.map((c) => [c.id, base.columns.find((b) => b.xi === c.xi && b.yi === c.yi)!.id]));
  const others = [{ title: "mezzanine", count: 1, below: true, layout: gallery, ids, ended: [] }];
  const r = designStructure(base, inputs, { otherFloors: others });
  const inHall = (c: { at: Pt }) => c.at.x > 5000 + 1 && c.at.x < 20000 - 1 && c.at.y > 1 && c.at.y < 15000 - 1;
  const hallIds = base.columns.filter(inHall).map((c) => c.id);

  it("there are columns inside the hall, with no beam and no slab of the gallery at them", () => {
    expect(hallIds.length).toBeGreaterThan(0);
    for (const c of gallery.columns.filter(inHall)) expect(heldAt(gallery, c.at)).toBe(false);
    // a column on the void's edge, and one on the hall's outer wall, are held
    expect(heldAt(gallery, { x: 5000, y: 5000 })).toBe(true);
    expect(heldAt(gallery, { x: 20000, y: 5000 })).toBe(true);
  });

  it("their unbraced height is the two storeys together; the others' is one storey", () => {
    const h = unbracedHeights(base.columns, [inputs.floorHeight, inputs.floorHeight], others);
    expect([...h.keys()].sort()).toEqual([...hallIds].sort());
    for (const v of h.values()) expect(v).toBe(2 * inputs.floorHeight);
  });

  it("a set-back floor that holds every column it has leaves none unbraced", () => {
    expect(unbracedHeights(base.columns, [3000, 3000], [{ count: 1, below: true, layout: base, ids: Object.fromEntries(base.columns.map((c) => [c.id, c.id])) }]).size).toBe(0);
  });

  it("they are designed on that height, and the design says which", () => {
    const tall = r.columns.filter((c) => c.notes.includes("double-height")).map((c) => c.id);
    expect(tall.sort()).toEqual([...hallIds].sort());
    expect(r.warnings.some((w) => w.startsWith("column-double-height:"))).toBe(true);
    // the same building with the hall's columns held at every floor needs no more steel in them than this one
    const plain = designStructure(base, inputs);
    for (const id of hallIds) {
      // no walls hold this building, so one storey is already a long column (ECP 203-2025 Table 6-7: 10, not 15; P-298);
      // the two together are longer, with a larger additional moment
      const one = plain.columns.find((c) => c.id === id)!.gravity!, two = r.columns.find((c) => c.id === id)!.gravity!;
      expect(one.slender).toBe(true);
      expect(two.slender).toBe(true);
      expect(Math.min(two.dX, two.dY)).toBeGreaterThan(1.5 * Math.min(one.dX, one.dY));
    }
  });

  it("in the 3-D model the gallery's diaphragm does not hold them", () => {
    const model = buildModel(base, r, inputs);
    const tied = new Set(model.diaphragms[0].slaves.map((s) => `${Math.round(model.nodes[s].x * 1000)},${Math.round(model.nodes[s].y * 1000)}`));
    for (const c of base.columns.filter(inHall)) expect(tied.has(`${c.at.x},${c.at.y}`)).toBe(false);
    expect(tied.has("5000,5000")).toBe(true);
    // the roof holds every column
    const roofTied = new Set(model.diaphragms[1].slaves.map((s) => `${Math.round(model.nodes[s].x * 1000)},${Math.round(model.nodes[s].y * 1000)}`));
    for (const c of base.columns) expect(roofTied.has(`${c.at.x},${c.at.y}`)).toBe(true);
    expect(r.model3d?.equilibrium).toBeCloseTo(1, 3);
  });
});

// A side room on the ground plan and under the roof, that the gallery's plan does not reach: its columns were left out
// of the storey below the gallery and hung from the roof.
describe("a column the gallery does not reach, with the roof on it", () => {
  const corner = base.columns.find((c) => c.at.x === 20000 && c.at.y === 15000)!;
  const ids = Object.fromEntries(gallery.columns.filter((c) => c.xi !== corner.xi || c.yi !== corner.yi).map((c) => [c.id, base.columns.find((b) => b.xi === c.xi && b.yi === c.yi)!.id]));
  const others = [{ title: "mezzanine", count: 1, below: true, layout: gallery, ids, ended: [corner.id] }];
  const r = designStructure(base, inputs, { otherFloors: others });
  it("goes down to the foundation in the model", () => {
    const m = buildModel(base, r, inputs);
    expect(m.members.filter((q) => q.kind === "column" && q.ref === corner.id).map((q) => q.storey).sort()).toEqual([0, 1]);
    // no column hangs: every column's foot is the base or the head of the same column below
    for (const q of m.members.filter((x) => x.kind === "column" && x.storey > 0)) expect(m.members.some((x) => x.kind === "column" && x.ref === q.ref && x.storey === q.storey - 1)).toBe(true);
  });
  it("is designed on its whole height: nothing holds it at the gallery's level", () => {
    expect(unbracedHeights(base.columns, [inputs.floorHeight, inputs.floorHeight], others).get(corner.id)).toBe(2 * inputs.floorHeight);
    expect(r.columns.find((c) => c.id === corner.id)!.notes).toContain("double-height");
  });
});
