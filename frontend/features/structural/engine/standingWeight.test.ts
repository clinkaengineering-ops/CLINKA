// P-309: the soil under a raft carries the building as it stands, on the raft's own shape.
import { describe, expect, it } from "vitest";
import { buildModel } from "./buildingModel";
import { withCode } from "./codes/active";
import { designStructure } from "./design";
import { designRaft } from "./footings";
import { proposeLayout } from "./layout";
import { bendingPressure, planSection, standingWeight, ultimateWeight } from "./standingWeight";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, DesignResult, Layout, Wall } from "./types";

/** 3 × 3 bays of 6 m, sixteen columns of 3000 kN (ultimate, each at its own largest) */
const g = [0, 6000, 12000, 18000], columns = g.flatMap((x, i) => g.map((y, j) => ({ id: `c${i}-${j}`, xi: i, yi: j, at: { x, y } })));
const layout = { grid: { x: g.map((pos) => ({ pos })), y: g.map((pos) => ({ pos })) }, inside: [0, 1, 2].map(() => [true, true, true]), columns, beams: [] } as unknown as Layout;
const design = { columns: columns.map((c) => ({ id: c.id, b: 300, t: 600, pu: 3000 })) } as unknown as DesignResult;
const standing = (dead: number, live: number, x = 9000, y = 9000): DesignResult => ({ ...design, weight: { dead, live, x, y, walls: false } });

describe("P-309: the raft's soil pressure", () => {
  it("is of the building's weight at its own centre, not of the columns' largest loads added up", () => {
    // 20 × 20 m; 30 000 kN, 0.30 m and 0.20 m off the middle: P/A · (1 + 6e/L + 6e/B)
    const r = designRaft(layout, standing(27000, 3000, 9300, 8800), TEST_INPUTS), old = designRaft(layout, design, TEST_INPUTS), avg = (1.1 * 30000) / 400;
    expect(r.qAverage).toBeCloseTo(avg, 6);
    expect(r.eccentricity).toMatchObject({ x: 300, y: -200 });
    expect(r.qWork).toBeCloseTo(avg * (1 + (6 * 0.3) / 20 + (6 * 0.2) / 20), 6);
    expect(r.weight).toBe(30000);
    // the concrete keeps the columns' own loads: the same thickness, steel and punching
    expect(r.h).toBe(old.h);
    expect([r.bottom, r.top, r.extra, r.punching]).toEqual([old.bottom, old.top, old.extra, old.punching]);
  });

  it("a weight that is not the whole building is not used: the columns' loads are", () => {
    const old = designRaft(layout, design, TEST_INPUTS), r = designRaft(layout, standing(12000, 1000), TEST_INPUTS); // 48 000 kN on the columns
    expect(r.qAverage).toBeCloseTo(old.qAverage, 9);
    expect(r.weight).toBeUndefined();
  });

  it("a section that is not a rectangle: the pressure holds the load where it stands", () => {
    // an L of two overlapping rectangles; what the pressures add up to, and about the centre, is the load itself
    const rects = [{ x0: 0, y0: 0, x1: 12000, y1: 4000 }, { x0: 0, y0: 0, x1: 3000, y1: 10000 }], s = planSection(rects);
    expect(s.area).toBeCloseTo(48 + 18, 9);
    expect(s.x).toBeCloseTo(((48 * 6 + 18 * 1.5) / 66) * 1000, 6);
    let sum = 0, mx = 0, my = 0;
    for (let x = 50; x < 12000; x += 100) for (let y = 50; y < 10000; y += 100) {
      if (!(y < 4000 || x < 3000)) continue;
      const q = bendingPressure(s, 500, -300, { x, y }) * 0.01;
      sum += q; mx += (q * (x - s.x)) / 1000; my += (q * (y - s.y)) / 1000;
    }
    expect(sum).toBeCloseTo(0, 6);
    expect(mx).toBeCloseTo(500, -0.5);
    expect(my).toBeCloseTo(-300, -0.5);
  });

  it("a plot with a corner cut: the pressure at its real corners, by the polygon's own inertia", () => {
    // 20 × 18 m with the corner x < 6, y > 10 cut off on a slope
    const P = [[0, 0], [20, 0], [20, 18], [6, 18], [0, 10]], outer = P.map(([x, y]) => ({ x: x * 1000 - 1000, y: y * 1000 }));
    let A = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0; // the polygon's own integrals
    P.forEach(([x, y], i) => { const [u, v] = P[(i + 1) % 5], c = x * v - u * y; A += c / 2; sx += ((x + u) * c) / 6; sy += ((y + v) * c) / 6; yy += ((x * x + x * u + u * u) * c) / 12; xx += ((y * y + y * v + v * v) * c) / 12; xy += ((x * v + 2 * x * y + 2 * u * v + u * y) * c) / 24; });
    const cx = sx / A, cy = sy / A, W = 30000, ex = 8.5 - cx, ey = 8 - cy, X = xx - A * cy * cy, Y = yy - A * cx * cx, Z = xy - A * cx * cy, D = X * Y - Z * Z;
    const q = P.map(([x, y]) => (1.1 * W) / A + (1.1 * W * ((ex * X - ey * Z) * (x - cx) + (ey * Y - ex * Z) * (y - cy))) / D);
    const r = designRaft(layout, standing(27000, 3000, 7500, 8000), { ...TEST_INPUTS, site: { outer } } as unknown as DesignInputs);
    expect(r.qWork / Math.max(...q)).toBeGreaterThan(0.99);
    expect(r.qWork / Math.max(...q)).toBeLessThan(1.03); // (the slope is in steps that stay inside the plot)
  });
});

describe("P-309: what a building weighs", () => {
  const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
  const X = [0, 5000, 10000, 15000], Y = [0, 5000, 10000], inputs: DesignInputs = { ...TEST_INPUTS, floors: 4, system: "solid" };
  const lay = proposeLayout([...X.map((x) => wall(x, 0, x, 10000)), ...Y.map((y) => wall(0, y, 15000, y))], [], inputs), r = designStructure(lay, inputs), w = r.weight!;

  it("is in the design: no less than its concrete, no more than its columns at their largest, about the middle", () => {
    const m3 = 4 * (150 * (r.slabThickness / 1000) + r.beams.reduce((s, b) => s + ((b.b * (b.h - r.slabThickness)) / 1e6) * ((b.length - 600) / 1000), 0)) + r.columns.reduce((s, c) => s + ((c.b * c.t) / 1e6) * 4 * 2.4, 0);
    expect(w.dead).toBeGreaterThan(25 * m3);
    expect(withCode("EG", () => ultimateWeight(w))).toBeLessThanOrEqual(1.02 * r.columns.reduce((s, c) => s + (c.axial ?? c.pu), 0));
    expect(Math.abs(w.x - 7500)).toBeLessThan(150);
    expect(Math.abs(w.y - 5000)).toBeLessThan(150);
    // the live load on four floors of 15 × 10 m (a roof can have less, never more)
    expect(w.live).toBeLessThanOrEqual(1.1 * 4 * 150 * inputs.liveLoad);
    expect(w.live).toBeGreaterThan(0.6 * 4 * 150 * inputs.liveLoad);
  });

  it("a pool on the roof is in it, by what it weighs, on the columns that hold it", () => {
    const id = lay.columns[0].id, at = lay.columns[0].at, held = { ...r, site: { pool: { mass: 700, perColumn: { [id]: 1200 } } } } as unknown as DesignResult;
    const p = withCode("EG", () => standingWeight(buildModel(lay, held, inputs), lay, held)), q = withCode("EG", () => standingWeight(buildModel(lay, r, inputs), lay, r));
    expect(p.dead - q.dead).toBeCloseTo(700, 6);
    // P-310: the model itself has it, at the top of that column
    const sdl = (d: DesignResult) => withCode("EG", () => { const m = buildModel(lay, d, inputs); return [...m.loads.SDL.nodal].map(([n, v]) => ({ p: -v[2], z: m.nodes[n].z, x: m.nodes[n].x, y: m.nodes[n].y })).filter((v) => v.p); });
    const top = Math.max(...withCode("EG", () => buildModel(lay, r, inputs)).nodes.map((n) => n.z)), was = sdl(r), now = sdl(held), extra = now.reduce((s, v) => s + v.p, 0) - was.reduce((s, v) => s + v.p, 0);
    expect(extra).toBeCloseTo(1200 / 1.4, 6);
    expect(now.some((v) => v.z === top && Math.abs(v.x - at.x / 1000) < 0.01 && Math.abs(v.y - at.y / 1000) < 0.01 && v.p >= 1200 / 1.4 - 1e-6)).toBe(true);
    expect(p.x).toBeCloseTo(((q.dead + q.live) * q.x + 700 * at.x) / (q.dead + q.live + 700), 3);
  });
});
