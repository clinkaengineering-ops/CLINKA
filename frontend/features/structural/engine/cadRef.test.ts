import { describe, expect, it } from "vitest";
import { buildCadIndex, cadSnap, followLine, nearestSegment, rectAround } from "./cadRef";
import type { Arc, Segment } from "./types";

const seg = (x1: number, y1: number, x2: number, y2: number, layer = "A-WALL"): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer });

describe("the pointer catches the original drawing", () => {
  // an L of two lines meeting at (5000, 0), a third crossing the first at (2000, 0), and an arc
  const segments = [seg(0, 0, 5000, 0), seg(5000, 0, 5000, 4000), seg(2000, -1000, 2000, 1000)];
  const arcs: Arc[] = [{ c: { x: 8000, y: 8000 }, r: 900, start: 0, end: 90, layer: "DOOR" }];
  const index = buildCadIndex(segments);

  it("an end of a line", () => {
    expect(cadSnap(index, segments, arcs, { x: 4950, y: 3960 }, 300)).toEqual({ p: { x: 5000, y: 4000 }, kind: "cadEnd" });
  });
  it("a crossing of two lines", () => {
    expect(cadSnap(index, segments, arcs, { x: 2060, y: 40 }, 300)).toEqual({ p: { x: 2000, y: 0 }, kind: "cadCross" });
  });
  it("the middle of a line", () => {
    expect(cadSnap(index, segments, arcs, { x: 4960, y: 2050 }, 300)).toEqual({ p: { x: 5000, y: 2000 }, kind: "cadMid" });
  });
  it("the centre of an arc", () => {
    expect(cadSnap(index, segments, arcs, { x: 8050, y: 7950 }, 300)).toEqual({ p: { x: 8000, y: 8000 }, kind: "cadCentre" });
  });
  it("a point on a line, when nothing better is within reach", () => {
    expect(cadSnap(index, segments, arcs, { x: 3500, y: 90 }, 300)).toEqual({ p: { x: 3500, y: 0 }, kind: "cadOn" });
  });
  it("nothing, away from every line", () => {
    expect(cadSnap(index, segments, arcs, { x: 3500, y: 2500 }, 300)).toBeNull();
    expect(nearestSegment(index, segments, { x: 3500, y: 2500 }, 300)).toBeNull();
  });
  it("the drawing itself is not changed", () => {
    const before = JSON.stringify(segments);
    cadSnap(index, segments, arcs, { x: 2060, y: 40 }, 300);
    followLine(index, segments, 0);
    expect(JSON.stringify(segments)).toBe(before);
  });
});

describe("a line of the drawing that is cut into pieces is followed as one", () => {
  // a wall line cut at a door (gap 0: the pieces touch) and at a crossing wall; another line turning away at its end
  const segments = [seg(0, 0, 3000, 0), seg(3000, 0, 4200, 0), seg(4200, 0, 9000, 0), seg(9000, 0, 9000, 3000), seg(4200, 0, 4200, 2500)];
  const index = buildCadIndex(segments);

  it("from any of its pieces: the two far ends", () => {
    for (const start of [0, 1, 2]) {
      const line = followLine(index, segments, start);
      expect([line.a, line.b].sort((p, q) => p.x - q.x)).toEqual([{ x: 0, y: 0 }, { x: 9000, y: 0 }]);
      expect(line.parts.sort()).toEqual([0, 1, 2]);
    }
  });
  it("it does not turn the corner, and does not take a line that crosses it", () => {
    const line = followLine(index, segments, 3);
    expect([line.a, line.b].sort((p, q) => p.y - q.y)).toEqual([{ x: 9000, y: 0 }, { x: 9000, y: 3000 }]);
    expect(line.parts).toEqual([3]);
  });
  it("a sloped line is followed along its own direction", () => {
    const sl = [seg(0, 0, 2000, 1000), seg(2000, 1000, 6000, 3000), seg(6000, 3000, 6000, 5000)];
    const line = followLine(buildCadIndex(sl), sl, 0);
    expect([line.a, line.b]).toEqual([{ x: 0, y: 0 }, { x: 6000, y: 3000 }]);
  });
  it("pieces that do not touch are not joined across the gap", () => {
    const apart = [seg(0, 0, 3000, 0), seg(3500, 0, 6000, 0)];
    expect(followLine(buildCadIndex(apart), apart, 0).parts).toEqual([0]);
  });
});

describe("the rectangle of lines a point stands in (an opening drawn by the architect)", () => {
  // a shaft 1.5 × 2.0 m inside a room 6 × 6 m
  const room = [seg(0, 0, 6000, 0), seg(6000, 0, 6000, 6000), seg(6000, 6000, 0, 6000), seg(0, 6000, 0, 0)];
  const shaft = [seg(2000, 2000, 3500, 2000), seg(3500, 2000, 3500, 4000), seg(3500, 4000, 2000, 4000), seg(2000, 4000, 2000, 2000)];
  const all = [...room, ...shaft];

  it("inside the shaft: the shaft", () => {
    expect(rectAround(all, { x: 2700, y: 3100 })).toEqual({ min: { x: 2000, y: 2000 }, max: { x: 3500, y: 4000 } });
  });
  it("in the room beside it: the room when it is small enough to be one, else nothing", () => {
    expect(rectAround(all, { x: 5000, y: 5000 })).toEqual({ min: { x: 0, y: 0 }, max: { x: 6000, y: 6000 } });
    expect(rectAround(all, { x: 5000, y: 5000 }, 4000)).toBeNull();
  });
  it("where a side is missing: nothing", () => {
    expect(rectAround(shaft.slice(0, 3), { x: 2700, y: 3100 })).toBeNull();
  });
});
