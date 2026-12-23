import { describe, expect, it } from "vitest";
import { findMinarets, findRoundStairs, roundStairOpenings } from "./specialElements";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import type { Arc, ParsedDrawing, Segment } from "./types";

const villa = parseDxf(sampleVillaDxf());
const seg = (x0: number, y0: number, x1: number, y1: number, layer = "STAIR"): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer });
const drawing = (segments: Segment[], arcs: Arc[] = [], texts: ParsedDrawing["texts"] = []): ParsedDrawing => ({ ...villa, segments, arcs, texts, fills: [] });
const c = { x: 10000, y: 10000 };
/** treads from `inner` to `outer`, one every `step` degrees over `sweep` degrees */
const fan = (inner: number, outer: number, step: number, sweep: number, at = c) =>
  Array.from({ length: Math.floor(sweep / step) + 1 }, (_, k) => {
    const a = (k * step * Math.PI) / 180;
    return seg(at.x + inner * Math.cos(a), at.y + inner * Math.sin(a), at.x + outer * Math.cos(a), at.y + outer * Math.sin(a));
  });
const post = (r: number, at = c): Arc => ({ c: at, r, start: 0, end: 360, layer: "STAIR" });

describe("round stairs", () => {
  it("finds a spiral stair round its post: centre, radii, treads, a full turn", () => {
    const [s, ...rest] = findRoundStairs(drawing(fan(150, 1000, 24, 336), [post(150), post(1000)]));
    expect(rest).toHaveLength(0);
    expect(s.c).toEqual(c);
    expect(s.inner).toBeCloseTo(150, 0);
    expect(s.outer).toBeCloseTo(1000, 0);
    expect(s.treads).toBe(15);
    expect(s.sweep).toBe(360);
    const [hole] = roundStairOpenings([s]);
    expect(hole.at).toEqual(c);
    expect(hole.kind).toBe("well");
    expect(hole.w).toBeCloseTo(2000, 0);
    expect(hole.h).toBeCloseTo(2000, 0);
  });

  it("finds a wide curved stair of half a turn", () => {
    const [s] = findRoundStairs(drawing(fan(1000, 2200, 10, 190), [post(1000)]));
    expect(s.sweep).toBe(190);
    expect(s.treads).toBeGreaterThanOrEqual(18);
  });

  it("leaves the winders of a quarter turn, a straight flight and the villa alone", () => {
    expect(findRoundStairs(drawing(fan(200, 1200, 15, 90), [post(200)]))).toHaveLength(0);
    const flight = Array.from({ length: 12 }, (_, k) => seg(0, k * 280, 1200, k * 280));
    expect(findRoundStairs(drawing(flight, [{ c: { x: 600, y: -500 }, r: 600, start: 0, end: 180, layer: "STAIR" }]))).toHaveLength(0);
    expect(findRoundStairs(villa)).toHaveLength(0);
  });

  it("leaves a dome's ribs and a fan with holes in it alone", () => {
    // ribs run 4 m from near the centre: far longer than a tread
    expect(findRoundStairs(drawing(fan(300, 4300, 20, 340), [post(300)]))).toHaveLength(0);
    // spokes 60° apart: nothing is climbed in steps that wide
    expect(findRoundStairs(drawing(fan(300, 1300, 60, 300), [post(300)]))).toHaveLength(0);
    // lines on a dimension layer are not treads
    expect(findRoundStairs(drawing(fan(150, 1000, 24, 336).map((s) => ({ ...s, layer: "DIM" })), [post(150)]))).toHaveLength(0);
  });

  it("counts one stair where several arcs share its centre or lie on it", () => {
    const d = drawing(fan(150, 1000, 24, 336), [post(150), post(1000), post(600, { x: c.x + 400, y: c.y })]);
    expect(findRoundStairs(d)).toHaveLength(1);
  });
});

describe("minarets", () => {
  const spiral = drawing(fan(150, 1000, 24, 336), [post(150), post(1000), post(1350)]);

  it("in a mosque a tight spiral stair is the minaret's, with the shell drawn round it", () => {
    const stairs = findRoundStairs(spiral);
    expect(findMinarets(spiral, stairs, false)).toHaveLength(0);
    const [m] = findMinarets(spiral, stairs, true);
    expect(m.by).toBe("shape");
    expect(m.stair).toBe(true);
    expect(m.c).toEqual(c);
    expect(m.r).toBe(1350);
  });

  it("a wide curved stair is not a minaret, even in a mosque", () => {
    const d = drawing(fan(1000, 2400, 10, 300), [post(1000)]);
    expect(findRoundStairs(d)).toHaveLength(1);
    expect(findMinarets(d, findRoundStairs(d), true)).toHaveLength(0);
  });

  it("a name written on it finds it anywhere, but a sheet title does not", () => {
    const label = (text: string) => [{ at: { x: c.x + 200, y: c.y }, text, height: 150, layer: "TEXT" }];
    const round = [post(1400)];
    const [m] = findMinarets(drawing([], round, label("مئذنة")));
    expect(m.by).toBe("label");
    expect(m.r).toBe(1400);
    expect(m.stair).toBe(false);
    expect(findMinarets(drawing([], round, label("MINARET BASE DETAILS")))).toHaveLength(0);
    expect(findMinarets(drawing([], round, label("تفاصيل المئذنة")))).toHaveLength(0);
    // named and found by its stair too: one minaret, not two
    expect(findMinarets({ ...spiral, texts: label("Minaret") }, findRoundStairs(spiral), true)).toHaveLength(1);
  });
});
