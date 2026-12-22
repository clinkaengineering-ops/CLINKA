import { describe, expect, it } from "vitest";
import { unreadGeometry } from "./unread";
import { splitOutsideStairs } from "./stairs";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import type { Arc, ParsedDrawing, Segment } from "./types";

const seg = (x1: number, y1: number, x2: number, y2: number, layer = "WALL"): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer });
const drawing = (segments: Segment[], arcs: Arc[] = []): ParsedDrawing => ({
  segments, arcs, texts: [], layers: ["WALL"], unitScale: 1, unitSource: "header",
  bounds: { min: { x: 0, y: 0 }, max: { x: 30000, y: 30000 } },
});
/** a wall: two parallel lines `t` apart, from (x, y), `len` long at `deg` degrees */
function wall(x: number, y: number, len: number, deg: number, t = 250): Segment[] {
  const a = (deg * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
  return [seg(x, y, x + len * ux, y + len * uy), seg(x + t * nx, y + t * ny, x + t * nx + len * ux, y + t * ny + len * uy)];
}

describe("what the platform does not read on a plan", () => {
  it("an ordinary plan on its axes: nothing to report", () => {
    const u = unreadGeometry(parseDxf(sampleVillaDxf()));
    expect(u.sloped.count).toBe(0);
    expect(u.curved).toBe(0);
    expect(u.roundStairs).toBe(0);
    expect(u.rotatedBy).toBeNull();
    expect(u.straightLength).toBeGreaterThan(20);
  });

  it("counts sloped walls and their length, beside the walls it reads", () => {
    const d = drawing([...wall(0, 0, 10000, 0), ...wall(0, 0, 8000, 90), ...wall(12000, 0, 6000, 30), ...wall(12000, 5000, 4000, 30)]);
    const u = unreadGeometry(d);
    expect(u.sloped.count).toBe(2);
    expect(u.sloped.length).toBeCloseTo(10, 0);
    expect(u.sloped.angle).toBe(30);
    expect(u.straightLength).toBeCloseTo(18, 0);
    expect(u.rotatedBy).toBeNull(); // a part of the plan, not all of it
  });

  it("a whole plan drawn at an angle is said to be rotated by it", () => {
    const d = drawing([...wall(0, 0, 12000, 20), ...wall(0, 0, 9000, 110), ...wall(3000, 8000, 12000, 20), ...wall(11000, 4000, 9000, 110)]);
    const u = unreadGeometry(d);
    expect(u.rotatedBy).toBe(20);
    expect(u.straightLength).toBe(0);
  });

  it("small slopes (a chamfer, a door leaf) and lines within 8° of the axes are not sloped walls", () => {
    const d = drawing([...wall(0, 0, 10000, 0), ...wall(0, 3000, 10000, 4), seg(0, 0, 400, 400), seg(200, 0, 600, 400)]);
    expect(unreadGeometry(d).sloped.count).toBe(0);
  });

  it("two concentric arcs a wall apart are a curved wall; a door swing is not", () => {
    const arc = (r: number, layer = "WALL"): Arc => ({ c: { x: 5000, y: 5000 }, r, start: 0, end: 120, layer });
    expect(unreadGeometry(drawing([], [arc(4000), arc(4250)])).curved).toBe(1);
    expect(unreadGeometry(drawing([], [{ c: { x: 0, y: 0 }, r: 900, start: 0, end: 90, layer: "DOOR" }])).curved).toBe(0);
  });

  it("treads fanning out of one centre are a round stair", () => {
    const c = { x: 10000, y: 10000 };
    const treads = Array.from({ length: 14 }, (_, k) => {
      const a = (k * 22 * Math.PI) / 180;
      return seg(c.x + 400 * Math.cos(a), c.y + 400 * Math.sin(a), c.x + 1500 * Math.cos(a), c.y + 1500 * Math.sin(a), "STAIR");
    });
    const d = drawing(treads, [{ c, r: 400, start: 0, end: 300, layer: "STAIR" }, { c, r: 1500, start: 0, end: 300, layer: "STAIR" }]);
    expect(unreadGeometry(d).roundStairs).toBe(1);
    // a straight flight is not one
    const flight = Array.from({ length: 12 }, (_, k) => seg(0, k * 280, 1200, k * 280, "STAIR"));
    expect(unreadGeometry(drawing(flight, [{ c: { x: 600, y: -500 }, r: 600, start: 0, end: 180, layer: "STAIR" }])).roundStairs).toBe(0);
  });
});

describe("stairs outside the building", () => {
  const layout = { grid: { x: [0, 5000, 10000].map((pos) => ({ pos })), y: [0, 4000, 8000].map((pos) => ({ pos })) }, inside: [[true, true], [true, false]] };
  const stair = (x: number, y: number) => ({ id: `${x}`, min: { x, y }, max: { x: x + 1200, y: y + 3000 } });
  it("entrance steps beyond the floor are set apart from the stairs between floors", () => {
    const r = splitOutsideStairs([stair(1000, 500), stair(-4000, 500), stair(6000, 4500), stair(11000, 0)], layout);
    expect(r.inside.map((s) => s.id)).toEqual(["1000"]);
    // outside the grid, in a cell that is not floor, and beyond the last axis
    expect(r.outside.map((s) => s.id)).toEqual(["-4000", "6000", "11000"]);
  });
});
