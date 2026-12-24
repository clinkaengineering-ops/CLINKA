import { describe, expect, it } from "vitest";
import { bubbleAxes, frameLines } from "./paperLines";
import { detectWalls } from "./walls";
import type { Arc, ParsedDrawing, Segment } from "./types";

const seg = (x0: number, y0: number, x1: number, y1: number, layer = "0"): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer }) as Segment;
const rect = (x0: number, y0: number, x1: number, y1: number, layer = "0") => [seg(x0, y0, x1, y0, layer), seg(x1, y0, x1, y1, layer), seg(x1, y1, x0, y1, layer), seg(x0, y1, x0, y0, layer)];
const circle = (x: number, y: number, r = 300): Arc => ({ c: { x, y }, r, start: 0, end: 360, layer: "0" });
const drawing = (segments: Segment[], arcs: Arc[] = [], texts: { x: number; y: number }[] = []): ParsedDrawing => {
  const xs = segments.flatMap((s) => [s.a.x, s.b.x]), ys = segments.flatMap((s) => [s.a.y, s.b.y]);
  return { segments, arcs, texts: texts.map((at) => ({ at, text: "a", height: 200, layer: "0" })), layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "header", bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } } } as unknown as ParsedDrawing;
};
/** a 12 × 10 m house of 200 mm walls with one cross wall, its corner at (x, y) */
const house = (x: number, y: number) => [...rect(x, y, x + 12000, y + 10000), ...rect(x + 200, y + 200, x + 5900, y + 9800), ...rect(x + 6100, y + 200, x + 11800, y + 9800)];
/** a sheet of 30 × 21 m with a double border */
const sheet = () => [...rect(0, 0, 30000, 21000), ...rect(200, 200, 29800, 20800)];

describe("the paper's own lines are not walls", () => {
  /** three axes with their bubbles, over a house at (x, y) */
  const axes = (x: number, y: number) => [0, 6000, 12000].map((k) => seg(x + k, y - 1000, x + k, y + 11000));
  const bubbles = (x: number, y: number) => axes(x, y).map((s) => circle(s.b.x, s.b.y + 300));

  it("leaves out the double border of the sheet and the axes, and keeps every wall", () => {
    const d = drawing([...sheet(), ...axes(8000, 5000), ...house(8000, 5000)], bubbles(8000, 5000));
    expect(frameLines(d).size).toBe(8);
    expect(detectWalls(d)).toEqual(detectWalls(drawing(house(8000, 5000))));
  });

  it("leaves out the title panel a line across the sheet sets off, when there is writing in it", () => {
    const panel = [seg(24000, 200, 24000, 20800), seg(24150, 200, 24150, 20800), ...rect(24500, 1000, 29500, 1300), ...rect(24500, 1500, 29500, 1800)];
    const lines = [...sheet(), ...panel, ...house(6000, 5000)], texts = [1100, 1600, 5000].map((y) => ({ x: 25000, y }));
    expect(detectWalls(drawing(lines, [], texts))).toEqual(detectWalls(drawing(house(6000, 5000))));
    expect(frameLines(drawing(lines)).size).toBe(0);
  });

  it("does not take the walls of one bare hall for a frame, whatever stands in the middle of it", () => {
    expect(frameLines(drawing([...rect(0, 0, 30000, 21000), ...rect(250, 250, 29750, 20750), ...rect(12000, 9000, 14000, 11000)])).size).toBe(0);
  });
  it("does not take a building's outer walls for a frame: its cross walls run into them", () => {
    const rooms = [4000, 8000, 12000, 16000].flatMap((x) => [seg(x, 200, x, 13800), seg(x + 120, 200, x + 120, 13800)]).concat([5000, 9000].flatMap((y) => [seg(200, y, 19800, y), seg(200, y + 120, 19800, y + 120)]));
    const d = drawing([...rect(0, 0, 20000, 14000), ...rect(200, 200, 19800, 13800), ...rooms]);
    expect(frameLines(d).size).toBe(0);
  });

  it("does not take a small house drawn alone for a frame: its inner faces are too near", () => {
    expect(frameLines(drawing(house(0, 0))).size).toBe(0);
  });

  it("does not take the walls for a frame where dimensions stand outside them", () => {
    const outside = Array.from({ length: 12 }, (_, i) => seg(i * 1000, -1500, i * 1000 + 800, -1500));
    expect(frameLines(drawing([...house(0, 0), ...outside])).size).toBe(0);
  });

  it("knows an axis by the bubble it runs into, at any angle", () => {
    const axes = [0, 5000, 10000].map((x) => seg(x, 0, x, 12000)), skew = [0, 5000, 10000].map((x) => seg(x, 20000, x + 6000, 28000));
    const arcs = [...axes.map((s) => circle(s.b.x, s.b.y + 300)), ...skew.map((s) => circle(s.b.x + 180, s.b.y + 240))];
    const wall = seg(300, 0, 300, 12000);
    const found = bubbleAxes(drawing([...axes, ...skew, wall], arcs), [...axes, ...skew, wall]);
    expect(found.size).toBe(6);
    expect(found.has(wall)).toBe(false);
  });

  it("does not take a wall that ends beside a round column, or a lone detail mark, for an axis", () => {
    const lines = [seg(0, 0, 0, 6000), seg(5000, 0, 5000, 6000), seg(9000, 0, 9000, 6000)];
    // the circles stand to the side of the line's end; then only one line has its bubble
    expect(bubbleAxes(drawing(lines, lines.map((s) => circle(s.b.x + 250, s.b.y + 166))), lines).size).toBe(0);
    expect(bubbleAxes(drawing(lines, [circle(0, 6300)]), lines).size).toBe(0);
  });

  it("changes nothing where a layer is named for the walls", () => {
    const d = drawing([...sheet().map((s) => ({ ...s, layer: "frame" })), ...house(8000, 5000).map((s) => ({ ...s, layer: "WALL" }))]);
    expect(detectWalls(d)).toEqual(detectWalls(drawing(house(8000, 5000).map((s) => ({ ...s, layer: "WALL" })))));
  });
});
