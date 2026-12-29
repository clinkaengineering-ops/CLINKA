// A façade's column that the design makes longer than the architect drew it stays inside the façade, and pays for it.
import { describe, expect, it } from "vitest";
import { columnFaces, faceMoments, faceShift, settleFaces, withFaces } from "./columnFace";
import { columnRect, standAlong } from "./orientation";
import { designStructure } from "./design";
import { columnSteelWithMoments } from "./columnPM";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { Column, DesignInputs, DesignResult, Layout, Pt, Wall } from "./types";

const V = (x: number, y0 = 0, y1 = 10000): Wall => ({ orientation: "V", a: { x, y: y0 }, b: { x, y: y1 }, thickness: 250 }) as unknown as Wall;
const H = (y: number, x0 = 0, x1 = 10000): Wall => ({ orientation: "H", a: { x: x0, y }, b: { x: x1, y }, thickness: 250 }) as unknown as Wall;
const inside = [[true, true], [true, true]], walls = [V(0), V(5000), V(10000), H(0), H(5000), H(10000)];
const col = (id: string, xi: number, yi: number, more: Partial<Column> = {}): Column => ({ id, xi, yi, at: { x: xi * 5000, y: yi * 5000 } as Pt, inRoom: false, along: "X", ...more });

describe("a façade's columns inside its outer face", () => {
  it("P-273: the outer face is held on the sides that are outside, and nowhere else", () => {
    expect(columnFaces({ inside }, col("C1", 2, 1), walls)).toEqual({ x: { at: 10125, out: 1 } });
    expect(columnFaces({ inside }, col("C2", 0, 0), walls)).toEqual({ x: { at: -125, out: -1 }, y: { at: -125, out: -1 } });
    expect(columnFaces({ inside }, col("C3", 1, 1), walls)).toBeUndefined();
    // a round column, one turned with its wall, one the engineer placed: as they are drawn
    expect(columnFaces({ inside }, col("C4", 2, 1, { arch: { w: 400, h: 400, round: true } }), walls)).toBeUndefined();
  });
  it("P-273: a 30×100 column on the east façade grows inwards; one that fits its wall does not move", () => {
    const c = col("C1", 2, 1, { face: { x: { at: 10125, out: 1 } } });
    // half of 1000 is 500, the face is 125 from the axis: 375 inwards
    expect(columnRect(c, 300, 1000, "X")).toEqual({ minX: 9125, maxX: 10125, minY: 4850, maxY: 5150 });
    expect(faceShift(c, 125, 250)).toEqual({ x: 0, y: 0 });
    expect(columnRect({ ...c, face: undefined }, 300, 1000, "X")).toEqual({ minX: 9500, maxX: 10500, minY: 4850, maxY: 5150 });
  });
  it("P-273: the moments by hand: a floor's reaction on its arm, and the load above on the section's step", () => {
    const c = col("C1", 2, 1, { face: { x: { at: 10125, out: 1 } } }), inputs = { ...TEST_INPUTS, floors: 4 } as DesignInputs;
    const design = { columns: [{ id: "C1", type: "C1", b: 300, t: 1000, pu: 2000 }] } as unknown as DesignResult;
    const levels = [{ type: "C1", count: 1, levels: [{ fromFloor: 1, toFloor: 2, b: 300, t: 1000 }, { fromFloor: 3, toFloor: 4, b: 300, t: 600 }] }] as never;
    // arms 375 below and 175 above, 500 kN a floor. At the step: (500 × 0.375 + 1000 × 0.200) / 2 = 193.75; top: 500 × 0.175 = 87.5
    expect(faceMoments({ columns: [c] } as unknown as Layout, design, inputs, levels)).toEqual({ C1: { mX: 194, mY: 0, mXTop: 88, mYTop: 0 } });
  });
  it("P-273: the design holds those moments; a building without site works is designed once, as it was", () => {
    const inputs: DesignInputs = { ...TEST_INPUTS, floors: 6 }, base = standAlong(proposeLayout(walls, [], inputs), walls);
    expect(withFaces(base, walls, inputs)).toBe(base);
    const plain = designStructure(base, inputs);
    expect(plain.faceMoments).toBeUndefined();
    let calls = 0;
    settleFaces(base, inputs, (i) => { calls++; return designStructure(base, i); });
    expect(calls).toBe(1);
    const faced = { ...base, columns: base.columns.map((c) => ({ ...c, face: columnFaces(base, c, walls) })) }, r = designStructure(faced, inputs);
    expect(Object.keys(r.faceMoments ?? {}).length).toBeGreaterThan(0);
    expect(r.warnings.some((w) => w.startsWith("column-face-review"))).toBe(false);
    for (const [id, m] of Object.entries(r.faceMoments!)) {
      const now = r.columns.find((c) => c.id === id)!;
      expect(now.ok).toBe(true);
      expect(Math.abs(now.gravity!.mX) + Math.abs(now.gravity!.mY)).toBeGreaterThanOrEqual(m.mX + m.mY);
      // its own bars carry the load with the moments in it, by the column's interaction
      const X = faced.columns.find((c) => c.id === id)!.along === "X", g = now.gravity!, need = columnSteelWithMoments(now.b, now.t, now.pu, X ? g.dX : g.dY, X ? g.dY : g.dX, inputs.fcu, inputs.fy);
      expect(need).not.toBeNull();
      expect(now.bars.area).toBeGreaterThanOrEqual(need! - 1);
    }
  });
});
