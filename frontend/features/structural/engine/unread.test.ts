import { describe, expect, it } from "vitest";
import { offAxisWalls, unreadGeometry } from "./unread";
import { clippedLength, proposeLayout } from "./layout";
import { detectDoors, detectWalls } from "./walls";
import { TEST_INPUTS } from "./testInputs";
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

describe("sloped and curved walls load the slab they stand on", () => {
  it("gives each sloped wall as a centre line with its thickness; walls on the axes are not among them", () => {
    const d = drawing([...wall(0, 0, 10000, 0), ...wall(0, 0, 8000, 90), ...wall(12000, 0, 6000, 30, 200)]);
    const w = offAxisWalls(d);
    expect(w).toHaveLength(1);
    expect(Math.hypot(w[0].b.x - w[0].a.x, w[0].b.y - w[0].a.y)).toBeCloseTo(6000, -1);
    expect(w[0].thickness).toBeCloseTo(200, 0);
    // midway between the two faces
    const a = (30 * Math.PI) / 180;
    const off = Math.abs((w[0].a.x - 12000) * -Math.sin(a) + w[0].a.y * Math.cos(a));
    expect(off).toBeCloseTo(100, 0);
  });

  it("does not take a hatch or parking bays (many parallel sloped lines) for walls", () => {
    const hatch: Segment[] = [];
    for (let i = 0; i < 12; i++) hatch.push(seg(i * 300, 0, i * 300 + 3000, 3000));
    const d = drawing([...hatch, ...wall(20000, 0, 6000, 30)]);
    expect(offAxisWalls(d)).toHaveLength(1);
    expect(unreadGeometry(d).sloped.count).toBe(1);
  });

  it("cuts a curved wall into chords along its middle radius", () => {
    const arc = (r: number): Arc => ({ c: { x: 5000, y: 5000 }, r, start: 0, end: 90, layer: "WALL" });
    const w = offAxisWalls(drawing([], [arc(4000), arc(4250)]));
    const len = w.reduce((s, x) => s + Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y), 0);
    expect(len).toBeGreaterThan(0.98 * (Math.PI / 2) * 4125);
    expect(len).toBeLessThanOrEqual((Math.PI / 2) * 4125);
    expect(w[0].thickness).toBe(250);
  });

  it("measures the part of a line inside a rectangle", () => {
    expect(clippedLength({ x: -1000, y: 500 }, { x: 3000, y: 500 }, 0, 0, 2000, 1000)).toBeCloseTo(2000, 6);
    expect(clippedLength({ x: 0, y: 0 }, { x: 1000, y: 1000 }, 0, 0, 2000, 500)).toBeCloseTo(Math.SQRT2 * 500, 6);
    expect(clippedLength({ x: 0, y: 2000 }, { x: 1000, y: 3000 }, 0, 0, 2000, 500)).toBe(0);
  });

  it("puts a sloped wall's weight on the panel under it and says so", () => {
    const d = parseDxf(sampleVillaDxf());
    const inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 2 };
    const plain = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    const p = plain.slabs[0];
    const cx = (p.min.x + p.max.x) / 2, cy = (p.min.y + p.max.y) / 2;
    // 2 m of a 25 cm wall across the panel's middle, at 45°
    const k = 1000 / Math.SQRT2;
    const sloped = [{ a: { x: cx - k, y: cy - k }, b: { x: cx + k, y: cy + k }, thickness: 250 }];
    const loaded = proposeLayout(detectWalls(d), detectDoors(d), inputs, { offAxisWalls: sloped });
    const q = loaded.slabs.find((s) => s.id === p.id)!;
    const wallH = (inputs.floorHeight - 150) / 1000;
    expect((q.wallLoad ?? 0) - (p.wallLoad ?? 0)).toBeCloseTo(2 * 0.25 * wallH * inputs.wallUnitWeight, 0);
    expect(loaded.warnings).toContain("offaxis-loaded:2");
    expect(plain.warnings.some((w) => w.startsWith("offaxis"))).toBe(false);
    // a wall far outside every panel is reported as not carried
    const out = proposeLayout(detectWalls(d), detectDoors(d), inputs, { offAxisWalls: [{ a: { x: 900000, y: 900000 }, b: { x: 903000, y: 904000 }, thickness: 250 }] });
    expect(out.warnings).toContain("offaxis-outside:5");
  });
});
