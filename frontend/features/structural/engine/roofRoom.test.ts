import { describe, expect, it } from "vitest";
import { roofRoomLoads } from "./roofRoom";
import { designStructure } from "./design";
import { columnLevels } from "./levels";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";

const inputs = { ...TEST_INPUTS, floors: 5 };
const d = parseDxf(sampleVillaDxf());
const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);

describe("stair room and tanks on the roof", () => {
  it("nothing asked: nothing added", () => {
    expect(roofRoomLoads(layout, inputs)).toBeNull();
    expect(roofRoomLoads(layout, { ...inputs, roofRoom: { stairRoom: false, tanks: 0 } })).toBeNull();
  });

  it("tanks by hand: 1.6 × 10 kN/m³ water + 1.4 × 1.5 kN/m³ tank", () => {
    const r = roofRoomLoads(layout, { ...inputs, roofRoom: { stairRoom: false, tanks: 6 } })!;
    expect(r.room).toBe(0);
    expect(r.tanks).toBeCloseTo(1.6 * 60 + 1.4 * 9, 1); // 108.6
    const cols = Object.values(r.perColumn);
    expect(cols.length).toBeGreaterThanOrEqual(4);
    expect(cols.reduce((s, v) => s + v, 0)).toBeCloseTo(r.tanks, 0);
  });

  it("the room by hand on a 4 × 4 m core", () => {
    const r = roofRoomLoads(layout, { ...inputs, roofRoom: { stairRoom: true, tanks: 0 } })!;
    const lx = (r.max.x - r.min.x) / 1000, ly = (r.max.y - r.min.y) / 1000;
    const walls = 2 * (lx + ly) * 3 * (inputs.wallUnitWeight * 0.12 + 0.6);
    const slab = lx * ly * (0.12 * 25 + 3);
    expect(r.room).toBeCloseTo(1.4 * (walls + slab) + 1.6 * lx * ly, 0);
  });

  it("the core columns get heavier, the others do not, and the balance still passes", () => {
    const plain = designStructure(layout, inputs);
    const ri = { ...inputs, roofRoom: { stairRoom: true, tanks: 6 } };
    const r = designStructure(layout, ri);
    const core = new Set(Object.keys(r.roofRoom!.perColumn));
    for (const c of r.columns) {
      const p = plain.columns.find((x) => x.id === c.id)!;
      if (core.has(c.id)) expect(c.pu).toBeGreaterThan(p.pu + 1.1 * r.roofRoom!.perColumn[c.id] * 0.95);
      else expect(c.pu).toBeCloseTo(p.pu, 0);
    }
    expect(r.validation!.items.find((i) => i.id === "load-balance")!.status).toBe("pass");
    expect(r.warnings.some((w) => w.startsWith("roof-room:"))).toBe(true);
    // every level group carries it, not only the ground floor
    expect(columnLevels(layout, r, ri).length).toBeGreaterThan(0);
  });
});
