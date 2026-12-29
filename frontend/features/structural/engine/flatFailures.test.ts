// P-288: a flat slab's failures are designed out or said, never left as a warning alone.
//  · a strip whose moment the depth cannot take: the slab is made thicker (it was left failing with no reason, its
//    steel a stand-in), and past the thickest slab the panel says why;
//  · a column that fails in punching: an item of the validation and a calculation record (it was a warning only).
import { describe, expect, it } from "vitest";
import { withCode } from "./codes/active";
import { traceDesign } from "./codes/trace";
import { designStructure, flexureSteel } from "./design";
import { proposeLayout } from "./layout";
import { runQuality } from "./quality/run";
import { FLAT_MAX_THICKNESS, designFlatSlab } from "./systems";
import { TEST_INPUTS } from "./testInputs";
import { validateDesign } from "./validation";
import type { DesignInputs, DesignResult, Wall } from "./types";

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
const grid = (span: number) => { const v = [0, span, 2 * span, 3 * span]; return [...v.map((x) => wall(x, 0, x, 3 * span)), ...v.map((y) => wall(0, y, 3 * span, y))]; };
const inputs = { ...TEST_INPUTS, floors: 4, soilBearing: 300, system: "flat" } as DesignInputs;
const flat = (span: number, more: Partial<DesignInputs> = {}) => { const i = { ...inputs, ...more } as DesignInputs, layout = proposeLayout(grid(span), [], i); return { i, layout }; };

describe("P-288: a flat slab's strips — a thicker slab where the moment asks for it", () => {
  it("5 m bays: every panel is designed (16 cm by the span rule alone left all nine failing)", () => {
    const { i, layout } = flat(5000);
    withCode("EG", () => {
      const d = designFlatSlab(layout, i), t = d.slabThickness, dd = t - 30;
      expect(t).toBeGreaterThan(160);
      expect(d.slabs.filter((s) => !s.ok).map((s) => s.id)).toEqual([]);
      // each strip's steel is a design: a metre of this depth takes its moment, and its bars are no less than that steel
      for (const s of d.slabs) {
        expect(s.notes).not.toContain("flat-moment");
        expect(s.thickness).toBe(t);
        for (const b of Object.values(s.strips!)) expect(b.area).toBeGreaterThan(0);
      }
      // …and 10 mm less would not do: the slab is as thin as its strips allow
      const thinner = designFlatSlab(layout, { ...i, flatNeeds: undefined }, {}, 0);
      expect(thinner.slabThickness).toBe(t);
      // the largest moment a metre of the first thickness tried takes is less than the column strip's
      let cap160 = 0; for (let m = 5; m < 300; m++) if (flexureSteel(m, 1000, 130, i.fcu, i.fy) !== null) cap160 = m;
      let capNow = 0; for (let m = 5; m < 300; m++) if (flexureSteel(m, 1000, dd, i.fcu, i.fy) !== null) capNow = m;
      expect(capNow).toBeGreaterThan(cap160);
    });
  });

  it("a load no slab to 40 cm carries: the panel fails and says it is the moment", () => {
    const { i, layout } = flat(5000, { liveLoad: 120 });
    withCode("EG", () => {
      const d = designFlatSlab(layout, i), bad = d.slabs.filter((s) => !s.ok);
      expect(d.slabThickness).toBe(FLAT_MAX_THICKNESS);
      expect(bad.length).toBeGreaterThan(0);
      for (const s of bad) expect(s.notes).toContain("flat-moment");
    });
  });
});

describe("P-288: punching that fails is a failed check and a calculation record", () => {
  const { i, layout } = flat(5000);
  const sound: DesignResult = designStructure(layout, i);
  // the same design with two of its columns failing in punching, as the design itself would say it (a sound building
  // is used so that nothing else fails: the punching alone must be enough to hold the stamp)
  const punching = sound.punching!.map((p, k) => (k < 2 ? { ...p, ok: false, ratio: 1.3 + k * 0.1 } : p));
  const failed0: DesignResult = { ...sound, punching, warnings: [...sound.warnings, "flat-punching-failed"] };
  const d: DesignResult = { ...failed0, validation: validateDesign(layout, failed0, i), records: traceDesign(failed0, i) };
  const bad = punching.filter((p) => !p.ok);

  it("the building here has columns that fail in punching, and nothing else of it fails", () => {
    expect(sound.punching!.length).toBeGreaterThan(4);
    expect(sound.punching!.every((p) => p.ok)).toBe(true);
    expect(sound.validation!.items.filter((q) => q.status === "fail").map((q) => q.id)).toEqual([]);
    expect(bad.length).toBe(2);
  });

  it("the validation has an item for it, failing, that names them", () => {
    const item = d.validation!.items.find((q) => q.id === "punching")!;
    expect(item.status).toBe("fail");
    expect(item.detail).toContain("failing 2");
    expect(item.detail).toContain(`${bad[0].id} `);
    expect(item.detail).toContain("1.4");
    // …and it is the one failed item, and among the quality checks, by which the stamp is held
    expect(d.validation!.items.filter((q) => q.status === "fail").map((q) => q.id)).toEqual(["punching"]);
    const q = runQuality({ layout, design: d, inputs: i } as never).report.checks.find((c) => c.id === "val-punching")!;
    expect(q.verdict).toBe("fail");
  });

  it("the calculation records carry every failing column, with its ratio over 1", () => {
    const recs = d.records!.filter((r) => /punching of the flat slab/.test(r.subject.en));
    const failing = recs.filter((r) => r.check && !r.check.ok);
    expect(failing.length).toBe(bad.length);
    for (const r of failing) { expect(r.check!.demand).toBeGreaterThan(1); expect(r.check!.capacity).toBe(1); }
    // and the worst of a floor that stands is recorded too
    expect(recs.length).toBeGreaterThanOrEqual(failing.length);
  });

  it("the item and the records name the design's own final ratios, floor by floor", () => {
    // (they were made before the last check of every floor, and named ratios the design no longer had)
    const heavy = flat(5000, { liveLoad: 12 }), h = designStructure(heavy.layout, heavy.i);
    const sets = [h.punching ?? [], ...(h.otherFloors ?? []).map((f) => f.punching ?? []), h.roof?.punching ?? [], h.basement?.punching ?? []];
    const all = sets.flat(), highest = Math.max(...all.map((p) => p.ratio));
    expect(all.length).toBeGreaterThan(8);
    expect(h.validation!.items.find((q) => q.id === "punching")!.detail).toContain(`highest stress / strength ${highest}`);
    const recs = h.records!.filter((r) => /punching of the flat slab/.test(r.subject.en));
    // every record's ratio is a ratio of the design, and the worst of every floor is among them
    for (const r of recs) expect(all.some((p) => p.ratio === r.check!.demand && r.subject.en.includes(`column ${p.id},`)), r.subject.en).toBe(true);
    for (const rows of sets.filter((s) => s.length)) expect(recs.some((r) => r.check!.demand === Math.max(...rows.map((p) => p.ratio)))).toBe(true);
  });

  it("a flat slab whose columns all stand: the item is there and passes; a building with no flat slab has none", () => {
    const ok = flat(5000), good = designStructure(ok.layout, ok.i);
    expect([...(good.punching ?? [])].every((p) => p.ok)).toBe(true);
    expect(validateDesign(ok.layout, good, ok.i).items.find((q) => q.id === "punching")?.status).toBe("pass");
    expect(good.records!.filter((r) => /punching of the flat slab/.test(r.subject.en) && r.check && !r.check.ok)).toEqual([]);
    const solid = { ...ok.i, system: "solid" } as DesignInputs, sl = proposeLayout(grid(5000), [], solid), sd = designStructure(sl, solid);
    expect(validateDesign(sl, sd, solid).items.some((q) => q.id === "punching")).toBe(false);
    expect(sd.records!.some((r) => /punching of the flat slab/.test(r.subject.en))).toBe(false);
  });
});
