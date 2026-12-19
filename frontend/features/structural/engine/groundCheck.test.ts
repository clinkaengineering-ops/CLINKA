import { describe, expect, it } from "vitest";
import type { Layout, ParsedDrawing, Segment } from "./types";
import { alignByColumns, checkGroundFloor, shiftDrawing } from "./groundCheck";

const seg = (ax: number, ay: number, bx: number, by: number, layer: string): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, layer });
const square = (cx: number, cy: number, s: number, layer = "COLUMN"): Segment[] => [
  seg(cx - s / 2, cy - s / 2, cx + s / 2, cy - s / 2, layer), seg(cx + s / 2, cy - s / 2, cx + s / 2, cy + s / 2, layer),
  seg(cx + s / 2, cy + s / 2, cx - s / 2, cy + s / 2, layer), seg(cx - s / 2, cy + s / 2, cx - s / 2, cy - s / 2, layer),
];
/** a 10 × 6 m box of 250 mm walls (two lines each), columns at the corners and mid-sides, shifted by (ox, oy) */
function groundPlan(ox: number, oy: number, extraWallX?: number): ParsedDrawing {
  const s: Segment[] = [];
  const wallH = (y: number, x0: number, x1: number) => s.push(seg(x0 + ox, y - 125 + oy, x1 + ox, y - 125 + oy, "WALL"), seg(x0 + ox, y + 125 + oy, x1 + ox, y + 125 + oy, "WALL"));
  const wallV = (x: number, y0: number, y1: number) => s.push(seg(x - 125 + ox, y0 + oy, x - 125 + ox, y1 + oy, "WALL"), seg(x + 125 + ox, y0 + oy, x + 125 + ox, y1 + oy, "WALL"));
  wallH(0, 0, 10000); wallH(6000, 0, 10000); wallV(0, 0, 6000); wallV(10000, 0, 6000);
  if (extraWallX !== undefined) wallV(extraWallX, 0, 6000);
  for (const [x, y] of [[0, 0], [5000, 0], [10000, 0], [0, 6000], [5000, 6000], [10000, 6000]]) s.push(...square(x + ox, y + oy, 300));
  return { segments: s, arcs: [], texts: [], layers: ["WALL", "COLUMN"], unitScale: 1, unitSource: "header", bounds: { min: { x: ox - 500, y: oy - 500 }, max: { x: ox + 10500, y: oy + 6500 } } };
}
/** the typical floor's columns: the six of the ground plan + one in the middle of the box */
function layout(): Layout {
  const x = [0, 5000, 10000].map((pos, i) => ({ id: "ABC"[i], axis: "X" as const, pos }));
  const y = [0, 3000, 6000].map((pos, i) => ({ id: `${i + 1}`, axis: "Y" as const, pos }));
  const pts: [number, number][] = [[0, 0], [1, 0], [2, 0], [0, 2], [1, 2], [2, 2], [1, 1]];
  const columns = pts.map(([i, j], k) => ({ id: `C${k + 1}`, xi: i, yi: j, at: { x: x[i].pos, y: y[j].pos }, inRoom: false, arch: k < 6 ? { w: 300, h: 300 } : undefined }));
  return { grid: { x, y }, inside: [], columns, beams: [], slabs: [], warnings: [] };
}
const typWalls = (() => {
  const w = (ax: number, ay: number, bx: number, by: number, o: "H" | "V") => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 250, orientation: o, layer: "WALL" });
  return [w(0, 0, 10000, 0, "H"), w(0, 6000, 10000, 6000, "H"), w(0, 0, 0, 6000, "V"), w(10000, 0, 10000, 6000, "V")];
})() as never;

describe("columns on the ground floor plan", () => {
  it("finds the shift that makes the most columns meet", () => {
    const upper = [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 0, y: 6000 }, { x: 5000, y: 6000 }];
    const lower = upper.map((p) => ({ x: p.x - 40000, y: p.y + 1234 }));
    const a = alignByColumns(upper, lower)!;
    expect(a.dx).toBeCloseTo(40000, 0);
    expect(a.dy).toBeCloseTo(-1234, 0);
    expect(a.matched).toBe(4);
    expect(shiftDrawing(groundPlan(0, 0), 10, 20).segments[0].a).toEqual({ x: 10, y: -105 });
  });

  it("a column in the middle of a shop is reported; one in a wall is fine", () => {
    // the ground plan sits 50 m away on the sheet: lined up by the columns
    const open = checkGroundFloor(groundPlan(50000, 0), layout(), typWalls)!;
    expect(open.method).toBe("columns");
    expect(open.columns.filter((c) => c.status === "column")).toHaveLength(6);
    expect(open.columns.find((c) => c.id === "C7")!.status).toBe("space");
    // the same plan with a wall through the middle: the column hides in it
    const walled = checkGroundFloor(groundPlan(50000, 0, 5000), layout(), typWalls)!;
    expect(walled.columns.find((c) => c.id === "C7")!.status).toBe("wall");
  });
});
