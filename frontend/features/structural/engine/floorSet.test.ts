// The building floor by floor: every slab that is built is designed, drawn, counted and checked on its own plan —
// and nothing that is not built is.
import { describe, expect, it } from "vitest";
import { barSchedule } from "./bbs";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { layoutOnFloor } from "./floorDesign";
import { columnPlans, designFloorIsBuilt, realFloors } from "./floorSet";
import { checkGroundFloor, shiftDrawing } from "./groundCheck";
import { proposeLayout } from "./layout";
import { columnLevels } from "./levels";
import { sampleVillaDxf } from "./sampleVilla";
import { buildingSchedulesCsv } from "./schedules";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs } from "./types";
import { detectDoors, detectWalls } from "./walls";

const villa = () => parseDxf(sampleVillaDxf());
function building(more: Partial<DesignInputs>, others: { title: string; count: number }[] = []) {
  const inputs: DesignInputs = { ...TEST_INPUTS, buildingType: "villa", ...more };
  const d = villa(), walls = detectWalls(d), layout = proposeLayout(walls, detectDoors(d), inputs);
  const same = layoutOnFloor(layout, checkGroundFloor(shiftDrawing(villa(), 60000, 0), layout, walls)!, inputs);
  const design = designStructure(layout, inputs, others.length ? { otherFloors: others.map((o) => ({ ...same, ...o })) } : undefined);
  const levels = columnLevels(layout, design, inputs);
  const set = buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" });
  return { inputs, layout, design, levels, set, floors: realFloors(layout, design, inputs, levels) };
}
const slabsOf = (b: ReturnType<typeof building>) => b.floors.map((f) => `${f.key}:${f.slabs.join(",")}`);

describe("the slabs a building really has", () => {
  it("five storeys on one plan: four floor slabs, then the roof with its own loads", () => {
    const b = building({ floors: 5 });
    expect(slabsOf(b)).toEqual(["F:1,2,3,4", "R:5"]);
    expect(b.floors[1].live).toBeLessThanOrEqual(b.inputs.liveLoad);
  });
  it("one storey: its only slab is the roof", () => {
    const b = building({ floors: 1 });
    expect(slabsOf(b)).toEqual(["R:1"]);
    expect(designFloorIsBuilt(b.floors)).toBe(true);
  });
  it("two slabs, the lower with a plan of its own: no floor has the design floor's plan, and none is drawn", () => {
    const b = building({ floors: 2 }, [{ title: "الميزانين", count: 1 }]);
    expect(slabsOf(b)).toEqual(["O1:1", "R:2"]);
    expect(designFloorIsBuilt(b.floors)).toBe(false);
    const slabSheets = b.set.sheets.filter((s) => /SLAB REINFORCEMENT/.test(s.title.en)).map((s) => s.title);
    expect(slabSheets).toHaveLength(2);
    expect(slabSheets[0].ar).toContain("الميزانين");
    expect(slabSheets[1].en).toMatch(/^ROOF/);
  });
  it("a basement adds the slab over it, below all the others", () => {
    const b = building({ floors: 3, basement: { height: 3000, groundLive: 5 } } as Partial<DesignInputs>);
    expect(slabsOf(b)).toEqual(["GF:0", "F:1,2", "R:3"]);
  });
});

describe("every output follows the same floors", () => {
  const cases = { "two slabs, two plans": building({ floors: 2 }, [{ title: "الميزانين", count: 1 }]), "five storeys": building({ floors: 5 }), "ten storeys": building({ floors: 10 }), "a basement": building({ floors: 3, basement: { height: 3000, groundLive: 5 } } as Partial<DesignInputs>) };
  for (const [name, b] of Object.entries(cases)) {
    it(`${name}: the floors' concrete adds up to the building's`, () => {
      const q = b.set.quantities!, row = (k: string) => q.rows.find((r) => r.key === k)?.concrete ?? 0;
      const sum = (k: "slabs" | "beams") => q.byFloor.reduce((s, f) => s + f[k], 0);
      expect(q.byFloor.reduce((s, f) => s + f.times, 0)).toBe(b.floors.reduce((s, f) => s + f.slabs.length, 0));
      expect(Math.abs(sum("slabs") - row("slabs"))).toBeLessThan(0.5);
      expect(Math.abs(sum("beams") - row("beams"))).toBeLessThan(0.5);
    });
    it(`${name}: the schedules name every floor, and the bar schedule has steel for the roof`, () => {
      const csv = buildingSchedulesCsv(b.layout, b.design, b.inputs, b.levels, (k) => k, "en");
      for (const f of b.floors) expect(csv).toContain(f.title.en);
      const bbs = barSchedule(b.layout, b.design, b.inputs, b.set.levels, { footings: b.set.raft ? [] : b.set.footings, ties: b.set.ties, raft: b.set.raft });
      // no bar of a floor that is not built, and the schedule's total is the quantities sheet's
      expect(bbs.rows.filter((r) => r.times === 0)).toEqual([]);
      expect(b.set.quantities!.steel!.totalKg).toBe(Math.round(bbs.totalKg));
      if (b.inputs.floors > 1) expect(bbs.rows.some((r) => r.mark.startsWith("R-"))).toBe(true);
    });
    it(`${name}: the columns cover every storey, and none grows upwards`, () => {
      const plans = columnPlans(b.layout, b.design, b.inputs, b.levels);
      expect(plans[0].from).toBe(1);
      expect(plans[plans.length - 1].to).toBe(b.inputs.floors);
      for (let i = 1; i < plans.length; i++) for (const c of plans[i].columns) {
        const under = plans[i - 1].columns.find((k) => k.id === c.id)!;
        expect(c.b * c.t).toBeLessThanOrEqual(under.b * under.t);
      }
    });
    it(`${name}: nothing is written off the sheet`, () => {
      const off = b.set.sheets.flatMap((s) => s.items.flatMap((i) => (i.k === "text" && (i.at.y < 10 || i.at.y > 584 || i.at.x < 20 || i.at.x > 831) ? [`${s.no} ${i.en || i.ar}`.slice(0, 60)] : [])));
      expect(off).toEqual([]);
    });
  }
});
