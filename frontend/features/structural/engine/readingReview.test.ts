import { describe, expect, it } from "vitest";
import { applyAnswers, reviewReading, type Answers, type Mark } from "./readingReview";
import { detectWalls } from "./walls";
import { offAxisWalls } from "./unread";
import { findStairs, findSteps } from "./stairs";
import { findArchColumns, findShafts } from "./archColumns";
import type { ParsedDrawing, Pt, Segment } from "./types";

const seg = (x0: number, y0: number, x1: number, y1: number, layer = "WALL"): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer });
/** a wall as an architect draws it: two faces, 250 mm apart */
const faces = (a: Pt, b: Pt, layer = "WALL", t = 250): Segment[] => {
  const L = Math.hypot(b.x - a.x, b.y - a.y), nx = (-(b.y - a.y) / L) * (t / 2), ny = ((b.x - a.x) / L) * (t / 2);
  return [seg(a.x + nx, a.y + ny, b.x + nx, b.y + ny, layer), seg(a.x - nx, a.y - ny, b.x - nx, b.y - ny, layer)];
};
const box = (x: number, y: number, w: number, h: number, layer = "columns") => [seg(x - w / 2, y - h / 2, x + w / 2, y - h / 2, layer), seg(x + w / 2, y - h / 2, x + w / 2, y + h / 2, layer), seg(x + w / 2, y + h / 2, x - w / 2, y + h / 2, layer), seg(x - w / 2, y + h / 2, x - w / 2, y - h / 2, layer)];
const room = [...faces({ x: 0, y: 0 }, { x: 20000, y: 0 }), ...faces({ x: 20000, y: 0 }, { x: 20000, y: 20000 }), ...faces({ x: 0, y: 20000 }, { x: 20000, y: 20000 }), ...faces({ x: 0, y: 0 }, { x: 0, y: 20000 })];
const cols = [[2000, 2000], [8000, 2000], [14000, 2000], [2000, 8000]].flatMap(([x, y]) => box(x, y, 300, 500));
const draw = (segments: Segment[], arcs: ParsedDrawing["arcs"] = []): ParsedDrawing => ({ segments, arcs, texts: [], layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "content", bounds: { min: { x: 0, y: 0 }, max: { x: 20000, y: 20000 } } });
const read = (drawing: ParsedDrawing) => ({ drawing, walls: detectWalls(drawing), offAxis: offAxisWalls(drawing), archColumns: findArchColumns(drawing), openings: findShafts(drawing) });
const no = (...m: Mark[]): Answers => Object.fromEntries(m.map((q) => [q.id, { mark: q, is: false }]));

describe("the reading put to the engineer", () => {
  it("a plain plan: everything read is shown and nothing is asked", () => {
    const v = reviewReading(read(draw([...room, ...cols])));
    expect(v.marks.filter((m) => m.kind === "wall").length).toBeGreaterThanOrEqual(4);
    expect(v.marks.filter((m) => m.kind === "column")).toHaveLength(4);
    expect(v.asks).toEqual([]);
  });

  it("a sloped wall on the walls' layer that meets the walls is not asked about", () => {
    const v = reviewReading(read(draw([...room, ...faces({ x: 0, y: 5000 }, { x: 5000, y: 0 })])));
    expect(v.marks.some((m) => m.kind === "sloped")).toBe(true);
    expect(v.asks).toEqual([]);
  });

  it("a sloped pair of lines on another layer — a roof truss — is asked about, and 'not a wall' takes it out", () => {
    const d = draw([...room, ...faces({ x: 3000, y: 3000 }, { x: 9000, y: 12000 }, "truss", 120)]);
    const v = reviewReading(read(d));
    expect(v.asks.map((a) => [a.mark.kind, a.reason, a.layer])).toEqual([["sloped", "layer", "truss"]]);
    const after = applyAnswers(d, no(v.asks[0].mark));
    expect(offAxisWalls(after)).toEqual([]);
    expect(detectWalls(after)).toEqual(detectWalls(draw(room)));
    expect(d.segments).toHaveLength(room.length + 2); // the drawing given is not changed
  });

  it("walls side by side inside a stair are asked about as treads; said to be, they go", () => {
    const treads = Array.from({ length: 8 }, (_, k) => seg(9000, 8000 + k * 280, 10200, 8000 + k * 280, "stairs"));
    const d = draw([...room, ...treads]), p = read(d), stair = { min: { x: 9000, y: 8000 }, max: { x: 10200, y: 9960 } };
    const fake = { ...p, walls: [...p.walls.filter((w) => w.a.x < 100 || w.b.x > 19000 || Math.abs(w.a.y - w.b.y) > 5), ...[8140, 8700, 9260].map((y) => ({ a: { x: 9000, y }, b: { x: 10200, y }, thickness: 280, orientation: "H" as const }))] };
    const v = reviewReading({ ...fake, stairs: [stair] });
    expect(v.asks.map((a) => a.reason)).toEqual(["treads", "treads", "treads"]);
    const after = applyAnswers(d, no(...v.asks.map((a) => a.mark)));
    expect(detectWalls(after).some((w) => w.a.x > 8000 && w.b.x < 12000 && w.a.y > 7000 && w.a.y < 11000)).toBe(false);
    // the stair itself is still found, tread for tread
    expect(findStairs(after)).toEqual(findStairs(d));
    expect(findStairs(d).length + findSteps(d).length).toBeGreaterThan(0);
    expect(reviewReading(fake).asks).toEqual([]);
  });

  it("a sloped wall that touches nothing is asked about", () => {
    expect(reviewReading(read(draw([...room, ...faces({ x: 6000, y: 6000 }, { x: 9000, y: 10000 })]))).asks.map((a) => a.reason)).toEqual(["loose"]);
  });

  it("a full double circle is asked about: a dome or a round wall; as a dome it loads nothing", () => {
    const arc = (r: number) => ({ c: { x: 10000, y: 10000 }, r, start: 0, end: 360, layer: "WALL" });
    const d = draw(room, [arc(3850), arc(4150)]);
    expect(offAxisWalls(d).length).toBeGreaterThan(8);
    const v = reviewReading(read(d));
    expect(v.asks.map((a) => a.reason)).toEqual(["circle"]);
    expect(offAxisWalls(applyAnswers(d, no(v.asks[0].mark)))).toEqual([]);
  });

  it("the X over a hall is asked about; said to be floor, there is no void", () => {
    const d = draw([...room, seg(3000, 3000, 16000, 16000, "finish"), seg(3000, 16000, 16000, 3000, "finish")]);
    const v = reviewReading(read(d));
    expect(v.asks.map((a) => a.reason)).toContain("hall");
    const hall = v.asks.find((a) => a.reason === "hall")!.mark;
    expect(findShafts(applyAnswers(d, no(hall)))).toEqual([]);
  });

  it("any wall or column can be taken out, asked about or not — and only that one goes", () => {
    const d = draw([...room, ...cols, ...faces({ x: 10000, y: 0 }, { x: 10000, y: 20000 })]);
    const v = reviewReading(read(d));
    const inner = v.marks.find((m) => m.kind === "wall" && m.shape.t === "line" && Math.abs(m.shape.a.x - 10000) < 50 && Math.abs(m.shape.b.x - 10000) < 50)!;
    const col = v.marks.find((m) => m.kind === "column" && m.shape.t === "box" && Math.abs(m.shape.at.x - 8000) < 5)!;
    const w = read(applyAnswers(d, no(inner, col)));
    expect(w.walls.some((q) => q.orientation === "V" && Math.abs(q.a.x - 10000) < 50)).toBe(false);
    expect(w.walls.length).toBeGreaterThanOrEqual(4);
    expect(reviewReading(w).marks.filter((m) => m.kind === "wall" && m.shape.t === "line" && Math.abs(m.shape.a.x) < 200 && Math.abs(m.shape.b.x) < 200)).toHaveLength(1);
  });

  it("'yes, it is' changes nothing in the drawing", () => {
    const d = draw(room), m = reviewReading(read(d)).marks[0];
    expect(applyAnswers(d, { [m.id]: { mark: m, is: true } })).toBe(d);
    expect(applyAnswers(d, undefined)).toBe(d);
  });
});
