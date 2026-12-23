// A column the architect drew turned keeps its own size and its angle — in the reading, the analysis, the 3-D
// view. (A real mosque: columns 25 × 41 and 25 × 68 cm turned 18° with the wall they stand in were read as the
// boxes round them, 47 × 36 and 73 × 45, and stood along the axes.)
import { describe, expect, it } from "vitest";
import { findArchColumns, turnedRect } from "./archColumns";
import { analyzeSpaceFrame, localAxes, type Member3, type Node3 } from "./frame3d";
import type { ParsedDrawing, Pt, Segment } from "./types";

/** the four sides of a rectangle w × h centred at c, turned by deg */
function rect(c: Pt, w: number, h: number, deg: number, layer = "columns"): Segment[] {
  const r = (deg * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
  const P = (u: number, v: number): Pt => ({ x: c.x + u * cs - v * sn, y: c.y + u * sn + v * cs });
  const q = [P(-w / 2, -h / 2), P(w / 2, -h / 2), P(w / 2, h / 2), P(-w / 2, h / 2)];
  return q.map((p, k) => ({ a: p, b: q[(k + 1) % 4], layer }));
}
const drawing = (segments: Segment[]): ParsedDrawing =>
  ({ segments, arcs: [], texts: [], layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "header", bounds: { min: { x: 0, y: 0 }, max: { x: 40000, y: 40000 } } }) as unknown as ParsedDrawing;

describe("a rectangle drawn turned", () => {
  it("its own sides and its angle, not the box round it", () => {
    const t = turnedRect(rect({ x: 5000, y: 5000 }, 680, 250, -18))!;
    expect(t.w).toBeCloseTo(680, 0);
    expect(t.h).toBeCloseTo(250, 0);
    expect(t.angle).toBeCloseTo(-18, 1);
    expect(t.at.x).toBeCloseTo(5000, 0);
    expect(t.at.y).toBeCloseTo(5000, 0);
  });

  it("the angle is kept between −45° and 45°: a rectangle turned 70° is the other way round, turned −20°", () => {
    const t = turnedRect(rect({ x: 0, y: 0 }, 600, 250, 70))!;
    expect(t.angle).toBeCloseTo(-20, 1);
    expect(t.w).toBeCloseTo(250, 0); // the side now nearer X
    expect(t.h).toBeCloseTo(600, 0);
  });

  it("a rectangle along the axes is not turned, nor is a shape that is no rectangle", () => {
    expect(turnedRect(rect({ x: 0, y: 0 }, 600, 250, 0))).toBeNull();
    expect(turnedRect(rect({ x: 0, y: 0 }, 600, 250, 90))).toBeNull();
    expect(turnedRect(rect({ x: 0, y: 0 }, 600, 250, 1.5))).toBeNull(); // drawn a hair off: along the axes
    const tri: Segment[] = [{ a: { x: 0, y: 0 }, b: { x: 600, y: 0 }, layer: "columns" }, { a: { x: 600, y: 0 }, b: { x: 200, y: 500 }, layer: "columns" }, { a: { x: 200, y: 500 }, b: { x: 0, y: 0 }, layer: "columns" }];
    expect(turnedRect(tri)).toBeNull();
  });
});

describe("the architect's columns", () => {
  // a grid of columns along the axes, and two turned with a sloped wall — as on the mosque
  const cols = [
    ...[0, 5000, 10000].flatMap((x) => [0, 6000].flatMap((y) => rect({ x, y }, 500, 500, 0))),
    ...rect({ x: 15000, y: 3000 }, 410, 250, -18),
    ...rect({ x: 17000, y: 2350 }, 680, 250, -18),
  ];

  it("the turned ones are read with their real sides and angle", () => {
    const found = findArchColumns(drawing(cols));
    expect(found).toHaveLength(8);
    const turned = found.filter((c) => c.angle !== undefined).sort((a, b) => a.w - b.w);
    expect(turned).toHaveLength(2);
    expect(turned.map((c) => [c.w, c.h, c.angle])).toEqual([[410, 250, -18], [680, 250, -18]]);
    // the box round the larger one is 73 × 45: that is what used to be read
    expect(turned[1].w * turned[1].h).toBeLessThan(730 * 450 * 0.6);
  });

  it("the ones along the axes are read as before", () => {
    const straight = findArchColumns(drawing(cols)).filter((c) => c.angle === undefined);
    expect(straight).toHaveLength(6);
    expect(straight.every((c) => c.w === 500 && c.h === 500)).toBe(true);
  });
});

describe("a turned column in the analysis", () => {
  const E = 22e6, G = E / 2.4;
  // a cantilever column 3 m high, section 0.25 × 0.70: stiff along its long side, soft across
  const b = 0.25, h = 0.7;
  const col = (roll: number): Member3 => ({ i: 0, j: 1, E, G, A: b * h, Iy: (h * b ** 3) / 12, Iz: (b * h ** 3) / 12, J: 0.01, roll });
  const nodes: Node3[] = [{ x: 0, y: 0, z: 0, fix: [true, true, true, true, true, true] }, { x: 0, y: 0, z: 3 }];
  const push = (roll: number, fx: number, fy: number) => analyzeSpaceFrame(nodes, [col(roll)], { nodal: new Map([[1, [fx, fy, 0, 0, 0, 0]]]) }).disp[1];

  it("its local axes turn with it", () => {
    const a = localAxes(nodes[0], nodes[1], Math.PI / 2).R;
    expect(a[1][0]).toBeCloseTo(0, 9);
    expect(a[1][1]).toBeCloseTo(1, 9); // local y, which was X, is now Y
    expect(localAxes(nodes[0], nodes[1]).R[1]).toEqual([1, 0, 0]);
  });

  it("turned a quarter turn, what was stiff along X is stiff along Y", () => {
    const straightX = push(0, 100, 0)[0], straightY = push(0, 0, 100)[1];
    const turnedX = push(Math.PI / 2, 100, 0)[0], turnedY = push(Math.PI / 2, 0, 100)[1];
    expect(straightX).not.toBeCloseTo(straightY, 4);
    expect(turnedX).toBeCloseTo(straightY, 9);
    expect(turnedY).toBeCloseTo(straightX, 9);
  });

  it("turned 18°, a push along X moves it sideways too — as a turned section does", () => {
    const d = push((18 * Math.PI) / 180, 100, 0);
    expect(Math.abs(d[1])).toBeGreaterThan(0.05 * Math.abs(d[0])); // coupled
    // by hand: the push resolved on the section's own axes, each bending its own way
    const r = (18 * Math.PI) / 180, k = (I: number) => (3 * E * I) / 27;
    const u1 = (100 * Math.cos(r)) / k((b * h ** 3) / 12), u2 = (-100 * Math.sin(r)) / k((h * b ** 3) / 12);
    expect(d[0]).toBeCloseTo(u1 * Math.cos(r) - u2 * Math.sin(r), 6);
    expect(d[1]).toBeCloseTo(u1 * Math.sin(r) + u2 * Math.cos(r), 6);
  });
});
