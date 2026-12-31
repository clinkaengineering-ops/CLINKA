// P-323 — a concrete wall whose ends' steel does not carry its bending was written in the calculation record as a shear
// stress of 0.14 against the code's 2.86 N/mm², "failing": 77 of 640 real drawings designed were stopped by a shear check
// whose own figures passed. Its shear is judged on its shear; its bending is said as bending.
import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { traceDesign } from "./codes/trace";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { DesignResult } from "./types";

const d = parseDxf(sampleVillaDxf());
const inputs = { ...TEST_INPUTS, floors: 4 };
const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
const design = designStructure(layout, inputs);
type Lateral = NonNullable<DesignResult["lateral"]>;
const wall = (id: string, over: Partial<Lateral["walls"][number]>) => ({ id, a: { x: 0, y: 0 }, b: { x: 2000, y: 0 }, dir: "X", length: 2000, thickness: 250, share: 0.5, vu: 60, mu: 300, web: "Φ10@200", ends: "10Φ25", endLength: 500, ok: true, notes: [], ...over }) as Lateral["walls"][number];
const withWalls = (walls: Lateral["walls"], cores: Lateral["cores"]): DesignResult => ({ ...design, lateral: { ...design.lateral!, walls, cores } });
const of = (r: DesignResult, id: string) => traceDesign(r, inputs).filter((x) => x.subject.en.startsWith(`shear wall ${id}`));

describe("a wall failing in bending is not written as failing in shear (P-323)", () => {
  const r = withWalls([wall("W1", { ok: false, notes: ["flexure"] }), wall("W2", {})], [{ legs: ["W1", "W2"], mx: 644, my: 1411, use: null as unknown as number, ok: false }]);

  it("its shear line passes on its own figures: 0.15 of 2.86 N/mm²", () => {
    const shear = of(r, "W1").find((x) => x.check!.unit === "N/mm²")!;
    expect(shear.rule).toMatch(/shear/);
    expect(shear.check!.demand).toBeLessThan(shear.check!.capacity);
    expect(shear.check!.ok).toBe(true);
  });

  it("its bending is said, as bending, with the core it belongs to, and fails", () => {
    const bend = of(r, "W1").find((x) => x.check!.unit === "M / capacity")!;
    expect(bend, "a line for the bending").toBeTruthy();
    expect(bend.rule).not.toMatch(/shear/);
    expect(bend.subject.en).toContain("does not carry its bending");
    expect(bend.subject.en).toContain("W1, W2");
    expect(bend.subject.ar).toContain("عزم الانحناء");
    expect(bend.check!.ok).toBe(false);
    expect(bend.check!.demand).toBeGreaterThan(bend.check!.capacity);
  });

  it("a wall that carries both has one line, passing; one that fails in shear still fails there", () => {
    expect(of(r, "W2")).toHaveLength(1);
    expect(of(r, "W2")[0].check!.ok).toBe(true);
    const s = withWalls([wall("W3", { ok: false, notes: ["shear"], vu: 5000 })], []);
    const lines = of(s, "W3");
    expect(lines).toHaveLength(1);
    expect(lines[0].check!.ok).toBe(false);
  });
});
