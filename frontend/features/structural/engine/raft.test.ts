import { describe, expect, it } from "vitest";
import { designFootings, designRaft, rectUnion } from "./footings";
import { buildCalcReport } from "./codes/report";
import { punchAtEdge } from "./raftPunching";
import { punchingWithMoment } from "./footingQuake";
import { seismicAxial } from "./codes/active";
import { TEST_INPUTS } from "./testInputs";
import type { DesignResult, Layout } from "./types";

/** A building on a grid: `inside[i][j]` cells, a 300×600 column at every grid node that touches a cell. */
function building(xs: number[], ys: number[], inside: boolean[][], pu: number) {
  const columns: Layout["columns"] = [];
  for (let i = 0; i < xs.length; i++)
    for (let j = 0; j < ys.length; j++) {
      const touches = [inside[i - 1]?.[j - 1], inside[i - 1]?.[j], inside[i]?.[j - 1], inside[i]?.[j]].some(Boolean);
      if (touches) columns.push({ id: `c${i}-${j}`, xi: i, yi: j, at: { x: xs[i], y: ys[j] } } as Layout["columns"][number]);
    }
  const layout = { grid: { x: xs.map((pos) => ({ pos })), y: ys.map((pos) => ({ pos })) }, inside, columns, beams: [] } as unknown as Layout;
  const design = { columns: columns.map((c) => ({ id: c.id, b: 300, t: 600, pu })) } as unknown as DesignResult;
  return { layout, design };
}

describe("raft", () => {
  it("hand calculation: 3 × 3 bays of 6 m, 16 columns of 5000 kN", () => {
    const g = [0, 6000, 12000, 18000];
    const { layout, design } = building(g, g, [[true, true, true], [true, true, true], [true, true, true]], 5000);
    const r = designRaft(layout, design, TEST_INPUTS);
    // raft 1 m beyond the column lines: 20 × 20 = 400 m²
    expect(r.area).toBeCloseTo(400, 6);
    // qu = 80000 / 400 = 200 kN/m²; working 1.1 × 80000 / 1.45 / 400
    expect(r.qAverage).toBeCloseTo((1.1 * 80000) / 1.45 / 400, 6);
    // a regular building with equal loads: the resultant is at the centre
    expect(r.eccentricity.factor).toBeCloseTo(1, 6);
    expect(r.qWork).toBeCloseTo(r.qAverage, 6);
    // punching (by hand, fcu 25): h 800 gives 1.40 > 1.29 N/mm², h 850 gives 1.25 ≤ 1.29
    // wide beam at 850: 200 × (3 − 0.15 − 0.77) / 0.77 = 540 ≤ 653 kN/m²
    // that is the least depth; the edge columns are loaded like the middle ones here, which bends the raft up
    // between them, and it is thickened until its meshes need no more than 0.6 % steel
    expect(r.h).toBeGreaterThanOrEqual(850);
    expect(r.h).toBeLessThanOrEqual(1000);
    expect(r.top.area).toBeLessThanOrEqual(1.15 * 0.006 * 1000 * (r.h - 80));
  });

  it("an L building: the raft follows it, not the rectangle around it", () => {
    const g = [0, 6000, 12000, 18000];
    const L = [[true, true, true], [true, false, false], [true, false, false]]; // 5 cells of 36 m²
    const { layout, design } = building(g, g, L, 2000);
    const r = designRaft(layout, design, TEST_INPUTS);
    // the L grown by 1 m: 5 × 36 + the 1 m band
    const expected = 20 * 8 + 8 * 12; // (−1…19) × (−1…7) + (−1…7) × (7…19)
    expect(r.area).toBeCloseTo(expected, 6);
    expect(r.area).toBeLessThan(0.7 * ((r.x1 - r.x0) / 1000) * ((r.y1 - r.y0) / 1000));
    // the edges outline the L: six of them
    expect(r.outline.length).toBe(6);
    expect(r.qAverage).toBeCloseTo((1.1 * design.columns.length * 2000) / 1.45 / expected, 6);
    // the edge pressure is never below the average, and tells how far the loads sit from the centre
    expect(r.qWork).toBeCloseTo(r.qAverage * r.eccentricity.factor, 6);
    expect(r.eccentricity.factor).toBeGreaterThanOrEqual(1);
  });

  it("every column stands on the raft, even one outside the floor", () => {
    const g = [0, 6000, 12000];
    const { layout, design } = building(g, g, [[true, false], [false, false]], 2000);
    layout.columns.push({ id: "far", xi: 2, yi: 2, at: { x: 12000, y: 12000 } } as Layout["columns"][number]);
    (design.columns as unknown[]).push({ id: "far", b: 300, t: 600, pu: 2000 });
    const r = designRaft(layout, design, TEST_INPUTS);
    for (const c of layout.columns) {
      expect(c.at.x - r.projection).toBeGreaterThanOrEqual(r.x0);
      expect(c.at.x + r.projection).toBeLessThanOrEqual(r.x1);
    }
    // the far column has its own square of raft: 2 × projection each side
    expect(r.area).toBeCloseTo(((6000 + 2 * r.projection) / 1000) ** 2 + ((2 * r.projection) / 1000) ** 2, 6);
  });

  it("two columns 1.2 m apart share a combined footing; the rest stay isolated (no raft)", () => {
    const xs = [0, 1200, 7200, 13200], ys = [0, 6000, 12000];
    const inside = [[true, true], [true, true], [true, true]];
    const { layout, design } = building(xs, ys, inside, 800);
    const { footings, warnings } = designFootings(layout, design, TEST_INPUTS, () => "X");
    expect(warnings).not.toContain("raft-recommended");
    const cf = footings.filter((f) => f.parts);
    expect(cf.length).toBe(3); // one per Y line: the columns at x = 0 and x = 1.2 m
    for (const f of cf) {
      expect(f.parts!.map((p) => Math.round(p.dx)).sort((a, b) => a - b)).toEqual([-600, 600]);
      const need = (1.1 * f.pWork) / TEST_INPUTS.soilBearing; // m²
      expect((f.L / 1000) * (f.B / 1000)).toBeGreaterThanOrEqual(need - 1e-9);
      expect(f.top).toBeDefined();
      expect(f.type).toMatch(/^CF\d$/);
    }
    // every column is carried exactly once
    const carried = footings.flatMap((f) => (f.parts ? f.parts.map((p) => p.id) : [f.id]));
    expect(carried.sort()).toEqual(layout.columns.map((c) => c.id).sort());
  });

  it("a light well inside the building is part of the raft", () => {
    const u = rectUnion([
      { x0: 0, y0: 0, x1: 9000, y1: 3000 },
      { x0: 0, y0: 6000, x1: 9000, y1: 9000 },
      { x0: 0, y0: 0, x1: 3000, y1: 9000 },
      { x0: 6000, y0: 0, x1: 9000, y1: 9000 },
    ]);
    expect(u.area).toBeCloseTo(81, 6); // the 3 × 3 well filled
    expect(u.edges.length).toBe(4);
  });
});

describe("P-294: the raft's punching ratio is told for every column", () => {
  const g = [0, 6000, 12000, 18000], all = [[true, true, true], [true, true, true], [true, true, true]];
  const root = Math.sqrt(25 / 1.5);
  /** by hand: a 300 × 600 column of P kN, net pressure qu, depth d (past 1 m the strength falls: Eq. 4-46) */
  const hand = (P: number, qu: number, d: number) => ((P - qu * (0.6 + d / 1000) * (0.3 + d / 1000)) * 1000) / (2 * (900 + 2 * d) * d) / (0.316 * root * Math.min(1, (1000 / d) ** 0.25));
  const { layout, design } = building(g, g, all, 3000);
  design.columns.find((c) => c.id === "c1-1")!.pu = 6000;
  const r = designRaft(layout, design, TEST_INPUTS), qu = (15 * 3000 + 6000) / 400;

  it("one row a column, the highest first, each as worked by hand with the raft's final thickness", () => {
    expect(r.punching).toHaveLength(16);
    expect(r.punching[0].id).toBe("c1-1");
    expect(r.punching.map((p) => p.ratio)).toEqual([...r.punching.map((p) => p.ratio)].sort((a, b) => b - a));
    for (const p of r.punching) {
      expect(p.ratio, p.id).toBeCloseTo(hand(p.id === "c1-1" ? 6000 : 3000, qu, r.h - 80), 6);
      expect(p.ratio).toBeCloseTo(p.q / p.qc, 9);
      expect(p.ratio).toBeLessThanOrEqual(1);
      expect(p.edge).toBe(false);
    }
  });

  it("a raft made thicker by the engineer has the ratios of that thickness", () => {
    const thick = designRaft(layout, design, { ...TEST_INPUTS, foundationMin: { raft: r.h + 300 } } as typeof TEST_INPUTS);
    expect(thick.h).toBe(r.h + 300);
    expect(thick.punching[0].ratio).toBeCloseTo(hand(6000, qu, r.h + 220), 6);
    expect(thick.punching[0].ratio).toBeLessThan(r.punching[0].ratio);
  });

  it("on a plot, a column at the raft's edge is checked with the sides it has, and says so", () => {
    const outer = [{ x: -150, y: -300 }, { x: 18150, y: -300 }, { x: 18150, y: 18300 }, { x: -150, y: 18300 }];
    const s = designRaft(layout, design, { ...TEST_INPUTS, site: { outer } } as unknown as typeof TEST_INPUTS, () => "Y"), d = s.h - 80, p = s.punching.find((q) => q.id === "c0-1")!;
    expect(p.edge).toBe(true);
    expect(s.punching.find((q) => q.id === "c1-1")!.edge).toBe(false);
    const sq = (15 * 3000 + 6000) / s.area;
    expect(p.q).toBeCloseTo(punchAtEdge(3000, sq, 300, 600, d, [150, 4000, 4000, 4000]), 6);
    expect(p.ratio).toBeLessThanOrEqual(1);
  });

  it("the calculation report lists them all, in both languages, and names a column that fails", () => {
    const notes = (raft: typeof r) => ({ warnings: [], assumptions: [], foundation: { foundation: "raft" as const, footings: [], raft, piles: null, ties: [] } });
    const whole = { ...design, slabs: [], beams: [], warnings: [], records: [], slabThickness: 160 } as unknown as DesignResult;
    const table = (html: string) => html.slice(html.indexOf("data-raft-punching"), html.indexOf("</table>", html.indexOf("data-raft-punching")));
    for (const lang of ["ar", "en"] as const) {
      const html = buildCalcReport(whole, TEST_INPUTS, { project: "p", date: "-" }, notes(r), lang), rows = table(html);
      expect(rows.match(/<tr>/g)).toHaveLength(17); // the head and sixteen columns
      expect(rows).toContain(r.punching[0].ratio.toFixed(2));
      expect(html).toContain(lang === "ar" ? "القص الثاقب للبشة عند كل عمود" : "Punching of the raft round each column");
      expect(html).not.toContain(lang === "ar" ? "غير كافية في القص الثاقب" : "NOT ADEQUATE in punching");
    }
    // just over 1 is never written 1.00
    const failed = { ...r, punching: r.punching.map((p, k) => (k ? p : { ...p, ratio: 1.001 })) };
    const html = buildCalcReport(whole, TEST_INPUTS, { project: "p", date: "-" }, notes(failed), "en");
    expect(table(html)).toContain('class="bad">1.01<');
    expect(html).toContain("NOT ADEQUATE in punching at: c1-1");
  });
});

describe("P-295: the earthquake's moment is in the raft's punching", () => {
  const g = [0, 6000, 12000, 18000], all = [[true, true, true], [true, true, true], [true, true, true]];
  const at = (strong: number, n = 0) => {
    const { layout, design } = building(g, g, all, 3000);
    const c = design.columns.find((k) => k.id === "c1-1")!;
    c.pu = 5000; c.quakeN = n;
    design.lateral = { columnMoments: [{ id: "c1-1", strong, weak: 0 }], secondOrder: null, storeys: [] } as unknown as NonNullable<DesignResult["lateral"]>;
    return { layout, design };
  };

  it("a strong moment thickens the raft, and the ratio is the one worked by hand (Eq. 6-23)", () => {
    const calm = at(0), hard = at(1500, 400);
    const r0 = designRaft(calm.layout, calm.design, TEST_INPUTS), r = designRaft(hard.layout, hard.design, TEST_INPUTS);
    expect(r0.punching[0].quake).toBeUndefined();
    expect(r.h).toBeGreaterThan(r0.h);
    const p = r.punching[0], d = r.h - 80, high = seismicAxial().high, P = high * 5000 + 400, qu = (high * (15 * 3000 + 5000)) / 400;
    expect(p.id).toBe("c1-1");
    expect(p.quake).toEqual({ p: Math.round(P), m: 1500 });
    const b1 = 600 + d, b2 = 300 + d, V = (P - (qu * b1 * b2) / 1e6) * 1000;
    const J = (d * b1 ** 3) / 6 + (d ** 3 * b1) / 6 + (d * b1 ** 2 * b2) / 2, share = 1 - 1 / (1 + (2 / 3) * Math.sqrt(b1 / b2));
    expect(p.q).toBeCloseTo(V / (2 * (b1 + b2) * d) + (share * 1500e6 * b1) / 2 / J, 6);
    expect(p.ratio).toBeLessThanOrEqual(1);
  });

  it("over a basement, whose walls take the shear, nothing changes", () => {
    const hard = at(1500, 400), calm = at(0), under = { ...TEST_INPUTS, basement: true } as typeof TEST_INPUTS;
    expect(designRaft(hard.layout, hard.design, under)).toEqual(designRaft(calm.layout, calm.design, under));
  });

  it("at the raft's edge the moment is on the sides the section has; far from it, on all four", () => {
    const d = 700, far: [number, number, number, number] = [4000, 4000, 4000, 4000];
    expect(punchAtEdge(3000, 100, 600, 300, d, far, 500, 0)).toBeCloseTo(punchingWithMoment(3000 - 100 * 1.3 * 1.0, 500, 600, 300, d), 9);
    expect(punchAtEdge(3000, 100, 600, 300, d, far, 0, 500)).toBeCloseTo(punchingWithMoment(3000 - 100 * 1.3 * 1.0, 500, 300, 600, d), 9);
    // three sides, by hand: 950 along the moment (300 to the edge, 650 inside), 1000 across
    const a = 300 + 300 + d / 2, b = 300 + d, sides = b + 2 * a, c = (b * a + 2 * a * (a / 2)) / sides; // from the edge
    const J = d * b * (a - c) ** 2 + 2 * ((d * a ** 3) / 12 + (a * d ** 3) / 12 + d * a * (a / 2 - c) ** 2);
    const share = 1 - 1 / (1 + (2 / 3) * Math.sqrt(a / b)), V = (3000 - (100 * a * b) / 1e6) * 1000;
    expect(punchAtEdge(3000, 100, 600, 300, d, [300, 4000, 4000, 4000], 500, 0)).toBeCloseTo(V / (sides * d) + (share * 500e6 * Math.max(c, a - c)) / J, 9);
  });
});
