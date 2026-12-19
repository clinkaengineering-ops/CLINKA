import { describe, expect, it } from "vitest";
import { checkUplift, designRetainingWall } from "./basement";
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

  describe("water uplift", () => {
    const d = parseDxf(sampleVillaDxf());
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    const wall = designRetainingWall({ height: 3000, groundLive: 2, water: true }, inputs, 40);

    it("no water table: no check", () => {
      expect(checkUplift({ height: 3000, groundLive: 2, water: false }, inputs, layout, { floors: 100, wall })).toBeNull();
    });

    it("by hand: weight against water, the floor thickened just enough", () => {
      const u = checkUplift({ height: 3000, groundLive: 2, water: true }, inputs, layout, { floors: 0, wall })!;
      // with no storeys above, only walls + floor + finishes hold it down
      expect(u.uplift).toBeCloseTo(10 * u.head * u.area, -1);
      expect(u.head).toBeCloseTo(3 + u.floorT / 1000, 2);
      if (u.ok) expect(u.weight).toBeGreaterThanOrEqual(1.1 * u.uplift - 1);
      // 50 mm thinner would float (unless it is at the least thickness)
      if (u.ok && u.floorT > 300) {
        const t = (u.floorT - 50) / 1000;
        const w = u.weight - 25 * u.area * 0.05, U = 10 * (3 + t) * u.area;
        expect(w).toBeLessThan(1.1 * U);
      }
    });

    it("a heavy building needs only the least floor; a light one a thicker floor", () => {
      const heavy = checkUplift({ height: 3000, groundLive: 2, water: true }, inputs, layout, { floors: 2000, wall })!;
      const light = checkUplift({ height: 3000, groundLive: 2, water: true }, inputs, layout, { floors: 0, wall })!;
      expect(heavy.ok).toBe(true);
      expect(heavy.floorT).toBeLessThan(light.floorT + 1);
      expect(heavy.fs).toBeGreaterThan(light.fs);
      // net pressure on the floor: 1.6 × 10 × head − 0.9 × 25 × t
      expect(heavy.wNet).toBeCloseTo(1.6 * 10 * heavy.head - 0.9 * 25 * (heavy.floorT / 1000), 0);
    });

    it("a very deep basement under a light building: anchors, not a 2 m floor", () => {
      const deep = checkUplift({ height: 9000, groundLive: 2, water: true }, inputs, layout, { floors: 0, wall })!;
      expect(deep.needsAnchors).toBe(true);
      expect(deep.ok).toBe(false);
    });

    it("runs inside the design with a warning", () => {
      const r = designStructure(layout, { ...inputs, basement: { height: 3000, groundLive: 2, water: true } });
      expect(r.basement!.uplift).toBeDefined();
      expect(r.warnings.some((w) => w.startsWith("uplift-"))).toBe(true);
    });
  });
});
