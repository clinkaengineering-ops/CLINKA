// Bars that must stop where there is no concrete, and the side bars of every deep beam.
import { describe, expect, it } from "vitest";
import { barSchedule } from "./bbs";
import { sideBarsOf } from "./beamDetailing";
import { designBalconies, freeBehind } from "./cantilevers";
import { designStructure } from "./design";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { Cantilever, DesignInputs, Layout, SlabDesign, Wall } from "./types";

const INPUTS: DesignInputs = { ...TEST_INPUTS, floors: 2 };
// a balcony on the west side, 5 m long, a slab of 9 × 5 m behind it with a stair 4 m in
const K = { id: "K1", beamId: "B1", side: "-X", projection: 1400, length: 5000, min: { x: -1400, y: 0 }, max: { x: 0, y: 5000 } } as unknown as Cantilever;
const floor = (more: object) => ({ slabs: [{ id: "S1", min: { x: 0, y: 0 }, max: { x: 9000, y: 5000 } }], cantilevers: [K], beams: [], ...more }) as unknown as Layout;
const stair = (y0: number, y1: number) => ({ stairs: [{ id: "ST1", min: { x: 4000, y: y0 }, max: { x: 7000, y: y1 }, flights: [] }] });

describe("a balcony's top bars", () => {
  it("P-264: a balcony's top bars stop at the stair behind it", () => {
    expect(freeBehind(K, floor(stair(0, 5000)), 9000)).toMatchObject({ depth: 4000 });
    // beside a stair that takes a part of the length they run on
    const beside = freeBehind(K, floor(stair(0, 3200)), 9000)!;
    expect(beside.depth).toBe(9000);
    expect(beside.at).toBeGreaterThan(3200);
    // a duct is trimmed by bars, a beam stops them
    expect(freeBehind(K, floor({ openings: [{ at: { x: 2000, y: 2500 }, w: 400, h: 500, kind: "well" }] }), 9000)!.depth).toBe(9000);
    expect(freeBehind(K, floor({ freeBeams: [{ uid: "a", a: { x: 5000, y: 0 }, b: { x: 5000, y: 5000 } }] }), 9000)!.depth).toBe(5000);
    const rib = { id: "S1", thickness: 300, rib: {} } as unknown as SlabDesign;
    expect(designBalconies(floor(stair(0, 5000)), [rib], 300, INPUTS)[0].anchorBack).toBe(4000);
    expect(designBalconies(floor({}), [rib], 300, INPUTS)[0].anchorBack).toBe(9000);
  });
});

describe("side bars", () => {
  const H = (y: number, x0: number, x1: number): Wall => ({ orientation: "H", a: { x: x0, y }, b: { x: x1, y }, thickness: 250 }) as Wall;
  const V = (x: number, y0: number, y1: number): Wall => ({ orientation: "V", a: { x, y: y0 }, b: { x, y: y1 }, thickness: 250 }) as Wall;
  it("P-265: a deep beam off the axes has its side bars in the bar schedule", () => {
    const l = proposeLayout([H(0, 0, 10000), H(5000, 0, 10000), V(0, 0, 5000), V(5000, 0, 5000), V(10000, 0, 5000)], [], INPUTS, { archColumns: [0, 5000, 10000].flatMap((x) => [0, 5000].map((y) => ({ at: { x, y }, w: 300, h: 300 }))), freeBeams: [{ uid: "f1", a: { x: 0, y: 2500 }, b: { x: 5000, y: 2500 }, depth: 850, width: 300 }] });
    const d = designStructure(l, INPUTS), b = d.slopedBeams![0], rows = barSchedule(l, d, INPUTS, []).rows.filter((r) => r.mark === b.id && r.bar === "side");
    expect(b.h).toBe(850);
    expect(rows).toHaveLength(1);
    expect(rows[0].perMember).toBe(sideBarsOf(850)!.count);
  });
});