// Every beam end on something (beamEnds.ts): run on, dropped, overhung, or a column proposed.
import { describe, expect, it } from "vitest";
import { proposeLayout, type LayoutOptions } from "./layout";
import { designStructure } from "./design";
import { findIssues } from "./issues";
import { applySlabEdges } from "./slabEdges";
import { TEST_INPUTS } from "./testInputs";
import type { Layout, Pt, Segment, Wall } from "./types";

const wall = (id: string, a: Pt, b: Pt, thickness = 200): Wall => ({ id, a, b, thickness, orientation: a.y === b.y ? "H" : "V" }) as Wall;
const P = (x: number, y: number): Pt => ({ x, y });
/** a rectangular building with columns where told */
function building(w: number, h: number, inner: Wall[], columns: Pt[], more: LayoutOptions = {}): Layout {
  const outer = [wall("s", P(0, 0), P(w, 0)), wall("n", P(0, h), P(w, h)), wall("w", P(0, 0), P(0, h)), wall("e", P(w, 0), P(w, h))];
  const walls = [...outer, ...inner];
  const edges: Segment[] = walls.map((q) => ({ a: q.a, b: q.b, layer: "wall" }) as Segment);
  return proposeLayout(walls, [], TEST_INPUTS, { edges, archColumns: columns.map((at) => ({ at, w: 300, h: 300 }) as never), ...more });
}
const loose = (l: Layout) => findIssues([{ slab: 1, layout: l, sloped: [], flat: false } as never]).filter((i) => i.kind === "beamEnd");
const corners4 = [P(0, 0), P(5000, 0), P(10000, 0), P(0, 5000), P(10000, 5000), P(0, 10000), P(5000, 10000), P(10000, 10000)];
const covers = (l: Layout, axis: "X" | "Y", at: number, p: number) =>
  l.beams.some((b) => b.axis === axis && Math.abs((axis === "X" ? b.a.y : b.a.x) - at) < 1 && (axis === "X" ? Math.min(b.a.x, b.b.x) < p && Math.max(b.a.x, b.b.x) > p : Math.min(b.a.y, b.b.y) < p && Math.max(b.a.y, b.b.y) > p));

describe("beam ends", () => {
  it("a beam under a wall that stops inside the floor is run on to the next beam", () => {
    // the wall on y = 3000 stops at x = 2500; the beam on x = 5000 runs from column to column
    const l = building(10000, 10000, [wall("a", P(0, 3000), P(2500, 3000)), wall("m", P(5000, 0), P(5000, 10000))], [...corners4, P(0, 3000), P(2500, 7000)]);
    expect(covers(l, "X", 3000, 1200)).toBe(true);
    expect(covers(l, "X", 3000, 3800)).toBe(true);
    expect(loose(l)).toEqual([]);
  });

  it("no column is proposed where a beam can be run on", () => {
    const l = building(10000, 10000, [wall("a", P(0, 3000), P(2500, 3000)), wall("m", P(5000, 0), P(5000, 10000))], [...corners4, P(0, 3000), P(2500, 7000)]);
    expect(l.warnings.filter((w) => w.startsWith("column-corner"))).toEqual([]);
  });

  /** the corner at (0, 0) has no column: the nearest one stands `d` along the south wall */
  const cut = (d: number, more: LayoutOptions = {}) =>
    building(10000, 5000, [], [P(d, 0), P(5000, 0), P(10000, 0), P(0, 5000), P(5000, 5000), P(10000, 5000)], more);

  it("a corner near a column is held by a short overhang, not by another column beside it", () => {
    const l = cut(900);
    expect(l.columns.some((c) => c.at.x < 1 && c.at.y < 1)).toBe(false);
    const holds = l.beams.filter((b) => b.corner?.a === "holds" || b.corner?.b === "holds"), rests = l.beams.filter((b) => b.corner?.a === "rests" || b.corner?.b === "rests");
    expect([holds.length, rests.length]).toEqual([1, 1]);
    expect([holds[0].axis, holds[0].length]).toEqual(["X", 900]);
    expect(l.warnings.some((w) => w.startsWith("corner-overhang:"))).toBe(true);
    expect(loose(l)).toEqual([]);
  });

  it("what rests on the overhang reaches it: its root moment is that load's and its own, by hand", () => {
    const l = cut(900), d = designStructure(l, TEST_INPUTS);
    const hold = l.beams.find((b) => b.corner?.a === "holds" || b.corner?.b === "holds")!, rest = l.beams.find((b) => b.corner?.a === "rests" || b.corner?.b === "rests")!;
    const H = d.beams.find((b) => b.id === hold.id)!, R = d.beams.find((b) => b.id === rest.id)!;
    const L = hold.length / 1000, own = (H.wu * L * L) / 2, lr = rest.length / 1000;
    // the resting beam is held at its other end by a column that turns: between a propped and a simple beam it leaves 3/8 to 1/2 of its load on the tip
    expect(H.mNeg).toBeGreaterThanOrEqual(own + 0.3 * R.wu * lr * L);
    expect(H.mNeg).toBeLessThanOrEqual((own + 0.55 * R.wu * lr * L) * 1.05);
    expect(H.vu).toBeGreaterThan(H.wu * L + 0.3 * R.wu * lr);
  });

  it("a corner far from any column gets one, said to be proposed", () => {
    const l = cut(2500);
    const c = l.columns.find((q) => q.at.x < 1 && q.at.y < 1);
    expect(c?.added).toBe(true);
    expect(l.warnings.some((w) => w.startsWith("column-corner:"))).toBe(true);
    expect(loose(l)).toEqual([]);
  });

  it("a proposed corner column the engineer took away does not come back, and the end is reported", () => {
    const l = cut(2500, { columnOverrides: { "0,0": false } });
    expect(l.columns.some((c) => c.at.x < 1 && c.at.y < 1)).toBe(false);
    expect(loose(l).length).toBeGreaterThan(0);
  });

  it("a wall past the end of the beam on its line loads the slab it stands on", () => {
    // two walls on one line: on the left a beam under it, on the right only 900 mm of it past the last support
    const cols = [...corners4, P(0, 3000), P(5000, 3000), P(5900, 7000)];
    const walls = (len: number) => [wall("m", P(5000, 0), P(5000, 10000)), wall("a", P(0, 3000), P(5000 + len, 3000))];
    const load = (len: number) => building(10000, 10000, walls(len), cols).slabs.reduce((s, p) => s + (p.wallLoad ?? 0), 0);
    expect(load(900)).toBeGreaterThan(load(0) + 1);
    expect(loose(building(10000, 10000, walls(900), cols))).toEqual([]);
  });

  it("a corner a sloped wall cuts off is left to the cut: no column is stood outside the building", () => {
    // the corner at (0, 0) is outside: the wall runs from (0, 3000) to (3000, 0), with a column at each end
    const off = [{ a: P(0, 3000), b: P(3000, 0), thickness: 200 }];
    const walls = [wall("s", P(3000, 0), P(10000, 0)), wall("n", P(0, 10000), P(10000, 10000)), wall("w", P(0, 3000), P(0, 10000)), wall("e", P(10000, 0), P(10000, 10000)), wall("mx", P(5000, 0), P(5000, 10000)), wall("my", P(0, 5000), P(10000, 5000))];
    const edges = [...walls, ...off].map((q) => ({ a: q.a, b: q.b, layer: "wall" }) as Segment);
    const at = [P(3000, 0), P(0, 3000), P(5000, 0), P(10000, 0), P(0, 5000), P(5000, 5000), P(10000, 5000), P(0, 10000), P(5000, 10000), P(10000, 10000)];
    const l = applySlabEdges(proposeLayout(walls, [], TEST_INPUTS, { edges, offAxisWalls: off, archColumns: at.map((q) => ({ at: q, w: 300, h: 300 }) as never) }), off, edges, TEST_INPUTS, walls);
    expect(l.columns.filter((c) => c.added)).toEqual([]);
    expect(l.columns.some((c) => c.at.x + c.at.y < 2700)).toBe(false);
  });

  it("two long beams that cross never rest on each other", () => {
    // a 9 m hall, a column in the middle of every side, and two walls that stop short of each other at its middle
    const at = [0, 4500, 9000].flatMap((v) => [P(v, 0), P(v, 9000), P(0, v), P(9000, v)]).filter((p, k, all) => all.findIndex((q) => q.x === p.x && q.y === p.y) === k);
    const l = building(9000, 9000, [wall("y1", P(4500, 0), P(4500, 3600)), wall("y2", P(4500, 5400), P(4500, 9000)), wall("x1", P(0, 4500), P(3600, 4500)), wall("x2", P(5400, 4500), P(9000, 4500))], at);
    const ends = (axis: "X" | "Y") => new Set(l.beams.filter((b) => b.axis === axis).flatMap((b) => [b.a, b.b]).map((p) => `${p.x},${p.y}`));
    const cols = new Set(l.columns.map((c) => `${c.at.x},${c.at.y}`)), y = ends("Y");
    expect([...ends("X")].filter((k) => y.has(k) && !cols.has(k))).toEqual([]);
    expect(loose(l)).toEqual([]);
  });
});
