// Upper floors that stand out a metre past the ground floor: the columns start from the ground floor's plan (P-152).
import { describe, expect, it } from "vitest";
import { columnsThroughFloors } from "./buildingFloors";
import { pickDesignFloor, standsOutBy } from "./groundFirst";
import { proposeLayout } from "./layout";
import { cropToSheet, type Sheet } from "./sheets";
import { TEST_INPUTS } from "./testInputs";
import { pickTypicalFloor } from "./typicalFloor";
import type { ParsedDrawing, Segment, Wall } from "./types";
import { detectDoors, detectWalls } from "./walls";

const inputs = { ...TEST_INPUTS, floors: 4, floorHeight: 3000, buildingType: "residential" as const, maxSpan: 5500, minSpan: 2500 };
type W = ["H" | "V", number, number, number];
/** a floor 9 × 16 m, its front wall at y = front; `x0`: where it is drawn on the sheet */
const rooms = (front: number): W[] => [
  ["H", front, 0, 9000], ["H", 4000, 0, 9000], ["H", 8000, 0, 9000], ["H", 12000, 0, 9000], ["H", 16000, 0, 9000],
  ["V", 0, front, 16000], ["V", 4500, front, 16000], ["V", 9000, front, 16000],
  // the rooms' own partitions
  ...[1500, 3000, 6000, 7500].flatMap((x): W[] => [["V", x, 4000, 6500], ["V", x, 8000, 10500], ["V", x, 12000, 14500]]),
];
const T = 200;
function segments(ws: W[], x0: number): Segment[] {
  return ws.flatMap(([o, at, p, q]) => [-T / 2, T / 2].map((t) => (o === "H" ? { a: { x: x0 + p, y: at + t }, b: { x: x0 + q, y: at + t }, layer: "WALL" } : { a: { x: x0 + at + t, y: p }, b: { x: x0 + at + t, y: q }, layer: "WALL" })));
}
function file(upper: W[], ground: W[], extra: Segment[] = []): { d: ParsedDrawing; sheets: Sheet[] } {
  const GAP = 30000, segs = [...segments(ground, 0), ...segments(upper, GAP), ...extra];
  const doors = [0, GAP].flatMap((x0) => [2000, 5500, 10000, 13500].map((y) => ({ c: { x: x0 + 4500, y }, r: 900, start: 0, end: 90, layer: "DOOR" })));
  const bounds = { min: { x: -3000, y: -4000 }, max: { x: GAP + 12000, y: 20000 } };
  const d = { segments: segs, arcs: doors, texts: [], layers: ["WALL", "DOOR", "COLUMN"], unitScale: 1, unitSource: "header", bounds } as unknown as ParsedDrawing;
  const sheet = (id: number, x0: number, title: string) => ({ id, min: { x: x0 - 3000, y: -4000 }, max: { x: x0 + 12000, y: 20000 }, title, segments: 40, plan: true }) as Sheet;
  return { d, sheets: [sheet(0, 0, "مسقط الدور الأرضي"), sheet(1, GAP, "مسقط الدور المتكرر")] };
}
const walls = (ws: W[]) => ws.map(([o, at, p, q]) => ({ orientation: o, a: o === "H" ? { x: p, y: at } : { x: at, y: p }, b: o === "H" ? { x: q, y: at } : { x: at, y: q }, thickness: T })) as Wall[];

describe("upper floors that stand out past the ground floor", () => {
  const { d, sheets } = file(rooms(-1000), rooms(0));
  /** the columns that start in mid-air when the building is designed from this sheet's plan */
  const planted = (base: number) => {
    const own = cropToSheet(d, sheets[base]), w = detectWalls(own), l = proposeLayout(w, detectDoors(own), inputs);
    return columnsThroughFloors(l, w, sheets.map((s, i) => ({ title: s.title, same: i === base, drawing: i === base ? null : cropToSheet(d, s) }))).planted.length;
  };
  it("P-152: the columns start from the ground floor, and none starts in mid-air", () => {
    expect(pickTypicalFloor(d, sheets)!.sheet).toBe(sheets[1]);
    expect(planted(1)).toBeGreaterThan(0);
    expect(pickDesignFloor(d, sheets)).toMatchObject({ sheet: sheets[0], reason: "ground-line" });
    expect(planted(0)).toBe(0);
  });
  it("P-152: floors on one line, a larger ground floor, a deep overhang and a stray wall leave the typical floor's plan", () => {
    const stays = (u: W[], g: W[]) => { const f = file(u, g); expect(pickDesignFloor(f.d, f.sheets)).toEqual(pickTypicalFloor(f.d, f.sheets)); };
    stays(rooms(0), rooms(0));
    stays(rooms(0), rooms(-1000));
    stays(rooms(-2500), rooms(0));
    expect(standsOutBy(walls(rooms(-1000)), walls(rooms(0)))).toBe(1000);
    // shops of the ground floor stand out on another side
    expect(standsOutBy(walls(rooms(-1000)), walls([...rooms(0), ["H", 17500, 0, 9000]]))).toBe(0);
    // a planter's wall in front of the façade is not the floor's edge
    expect(standsOutBy(walls([...rooms(0), ["H", -900, 3000, 4200]]), walls(rooms(0)))).toBe(0);
  });
  it("P-152: where the architect drew the columns, they say where they stand", () => {
    const at = [[0, 0], [4500, 0], [9000, 0], [0, 8000], [4500, 8000], [9000, 8000]];
    const f = file(rooms(-1000), rooms(0), at.flatMap(([x, y]) => { const c = [[x - 125, y - 300], [x + 125, y - 300], [x + 125, y + 300], [x - 125, y + 300]].map(([p, q]) => ({ x: 30000 + p, y: q })); return c.map((a, k) => ({ a, b: c[(k + 1) % 4], layer: "COLUMN" })); }));
    expect(pickDesignFloor(f.d, f.sheets)!.reason).not.toBe("ground-line");
  });
});
