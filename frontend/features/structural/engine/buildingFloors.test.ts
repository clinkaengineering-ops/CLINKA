import { describe, expect, it } from "vitest";
import type { Layout, ParsedDrawing, Segment, Wall } from "./types";
import { detectWalls } from "./walls";
import { columnsThroughFloors, floorLikeness, floorOfTitle, SAME_FLOOR } from "./buildingFloors";

const seg = (ax: number, ay: number, bx: number, by: number, layer: string): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, layer });
const square = (cx: number, cy: number, s: number): Segment[] => [
  seg(cx - s / 2, cy - s / 2, cx + s / 2, cy - s / 2, "COLUMN"), seg(cx + s / 2, cy - s / 2, cx + s / 2, cy + s / 2, "COLUMN"),
  seg(cx + s / 2, cy + s / 2, cx - s / 2, cy + s / 2, "COLUMN"), seg(cx - s / 2, cy + s / 2, cx - s / 2, cy - s / 2, "COLUMN"),
];
/**
 * A floor: a box `w` × 6 m of 250 mm walls, architect's columns every 5 m on
 * the long sides, an optional wall across at `wallX`; drawn at (ox, oy) on the sheet.
 */
function floor(ox: number, oy: number, w = 10000, wallX?: number): ParsedDrawing {
  const s: Segment[] = [];
  const wallH = (y: number, x0: number, x1: number) => s.push(seg(x0 + ox, y - 125 + oy, x1 + ox, y - 125 + oy, "WALL"), seg(x0 + ox, y + 125 + oy, x1 + ox, y + 125 + oy, "WALL"));
  const wallV = (x: number, y0: number, y1: number) => s.push(seg(x - 125 + ox, y0 + oy, x - 125 + ox, y1 + oy, "WALL"), seg(x + 125 + ox, y0 + oy, x + 125 + ox, y1 + oy, "WALL"));
  wallH(0, 0, w); wallH(6000, 0, w); wallV(0, 0, 6000); wallV(w, 0, 6000);
  if (wallX !== undefined) wallV(wallX, 0, 6000);
  for (let x = 0; x <= w; x += 5000) for (const y of [0, 6000]) s.push(...square(x + ox, y + oy, 300));
  return { segments: s, arcs: [], texts: [], layers: ["WALL", "COLUMN"], unitScale: 1, unitSource: "header", bounds: { min: { x: ox - 500, y: oy - 500 }, max: { x: ox + w + 500, y: oy + 6500 } } };
}
/** the design floor (10 × 6 m): six columns on the outline + C7 in the middle */
function layout(): Layout {
  const x = [0, 5000, 10000].map((pos, i) => ({ id: "ABC"[i], axis: "X" as const, pos }));
  const y = [0, 3000, 6000].map((pos, i) => ({ id: `${i + 1}`, axis: "Y" as const, pos }));
  const pts: [number, number][] = [[0, 0], [1, 0], [2, 0], [0, 2], [1, 2], [2, 2], [1, 1]];
  const columns = pts.map(([i, j], k) => ({ id: `C${k + 1}`, xi: i, yi: j, at: { x: x[i].pos, y: y[j].pos }, inRoom: false, arch: k < 6 ? { w: 300, h: 300 } : undefined }));
  return { grid: { x, y }, inside: [], columns, beams: [], slabs: [], warnings: [] };
}
const designWalls: Wall[] = detectWalls(floor(0, 0, 10000, 5000));

describe("what a sheet title says about the floor", () => {
  it("reads the kind and the storey number in Arabic and English", () => {
    expect(floorOfTitle("المسقط الأفقي للدور الأرضي")).toEqual({ kind: "ground", level: 0 });
    expect(floorOfTitle("مسقط البدروم")).toEqual({ kind: "basement", level: -1 });
    expect(floorOfTitle("مسقط الدور الثالث")).toEqual({ kind: "upper", level: 3 });
    expect(floorOfTitle("الدور الحادي عشر")).toEqual({ kind: "upper", level: 11 });
    expect(floorOfTitle("TYPICAL FLOOR PLAN")).toEqual({ kind: "typical", level: null });
    expect(floorOfTitle("5th floor plan")).toEqual({ kind: "upper", level: 5 });
    expect(floorOfTitle("مسقط السطح").kind).toBe("roof");
    // titles as real files write them
    expect(floorOfTitle("مسقط الميزاني%%168").kind).toBe("mezzanine");
    expect(floorOfTitle("MEZZANINIE FLOOR PLAN").kind).toBe("mezzanine");
    expect(floorOfTitle("المسقط افقي للدور الملحق")).toEqual({ kind: "upper", level: 98 });
    expect(floorOfTitle("ROOF DECK & ADD. FLOOR PLAN")).toEqual({ kind: "upper", level: 98 });
    expect(floorOfTitle("A-101")).toEqual({ kind: "unknown", level: null });
  });
});

describe("floors that are the same", () => {
  it("the same plan drawn elsewhere on the sheet is the same floor", () => {
    const a = detectWalls(floor(0, 0, 10000, 5000)), b = detectWalls(floor(70000, 1234, 10000, 5000));
    expect(floorLikeness(a, b)).toBeGreaterThanOrEqual(SAME_FLOOR);
  });
  it("a floor with other walls, or a shorter one, is a different floor", () => {
    const a = detectWalls(floor(0, 0, 10000, 5000));
    expect(floorLikeness(a, detectWalls(floor(70000, 0, 10000, 2000)))).toBeLessThan(SAME_FLOOR);
    expect(floorLikeness(a, detectWalls(floor(70000, 0, 5000)))).toBeLessThan(SAME_FLOOR);
  });
});

describe("the columns through every floor", () => {
  it("a column in the middle of a shop on the ground floor is a conflict", () => {
    const r = columnsThroughFloors(layout(), designWalls, [
      { title: "أرضي", drawing: floor(50000, 0), same: false }, // no wall across: C7 stands in the open
      { title: "متكرر", drawing: null, same: true },
    ]);
    expect(r.conflicts).toEqual(["C7"]);
    expect(r.planted).toEqual([]);
    expect(r.floors[0].problems).toEqual([{ id: "C7", issue: "space" }]);
  });

  it("a set-back at the top: the columns it does not reach simply end", () => {
    const r = columnsThroughFloors(layout(), designWalls, [
      { title: "متكرر", drawing: null, same: true },
      { title: "الأخير", drawing: floor(50000, 0, 5000), same: false }, // only the left half
    ]);
    expect(r.planted).toEqual([]);
    expect(r.floors[1].problems.filter((p) => p.issue === "ends").map((p) => p.id).sort()).toEqual(["C3", "C6"]);
  });

  it("a shorter floor BELOW: the columns above it start in mid-air (planted)", () => {
    const r = columnsThroughFloors(layout(), designWalls, [
      { title: "أرضي", drawing: floor(50000, 0, 5000), same: false },
      { title: "متكرر", drawing: null, same: true },
    ]);
    expect(r.planted.sort()).toEqual(["C3", "C6"]);
    expect(r.floors[0].problems.filter((p) => p.issue === "planted")).toHaveLength(2);
  });

  it("a floor that cannot be laid over the design floor is reported, not guessed", () => {
    const empty: ParsedDrawing = { segments: [], arcs: [], texts: [], layers: [], unitScale: 1, unitSource: "header", bounds: { min: { x: 0, y: 0 }, max: { x: 1, y: 1 } } };
    const r = columnsThroughFloors(layout(), designWalls, [{ title: "؟", drawing: empty, same: false }, { title: "متكرر", drawing: null, same: true }]);
    expect(r.unchecked).toEqual(["؟"]);
    expect(r.planted).toEqual([]);
  });
});
