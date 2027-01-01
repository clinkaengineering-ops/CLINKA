// A terrace that runs on round the building. The plans here are made up; lengths and loads are summed by hand.
import { describe, expect, it } from "vitest";
import { bandLoadOn, designCantilever, onBalcony, type Cantilever } from "./cantilevers";
import { designStructure } from "./design";
import { proposeLayout } from "./layout";
import { applySlabEdges } from "./slabEdges";
import { bareTerraces, findTerraceBands, tipPosts } from "./terraceBands";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, ParsedDrawing, Pt, Segment } from "./types";
import { detectDoors, detectWalls } from "./walls";

const INPUTS: DesignInputs = { ...TEST_INPUTS, floors: 2, floorHeight: 3200 };
const seg = (x1: number, y1: number, x2: number, y2: number, layer = "WALL"): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer }) as Segment;
const wall = (x0: number, y0: number, x1: number, y1: number) => [seg(x0, y0, x1, y0), seg(x1, y0, x1, y1), seg(x1, y1, x0, y1), seg(x0, y1, x0, y0)];
const drawing = (extra: Segment[] = []) => ({ segments: [...wall(0, 0, 10000, 250), ...wall(0, 11750, 10000, 12000), ...wall(0, 0, 250, 12000), ...wall(9750, 0, 10000, 12000), ...wall(0, 5875, 10000, 6125), ...wall(4875, 0, 5125, 12000), ...extra], arcs: [], circles: [], texts: [], polylines: [], inserts: [], layers: ["WALL"], unitScale: 1 }) as unknown as ParsedDrawing;
const layout = proposeLayout(detectWalls(drawing()), detectDoors(drawing()), INPUTS);
const area = (p: Pt[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;

describe("a terrace that runs on round the building", () => {
  /** a railing 150 mm thick, 1.2 m past the north wall from x = 0 and round the corner down the east wall to y = 6 m */
  const rail = [seg(0, 13200, 11200, 13200), seg(0, 13050, 11050, 13050), seg(11200, 13200, 11200, 6000), seg(11050, 13050, 11050, 6000)], ends = [seg(0, 12000, 0, 13200), seg(10000, 6000, 11200, 6000)];
  it("is read along both façades and round the corner", () => {
    const k = findTerraceBands(drawing([...rail, ...ends]), layout, []);
    const on = (x: number, y: number) => k.some((c) => onBalcony(c, { x, y }));
    expect([...new Set(k.map((c) => c.side))].sort()).toEqual(["+X", "+Y"]);
    for (const [x, y] of [[1000, 12800], [5000, 12800], [9000, 12800], [10800, 12800], [10800, 9000], [10800, 6400]]) expect(on(x, y)).toBe(true);
    for (const [x, y] of [[10800, 5000], [-300, 12800], [5000, 13500]]) expect(on(x, y)).toBe(false);
    // the corner's own reach, not the façade's: 1.2 m and a bit both ways from the axes
    expect(Math.max(...k.map((c) => c.projection))).toBeGreaterThan(1650);
  });
  it("is not taken from one line (a ledge), nor with an end left open", () => {
    expect(findTerraceBands(drawing([rail[0], rail[2], ...ends]), layout, [])).toEqual([]);
    expect(findTerraceBands(drawing([rail[0], rail[1], ends[0]]), layout, [])).toEqual([]);
  });
  it("is not taken from the plot's wall behind the railing", () => {
    const fence = [seg(-3000, 14100, 14000, 14100), seg(-3000, 13900, 14000, 13900)];
    for (const c of findTerraceBands(drawing([...rail, ...ends, ...fence]), layout, []).filter((q) => q.side === "+Y")) expect(c.max.y).toBeLessThan(13300);
  });
});

describe("a terrace named on the plan with no slab under it", () => {
  const named = (x: number, y: number) => ({ ...drawing(), texts: [{ at: { x, y }, text: "TERRACE", height: 200 }] }) as unknown as ParsedDrawing;
  it("is said, and one with its slab is not", () => {
    expect(bareTerraces(named(5000, 12900), layout)).toHaveLength(1);
    expect(bareTerraces(named(5000, 9000), layout)).toEqual([]);
    const k: Cantilever = { id: "K1", beamId: "B9", side: "+Y", min: { x: 0, y: 11875 }, max: { x: 10000, y: 13200 }, projection: 1325, length: 10000 };
    expect(bareTerraces(named(5000, 12900), { ...layout, cantilevers: [k] })).toEqual([]);
    // the sheet's title, far under the plan
    expect(bareTerraces(named(5000, -6000), layout)).toEqual([]);
  });
});

describe("along a sloped façade", () => {
  // the north-east bay cut from (10,6) to (5,12), and a terrace 1.2 m out along the cut and along the two walls beside it
  const cut = { a: { x: 9875, y: 6000 }, b: { x: 5000, y: 11875 }, thickness: 250 };
  const L = Math.hypot(4875, 5875), n = { x: 5875 / L, y: 4875 / L }, off = (d: number) => ({ a: { x: cut.a.x + n.x * d, y: cut.a.y + n.y * d }, b: { x: cut.b.x + n.x * d, y: cut.b.y + n.y * d } });
  const at = (d: number, x: number) => { const o = off(d), t = (x - o.a.x) / (o.b.x - o.a.x); return o.a.y + t * (o.b.y - o.a.y); };
  const run = (d: number) => { const x1 = 9875 + d, y1 = 11875 + d, o = off(d), x2 = o.a.x + ((y1 - o.a.y) * (o.b.x - o.a.x)) / (o.b.y - o.a.y); return [seg(x1, 0, x1, at(d, x1)), seg(x1, at(d, x1), x2, y1), seg(x2, y1, 0, y1)]; };
  const plan = drawing([...run(1200), ...run(1050), seg(9875, 0, 11075, 0), seg(0, 11875, 0, 13075)]);
  const cutLines: Segment[] = [seg(cut.a.x, cut.a.y, cut.b.x, cut.b.y)];
  const outline = [seg(0, 0, 10000, 0), seg(10000, 0, 10000, 6000), ...cutLines, seg(5000, 12000, 0, 12000), seg(0, 12000, 0, 0)];
  const lay = { ...applySlabEdges(layout, [cut], outline, INPUTS), slopedWalls: [cut] };
  const bands = findTerraceBands(plan, lay, []), sloped = bands.find((c) => c.line)!;

  it("P-251: the terrace along a sloped front is read with its outline, and its corners", () => {
    expect(sloped).toBeDefined();
    // the band itself, and a wedge at each end up to where the railings meet
    expect(area(sloped.poly!)).toBeGreaterThan(1.1e3 * L * 0.95);
    expect(area(sloped.poly!)).toBeLessThan(1.6e3 * L);
    const mid = { x: (cut.a.x + cut.b.x) / 2, y: (cut.a.y + cut.b.y) / 2 };
    expect(onBalcony(sloped, { x: mid.x + n.x * 600, y: mid.y + n.y * 600 })).toBe(true);
    expect(onBalcony(sloped, { x: mid.x - n.x * 300, y: mid.y - n.y * 300 })).toBe(false);
    expect(bands.filter((c) => !c.line).map((c) => c.side)).toEqual(expect.arrayContaining(["+X", "+Y"]));
  });
  it("puts all its weight on the beam under that front, and none on another", () => {
    const c = { ...sloped, id: "K1" }, d = designCantilever(c, 150, INPUTS), on = { cantilevers: [c] };
    expect(bandLoadOn(on, cut.a, cut.b, 150, INPUTS) * L).toBeCloseTo(d.beamLoad * c.length, 0);
    expect(bandLoadOn(on, { x: 0, y: 0 }, { x: 10000, y: 0 }, 150, INPUTS)).toBe(0);
  });
  it("reaches the columns, and names the beam that carries it", () => {
    const at0 = designStructure(lay, INPUTS), withIt = designStructure({ ...lay, cantilevers: [{ ...sloped, id: "K1" }] }, INPUTS), sum = (r: typeof at0) => r.columns.reduce((s, c) => s + c.pu, 0);
    expect(sum(withIt)).toBeGreaterThan(sum(at0) + 100);
    const k = withIt.cantilevers![0];
    expect(withIt.slopedBeams!.map((b) => b.id)).toContain(k.beamId);
    expect(withIt.slopedBeams!.find((b) => b.id === k.beamId)!.wu).toBeGreaterThan(at0.slopedBeams!.find((b) => b.id === k.beamId)!.wu + 5);
  });
});

describe("a post at a terrace's tip", () => {
  const k: Cantilever = { id: "K1", beamId: "B1", side: "+Y", min: { x: 0, y: 12000 }, max: { x: 5000, y: 13200 }, projection: 1200, length: 5000 };
  it("is read from its box, and weighs on the slab", () => {
    const posts = tipPosts(drawing([...wall(4600, 12800, 5000, 13200)]), k);
    expect(posts).toEqual([{ at: { x: 4800, y: 13000 }, w: 400, h: 400 }]);
    // (on a slab thick enough for the post's sag as well, so that only its weight differs)
    const a = designCantilever(k, 200, INPUTS), b = designCantilever({ ...k, posts: posts.map((p) => ({ ...p, high: 3000 })) }, 200, INPUTS);
    // 1.4 × 0.4 × 0.4 × 3.0 × the wall's unit weight, at 1.0 m from the beam, on a strip 0.4 + 1.0 m wide
    const P = 1.4 * 0.48 * INPUTS.wallUnitWeight;
    expect(b.mu - a.mu).toBeCloseTo(P / 1.4, 0);
    expect((b.beamLoad - a.beamLoad) * 5).toBeCloseTo(P, 0);
  });
});
