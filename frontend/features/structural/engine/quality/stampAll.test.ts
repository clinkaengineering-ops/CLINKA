// The stamp knows of every element that has a design of its own, and not only of the grid's slabs, beams and columns:
// sixteen sheets once said "checks passed" over a beam with 28 % of the strength it needs (audit of January 2027).
import { describe, expect, it } from "vitest";
import { checkStatus } from "../checkStatus";
import { designStructure } from "../design";
import { buildDrawingSet } from "../drawings";
import { proposeLayout } from "../layout";
import { designMinaret } from "../special/minaret";
import { TEST_INPUTS } from "../testInputs";
import type { DesignInputs, DesignResult, Segment, Wall } from "../types";
import { independentChecks, pressureWithUplift } from "./independent";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
const walls = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const edges: Segment[] = walls.map((w) => ({ a: w.a, b: w.b, layer: "WALL" }));
const make = (more: Partial<DesignInputs>) => {
  const inputs = { ...TEST_INPUTS, floors: 3, ...more } as DesignInputs, layout = proposeLayout(walls, [], inputs, { edges }), design = designStructure(layout, inputs);
  return { inputs, layout, design, set: buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" }) };
};
const plain = make({});
const checkOf = (id: string, more: object = {}, inputs = plain.inputs) =>
  independentChecks({ layout: plain.layout, set: plain.set, inputs, design: { ...plain.design, ...more } as DesignResult }).find((c) => c.id === id)!;

describe("an element outside the grid that is not strong enough is on the stamp", () => {
  it("a roof truss past its strength: FAILED on every sheet, and named", () => {
    const m = make({ special: { truss: { span: 40, depth: 1.5, spacing: 8, dead: 1, live: 1.5 } } });
    expect(m.design.special!.truss!.ok).toBe(false);
    expect(checkStatus(m.design).status).toBe("fail");
    for (const s of m.set.sheets) expect(s.items.some((i) => i.k === "text" && /AUTOMATED CHECKS: .*FAILED/.test(i.en)), s.no).toBe(true);
    expect(independentChecks({ ...m }).find((c) => c.id === "ds-apart")!.elements).toEqual(["truss"]);
  });

  it("each kind of element, on this floor or another, and only what is built", () => {
    const weak = { ok: false }, named = (more: object) => checkOf("ds-apart", more).elements;
    expect(named({ slopedBeams: [{ id: "SB1", ...weak }] })).toEqual(["SB1"]);
    expect(named({ otherFloors: [{ count: 1, slopedBeams: [{ id: "SB1", ...weak }] }, { count: 0, slopedBeams: [{ id: "SB2", ...weak }] }] })).toEqual(["F1-SB1"]);
    expect(named({ transfers: [{ id: "T1", below: 1, ...weak }] })).toEqual(["transfer T1"]);
    expect(named({ floorStairs: [{ design: { id: "ST2", ...weak } }] })).toEqual(["stair ST2"]);
    const site = { walls: [weak], ramp: weak, bridges: [{ mark: "E1", ok: true, beam: { mark: "EB1", ...weak } }], pool: { ok: true, beams: [{ mark: "PB1", ...weak }] } };
    expect(named({ site })).toEqual(["boundary wall 1", "ramp", "entrance beam EB1", "pool beam PB1"]);
    expect(checkOf("ds-apart", { slopedBeams: [{ id: "SB1", ok: true }] })).toBeUndefined(); // nothing to say
  });
});

describe("a minaret's foundation the soil cannot hold is not called sound", () => {
  it("pressure by hand: P = 900 kN and M = 900 kN·m on 3 × 3 m", () => {
    // P/A = 100 and 6M/B³ = 200: +300 and −100. e = 1.0 m is past B/6, so 3(1.5 − 1.0) = 1.5 m touches, with 2·900/(3·1.5) = 400
    const f = pressureWithUplift({ B: 3, qmax: 300, qmin: -100 });
    expect(f.q).toBeCloseTo(400, 6);
    expect(f.touching).toBeCloseTo(0.5, 6);
    expect(pressureWithUplift({ B: 3, qmax: 150, qmin: 50 })).toEqual({ q: 150, touching: 1 });
    expect(pressureWithUplift({ B: 3, qmax: 500, qmin: -300 }).q).toBe(Infinity); // the load falls outside it
  });

  it("a light one under a strong earthquake fails, whatever its own design says", () => {
    const inputs = { ...plain.inputs, soilBearing: 200 };
    const minaret = designMinaret({ height: 30, diameter: 3000, wall: 250, topWeight: 100, windSpeed: 30, cs: 0.3, soilBearing: 200, fcu: inputs.fcu, fy: inputs.fy });
    const c = checkOf("ds-minaret-base", { special: { minaret } }, inputs);
    expect(c.verdict, c.detail).toBe("fail");
  });
});

it("with a basement, the stamp is not 'passed' while its columns are not held against the earthquake", () => {
  expect(checkOf("an-basement-columns", { basement: {} }).verdict).toBe("review");
  expect(checkOf("an-basement-columns")).toBeUndefined();
});
