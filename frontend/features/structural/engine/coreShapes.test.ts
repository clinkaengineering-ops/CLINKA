// The concrete walls of a lift or a stair drawn bent in one piece (P-169)
import { describe, expect, it } from "vitest";
import { readCores } from "./coreReading";
import { coreOf, findCores } from "./coreShapes";
import { NO_EDITS, onOldPlacing, onPlacing } from "./edits";
import { coreWalls } from "./lateral";
import { withoutCores, type Loaded } from "./planLayout";
import type { Layout, ParsedDrawing, Pt, Segment } from "./types";

const ring = (...p: [number, number][]): Pt[] => p.map(([x, y]) => ({ x, y }));
const lines = (r: Pt[], layer = "COLUMNS"): Segment[] => r.map((a, i) => ({ a, b: r[(i + 1) % r.length], layer }));
const drawing = (segments: Segment[], fills: ParsedDrawing["fills"] = []): ParsedDrawing => ({ segments, fills, texts: [], arcs: [], circles: [], layers: ["COLUMNS"] }) as unknown as ParsedDrawing;
/** 3.00 × 2.00 m, 250 thick, open at the top */
const U = ring([0, 0], [3000, 0], [3000, 2000], [2750, 2000], [2750, 250], [250, 250], [250, 2000], [0, 2000]);
const L = ring([0, 0], [2700, 0], [2700, 300], [300, 300], [300, 2000], [0, 2000]);
/** a closed U with a door between two returns */
const DOOR = ring([0, 0], [2100, 0], [2100, 1600], [1500, 1600], [1500, 1350], [1850, 1350], [1850, 250], [250, 250], [250, 1350], [600, 1350], [600, 1600], [0, 1600]);
/** two lifts side by side, a wall between them */
const TWO = ring([0, 0], [5400, 0], [5400, 2600], [5200, 2600], [5200, 200], [2800, 200], [2800, 2600], [2600, 2600], [2600, 200], [200, 200], [200, 2600], [0, 2600]);
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(30);

describe("bent concrete walls", () => {
  it("P-169: a U is three walls round one shaft, open on the fourth side", () => {
    const c = coreOf(U)!;
    expect(c.legs).toHaveLength(3);
    for (const l of c.legs) expect(l.t).toBe(250);
    expect(c.legs.map((l) => Math.round(Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y) / 100)).sort((a, b) => a - b)).toEqual([20, 20, 30]);
    expect(c.voids).toHaveLength(1);
    near(c.voids[0].w, 2500); near(c.voids[0].h, 1750);
  });
  it("an L is two walls and no opening; two lifts are four walls and two shafts; a door's returns are walls", () => {
    expect(coreOf(L)!.legs).toHaveLength(2);
    expect(coreOf(L)!.voids).toEqual([]);
    const two = coreOf(TWO)!;
    expect(two.legs).toHaveLength(4);
    expect(two.voids).toHaveLength(2);
    expect(coreOf(DOOR)!.voids).toHaveLength(1);
    expect(coreOf(DOOR)!.legs).toHaveLength(5);
  });
  it("a small L-shaped column, a solid box and a slanted shape are not taken", () => {
    expect(coreOf(ring([0, 0], [1000, 0], [1000, 250], [250, 250], [250, 1400], [0, 1400]))).toBeNull();
    expect(coreOf(ring([0, 0], [3000, 0], [3000, 2000], [0, 2000]))).toBeNull();
    expect(coreOf(U.map((p) => ({ x: p.x * 0.8 - p.y * 0.6, y: p.x * 0.6 + p.y * 0.8 })))).toBeNull();
  });
  it("is read once from its outline and its fill, and the shaft is its clear inside, not its outer box", () => {
    const d = drawing(lines(U), [{ pts: U, layer: "COLUMNS" }] as ParsedDrawing["fills"]);
    expect(findCores(d, ["COLUMNS"], [])).toHaveLength(1);
    expect(findCores(d, [], [])).toHaveLength(0);
    const r = readCores(d, [], []);
    expect(r.cores).toHaveLength(1);
    expect(r.openings).toHaveLength(1);
    near(r.openings[0].w, 2500); near(r.openings[0].h, 1750);
    // round a stair it is the stair's well already
    expect(readCores(d, [{ min: { x: 300, y: 300 }, max: { x: 2700, y: 1900 } }], []).openings).toEqual([]);
  });
});

describe("in the design", () => {
  const slab = { id: "S1", min: { x: -4000, y: -4000 }, max: { x: 8000, y: 0 } };
  const layout = (cores?: Layout["cores"]): Layout => ({ grid: { x: [{ pos: -4000 }, { pos: 8000 }], y: [{ pos: -4000 }, { pos: 8000 }] }, inside: [[true]], columns: [], beams: [], slabs: [slab, { ...slab, id: "S2", min: { x: -4000, y: 2000 }, max: { x: 8000, y: 8000 } }], warnings: [], openings: [{ at: { x: 1500, y: 1125 }, w: 2500, h: 1750, kind: "shaft" }], ...(cores ? { cores } : {}) }) as unknown as Layout;
  it("the walls are those drawn, as thick as drawn; without them the shaft's four sides, as before", () => {
    const drawn = coreWalls(layout([coreOf(U)!]), 200);
    expect(drawn).toHaveLength(3);
    expect(new Set(drawn.map((w) => w.thickness))).toEqual(new Set([250]));
    expect(drawn.map((w) => w.length).sort((a, b) => a - b)[2]).toBeGreaterThan(2950);
    const guessed = coreWalls(layout(), 200);
    expect(guessed).toHaveLength(4);
    expect(new Set(guessed.map((w) => w.thickness))).toEqual(new Set([200]));
  });
  it("P-169: a project edited before keeps the reading it was edited on", () => {
    const cut = { ...NO_EDITS, columns: { "1,1": false } };
    for (const placing of [undefined, 2, 3, 4, 5] as const) expect(onOldPlacing({ ...cut, ...(placing ? { placing } : {}) }, 6)).toBe(true);
    expect(onOldPlacing(onPlacing(NO_EDITS, cut), 6)).toBe(false);
    const before = { openings: [{ at: { x: 1500, y: 1000 }, w: 3000, h: 2000 }], archColumns: [] };
    const l = withoutCores({ cores: [coreOf(U)!], openings: [], archColumns: [], beforeCores: before } as unknown as Loaded);
    expect(l.openings).toEqual(before.openings);
    expect(l.cores).toBeUndefined();
  });
});
