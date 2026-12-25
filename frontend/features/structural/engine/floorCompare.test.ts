import { describe, expect, it } from "vitest";
import { compareFloors } from "./floorCompare";
import type { Layout } from "./types";

type F = Pick<Layout, "columns" | "beams">;
const floor = (cols: [string, number, number][], beams: [string, number, number, number, number][] = []): F =>
  ({ columns: cols.map(([id, x, y]) => ({ id, at: { x, y } })), beams: beams.map(([id, x0, y0, x1, y1]) => ({ id, a: { x: x0, y: y0 }, b: { x: x1, y: y1 } })) }) as unknown as F;

describe("two floors laid over each other", () => {
  it("a column goes through, stops, starts, or stands off the other floor's", () => {
    const here = floor([["C1", 0, 0], ["C2", 5000, 0], ["C3", 5000, 5000], ["C4", 9000, 9000]]);
    const there = floor([["C7", 20, 0], ["C8", 5400, 0], ["C9", 0, 5000]]);
    const c = compareFloors(here, there);
    expect(c.through.map((q) => q.id)).toEqual(["C1"]);
    expect(c.offset.map((q) => [q.id, q.d])).toEqual([["C2", 400]]);
    expect(c.here.map((q) => q.id)).toEqual(["C3", "C4"]);
    expect(c.there.map((q) => q.id)).toEqual(["C9"]);
  });

  it("a column is matched once, with the nearest", () => {
    const c = compareFloors(floor([["C1", 0, 0], ["C2", 300, 0]]), floor([["K", 310, 0]]));
    expect(c.through.map((q) => q.id)).toEqual(["C2"]);
    expect(c.here.map((q) => q.id)).toEqual(["C1"]);
  });

  it("a beam cut in two by a column of the other floor is still the same beam", () => {
    const one = floor([], [["B1", 0, 0, 8000, 0], ["B2", 0, 4000, 8000, 4000]]);
    const two = floor([], [["B1", 0, 0, 3000, 0], ["B2", 3000, 0, 8000, 0]]);
    const c = compareFloors(one, two);
    expect(c.beamsHere.map((b) => b.id)).toEqual(["B2"]);
    expect(c.beamsThere).toEqual([]);
  });

  it("a beam that goes on beyond the other floor's counts as one the other has not", () => {
    const c = compareFloors(floor([], [["B1", 0, 0, 8000, 0]]), floor([], [["B9", 0, 0, 4000, 0]]));
    expect(c.beamsHere.map((b) => b.id)).toEqual(["B1"]);
  });
});
