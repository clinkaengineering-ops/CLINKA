import { expect, it } from "vitest";
import { bestSystem, costOf, trySystem, type SystemResult } from "./systemCompare";
import { designWhole, type BuildingPlans } from "./wholeBuilding";
import { TEST_INPUTS } from "./testInputs";
import { NO_EDITS } from "./edits";
import { readPlan } from "./planLayout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import type { SlabSystem } from "./types";

const r = (system: SlabSystem, rc: number, steel: number, more: Partial<SystemResult> = {}): SystemResult => ({ system, made: true, rc, steel, formwork: 100, blocks: 0, fails: [], ...more });
const bad = [{ id: "x", title: { en: "x", ar: "x" }, detail: "", elements: [] }];

it("proposes the one that needs no more of anything, and none when prices decide", () => {
  expect(bestSystem([r("solid", 100, 10), r("flat", 120, 12)])).toEqual({ best: "solid", by: "all" });
  expect(bestSystem([r("solid", 100, 10), r("hourdi", 80, 12)])).toEqual({ best: null, why: "prices" });
});

it("the prices decide between them, and a missing one does not count as free", () => {
  const two = [r("solid", 100, 10), r("hourdi", 80, 12, { blocks: 1000 })];
  expect(costOf(two[1], { rc: 1, steel: 1, formwork: 1 })).toBeNull(); // blocks with no price
  expect(bestSystem(two, { rc: 1, steel: 1, formwork: 1 })).toEqual({ best: null, why: "prices" });
  expect(bestSystem(two, { rc: 1, steel: 20, formwork: 1, blocks: 0.001 })).toEqual({ best: "solid", by: "cost" });
  expect(bestSystem(two, { rc: 5, steel: 20, formwork: 1, blocks: 0.001 })).toEqual({ best: "hourdi", by: "cost" });
});

it("never proposes a system whose checks do not hold, however cheap", () => {
  expect(bestSystem([r("flat", 10, 1, { fails: bad }), r("solid", 100, 10)])).toEqual({ best: "solid", by: "only" });
  expect(bestSystem([r("flat", 10, 1, { fails: bad }), r("solid", 0, 0, { made: false })])).toEqual({ best: null, why: "none" });
});

it("designs the building itself with each system, and the floor's system does change what it needs", () => {
  const drawing = parseDxf(sampleVillaDxf()), loaded = readPlan("villa", "", drawing);
  const p: BuildingPlans = { loaded, raw: null, floors: [], designFloor: -1, answers: {}, floorCounts: {}, hallSlab: {} };
  const inputs = { ...TEST_INPUTS, floors: 2 }, opts = { edges: loaded.edges, offAxisWalls: loaded.offAxis };
  const solid = trySystem(p, NO_EDITS, opts, inputs, "solid"), hidden = trySystem(p, NO_EDITS, opts, inputs, "hidden");
  const whole = designWhole(p, NO_EDITS, opts, { ...inputs, system: "solid" })!;
  expect(solid.made && hidden.made).toBe(true);
  expect(solid.rc).toBe(whole.set.quantities.rc);
  expect(solid.steel).toBeCloseTo(whole.bbs.totalKg / 1000, 6);
  expect(hidden.rc).toBeGreaterThan(solid.rc * 1.05); // a thicker slab with its beams inside it
}, 120_000);
