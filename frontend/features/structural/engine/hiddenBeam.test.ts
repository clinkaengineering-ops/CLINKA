import { describe, expect, it } from "vitest";
import { designBeams, HIDDEN_SPAN_DEPTH } from "./design";
import type { Beam, DesignInputs, Layout } from "./types";

const inputs = { system: "hourdi", floors: 2, floorHeight: 3000, fcu: 30, fy: 360, soilBearing: 150, liveLoad: 2, floorCover: 1.5, wallUnitWeight: 12, seismicZone: 1, profile: "EG" } as unknown as DesignInputs;

/** one beam along x with a 3 m strip of slab on it */
const layoutOf = (L: number): Layout => {
  const beam = { id: "B1", axis: "X", line: 1, from: 0, to: 1, a: { x: 0, y: 3000 }, b: { x: L, y: 3000 }, length: L, contStart: false, contEnd: false, carriesWall: false, wallThickness: 0 } as unknown as Beam;
  return {
    grid: { x: [{ id: "1", pos: 0 }, { id: "2", pos: L }], y: [{ id: "A", pos: 0 }, { id: "B", pos: 3000 }] },
    inside: [[true]], columns: [], beams: [beam], warnings: [],
    slabs: [{ id: "S1", xi: 0, xi2: 1, yi: 0, yi2: 1, min: { x: 0, y: 0 }, max: { x: L, y: 3000 }, cont: {} }],
  } as unknown as Layout;
};
const one = (L: number, t: number) => designBeams(layoutOf(L), t, inputs, { hidden: () => true, wuSlab: 6 })[0];

describe("a beam kept inside the slab", () => {
  it("stays hidden at an ordinary span", () => {
    const b = one(4000, 250);
    expect(b.hidden).toBe(true);
    expect(b.h).toBe(250);
  });

  it("is dropped past the span limit, even when a wide enough one would pass the calculation", () => {
    const t = 350, L = HIDDEN_SPAN_DEPTH * t;
    expect(one(L, t).hidden).toBe(true); // the calculation itself allows it at the limit
    const b = one(L + 100, t);
    expect(b.hidden).toBe(false);
    expect(b.h).toBeGreaterThan(t);
    expect(b.notes).toContain("hidden-dropped");
  });
});
