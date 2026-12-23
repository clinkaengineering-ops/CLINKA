import { afterEach, describe, expect, it } from "vitest";
import { lineFeatures } from "./lineFeatures";
import { PAIR_FEATURES, pairFeatures } from "./wallPairFeatures";
import { LINE_MODEL, PAIR_MODEL, setLineModel, setPairModel } from "./readingModel";
import { detectWalls, wallReading } from "./walls";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import type { ParsedDrawing, Segment } from "./types";

const villa = parseDxf(sampleVillaDxf());
const col = (name: (typeof PAIR_FEATURES)[number]) => PAIR_FEATURES.indexOf(name);
const seg = (x0: number, y0: number, x1: number, y1: number): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer: "0" });
const drawing = (segments: Segment[]): ParsedDrawing => ({ ...villa, segments, arcs: [], texts: [], fills: [], layers: ["0"], bounds: { min: { x: 0, y: 0 }, max: { x: 10000, y: 10000 } } });
// a room of 250 walls, and three beds drawn in double lines inside it — all on ONE layer
const room: Segment[] = [
  seg(0, 0, 6000, 0), seg(250, 250, 5750, 250), seg(0, 5000, 6000, 5000), seg(250, 4750, 5750, 4750),
  seg(0, 0, 0, 5000), seg(250, 250, 250, 4750), seg(6000, 0, 6000, 5000), seg(5750, 250, 5750, 4750),
];
const bed: Segment[] = [1000, 2000, 3000].flatMap((y) => [seg(2000, y, 4000, y), seg(2000, y + 100, 4000, y + 100), seg(2000, y, 2000, y + 100), seg(4000, y, 4000, y + 100)]);
const plan = () => drawing([...room, ...bed]);
const pairsOf = (d: ParsedDrawing, vote = 0.5) => {
  const lf = lineFeatures(d);
  return { lf, pf: pairFeatures(lf, lf.lines.map(() => vote)) };
};

describe("a whole wall as numbers", () => {
  it("gives one finite number per named feature for every pair a wall's thickness apart", () => {
    const { pf } = pairsOf(villa);
    expect(pf.x.length).toBeGreaterThan(5);
    expect(pf.a).toHaveLength(pf.x.length);
    for (const row of pf.x) {
      expect(row).toHaveLength(PAIR_FEATURES.length);
      expect(row.every((v) => Number.isFinite(v))).toBe(true);
    }
    // lines a metre apart, or barely overlapping, are no pair
    expect(pairsOf(drawing([seg(0, 0, 5000, 0), seg(0, 1000, 5000, 1000)])).pf.x).toHaveLength(0);
    expect(pairsOf(drawing([seg(0, 0, 5000, 0), seg(4800, 250, 9000, 250)])).pf.x).toHaveLength(0);
  });

  it("measures the pair: its thickness, how the faces match, and what the line model said of each", () => {
    const d = drawing([seg(0, 0, 5000, 0), seg(0, 250, 4000, 250)]);
    const lf = lineFeatures(d);
    const lower = lf.lines.findIndex((s) => s.a.y === 0);
    const pf = pairFeatures(lf, lf.lines.map((_, i) => (i === lower ? 0.9 : 0.3)));
    expect(pf.x).toHaveLength(1);
    const row = pf.x[0];
    expect(row[col("thick")]).toBeCloseTo(250 / 450, 3);
    expect(row[col("logLen")]).toBeCloseTo(Math.log10(4000), 3);
    expect(row[col("ovLong")]).toBeCloseTo(0.8, 3);
    expect(row[col("ovShort")]).toBe(1);
    expect(row[col("first")]).toBe(1);
    expect(row[col("voteMin")]).toBeCloseTo(0.3, 5);
    expect(row[col("voteMax")]).toBeCloseTo(0.9, 5);
    expect(row[col("beyondMin")]).toBe(3); // nothing runs beside it
  });

  it("sees the walls that close a wall's ends, and the same wall carrying on past a door", () => {
    const { lf, pf } = pairsOf(drawing(room));
    const bottom = [...pf.x.keys()].find((p) => lf.lines[pf.a[p]].a.y === 0 && lf.lines[pf.b[p]].a.y === 250)!;
    expect(pf.x[bottom][col("endsMet")]).toBe(2);
    // a wall, a 90 cm door, and the wall again
    const door = pairsOf(drawing([seg(0, 0, 2000, 0), seg(0, 250, 2000, 250), seg(2900, 0, 6000, 0), seg(2900, 250, 6000, 250)]));
    expect(door.pf.x).toHaveLength(2);
    expect(door.pf.x[0][col("inLine")]).toBe(1);
    expect(door.pf.x[0][col("endsMet")]).toBe(0);
  });

  it("tries the next line too when a line stands inside the pair", () => {
    // a wall with its plaster line 60 above the lower face: lower–plaster, lower–upper and plaster–upper are tried
    const { pf } = pairsOf(drawing([seg(0, 0, 5000, 0), seg(0, 60, 5000, 60), seg(0, 250, 5000, 250)]));
    expect(pf.x).toHaveLength(3);
    const second = pf.x.find((r) => r[col("first")] === 0)!;
    expect(second[col("thick")]).toBeCloseTo(250 / 450, 3);
    expect(second[col("inside")]).toBe(1);
    expect(second[col("choices")]).toBe(2);
  });

  it("is the model's input: the model was made for exactly these features", () => {
    expect(PAIR_MODEL.features).toBe(PAIR_FEATURES.length);
    expect(PAIR_MODEL.classes).toEqual(["wall", "other"]);
  });
});

describe("the wall-pair model in the reading", () => {
  afterEach(() => { setLineModel(LINE_MODEL); setPairModel(PAIR_MODEL); });
  const isBed = (s: Segment) => bed.some((b) => b.a.x === s.a.x && b.a.y === s.a.y && b.b.x === s.b.x && b.b.y === s.b.y);
  /** a model that says `of(line)` of every line, and of a pair the less of its two lines */
  const saying = (of: (s: Segment) => number) => (d: ParsedDrawing) => ({
    line: new Map(d.segments.map((s) => [s, of(s)])),
    pair: new Map(d.segments.map((a) => [a, new Map(d.segments.map((b) => [b, Math.min(of(a), of(b))]))])),
  });

  it("is heard in place of the wall-line model: the pairs it takes for walls stay", () => {
    wallReading.lines = (d) => new Map(d.segments.map((s) => [s, 0.9])); // the line model would keep the beds
    wallReading.pairs = saying((s) => (isBed(s) ? 0.1 : 0.9));
    expect(detectWalls(plan()).length).toBe(4);
  });

  it("makes a wall of a pair it took, not of any two of the lines kept", () => {
    // every line is in some pair taken, but the lower and upper faces of the bottom wall are not a pair taken together
    const d = plan();
    const model = saying(() => 0.9)(d);
    const low = d.segments.find((s) => s.a.y === 0 && s.b.y === 0)!, up = d.segments.find((s) => s.a.y === 250 && s.b.y === 250)!;
    model.pair.get(low)!.set(up, 0.1);
    for (const s of bed) model.line.set(d.segments.find((q) => q.a.x === s.a.x && q.a.y === s.a.y && q.b.x === s.b.x && q.b.y === s.b.y)!, 0.1);
    wallReading.pairs = () => model;
    expect(detectWalls(d).length).toBe(3);
  });

  it("reads as before when it would leave no wall at all", () => {
    wallReading.pairs = saying(() => 0);
    expect(detectWalls(plan()).length).toBe(7);
  });

  it("is not asked about walls on a layer named so", () => {
    let asked = 0;
    wallReading.pairs = (d) => { asked++; return saying(() => 0)(d); };
    const named = plan();
    named.segments = [...room.map((s) => ({ ...s, layer: "WALL" })), ...bed.map((s) => ({ ...s, layer: "FURNITURE" }))];
    expect(detectWalls(named).length).toBe(4);
    expect(asked).toBe(0);
  });

  it("the real model gives every paired line a share of votes between 0 and 1, and none without the line model", () => {
    const votes = wallReading.pairs!(plan()).line;
    expect(votes.size).toBe(14);
    for (const v of votes.values()) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    setLineModel(null);
    expect(wallReading.pairs!(plan()).line.size).toBe(0);
  });
});
