// Two floors drawn side by side in one file are two plans, not one building (an office's arch.dwg: ارضي and متكرر).
import { describe, expect, it } from "vitest";
import { decodeArabic } from "./arabicText";
import { findSheets, plansApart } from "./sheets";
import type { ParsedDrawing, Segment } from "./types";

const seg = (x1: number, y1: number, x2: number, y2: number, layer = "0"): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer });
type Door = ParsedDrawing["arcs"][number];
const door = (x: number, y: number): Door => ({ c: { x, y }, r: 900, start: 0, end: 90, layer: "DOOR" }) as Door;

/** a floor 10 × 20 m at x0: outer walls in two faces and rooms whose places follow `seed` */
function floor(x0: number, seed: number): { segs: Segment[]; doors: Door[] } {
  const segs: Segment[] = [];
  for (const t of [0, 200]) segs.push(seg(x0 + t, t, x0 + 10000 - t, t), seg(x0 + 10000 - t, t, x0 + 10000 - t, 20000 - t), seg(x0 + 10000 - t, 20000 - t, x0 + t, 20000 - t), seg(x0 + t, 20000 - t, x0 + t, t));
  for (let k = 0; k < 30; k++) {
    const x = x0 + 600 + ((k * (7 + seed * 4)) % 29) * 290, y = 500 + ((k * (11 + seed * 6)) % 31) * 520;
    const l = 900 + ((k * (3 + seed)) % 7) * 310;
    if (k % 2) segs.push(seg(x, y, x, y + l), seg(x + 120, y, x + 120, y + l));
    else segs.push(seg(x, y, Math.min(x + l, x0 + 9800), y), seg(x, y + 120, Math.min(x + l, x0 + 9800), y + 120));
  }
  return { segs, doors: [door(x0 + 3000, 4000), door(x0 + 6000, 9000), door(x0 + 3000, 14000)] };
}
function drawing(parts: { segs: Segment[]; doors: Door[] }[], texts: [string, number, number, number][] = [], extra: Segment[] = []): ParsedDrawing {
  // an axis line runs through everything drawn, as on the real sheet: no empty gap separates the plans
  const own = [...parts.flatMap((p) => p.segs), ...extra], ends = own.flatMap((s) => [s.a.x, s.b.x]);
  const segments = [...own, seg(Math.min(...ends) - 1000, 5000, Math.max(...ends) + 1000, 5000, "AXIS")], xs = segments.flatMap((s) => [s.a.x, s.b.x]), ys = segments.flatMap((s) => [s.a.y, s.b.y]);
  return {
    segments, arcs: parts.flatMap((p) => p.doors), texts: texts.map(([text, x, y, height]) => ({ text, at: { x, y }, height })) as ParsedDrawing["texts"],
    layers: ["0", "DOOR", "AXIS"], unitScale: 1, unitSource: "header",
    bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } },
  } as ParsedDrawing;
}
const notes: [string, number, number, number][] = [["plhL", 2000, 3000, 200], ["whgm", 5000, 8000, 200], ["l]oG", 7000, 2000, 200], ["k,L", 3000, 12000, 200], ["{hv", 1000, 9000, 200], ["l,>U", 4000, 15000, 200]];

describe("two floors side by side in one file", () => {
  it("P-146: the old fonts' ك and ي are read: متكرر, ارضي, بلكونة", () => {
    expect(decodeArabic("ljÊVV", true)).toBe("متكرر");
    expect(decodeArabic("HVqå", true)).toBe("ارضي");
    expect(decodeArabic("fgÊ,km", true)).toBe("بلكونة");
    expect(decodeArabic("Xtr%%229", true)).toBe("أفقي");
    expect(decodeArabic("H%%229ulhG", true)).toBe("الأعمال");
    expect(decodeArabic("Hgy'h%%238", true)).toBe("الغطاء");
    // a dash or a degree sign of its own stays itself, and so does a foreign word in a drawing without these fonts
    expect(decodeArabic("5 – 8 45°", true)).toBe("5 – 8 45°");
    expect(decodeArabic("Ångström å")).toBe("Ångström å");
  });

  it("P-146: two plans each titled by its floor's name alone are two sheets, with their names", () => {
    const s = findSheets(drawing([floor(0, 0), floor(16000, 1)], [...notes, ["HVqå", 4000, -2500, 1600], ["ljÊVV", 20000, -2500, 1600]]));
    expect(s.map((x) => x.title)).toEqual(["ارضي", "متكرر"]);
  });

  it("P-146: the same word written small in a room is a note, not a title", () => {
    expect(findSheets(drawing([floor(0, 0), floor(16000, 1)], [...notes, ["HVqå", 4000, 3000, 200], ["ljÊVV", 20000, 3000, 200]]))).toHaveLength(1);
  });

  it("P-147: without titles, the same walls standing twice are two plans", () => {
    expect(findSheets(drawing([floor(0, 0), floor(16000, 0)]))).toHaveLength(2);
  });

  it("P-147: two like units almost touching may be one building: not split", () => {
    expect(findSheets(drawing([floor(0, 0), floor(11200, 0)]))).toHaveLength(1);
  });

  it("P-147: a building whose two like wings are tied by an outer wall stays one", () => {
    const d = drawing([floor(0, 0), floor(16000, 0)], [], [seg(9000, 19000, 17000, 19000), seg(9000, 18800, 17000, 18800)]);
    expect(findSheets(d)).toHaveLength(1);
    expect(plansApart(d)).toHaveLength(0);
  });

  it("P-147: different plans that nothing names are not split, but the engineer is asked", () => {
    const d = drawing([floor(0, 0), floor(16000, 1)]);
    expect(findSheets(d)).toHaveLength(1);
    expect(plansApart(d)).toHaveLength(2);
    expect(plansApart(drawing([floor(0, 0)]))).toHaveLength(0);
  });

  it("P-148: a title block that repeats the plan's title is not a second plan", () => {
    const block: Segment[] = [];
    for (let k = 0; k < 40; k++) block.push(seg(16000 + (k % 8) * 900, Math.floor(k / 8) * 1300, 16800 + (k % 8) * 900, Math.floor(k / 8) * 1300), seg(16000 + (k % 8) * 900, Math.floor(k / 8) * 1300, 16000 + (k % 8) * 900, Math.floor(k / 8) * 1300 + 1200));
    const s = findSheets(drawing([floor(0, 0)], [["المسقط الأفقي للدور المتكرر", 3000, -1000, 250], ["المسقط لأفقي للدور المتكرر", 18000, 3000, 170]], block));
    expect(s).toHaveLength(1);
  });
});
