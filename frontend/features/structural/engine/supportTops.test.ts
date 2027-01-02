// DL-06: the top bars over a support are one bar, on the sheets and in the bar schedule alike.
import { describe, expect, it } from "vitest";
import { barSchedule } from "./bbs";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Wall } from "./types";

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const make = (X: number[], Y: number[]) => {
  const walls = [...X.map((x) => wall(x, 0, x, Y[Y.length - 1])), ...Y.map((y) => wall(0, y, X[X.length - 1], y))];
  const inputs = { ...TEST_INPUTS, system: "solid", floors: 4, soilBearing: 200 } as DesignInputs, layout = proposeLayout(walls, [], inputs), design = designStructure(layout, inputs);
  const set = buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" });
  const rows = barSchedule(layout, design, inputs, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft }).rows;
  return { layout, design, set, rows };
};
const texts = (s: { items: { k: string; en?: string }[] }) => s.items.flatMap((i) => (i.k === "text" ? [i.en ?? ""] : []));

describe.each([["equal bays", [0, 5000, 10000, 15000, 20000], [0, 5000, 10000, 15000]], ["unequal bays", [0, 3000, 8000, 12000, 15000], [0, 4000, 9000, 12000]]] as [string, number[], number[]][])("%s", (_, X, Y) => {
  const b = make(X, Y), floor = b.rows.filter((r) => !r.mark.includes("-"));

  it("every inner support of a beam has one set of bars in the schedule, from one span into the other", () => {
    const over = floor.filter((r) => r.element === "beam" && r.bar === "top").flatMap((r) => (r.over ?? []).map((o) => ({ o, r })));
    const inner = b.layout.beams.filter((q) => q.contEnd && b.design.beams.some((d) => d.id === q.id));
    expect(over.map((q) => q.o[0]).sort()).toEqual(inner.map((q) => q.id).sort());
    for (const { o, r } of over) {
      const [p, n] = o.map((id) => b.design.beams.find((d) => d.id === id)!);
      // a quarter of the larger span each side of the support, and the support itself: by hand
      expect(r.length * 1000).toBeGreaterThanOrEqual(2 * (Math.max(p.length, n.length) / 4) + 250);
      expect(r.length * 1000).toBeLessThanOrEqual(2 * (Math.max(p.length, n.length) / 4) + 1500);
      expect(r.perMember * r.dia ** 2).toBeGreaterThanOrEqual(Math.max(p.top.count * p.top.dia ** 2, n.top.count * n.top.dia ** 2));
    }
  });

  it("the outer ends keep their own bars, once each", () => {
    const own = floor.filter((r) => r.element === "beam" && r.bar === "top" && !r.over && r.run).reduce((s, r) => s + r.members, 0);
    expect(own).toBe(b.layout.beams.filter((q) => b.design.beams.some((d) => d.id === q.id)).reduce((s, q) => s + (q.contStart ? 0 : 1) + (q.contEnd ? 0 : 1), 0));
  });

  it("every length written over a support on the beam sheets is that of its row", () => {
    let met = 0;
    for (const s of b.set.sheets.filter((q) => q.title.en.startsWith("BEAMS DETAILS"))) for (const t of texts(s)) {
      if (!/^\d+Φ\d+.* L=/.test(t)) continue;
      // one number, no more: the row of this floor
      const m = /^(\d+)Φ(\d+)(?: \(\d+ layers\))? L=([\d.]+) \[(\d+)\]$/.exec(t)!;
      expect(m, t).not.toBeNull();
      met++;
      const r = b.rows.find((q) => q.no === Number(m[4]))!;
      expect(r.mark.startsWith("R-"), t).toBe(s.title.en.includes("ROOF"));
      expect([r.bar, r.perMember, r.dia, r.length.toFixed(2)], t).toEqual(["top", Number(m[1]), Number(m[2]), m[3]]);
    }
    expect(met).toBeGreaterThan(3);
  });

  it("every top bar the slab sheet draws over a beam is a row of the schedule, with the hooks added", () => {
    const sheet = b.set.sheets.find((s) => texts(s).some((t) => t.includes("TOP EXTRA")))!, cuts = floor.filter((r) => r.element === "slab" && r.bar === "top-edges").map((r) => `${r.dia}|${(r.length - (20 * r.dia) / 1000).toFixed(2)}`);
    const drawn = texts(sheet).flatMap((t) => { const m = /Φ(\d+).* TOP EXTRA L=([\d.]+)/.exec(t); return m ? [`${m[1]}|${m[2]}`] : []; });
    expect(drawn.length).toBeGreaterThan(5);
    for (const d of drawn) expect(cuts).toContain(d);
    // and each beam between two slabs once: as many metres of support in the schedule as on the plan
    const pairs = b.layout.slabs.flatMap((p) => b.layout.slabs.filter((q) => q !== p && ((q.min.x === p.max.x && q.min.y === p.min.y) || (q.min.y === p.max.y && q.min.x === p.min.x))));
    expect(floor.filter((r) => r.element === "slab" && r.bar === "top-edges")).toHaveLength(pairs.length);
  });
});
