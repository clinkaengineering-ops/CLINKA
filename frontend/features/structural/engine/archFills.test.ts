// Lessons from projects 10 and 3 of the dataset: columns drawn as hatches on a
// layer named only "1" or "H", a sheet border on a layer called "WALL", and
// architect's columns far apart.
import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { findArchColumns } from "./archColumns";
import { dropSheetFrame } from "./sheets";
import { detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { DEFAULT_INPUTS } from "./design";
import type { Fill, ParsedDrawing, Segment, Wall } from "./types";

const P = (...pairs: (string | number)[]) => pairs.map(String).join("\n") + "\n";
const line = (layer: string, x1: number, y1: number, x2: number, y2: number) => P(0, "LINE", 8, layer, 10, x1, 20, y1, 11, x2, 21, y2);
const dxf = (blocks: string, ents: string) =>
  P(0, "SECTION", 2, "HEADER", 9, "$INSUNITS", 70, 4, 0, "ENDSEC") +
  (blocks ? P(0, "SECTION", 2, "BLOCKS") + blocks + P(0, "ENDSEC") : "") +
  P(0, "SECTION", 2, "ENTITIES") + ents + P(0, "ENDSEC", 0, "EOF");

const seg = (x1: number, y1: number, x2: number, y2: number, layer: string): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer });
const box = (x: number, y: number, w: number, h: number, layer: string): Fill => ({
  pts: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], layer,
});
function drawing(segments: Segment[], fills: Fill[] = []): ParsedDrawing {
  const xs = segments.flatMap((s) => [s.a.x, s.b.x]), ys = segments.flatMap((s) => [s.a.y, s.b.y]);
  return {
    segments, arcs: [], texts: [], fills, layers: [...new Set([...segments, ...fills].map((s) => s.layer))], unitScale: 1, unitSource: "header",
    bounds: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } },
  };
}

describe("filled shapes in the DXF reader", () => {
  it("reads a HATCH as its boundary box, skipping the elevation and seed points", () => {
    const hatch = P(
      0, "HATCH", 8, "H", 10, 0, 20, 0, 30, 0, 2, "SOLID", 70, 1, 91, 1,
      92, 2, 72, 0, 73, 1, 93, 4, 10, 5000, 20, 3000, 10, 5250, 20, 3000, 10, 5250, 20, 3450, 10, 5000, 20, 3450, 97, 0,
      75, 0, 76, 1, 98, 1, 10, 99999, 20, 99999,
    );
    const d = parseDxf(dxf("", hatch + line("W", 0, 0, 20000, 0)));
    expect(d.fills).toHaveLength(1);
    const xs = d.fills![0].pts.map((p) => p.x), ys = d.fills![0].pts.map((p) => p.y);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([5000, 5250, 3000, 3450]);
  });

  it("reads an old-style hatch block (*X…) as the box its lines fill", () => {
    let body = "";
    for (let k = 0; k <= 5; k++) body += line("0", k * 50, 0, k * 50, 450);
    const blocks = P(0, "BLOCK", 2, "*X7", 10, 0, 20, 0) + body + P(0, "ENDBLK");
    const d = parseDxf(dxf(blocks, P(0, "INSERT", 8, "1", 2, "*X7", 10, 8000, 20, 2000) + line("W", 0, 0, 20000, 0)));
    expect(d.fills).toHaveLength(1);
    expect(d.fills![0].layer).toBe("1");
    const xs = d.fills![0].pts.map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBe(250);
  });

  it("reads SOLID corners in the right order", () => {
    const solid = P(0, "SOLID", 8, "D", 10, 0, 20, 0, 11, 300, 21, 0, 12, 0, 22, 500, 13, 300, 23, 500);
    const d = parseDxf(dxf("", solid + line("W", 0, 0, 20000, 0)));
    expect(d.fills![0].pts).toHaveLength(4);
  });
});

describe("architect's columns drawn as filled shapes", () => {
  const frame = [seg(0, 0, 24000, 0, "2"), seg(0, 18000, 24000, 18000, "2")];
  const grid: Fill[] = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) grid.push(box(1000 + i * 7000, 1000 + j * 7000, 250, 450, "1"));

  it("finds them on a layer named only \"1\" when they look like a column layout", () => {
    expect(findArchColumns(drawing(frame, grid))).toHaveLength(12);
  });

  it("ignores a few odd shapes bunched in one corner (kitchen counters, wall pieces)", () => {
    const junk = [0, 1, 2, 3, 4, 5].map((k) => box(1000 + k * 600, 1000, 550, 1400, "H"));
    expect(findArchColumns(drawing(frame, junk))).toHaveLength(0);
  });

  it("does not take floor-tile hatches as columns", () => {
    const tiles = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => box(1000 + k * 2500, 2000 + (k % 3) * 5000, 2400, 3000, "H"));
    expect(findArchColumns(drawing(frame, tiles))).toHaveLength(0);
  });
});

describe("the sheet border is not a wall", () => {
  // a double-line border 51 × 34 m around a 27 × 20 m building with rooms
  const border: Segment[] = [];
  for (const o of [0, 100]) {
    border.push(seg(o, o, 51000 - o, o, "WALL"), seg(51000 - o, o, 51000 - o, 34000 - o, "WALL"));
    border.push(seg(51000 - o, 34000 - o, o, 34000 - o, "WALL"), seg(o, 34000 - o, o, o, "WALL"));
  }
  const building: Segment[] = [];
  for (const t of [0, 250]) {
    building.push(seg(8000 + t, 6000 + t, 35000 - t, 6000 + t, "2"), seg(35000 - t, 6000 + t, 35000 - t, 26000 - t, "2"));
    building.push(seg(35000 - t, 26000 - t, 8000 + t, 26000 - t, "2"), seg(8000 + t, 26000 - t, 8000 + t, 6000 + t, "2"));
  }
  for (let k = 1; k < 9; k++) building.push(seg(8000 + k * 3000, 6250, 8000 + k * 3000, 25750, "2"), seg(8120 + k * 3000, 6250, 8120 + k * 3000, 25750, "2"));
  const sheet = { min: { x: 0, y: 0 }, max: { x: 51000, y: 34000 } };

  it("drops a border with an empty margin around the drawing", () => {
    const kept = dropSheetFrame([...border, ...building], sheet);
    expect(kept.filter((g) => g.layer === "WALL")).toHaveLength(0);
    expect(kept).toHaveLength(building.length);
  });

  it("keeps the outer walls of a plan drawn without a border", () => {
    const own = { min: { x: 8000, y: 6000 }, max: { x: 35000, y: 26000 } };
    expect(dropSheetFrame(building, own)).toHaveLength(building.length);
  });

  it("walls come from the real wall layer when the one called WALL holds only scraps", () => {
    // what is left on "WALL" once the border is gone: a few short marks
    const scraps: Segment[] = [];
    for (let k = 0; k < 6; k++) scraps.push(seg(2000 + k * 1000, 2000, 2400 + k * 1000, 2000, "WALL"), seg(2000 + k * 1000, 2150, 2400 + k * 1000, 2150, "WALL"));
    const walls = detectWalls(drawing([...scraps, ...building]));
    expect(walls.length).toBeGreaterThan(10);
    // the building's own walls are read (not only the scraps on "WALL")
    expect(walls.filter((w) => w.a.x >= 7900 && w.a.y >= 5900).length).toBeGreaterThanOrEqual(10);
  });
});

describe("architect's columns too far apart", () => {
  // columns only at the four corners of a 20 × 12 m building with walls every 5 m:
  // the façade beams would be 20 m long
  const walls: Wall[] = [];
  const W = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
  walls.push(W(0, 0, 20000, 0), W(0, 12000, 20000, 12000), W(0, 0, 0, 12000), W(20000, 0, 20000, 12000));
  for (const x of [5000, 10000, 15000]) walls.push(W(x, 0, x, 12000));
  walls.push(W(0, 6000, 20000, 6000));
  const arch = [
    ...[0, 20000].flatMap((x) => [0, 12000].map((y) => ({ at: { x, y }, w: 250, h: 500 }))),
    ...[5000, 10000, 15000].map((x) => ({ at: { x, y: 6000 }, w: 250, h: 500 })),
  ];

  it("gets extra columns on the walls, marked as added, so no beam is longer than the span allows", () => {
    const L = proposeLayout(walls, [], DEFAULT_INPUTS, { archColumns: arch });
    const added = L.columns.filter((c) => c.added);
    expect(added.length).toBeGreaterThan(0);
    expect(Math.max(...L.beams.map((b) => b.length))).toBeLessThanOrEqual(DEFAULT_INPUTS.maxSpan * 1.35);
    expect(L.warnings.some((w) => w.startsWith("column-added:"))).toBe(true);
    // the architect's own columns are all still there
    expect(L.columns.filter((c) => c.arch)).toHaveLength(arch.length);
  });

  it("an added column the engineer removed is not added back", () => {
    const first = proposeLayout(walls, [], DEFAULT_INPUTS, { archColumns: arch });
    const c = first.columns.find((k) => k.added)!;
    const again = proposeLayout(walls, [], DEFAULT_INPUTS, { archColumns: arch, columnOverrides: { [`${c.xi},${c.yi}`]: false } });
    expect(again.columns.some((k) => k.xi === c.xi && k.yi === c.yi)).toBe(false);
  });
});
