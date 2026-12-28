// The rooms on a roof are found by what closes round their names, not by where lines are: a deck's boards and a pergola's
// bars are lines too, and once made the whole roof a room.
import { describe, expect, it } from "vitest";
import { roomCells } from "./roofRooms";
import type { Layout, ParsedDrawing, Segment } from "./types";

const seg = (x1: number, y1: number, x2: number, y2: number): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer: "WALL" }) as Segment;
const design = {
  grid: { x: [0, 5000, 10000].map((pos) => ({ pos })), y: [0, 5000, 10000].map((pos) => ({ pos })) },
  inside: [[true, true], [true, true]], stairs: [], openings: [], columns: [],
} as unknown as Layout;
/** a room in the lower left cell with a door 900 wide, and a boarded deck over the upper half */
const drawing = (extra: Segment[] = []) => ({
  segments: [seg(0, 0, 5000, 0), seg(0, 0, 0, 5000), seg(0, 5000, 5000, 5000), seg(5000, 0, 5000, 2000), seg(5000, 2900, 5000, 5000), ...Array.from({ length: 24 }, (_, i) => seg(300, 5400 + i * 190, 9800, 5400 + i * 190)), ...extra],
  arcs: [], circles: [], texts: [], polylines: [], inserts: [], layers: [],
}) as unknown as ParsedDrawing;

describe("rooms on the roof", () => {
  it("covers the room round its name, its door closed, and nothing of the deck", () => {
    expect(roomCells(design, drawing(), [{ at: { x: 2500, y: 2500 }, text: "غرفة غسيل" }])).toEqual([[true, false], [false, false]]);
  });
  it("covers nothing for a name on the open roof, or a pool's", () => {
    expect(roomCells(design, drawing(), [{ at: { x: 7500, y: 2500 }, text: "مخزن" }])).toBeNull();
    expect(roomCells(design, drawing(), [{ at: { x: 2500, y: 2500 }, text: "حمام سباحة" }])).toBeNull();
  });
});
