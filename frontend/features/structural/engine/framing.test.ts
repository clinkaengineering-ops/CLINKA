import { describe, expect, it } from "vitest";
import { NO_EDITS } from "./edits";
import { designStructure } from "./design";
import { parseDxf } from "./dxfParser";
import { flexibleFraming, framingOf } from "./gravityMoments";
import { readPlan } from "./planLayout";
import { sampleVillaDxf } from "./sampleVilla";
import { proposeWithSystems } from "./systemChoice";
import { contenders, bestSystem, trySystem, type SystemResult } from "./systemCompare";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, PanelSystem, SlabSystem } from "./types";
import { detectDoors, detectWalls } from "./walls";
import type { BuildingPlans } from "./wholeBuilding";

const base = { ...TEST_INPUTS, floors: 3 } as DesignInputs;
const plan = (system: SlabSystem) => { const d = parseDxf(sampleVillaDxf()); return proposeWithSystems(detectWalls(d), detectDoors(d), { ...base, system }); };
const all = (l: Layout, system: PanelSystem): Layout => ({ ...l, slabs: l.slabs.map((p) => ({ ...p, system })) });

describe("P-311: what frames the columns is read from the slabs, not from the system's name", () => {
  it("an automatic building whose slabs all came out solid is the solid building, column by column", () => {
    const layout = all(plan("auto"), "solid");
    const a = designStructure(layout, { ...base, system: "auto" }), s = designStructure(layout, { ...base, system: "solid" });
    expect(a.flexible).toBe(false);
    expect(s.flexible).toBeUndefined();
    expect(a.sway).toEqual(s.sway);
    expect(a.columns.map((c) => [c.id, c.b, c.t, c.bars.label])).toEqual(s.columns.map((c) => [c.id, c.b, c.t, c.bars.label]));
    expect(a.lateral!.driftRatio ?? a.lateral!.warnings).toEqual(s.lateral!.driftRatio ?? s.lateral!.warnings);
  }, 60_000);

  it("a solid building with one hourdi slab the engineer chose has hidden beams: its columns are held by the weaker", () => {
    const layout = plan("solid"), one = { ...layout, slabs: layout.slabs.map((p, k) => (k === 0 ? { ...p, system: "hourdi" as const } : p)) };
    expect(framingOf("solid", [layout])).toBeUndefined();
    expect(framingOf("solid", [layout, one])).toBe(true); // on any floor
    expect(designStructure(one, { ...base, system: "solid" }).flexible).toBe(true);
    expect(flexibleFraming({ ...base, system: "solid", flexible: true })).toBe(true);
  }, 60_000);

  it("where the name says it, nothing changes", () => {
    const layout = plan("solid");
    for (const s of ["flat", "hourdi", "hidden"] as const) expect(framingOf(s, [layout])).toBeUndefined();
    expect(framingOf("auto", [all(layout, "hourdi")])).toBeUndefined();
    expect(flexibleFraming({ ...base, system: "auto" })).toBe(true);
    // what a caller left there from another design is not used
    expect(designStructure(layout, { ...base, system: "solid", flexible: true }).flexible).toBeUndefined();
  }, 60_000);

  it("compared as the page does, the villa needs the same with both, and the named system is proposed", () => {
    const loaded = readPlan("villa", "", parseDxf(sampleVillaDxf())), opts = { edges: loaded.edges, offAxisWalls: loaded.offAxis };
    const p: BuildingPlans = { loaded, raw: null, floors: [], designFloor: -1, answers: {}, floorCounts: {}, hallSlab: {} };
    const auto = trySystem(p, NO_EDITS, opts, base, "auto"), solid = trySystem(p, NO_EDITS, opts, base, "solid");
    expect({ ...auto, system: "solid" }).toEqual(solid);
    expect(contenders([auto, solid]).map((r) => r.system)).toEqual(["solid"]);
  }, 120_000);
});

describe("the systems left to choose between", () => {
  const r = (system: SlabSystem, rc: number, steel: number, more: Partial<SystemResult> = {}): SystemResult => ({ system, made: true, rc, steel, formwork: 100, blocks: 0, fails: [], ...more });
  it("one that needs more of everything than another is out, and its missing price is not asked", () => {
    const three = [r("auto", 90, 13, { blocks: 500 }), r("solid", 100, 10), r("hourdi", 80, 12, { blocks: 500 })];
    expect(contenders(three).map((x) => x.system)).toEqual(["solid", "hourdi"]);
    expect(bestSystem([r("solid", 100, 10), r("hourdi", 110, 12, { blocks: 900 })], { rc: 1, steel: 1, formwork: 1 })).toEqual({ best: "solid", by: "all" });
  });
  it("one whose checks do not hold is out, however little it needs", () => {
    expect(contenders([r("solid", 100, 10), r("flat", 1, 1, { fails: [{ id: "x", title: { en: "x", ar: "x" }, detail: "", elements: [] }] })]).map((x) => x.system)).toEqual(["solid"]);
  });
});
