import { describe, expect, it } from "vitest";
import { designStructure, roofLayoutOf } from "./design";
import { barSchedule } from "./bbs";
import { columnLevels } from "./levels";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { CONCRETE_UNIT, DEAD_FACTOR } from "./codes/ecp203";

const inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 3 };
const villaLayout = () => {
  const d = parseDxf(sampleVillaDxf());
  return proposeLayout(detectWalls(d), detectDoors(d), inputs);
};

describe("roof and ground floor", () => {
  it("the roof is designed lighter: roof finishes, roof live load, no inner walls, a parapet on the outline", () => {
    const layout = villaLayout();
    const roof = roofLayoutOf(layout);
    expect(roof.beams.some((b) => b.carriesWall && b.wallThickness === 120)).toBe(true);
    const r = designStructure(layout, inputs);
    expect(r.roof).toBeDefined();
    // same slab panels, a little different load: 1.4 (t·25 + 3) + 1.6 × 2 vs 1.4 (t·25 + 1.5) + 1.6 × 2
    const typ = r.slabs[0].wu, top = r.roof!.slabs[0].wu;
    expect(top - typ).toBeCloseTo(1.4 * (3 - inputs.floorCover) + 1.4 * ((r.roof!.slabThickness - r.slabThickness) / 1000) * CONCRETE_UNIT, 1);
    // the roof floor load reaching the columns is less than a typical floor's (no partitions)
    const typFloor = r.columns.reduce((s, c) => s + (c.perFloor ?? 0), 0);
    expect(r.roof!.floorLoad).toBeLessThan(typFloor);
  });

  it("columns carry (n − 1) typical floors + the roof, with the ground storey at its own height", () => {
    const layout = villaLayout();
    const r = designStructure(layout, inputs);
    const c = r.columns[0];
    const roofLoad = r.roof!.columnLoads[c.id];
    const self = DEAD_FACTOR * (c.b / 1000) * (c.t / 1000) * 3 * 3 * CONCRETE_UNIT; // 3 storeys × 3 m
    // drift widening may have changed the section after its load was set: compare loosely
    expect(c.pu).toBeLessThan(1.1 * (3 * (c.perFloor ?? 0) + self) + 1);
    expect(c.pu).toBeGreaterThan(1.1 * (2 * (c.perFloor ?? 0) + roofLoad) * 0.99);
    // a taller ground storey: more column weight, never less load
    const tall = designStructure(layout, { ...inputs, groundHeight: 4500 });
    const ct = tall.columns.find((k) => k.id === c.id)!;
    expect(ct.pu).toBeGreaterThan(c.pu);
  });

  it("the independent load balance passes with the roof, and the bar schedule counts it once", () => {
    const layout = villaLayout();
    const r = designStructure(layout, inputs);
    expect(r.validation!.items.find((i) => i.id === "load-balance")!.status).toBe("pass");
    const s = barSchedule(layout, r, inputs, columnLevels(layout, r, inputs));
    expect(s.rows.some((k) => k.mark.startsWith("R-") && k.times === 1)).toBe(true);
    expect(s.rows.filter((k) => k.element === "beam" && !k.mark.startsWith("R-")).every((k) => k.times === 2)).toBe(true);
  });

  it("a one-storey building's only slab is its roof", () => {
    const layout = villaLayout();
    const r = designStructure(layout, { ...inputs, floors: 1 });
    expect(r.roof).toBeUndefined();
    const roofOnly = designStructure(layout, { ...inputs, floors: 1 }).slabs[0].wu;
    const typical = designStructure(layout, { ...inputs, floors: 2 }).slabs[0].wu;
    expect(roofOnly).toBeGreaterThan(typical); // roof finishes 3 kN/m² > floor finishes
  });
});
