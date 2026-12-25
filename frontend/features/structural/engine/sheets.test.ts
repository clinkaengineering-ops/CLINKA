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

describe("a file whose drawings are scattered far apart (Saudi office file)", () => {
  // three framed sheets 8 m apart, a far-away detail 3 km off, and one stray
  // 160 m line down the edge tying them (B03: on the DOOR layer)
  const frame = (x0: number, y0: number, w: number, h: number) => [
    seg(x0, y0, x0 + w, y0, "BORDER"), seg(x0 + w, y0, x0 + w, y0 + h, "BORDER"),
    seg(x0 + w, y0 + h, x0, y0 + h, "BORDER"), seg(x0, y0 + h, x0, y0, "BORDER"),
  ];
  const shift = (s: Segment[], dx: number, dy: number) => s.map((q) => seg(q.a.x + dx, q.a.y + dy, q.b.x + dx, q.b.y + dy, q.layer));
  const segs = [
    ...frame(0, 0, 75000, 55000), ...shift(plan(0, 30000, 25000), 15000, 15000),
    ...frame(83000, 0, 75000, 55000), ...shift(plan(0, 28000, 24000), 100000, 15000),
    ...frame(40000, -63000, 75000, 55000), ...shift(plan(0, 26000, 20000), 60000, -45000),
    ...shift(plan(0, 10000, 8000), 3_000_000, 0),
    seg(170000, -63000, 170000, 97000, "DOOR"),
  ];
  const texts = [
    { at: { x: 30000, y: 5000 }, text: "FIRST FLOOR PLAN", height: 800 },
    { at: { x: 114000, y: 5000 }, text: "ROOF DECK PLAN", height: 800 },
    { at: { x: 73000, y: -58000 }, text: "ELEVATION", height: 800 },
  ];

  it("splits the three framed sheets apart instead of one 170 m 'building'", () => {
    const sheets = findSheets(drawing(segs, texts));
    const big = sheets.filter((s) => s.max.x - s.min.x > 50000);
    expect(big.length).toBeGreaterThanOrEqual(3);
    for (const s of big) expect(s.max.x - s.min.x).toBeLessThan(100000);
    expect(sheets.some((s) => s.title === "FIRST FLOOR PLAN")).toBe(true);
  });

  it("splits framed sheets in a row only 2 m apart, by their frames (V13: five A1 frames, 271 m)", () => {
    const row = [0, 1, 2, 3, 4].flatMap((k) => [
      ...frame(k * 54000, 0, 52000, 40000),
      ...frame(k * 54000 + 1000, 1000, 50000, 38000), // inner frame line
      ...shift(plan(0, 25000, 20000), k * 54000 + 10000, 10000),
    ]);
    // the plans are tied by one long axis line running through all the sheets
    const sheets = findSheets(drawing([...row, seg(-2000, 20000, 272000, 20000, "CEN")], [{ at: { x: 63000, y: 3000 }, text: "FIRST FLOOR PLAN", height: 800 }]));
    expect(sheets.filter((s) => s.max.x - s.min.x > 40000 && s.max.x - s.min.x < 60000).length).toBe(5);
  });

  it("leaves one building alone (no re-cut under 100 m)", () => {
    const one = findSheets(drawing(plan(0, 40000, 30000), []));
    expect(one).toHaveLength(1);
  });
});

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

describe("plain plans in a file full of heavy drawings", () => {
  const move = (s: Segment[], dx: number, dy: number) => s.map((q) => seg(q.a.x + dx, q.a.y + dy, q.b.x + dx, q.b.y + dy, q.layer));
  /** a drawing of n short lines, as an elevation with its trees */
  const heavy = (x0: number, y0: number, n: number) => Array.from({ length: n }, (_, k) => seg(x0 + (k % 200) * 150, y0 + Math.floor(k / 200) * 150, x0 + (k % 200) * 150 + 140, y0 + Math.floor(k / 200) * 150 + 60, "TREE"));
  const rows = (x0: number) => [0, 9000, 18000].flatMap((dy) => move(plan(x0, 30000, 8000), 0, dy));
  const two = [...rows(0), ...rows(80000)]; // two plans of some 200 lines each, 50 m apart; the heavy drawings stand 20 km off, so the gap looked for is 80 m
  const title = (x: number, text: string) => ({ at: { x: x + 9000, y: -2500 }, text, height: 700 });

  it("are cut apart when each has its own title, though each is under 1% of the file's lines (V28)", () => {
    const d = drawing([...two, ...heavy(0, 20_000_000, 30000)], [title(0, "GROUND FLOOR PLAN"), title(80000, "FIRST FLOOR PLAN")]);
    const plans = findSheets(d).filter((s) => /FLOOR PLAN/.test(s.title));
    expect(plans.map((s) => s.title).sort()).toEqual(["FIRST FLOOR PLAN", "GROUND FLOOR PLAN"]);
    for (const s of plans) expect(s.max.x - s.min.x).toBeLessThan(35000);
  });

  it("a detached block without a title of its own stays with its building", () => {
    const d = drawing([...two, ...heavy(0, 20_000_000, 30000)], [title(0, "GROUND FLOOR PLAN")]);
    const s = findSheets(d).find((q) => q.title === "GROUND FLOOR PLAN");
    expect(s!.max.x - s!.min.x).toBeGreaterThan(100000);
  });
});