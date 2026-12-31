// P-324 — a beam decided to rest on the beam crossing it was still cut at that crossing after the crossing beam had gone
// (a later round of the layout took it away): two short spans were designed, standing on nothing — 4.9 m and 3.1 m where
// the beam spans 8 m. Seen on a quarter of the real plans with a bare beam end.
import { describe, expect, it } from "vitest";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { Layout, Wall } from "./types";

const H = (y: number, x0: number, x1: number): Wall => ({ a: { x: x0, y }, b: { x: x1, y }, thickness: 250, orientation: "H" });
const V = (x: number, y0: number, y1: number): Wall => ({ a: { x, y: y0 }, b: { x, y: y1 }, thickness: 250, orientation: "V" });
const INPUTS = { ...TEST_INPUTS, floors: 2 };
// 6 × 6 m, the architect's columns at the corners and mid-sides, none in the middle; a wall across the middle one way only
const walls = [H(0, 0, 6000), H(6000, 0, 6000), V(0, 0, 6000), V(6000, 0, 6000), H(3000, 0, 6000)];
const archColumns = [0, 3000, 6000].flatMap((x) => [0, 3000, 6000].filter((y) => !(x === 3000 && y === 3000)).map((y) => ({ at: { x, y }, w: 300, h: 300 })));
const dist = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y);
/** beam ends with no column under them and no other beam running through */
const bare = (l: Layout) => l.beams.flatMap((b) => (["a", "b"] as const).filter((e) => {
  const q = b[e];
  if (b.corner?.[e] || l.columns.some((c) => dist(c.at, q) <= 300)) return false;
  return !l.beams.some((o) => o.id !== b.id && ((o.axis === "X" && Math.abs(o.a.y - q.y) < 1 && Math.min(o.a.x, o.b.x) < q.x - 100 && Math.max(o.a.x, o.b.x) > q.x + 100) || (o.axis === "Y" && Math.abs(o.a.x - q.x) < 1 && Math.min(o.a.y, o.b.y) < q.y - 100 && Math.max(o.a.y, o.b.y) > q.y + 100)));
}).map((e) => `${b.id}.${e}`));

describe("a beam is cut only where the beam it rests on runs through (P-324)", () => {
  const rests = { archColumns, restsDecided: ["X:1,1"] };
  const across = (l: Layout) => l.beams.filter((b) => b.axis === "X" && Math.abs(b.a.y - 3000) < 1).map((b) => b.length);

  it("resting on the beam that crosses it at the middle, it is cut there, and it is said", () => {
    const l = proposeLayout(walls, [], INPUTS, rests);
    expect(across(l)).toEqual([3000, 3000]);
    expect(l.warnings).toContain("beam-on-beam:B2");
    expect(bare(l)).toEqual([]);
  });

  it("the crossing beam taken away: it is one 6 m beam again, not two of 3 m standing on nothing", () => {
    const l = proposeLayout(walls, [], INPUTS, { ...rests, beamOverrides: { "Y:1,0": false, "Y:1,1": false } });
    expect(l.beams.some((b) => b.axis === "Y" && Math.abs(b.a.x - 3000) < 1)).toBe(false);
    expect(across(l)).toEqual([6000]);
    expect(bare(l)).toEqual([]);
    expect(l.warnings).not.toContain("beam-on-beam:B2");
  });

  it("the crossing beam left on one side only ends at the middle too, and holds nothing: one 6 m beam", () => {
    const l = proposeLayout(walls, [], INPUTS, { ...rests, beamOverrides: { "Y:1,1": false } });
    expect(across(l)).toEqual([6000]);
    expect(l.warnings).not.toContain("beam-on-beam:B2");
  });

  it("nothing decided: the plan is laid out as it always was", () => {
    const l = proposeLayout(walls, [], INPUTS, { archColumns });
    expect(across(l)).toEqual([6000]);
    expect(bare(l)).toEqual([]);
  });
});