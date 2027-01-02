import { describe, expect, it } from "vitest";
import { buildDrawingSet } from "./drawings";
import { barSchedule, barScheduleCsv, kgPerM, MAX_BAR, supplied } from "./bbs";
import { BEAM_HANGERS, sideBarsOf } from "./beamDetailing";
import { designStructure } from "./design";
import { columnLevels } from "./levels";
import { lapDiameters } from "./drawings";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";

const inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 3 };
const villa = () => {
  const d = parseDxf(sampleVillaDxf());
  const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
  const r = designStructure(layout, inputs);
  return { layout, r, levels: columnLevels(layout, r, inputs) };
};

describe("bar bending schedule", () => {
  it("unit weights: Φ²/162 (Φ16 = 1.58 kg/m, Φ12 = 0.888)", () => {
    expect(kgPerM(16)).toBeCloseTo(1.58, 2);
    expect(kgPerM(12)).toBeCloseTo(0.889, 3);
  });

  it("the foundations once: footing meshes by hand, tie beams", () => {
    const { layout, r, levels } = villa();
    const d = parseDxf(sampleVillaDxf());
    const set = buildDrawingSet(layout, r, detectWalls(d), inputs, { project: "x", date: "-" });
    const s = barSchedule(layout, r, inputs, levels, { footings: set.footings, ties: set.ties });
    const plain = barSchedule(layout, r, inputs, levels);
    const f = set.footings[0];
    const row = s.rows.find((k) => k.element === "footing" && k.mark === f.type && k.bar === "bottom-x")!;
    // bars along L spread over B less the cover at its two ends, as the footing's detail draws them; length L − cover + two legs of h/2
    expect(row.perMember).toBe(Math.ceil((f.meshL.count * (f.B - 100)) / 1000) + 1);
    expect(row.length).toBeCloseTo(f.L / 1000 - 0.1 + f.h / 1000, 2);
    expect(row.members).toBe(set.footings.filter((g) => g.type === f.type).length);
    expect(row.times).toBe(1);
    expect(s.rows.some((k) => k.element === "tie-beam" && k.bar === "stirrup")).toBe(true);
    expect(s.totalKg).toBeGreaterThan(plain.totalKg);
    expect(s.floorKg).toBe(plain.floorKg); // the foundations are not part of a floor
  });

  it("a raft's meshes are in the schedule: both faces, both ways, over its whole area", () => {
    const d = parseDxf(sampleVillaDxf());
    const tall = { ...inputs, buildingType: "residential" as const, floors: 8 };
    const layout = proposeLayout(detectWalls(d), detectDoors(d), tall);
    const r = designStructure(layout, tall);
    const set = buildDrawingSet(layout, r, detectWalls(d), tall, { project: "x", date: "-" });
    expect(set.raft).not.toBeNull();
    const raft = set.raft!;
    const s = barSchedule(layout, r, tall, set.levels, { footings: [], ties: set.ties, raft });
    const rows = s.rows.filter((k) => k.mark === "RAFT");
    expect(rows.map((k) => k.bar).sort()).toEqual(["bottom-x", "bottom-y", "chair", "top-x", "top-y"]);
    // by hand: bars per metre × area, in 12 m bars with a lap each
    const one = rows.find((k) => k.bar === "bottom-x")!;
    expect(one.length).toBe(12);
    expect(one.perMember * 12).toBeGreaterThanOrEqual(raft.bottom.count * raft.area);
    expect(one.perMember * 12).toBeLessThan(raft.bottom.count * raft.area * 1.25 + 12);
    expect(rows.every((k) => k.times === 1)).toBe(true);
    // far more steel than the same building without its raft
    const without = barSchedule(layout, r, tall, set.levels, { footings: [], ties: set.ties });
    expect(s.totalKg - without.totalKg).toBeGreaterThan(4 * raft.bottom.count * raft.area * kgPerM(raft.bottom.dia));
  });

  it("a beam's bottom bars by hand: span + one lap + two hooks, × bars × members", () => {
    const { layout, r, levels } = villa();
    const s = barSchedule(layout, r, inputs, levels);
    const row = s.rows.find((k) => k.element === "beam" && k.bar === "bottom")!;
    const beam = r.beams.find((b) => b.type === row.mark)!;
    const lap = lapDiameters(inputs);
    // one of the spans of this type
    const spans = r.beams.filter((b) => b.type === row.mark).map((b) => b.length / 1000);
    const L = spans.find((x) => Math.abs(x + (lap * beam.bottom.dia) / 1000 + (20 * beam.bottom.dia) / 1000 - row.length) < 0.01);
    expect(L).toBeDefined();
    expect(row.weight).toBeCloseTo(row.perMember * row.members * row.length * kgPerM(row.dia), 6);
  });

  it("column bars are spliced above every floor: a bar a storey, one storey high plus its lap", () => {
    const { layout, r, levels } = villa();
    const s = barSchedule(layout, r, inputs, levels);
    const v = s.rows.find((k) => k.element === "column" && k.bar === "vertical")!;
    const l = levels[0].levels[0];
    const storeys = l.toFloor - l.fromFloor + 1;
    expect(v.length).toBeCloseTo(3 + (lapDiameters(inputs) * l.bars.dia) / 1000, 2);
    expect(v.perMember).toBe(l.bars.count * storeys);
    expect(v.members).toBe(levels[0].count);
  });

  it("no bar in the schedule is longer than the 12 m that is supplied", () => {
    const { layout, r, levels } = villa();
    const s = barSchedule(layout, r, inputs, levels);
    expect(s.rows.filter((k) => k.length > MAX_BAR + 1e-6).map((k) => `${k.element} ${k.mark} ${k.bar} ${k.length}`)).toEqual([]);
  });

  it("a run longer than 12 m is several bars lapped, and no steel is lost", () => {
    expect(supplied(9, 0.8)).toEqual({ pieces: 1, each: 9 });
    const two = supplied(15, 0.8);
    expect(two.pieces).toBe(2);
    expect(two.each).toBeCloseTo((15 + 0.8) / 2, 6);
    const three = supplied(30, 0.8);
    expect(three.pieces).toBe(3);
    expect(three.each).toBeLessThanOrEqual(MAX_BAR);
    expect(three.pieces * three.each).toBeCloseTo(30 + 2 * 0.8, 6);
  });

  it("the hangers and the side bars are the ones the sheets show", () => {
    expect(sideBarsOf(700)).toBeNull();
    expect(sideBarsOf(800)).toEqual({ count: 4, dia: 10, label: "4Φ10" });
    expect(sideBarsOf(1100)).toEqual({ count: 6, dia: 10, label: "6Φ10" });
    const { layout, r, levels } = villa();
    const s = barSchedule(layout, r, inputs, levels);
    const h = s.rows.find((k) => k.element === "beam" && k.bar === "hanger")!;
    expect([h.dia, h.perMember % BEAM_HANGERS.count]).toEqual([BEAM_HANGERS.dia, 0]);
    // a side-bar row for every beam deeper than 70 cm, and for no other
    const deep = new Set(r.beams.filter((b) => b.h > 700 && !b.hidden).map((b) => b.type));
    expect(new Set(s.rows.filter((k) => k.bar === "side").map((k) => k.mark))).toEqual(deep);
  });

  it("totals add up and land near the design's own steel quantity", () => {
    const { layout, r, levels } = villa();
    const s = barSchedule(layout, r, inputs, levels);
    const sum = s.byDiameter.reduce((a, d) => a + d.kg, 0);
    expect(Math.abs(sum - s.totalKg)).toBeLessThanOrEqual(s.byDiameter.length);
    // the floor quantity (t) counts columns of one storey; the schedule adds laps, hooks, ties:
    // the same order of magnitude, a little more
    const floorDesignKg = r.quantities.steel * 1000;
    expect(s.floorKg).toBeGreaterThan(0.6 * floorDesignKg);
    expect(s.floorKg).toBeLessThan(2 * floorDesignKg);
    const csv = barScheduleCsv(s, (k) => k, 3);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain("st.bbs.total");
  });
});
