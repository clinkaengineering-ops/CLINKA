// The lifts' and stairs' concrete walls hold the beams over them (P-170) and stand on a foundation (P-171)
import { describe, expect, it } from "vitest";
import { barSchedule } from "./bbs";
import { coreFootings } from "./coreFooting";
import { coreOf } from "./coreShapes";
import { beamsOnWalls, beamsThroughShafts, coreLoads, heldCores } from "./coreSupport";
import { designStructure } from "./design";
import { barsOutsideConcrete, buildDrawingSet } from "./drawings";
import { designRaft } from "./footings";
import { proposeLayout } from "./layout";
import { columnLevels } from "./levels";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, Pt, Wall } from "./types";

const ring = (dx: number, dy: number, ...p: [number, number][]): Pt[] => p.map(([x, y]) => ({ x: x + dx, y: y + dy }));
/** 3.00 × 2.00 m, 250 thick, open at the top */
const U = (dx: number, dy: number) => coreOf(ring(dx, dy, [0, 0], [3000, 0], [3000, 2000], [2750, 2000], [2750, 250], [250, 250], [250, 2000], [0, 2000]))!;
const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const X = [0, 5000, 10000, 15000], Y = [0, 5000, 10000];
const walls = [...X.map((x) => wall(x, 0, x, 10000)), ...Y.map((y) => wall(0, y, 15000, y))];
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 4, soilBearing: 200 };
const plain = proposeLayout(walls, [], inputs);
/** the core's foot crosses the beam on y = 5000 between x = 5000 and 10000: its two sides stand under the beam */
const held: Layout = { ...plain, cores: [U(6000, 4000)] };

describe("beams over the walls", () => {
  const design = designStructure(held, inputs), rows = beamsOnWalls(held, design.beams, inputs);
  it("P-170: a beam over a concrete wall is given top bars for the hogging there", () => {
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const r of rows) {
      expect(r.m).toBeGreaterThan(0);
      expect(r.top.area).toBeGreaterThan(0);
      expect(r.at.y).toBe(5000);
      expect(r.back).toBeGreaterThanOrEqual(500);
    }
    // the three-moment answer for the first stop, by hand: w(l1³ + l2³) / 8(l1 + l2)
    const b = held.beams.find((q) => q.id === rows[0].beam)!, d = design.beams.find((q) => q.id === b.id)!, L = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y), l1 = rows[0].s / 1000, l2 = ((rows[1]?.beam === b.id ? rows[1].s : L) - rows[0].s) / 1000;
    expect(Math.abs(rows[0].m - (d.wu * (l1 ** 3 + l2 ** 3)) / (8 * (l1 + l2)))).toBeLessThanOrEqual(1);
  });
  it("they are in the bar schedule and on a sheet of their own", () => {
    const bbs = barSchedule(held, design, inputs, columnLevels(held, design, inputs));
    for (const r of rows) expect(bbs.rows.some((q) => q.mark === `${r.type}-${r.beam}@${r.core}` && q.bar === "top" && q.perMember === r.top.count)).toBe(true);
    const set = buildDrawingSet(held, design, walls, inputs, { project: "t", date: "-" });
    expect(set.sheets.some((s) => s.title.en.startsWith("BEAMS OVER CONCRETE WALLS"))).toBe(true);
    expect(new Set(set.sheets.map((s) => s.no)).size).toBe(set.sheets.length);
  });
  it("a beam through the clear inside of a shaft is named; one along its wall is not", () => {
    const b = held.beams.find((q) => q.id === rows[0].beam)!;
    expect(beamsThroughShafts(held)).toContain(b.id);
    expect(beamsThroughShafts({ ...plain, cores: [U(6000, 4875)] })).not.toContain(b.id);
  });
  it("without drawn walls nothing is added", () => {
    const d = designStructure(plain, inputs);
    expect(beamsOnWalls(plain, d.beams, inputs)).toEqual([]);
    expect(coreLoads(plain, d, inputs)).toEqual([]);
    expect(buildDrawingSet(plain, d, walls, inputs, { project: "t", date: "-" }).footings.some((f) => f.core)).toBe(false);
  });
});

describe("the foundation under the walls", () => {
  const design = designStructure(held, inputs);
  it("P-171: every held core brings its weight and floor down, and its walls stand on a footing or the raft", () => {
    const [k] = coreLoads(held, design, inputs);
    expect(heldCores(held)).toHaveLength(1);
    // 6.5 m of wall (less the corners), 0.25 thick
    expect(k.self).toBeGreaterThan(200);
    expect(k.pu).toBeGreaterThan(k.self);
    expect(k.area).toBeGreaterThan(3);
    const set = buildDrawingSet(held, design, walls, inputs, { project: "t", date: "-" });
    expect(set.raft || set.footings.some((f) => (f.core ?? 0) > 0)).toBeTruthy();
    if (!set.raft) {
      const f = set.footings.find((q) => q.core)!;
      const c = held.cores![0];
      expect(f.at.x - f.L / 2).toBeLessThan(c.min.x);
      expect(f.at.x + f.L / 2).toBeGreaterThan(c.max.x);
      expect(f.at.y - f.B / 2).toBeLessThan(c.min.y);
      expect(f.at.y + f.B / 2).toBeGreaterThan(c.max.y);
      for (const s of set.sheets) expect(barsOutsideConcrete(s)).toEqual([]);
    }
  });
  it("its own footing keeps the soil within what is allowed, with the earthquake too", () => {
    const bars = (a: number) => ({ count: 10, dia: 16, label: "x", area: a });
    for (const soilBearing of [100, 200, 300]) {
      const i = { ...inputs, soilBearing }, [f] = coreFootings(held, designStructure(held, i), i, bars);
      expect((1.1 * f.pWork) / ((f.L / 1000) * (f.B / 1000))).toBeLessThanOrEqual(soilBearing * 1.001);
      if (f.quake && Math.max(f.L, f.B) < 16000) expect(f.quake.ok).toBe(true);
    }
  });
  it("a raft carries the walls' weight beside the columns' loads", () => {
    // (by the columns' loads; with the 3-D analysis the walls are in the building's weight already: P-309)
    const loads = { ...design, weight: undefined }, before = designRaft(plain, loads, inputs), after = designRaft(held, loads, inputs);
    expect(design.weight!.walls || designRaft(held, design, inputs).qAverage > designRaft(plain, design, inputs).qAverage).toBe(true);
    expect(after.core).toBeGreaterThan(0);
    expect(before.core).toBeUndefined();
    expect(after.qAverage).toBeGreaterThan(before.qAverage);
    expect(after.h).toBeGreaterThanOrEqual(before.h);
  });
});
