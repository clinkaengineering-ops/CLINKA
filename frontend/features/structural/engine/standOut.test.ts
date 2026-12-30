// A strip drawn outside the slab: designed only by the engineer's word, and then as a slab carried by the beam behind it.
import { expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { NO_EDITS } from "./edits";
import { sayUnread } from "./edgeLines";
import { mergeFree } from "./floorEdits";
import { readPlan } from "./planLayout";
import { sampleVillaDxf } from "./sampleVilla";
import { canStand, setStand, standFor, standSlabs, stripsToAsk } from "./standOut";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Segment } from "./types";
import { designWhole, type BuildingPlans } from "./wholeBuilding";

const inputs = { ...TEST_INPUTS, floors: 2 } as DesignInputs;
/** the sample villa with a line drawn 0.8 m outside the top of its plan */
function villa(layer = "elv") {
  const d = parseDxf(sampleVillaDxf()), bare = readPlan("v", "", d);
  const p: BuildingPlans = { loaded: bare, raw: null, floors: [], designFloor: -1, answers: {}, floorCounts: {}, hallSlab: {} };
  const opts = { edges: bare.edges, offAxisWalls: bare.offAxis }, plain = designWhole(p, NO_EDITS, opts, inputs)!;
  const slabs = plain.layout.slabs, top = Math.max(...slabs.map((s) => s.max.y)), x0 = Math.min(...slabs.map((s) => s.min.x));
  const line = { a: { x: x0 + 200, y: top + 800 }, b: { x: x0 + 6200, y: top + 800 }, layer } as Segment;
  return { p, opts, plain, top, x0, line, drawn: { ...d, segments: [...d.segments, line] } };
}

it("P-303: a line outside the edge is asked about; as a slab it is a cantilever of the façade beam, in the design and the quantities", () => {
  const { p, opts, plain, top, x0, line, drawn } = villa();
  const asked = stripsToAsk(plain.layout, drawn, undefined);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({ side: "N", at: top + 800, gap: 800, lo: x0 + 200, hi: x0 + 6200, hidden: false });
  expect(canStand(plain.layout, asked[0])).toBe(true);

  const yes = setStand(NO_EDITS, null, asked[0], true), w = designWhole(p, yes, opts, inputs)!;
  const had = plain.layout.cantilevers?.length ?? 0, stands = (w.layout.cantilevers ?? []).filter((c) => c.side === "+Y" && Math.abs(c.max.y - line.a.y) < 1);
  expect(stands.reduce((s, c) => s + c.length, 0)).toBeCloseTo(6000, 0);
  expect(stands.every((c) => c.projection === 800)).toBe(true);
  expect(new Set(w.layout.cantilevers!.map((c) => c.id)).size).toBe(had + stands.length);
  // each has its steel, and the beams behind it carry it
  for (const c of stands) {
    const made = w.design.cantilevers!.find((q) => q.id === c.id)!;
    expect(made.ok).toBe(true);
    expect(made.top.count).toBeGreaterThan(0);
    expect(made.beamLoad).toBeGreaterThan(0);
  }
  expect(w.set.quantities.rc).toBeGreaterThan(plain.set.quantities.rc + 0.5);
  expect(stripsToAsk(w.layout, drawn, yes.free!.stands)).toEqual([]);
}, 120_000);

it("P-303: 'not a slab' adds nothing and is not asked or warned of again; taken back, it is asked again", () => {
  const { p, opts, plain, drawn } = villa("HID"), [s] = stripsToAsk(plain.layout, drawn, undefined);
  expect(s.hidden).toBe(true); // the floor above, as a rule: said beside the question
  const no = setStand(NO_EDITS, null, s, false), said = no.free!.stands;
  expect(standSlabs(plain.layout, said)).toEqual([]);
  expect(designWhole(p, no, opts, inputs)!.set.quantities.rc).toBe(plain.set.quantities.rc);
  expect(stripsToAsk(plain.layout, drawn, said)).toEqual([]);
  const warned = (a?: typeof said) => sayUnread(plain.layout, drawn, {}, [], a && ((l) => !!standFor(l, a))).warnings.filter((q) => q.startsWith("edge-lines"));
  expect(warned()).toHaveLength(1);
  expect(warned(said)).toEqual([]);
  expect(stripsToAsk(plain.layout, drawn, setStand(no, null, s, undefined).free!.stands)).toHaveLength(1);
}, 120_000);

it("P-303: an answer on one floor is that floor's, and wins over the building's", () => {
  const s = { side: "N" as const, at: 8800, lo: 0, hi: 5000 };
  const e = setStand(setStand(NO_EDITS, null, s, false), [1, 3], s, true);
  expect(Object.keys(e.floors!)).toEqual(["1", "3"]);
  expect(standFor(s, mergeFree(e.free, e.floors!["1"].free)!.stands)!.slab).toBe(true);
  expect(standFor(s, e.free!.stands)!.slab).toBe(false);
});
