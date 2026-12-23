// Stairs as architects really draw them: treads at an angle, treads drawn as two lines, wide entrance steps,
// stairs that turn — and what could not be read is said, not dropped. (Found on a real mosque: of seven stair
// drawings on the architect's own "stairs" layer, one was read.)
import { describe, expect, it } from "vitest";
import { findFlights, findStairs, findSteps, findUnreadStairs, STAIR_LAYER } from "./stairs";
import type { ParsedDrawing, Pt, Segment } from "./types";

const drawing = (segments: Segment[], texts: { text: string; at: Pt }[] = []): ParsedDrawing =>
  ({ segments, arcs: [], texts, layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "header", bounds: { min: { x: 0, y: 0 }, max: { x: 50000, y: 50000 } } }) as unknown as ParsedDrawing;

/** treads of a flight: `n` lines `width` long, `going` apart, the first at `o`; the treads run at `deg` from X */
function flight(o: Pt, n: number, width: number, going: number, deg: number, layer = "A-WALL", double = 0): Segment[] {
  const r = (deg * Math.PI) / 180, ux = Math.cos(r), uy = Math.sin(r), nx = -uy, ny = ux;
  const out: Segment[] = [];
  for (let k = 0; k < n; k++) for (const extra of double ? [0, double] : [0]) {
    const s = k * going + extra;
    out.push({ a: { x: o.x + nx * s, y: o.y + ny * s }, b: { x: o.x + nx * s + ux * width, y: o.y + ny * s + uy * width }, layer });
  }
  return out;
}

describe("treads at an angle", () => {
  it("a flight along a sloped wall is found, with its angle and its four corners", () => {
    const d = drawing(flight({ x: 10000, y: 10000 }, 10, 1100, 280, 35));
    const fl = findFlights(d);
    expect(fl).toHaveLength(1);
    expect(fl[0].treads).toBe(10);
    expect(fl[0].going).toBe(280);
    expect(fl[0].width).toBe(1100);
    expect(fl[0].angle).toBe(35);
    expect(fl[0].poly).toHaveLength(4);
    const st = findStairs(d);
    expect(st).toHaveLength(1);
    expect(st[0].angle).toBe(35);
  });

  it("the flights along X and Y are read as before: no angle, the same numbers", () => {
    const d = drawing([...flight({ x: 0, y: 0 }, 9, 1200, 300, 0), ...flight({ x: 1400, y: 0 }, 9, 1200, 300, 0)]);
    const st = findStairs(d);
    expect(st).toHaveLength(1);
    expect(st[0].flights).toHaveLength(2);
    expect(st[0].flights.every((f) => f.angle === undefined && f.dir === "Y" && f.treads === 9 && f.going === 300)).toBe(true);
    expect(st[0].angle).toBeUndefined();
  });

  it("a paving pattern at an angle is not a stair: its lines are far longer than a flight is wide", () => {
    const d = drawing(flight({ x: 10000, y: 10000 }, 20, 6000, 300, 45));
    expect(findFlights(d)).toHaveLength(0);
  });
});

describe("on a layer the architect named for stairs", () => {
  it("the name is recognised in Arabic and English", () => {
    for (const l of ["stairs", "A-STAIR", "سلم", "السلالم", "درج"]) expect(STAIR_LAYER.test(l), l).toBe(true);
    for (const l of ["A-WALL", "columns", "text"]) expect(STAIR_LAYER.test(l), l).toBe(false);
  });

  it("steps drawn 222 mm apart are read (they fell on the 220 mm limit and were lost)", () => {
    const uneven = flight({ x: 0, y: 0 }, 6, 1500, 222, 90, "stairs");
    uneven[2] = { ...uneven[2], a: { ...uneven[2].a, x: uneven[2].a.x + 4 }, b: { ...uneven[2].b, x: uneven[2].b.x + 4 } }; // 218 then 226 mm
    expect(findFlights(drawing(uneven)).map((f) => f.treads)).toEqual([6]);
    // the same lines on an unnamed layer keep the usual limits
    expect(findFlights(drawing(uneven.map((s) => ({ ...s, layer: "0" }))))).toHaveLength(0);
  });

  it("a tread drawn as two lines 5 cm apart (a timber tread) is one tread", () => {
    const d = drawing(flight({ x: 10000, y: 10000 }, 9, 1000, 300, 135, "stairs", 50));
    const fl = findFlights(d);
    expect(fl).toHaveLength(1);
    expect(fl[0].treads).toBe(9);
    expect(fl[0].going).toBe(300);
    // along X the same double lines are read on the stairs layer (the pass by the layer's name)
    const straight = findFlights(drawing(flight({ x: 10000, y: 10000 }, 9, 1000, 300, 0, "stairs", 50)));
    expect(straight.map((f) => [f.treads, f.going, f.byLayer])).toEqual([[9, 300, true]]);
  });
});

describe("steps and stairs", () => {
  it("the wide steps of an entrance — two lines end to end — are one flight of steps, not a dog-leg stair", () => {
    // 6 treads, 3.06 m wide, drawn as two 1.53 m lines side by side
    const d = drawing([...flight({ x: 0, y: 0 }, 6, 1530, 223, 0, "stairs"), ...flight({ x: 1530, y: 0 }, 6, 1530, 223, 0, "stairs")]);
    expect(findStairs(d)).toHaveLength(0);
    const steps = findSteps(d);
    expect(steps).toHaveLength(1);
    expect(steps[0].treads).toBe(6);
    expect(steps[0].width).toBe(3060);
  });

  it("a dog-leg stair of two full flights stays a stair", () => {
    const d = drawing([...flight({ x: 0, y: 0 }, 9, 1200, 300, 0, "stairs"), ...flight({ x: 1200, y: 0 }, 9, 1200, 300, 0, "stairs")]);
    expect(findStairs(d)).toHaveLength(1);
    expect(findSteps(d)).toHaveLength(0);
  });

  it("a few steps are listed, never dropped in silence", () => {
    const d = drawing(flight({ x: 0, y: 0 }, 5, 1400, 280, 0));
    expect(findStairs(d)).toHaveLength(0);
    expect(findSteps(d).map((s) => s.treads)).toEqual([5]);
  });

  it("a stair that turns is one stair: a flight in another direction touching it joins it", () => {
    // two flights along Y side by side, and a third along X starting where they end
    const d = drawing([...flight({ x: 1000, y: 0 }, 8, 1000, 280, 0), ...flight({ x: 2200, y: 0 }, 7, 1000, 280, 0), ...flight({ x: 900, y: 2100 }, 5, 1000, 280, 90)]);
    const st = findStairs(d);
    expect(st).toHaveLength(1);
    expect(st[0].flights).toHaveLength(3);
    expect(st[0].flights.reduce((a, f) => a + f.treads, 0)).toBe(20);
    expect(findSteps(d)).toHaveLength(0);
    // the longest flight leads
    expect(st[0].flights[0].treads).toBe(8);
  });

  it("a stair far from another is its own", () => {
    const d = drawing([...flight({ x: 0, y: 0 }, 9, 1200, 300, 0), ...flight({ x: 20000, y: 0 }, 9, 1200, 300, 90)]);
    expect(findStairs(d)).toHaveLength(2);
  });
});

describe("what could not be read is said", () => {
  it("a drawing on the stairs layer that is no stair the platform reads: listed for the engineer", () => {
    // a fan of winders: lines of different lengths in different directions
    const fan: Segment[] = [];
    for (let k = 0; k < 9; k++) { const a = (k * 12 * Math.PI) / 180; fan.push({ a: { x: 30000, y: 30000 }, b: { x: 30000 + 1500 * Math.cos(a), y: 30000 + 1500 * Math.sin(a) }, layer: "stairs" }); }
    const d = drawing(fan);
    const stairs = findStairs(d), steps = findSteps(d);
    const unread = findUnreadStairs(d, [...stairs, ...steps]);
    expect(stairs.length + steps.length).toBe(0);
    expect(unread).toHaveLength(1);
    expect(unread[0].by).toBe("layer");
    expect(unread[0].items).toBe(9);
  });

  it("what was read is not listed again", () => {
    const d = drawing(flight({ x: 0, y: 0 }, 10, 1200, 300, 0, "stairs"));
    expect(findUnreadStairs(d, findStairs(d))).toHaveLength(0);
  });

  it("a word that names a stair where none was found", () => {
    const d = drawing(flight({ x: 0, y: 0 }, 10, 1200, 300, 0), [{ text: "سلم خشبي", at: { x: 30000, y: 30000 } }, { text: "غرفة السلم والخدمات العامة للمبنى", at: { x: 40000, y: 40000 } }]);
    const unread = findUnreadStairs(d, findStairs(d));
    expect(unread).toHaveLength(1);
    expect(unread[0].by).toBe("word");
    expect(unread[0].word).toBe("سلم خشبي");
  });

  it("an arrow or a break line alone on the layer is not a stair", () => {
    const d = drawing([{ a: { x: 0, y: 0 }, b: { x: 900, y: 0 }, layer: "stairs" }, { a: { x: 900, y: 0 }, b: { x: 800, y: 60 }, layer: "stairs" }, { a: { x: 900, y: 0 }, b: { x: 800, y: -60 }, layer: "stairs" }]);
    expect(findUnreadStairs(d, [])).toHaveLength(0);
  });
});
