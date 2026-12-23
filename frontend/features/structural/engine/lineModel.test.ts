import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LINE_FEATURES, lineFeatures } from "./lineFeatures";
import { LINE_MODEL, PAIR_MODEL, setLayerModel, setLineModel, setPairModel, LAYER_MODEL } from "./readingModel";
import { detectWalls, wallReading } from "./walls";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import type { ParsedDrawing, Segment } from "./types";

const villa = parseDxf(sampleVillaDxf());
const col = (name: (typeof LINE_FEATURES)[number]) => LINE_FEATURES.indexOf(name);
const seg = (x0: number, y0: number, x1: number, y1: number): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer: "0" });
const drawing = (segments: Segment[]): ParsedDrawing => ({ ...villa, segments, arcs: [], texts: [], fills: [], layers: ["0"], bounds: { min: { x: 0, y: 0 }, max: { x: 10000, y: 10000 } } });

describe("a drawn line as numbers", () => {
  it("gives one finite number per named feature, for the lines along the axes only", () => {
    const { lines, x, partner } = lineFeatures(villa);
    expect(lines.length).toBeGreaterThan(10);
    expect(x).toHaveLength(lines.length);
    expect(partner).toHaveLength(lines.length);
    for (const row of x) {
      expect(row).toHaveLength(LINE_FEATURES.length);
      expect(row.every((v) => Number.isFinite(v))).toBe(true);
    }
    const sloped = lineFeatures(drawing([seg(0, 0, 3000, 3000), seg(0, 0, 100, 0)]));
    expect(sloped.lines).toHaveLength(0);
  });

  it("sees the line beside a wall face, its distance, and that each is the other's nearest", () => {
    // a 5 m wall 250 thick, closed at both ends
    const d = drawing([seg(0, 0, 5000, 0), seg(0, 250, 5000, 250), seg(0, 0, 0, 250), seg(5000, 0, 5000, 250)]);
    const { lines, x, partner } = lineFeatures(d);
    const i = lines.findIndex((s) => s.a.y === 0 && s.b.y === 0);
    const j = lines.findIndex((s) => s.a.y === 250 && s.b.y === 250);
    expect(partner[i]).toBe(j);
    expect(partner[j]).toBe(i);
    expect(x[i][col("gapNear")]).toBeCloseTo(250 / 450, 3);
    expect(x[i][col("mutual")]).toBe(1);
    expect(x[i][col("overlapNear")]).toBe(1);
    expect(x[i][col("endsCapped")]).toBe(2);
    expect(x[i][col("besideWall")]).toBe(1);
  });

  it("sees a door opening in line with a wall face, and a lone line with nothing beside it", () => {
    const d = drawing([seg(0, 0, 2000, 0), seg(2900, 0, 6000, 0), seg(0, 5000, 4000, 5000)]);
    const { lines, x } = lineFeatures(d);
    const i = lines.findIndex((s) => s.a.y === 0 && Math.min(s.a.x, s.b.x) === 0);
    expect(x[i][col("opening")]).toBe(1);
    const lone = lines.findIndex((s) => s.a.y === 5000);
    expect(x[lone][col("gapNear")]).toBe(3);
    expect(x[lone][col("besideWall")]).toBe(0);
  });

  it("is the model's input: the model was made for exactly these features", () => {
    expect(LINE_MODEL.features).toBe(LINE_FEATURES.length);
    expect(LINE_MODEL.classes).toEqual(["wall", "other"]);
  });
});

describe("the wall-line model in the reading", () => {
  // (the wall-pair model, where set, is heard in its place: off here)
  beforeEach(() => setPairModel(null));
  afterEach(() => { setLineModel(LINE_MODEL); setPairModel(PAIR_MODEL); setLayerModel(LAYER_MODEL); wallReading.line.from = 0.5; });
  // a plan kept on ONE layer: a room of 250 walls, and a bed drawn in double lines inside it
  const room: Segment[] = [
    seg(0, 0, 6000, 0), seg(250, 250, 5750, 250), seg(0, 5000, 6000, 5000), seg(250, 4750, 5750, 4750),
    seg(0, 0, 0, 5000), seg(250, 250, 250, 4750), seg(6000, 0, 6000, 5000), seg(5750, 250, 5750, 4750),
  ];
  // (three of them: the model sifts only a drawing with much to sift)
  const bed: Segment[] = [1000, 2000, 3000].flatMap((y) => [seg(2000, y, 4000, y), seg(2000, y + 100, 4000, y + 100), seg(2000, y, 2000, y + 100), seg(4000, y, 4000, y + 100)]);
  const plan = () => drawing([...room, ...bed]);

  it("without a model every double line of a one-layer plan reads as a wall", () => {
    setLineModel(null);
    expect(detectWalls(plan()).length).toBe(7);
  });

  it("keeps only the lines the model takes for wall faces", () => {
    wallReading.lines = (d) => new Map(d.segments.map((s) => [s, bed.some((b) => b.a.x === s.a.x && b.a.y === s.a.y && b.b.x === s.b.x && b.b.y === s.b.y) ? 0.1 : 0.9]));
    expect(detectWalls(plan()).length).toBe(4);
  });

  it("reads as before when the model would leave no wall at all", () => {
    wallReading.lines = (d) => new Map(d.segments.map((s) => [s, 0]));
    expect(detectWalls(plan()).length).toBe(7);
  });

  it("reads a clean drawing whole: a few lines the model doubts are not worth a lost wall", () => {
    wallReading.lines = (d) => new Map(d.segments.map((s, i) => [s, i === 12 ? 0.1 : 0.9]));
    expect(detectWalls(plan()).length).toBe(7);
  });

  it("is not asked about walls on a layer named so", () => {
    let asked = 0;
    wallReading.lines = (d) => { asked++; return new Map(d.segments.map((s) => [s, 0])); };
    const named = plan();
    named.segments = [...room.map((s) => ({ ...s, layer: "WALL" })), ...bed.map((s) => ({ ...s, layer: "FURNITURE" }))];
    expect(detectWalls(named).length).toBe(4);
    expect(asked).toBe(0);
  });

  it("the real model gives every line a share of votes between 0 and 1", () => {
    const votes = wallReading.lines!(plan());
    expect(votes.size).toBe(14); // the bed's two ends are under 15 cm: not lines a wall is read from
    for (const v of votes.values()) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});
