// P-285: stirrups in zones along a beam — the middle half of the span for 0.8 of the largest shear, and only where the
// load is spread along the span and the earthquake's shear is taken whole
import { describe, expect, it } from "vitest";
import { barSchedule } from "./bbs";
import { withCode } from "./codes/active";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { beamStirrups, parseStirrups, shearCapacity, shearDepth, stirrupLabel, stirrupLegs, stirrupsOfSize } from "./stirrups";
import { END_ZONE, MID_SHEAR, middleStirrups, midShear, stirrupCount, stirrupsShown, zoneStirrups } from "./stirrupZones";
import { TEST_INPUTS } from "./testInputs";
import type { Beam, BeamDesign, DesignInputs, DesignResult } from "./types";
import { detectDoors, detectWalls } from "./walls";

const inputs = { ...TEST_INPUTS, buildingType: "villa", floors: 3 } as DesignInputs;
const villa = (() => {
  const d = parseDxf(sampleVillaDxf()), walls = detectWalls(d), layout = proposeLayout(walls, detectDoors(d), inputs), design = designStructure(layout, inputs);
  const set = buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" });
  const schedule = (of: DesignResult) => barSchedule(layout, of, inputs, set.levels, { footings: set.raft ? [] : set.footings, ties: set.ties, raft: set.raft });
  return { layout, design, set, schedule };
})();
const floors = (d: DesignResult) => [d.beams, d.roof?.beams ?? [], ...(d.otherFloors ?? []).map((f) => f.beams), d.basement?.beams ?? []];
// (the same order as the tags of the 3-D analysis: F, R, O1 …, GF)
const one = (d: DesignResult): DesignResult => {
  const off = (bs: BeamDesign[]) => bs.map((b) => ({ ...b, stirrupsMid: undefined }));
  return { ...d, beams: off(d.beams), ...(d.roof ? { roof: { ...d.roof, beams: off(d.roof.beams) } } : {}) };
};
const beam = (more: Partial<BeamDesign> = {}): BeamDesign => ({ id: "b1", type: "B1", b: 250, h: 600, length: 5000, wu: 40, mPos: 80, mNeg: 90, vu: 150, bottom: { count: 4, dia: 16, label: "4Φ16", area: 804 }, top: { count: 4, dia: 16, label: "4Φ16", area: 804 }, stirrups: "8Φ8/m'", ok: true, notes: [], ...more });
const lay = (more: Partial<Beam> = {}): Beam => ({ id: "b1", a: { x: 0, y: 0 }, b: { x: 5000, y: 0 }, axis: "X", line: 0, from: 0, to: 1, length: 5000, carriesWall: false, wallThickness: 0, contStart: false, contEnd: true, ...more });

describe("P-285: stirrups in zones along a beam", () => {
  it("why 0.8: a triangle of load on a continuous span leaves 0.78 of the end shear at the quarter span — a half would not be safe", () => {
    // W: the whole load, a triangle with its peak at mid-span. The inner support of a continuous beam takes 1.15 × W/2;
    // the load on the first quarter of the span is W/8.
    const W = 1, end = 1.15 * (W / 2), quarter = end - W / 8;
    expect(quarter / end).toBeCloseTo(0.783, 3);
    expect(MID_SHEAR).toBeGreaterThanOrEqual(quarter / end);
    expect(MID_SHEAR).toBe(0.8);
    expect(END_ZONE).toBe(0.25);
  });

  it("the stirrups of a given size follow the same rules as the beam's own: nothing changed in what a beam's ends get", () => {
    withCode("EG", () => {
      for (const [b, h] of [[250, 500], [250, 700], [300, 900], [500, 250], [1200, 250]]) for (let qu = 0.2; qu < 3.2; qu += 0.1) {
        const d = shearDepth(h), legs = stirrupLegs(b), sizes = [8, 10, 12].map((dia) => stirrupsOfSize(qu, b, d, 25, dia, legs)), first = sizes.find(Boolean);
        expect(beamStirrups(qu, b, d, 25), `${b}×${h} qu ${qu.toFixed(1)}`).toBe(first ? stirrupLabel(first) : null);
        // never further apart than 200 mm, never closer than 100
        for (const s of sizes) if (s) { expect(s.perM).toBeGreaterThanOrEqual(5); expect(s.perM).toBeLessThanOrEqual(10); }
      }
    });
  });

  it("the middle half is designed for 0.8 of the largest shear, of the design or of the 3-D analysis", () => {
    expect(midShear(beam(), lay(), { model: 120 }, false)).toBeCloseTo(0.8 * 150, 6);
    expect(midShear(beam(), lay(), { model: 170 }, false)).toBeCloseTo(0.8 * 170, 6);
  });

  it("the earthquake's and the wind's shear is taken whole in the middle half", () => {
    expect(midShear(beam(), lay(), { model: 150, lateral: 100 }, false)).toBeCloseTo(120, 6);
    expect(midShear(beam(), lay(), { model: 150, lateral: 140 }, false)).toBe(140);
  });

  it("one spacing all along: a point load, a wall in the span, a hall's grid, a bracket, a twisted beam, a beam the analysis did not see", () => {
    expect(midShear(beam(), lay(), { model: 150 }, true)).toBeNull();
    expect(midShear(beam(), lay(), { model: 150, split: true }, false)).toBeNull();
    expect(midShear(beam(), lay({ grid: true }), { model: 150 }, false)).toBeNull();
    expect(midShear(beam(), lay({ onSloped: { b: "holds" } }), { model: 150 }, false)).toBeNull();
    expect(midShear(beam(), lay({ corner: { a: "holds" } }), { model: 150 }, false)).toBeNull();
    expect(midShear(beam({ twist: { t: 10, v: 100, along: 300 } }), lay(), { model: 150 }, false)).toBeNull();
    expect(midShear(beam({ ok: false }), lay(), { model: 150 }, false)).toBeNull();
    expect(midShear(beam(), lay(), undefined, false)).toBeNull();
    expect(midShear(beam(), undefined, { model: 150 }, false)).toBeNull();
  });

  it("one type, one drawing: zoned only when every beam of the type may be, for the largest middle shear, in the end stirrups' size", () => {
    withCode("EG", () => {
      const heavy = beam({ id: "b1", vu: 190, stirrups: "10Φ8/m'" }), light = beam({ id: "b2", vu: 120, stirrups: "10Φ8/m'" });
      const found = new Map([["b1", { model: 190 }], ["b2", { model: 120 }]]), lays = [lay({ id: "b1" }), lay({ id: "b2" })];
      const out = zoneStirrups([heavy, light], lays, found, new Set(), 25);
      const mid = parseStirrups(out[0].stirrupsMid!)!, d = shearDepth(600);
      expect(out[1].stirrupsMid).toBe(out[0].stirrupsMid);
      expect([mid.dia, mid.legs]).toEqual([8, 2]);
      expect(mid.perM).toBeLessThan(10);
      // what the heavier beam needs for 0.8 × 190 kN, and the type takes it
      expect(mid.perM).toBe(stirrupsOfSize((0.8 * 190 * 1000) / (250 * d), 250, d, 25, 8, 2)!.perM);
      expect(out.map((b) => b.vMid)).toEqual([152, 96]);
      expect(shearCapacity(out[0].stirrupsMid!, 250, d, 25)).toBeGreaterThanOrEqual(152);
      // one of the two carries another beam: the type keeps one spacing — and a middle spacing of an earlier design is taken off
      const stale = zoneStirrups(out, lays, found, new Set(["b2"]), 25);
      expect(stale.map((b) => [b.stirrupsMid, b.vMid])).toEqual([[undefined, undefined], [undefined, undefined]]);
      // the least stirrups already: nothing to make lighter
      const least = zoneStirrups([beam({ vu: 40, stirrups: "5Φ8/m'" })], [lay()], new Map([["b1", { model: 40 }]]), new Set(), 25);
      expect(least[0].stirrupsMid).toBeUndefined();
    });
  });

  it("a middle spacing that is stale or no lighter is not used; the tables write ends/middle", () => {
    expect(middleStirrups({ stirrups: "8Φ8/m'", stirrupsMid: "5Φ8/m'" })).toBe("5Φ8/m'");
    expect(middleStirrups({ stirrups: "8Φ8/m'", stirrupsMid: "8Φ8/m'" })).toBeNull();
    expect(middleStirrups({ stirrups: "8Φ10/m'", stirrupsMid: "5Φ8/m'" })).toBeNull();
    expect(middleStirrups({ stirrups: "8Φ8/m' (4 legs)", stirrupsMid: "5Φ8/m'" })).toBeNull();
    expect(middleStirrups({ stirrups: "8Φ8/m'" })).toBeNull();
    expect(stirrupsShown({ stirrups: "8Φ8/m'", stirrupsMid: "5Φ8/m'" })).toBe("8/5Φ8/m'");
    expect(stirrupsShown({ stirrups: "10Φ8/m' (4 legs)", stirrupsMid: "6Φ8/m' (4 legs)" })).toBe("10/6Φ8/m' (4 legs)");
    expect(stirrupsShown({ stirrups: "8Φ8/m'" })).toBe("8Φ8/m'");
    // 5 m: 8/m over the two end quarters (2.5 m), 5/m over the middle half (2.5 m), and one to close
    expect(stirrupCount({ stirrups: "8Φ8/m'", stirrupsMid: "5Φ8/m'" }, 5)).toBe(20 + 13 + 1);
    expect(stirrupCount({ stirrups: "8Φ8/m'" }, 5)).toBe(41);
  });

  it("a designed building: every zoned beam's middle stirrups carry its middle shear, and its ends are what they were", () => {
    const tags = ["F", "R", ...(villa.design.otherFloors ?? []).map((_, k) => `O${k + 1}`), "GF"];
    const zoned = floors(villa.design).flatMap((bs, i) => bs.filter((b) => middleStirrups(b)).map((b) => ({ b, of: tags[i] })));
    expect(zoned.length).toBeGreaterThan(0);
    const shears = villa.design.model3d!.comparison!.beamsShear;
    withCode(inputs.profile, () => {
      for (const { b, of } of zoned) {
        const end = parseStirrups(b.stirrups)!, mid = parseStirrups(b.stirrupsMid!)!, d = shearDepth(b.h);
        expect([mid.dia, mid.legs], b.id).toEqual([end.dia, end.legs]);
        expect(mid.perM, b.id).toBeGreaterThanOrEqual(5);
        expect(b.vMid!, b.id).toBeGreaterThanOrEqual(MID_SHEAR * b.vu - 0.01);
        const own = shears.filter((x) => x.of === of && x.id.split(" ")[0] === b.id), lateral = Math.max(0, ...own.map((x) => x.lateral ?? 0));
        expect(own.length, b.id).toBe(1);
        expect(own[0].split, b.id).toBeUndefined();
        expect(b.vMid!, b.id).toBeGreaterThanOrEqual(lateral - 0.01);
        expect(shearCapacity(b.stirrupsMid!, b.b, d, inputs.fcu) * 1.02, b.id).toBeGreaterThanOrEqual(b.vMid!);
        // the end stirrups still carry the largest shear
        expect(shearCapacity(b.stirrups, b.b, d, inputs.fcu) * 1.02, b.id).toBeGreaterThanOrEqual(b.vu);
        expect(b.twist, b.id).toBeUndefined();
      }
    });
    // the calculation records say it, and the independent validation still passes the beams
    expect(villa.design.records!.some((r) => r.subject.en.includes("stirrups of the middle half of the span") && r.check?.ok)).toBe(true);
    expect(villa.design.records!.filter((r) => r.subject.en.includes("stirrups of the middle half of the span") && r.check && !r.check.ok)).toEqual([]);
  });

  it("the bar schedule counts the two spacings, and the sheets draw and write them", () => {
    const now = villa.schedule(villa.design), was = villa.schedule(one(villa.design));
    expect(now.totalKg).toBeLessThan(was.totalKg);
    // only the beams' stirrups changed, and by hand for one type and span
    const key = (r: (typeof now.rows)[number]) => `${r.element}|${r.mark}|${r.bar}|${r.dia}|${r.length}|${r.members}`;
    const before = new Map(was.rows.map((r) => [`${r.no}`, r]));
    const changed = now.rows.filter((r) => key(r) !== key(before.get(`${r.no}`)!) || r.perMember !== before.get(`${r.no}`)!.perMember);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every((r) => r.element === "beam" && r.bar === "stirrup")).toBe(true);
    const b = villa.design.beams.find((q) => middleStirrups(q))!, L = b.length / 1000, row = now.rows.find((r) => r.element === "beam" && r.mark === b.type && r.bar === "stirrup" && Math.abs(r.perMember - stirrupCount(b, L)) < 1e-9);
    expect(row, `${b.type} ${L} m`).toBeDefined();
    expect(stirrupCount(b, L)).toBe(Math.ceil(parseStirrups(b.stirrups)!.perM * L * 0.5) + Math.ceil(parseStirrups(b.stirrupsMid!)!.perM * L * 0.5) + 1);
    const texts = villa.set.sheets.flatMap((s) => (s.items as { k: string; en?: string }[]).flatMap((i) => (i.k === "text" ? [i.en ?? ""] : [])));
    expect(texts.some((t) => t.includes(`stirrups ${b.stirrups} in the end quarters of the span, ${b.stirrupsMid} in its middle half`))).toBe(true);
    expect(texts).toContain(stirrupsShown(b));
    expect(texts.some((t) => t.startsWith("Stirrups written a/b"))).toBe(true);
  });
});
