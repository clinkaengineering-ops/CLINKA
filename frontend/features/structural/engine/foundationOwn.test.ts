// The engineer's own sizes for the foundations: used where they are more than the design needs, never less.
import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { designFootings, designRaft } from "./footings";
import { buildDrawingSet } from "./drawings";
import { revisionOf } from "./quality/versions";

const d = parseDxf(sampleVillaDxf()), walls = detectWalls(d);
const base = { ...TEST_INPUTS, buildingType: "residential" as const, floors: 3 };
const layout = proposeLayout(walls, detectDoors(d), base), design = designStructure(layout, base);

describe("the engineer's own foundation sizes", () => {
  it("P-280: a footing is made as large as the engineer says, with its bars worked out for it; a smaller size changes nothing", () => {
    const plain = designFootings(layout, design, base, () => "X", { keepIsolated: true }).footings, f = plain.find((q) => !q.parts)!;
    const mine = { L: f.L + 300, B: f.B + 200, h: f.h + 150 };
    const out = designFootings(layout, design, { ...base, foundationMin: { footings: { [f.id]: mine } } }, () => "X", { keepIsolated: true }).footings;
    const g = out.find((q) => q.id === f.id || q.parts?.some((p) => p.id === f.id))!;
    expect(g.L).toBeGreaterThanOrEqual(mine.L);
    expect(g.B).toBeGreaterThanOrEqual(mine.B);
    expect(g.h).toBeGreaterThanOrEqual(mine.h);
    expect(g.meshL.area).toBeGreaterThan(0);
    expect(g.meshB.area).toBeGreaterThan(0);
    // less than it needs: the design's own sizes stay, every one of them
    const small = designFootings(layout, design, { ...base, foundationMin: { footings: { [f.id]: { L: 500, B: 500, h: 300 } } } }, () => "X", { keepIsolated: true }).footings;
    expect(small).toEqual(plain);
  });
  it("P-280: a raft is made as thick as the engineer says, and what that adds to its weight is put on the soil", () => {
    const r0 = designRaft(layout, design, base), r1 = designRaft(layout, design, { ...base, foundationMin: { raft: r0.h + 300 } });
    expect(r1.h).toBe(r0.h + 300);
    expect(r1.qAverage - r0.qAverage).toBeCloseTo(0.3 * 25, 6);
    expect(r1.bottom.area).toBeGreaterThan(0);
    expect(designRaft(layout, design, { ...base, foundationMin: { raft: r0.h - 200 } })).toEqual(r0);
  });
  it("P-280: the sheets are made from the changed foundation, and the design has another name", () => {
    const asked = { ...base, foundation: "raft" as const }, set0 = buildDrawingSet(layout, design, walls, asked, { project: "T", date: "-" });
    const thick = { ...asked, foundationMin: { raft: set0.raft!.h + 250 } }, set1 = buildDrawingSet(layout, designStructure(layout, thick), walls, thick, { project: "T", date: "-" });
    expect(set1.raft!.h).toBe(set0.raft!.h + 250);
    expect(revisionOf({ inputs: thick, layout, design })).not.toBe(revisionOf({ inputs: asked, layout, design }));
  });
});
