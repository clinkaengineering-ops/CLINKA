import { describe, expect, it } from "vitest";
import { proposeLayout } from "../layout";
import { applySlabEdges } from "../slabEdges";
import { designStructure } from "../design";
import { TEST_INPUTS } from "../testInputs";
import type { Pt, Segment, Wall } from "../types";
import type { OffAxisWall } from "../unread";

describe("every check of the design leaves a calculation record tied to its rule", () => {
  const inputs = { ...TEST_INPUTS, floors: 4 };
  const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
  const seg = (w: { a: Pt; b: Pt }): Segment => ({ a: w.a, b: w.b, layer: "WALL" });
  // a hall 12 × 8 m whose lower right corner a sloped wall cuts: a slab that is not a rectangle
  const walls = [wall(0, 0, 8000, 0), wall(12000, 3000, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
  const sloped = { a: { x: 8000, y: 0 }, b: { x: 12000, y: 3000 }, thickness: 250 } as OffAxisWall;
  const edges = [...walls.map(seg), seg(sloped)];
  const L = applySlabEdges(proposeLayout(walls, [], inputs, { edges, offAxisWalls: [sloped] }), [sloped], edges, inputs);
  const planted = L.columns.find((c) => c.at.x === 4000 && c.at.y === 8000)!;
  const r = designStructure(L, inputs, { planted: [{ id: planted.id, share: 0.5 }] });
  const of = (part: string) => r.records!.filter((x) => x.rule.includes(part));

  it("beams in bending: the moment against what the bars given can carry", () => {
    const recs = of("flexure");
    expect(recs.length).toBeGreaterThan(0);
    for (const x of recs) {
      expect(x.check!.unit).toBe("M / capacity");
      expect(x.check!.ok).toBe(true);
      expect(x.check!.demand).toBeLessThanOrEqual(1.02);
      expect(Number(x.output["capacity M+"])).toBeGreaterThan(0);
    }
  });

  it("a slab designed from its plate analysis: its moments, its bars' capacity, the analysis' equilibrium", () => {
    const recs = of("analysis.plate");
    // on every floor of the building: the floor slabs, and the roof's own
    expect(recs).toHaveLength([...r.slabs, ...(r.roof?.slabs ?? [])].filter((s) => s.plate).length);
    expect(recs.length).toBeGreaterThan(0);
    expect(recs[0].inputs["reactions/load"]).toBeCloseTo(1, 2);
    expect(recs[0].check!.ok).toBe(true);
    expect(recs[0].check!.demand).toBeLessThanOrEqual(1.02);
  });

  it("the 3-D analysis: equilibrium of every pattern and storey, and the second-order check by the code's rule", () => {
    const eq = of("analysis.equilibrium")[0];
    expect(eq.check!.ok).toBe(true);
    expect(Object.keys(eq.output).some((k) => k.startsWith("EQX"))).toBe(true);
    const so = of("secondOrder")[0];
    expect(so.check!.unit).toBe("θ");
    expect(String(so.output["applied to the design"])).toMatch(/^(yes: × [\d.]+ along X, × [\d.]+ along Y|not needed)$/); // applied, and said
    expect(Number(so.inputs["P kN"])).toBeGreaterThan(0);
  });

  it("the transfer beam under a planted column, and the lap length the sheets use", () => {
    const tb = of("beams.transfer");
    expect(tb).toHaveLength(1);
    expect(tb[0].subject.en).toContain(planted.id);
    expect(Number(tb[0].inputs["P kN"])).toBeGreaterThan(0);
    const lap = of("lap")[0];
    expect(Number(lap.output["length (Φ)"])).toBeGreaterThanOrEqual(30);
  });

  it("no record fails on a sound design, and every record names a rule", () => {
    expect(r.records!.every((x) => typeof x.rule === "string" && x.rule.length > 3)).toBe(true);
    // (a column of it stands on a beam: the code's simple earthquake method is not for it, and it is told so)
    expect(r.lateral!.reasons).toContain("planted");
    expect(r.records!.filter((x) => x.check && !x.check.ok).map((x) => `${x.rule} ${x.subject.en}`)).toEqual(["ECP201.seismic.staticLimits building"]);
  });
});
