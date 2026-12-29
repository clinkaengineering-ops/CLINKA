// The entrances of a building in a sunken yard, its boundary wall past the slab that props it, and its pool's stirrups.
import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { besideEntrance, openEntrances } from "./entrances";
import { proposeLayout } from "./layout";
import { designSite, wallRuns, type SiteInputs } from "./siteWorks";
import { parseStirrups, shearCapacity, shearDepth } from "./stirrups";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Wall } from "./types";

const INPUTS: DesignInputs = { ...TEST_INPUTS, floors: 3, floorHeight: 3200 };
const H = (y: number, x0: number, x1: number): Wall => ({ orientation: "H", a: { x: x0, y }, b: { x: x1, y }, thickness: 250 }) as Wall;
const V = (x: number, y0: number, y1: number): Wall => ({ orientation: "V", a: { x, y: y0 }, b: { x, y: y1 }, thickness: 250 }) as Wall;
/** 10 × 10 m on nine columns, in a plot whose north wall is at y = 12 m */
const house = () => proposeLayout([H(0, 0, 10000), H(5000, 0, 10000), H(10000, 0, 10000), V(0, 0, 10000), V(5000, 0, 10000), V(10000, 0, 10000)], [], INPUTS, { archColumns: [0, 5000, 10000].flatMap((x) => [0, 5000, 10000].map((y) => ({ at: { x, y }, w: 300, h: 300 }))) });
const ring = (x0: number, y0: number, x1: number, y1: number) => [{ x: x1, y: y1 }, { x: x0, y: y1 }, { x: x0, y: y0 }, { x: x1, y: y0 }];
const site = (more: Partial<SiteInputs> = {}): SiteInputs => ({ outer: ring(-2000, -2000, 12000, 12000), inner: ring(-1750, -1750, 11750, 11750), t: 250, yard: 2450, ground: 900, bridges: [], ...more });
const door = (x0: number, x1: number) => [{ a: { x: x0, y: 11750 }, b: { x: x1, y: 11750 }, span: 1750 }];

describe("an entrance's steps", () => {
  it("P-261: the steps of an entrance are cut out of the slab they climb to, with a beam where they arrive", () => {
    const l = house(), o = openEntrances(l, site({ bridges: door(200, 4800) }));
    // five risers from +0.15 to +0.90: four treads of 300 inside the edge's line
    const cut = o.slabs.find((p) => p.poly)!;
    expect(o.slabs.filter((p) => p.poly)).toHaveLength(1);
    expect(cut.area).toBeCloseTo(5 * (5 - 1.2), 1);
    const edge = (q: typeof l) => q.beams.filter((b) => b.axis === "X" && Math.abs(b.a.y - 10000) < 60);
    expect(edge(l).length - edge(o).length).toBe(1);
    expect(o.freeBeams).toHaveLength(1);
    expect(o.freeBeams![0].a.y).toBeCloseTo(8800, -1);
    const d = designStructure(o, INPUTS), head = d.slopedBeams!.find((b) => b.id)!;
    expect(head.ok).toBe(true);
    expect(d.slabs.every((q) => q.ok)).toBe(true);
  });
  it("P-268: a beam beside an entrance's well is not a band hidden in the slab", () => {
    const o = openEntrances(house(), site({ bridges: door(200, 4800) }));
    // the beam along the well's side has slab on one side only there: it is not hidden in it
    const along = (y: string) => o.beams.filter((b) => b.axis === y && besideEntrance(o, b)).map((b) => Math.round(b.a.x));
    expect(along("Y").sort()).toEqual([0, 5000]);
    expect(designStructure(o, { ...INPUTS, system: "hidden" }).beams.filter((b) => b.hidden).some((b) => besideEntrance(o, o.beams.find((q) => q.id === b.id)!))).toBe(false);
  });
  it("an entrance narrower than its bay leaves the slab and its beam, and says so", () => {
    const l = house(), o = openEntrances(l, site({ bridges: door(1000, 3000) }));
    expect(o.beams).toHaveLength(l.beams.length);
    expect(o.slabs).toEqual(l.slabs);
    expect(o.warnings).toContain("entrance-in-bay:1");
    expect(openEntrances(l, undefined)).toBe(l);
  });
});

describe("the boundary wall and the pool", () => {
  it("P-263: the boundary wall is propped only as far as the ground slab goes", () => {
    const l = house(), outer = ring(-2000, -125, 16000, 12000), at = l.columns.map((c) => c.at);
    const south = wallRuns(outer, at).filter((r) => Math.abs(r.a.y + 125) < 1 && Math.abs(r.b.y + 125) < 1);
    expect(south.map((r) => [r.kind, Math.round(Math.abs(r.b.x - r.a.x))])).toEqual([["free", 2000], ["propped", 10000], ["free", 6000]]);
    const w = designSite(l, { ...INPUTS, site: site({ outer }) })!.walls, of = (k: string) => w.find((q) => q.kind === k)!;
    expect(of("propped").length).toBeCloseTo(10, 1);
    expect(of("propped").length + of("free").length).toBeCloseTo(2 * (18 + 12.125), 1);
    expect(of("free").earth.area).toBeGreaterThan(of("propped").earth.area);
    // a wall ending within 60 cm of the slab's end is held by the one round the corner
    expect(wallRuns(ring(-300, -125, 10300, 12000), at).filter((r) => Math.abs(r.a.y + 125) < 1 && Math.abs(r.b.y + 125) < 1)).toHaveLength(1);
  });
  it("P-262: the pool's beams carry their shear with the yield of the stirrups' own steel", () => {
    const p = designSite(house(), { ...INPUTS, site: site({ pool: { min: { x: 600, y: 600 }, max: { x: 4400, y: 4600 }, depth: 1400 } }) })!.pool!;
    expect(p.beams.length).toBeGreaterThan(2);
    for (const b of p.beams) {
      expect(parseStirrups(b.stirrups)).not.toBeNull();
      expect(shearCapacity(b.stirrups, b.b, shearDepth(b.h), INPUTS.fcu)).toBeGreaterThanOrEqual(b.vu * 0.999);
    }
  });
});