// P-325 — a beam the 3-D analysis' forces were too much for was written in the calculation record as a shear stress of
// 0.48 against the code's 2.86 N/mm², "failing": on a real nine-storey residential building the engineer read a shear
// failure whose own figures passed. Its shear is judged on its shear; what stopped it is said as that.
import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { traceDesign } from "./codes/trace";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { BeamDesign, DesignResult } from "./types";

const d = parseDxf(sampleVillaDxf());
const inputs = { ...TEST_INPUTS, floors: 4 };
const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
const design = designStructure(layout, inputs);
const first = design.beams[0];
const withFirst = (over: Partial<BeamDesign>): DesignResult => ({ ...design, beams: design.beams.map((b) => (b.id === first.id ? { ...b, ...over } : b)) });
const of = (r: DesignResult) => traceDesign(r, inputs).filter((x) => x.subject.en.startsWith(`beam ${first.id}:`) || x.subject.en.includes(`(${first.id})`));

describe("a beam that is not carried is not written as failing in shear (P-325)", () => {
  it("the design as it is: no beam's shear line fails", () => {
    expect(traceDesign(design, inputs).filter((x) => x.subject.en.startsWith("beam ") && x.check && !x.check.ok)).toEqual([]);
  });

  it("not carried, with no word of what stopped it (a design made before): said as that, and no shear line of passing figures fails", () => {
    const lines = of(withFirst({ ok: false, notes: [...first.notes, "3d"] }));
    const said = lines.find((x) => x.subject.en.includes("does not carry its forces"))!;
    expect(said, "the beam is named as not carried").toBeTruthy();
    expect(said.subject.ar).toContain("لا يحمل قواها");
    expect(said.check!.ok).toBe(false);
    expect(said.rule).not.toMatch(/shear/);
    for (const x of lines.filter((q) => q.check?.unit === "N/mm²")) {
      expect(x.check!.demand).toBeLessThanOrEqual(x.check!.capacity);
      expect(x.check!.ok, "a shear line whose figures pass does not fail").toBe(true);
    }
  });

  it("stopped by bending in the 3-D check: one line, of bending, with the moment it had to carry and the most the section carries", () => {
    const lines = of(withFirst({ ok: false, notes: [...first.notes, "3d"], failed: { by: "bending", b: first.b, h: first.h, mu: 5000, vu: first.vu } }));
    expect(lines).toHaveLength(1);
    expect(lines[0].subject.en).toContain("no section carries it (bending)");
    expect(lines[0].check!.unit).toBe("kN·m");
    expect(lines[0].check!.demand).toBe(5000);
    expect(lines[0].check!.capacity).toBeLessThan(5000);
    expect(lines[0].check!.ok).toBe(false);
  });

  it("a beam truly over the code's most in shear still fails on its shear line", () => {
    const r = withFirst({ vu: 1e5 });
    const shear = traceDesign(r, inputs).filter((x) => x.subject.en.startsWith("beam ") && x.check?.unit === "N/mm²" && !x.check.ok);
    expect(shear.length).toBeGreaterThan(0);
    expect(shear[0].check!.demand).toBeGreaterThan(shear[0].check!.capacity);
  });
});
