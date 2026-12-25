import { describe, expect, it } from "vitest";
import { findShafts } from "./archColumns";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { coreWalls, shaftTied } from "./lateral";
import { proposeLayout } from "./layout";
import { removeVoidPanels } from "./openings";
import { applyAnswers, reviewReading } from "./readingReview";
import { sampleVillaDxf } from "./sampleVilla";
import { findDomes } from "./specialElements";
import { designStair, findStairs } from "./stairs";
import { TEST_INPUTS } from "./testInputs";
import { offAxisWalls } from "./unread";
import type { Layout, ParsedDrawing, Segment } from "./types";
import { detectDoors, detectWalls } from "./walls";

const villa = parseDxf(sampleVillaDxf());
const walls = detectWalls(villa);
const inputs = { ...TEST_INPUTS, floors: 3 };
const layout = proposeLayout(walls, detectDoors(villa), inputs);
const far = { x: Math.max(...layout.slabs.map((s) => s.max.x)) + 5000, y: layout.slabs[0].min.y };
const p = layout.slabs[0], mid = { x: (p.min.x + p.max.x) / 2, y: (p.min.y + p.max.y) / 2 };
const texts = (s: { items: { k: string }[] }) => s.items.filter((i) => i.k === "text").map((i) => (i as unknown as { en: string }).en);

const box = (x: number, y: number, w: number, h: number, layer = "columns"): Segment[] => {
  const c = [{ x: x - w / 2, y: y - h / 2 }, { x: x + w / 2, y: y - h / 2 }, { x: x + w / 2, y: y + h / 2 }, { x: x - w / 2, y: y + h / 2 }];
  return c.map((a, i) => ({ a, b: c[(i + 1) % 4], layer }));
};
const drawing = (segments: Segment[], arcs: ParsedDrawing["arcs"] = []): ParsedDrawing => ({ segments, arcs, texts: [], layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "content", bounds: { min: { x: 0, y: 0 }, max: { x: 20000, y: 20000 } } });

describe("a shaft and the earthquake", () => {
  it("one shaft drawn by the two faces of its wall is one shaft, its inner face; two shafts side by side stay two", () => {
    const cols = [[1000, 1000], [6000, 1000], [1000, 6000], [6000, 6000]].flatMap(([x, y]) => box(x, y, 300, 500));
    const found = findShafts(drawing([...cols, ...box(12000, 12000, 2500, 2292), ...box(12000, 12060, 2583, 2542)]));
    expect(found).toHaveLength(1);
    expect(found[0].w).toBeCloseTo(2500, 0);
    expect(findShafts(drawing([...cols, ...box(12000, 12000, 2000, 2000), ...box(14300, 12000, 2000, 2000)]))).toHaveLength(2);
  });

  it("a tower clear of every slab takes no earthquake, and that is said; a shaft in the floor still does", () => {
    const apart: Layout = { ...layout, openings: [{ at: far, w: 2500, h: 2500, kind: "shaft" }] };
    expect(shaftTied(apart, apart.openings![0])).toBe(false);
    expect(coreWalls(apart, 200)).toEqual([]);
    const r = designStructure(apart, inputs), plain = designStructure(layout, inputs);
    expect(r.lateral!.walls).toEqual([]);
    expect(r.lateral!.columnMoment).toBe(plain.lateral!.columnMoment);
    expect(r.warnings).toContain("lateral-shaft-apart");
    expect(plain.warnings).not.toContain("lateral-shaft-apart");
    const inside: Layout = { ...layout, openings: [{ at: mid, w: 1800, h: 2000, kind: "shaft" }] };
    expect(coreWalls(inside, 200)).toHaveLength(4);
    // …unless it is a minaret's
    expect(coreWalls({ ...inside, minarets: [{ c: mid, r: 900, by: "shape", stair: true }] }, 200)).toEqual([]);
  });

  it("no slab hangs as a ledge round a minaret that fills its panel", () => {
    const o = { at: mid, w: p.max.x - p.min.x - 2000, h: p.max.y - p.min.y - 2000, kind: "shaft" as const };
    const m = { c: mid, r: 900, by: "shape" as const, stair: true };
    const base: Layout = { ...layout, openings: [o] };
    expect(removeVoidPanels(base).slabs).toHaveLength(layout.slabs.length);
    expect(Math.max(o.w, o.h)).toBeLessThan(6000);
    expect(removeVoidPanels({ ...base, minarets: [m] }).slabs).toHaveLength(layout.slabs.length - 1);
  });
});

describe("a dome the engineer said is no wall", () => {
  it("leaves the walls and is still found as a dome", () => {
    const ring = (r: number) => ({ c: { x: 9000, y: 9000 }, r, start: 0, end: 360, layer: "0" }) as ParsedDrawing["arcs"][number];
    const d = drawing(box(9000, 9000, 18000, 18000, "WALL"), [ring(4150), ring(3850)]);
    const w = { drawing: d, walls: detectWalls(d), offAxis: offAxisWalls(d), archColumns: [], openings: [] }, mark = reviewReading(w).asks.find((a) => a.reason === "circle")!.mark;
    const after = applyAnswers(d, { [mark.id]: { mark, is: false } });
    expect(after.arcs).toEqual([]);
    expect(findDomes(after, true)).toHaveLength(1);
    expect(findDomes(after, false)).toEqual([]);
  });
});

describe("a stair by the storey it climbs", () => {
  const flight = (y0: number, n: number): Segment[] => Array.from({ length: n }, (_, k) => ({ a: { x: 2000 + k * 280, y: y0 }, b: { x: 2000 + k * 280, y: y0 + 1200 }, layer: "3" }));
  const st = (n: number) => findStairs(drawing([...flight(1000, n), ...flight(2500, n)]))[0];
  it("steps that only suit the taller ground storey are measured on it; steps that suit the typical one stay on it", () => {
    const tall = designStair(st(11), { ...inputs, floorHeight: 3000, groundHeight: 3750 });
    expect(tall.risers).toBe(24);
    expect(tall.riser).toBe(156);
    expect(tall.notes).not.toContain("stair-riser");
    expect(designStair(st(9), { ...inputs, floorHeight: 3000, groundHeight: 3750 }).riser).toBe(150);
    // …and steps that suit no storey are still told
    expect(designStair(st(11), { ...inputs, floorHeight: 3000 }).notes).toContain("stair-riser");
  });
});

describe("what the sheets say", () => {
  const tall = { ...inputs, groundHeight: 3750 };
  const r = designStructure(layout, tall);
  const set = buildDrawingSet(layout, r, walls, tall, { project: "x", date: "-" });
  const notes = texts(set.sheets.find((s) => s.title.en === "GENERAL NOTES")!).join(" ");
  it("the notes give each storey's height and do not deny the earthquake that was calculated", () => {
    expect(notes).toContain(`from the bottom: 3.75, ${(tall.floorHeight / 1000).toFixed(2)}`);
    expect(notes).not.toContain("NOT checked");
    expect(notes).toContain("carried by the frames of columns and beams");
  });
  it("without core walls the lateral sheet does not speak of shear walls, and says the twist is in the columns' moments", () => {
    const s = set.sheets.find((q) => /LATERAL/.test(q.title.en))!, t = texts(s).join(" ");
    expect(s.title.en).not.toMatch(/SHEAR WALL/);
    expect(t).not.toMatch(/SHEAR WALL/);
    expect(t).toContain("include the building's twist");
    expect(t).toMatch(/Twist: most loaded column C\d+/);
  });
  it("nothing on any sheet starts below or beside its frame", () => {
    for (const s of set.sheets) for (const i of s.items) if (i.k === "text") {
      const at = (i as unknown as { at: { x: number; y: number } }).at;
      expect(at.y, `${s.no} ${(i as unknown as { en: string }).en}`).toBeGreaterThanOrEqual(10);
      expect(at.x).toBeGreaterThanOrEqual(20);
      expect(at.x).toBeLessThanOrEqual(831);
    }
  });
});
