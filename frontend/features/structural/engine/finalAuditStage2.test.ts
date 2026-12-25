import { describe, expect, it } from "vitest";
import { barSchedule } from "./bbs";
import { biaxialUse } from "./gravityMoments";
import { extraBars } from "./columnDetailing";
import { pmCapacity } from "./columnPM";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { faceForces, pressure, soilWithQuake, TEMPORARY_SOIL } from "./footingQuake";
import { designFootings } from "./footings";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import type { Stair } from "./stairs";
import { designStair } from "./stairs";
import { FOOT_ON, stairLoadsOnGrid, stairSupports } from "./stairSupports";
import { parseStirrups, shearCapacity, shearDepth } from "./stirrups";
import { TEST_INPUTS } from "./testInputs";
import type { Layout } from "./types";
import { detectDoors, detectWalls } from "./walls";

const villa = parseDxf(sampleVillaDxf());
const walls = detectWalls(villa);
const inputs = { ...TEST_INPUTS, floors: 3 };
const layout = proposeLayout(walls, detectDoors(villa), inputs);
const plain = designStructure(layout, inputs);

describe("the soil under a footing with a moment, by hand", () => {
  it("inside the middle third: N/A (1 ± 6e/L)", () => {
    const p = pressure(600, 60, 2, 2); // e = 0.1
    expect(p.q).toBeCloseTo((600 / 4) * 1.3, 6);
    expect(p.contact).toBe(1);
  });
  it("outside it: a triangle over 3 (L/2 − e)", () => {
    const p = pressure(300, 150, 2, 2); // e = 0.5, 1.5 m pressed
    expect(p.contact).toBeCloseTo(0.75, 6);
    expect(p.q).toBeCloseTo((2 * 300) / (1.5 * 2), 6);
    expect(pressure(300, 330, 2, 2).q).toBe(Infinity);
  });
  it("the face moment with no moment on the footing is q a² / 2", () => {
    const f = faceForces(400, 0, 2, 2, 0.8, 0.4);
    expect(f.m).toBeCloseTo((100 * 0.64) / 2, 6);
    expect(f.v).toBeCloseTo(100 * 0.4, 6);
  });
  it("a moment only ever makes it worse, and a big one fails", () => {
    const at = (m: number) => soilWithQuake({ L: 2000, B: 2000, h: 500 }, 700, 480, { mL: m, mB: m, n: 0, storey: 3 }, 135);
    expect(at(40).q).toBeGreaterThan(at(10).q);
    expect(at(10).limit).toBeCloseTo(135 * TEMPORARY_SOIL, 6);
    expect(at(10).ok).toBe(true);
    expect(at(400).ok).toBe(false);
  });
  it("every isolated footing given passes with the earthquake, or is named", () => {
    const out = designFootings(layout, plain, inputs, () => "X", { keepIsolated: true });
    const bad = out.footings.filter((f) => f.quake && !f.quake.ok);
    expect(out.footings.some((f) => f.quake)).toBe(true);
    expect(bad.length > 0).toBe(out.warnings.some((w) => w.startsWith("footings-quake-failed")));
    for (const f of out.footings) if (f.quake?.ok) expect(f.quake.contact).toBeGreaterThanOrEqual(0.499);
  });
});

describe("the twist of a building on frames", () => {
  it("is never less than the accidental 5 %, and only adds", () => {
    const t = plain.lateral!.torsion!;
    expect(t.accidental).toBe(0.05);
    expect(t.worst.factor).toBeGreaterThan(1);
    expect(t.worst.factor).toBeLessThan(2.5);
  });
});

describe("a column's side bars", () => {
  it("work at their own depth: more than leaving them out, less than putting them all on the two faces", () => {
    const as = 6000, n = 900;
    const faces = pmCapacity(600, 600, as, 25, 360, n)!, half = pmCapacity(600, 600, as / 2, 25, 360, n)!;
    const real = pmCapacity(600, 600, as, 25, 360, n, 0.5)!;
    expect(real).toBeGreaterThan(half);
    expect(real).toBeLessThan(faces);
  });
  it("more steel, less use", () => {
    expect(biaxialUse(600, 600, 8800, 700, 400, 330, 25, 360)).toBeLessThan(biaxialUse(600, 600, 6000, 700, 400, 330, 25, 360));
  });
});

describe("bars a storey has more than the one below", () => {
  it("are counted, and none where the storey below has as many", () => {
    expect(extraBars({ count: 18 }, { count: 16 })).toBe(2);
    expect(extraBars({ count: 8 }, { count: 12 })).toBe(0);
    expect(extraBars({ count: 8 }, null)).toBe(0);
  });
  it("are in the bar schedule a lap longer than the bars that lap, and said on the sheet", () => {
    const set = buildDrawingSet(layout, plain, walls, inputs, { project: "x", date: "-" });
    const levels = set.levels.map((r, i) => {
      if (i) return r;
      const l = r.levels[0], bars = { ...l.bars, count: l.bars.count + 4 };
      return { ...r, levels: [{ ...l, fromFloor: 1, toFloor: 2 }, { ...l, fromFloor: 3, toFloor: 3, bars }] };
    });
    const rows = (v: typeof levels) => barSchedule(layout, plain, inputs, v).rows.filter((q) => q.element === "column" && q.bar === "vertical" && q.mark === `${levels[0].type} (3–3)`);
    const now = rows(levels), more = now.find((q) => q.perMember === 4)!;
    expect(more).toBeDefined();
    expect(more.length).toBeGreaterThan(Math.min(...now.map((q) => q.length)) + 0.3);
  });
});

describe("the stirrups given carry the shear on the depth that is checked", () => {
  it("every beam", () => {
    for (const b of [...plain.beams, ...(plain.roof?.beams ?? [])]) if (b.ok && parseStirrups(b.stirrups)) expect(shearCapacity(b.stirrups, b.b, shearDepth(b.h), inputs.fcu), b.id).toBeGreaterThanOrEqual(b.vu * 0.999);
  });
});

describe("what holds a stair", () => {
  // two flights climbing along X from a floor beam that runs along Y
  const beam = layout.beams.find((b) => b.axis === "Y" && Math.abs(b.b.y - b.a.y) > 2800)!;
  const at = (gap: number): Stair => {
    const x = beam.a.x + gap, y = Math.min(beam.a.y, beam.b.y) + 100;
    const f = (k: number) => ({ min: { x, y: y + k * 1300 }, max: { x: x + 2400, y: y + k * 1300 + 1200 }, dir: "X" as const, treads: 8, going: 300, width: 1200 });
    return { id: "ST1", min: { x, y }, max: { x: x + 3600, y: y + 2500 }, flights: [f(0), f(1)] } as unknown as Stair;
  };
  const one: Layout = { ...layout, beams: [beam], columns: [] };
  it("finds the floor beam at the flights' foot and puts half of each flight on it", () => {
    const s = at(0), d = designStair(s, inputs), u = stairSupports(s, d, one)!;
    expect(u.floor!.beam).toBe(beam.id);
    expect(u.floor!.gap).toBeLessThanOrEqual(FOOT_ON);
    const loads = stairLoadsOnGrid(one, inputs, designStair);
    expect(loads.size).toBe(0); // the layout has no stair
    const on = stairLoadsOnGrid({ ...one, stairs: [s] }, inputs, designStair).get(beam.id)!;
    expect(on).toHaveLength(2);
    expect(on.reduce((a, q) => a + q.P, 0)).toBeCloseTo((d.wu * (d.span / 1000) * 2.4) / 2, 3);
    expect(u.ends.every((e) => !e.held && e.column === null)).toBe(true);
  });
  it("says how far a foot is from its beam, and finds none too far away", () => {
    const s = at(900);
    expect(stairSupports(s, designStair(s, inputs), one)!.floor!.gap).toBe(900);
    expect(stairSupports(at(2500), designStair(at(2500), inputs), one)!.floor).toBeNull();
  });
  it("a column at an end of the landing beam holds it", () => {
    const s = at(0), d = designStair(s, inputs), c = layout.columns[0], x = beam.a.x + 2400 + 1200;
    const u = stairSupports(s, d, { ...one, columns: [{ ...c, id: "C9", at: { x, y: s.min.y } }] })!;
    expect(u.ends.filter((e) => e.held).map((e) => e.column)).toEqual(["C9"]);
  });
  it("a heavier floor beam comes out of it", () => {
    const s = at(0);
    const r = designStructure({ ...layout, stairs: [s] }, inputs);
    const id = r.stairs![0].supports!.floor!.beam;
    expect(r.beams.find((b) => b.id === id)!.vu).toBeGreaterThan(plain.beams.find((b) => b.id === id)!.vu);
  });
});
