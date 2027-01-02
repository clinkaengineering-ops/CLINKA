import { describe, expect, it } from "vitest";
import { designTransferBeams } from "./transferBeams";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { traceDesign } from "./codes/trace";
import { TEST_INPUTS } from "./testInputs";
import type { Segment, Wall } from "./types";

describe("the transfer beam under a planted column", () => {
  const inputs = { ...TEST_INPUTS, floors: 4 };
  const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
  // a hall 12 × 8 m on three bays: columns along y = 0 at x = 0, 4, 8, 12
  const walls = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
  const edges: Segment[] = walls.map((w) => ({ a: w.a, b: w.b, layer: "WALL" }));
  const L = proposeLayout(walls, [], inputs, { edges });
  const r = designStructure(L, inputs);
  const at = (x: number, y: number) => L.columns.find((c) => c.at.x === x && c.at.y === y)!;
  const mid = at(4000, 0), corner = at(0, 0);

  it("spans between the nearest columns that go down, the shorter way, under the column's load", () => {
    const [tb] = designTransferBeams(L, r, inputs, [{ id: mid.id, share: 0.75 }]);
    expect(tb.ok).toBe(true);
    expect(tb.cantilever).toBe(false);
    expect(tb.axis).toBe("X"); // 8 m along the façade, against the full depth the other way
    expect(tb.supports).toEqual([corner.id, at(8000, 0).id]);
    expect(tb.span).toBe(8000);
    expect(tb.at).toBe(4000);
    const col = r.columns.find((c) => c.id === mid.id)!;
    expect(tb.P).toBe(Math.round(col.pu * 0.75));
    // statics, by hand: M = w L² / 8 + P a b / L,  V = w L / 2 + P / 2
    expect(tb.mu).toBeCloseTo((tb.wu * 64) / 8 + (tb.P * 4 * 4) / 8, -1);
    expect(tb.vu).toBeCloseTo((tb.wu * 8) / 2 + tb.P / 2, -1);
    expect(tb.h).toBeGreaterThanOrEqual(800); // a tenth of the span at least
    expect(tb.b0).toBeGreaterThanOrEqual(300);
    expect(tb.bottom.area).toBeGreaterThan(tb.top.area); // sagging: the main bars below
  });

  it("a heavier share asks for a deeper beam or more steel", () => {
    const light = designTransferBeams(L, r, inputs, [{ id: mid.id, share: 0.25 }])[0], heavy = designTransferBeams(L, r, inputs, [{ id: mid.id, share: 1 }])[0];
    expect(heavy.P).toBeGreaterThan(light.P);
    expect(heavy.h * heavy.bottom.area).toBeGreaterThan(light.h * light.bottom.area);
  });

  it("with a continuing column on one side only it is a cantilever, said to be, with its main bars on top", () => {
    // the corner column planted, and its neighbour along the other axis planted too: one support left on each axis at most
    const up = L.columns.filter((c) => c.xi === corner.xi && c.id !== corner.id).map((c) => ({ id: c.id, share: 0.5 }));
    const tb = designTransferBeams(L, r, inputs, [{ id: corner.id, share: 0.5 }, ...up])[0];
    expect(tb.column).toBe(corner.id);
    expect(tb.cantilever).toBe(true);
    expect(tb.supports.filter(Boolean)).toHaveLength(1);
    expect(tb.mu).toBeCloseTo(tb.P * (tb.span / 1000) + (tb.wu * (tb.span / 1000) ** 2) / 2, -1);
    expect(tb.top.area).toBeGreaterThan(tb.bottom.area);
  });

  it("a short heavy one is flagged deep: a strut and tie, not a beam", () => {
    const tb = designTransferBeams(L, r, inputs, [{ id: mid.id, share: 1 }])[0];
    expect(tb.deep).toBe(tb.span / tb.h < 4);
  });

  it("P-396: one that nothing carries is written with its reason and its load, not as a shear stress of 0", () => {
    const none = designTransferBeams(L, r, inputs, L.columns.map((c) => ({ id: c.id, share: 0.5 })));
    const said = traceDesign({ ...r, transfers: [none[0], { ...none[1], why: "too-heavy", span: 13695 }] }, inputs).filter((x) => x.subject.en.startsWith("transfer beam "));
    expect(said).toHaveLength(2);
    expect(said[0].subject.en).toContain("no column under it to rest on");
    expect(said[1].subject.en).toContain("no depth up to 2.50 m carries it over 13.7 m");
    said.forEach((x, k) => expect(x.check).toEqual({ demand: none[k].P, capacity: 0, unit: "kN", ok: false }));
  });

  it("no column to carry it to: said, never sized", () => {
    const all = L.columns.map((c) => ({ id: c.id, share: 0.5 }));
    const tbs = designTransferBeams(L, r, inputs, all);
    expect(tbs.every((t) => !t.ok && t.why === "no-support")).toBe(true);
  });

  it("the design carries them and warns; a design with no planted column is as before", () => {
    const d = designStructure(L, inputs, { planted: [{ id: mid.id, share: 0.75 }] });
    expect(d.transfers).toHaveLength(1);
    expect(d.warnings).toContain(`transfer-beams:${mid.id}`);
    expect(r.transfers).toBeUndefined();
    // the column itself is designed for the whole height, on the safe side; from the 3-D analysis its beam's end can ask more of it, never less
    const own = (q: typeof r) => q.columns.find((c) => c.id === mid.id)!;
    expect(own(d).b).toBe(own(r).b);
    expect(own(d).t).toBeGreaterThanOrEqual(own(r).t);
    const simple = { ...inputs, columnsFromModel: false }, was = [designStructure(L, simple, { planted: [{ id: mid.id, share: 0.75 }] }), designStructure(L, simple)].map(own);
    expect([was[0].b, was[0].t]).toEqual([was[1].b, was[1].t]);
    expect(own(d).pu).toBeGreaterThanOrEqual(own(r).pu);
  });
});
