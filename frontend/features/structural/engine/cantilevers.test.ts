import { describe, expect, it } from "vitest";
import type { Layout, ParsedDrawing, Segment } from "./types";
import { cantileverBeamLoads, designCantilever, findCantilevers } from "./cantilevers";
import { designBeams } from "./design";
import { TEST_INPUTS } from "./testInputs";

// one bay 6 m × 5 m, building inside; the outer beam on the top (y = 5000) faces +Y
function bay(): Layout {
  const x = [{ id: "A", axis: "X" as const, pos: 0 }, { id: "B", axis: "X" as const, pos: 6000 }];
  const y = [{ id: "1", axis: "Y" as const, pos: 0 }, { id: "2", axis: "Y" as const, pos: 5000 }];
  const columns = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => ({ id: `C${i}${j}`, xi: i, yi: j, at: { x: x[i].pos, y: y[j].pos }, inRoom: false }));
  const beam = (id: string, axis: "X" | "Y", line: number, a: { x: number; y: number }, b: { x: number; y: number }, length: number) =>
    ({ id, a, b, axis, line, from: 0, to: 1, length, carriesWall: false, wallThickness: 0, contStart: false, contEnd: false });
  return {
    grid: { x, y }, inside: [[true]], columns,
    beams: [
      beam("BX0", "X", 0, { x: 0, y: 0 }, { x: 6000, y: 0 }, 6000), beam("BX1", "X", 1, { x: 0, y: 5000 }, { x: 6000, y: 5000 }, 6000),
      beam("BY0", "Y", 0, { x: 0, y: 0 }, { x: 0, y: 5000 }, 5000), beam("BY1", "Y", 1, { x: 6000, y: 0 }, { x: 6000, y: 5000 }, 5000),
    ],
    slabs: [{ id: "S1", xi: 0, yi: 0, xi2: 1, yi2: 1, min: { x: 0, y: 0 }, max: { x: 6000, y: 5000 }, cont: { left: false, right: false, bottom: false, top: false } }],
    warnings: [],
  };
}
const drawing = (segments: Segment[]): ParsedDrawing => ({
  segments, arcs: [], texts: [], layers: ["2"], unitScale: 1, unitSource: "header", bounds: { min: { x: -1000, y: -1000 }, max: { x: 8000, y: 8000 } },
});
const seg = (ax: number, ay: number, bx: number, by: number): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, layer: "2" });
const inputs = { ...TEST_INPUTS, floors: 4 };

describe("balconies (cantilever slabs)", () => {
  it("a square balcony: parapet 1.5 m out with two returns", () => {
    const k = findCantilevers(drawing([seg(1500, 6500, 4500, 6500), seg(1500, 5100, 1500, 6500), seg(4500, 5100, 4500, 6500)]), bay());
    expect(k).toHaveLength(1);
    expect(k[0]).toMatchObject({ beamId: "BX1", side: "+Y", projection: 1500, length: 3000 });
  });

  it("a bay balcony with 45° returns", () => {
    const k = findCantilevers(drawing([seg(2000, 6000, 4000, 6000), seg(2000, 6000, 1000, 5050), seg(4000, 6000, 5000, 5050)]), bay());
    expect(k).toHaveLength(1);
    expect(k[0].projection).toBe(1000);
  });

  it("an outer wall running past the façade is the building, not a balcony; no returns, no balcony", () => {
    // the 'parapet' 1 m out with returns running down the whole building
    expect(findCantilevers(drawing([seg(0, 6000, 6000, 6000), seg(0, 6000, 0, -500), seg(6000, 6000, 6000, -500)]), bay())).toHaveLength(0);
    expect(findCantilevers(drawing([seg(1500, 6500, 4500, 6500)]), bay())).toHaveLength(0);
  });

  it("design by hand and its load on the beam", () => {
    const lay = bay();
    lay.cantilevers = findCantilevers(drawing([seg(1500, 6500, 4500, 6500), seg(1500, 5100, 1500, 6500), seg(4500, 5100, 4500, 6500)]), lay);
    const c = designCantilever(lay.cantilevers[0], 140, inputs);
    expect(c.t).toBe(150); // 1500 / 10
    const wu = 1.4 * (0.15 * 25 + inputs.floorCover) + 1.6 * Math.max(inputs.liveLoad, 3);
    const P = 1.4 * 0.12 * 1.0 * inputs.wallUnitWeight;
    expect(c.mu).toBeCloseTo((wu * 1.5 * 1.5) / 2 + P * 1.5, 0);
    expect(c.beamLoad).toBeCloseTo(wu * 1.5 + P, 1);
    expect(c.anchorBack).toBe(2250);
    // the beam it hangs from carries its share (3 m of 6 m): the total the columns get
    const loads = cantileverBeamLoads(lay, 140, inputs);
    expect(loads.get("BX1")).toBeCloseTo(c.beamLoad * 0.5, 2);
    const plain = designBeams({ ...lay, cantilevers: [] }, 140, inputs).find((b) => b.id === "BX1")!;
    const loaded = designBeams(lay, 140, inputs).find((b) => b.id === "BX1")!;
    // The beam itself is designed for the 3 m where they stand, in the middle of the 6 m: M = w c (2L − c) / 8 = 0.75 of
    // the moment of a full one. (This line used to expect the average, 0.5: 33 % short at mid-span — P-185.)
    const deeper = 1.4 * 25 * (loaded.b * loaded.h - plain.b * plain.h) / 1e6;
    expect(loaded.wu - plain.wu - deeper).toBeCloseTo(c.beamLoad * 0.75, 1);
  });
});
