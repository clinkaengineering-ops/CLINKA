// P-322 — a concrete wall the architect drew (30 × 416 cm) came out of the design 105 × 420: the rule "no longer than four
// times its width", written for the sections the design chooses, was put on the section the architect drew, and widened
// it until it fitted. Seen on 150 of 640 real drawings designed (a side of 2 m or more in a four-storey building).
import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";

const d = parseDxf(sampleVillaDxf());
const layout = proposeLayout(detectWalls(d), detectDoors(d), TEST_INPUTS);
const inputs = { ...TEST_INPUTS, floors: 4 };
const drawn = (w: number, h: number) => ({ ...layout, columns: layout.columns.map((c, i) => (i === 0 ? { ...c, arch: { w, h } } : c)) });
const first = (l: typeof layout) => designStructure(l, inputs).columns.find((c) => c.id === layout.columns[0].id)!;

describe("a wall the architect drew keeps the thickness he drew (P-322)", () => {
  it("drawn 30 × 416 cm, it is designed 30 cm thick: not widened to a quarter of its length", () => {
    const c = first(drawn(300, 4160));
    expect(Math.max(c.b, c.t)).toBe(4200);
    expect(Math.min(c.b, c.t)).toBe(300);
    expect(c.ok).toBe(true);
  });

  it("drawn the other way round (380 × 40 cm), the same: 40 cm thick", () => {
    const c = first(drawn(3800, 400));
    expect(Math.max(c.b, c.t)).toBe(3800);
    expect(Math.min(c.b, c.t)).toBe(400);
  });

  it("an ordinary drawn column (30 × 60) is designed as it was before", () => {
    const c = first(drawn(300, 600)), plain = first(layout);
    expect(Math.min(c.b, c.t)).toBeGreaterThanOrEqual(300);
    expect(Math.max(c.b, c.t)).toBeLessThanOrEqual(Math.max(700, Math.max(plain.b, plain.t)));
  });

  it("a section the design chooses itself is still no longer than four times its width", () => {
    for (const c of designStructure(layout, { ...inputs, floors: 12 }).columns) expect(Math.max(c.b, c.t)).toBeLessThanOrEqual(4 * Math.min(c.b, c.t));
  });
});
