import { afterEach, describe, expect, it } from "vitest";
import { pickTypicalFloor } from "./typicalFloor";
import { sheetReading, type SheetVerdict } from "./sheetReading";
import type { Sheet } from "./sheets";
import type { ParsedDrawing, Segment } from "./types";

const seg = (x1: number, y1: number, x2: number, y2: number): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer: "WALL" });
/** a floor plan with `rooms` inner walls, 12 × 15 m, starting at x0 */
function plan(x0: number, rooms: number): Segment[] {
  const out: Segment[] = [];
  for (const t of [0, 250]) {
    out.push(seg(x0 + t, t, x0 + 12000 - t, t), seg(x0 + 12000 - t, t, x0 + 12000 - t, 15000 - t));
    out.push(seg(x0 + 12000 - t, 15000 - t, x0 + t, 15000 - t), seg(x0 + t, 15000 - t, x0 + t, t));
  }
  for (let k = 1; k <= rooms; k++) {
    const x = x0 + (k * 12000) / (rooms + 1), y = 500 + (k % 4) * 3000;
    out.push(seg(x, y, x, y + 2500), seg(x + 120, y, x + 120, y + 2500));
  }
  return out;
}
const sheet = (id: number, x0: number, title: string): Sheet => ({ id, min: { x: x0, y: 0 }, max: { x: x0 + 12000, y: 15000 }, title, segments: 0, plan: true });

function file(titles: string[], rooms: number[]) {
  const segments = titles.flatMap((_, k) => plan(k * 20000, rooms[k]));
  const d: ParsedDrawing = {
    segments, arcs: [], texts: [], layers: ["WALL"], unitScale: 1, unitSource: "header",
    bounds: { min: { x: 0, y: 0 }, max: { x: titles.length * 20000, y: 15000 } },
  };
  return { d, sheets: titles.map((t, k) => sheet(k, k * 20000, t)) };
}

describe("picking the typical floor from a file with many sheets", () => {
  it("takes the sheet titled typical, even when another has more walls", () => {
    const { d, sheets } = file(["المسقط الأفقي للدور الأرضي", "المسقط الأفقي للدور المتكرر", "السطح"], [30, 20, 25]);
    const p = pickTypicalFloor(d, sheets)!;
    expect(p.sheet.title).toBe("المسقط الأفقي للدور المتكرر");
    expect(p).toMatchObject({ reason: "typical-title", confident: true });
  });

  it("never takes the reinforcement or services sheet of the typical floor", () => {
    const { d, sheets } = file(["تسليح سقف الدور المتكرر", "الصحي والكهرباء للدور المتكرر", "المسقط الأفقي للدور المتكرر"], [30, 30, 20]);
    expect(pickTypicalFloor(d, sheets)!.sheet.title).toBe("المسقط الأفقي للدور المتكرر");
  });

  it("without a typical title, prefers an upper floor over the ground floor and basement — and says to check", () => {
    const { d, sheets } = file(["البدروم", "الدور الأرضي", "الدور الأول العلوي"], [30, 30, 20]);
    const p = pickTypicalFloor(d, sheets)!;
    expect(p.sheet.title).toBe("الدور الأول العلوي");
    expect(p.confident).toBe(false);
  });

  it("a mezzanine is not the building's footprint: never first when another floor is named, even with more walls", () => {
    const { d, sheets } = file(["معماري الدور الميزان", "معماري الدور الأرضي"], [35, 25]);
    expect(pickTypicalFloor(d, sheets)!.sheet.title).toBe("معماري الدور الأرضي");
    const alone = file(["معماري الدور الميزان", "الواجهة الرئيسية"], [35, 25]);
    expect(pickTypicalFloor(alone.d, alone.sheets)!.sheet.title).toBe("معماري الدور الميزان");
  });

  it("with untitled sheets, takes the plan with the most walls and asks to check", () => {
    const { d, sheets } = file(["", "", ""], [20, 35, 25]);
    const p = pickTypicalFloor(d, sheets)!;
    expect(p.sheet.id).toBe(1);
    expect(p).toMatchObject({ reason: "most-walls", confident: false });
  });

  it("the only plan among elevations and tables is picked with confidence", () => {
    const { d, sheets } = file(["الواجهة الرئيسية", "المسقط الأفقي", "جدول الأعمدة"], [25, 25, 25]);
    expect(pickTypicalFloor(d, sheets)).toMatchObject({ reason: "only-plan", confident: true });
  });
});

describe("a sheet that only sounds like a floor", () => {
  const judge = sheetReading.judge;
  afterEach(() => { sheetReading.judge = judge; });

  it("an elevation titled by its level line, or a detail on the first floor, is not the first floor", () => {
    for (const t of ["FIRST FLOOR LEVEL", "FIRST FLOOR BATHTUB", "PLAN FOR TOP HUNG WINDOW"]) {
      const { d, sheets } = file([t, "GROUND FLOOR PLAN"], [35, 20]);
      expect(pickTypicalFloor(d, sheets)!.sheet.title).toBe("GROUND FLOOR PLAN");
    }
  });

  it("but real floor titles keep their place", () => {
    for (const t of ["FIRST FLOOR PLAN", "FIRST FLOOR", "FIRST FLOOR LEVEL PLAN", "PLAN OF FIRST FLOOR", "FIRST FLOOR AND SECOND FLOOR", "الدور الأول"]) {
      const { d, sheets } = file(["GROUND FLOOR PLAN", t], [35, 20]);
      expect(pickTypicalFloor(d, sheets)!.sheet.title).toBe(t);
    }
  });

  it("asks the engineer when nothing is left but untitled sheets the model does not take for plans", () => {
    sheetReading.judge = (): SheetVerdict => ({ role: "other", sure: 0.68 });
    const { d, sheets } = file(["", "جدول الأعمدة"], [25, 25]);
    expect(pickTypicalFloor(d, sheets)).toBeNull();
    // a slab's framing sheet, known by its bar marks, has the floor's shape: kept, but not called sure
    d.texts = Array.from({ length: 10 }, (_, k) => ({ at: { x: 1000 + k * 900, y: 7000 }, text: "5%%c12/m", height: 200 }));
    expect(pickTypicalFloor(d, sheets)).toMatchObject({ reason: "only-plan", confident: false });
  });

  it("a titled ground floor comes before an untitled sheet the model does not take for a plan", () => {
    sheetReading.judge = (): SheetVerdict => ({ role: "other", sure: 0.56 });
    const { d, sheets } = file(["", "GROUND FLOOR PLAN"], [35, 20]);
    expect(pickTypicalFloor(d, sheets)!.sheet.title).toBe("GROUND FLOOR PLAN");
  });
});