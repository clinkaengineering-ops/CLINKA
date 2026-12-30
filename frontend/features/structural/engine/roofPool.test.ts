// A swimming pool on the roof of a building with no works round it (P-315). It was designed with the site's works only:
// in every other building a pool drawn on the roof carried nothing down. The building here is made up, and the weights
// are summed by hand beside each check.
import { describe, expect, it } from "vitest";
import { buildDrawingSet } from "./drawings";
import { designStructure } from "./design";
import { concreteSolids, floorDetail } from "./solids";
import { buildModel } from "./buildingModel";
import { proposeLayout } from "./layout";
import { withSite, withoutSite } from "./siteInputs";
import { readPool } from "./siteRead";
import { poolOf, type PoolInput, type SiteInputs } from "./siteWorks";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, ParsedDrawing, Segment } from "./types";
import { detectDoors, detectWalls } from "./walls";

const INPUTS: DesignInputs = { ...TEST_INPUTS, floors: 3, floorHeight: 3200 };
const seg = (x1: number, y1: number, x2: number, y2: number, layer = "WALL"): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer }) as Segment;
const ring = (x0: number, y0: number, x1: number, y1: number, layer = "WALL") => [seg(x0, y0, x1, y0, layer), seg(x1, y0, x1, y1, layer), seg(x1, y1, x0, y1, layer), seg(x0, y1, x0, y0, layer)];
/** a building of 10 × 12 m: its outer walls and a cross of inner ones */
function plan(more: Segment[] = [], texts: ParsedDrawing["texts"] = []): ParsedDrawing {
  const segments = [...ring(0, 0, 10000, 250), ...ring(0, 11750, 10000, 12000), ...ring(0, 0, 250, 12000), ...ring(9750, 0, 10000, 12000), ...ring(0, 5875, 10000, 6125), ...ring(4875, 0, 5125, 12000), ...more];
  return { segments, arcs: [], texts, layers: ["WALL"], unitScale: 1, unitSource: "header", bounds: { min: { x: -500, y: -500 }, max: { x: 10500, y: 12500 } } } as unknown as ParsedDrawing;
}
const walls = detectWalls(plan()), layout = proposeLayout(walls, detectDoors(plan()), INPUTS);
/** 3.8 × 4.0 m of water, 1.2 m deep: 3.8 × 4.0 × 1.2 × 10 kN/m³ = 182.4 kN of water alone */
const POOL: PoolInput = { min: { x: 600, y: 600 }, max: { x: 4400, y: 4600 }, depth: 1200 }, WATER = 3.8 * 4.0 * 1.2 * 10;
const sum = (v: Record<string, number>) => Object.values(v).reduce((a, b) => a + b, 0);
const down = (d: ReturnType<typeof designStructure>) => d.columns.reduce((s, c) => s + c.pu, 0);

describe("a pool on the roof of a building with no site works (P-315)", () => {
  const bare = designStructure(layout, INPUTS), wet = designStructure(layout, { ...INPUTS, pool: POOL });

  it("D: is designed, and its whole weight goes down the columns to the foundations", () => {
    expect(bare.site).toBeUndefined();
    const pool = wet.site!.pool!;
    // more than its water: the base, the walls and the beams are concrete
    expect(pool.mass).toBeGreaterThan(WATER);
    // on the columns, factored: at least the water with the liquid's factor 1.6
    expect(sum(pool.perColumn)).toBeGreaterThan(1.6 * WATER);
    // …and every kN of it is in the columns' loads, and no more (their own heavier sections apart: within 3 %)
    expect(down(wet) - down(bare)).toBeGreaterThan(0.99 * sum(pool.perColumn));
    expect(down(wet) - down(bare)).toBeLessThan(1.03 * sum(pool.perColumn) + 0.03 * down(bare));
    // no wall, ramp or yard was made up with it
    expect(wet.site!.walls).toEqual([]);
    expect(wet.site!.ramp).toBeUndefined();
  });

  it("moves with the building in an earthquake: its mass is on the roof", () => {
    const top = (d: typeof bare) => d.lateral!.storeys[d.lateral!.storeys.length - 1].w;
    expect(top(wet) - top(bare)).toBeGreaterThan(WATER);
    expect(wet.lateral!.weight - bare.lateral!.weight).toBeGreaterThan(0.99 * wet.site!.pool!.mass);
  });

  it("is in the analysis model, the 3-D building and the sheets", () => {
    const inputs = { ...INPUTS, pool: POOL };
    expect(buildModel(layout, wet, inputs).notes.filter((n) => n.startsWith("pool-not-modelled"))).toEqual([]);
    const set = buildDrawingSet(layout, wet, walls, inputs, { project: "T" } as never);
    const solids = concreteSolids(buildModel(layout, wet, inputs), [], set.raft, layout.openings, undefined, floorDetail(layout, wet, inputs), layout).filter((s) => s.kind === "site");
    expect(solids.some((s) => s.label.startsWith("pool wall"))).toBe(true);
    expect(solids.filter((s) => !/^pool|^PB/.test(s.label))).toEqual([]);
    expect(set.sheets.filter((s) => s.title.en === "ROOF SWIMMING POOL")).toHaveLength(1);
    expect(buildDrawingSet(layout, bare, walls, INPUTS, { project: "T" } as never).sheets.some((s) => s.title.en === "ROOF SWIMMING POOL")).toBe(false);
  });

  it("says its depth is the platform's own figure until the engineer gives it", () => {
    expect(wet.warnings).toContain("site-pool-depth:1200");
    const said = designStructure(layout, { ...INPUTS, pool: { ...POOL, depth: 1500, depthSaid: true } });
    expect(said.warnings.filter((w) => w.startsWith("site-pool-depth"))).toEqual([]);
    // 30 cm more water: 3.8 × 4.0 × 0.3 × 10 = 45.6 kN more, at least
    expect(said.site!.pool!.mass - wet.site!.pool!.mass).toBeGreaterThan(45.6);
  });

  it("E: stands beside the tanks and the stair's room on the same roof, each with its own weight", () => {
    const top = (d: typeof bare) => d.lateral!.storeys[d.lateral!.storeys.length - 1].w;
    const tanks = designStructure(layout, { ...INPUTS, roofRoom: { stairRoom: false, tanks: 10 } }), both = designStructure(layout, { ...INPUTS, roofRoom: { stairRoom: false, tanks: 10 }, pool: POOL });
    // ten cubic metres of water in the tanks: 100 kN
    expect(top(tanks) - top(bare)).toBeGreaterThan(100);
    expect(top(both) - top(tanks)).toBeGreaterThan(WATER);
    expect(both.roofRoom).toEqual(tanks.roofRoom);
  });

  it("is read from the roof's plan by its name, whatever plan the columns start from", () => {
    // the roof's own sheet: a rectangle of 5 × 4 m round the word
    const roof = plan(ring(1000, 1000, 6000, 5000, "POOL"), [{ at: { x: 3500, y: 3000 }, text: "S.POOL", height: 200 }] as ParsedDrawing["texts"]);
    const found = readPool(roof, [])!;
    expect([found.max.x - found.min.x, found.max.y - found.min.y, found.depth]).toEqual([5000, 4000, 1200]);
    expect(found.depthSaid).toBeUndefined();
    expect(readPool(plan(ring(1000, 1000, 6000, 5000, "POOL")), [])).toBeNull();
  });

  it("is the site's pool once the site's works are asked for, and the building's again when they are turned off", () => {
    const site: SiteInputs = { outer: [{ x: -2500, y: -3000 }, { x: 13500, y: -3000 }, { x: 13500, y: 15000 }, { x: -2500, y: 15000 }], inner: [{ x: -2250, y: -2750 }, { x: 13250, y: -2750 }, { x: 13250, y: 14750 }, { x: -2250, y: 14750 }], t: 250, yard: 2400 };
    const on = withSite({ ...INPUTS, pool: POOL }, site, false);
    expect(on.pool).toBeUndefined();
    expect(on.site!.pool).toEqual(POOL);
    expect(poolOf(on)).toEqual(POOL);
    const off = withoutSite(on);
    expect(off.site).toBeUndefined();
    expect(off.pool).toEqual(POOL);
    expect(off.floors).toBe(INPUTS.floors);
  });
});
