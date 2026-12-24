import { describe, expect, it } from "vitest";
import { findSheets, sheetOfArea } from "./sheets";
import { classifySheets } from "./buildingFloors";
import type { ParsedDrawing, Segment } from "./types";

const seg = (x1: number, y1: number, x2: number, y2: number, layer = "WALL"): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer });
/** a floor: outer walls (two faces), inner walls all over, door swings — x0..x0+w by y0..y0+h (mm) */
function floor(x0: number, y0: number, w: number, h: number) {
  const segments: Segment[] = [];
  for (const t of [0, 200]) {
    segments.push(seg(x0 + t, y0 + t, x0 + w - t, y0 + t), seg(x0 + w - t, y0 + t, x0 + w - t, y0 + h - t));
    segments.push(seg(x0 + w - t, y0 + h - t, x0 + t, y0 + h - t), seg(x0 + t, y0 + h - t, x0 + t, y0 + t));
  }
  for (let k = 1; k < 30; k++) {
    const x = x0 + (k * w) / 30, y = y0 + 200 + ((k * 7) % 10) * ((h - 3600) / 10);
    segments.push(seg(x, y, x, y + 3000), seg(x + 120, y, x + 120, y + 3000));
  }
  const arcs = [1, 2, 3, 4].map((k) => ({ c: { x: x0 + (k * w) / 5, y: y0 + h / 2 }, r: 900, start: 0, end: 90, layer: "DOOR" }));
  return { segments, arcs };
}
function drawing(parts: { segments: Segment[]; arcs: ParsedDrawing["arcs"] }[], texts: ParsedDrawing["texts"]): ParsedDrawing {
  const segments = parts.flatMap((p) => p.segments), arcs = parts.flatMap((p) => p.arcs);
  const xs = segments.flatMap((s) => [s.a.x, s.b.x]), ys = segments.flatMap((s) => [s.a.y, s.b.y]);
  return {
    segments, arcs, texts, layers: [...new Set(segments.map((s) => s.layer))], unitScale: 1, unitSource: "header",
    bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } },
  };
}
const text = (t: string, x: number, y: number, height = 400) => ({ text: t, at: { x, y }, height, layer: "TEXT" });

describe("a sheet the engineer draws himself on the sheets step", () => {
  // two floors drawn touching each other, only one of them titled: the platform takes them for one sheet
  const d = drawing(
    [floor(0, 0, 20000, 15000), floor(20300, 0, 20000, 15000)],
    [text("مسقط الدور الأول", 28000, 14000), text("واجهة أمامية", 60000, 60000)],
  );

  it("the platform alone finds one sheet for the two floors", () => {
    expect(findSheets(d).length).toBe(1);
  });

  it("the rectangle round one floor is a sheet with that floor's own title and lines", () => {
    const s = sheetOfArea(d, { min: { x: 20250, y: -500 }, max: { x: 40500, y: 15500 } }, 7);
    expect(s.manual).toBe(true);
    expect(s.id).toBe(7);
    expect(s.title).toBe("مسقط الدور الأول");
    // the second floor's lines only: half of the file's
    expect(s.segments).toBe(d.segments.length / 2);
    expect(s.plan).toBe(true);
  });

  it("its type is picked by the platform as for any sheet: a floor plan", () => {
    const sheets = [...findSheets(d), sheetOfArea(d, { min: { x: 20250, y: -500 }, max: { x: 40500, y: 15500 } }, 1)];
    const info = classifySheets(d, sheets);
    expect(info[1].role).toBe("plan");
  });

  it("an elevation's title inside the rectangle is read, and the sheet is taken for an elevation", () => {
    // an elevation: long level lines, no doors, its title inside the rectangle
    const elev: Segment[] = [];
    for (let k = 0; k < 40; k++) elev.push(seg(100000, k * 400, 120000, k * 400, "ELEV"));
    const e = drawing([floor(0, 0, 20000, 15000), { segments: elev, arcs: [] }], [text("مسقط الدور الأرضي", 8000, 14000), text("الواجهة الرئيسية", 105000, -1500)]);
    const s = sheetOfArea(e, { min: { x: 99000, y: -3000 }, max: { x: 121000, y: 17000 } }, 5);
    expect(s.title).toBe("الواجهة الرئيسية");
    const info = classifySheets(e, [...findSheets(e), s]);
    expect(info[info.length - 1].role).toBe("elevation");
  });

  it("a title outside the rectangle is not taken", () => {
    // the other floor's title, 8 m to the right of this rectangle
    const s = sheetOfArea(d, { min: { x: -500, y: -500 }, max: { x: 20250, y: 15500 } }, 2);
    expect(s.title).toBe("");
  });
});
