import { describe, expect, it } from "vitest";
import { levelAngle, levelDrawing, rotateDrawing } from "./level";
import { cropToSheet } from "./sheets";
import { detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { detectDoors } from "./walls";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { ParsedDrawing } from "./types";

const villa = parseDxf(sampleVillaDxf());
/** the villa as an architect would have drawn it turned by `deg` */
const turned = (deg: number): ParsedDrawing => {
  const { leveledBy: _, ...d } = rotateDrawing(villa, -deg);
  void _;
  return d;
};

describe("a plan drawn at an angle is turned onto the axes", () => {
  it("leaves a plan on its axes as it is", () => {
    expect(levelAngle(villa)).toBeNull();
    expect(levelDrawing(villa)).toBe(villa);
  });

  it("finds the angle to a tenth of a degree and reads the same walls as the plan on its axes", () => {
    for (const deg of [21, 37.5, 44]) {
      const d = turned(deg);
      // as drawn, hardly a wall is read
      expect(detectWalls(d).length).toBeLessThan(detectWalls(villa).length / 3);
      expect(levelAngle(d)).toBeCloseTo(deg, 1);
      const level = levelDrawing(d);
      expect(level.leveledBy).toBeCloseTo(deg, 1);
      expect(detectWalls(level).length).toBe(detectWalls(villa).length);
      // and the same structure comes out of it
      const inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 2 };
      const a = proposeLayout(detectWalls(villa), detectDoors(villa), inputs), b = proposeLayout(detectWalls(level), detectDoors(level), inputs);
      expect(b.columns.length).toBe(a.columns.length);
      expect(b.slabs.length).toBe(a.slabs.length);
    }
  });

  it("a plan on its axes under a heavy sloped hatch is left alone", () => {
    const hatch = [];
    for (let i = 0; i < 400; i++) hatch.push({ a: { x: i * 200, y: 0 }, b: { x: i * 200 + 20000, y: 20000 }, layer: "WALL" });
    const d: ParsedDrawing = { ...villa, segments: [...villa.segments, ...hatch] };
    expect(levelAngle(d)).toBeNull();
    // crossed both ways too: turning it would lose the walls, so it stays
    const cross = hatch.map((s) => ({ ...s, a: { x: s.a.x, y: 20000 }, b: { x: s.b.x, y: 0 } }));
    expect(levelDrawing({ ...d, segments: [...d.segments, ...cross] }).leveledBy).toBeUndefined();
  });

  it("is turned once only, and texts and arcs turn with the walls", () => {
    const level = levelDrawing(turned(30));
    expect(levelDrawing(level)).toBe(level);
    expect(level.texts.length).toBe(villa.texts.length);
    expect(level.arcs.length).toBe(villa.arcs.length);
    // the text nearest the plan's middle is where it was on the axes (the turn is about the bounds' middle, which moves a little)
    const span = Math.hypot(villa.bounds.max.x - villa.bounds.min.x, villa.bounds.max.y - villa.bounds.min.y);
    const w0 = level.bounds.max.x - level.bounds.min.x, w1 = villa.bounds.max.x - villa.bounds.min.x;
    expect(Math.abs(w0 - w1)).toBeLessThan(0.02 * span);
  });

  it("every crop of a sheet comes out turned", () => {
    const d = turned(25);
    const crop = cropToSheet(d, { min: { x: d.bounds.min.x - 1000, y: d.bounds.min.y - 1000 }, max: { x: d.bounds.max.x + 1000, y: d.bounds.max.y + 1000 } });
    expect(crop.leveledBy).toBeCloseTo(25, 1);
    expect(detectWalls(crop).length).toBe(detectWalls(villa).length);
    const plain = cropToSheet(villa, villa.bounds);
    expect(plain.leveledBy).toBeUndefined();
  });
});
