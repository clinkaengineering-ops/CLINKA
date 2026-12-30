// What stands on the beams and in the slabs of a real building and was not counted (P-255 … P-257): cases made up here.
import { describe, expect, it } from "vitest";
import { findShafts } from "./archColumns";
import { carriedWall, wallPart, WINDOW_SHARE } from "./beamWall";
import { designStructure } from "./design";
import { proposeLayout } from "./layout";
import { punchAtEdge, raftReach } from "./raftPunching";
import { TEST_INPUTS } from "./testInputs";
import type { ParsedDrawing, Segment, Wall } from "./types";

const inputs = { ...TEST_INPUTS, floors: 4, floorHeight: 3200, buildingType: "residential" as const };
const H = (y: number, x0: number, x1: number): Wall => ({ orientation: "H", a: { x: x0, y }, b: { x: x1, y }, thickness: 250 }) as Wall;
const V = (x: number, y0: number, y1: number): Wall => ({ orientation: "V", a: { x, y: y0 }, b: { x, y: y1 }, thickness: 250 }) as Wall;
// the window sills close the outline
const glass = [[0, 0, 10000, 0], [10000, 0, 10000, 10000], [10000, 10000, 0, 10000], [0, 10000, 0, 0]].map(([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, layer: "A-WALL" }));
// two bays of 5 m; the southern façade is `south`
const house = (south: Wall[]) => proposeLayout([...south, H(5000, 0, 10000), H(10000, 0, 10000), V(0, 0, 10000), V(5000, 0, 10000), V(10000, 0, 10000)], [], inputs, { archColumns: [0, 5000, 10000].flatMap((x) => [0, 5000, 10000].map((y) => ({ at: { x, y }, w: 300, h: 300 }))), edges: glass });
const southOf = (l: ReturnType<typeof house>) => l.beams.filter((b) => b.axis === "X" && Math.abs(b.a.y) < 250);

describe("the wall a beam carries", () => {
  it("P-255: a façade with wide windows still stands on its beam", () => {
    // the first bay: 1.8 m of wall in 5 m, the rest of it glass; the second one solid
    const windows = [H(0, 0, 900), H(0, 4100, 10000)];
    const l = house(windows), solid = house([H(0, 0, 10000)]), few = southOf(l).slice(0, 1), all = southOf(solid);
    expect(southOf(l)).toHaveLength(2);
    expect(all).toHaveLength(2);
    for (const b of few) {
      expect(b.carriesWall).toBe(false);
      expect(carriedWall(b)).toBeGreaterThan(250 * WINDOW_SHARE);
      expect(carriedWall(b)).toBeLessThan(250);
    }
    for (const b of all) expect(carriedWall(b)).toBe(250);
    // the beam is heavier than with no wall at all, lighter than with a whole one; so is what the earthquake shakes
    const bare = { ...l, beams: l.beams.map((b) => ({ ...b, ...(few.some((f) => f.id === b.id) ? { wallPart: undefined } : {}) })) };
    const run = [bare, l, solid].map((q) => { const d = designStructure(q, inputs); return { wu: d.beams.find((b) => b.id === few[0].id)!.wu, w: d.lateral!.storeys[0].w }; });
    expect(run[1].wu).toBeGreaterThan(run[0].wu + 5);
    expect(run[2].wu).toBeGreaterThan(run[1].wu);
    expect(run[1].w).toBeGreaterThan(run[0].w);
  });
  it("a partition with doors is its solid length alone, and a nib is nothing", () => {
    expect(wallPart(2000, 5000, 250, false)).toBe(100);
    expect(wallPart(2000, 5000, 250, true)).toBeGreaterThan(100);
    expect(wallPart(200, 5000, 250, true)).toBe(0);
  });
});

const seg = (ax: number, ay: number, bx: number, by: number, layer: string): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, layer });
const box = (x: number, y: number, w: number, h: number, layer: string) => [seg(x, y, x + w, y, layer), seg(x + w, y, x + w, y + h, layer), seg(x + w, y + h, x, y + h, layer), seg(x, y + h, x, y, layer)];
const cross = (x: number, y: number, w: number, h: number, layer: string) => [seg(x, y, x + w, y + h, layer), seg(x, y + h, x + w, y, layer)];
const drawing = (segments: Segment[]) => ({ segments, arcs: [], texts: [], layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "header", bounds: { min: { x: 0, y: 0 }, max: { x: 9000, y: 9000 } } }) as unknown as ParsedDrawing;

describe("the pipes' ducts", () => {
  it("P-256: a crossed duct of 36 × 48 cm between walls is a hole in the floor", () => {
    const found = findShafts(drawing([...box(3000, 3000, 360, 480, "WALL"), ...cross(3000, 3000, 360, 480, "elv")]));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "well", w: 360, h: 480, at: { x: 3180, y: 3240 } });
  });
  it("a crossed box of furniture, a crossed column and a sleeve are none", () => {
    expect(findShafts(drawing([...box(3000, 3000, 360, 480, "furniture"), ...cross(3000, 3000, 360, 480, "furniture")]))).toEqual([]);
    expect(findShafts(drawing([...box(3000, 3000, 300, 500, "COLUMNS"), ...cross(3000, 3000, 300, 500, "COLUMNS"), ...box(0, 0, 9000, 9000, "WALL")]))).toEqual([]);
    expect(findShafts(drawing([...box(3000, 3000, 150, 150, "WALL"), ...cross(3000, 3000, 150, 150, "elv")]))).toEqual([]);
  });
});

describe("what stands on the roof", () => {
  it("P-257: tanks, the stair's room and a pool move with the building in an earthquake", () => {
    const l = house([H(0, 0, 10000)]), own = { ...inputs, columnsFromModel: false }, run = (more: object) => designStructure(l, { ...own, ...more }).lateral!;
    // (columns that do not grow for the drift, P-313: what differs is what stands on the roof)
    const bare = run({ roofRoom: undefined }), tanks = run({ roofRoom: { stairRoom: false, tanks: 10 } });
    const top = (r: typeof bare) => r.storeys[r.storeys.length - 1].w;
    // ten cubic metres of water, and the tanks themselves
    expect(top(tanks) - top(bare)).toBeGreaterThan(100);
    // the floors under it gain nothing but what heavier columns weigh (P-298): none of the tanks' own 100 kN
    expect(Math.abs(tanks.storeys[0].w - bare.storeys[0].w)).toBeLessThan(10);
    const outer = [{ x: -3000, y: -3000 }, { x: 13000, y: -3000 }, { x: 13000, y: 13000 }, { x: -3000, y: 13000 }];
    const pool = designStructure(l, { ...own, site: { outer, pool: { min: { x: 1000, y: 1000 }, max: { x: 4000, y: 4000 }, depth: 1200 } } } as typeof inputs);
    // 3 × 3 × 1.2 m of water alone is 108 kN
    expect(pool.site!.pool!.mass).toBeGreaterThan(108);
    expect(top(pool.lateral!) - top(bare)).toBeGreaterThan(108);
  });
});

describe("a raft that ends at the plot's limit", () => {
  it("P-258: a column on the raft's edge is punched on three sides, at its corner on two", () => {
    const inside = (x: number, y: number) => x >= 0 && y >= 0 && x <= 10000 && y <= 10000;
    const q = (x: number, y: number) => punchAtEdge(1000, 100, 300, 800, 620, raftReach({ x, y }, inside));
    const middle = q(5000, 5000), edge = q(150, 5000), corner = q(150, 400);
    // by hand in the middle: b0 = 2 (0.92 + 1.42) = 4.68 m, (1000 − 100 · 0.92 · 1.42) / (4.68 · 0.62) = 0.30 N/mm²
    expect(middle).toBeCloseTo(0.3, 2);
    // three sides: 1.42 + 2 · 0.61 = 2.64 m, (1000 − 100 · 0.61 · 1.42) / (2.64 · 0.62) = 0.56
    expect(edge).toBeCloseTo(0.56, 2);
    // two sides: 0.61 + 1.11 = 1.72 m, (1000 − 100 · 0.61 · 1.11) / (1.72 · 0.62) = 0.87
    expect(corner).toBeCloseTo(0.87, 2);
  });
});
