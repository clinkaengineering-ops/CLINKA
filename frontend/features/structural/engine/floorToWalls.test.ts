// The floor ends at the building: not at a window's label mark, nor at the columns of a fence (layout.ts).
import { describe, expect, it } from "vitest";
import type { ArchColumn } from "./archColumns";
import { NO_EDITS, onOldPlacing, onPlacing } from "./edits";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { Layout, Segment, Wall } from "./types";

const col = (x: number, y: number): ArchColumn => ({ at: { x, y }, w: 300, h: 300 }) as ArchColumn;
const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 200, orientation: y0 === y1 ? "H" : "V" }) as Wall;
const line = (x0: number, y0: number, x1: number, y1: number): Segment => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer: "LINES" });
/** a house 12 × 12 m, its columns every 4 m */
const AT = [0, 4000, 8000, 12000];
const house = AT.flatMap((y) => AT.map((x) => col(x, y)));
const walls = AT.flatMap((v) => [wall(0, v, 12000, v), wall(v, 0, v, 12000)]);
const wallEdges = walls.map((w) => line(w.a.x, w.a.y, w.b.x, w.b.y));
const lay = (columns: ArchColumn[], edges: Segment[], more = {}) => proposeLayout(walls.map((w) => ({ ...w })), [], TEST_INPUTS, { archColumns: columns, edges: [...wallEdges, ...edges], ...more });
/** the floor beyond the house's walls, m² */
const beyond = (l: Layout) => l.slabs.reduce((s, p) => {
  const over = Math.max(0, Math.min(p.max.x, 12000) - Math.max(p.min.x, 0)) * Math.max(0, Math.min(p.max.y, 12000) - Math.max(p.min.y, 0));
  return s + ((p.max.x - p.min.x) * (p.max.y - p.min.y) - over) / 1e6;
}, 0);
/** the cross drawn before a window for its label, its arms free */
const mark = (x: number, y: number) => [line(x, y + 300, x, y + 700), line(x, y - 700, x, y - 300), line(x + 300, y, x + 700, y), line(x - 700, y, x - 300, y)];

describe("a floor that ends at the building's walls", () => {
  // a balcony 1.5 m deep before the middle bay, two columns under its rail; a window's mark before each of the other bays
  const balcony = [col(13500, 4000), col(13500, 8000)], rail = [line(12000, 3700, 13800, 3700), line(13800, 3700, 13800, 8300), line(13800, 8300, 12000, 8300)];
  // …the closing lines above and below are the plot's, metres away
  const plot = [line(-9000, -9000, 25000, -9000), line(-9000, 21000, 25000, 21000)], marks = [...mark(14600, 2000), ...mark(14600, 10000)];

  it("P-172: a window's label mark closes no floor before the façade; the balcony stays", () => {
    const drawn = [...rail, ...plot, ...marks], was = lay([...house, ...balcony], drawn, { oldFloor: true }), l = lay([...house, ...balcony], drawn);
    expect(beyond(was)).toBeGreaterThan(8); // (what it was)
    expect(beyond(l)).toBeCloseTo(1.5 * 4, 1);
    expect(l.columns).toHaveLength(house.length + 2);
    expect(l.columns.every((c) => c.arch)).toBe(true);
  });
  it("P-172: a terrace with the architect's columns before it keeps its floor, whatever closes it", () => {
    const front = [col(15500, 0), col(15500, 4000)], drawn = [...plot, ...mark(16600, 2000)];
    const l = lay([...house, ...front], drawn);
    expect(beyond(l)).toBeCloseTo(beyond(lay([...house, ...front], drawn, { oldFloor: true })), 1);
    expect(beyond(l)).toBeGreaterThan(13);
  });
  it("P-173: a fence's columns carry no floor of the building, and are left out and said", () => {
    // round the plot, its boundary drawn in pieces: the floor ran out to it between the gaps
    const X = [-2500, 3000, 9000, 14500], Y = X;
    const fence = [...X.flatMap((x) => [col(x, Y[0]), col(x, Y[3])]), ...Y.slice(1, 3).flatMap((y) => [col(X[0], y), col(X[3], y)])];
    const boundary = [-2600, 14600].flatMap((v) => [line(-2600, v, -300, v), line(5500, v, 7500, v), line(v, -2600, v, -300), line(v, 5500, v, 7500)]);
    const was = lay([...house, ...fence], boundary, { oldFloor: true }), l = lay([...house, ...fence], boundary);
    expect(beyond(was)).toBeGreaterThan(50); // (what it was)
    expect(beyond(l)).toBe(0);
    expect(l.columns).toHaveLength(house.length);
    expect(l.warnings).toContain("floor-to-walls");
    expect(l.warnings).toContain(`columns-outside:${fence.length}`);
  });
  it("a house with neither is laid out as it was", () => {
    const { warnings: a, ...l } = lay(house, plot), { warnings: b, ...was } = lay(house, plot, { oldFloor: true });
    expect(l).toEqual(was);
    expect(a).toEqual(b);
  });
  it("P-172: a project edited before keeps the floor it was edited on", () => {
    const cut = { ...NO_EDITS, columns: { "1,1": false } };
    for (const placing of [undefined, 2, 3, 4, 5, 6] as const) expect(onOldPlacing({ ...cut, ...(placing ? { placing } : {}) }, 7)).toBe(true);
    expect(onOldPlacing(NO_EDITS, 7)).toBe(false);
    expect(onOldPlacing(onPlacing(NO_EDITS, cut), 7)).toBe(false);
  });
});
