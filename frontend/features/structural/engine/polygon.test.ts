import { describe, expect, it } from "vitest";
import { centroid, clipConvex, clipHalfPlane, clipRect, overlapArea, perimeter, pointInPolygon, polygonArea, polygonIssues, regionArea, shapeName, signedArea, triangulate } from "./polygon";
import { parseDxf } from "./dxfParser";
import type { Pt } from "./types";

const P = (...xy: number[]): Pt[] => { const out: Pt[] = []; for (let i = 0; i < xy.length; i += 2) out.push({ x: xy[i], y: xy[i + 1] }); return out; };
const sumTri = (t: [Pt, Pt, Pt][]) => t.reduce((s, x) => s + polygonArea(x), 0);

// reference shapes with areas known by hand (mm)
const triangle = P(0, 0, 6000, 0, 0, 4000); // ½·6·4 = 12 m²
const trapezoid = P(0, 0, 8000, 0, 6000, 4000, 2000, 4000); // ½·(8+4)·4 = 24 m²
const rect = P(0, 0, 5000, 0, 5000, 3000, 0, 3000); // 15 m²
const L = P(0, 0, 6000, 0, 6000, 2000, 2000, 2000, 2000, 5000, 0, 5000); // 6·2 + 2·3 = 18 m²
const bowTie = P(0, 0, 4000, 4000, 4000, 0, 0, 4000);
const shaft = P(1000, 1000, 2000, 1000, 2000, 2000, 1000, 2000); // 1 m² hole

describe("a polygon's measures", () => {
  it("area by its real corners: triangle, trapezoid, rectangle, L", () => {
    expect(polygonArea(triangle)).toBe(12e6);
    expect(polygonArea(trapezoid)).toBe(24e6);
    expect(polygonArea(rect)).toBe(15e6);
    expect(polygonArea(L)).toBe(18e6);
    expect(signedArea([...L].reverse())).toBe(-18e6); // the same either way round
  });

  it("centre of area and perimeter", () => {
    expect(centroid(triangle)).toEqual({ x: 2000, y: 4000 / 3 });
    expect(centroid(rect)).toEqual({ x: 2500, y: 1500 });
    // the L's centre is not the mean of its corners: (12·(3,1) + 6·(1,3.5)) / 18
    const c = centroid(L);
    expect(c.x).toBeCloseTo((12 * 3000 + 6 * 1000) / 18, 6);
    expect(c.y).toBeCloseTo((12 * 1000 + 6 * 3500) / 18, 6);
    expect(perimeter(rect)).toBe(16000);
    expect(perimeter(triangle)).toBeCloseTo(6000 + 4000 + Math.hypot(6000, 4000), 6);
  });

  it("a region is its outline less its holes", () => {
    expect(regionArea({ outer: rect, holes: [shaft] })).toBe(14e6);
    expect(pointInPolygon({ x: 1500, y: 1500 }, { outer: rect, holes: [shaft] })).toBe(false);
    expect(pointInPolygon({ x: 3000, y: 1500 }, { outer: rect, holes: [shaft] })).toBe(true);
    expect(pointInPolygon({ x: 4000, y: 3500 }, L)).toBe(false); // in the L's notch
    expect(pointInPolygon({ x: 1000, y: 4000 }, L)).toBe(true);
  });
});

describe("is it a sound outline?", () => {
  it("sound shapes have nothing wrong", () => {
    for (const p of [triangle, trapezoid, rect, L]) expect(polygonIssues(p)).toEqual([]);
  });
  it("a side crossing another, too few corners, no area, a corner twice", () => {
    expect(polygonIssues(bowTie)).toContain("self-crossing");
    expect(polygonIssues(P(0, 0, 1000, 0))).toEqual(["few-corners"]);
    expect(polygonIssues(P(0, 0, 1000, 0, 2000, 0))).toContain("no-area");
    expect(polygonIssues(P(0, 0, 4000, 0, 4000, 3000, 4000, 0, 0, 3000))).toContain("repeated-corner");
  });
});

describe("cutting", () => {
  it("a rectangle cut by a sloped line leaves a trapezoid and a triangle whose areas add up", () => {
    // the line from (3, 0) to (5, 3) m, as a sloped wall crosses a panel
    const a = { x: 3000, y: 0 }, n = { x: 3000, y: -2000 }; // normal to the right of the line
    const right = clipHalfPlane(rect, a, n), left = clipHalfPlane(rect, a, { x: -n.x, y: -n.y });
    expect(polygonArea(right)).toBe(3e6); // triangle ½·2·3
    expect(polygonArea(left)).toBe(12e6);
    expect(polygonArea(right) + polygonArea(left)).toBe(polygonArea(rect));
    expect(shapeName(right)).toBe("triangle");
    expect(shapeName(left)).toBe("trapezoid");
  });
  it("by a rectangle and by a convex polygon", () => {
    expect(polygonArea(clipRect(triangle, { x: 0, y: 0 }, { x: 3000, y: 4000 }))).toBe(9e6); // 12 − ½·3·2
    expect(polygonArea(clipConvex(L, rect))).toBe(12e6); // the L inside 5 × 3 m: 5·2 + 2·1
    expect(clipRect(rect, { x: 6000, y: 0 }, { x: 9000, y: 3000 })).toHaveLength(0);
  });
});

describe("triangles", () => {
  it("fill the shape exactly, with n − 2 triangles", () => {
    for (const p of [triangle, trapezoid, rect, L]) {
      const t = triangulate(p);
      expect(t.complete).toBe(true);
      expect(t.triangles).toHaveLength(p.length - 2);
      expect(sumTri(t.triangles)).toBeCloseTo(polygonArea(p), 3);
    }
  });
  it("go round a hole, and never into it", () => {
    const t = triangulate({ outer: rect, holes: [shaft] });
    expect(t.complete).toBe(true);
    expect(sumTri(t.triangles)).toBeCloseTo(14e6, 3);
    for (const tri of t.triangles) expect(pointInPolygon(centroid(tri), shaft)).toBe(false);
  });
  it("say so when the outline is not sound", () => {
    expect(triangulate(bowTie).complete).toBe(false);
  });
});

describe("two slabs", () => {
  it("the area they share; neighbours that only touch share none", () => {
    const other = P(4000, 1000, 9000, 1000, 9000, 4000, 4000, 4000); // overlaps rect in 1 × 2 m
    expect(overlapArea(rect, other)).toBeCloseTo(2e6, 3);
    expect(overlapArea(rect, P(5000, 0, 9000, 0, 9000, 3000, 5000, 3000))).toBe(0);
    expect(overlapArea(L, P(2000, 2000, 6000, 2000, 6000, 5000, 2000, 5000))).toBe(0); // the piece that fills the L's notch
  });
});

describe("corners on one line", () => {
  // two L-shaped slabs of an office's project, far from the origin, with four corners each on the line x = −209195:
  // they share sides only
  const a = P(-210545, 1437245, -209195, 1437245, -209195, 1436045, -208570, 1436045, -208570, 1440445, -209195, 1440445, -209195, 1439245, -210545, 1439245);
  const b = P(-210545, 1439245, -209195, 1439245, -209195, 1440445, -208570, 1440445, -208570, 1442215, -210545, 1442215);
  it("are not cut through: the triangles stay in the outline, and the two slabs share no area", () => {
    for (const p of [a, b]) {
      const t = triangulate(p);
      expect(t.complete).toBe(true);
      expect(sumTri(t.triangles)).toBeCloseTo(polygonArea(p), 3);
      for (const tri of t.triangles) expect(pointInPolygon(centroid(tri), p)).toBe(true);
    }
    expect(overlapArea(a, b)).toBeCloseTo(0, 3);
  });
});

describe("the shape's name", () => {
  it("triangle, rectangle, trapezoid, any four sides, L, many sides", () => {
    expect(shapeName(triangle)).toBe("triangle");
    expect(shapeName(rect)).toBe("rectangle");
    expect(shapeName(trapezoid)).toBe("trapezoid");
    expect(shapeName(P(0, 0, 5000, 500, 4000, 3000, 500, 2000))).toBe("quadrilateral");
    expect(shapeName(L)).toBe("L");
    expect(shapeName(P(0, 0, 4000, 0, 6000, 2000, 4000, 4000, 0, 4000))).toBe("polygon");
    // a corner on a straight side does not change the shape
    expect(shapeName(P(0, 0, 2500, 0, 5000, 0, 5000, 3000, 0, 3000))).toBe("rectangle");
  });
});

describe("every read line keeps where it came from", () => {
  const dxf = (handle: boolean) => ["0", "SECTION", "2", "ENTITIES", "0", "LINE", ...(handle ? ["5", "2F"] : []), "8", "WALL", "10", "0", "20", "0", "11", "5000", "21", "0",
    "0", "LWPOLYLINE", ...(handle ? ["5", "3A"] : []), "8", "WALL", "90", "3", "70", "1", "10", "0", "20", "0", "10", "5000", "20", "0", "10", "5000", "20", "3000", "0", "ENDSEC", "0", "EOF"].join("\n");
  it("the entity's handle in the CAD file", () => {
    const d = parseDxf(dxf(true));
    expect(d.segments.map((s) => s.src)).toEqual(["2F", "3A", "3A", "3A"]);
  });
  it("a file without handles reads as before", () => {
    const d = parseDxf(dxf(false));
    expect(d.segments).toHaveLength(4);
    expect(d.segments.every((s) => s.src === undefined)).toBe(true);
  });
});
