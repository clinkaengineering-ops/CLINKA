import { describe, expect, it } from "vitest";
import { meshArea, meshRegion, solvePlate, type PlateResult } from "./plate";
import type { Pt } from "./types";

// Reference values: S. Timoshenko & S. Woinowsky-Krieger, Theory of Plates and Shells (2nd ed.), ν = 0.3:
//   simply supported square, uniform load (Table 8):   w = 0.00406 q a⁴/D     M = 0.0479 q a²
//   clamped square, uniform load (Table 35):           w = 0.00126 q a⁴/D     M centre = 0.0231 q a²   M mid-edge = −0.0513 q a²
//   simply supported equilateral triangle of height a (art. 71): w centroid = q a⁴/(972 D)   Mx = My = (1 + ν) q a²/54
const E = 25e6, nu = 0.3, t = 150, q = 10;
const D = (E * (t / 1000) ** 3) / (12 * (1 - nu * nu));
const P = (...xy: number[]): Pt[] => { const out: Pt[] = []; for (let i = 0; i < xy.length; i += 2) out.push({ x: xy[i] * 1000, y: xy[i + 1] * 1000 }); return out; };
/** the moments about a point: the mean of the triangles within `r` mm of it */
function near(r: PlateResult, at: Pt, rad: number) {
  const list = r.moments.filter((m) => Math.hypot(m.at.x - at.x, m.at.y - at.y) <= rad);
  const A = list.reduce((s, m) => s + m.area, 0);
  return { mx: list.reduce((s, m) => s + m.mx * m.area, 0) / A, my: list.reduce((s, m) => s + m.my * m.area, 0) / A, n: list.length };
}
const wAt = (r: PlateResult, nodes: Pt[], at: Pt) => { let best = 0, bd = Infinity; nodes.forEach((p, i) => { const d = Math.hypot(p.x - at.x, p.y - at.y); if (d < bd) { bd = d; best = i; } }); return r.w[best] / 1000; };

describe("the mesh", () => {
  it("fills the outline exactly and has no side longer than asked", () => {
    const L = P(0, 0, 6, 0, 6, 2, 2, 2, 2, 5, 0, 5);
    const m = meshRegion(L, 500)!;
    expect(meshArea(m)).toBeCloseTo(18, 6);
    for (const [a, b, c] of m.tris) for (const [p, s] of [[a, b], [b, c], [c, a]]) expect(Math.hypot(m.nodes[p].x - m.nodes[s].x, m.nodes[p].y - m.nodes[s].y)).toBeLessThanOrEqual(500.001);
  });
  it("leaves a hole open", () => {
    const m = meshRegion({ outer: P(0, 0, 6, 0, 6, 6, 0, 6), holes: [P(2, 2, 4, 2, 4, 4, 2, 4)] }, 600)!;
    expect(meshArea(m)).toBeCloseTo(32, 6);
  });
  it("an outline that is not sound gives no mesh", () => {
    expect(meshRegion(P(0, 0, 4, 4, 4, 0, 0, 4), 500)).toBeNull();
  });
});

describe("against the closed-form plates", () => {
  const a = 6, sq = P(0, 0, a, 0, a, a, 0, a), c = { x: 3000, y: 3000 };

  it("a simply supported square: deflection and moment at the centre", () => {
    const mesh = meshRegion(sq, 400)!;
    const r = solvePlate({ mesh, t, E, nu, q, support: () => "simple" })!;
    expect(r.equilibrium).toBeCloseTo(1, 6);
    expect(r.load).toBeCloseTo(q * a * a, 6);
    expect(wAt(r, mesh.nodes, c) / ((0.00406 * q * a ** 4) / D)).toBeGreaterThan(0.96);
    expect(wAt(r, mesh.nodes, c) / ((0.00406 * q * a ** 4) / D)).toBeLessThan(1.05);
    const m = near(r, c, 500);
    expect(m.mx / (0.0479 * q * a * a)).toBeGreaterThan(0.94);
    expect(m.mx / (0.0479 * q * a * a)).toBeLessThan(1.06);
    expect(m.my / m.mx).toBeCloseTo(1, 1); // the square is the same both ways
  });

  it("a clamped square: stiffer by the book's ratio, and hogging at the middle of its edges", () => {
    const mesh = meshRegion(sq, 400)!;
    const r = solvePlate({ mesh, t, E, nu, q, support: () => "fixed" })!;
    expect(r.equilibrium).toBeCloseTo(1, 6);
    const w = wAt(r, mesh.nodes, c) / ((0.00126 * q * a ** 4) / D);
    expect(w).toBeGreaterThan(0.92);
    expect(w).toBeLessThan(1.1);
    const m = near(r, c, 500).mx / (0.0231 * q * a * a);
    expect(m).toBeGreaterThan(0.9);
    expect(m).toBeLessThan(1.1);
    // the fixing moment at the middle of an edge, from the support's own moment
    const mids = r.edgeMoments.filter((e) => Math.abs((e.a.y + e.b.y) / 2 - 3000) <= 400 && e.a.x === 0 && e.b.x === 0);
    expect(mids.length).toBeGreaterThan(0);
    const edge = mids.reduce((s, e) => s + e.m, 0) / mids.length / (-0.0513 * q * a * a);
    expect(edge).toBeGreaterThan(0.9);
    expect(edge).toBeLessThan(1.1);
    // and none of them sagging along the middle half of the edges
    expect(Math.max(...mids.map((e) => e.m))).toBeLessThan(0);
  });

  it("a simply supported triangular slab (equilateral, height 6 m)", () => {
    const h = 6, side = (2 * h) / Math.sqrt(3);
    const tri = P(0, 0, side, 0, side / 2, h), g = { x: (side / 2) * 1000, y: (h / 3) * 1000 };
    const mesh = meshRegion(tri, 350)!;
    const r = solvePlate({ mesh, t, E, nu, q, support: () => "simple" })!;
    expect(r.equilibrium).toBeCloseTo(1, 6);
    expect(r.load).toBeCloseTo((q * side * h) / 2, 6);
    const w = wAt(r, mesh.nodes, g) / ((q * h ** 4) / (972 * D));
    expect(w).toBeGreaterThan(0.95);
    expect(w).toBeLessThan(1.06);
    const m = near(r, g, 450), ref = ((1 + nu) * q * h * h) / 54;
    expect(m.mx / ref).toBeGreaterThan(0.93);
    expect(m.mx / ref).toBeLessThan(1.07);
    expect(m.my / ref).toBeGreaterThan(0.93);
    expect(m.my / ref).toBeLessThan(1.07);
  });

  it("the coarse mesh a design uses (a tenth of the span) is within 10 % of the book", () => {
    const mesh = meshRegion(sq, 1100)!; // 8 divisions a side: the longest side of a triangle is its diagonal
    const r = solvePlate({ mesh, t, E, nu, q, support: () => "simple" })!;
    expect(mesh.tris).toHaveLength(128);
    expect(r.dof).toBeLessThan(400);
    const m = near(r, c, 800).mx / (0.0479 * q * a * a);
    expect(m).toBeGreaterThan(0.9);
    expect(m).toBeLessThan(1.1);
  });
});

describe("supports", () => {
  const sq = P(0, 0, 5, 0, 5, 5, 0, 5);
  it("a slab held nowhere is a mechanism, and is said so", () => {
    expect(solvePlate({ mesh: meshRegion(sq, 1000)!, t, E, nu, q, support: () => "free" })).toBeNull();
  });
  it("a free edge sends its load to the other three, and the slab sags more", () => {
    const mesh = meshRegion(sq, 500)!;
    const all = solvePlate({ mesh, t, E, nu, q, support: () => "simple" })!;
    const three = solvePlate({ mesh, t, E, nu, q, support: (a, b) => (a.y === 0 && b.y === 0 ? "free" : "simple") })!;
    expect(three.equilibrium).toBeCloseTo(1, 6);
    expect(three.wMax).toBeGreaterThan(1.5 * all.wMax);
    expect(three.reactions.every((x) => x.at.y > 0 || x.at.x === 0 || x.at.x === 5000)).toBe(true);
  });
  it("a column under the middle of a free edge holds it", () => {
    const mesh = meshRegion(sq, 500)!;
    const free = solvePlate({ mesh, t, E, nu, q, support: (a, b) => (a.y === 0 && b.y === 0 ? "free" : "simple") })!;
    const col = solvePlate({ mesh, t, E, nu, q, support: (a, b) => (a.y === 0 && b.y === 0 ? "free" : "simple"), points: [{ x: 2500, y: 0 }] })!;
    expect(col.wMax).toBeLessThan(free.wMax);
    expect(col.reactions.find((x) => x.at.x === 2500 && x.at.y === 0)!.r).toBeGreaterThan(0);
    expect(col.equilibrium).toBeCloseTo(1, 6);
  });
});
