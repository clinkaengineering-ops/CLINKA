import { describe, expect, it } from "vitest";
import { designRetainingWall } from "./basement";
import { designStructure } from "./design";
import { barSchedule } from "./bbs";
import { columnLevels } from "./levels";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";

const inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 3 };

describe("basement", () => {
  it("retaining wall by hand: earth triangle + surcharge, fixed at the raft, held at the top", () => {
    const w = designRetainingWall({ height: 3000, groundLive: 4, water: false }, inputs, 40);
    // p = 1.6 × 0.5 × 18 × 3 = 43.2 ; q = 1.6 × 0.5 × 10 = 8
    expect(w.pBase).toBeCloseTo(43.2, 1);
    expect(w.qSur).toBeCloseTo(8, 1);
    expect(w.mBase).toBeCloseTo((43.2 * 9) / 15 + (8 * 9) / 8, 1); // 34.9
    expect(w.vBase).toBeCloseTo(0.4 * 43.2 * 3 + (5 * 8 * 3) / 8, 1); // 66.8
    expect(w.t).toBeGreaterThanOrEqual(250);
    expect(w.ok).toBe(true);
    expect(w.outside.area).toBeGreaterThan(w.inside.area); // the base (earth face) moment is the larger
  });

  it("high water: submerged soil + full water pressure, a thicker or more reinforced wall", () => {
    const dry = designRetainingWall({ height: 3500, groundLive: 4, water: false }, inputs, 40);
    const wet = designRetainingWall({ height: 3500, groundLive: 4, water: true }, inputs, 40);
    expect(wet.pBase).toBeCloseTo(1.6 * (0.5 * 8 * 3.5 + 10 * 3.5), 1);
    expect(wet.pBase).toBeGreaterThan(dry.pBase);
    expect(wet.t * wet.outside.area).toBeGreaterThan(dry.t * dry.outside.area);
  });

  it("the building with a basement: one more floor on the columns, walls and slab in the schedule, balance passes", () => {
    const d = parseDxf(sampleVillaDxf());
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    const plain = designStructure(layout, inputs);
    const bin = { ...inputs, basement: { height: 3000, groundLive: 5, water: false } };
    const r = designStructure(layout, bin);
    expect(r.basement).toBeDefined();
    const c0 = plain.columns[0], c1 = r.columns.find((c) => c.id === c0.id)!;
    expect(c1.pu).toBeGreaterThan(c0.pu + 1.1 * (r.basement!.columnLoads[c0.id] ?? 0) * 0.9);
    expect(r.validation!.items.find((i) => i.id === "load-balance")!.status).toBe("pass");
    const s = barSchedule(layout, r, bin, columnLevels(layout, r, bin));
    expect(s.rows.some((k) => k.element === "wall")).toBe(true);
    expect(s.rows.some((k) => k.mark.startsWith("BS-"))).toBe(true);
  });
});
