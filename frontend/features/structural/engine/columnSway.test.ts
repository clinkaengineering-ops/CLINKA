// The columns take the earthquake's forces from the 3-D analysis, both ways at once, with the load that comes with them.
import { describe, expect, it } from "vitest";
import { analyzeModel, buildModel } from "./buildingModel";
import { deciding, columnCombos, swaySteel, swayUse, type SwayCase } from "./columnSway";
import { pmCapacity, sideShare } from "./columnPM";
import { withCode } from "./codes/active";
import { designStructure } from "./design";
import { proposeLayout } from "./layout";
import { columnLevels } from "./levels";
import { columnOrientation } from "./orientation";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Segment, Wall } from "./types";

const X = [0, 3600, 8800, 13000], Y = [0, 4400, 10100];
const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const walls = [...Y.map((y) => wall(0, y, 13000, y)), ...X.map((x) => wall(x, 0, x, 10100))];
const edges: Segment[] = walls.map((w) => ({ a: w.a, b: w.b, layer: "WALL" }));
const arch = X.flatMap((x, i) => Y.map((y, j) => ({ at: { x, y }, w: (i + j) % 2 ? 250 : 600, h: (i + j) % 2 ? 600 : 250 })));
const inputs = { ...TEST_INPUTS, system: "solid", floors: 4, seismicZone: 3, soilBearing: 150 } as DesignInputs;
const layout = proposeLayout(walls, [], inputs, { edges, archColumns: arch });

describe("P-215: the columns' forces under the earthquake", () => {
  const now = designStructure(layout, inputs), before = designStructure(layout, { ...inputs, columnsFromModel: false });
  // the analysis of the final sections, combined here by hand
  const over = (d: typeof now) => {
    const model = buildModel(layout, d, inputs), res = analyzeModel(model), levels = columnLevels(layout, d, inputs), out: { id: string; use: number }[] = [];
    const so = d.lateral!.secondOrder ?? { x: 1, y: 1 };
    for (const c of d.columns) {
      const rows = levels.find((l) => l.type === c.type)!.levels;
      model.members.forEach((m, k) => {
        if (m.kind !== "column" || m.ref !== c.id) return;
        const row = rows.find((r) => m.storey + 1 >= r.fromFloor && m.storey + 1 <= r.toFloor)!;
        for (const p of ["EQX", "EQY"] as const) for (const s of [1, -1]) for (const [g, l] of [[1.12, 0.5], [0.9, 0]]) {
          const f = s * (p === "EQX" ? so.x : so.y), e = res.combine({ DEAD: g, SDL: g, LIVE: l, [p]: f }).ends[k];
          for (const q of [e.i, e.j]) { const along = [Math.abs(q[5]), Math.abs(q[4])], [strong, weak] = m.b >= m.h ? along : [along[1], along[0]]; out.push({ id: `${c.id}/${m.storey + 1}`, use: swayUse(row.b, row.t, row.bars.area, { n: e.i[0], strong, weak }, inputs.fcu, inputs.fy) }); }
        }
      });
    }
    return out.sort((a, b) => b.use - a.use);
  };

  it("the simple method left columns short of the building's own analysis; none is now", () => {
    expect(over(before)[0].use).toBeGreaterThan(1.05);
    expect(over(now)[0].use).toBeLessThanOrEqual(1.02);
  }, 60_000);

  it("the old way is still there, and gives what it gave", () => {
    expect(before.lateral!.columnCases).toBeUndefined();
    expect(now.lateral!.columnCases).toBeDefined();
    expect(now.columns.reduce((s, c) => s + c.bars.area, 0)).toBeGreaterThan(before.columns.reduce((s, c) => s + c.bars.area, 0));
  });

  it("the footings get the moments the frames really bring to the columns' feet", () => {
    const m = new Map(before.lateral!.columnMoments.map((q) => [q.id, q.strong])), more = now.lateral!.columnMoments.filter((q) => q.strong > 1.1 * m.get(q.id)!);
    expect(more.length).toBeGreaterThan(now.columns.length / 2);
  });

  it("the earthquake comes one way whole with 30 % of the other, and with the load of its own combination", () => {
    const combos = columnCombos(now, false), both = combos.filter((f) => f.EQX && f.EQY);
    expect(both.length).toBeGreaterThan(0);
    expect(combos.every((f) => (!f.EQX && !f.EQY) || (f.EQX && f.EQY))).toBe(true);
    for (const f of both) expect(Math.min(Math.abs(f.EQX!), Math.abs(f.EQY!)) / Math.max(Math.abs(f.EQX!), Math.abs(f.EQY!))).toBeLessThan(0.36);
  });

  it("a corner column's load is not a fixed part of its full load", () => {
    const share = now.columns.flatMap((c) => now.lateral!.columnCases![c.id][0].map((q) => q.n / c.pu));
    expect(Math.min(...share)).toBeLessThan(0.5);
  });
});

describe("the second-order factor", () => {
  it("is in the columns' cases, each direction with its own, once", () => {
    // (seven floors: under the larger earthquake of P-300 the columns of five need no factor)
    const own = proposeLayout(walls, [], { ...inputs, floors: 7 }, { edges }), d = designStructure(own, { ...inputs, floors: 7 }), so = d.lateral!.secondOrder!;
    expect(Math.max(so.x, so.y)).toBeGreaterThan(1.05);
    const cs = columnCombos(d, false), most = (p: "EQX" | "EQY") => Math.max(...cs.map((f) => Math.abs(f[p] ?? 0)));
    expect(most("EQX")).toBeCloseTo(so.x, 6);
    expect(most("EQY")).toBeCloseTo(so.y, 6);
    // and none where the storeys did not ask for one
    const less = columnCombos({ ...d, lateral: { ...d.lateral!, secondOrder: undefined } }, false);
    expect(Math.max(...less.map((f) => Math.abs(f.EQX ?? 0)))).toBe(1);
  });
});

describe("P-217: a column stands in the model as it does on the sheets", () => {
  it("with the platform's own sizes, every one of them, floor by floor", () => {
    const own = proposeLayout(walls, [], inputs, { edges }), d = designStructure(own, inputs), model = buildModel(own, d, inputs);
    let turned = 0, seen = 0;
    for (const m of model.members) {
      if (m.kind !== "column" || m.b === m.h) continue;
      seen++;
      if ((m.b > m.h ? "X" : "Y") !== columnOrientation(own.columns.find((c) => c.id === m.ref)!, walls)) turned++;
    }
    expect(seen).toBeGreaterThan(20);
    expect(turned).toBe(0);
  });
});

describe("the section, both ways at once", () => {
  const b = 250, t = 600, as = 0.02 * b * t;
  it("one way alone, it is the strength of columnPM.ts, by every code", () => {
    const b = 400, t = 600, as = 0.02 * b * t;
    for (const profile of ["EG", "SA", "US", "UK"] as const) withCode(profile, () => {
      for (const n of [100, 400, 800]) {
        const s = pmCapacity(b, t, as, 25, 420, n, sideShare(as, b, t))!, w = pmCapacity(t, b, as, 25, 420, n, sideShare(as, t, b))!;
        expect(swayUse(b, t, as, { n, strong: s, weak: 0 }, 25, 420), `${profile} strong ${n}`).toBeCloseTo(1, 1);
        expect(swayUse(b, t, as, { n, strong: 0, weak: w }, 25, 420), `${profile} weak ${n}`).toBeCloseTo(1, 1);
        // both ways: it carries more than the straight line between them, and never the two in full
        const half = swayUse(b, t, as, { n, strong: s / 2, weak: w / 2 }, 25, 420);
        expect(half).toBeLessThanOrEqual(1.02);
        expect(half).toBeGreaterThan(0.6);
      }
    });
  });
  it("P-218: a narrow column, its bars all on the long faces, is not taken for stronger than that", () => {
    // columnPM.ts spreads them by the faces' lengths: up to a sixth too strong the long way (still so for gravity alone: P-219)
    const s = pmCapacity(b, t, as, 25, 420, 400, sideShare(as, b, t))!;
    expect(swayUse(b, t, as, { n: 400, strong: s, weak: 0 }, 25, 420)).toBeGreaterThan(1.08);
  });
  it("a load beyond the section's is said, and no steel is made up for it", () => {
    expect(swayUse(b, t, as, { n: 9000, strong: 10, weak: 0 }, 25, 420)).toBe(Infinity);
    expect(swaySteel(b, t, [{ n: 9000, strong: 10, weak: 0 }], 25, 420)).toBeNull();
    expect(swaySteel(b, t, [{ n: 300, strong: 900, weak: 0 }], 25, 420)).toBeNull();
  });
  it("the cases left out never decide", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const cases: SwayCase[] = Array.from({ length: 60 }, () => ({ n: 1200 * rnd(), strong: 200 * rnd(), weak: 60 * rnd() })), few = deciding(cases);
    expect(few.length).toBeLessThan(cases.length);
    const worst = (q: SwayCase[]) => Math.max(...q.map((c) => swayUse(b, t, as, c, 25, 420)));
    expect(worst(few)).toBeCloseTo(worst(cases), 2);
  });
});
