// A column the design makes longer does not grow into the window beside it (P-318). The plans here are made up, and
// every distance is set by hand.
import { describe, expect, it } from "vitest";
import { faceShift, windowStops, withFaces, type WindowBox } from "./columnFace";
import { columnsInWindows, withWindowsSaid } from "./columnWindows";
import { columnRect, standAlong } from "./orientation";
import { designStructure } from "./design";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { Column, DesignInputs, DesignResult, Layout, Pt, Wall } from "./types";

const V = (x: number, y0 = 0, y1 = 10000): Wall => ({ orientation: "V", a: { x, y: y0 }, b: { x, y: y1 }, thickness: 250 }) as unknown as Wall;
const H = (y: number, x0 = 0, x1 = 10000): Wall => ({ orientation: "H", a: { x: x0, y }, b: { x: x1, y }, thickness: 250 }) as unknown as Wall;
const walls = [V(0), V(5000), V(10000), H(0), H(5000), H(10000)];
const col = (id: string, x: number, y: number, more: Partial<Column> = {}): Column => ({ id, xi: Math.round(x / 5000), yi: Math.round(y / 5000), at: { x, y } as Pt, inRoom: false, along: "X", ...more });
/** a window in the wall along y = `y`, from x0 to x1 */
const inH = (x0: number, x1: number, y = 0): WindowBox => ({ min: { x: x0, y: y - 125 }, max: { x: x1, y: y + 125 } });
/** a window in the wall along x = `x`, from y0 to y1 */
const inV = (y0: number, y1: number, x = 0): WindowBox => ({ min: { x: x - 125, y: y0 }, max: { x: x + 125, y: y1 } });

describe("a column beside a window (P-318)", () => {
  it("is held at the jamb of the nearest window in its own wall, and at no other", () => {
    const c = col("C1", 5000, 0);
    // a window 600 mm to its right in the wall it stands in
    expect(windowStops(c, [inH(5600, 7100)])).toEqual({ x: { at: 5600, out: 1, window: true } });
    // to its left; the nearer of two
    expect(windowStops(c, [inH(2000, 4300), inH(3000, 4600)])).toEqual({ x: { at: 4600, out: -1, window: true } });
    // a window of the wall that crosses it, up the plan: the other axis
    expect(windowStops(c, [inV(800, 2000, 5000)])).toEqual({ y: { at: 800, out: 1, window: true } });
    // not in its wall's line; too far for any section to reach; the column drawn inside the mark itself
    expect(windowStops(c, [inH(5600, 7100, 5000)])).toBeUndefined();
    expect(windowStops(c, [inH(6600, 8000)])).toBeUndefined();
    expect(windowStops(c, [inH(4800, 5600)])).toBeUndefined();
    // a round column, and one the engineer placed: as they are
    expect(windowStops(col("C2", 5000, 0, { arch: { w: 400, h: 400, round: true } }), [inH(5600, 7100)])).toBeUndefined();
  });

  it("grows away from the jamb: 25 × 190 with a window 600 mm away moves 350 mm, and a section that fits does not move", () => {
    const c = col("C1", 5000, 0, { face: windowStops(col("C1", 5000, 0), [inH(5600, 7100)]) });
    // half of 1900 is 950; the jamb is 600 from the axis: 350 the other way, the section ending at the jamb
    expect(faceShift(c, 950, 125)).toEqual({ x: -350, y: 0 });
    expect(columnRect(c, 250, 1900, "X")).toMatchObject({ minX: 3700, maxX: 5600 });
    expect(faceShift(c, 250, 125)).toEqual({ x: 0, y: 0 });
    // before, it stood 350 mm in the window
    expect(columnsInWindows({ columns: [col("C1", 5000, 0)] }, [{ id: "C1", b: 250, t: 1900 }], [inH(5600, 7100)])).toEqual([{ id: "C1", into: 350 }]);
    expect(columnsInWindows({ columns: [c] }, [{ id: "C1", b: 250, t: 1900 }], [inH(5600, 7100)])).toEqual([]);
  });

  it("is said by name when the wall has no room: windows 600 mm away on both sides of a 1.9 m column", () => {
    const two = [inH(5600, 7100), inH(2900, 4400)], c = col("C1", 5000, 0, { face: windowStops(col("C1", 5000, 0), two) });
    // held at the right jamb it reaches 1300 to the left, 700 past the left jamb at 600
    expect(columnsInWindows({ columns: [c] }, [{ id: "C1", b: 250, t: 1900 }], two)).toEqual([{ id: "C1", into: 700 }]);
    const said = withWindowsSaid({ columns: [c], windows: two } as unknown as Layout, { columns: [{ id: "C1", b: 250, t: 1900 }], warnings: [] } as unknown as DesignResult);
    expect(said.warnings).toEqual(["column-in-window:C1 (70)"]);
    // a short column between the same windows stands clear: nothing is said
    expect(withWindowsSaid({ columns: [c], windows: two } as unknown as Layout, { columns: [{ id: "C1", b: 250, t: 800 }], warnings: [] } as unknown as DesignResult).warnings).toEqual([]);
  });

  it("changes nothing in a building with no window beside a column; the façade's face wins on its own axis", () => {
    const inputs: DesignInputs = { ...TEST_INPUTS, floors: 6 }, base = standAlong(proposeLayout(walls, [], inputs), walls);
    expect(withFaces(base, walls, inputs)).toBe(base);
    expect(withFaces(base, walls, inputs, []).columns.every((c) => !c.face)).toBe(true);
    const far = withFaces(base, walls, inputs, [inH(7000, 8000, 2500)]);
    expect(far.columns.every((c) => !c.face)).toBe(true);
    const site = { ...inputs, site: { outer: [], inner: [], t: 250, yard: 2400 } } as DesignInputs, east = base.columns.find((c) => c.at.x === 10000 && c.at.y === 5000)!;
    const both = withFaces(base, walls, site, [inH(8000, 9400, 5000)]).columns.find((c) => c.id === east.id)!;
    expect(both.face!.x).toEqual({ at: 10125, out: 1 });
  });

  it("the design holds the moment of standing off the axis, and names the columns it moved", () => {
    const inputs: DesignInputs = { ...TEST_INPUTS, floors: 6 }, base = standAlong(proposeLayout(walls, [], inputs), walls), plain = designStructure(base, inputs);
    // a window 300 mm from the axis of every column, in the wall its long side runs along, on the side of the plan's middle
    const windows = base.columns.map((c) => { const X = c.along === "X", s = (X ? c.at.x : c.at.y) < 5000 ? 1 : -1, a = (X ? c.at.x : c.at.y) + s * 300, b = a + s * 1200; return X ? inH(Math.min(a, b), Math.max(a, b), c.at.y) : inV(Math.min(a, b), Math.max(a, b), c.at.x); });
    const held = withFaces(base, walls, inputs, windows), r = designStructure(held, inputs);
    // as designed before, some sections stood in those windows (the long ones)
    const before = columnsInWindows(base, plain.columns, windows);
    expect(before.length).toBeGreaterThan(0);
    // now none does, or it is said; and each moved column is named and carries its moment
    const still = columnsInWindows(held, r.columns, windows), moved = r.warnings.find((w) => w.startsWith("column-clear-of-window:"));
    expect(still.length === 0 || r.warnings.some((w) => w.startsWith("column-in-window:"))).toBe(true);
    expect(moved).toBeTruthy();
    for (const id of moved!.split(":")[1].split("، ")) {
      const m = r.faceMoments![id], now = r.columns.find((c) => c.id === id)!;
      expect(m.mX + m.mY + m.mXTop + m.mYTop).toBeGreaterThan(0);
      expect(Math.abs(now.gravity!.mX) + Math.abs(now.gravity!.mY)).toBeGreaterThanOrEqual(m.mX + m.mY);
    }
    expect(r.warnings.some((w) => w.startsWith("column-inside-face:"))).toBe(false);
  });
});
