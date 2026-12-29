// What a plan draws outside the slab and the design does not take: said, never guessed.
import { describe, expect, it } from "vitest";
import { edgeLinesOutside, rampNamed, sayArchApart, sayUnread } from "./edgeLines";
import { archColumnsApart } from "./layout";
import type { Layout, ParsedDrawing, Segment, Wall } from "./types";

const seg = (x1: number, y1: number, x2: number, y2: number, layer: string): Segment => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, layer }) as Segment;
const plan = (segments: Segment[], texts: string[] = []): ParsedDrawing => ({ segments, arcs: [], texts: texts.map((text) => ({ text, at: { x: 0, y: 0 }, height: 200 })), layers: [], unitScale: 1, unitSource: "header", bounds: { min: { x: 0, y: 0 }, max: { x: 1, y: 1 } } }) as unknown as ParsedDrawing;
// a floor 10 m × 8 m, and a balcony 1.2 m deep on the right half of its top edge
const layout = { slabs: [{ id: "S1", min: { x: 0, y: 0 }, max: { x: 10000, y: 8000 } }], cantilevers: [{ id: "K1", min: { x: 5000, y: 8000 }, max: { x: 10000, y: 9200 } }], warnings: [] } as unknown as Layout;

describe("lines drawn outside the slab's edge", () => {
  it("P-281: a long line 0.6 m outside the edge is named with its side, its distance and its length", () => {
    const d = plan([seg(0, 8600, 5000, 8600, "elv"), seg(-600, 2000, -600, 5000, "HID")]);
    expect(edgeLinesOutside(layout, d)).toEqual([{ side: "N", from: 600, to: 600, length: 5000 }, { side: "W", from: 600, to: 600, length: 3000 }]);
    expect(sayUnread(layout, d, {}).warnings).toEqual(["edge-lines-outside:N 0.60/5.00، W 0.60/3.00"]);
  });
  it("P-281: what is not an edge of the slab is not named", () => {
    const none = (s: Segment[]) => expect(edgeLinesOutside(layout, plan(s))).toEqual([]);
    none([seg(5200, 9200, 9800, 9200, "elv")]); // the balcony's own edge: it is in the design
    none([seg(0, 8125, 10000, 8125, "elv")]); // the wall's outer face
    none([seg(0, 8600, 1500, 8600, "elv")]); // a sill, a step: short
    none([seg(-4000, 8600, 14000, 8600, "elv")]); // runs far past the building: a plot's line, a section's
    none([seg(0, 11000, 10000, 11000, "elv")]); // apart from the building
    none([seg(0, 8600, 5000, 8600, "DIM"), seg(0, 8600, 5000, 8600, "AXIS"), seg(0, 8600, 5000, 8600, "WALL"), seg(0, 8600, 5000, 8600, "WINDOW"), seg(0, 8600, 5000, 8600, "Sewer line")]);
    none([seg(0, 4000, 10000, 4000, "elv")]); // inside the floor
    const fence: Wall[] = [{ a: { x: 0, y: 8600 }, b: { x: 5000, y: 8600 }, thickness: 200, orientation: "H" }];
    expect(edgeLinesOutside(layout, plan([seg(0, 8600, 5000, 8600, "elv")]), undefined, fence)).toEqual([]);
  });
  it("P-281: a ramp named on a plan and not designed is said; one that is designed is not", () => {
    expect(rampNamed(plan([], ["RAMP UP"]))).toBe(true);
    expect(rampNamed(plan([], ["رامب السيارات"]))).toBe(true);
    expect(rampNamed(plan([], ["TRAMPOLINE", "غرفة"]))).toBe(false);
    expect(sayUnread(layout, plan([], ["ramp"]), {}).warnings).toEqual(["ramp-not-designed"]);
    expect(sayUnread(layout, plan([], ["ramp"]), { site: { ramp: {} } as never }).warnings).toEqual([]);
  });
});

describe("an architect's column with no column of the design on it", () => {
  it("P-281: it is named by its place from the first axes; one with a column on it or within 45 cm is not", () => {
    // as on the building this was found on: one a metre from the column designed for it, one with none, the rest taken
    const columns = [[0, 0], [4450, 2000], [14550, 7250], [0, 9295], [4450, 15965]].map(([x, y]) => ({ at: { x, y } }));
    const arch = [[20, -8], [4330, 1992], [13520, 7242], [-105, 9287], [4661, 16042], [3520, 14457]].map(([x, y]) => ({ at: { x, y } }));
    expect(archColumnsApart(arch, columns, { x: 0, y: 0 })).toBe("(13.52، 7.24) (3.52، 14.46)");
    expect(archColumnsApart(arch.filter((a) => a.at.x !== 13520 && a.at.x !== 3520), columns, { x: 0, y: 0 })).toBe("");
    // the place is measured from the first axes, wherever the drawing's own origin is
    expect(archColumnsApart([{ at: { x: -805845, y: 201092 } }], [], { x: -819365, y: 193850 })).toBe("(13.52، 7.24)");
  });
  it("P-281: said only where the design stands on the architect's columns, and not twice", () => {
    const grid = { x: [{ pos: 0 }], y: [{ pos: 0 }] }, arch = [{ at: { x: 6500, y: 5500 } }];
    const on = { grid, warnings: [], columns: [{ at: { x: 0, y: 0 }, arch: { w: 300, h: 300 } }] } as never;
    expect(sayArchApart(on, arch)).toBe("arch-columns-apart:(6.50، 5.50)");
    // columns by the axes alone: the architect's are not what the design stands on
    expect(sayArchApart({ grid, warnings: [], columns: [{ at: { x: 0, y: 0 } }] } as never, arch)).toBeNull();
    // already counted as left out
    expect(sayArchApart({ grid, warnings: ["arch-columns-left:1"], columns: [{ at: { x: 0, y: 0 }, arch: { w: 300, h: 300 } }] } as never, arch)).toBeNull();
  });
});
