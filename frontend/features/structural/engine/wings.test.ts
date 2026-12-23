import { describe, expect, it } from "vitest";
import { findWings, wingDrawing, withoutWings } from "./wings";
import { detectWalls } from "./walls";
import { polygonArea, pointInPolygon } from "./polygon";
import type { ParsedDrawing, Pt, Segment } from "./types";

// a wall drawn as its two faces, 250 mm apart, between two centre-line points
function wallFaces(a: Pt, b: Pt, t = 250): Segment[] {
  const L = Math.hypot(b.x - a.x, b.y - a.y), nx = (-(b.y - a.y) / L) * (t / 2), ny = ((b.x - a.x) / L) * (t / 2);
  return [
    { a: { x: a.x + nx, y: a.y + ny }, b: { x: b.x + nx, y: b.y + ny }, layer: "WALL" },
    { a: { x: a.x - nx, y: a.y - ny }, b: { x: b.x - nx, y: b.y - ny }, layer: "WALL" },
  ];
}
/** the walls of a box a × b with one inner wall, turned by `deg` about `o` and moved there */
function block(o: Pt, a: number, b: number, deg: number): Segment[] {
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  const P = (x: number, y: number): Pt => ({ x: o.x + x * c - y * s, y: o.y + x * s + y * c });
  return [
    ...wallFaces(P(0, 0), P(a, 0)), ...wallFaces(P(a, 0), P(a, b)), ...wallFaces(P(a, b), P(0, b)), ...wallFaces(P(0, b), P(0, 0)),
    ...wallFaces(P(a / 2, 0), P(a / 2, b)), ...wallFaces(P(a / 4, 0), P(a / 4, b)), ...wallFaces(P((3 * a) / 4, 0), P((3 * a) / 4, b)), ...wallFaces(P(0, b / 2), P(a / 4, b / 2)),
  ];
}
function drawing(segments: Segment[]): ParsedDrawing {
  const xs = segments.flatMap((g) => [g.a.x, g.b.x]), ys = segments.flatMap((g) => [g.a.y, g.b.y]);
  return { segments, arcs: [], texts: [], layers: ["WALL"], unitScale: 1, unitSource: "header", bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } } } as ParsedDrawing;
}

describe("a building with a wing in another direction", () => {
  // a main block 16 × 10 m on the axes, and a wing 12 × 8 m turned 30° beside it
  const main = block({ x: 0, y: 0 }, 16000, 10000, 0), wing = block({ x: 19000, y: 2000 }, 12000, 8000, 30);
  const d = drawing([...main, ...wing]);

  it("the wing is found: its direction, its zone, wall along it and across it", () => {
    const w = findWings(d);
    expect(w).toHaveLength(1);
    expect(w[0].angle).toBeCloseTo(30, 0);
    expect(w[0].along).toBeGreaterThan(20);
    expect(w[0].across).toBeGreaterThan(20);
    expect(polygonArea(w[0].zone) / 1e6).toBeGreaterThan(96);
    expect(polygonArea(w[0].zone) / 1e6).toBeLessThan(125); // 12 × 8 and a margin
    // the zone holds the wing and not the main block
    expect(pointInPolygon({ x: 19000 + 5196 - 2000, y: 2000 + 3000 + 3464 }, w[0].zone)).toBe(true);
    expect(pointInPolygon({ x: 8000, y: 5000 }, w[0].zone)).toBe(false);
  });

  it("turned by its angle the wing reads as an ordinary plan: all its walls horizontal and vertical", () => {
    const w = findWings(d)[0], wd = wingDrawing(d, w);
    expect(wd.leveledBy).toBeCloseTo(30, 0);
    const walls = detectWalls(wd);
    expect(walls.length).toBeGreaterThanOrEqual(5);
    // the wing's box and its inner wall, at their real sizes
    const long = walls.filter((x) => Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y) > 7000);
    expect(long.filter((x) => x.orientation === "H").length).toBeGreaterThanOrEqual(2);
    expect(long.filter((x) => x.orientation === "V").length).toBeGreaterThanOrEqual(3);
    expect(walls.length).toBeGreaterThanOrEqual(7);
    expect(findWings(wd)).toHaveLength(0); // a block already on its axes has no wing
  });

  it("the main block is the plan without the wing: its own walls, none of the wing's", () => {
    const w = findWings(d), md = withoutWings(d, w);
    expect(md.segments).toHaveLength(main.length);
    expect(detectWalls(md).length).toBe(detectWalls(drawing(main)).length);
    expect(findWings(md)).toHaveLength(0);
  });
});

describe("what is not a wing", () => {
  it("a building on its axes", () => {
    expect(findWings(drawing(block({ x: 0, y: 0 }, 16000, 10000, 0)))).toHaveLength(0);
  });
  it("one sloped wall across a corner (a chamfer): one direction only", () => {
    const d = drawing([...block({ x: 0, y: 0 }, 16000, 10000, 0), ...wallFaces({ x: 16000, y: 4000 }, { x: 22000, y: 10000 }), ...wallFaces({ x: 16000, y: 0 }, { x: 22000, y: 6000 })]);
    expect(findWings(d)).toHaveLength(0);
  });
  it("a small splayed bay", () => {
    const d = drawing([...block({ x: 0, y: 0 }, 16000, 10000, 0), ...block({ x: 17000, y: 3000 }, 2200, 2000, 30)]);
    expect(findWings(d)).toHaveLength(0);
  });
});
