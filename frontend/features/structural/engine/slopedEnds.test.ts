// P-108: a beam under a sloped wall ended where its wall ends, on nothing.
import { describe, expect, it } from "vitest";
import { slopedKey } from "./freeElements";
import { designSlopedBeams, slopedWallsOnSlab } from "./slopedBeams";
import { TEST_INPUTS } from "./testInputs";
import type { Beam, Column, Layout, Pt, SlabPanel } from "./types";

const k = Math.SQRT1_2;
/** a wall at 45° starting at (x, y) */
const wall = (x: number, y: number, len: number) => ({ a: { x, y }, b: { x: x + len * k, y: y + len * k }, thickness: 250 });
const col = (id: string, x: number, y: number) => ({ id, xi: 0, yi: 0, at: { x, y }, inRoom: false }) as Column;
const beam = (id: string, a: Pt, b: Pt, more: Partial<Beam> = {}) => ({ id, a, b, axis: a.y === b.y ? "X" : "Y", line: 0, from: 0, to: 1, length: Math.hypot(b.x - a.x, b.y - a.y), carriesWall: false, wallThickness: 0, contStart: false, contEnd: false, ...more }) as Beam;
const across = (id: string, y: number, more: Partial<Beam> = {}) => beam(id, { x: 0, y }, { x: 20000, y }, more);
const floor = (columns: Column[], beams: Beam[], more: Partial<Layout> = {}): Layout =>
  ({ grid: { x: [], y: [] }, inside: [], columns, beams, slabs: [{ id: "S1", min: { x: 0, y: 0 }, max: { x: 20000, y: 20000 } } as SlabPanel], warnings: [], ...more }) as Layout;
const inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 2, maxSpan: 5500 };
const design = (L: Layout, walls: ReturnType<typeof wall>[]) => designSlopedBeams(L, 150, inputs, walls);
const kinds = (b: { supports: { kind: string }[] }) => b.supports.map((s) => s.kind);

describe("the ends of a beam under a sloped wall", () => {
  it("run on along the wall's own line to the next beam", () => {
    // the wall leaves C1 and stops 1.5 m short, along its line, of B2
    const [b] = design(floor([col("C1", 1000, 1000)], [across("B2", 1000 + 4500 * k)]), [wall(1000, 1000, 3000)]);
    expect(kinds(b)).toEqual(["column", "beam"]);
    expect(b.length).toBe(4500);
    expect(b.angle).toBe(45);
    expect(b.b.x - 1000).toBeCloseTo(b.b.y - 1000, 6); // still on the line
    expect(b.supports[1].ref).toBe("B2");
  });

  it("are cut back to the last support when the next is too far, and the wall's tail stands on the slab", () => {
    const [b] = design(floor([col("C1", 1000, 1000)], [across("B2", 1000 + 4000 * k)]), [wall(1000, 1000, 6500)]);
    expect(kinds(b)).toEqual(["column", "beam"]);
    expect(b.length).toBe(4000);
  });

  it("are cut back over a short tail even where another beam is near", () => {
    const [b] = design(floor([col("C1", 1000, 1000)], [across("B2", 1000 + 4000 * k), across("B3", 1000 + 6000 * k)]), [wall(1000, 1000, 4800)]);
    expect(b.length).toBe(4000);
  });

  it("are not run on over a well: the engineer is told", () => {
    const wellAt = { x: 1000 + 3800 * k, y: 1000 + 3800 * k };
    const L = floor([col("C1", 1000, 1000)], [across("B2", 1000 + 4500 * k)], {
      openings: [{ at: wellAt, w: 800, h: 800 }] as Layout["openings"],
      // the wall is the floor's edge: nothing beyond it, so its tail cannot stand on a slab
      slabs: [{ id: "S1", min: { x: 0, y: 0 }, max: { x: 20000, y: 20000 }, poly: [{ x: 0, y: 0 }, { x: 20000, y: 20000 }, { x: 0, y: 20000 }] } as SlabPanel],
    });
    const [b] = design(L, [wall(1000, 1000, 3000)]);
    expect(kinds(b)).toEqual(["column", "new"]);
    expect(b.length).toBe(3000);
    expect(b.wall).toBeUndefined();
  });

  it("are never cut from under a grid beam that rests there", () => {
    const at = { x: 1000 + 5500 * k, y: 1000 + 5500 * k };
    const rests = beam("B9", at, { x: 20000, y: at.y }, { onSloped: { a: "rests" } } as Partial<Beam>);
    const [b] = design(floor([col("C1", 1000, 1000)], [across("B2", 1000 + 4000 * k), rests]), [wall(1000, 1000, 5600)]);
    expect(b.length).toBe(5600);
    expect(b.carries?.map((c) => c.ref)).toEqual(["B9"]);
  });

  it("nor from under another sloped beam that ends there", () => {
    // the long beam's tail past B2 holds the stem's end
    const mid = { x: 1000 + 5000 * k, y: 1000 + 5000 * k }, end = { x: mid.x + 2500 * k, y: mid.y - 2500 * k };
    const [long, stem] = design(floor([col("C1", 1000, 1000), col("C9", end.x, end.y)], [across("B2", 1000 + 4000 * k)]), [wall(1000, 1000, 5700), { a: mid, b: end, thickness: 250 }]);
    expect(long.length).toBe(5700);
    expect(kinds(stem)).toEqual(["sloped", "beam", "column"]); // (it crosses B2 on its way)
  });

  it("that meet another sloped wall's end stay: that corner needs a column", () => {
    const V = { a: { x: 5000, y: 5000 }, b: { x: 5000 - 3000 * k, y: 5000 + 3000 * k }, thickness: 250 };
    const out = design(floor([], [across("B2", 5000 + 4500 * k)]), [wall(5000, 5000, 4000), V]);
    expect(out.every((b) => [b.a, b.b].some((p) => Math.hypot(p.x - 5000, p.y - 5000) < 1))).toBe(true);
    expect(out[0].supports.some((s) => s.kind === "new")).toBe(true);
  });

  it("a sloped beam that ends on another is held by it, and does not hold it", () => {
    const mid = { x: 5000 + 2000 * k, y: 5000 + 2000 * k }, end = { x: mid.x + 2500 * k, y: mid.y - 2500 * k };
    const [long, stem] = design(floor([col("C1", 5000, 5000), col("C9", end.x, end.y)], [across("B2", 5000 + 5000 * k)]), [wall(5000, 5000, 4000), { a: mid, b: end, thickness: 250 }]);
    expect(kinds(long)).toEqual(["column", "beam"]); // run on to B2, not cut back to the stem
    expect(long.length).toBe(5000);
    expect(kinds(stem)).toEqual(["sloped", "column"]);
  });

  it("nothing is made up where there is no support to reach", () => {
    const [b] = design(floor([], []), [wall(2000, 2000, 4000)]);
    expect(kinds(b)).toEqual(["new", "new"]);
    expect(b.length).toBe(4000);
  });
});

describe("a wall in the middle of a slab", () => {
  const between = (gap: number) => floor([], [across("B1", 2000), across("B2", 2000 + gap * k)]);
  it("gets a beam from beam to beam when it fills most of the way", () => {
    const [b] = design(between(5000), [wall(2000 + 800 * k, 2000 + 800 * k, 3400)]);
    expect(kinds(b)).toEqual(["beam", "beam"]);
    expect(b.length).toBe(5000);
  });
  it("gets none when the new beam would be more than the wall: it stands on the slab, and is counted", () => {
    const w = [wall(2000 + 1700 * k, 2000 + 1700 * k, 1600)];
    expect(design(between(5000), w)).toHaveLength(0);
    expect(slopedWallsOnSlab(between(5000), inputs, w)).toHaveLength(1);
  });
});

it("a beam run on or cut back keeps the key of its wall: what the engineer took out stays out", () => {
  const w = wall(1000, 1000, 3000), L = floor([col("C1", 1000, 1000)], [across("B2", 1000 + 4500 * k)]);
  const [b] = design(L, [w]);
  expect(b.length).toBe(4500);
  expect(slopedKey(b)).toBe(slopedKey(w));
  // …and a beam he took out holds no other
  const second = { a: { x: 1000 + 2000 * k, y: 1000 + 2000 * k }, b: { x: 1000 + 4000 * k, y: 1000 }, thickness: 250 };
  const without = designSlopedBeams({ ...L, skipSloped: [slopedKey(w)] }, 150, inputs, [w, second]);
  expect(without).toHaveLength(2);
});
