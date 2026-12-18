import { describe, expect, it } from "vitest";
import { findSheets } from "./sheets";
import { findAxes } from "./axes";
import type { ParsedDrawing, Segment } from "./types";

const seg = (x1: number, y1: number, x2: number, y2: number, layer: string): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer });
/** a rough plan: outer walls (two faces) and inner walls, x0..x0+w by 0..h (mm) */
function plan(x0: number, w: number, h: number): Segment[] {
  const out: Segment[] = [];
  for (const t of [0, 200]) {
    out.push(seg(x0 + t, t, x0 + w - t, t, "WALL"), seg(x0 + w - t, t, x0 + w - t, h - t, "WALL"));
    out.push(seg(x0 + w - t, h - t, x0 + t, h - t, "WALL"), seg(x0 + t, h - t, x0 + t, t, "WALL"));
  }
  // rooms: short inner walls spread over the whole plan
  for (let k = 1; k < 30; k++) {
    const x = x0 + (k * w) / 30, y = 200 + ((k * 7) % 10) * ((h - 3600) / 10);
    out.push(seg(x, y, x, y + 3000, "WALL"), seg(x + 120, y, x + 120, y + 3000, "WALL"));
  }
  return out;
}

function drawing(segments: Segment[], texts: ParsedDrawing["texts"]): ParsedDrawing {
  const xs = segments.flatMap((s) => [s.a.x, s.b.x]), ys = segments.flatMap((s) => [s.a.y, s.b.y]);
  return {
    segments, arcs: [], texts, layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "header",
    bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } },
  };
}

describe("two floor plans side by side", () => {
  // typical and ground floors 6 m apart, tied by long axis and dimension lines
  const segs = [
    ...plan(0, 14000, 17000),
    ...plan(20000, 14000, 16000),
    seg(-1000, 8000, 35000, 8000, "CEN"),
    seg(-1000, -1500, 35000, -1500, "DIM"),
  ];
  const texts = [
    { at: { x: 7000, y: -3000 }, text: "مسقط أفقي للدور المتكرر", height: 500 },
    { at: { x: 27000, y: -3000 }, text: "مسقط أفقي للدور الأرضي", height: 500 },
  ];

  it("are split into two sheets even when axis and dimension lines tie them", () => {
    const sheets = findSheets(drawing(segs, texts));
    expect(sheets).toHaveLength(2);
    expect(sheets.map((s) => s.title).sort()).toEqual(["مسقط أفقي للدور الأرضي", "مسقط أفقي للدور المتكرر"]);
    for (const s of sheets) expect(s.max.x - s.min.x).toBeLessThan(15000);
  });

  it("one plan with one title is left alone", () => {
    const one = findSheets(drawing([...plan(0, 14000, 17000), seg(-1000, 8000, 15000, 8000, "CEN")], [texts[0]]));
    expect(one).toHaveLength(1);
  });
});

describe("architect's axes", () => {
  it("reads long lines of the axis layer and ignores short centre lines", () => {
    const axes = [0, 4000, 9000].map((x) => seg(x, -1000, x, 13000, "CEN"));
    const rows = [0, 6000, 12000].map((y) => seg(-1000, y, 10000, y, "CEN"));
    const stray = seg(2000, 3000, 2000, 3800, "CEN"); // a door centre line
    const found = findAxes(drawing([...plan(0, 9000, 12000), ...axes, ...rows, stray], []));
    expect(found).toEqual({ x: [0, 4000, 9000], y: [0, 6000, 12000] });
  });

  it("is null without an axis layer", () => {
    expect(findAxes(drawing(plan(0, 9000, 12000), []))).toBeNull();
  });
});
