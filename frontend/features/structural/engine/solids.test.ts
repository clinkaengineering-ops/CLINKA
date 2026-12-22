import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { buildModel } from "./buildingModel";
import { buildDrawingSet } from "./drawings";
import { concreteSolids } from "./solids";

const inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 3 };

describe("the building as concrete solids", () => {
  const d = parseDxf(sampleVillaDxf());
  const walls = detectWalls(d);
  const layout = proposeLayout(walls, detectDoors(d), inputs);
  const design = designStructure(layout, inputs);
  const model = buildModel(layout, design, inputs);
  const set = buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" });
  const solids = concreteSolids(model, set.footings, set.raft);
  const of = (k: string) => solids.filter((s) => s.kind === k);

  it("every column of every storey, with its section and the storey's height", () => {
    expect(of("column")).toHaveLength(layout.columns.length * 3);
    const c = design.columns[0];
    const first = of("column").find((s) => s.label.startsWith(`${c.id} `) && s.storey === 0)!;
    expect(first.sz).toBeCloseTo((inputs.groundHeight ?? inputs.floorHeight) / 1000, 3);
    // its feet stand on the foundation level
    expect(first.cz - first.sz / 2).toBeCloseTo(0, 6);
    expect([first.sx, first.sy].sort()).toEqual([Math.min(c.b, c.t) / 1000, Math.max(c.b, c.t) / 1000].sort());
  });

  it("slabs sit with their top at the floor level, beams hang below it", () => {
    const st = model.storeys[0];
    const slab = of("slab").find((s) => s.storey === 0)!;
    expect(slab.cz + slab.sz / 2).toBeCloseTo(st.z, 6);
    expect(slab.sz).toBeCloseTo(st.slabThickness / 1000, 6);
    const beam = of("beam").find((s) => s.storey === 0)!;
    expect(beam.cz + beam.sz / 2).toBeCloseTo(st.z, 6);
    expect(of("slab")).toHaveLength(layout.slabs.length * 3);
  });

  it("the foundations are under the columns' feet", () => {
    expect(of("footing").length).toBeGreaterThan(0);
    for (const f of of("footing")) expect(f.cz + f.sz / 2).toBeCloseTo(0, 6);
  });
});
