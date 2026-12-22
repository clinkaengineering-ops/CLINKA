import { describe, expect, it } from "vitest";
import { pickTypicalFloor } from "./typicalFloor";
import { classifySheets, floorOfTitle, storeysShown, type FloorPlan } from "./buildingFloors";
import { cropToSheet, type Sheet } from "./sheets";
import { detectDoors } from "./walls";
import type { Arc, ParsedDrawing, Segment } from "./types";

// Found by comparing the platform with a Saudi office's own designs (51 projects):
// in two of them the platform had started to design the wrong sheet.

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
/** door swings (a leaf and its quarter arc) inside the plan at x0 */
function doors(x0: number, n: number): { segments: Segment[]; arcs: Arc[] } {
  const segments: Segment[] = [], arcs: Arc[] = [];
  for (let k = 0; k < n; k++) {
    const c = { x: x0 + 1500 + k * 1800, y: 7000 };
    arcs.push({ c, r: 900, start: 0, end: 90, layer: "DOOR" });
    segments.push({ a: c, b: { x: c.x, y: c.y + 900 }, layer: "DOOR" });
  }
  return { segments, arcs };
}
const drawing = (segments: Segment[], arcs: Arc[], width: number): ParsedDrawing => ({
  segments, arcs, texts: [], layers: ["WALL", "DOOR"], unitScale: 1, unitSource: "header",
  bounds: { min: { x: 0, y: 0 }, max: { x: width, y: 15000 } },
});
const sheet = (id: number, x0: number, title: string, width = 12000): Sheet => ({ id, min: { x: x0, y: 0 }, max: { x: x0 + width, y: 15000 }, title, segments: 0, plan: true });

describe("the sheet the platform designs on", () => {
  it("one stray arc on a structural sheet does not make it the floor plan", () => {
    // the plan reads without door swings; the columns sheet beside it has one arc
    const one = doors(20000, 1);
    const d = drawing([...plan(0, 30), ...plan(20000, 22), ...one.segments], one.arcs, 32000);
    const sheets = [sheet(0, 0, ""), sheet(1, 20000, "")];
    // the test is only meaningful if that arc is read as a door
    expect(detectDoors(cropToSheet(d, sheets[1])).length).toBeLessThan(3);
    expect(pickTypicalFloor(d, sheets)!.sheet.id).toBe(0);
    // and the door-less plan is still offered as a floor plan (to confirm), not thrown out
    expect(classifySheets(d, sheets)[0].role).toBe("plan");
  });

  it("sheets with several doors still win over door-less ones (an elevation with an unreadable title)", () => {
    const some = doors(20000, 5);
    const d = drawing([...plan(0, 30), ...plan(20000, 22), ...some.segments], some.arcs, 32000);
    const sheets = [sheet(0, 0, ""), sheet(1, 20000, "")];
    expect(detectDoors(cropToSheet(d, sheets[1])).length).toBeGreaterThanOrEqual(3);
    expect(pickTypicalFloor(d, sheets)!.sheet.id).toBe(1);
  });

  it("a region hundreds of metres across is several drawings, not one floor", () => {
    // two copies of a plan far apart, framed as one 400 m "sheet", and the plan on its own
    const d = drawing([...plan(0, 20), ...plan(380000, 20), ...plan(500000, 20)], [], 512000);
    const sheets = [sheet(0, 0, "GROUND FLOOR PLAN", 392000), sheet(1, 500000, "GROUND FLOOR PLAN")];
    expect(pickTypicalFloor(d, sheets)!.sheet.id).toBe(1);
    // alone, the wide one is still used
    expect(pickTypicalFloor(d, [sheets[0], sheet(2, 600000, "ELEVATION")])!.sheet.id).toBe(0);
  });

  it("footing and beam sheets are never the floor to design", () => {
    const d = drawing([...plan(0, 30), ...plan(20000, 20)], [], 32000);
    for (const title of ["القواعد تتحمل دورين فقط", "نموذج تسليح قاعدة منفصلة", "جسر رابط بين جسر السور وقواعد المبنى", "FOOTING PLAN"])
      expect(pickTypicalFloor(d, [sheet(0, 0, title), sheet(1, 20000, "")])!.sheet.id, title).toBe(1);
  });
});

describe("the storeys the file itself shows", () => {
  const floors = (titles: string[]): FloorPlan[] => titles.map((title, k) => ({ sheet: k, title, sameAs: k, likeness: 1, ...floorOfTitle(title) }) as FloorPlan);
  it("ground + first + upper annex are three slabs on the columns", () => {
    expect(storeysShown(floors(["مسقط الدور الأرضي", "مسقط الدور الأول", "مسقط الملحق العلوي"]))).toBe(3);
  });
  it("basements, roofs and sheets with no storey in their title are not counted; a typical floor is one at least", () => {
    expect(storeysShown(floors(["البدروم", "الدور الأرضي", "الدور المتكرر", "السطح", ""]))).toBe(2);
    expect(storeysShown(floors(["GROUND FLOOR PLAN", "FIRST FLOOR PLAN", "FIRST FLOOR PLAN"]))).toBe(2);
  });
});