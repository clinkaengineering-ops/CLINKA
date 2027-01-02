// DL-13, 14, 21: the quantities are of the building as it is drawn — every figure here is measured again by another way.
import { describe, expect, it } from "vitest";
import { barSchedule } from "./bbs";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { PC_THICKNESS } from "./footings";
import { proposeLayout } from "./layout";
import { columnOrientation, columnRect } from "./orientation";
import { panelRuns, stretches } from "./panelRuns";
import { applySlabEdges } from "./slabEdges";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Pt, Wall } from "./types";

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const sloped = (x1: number, y1: number, x2: number, y2: number) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250 });
const make = (walls: Wall[], over: Partial<DesignInputs>, off: ReturnType<typeof sloped>[] = []) => {
  const inputs = { ...TEST_INPUTS, system: "solid", floors: 3, soilBearing: 200, ...over } as DesignInputs, edges = [...walls, ...off].map((w) => ({ a: w.a, b: w.b, layer: "WALL" })), layout = applySlabEdges(proposeLayout(walls, [], inputs, { edges, offAxisWalls: off as never }), off as never, edges, inputs), design = designStructure(layout, inputs);
  const set = buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" });
  return { layout, design, set, inputs, walls, rows: barSchedule(layout, design, inputs, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft }).rows };
};
const X = [0, 5000, 10000], Y = [0, 4000, 8000], plain = [...X.map((x) => wall(x, 0, x, 8000)), ...Y.map((y) => wall(0, y, 10000, y))];
const shoelace = (p: Pt[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;

describe("bars of a panel that is not a rectangle", () => {
  it("a triangle takes half the bars' length of the rectangle round it", () => {
    const t: Pt[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 0, y: 4000 }];
    expect(stretches(t, "x", 1000)).toEqual([3000]);
    const total = panelRuns(t, "x", 200).reduce((s, r) => s + r.count * r.run, 0) / 1000;
    // by hand: 8 m² at 5 bars a metre = 40 m; lengths are rounded up to 20 cm, the last corner has none
    expect(total).toBeGreaterThanOrEqual(39); expect(total).toBeLessThanOrEqual(44);
  });

  it("the bottom mesh of a slab with a cut corner is that of its own area", () => {
    const b = make([wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000), wall(0, 0, 8000, 0), wall(12000, 3000, 12000, 8000)], {}, [sloped(8000, 0, 12000, 3000)]);
    const cut = b.layout.slabs.filter((p) => p.poly); expect(cut.length).toBeGreaterThan(0);
    for (const p of cut) {
      const s = b.design.slabs.find((q) => q.id === p.id)!, own = shoelace(p.poly!) / 1e6, round = ((p.max.x - p.min.x) * (p.max.y - p.min.y)) / 1e6;
      expect(own).toBeLessThan(round * 0.95);
      const shortIsX = p.max.x - p.min.x <= p.max.y - p.min.y;
      for (const [d, m] of [[shortIsX ? "x" : "y", s.bottomShort], [shortIsX ? "y" : "x", s.bottomLong]] as const) {
        const rows = b.rows.filter((r) => r.element === "slab" && r.mark === p.id && r.bar === `bottom-${d}`), n = rows.reduce((q, r) => q + r.perMember, 0), run = rows.reduce((q, r) => q + r.perMember * r.length, 0);
        const lap = rows.reduce((q, r) => q + r.perMember * (r.length - Math.floor(r.length * 5 + 1e-6) / 5), 0);
        expect(n).toBeGreaterThan(0);
        // the steel of the area, and no more than the laps and the rounding over it
        expect(run).toBeGreaterThanOrEqual(own * m.count * 0.97);
        expect(run - n * 1.2 - lap).toBeLessThanOrEqual(own * m.count * 1.06);
      }
    }
  });
});

describe("plain concrete", () => {
  it("under pile caps it is the 10 cm blinding the sheets draw", () => {
    const b = make(plain, { foundation: "piles", pile: { diameter: 400, capacity: 400 } });
    expect(b.set.piles).toBeTruthy();
    expect(b.set.quantities.pc).toBeCloseTo(b.set.footings.reduce((s, f) => s + (f.L / 1000 + 0.2) * (f.B / 1000 + 0.2) * 0.1, 0), 0);
  });

  it("under a raft it goes as far as its line on the foundation plan", () => {
    const b = make(plain, { foundation: "raft" }), raft = b.set.raft!;
    const xs = raft.pcOutline.flatMap((e) => [e.a.x, e.b.x]), ys = raft.pcOutline.flatMap((e) => [e.a.y, e.b.y]);
    const area = ((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))) / 1e6; // (a rectangular building)
    expect(area).toBeGreaterThan(raft.area);
    expect(Math.abs(b.set.quantities.pc - area * (PC_THICKNESS / 1000))).toBeLessThan(0.06);
  });
});

describe("footings and beams", () => {
  const b = make(plain, {});

  it("a footing's bars are as many as its detail shows", () => {
    for (const f of b.set.footings) for (const [bar, m, across] of [["bottom-x", f.meshL, f.B], ["bottom-y", f.meshB, f.L]] as const) {
      const row = b.rows.find((r) => r.element === "footing" && r.mark === f.type && r.bar === bar)!;
      expect(row.perMember).toBe(Math.ceil((m.count * (across - 100)) / 1000) + 1);
    }
  });

  it("no concrete of a beam is counted in its column too", () => {
    const at = (id: string, storey: number) => b.set.levels.find((l) => l.type === b.design.columns.find((c) => c.id === id)!.type)!.levels.find((l) => l.fromFloor <= storey && storey <= l.toFloor)!;
    const t = b.design.slabs.reduce((s, q) => s + q.thickness, 0) / b.design.slabs.length;
    let all = 0, axes = 0;
    for (let storey = 1; storey <= 3; storey++) for (const d of b.design.beams) {
      const q = b.layout.beams.find((l) => l.id === d.id)!, k = q.axis === "Y" ? "y" : "x", lo = Math.min(q.a[k], q.b[k]), hi = Math.max(q.a[k], q.b[k]), o = k === "x" ? q.a.y : q.a.x;
      let inside = 0;
      for (const c of b.layout.columns) {
        const z = at(c.id, storey), r = columnRect(c, z.b, z.t, columnOrientation(c, b.walls)), [a, e, u, v] = k === "x" ? [r.minX, r.maxX, r.minY, r.maxY] : [r.minY, r.maxY, r.minX, r.maxX];
        if (o > u - 1 && o < v + 1) inside += Math.max(0, Math.min(hi, e) - Math.max(lo, a));
      }
      const section = (d.b / 1000) * (Math.max(0, d.h - t) / 1000);
      all += (section * (d.length - inside)) / 1000; axes += (section * d.length) / 1000;
    }
    const said = b.set.quantities.rows.find((r) => r.key === "beams")!.concrete;
    expect(Math.abs(said - all)).toBeLessThan(0.15);
    expect(axes - said).toBeGreaterThan(0.3);
  });
});
