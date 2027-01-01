// A sloped or a curved wall closes the room behind it, as a straight wall does (layout.ts).
import { describe, expect, it } from "vitest";
import { NO_EDITS, onOldPlacing, onPlacing } from "./edits";
import { checkGeometry } from "./geometryCheck";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { Layout, Segment, Wall } from "./types";
import type { OffAxisWall } from "./unread";

const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 200, orientation: y0 === y1 ? "H" : "V" }) as Wall;
const line = (w: { a: { x: number; y: number }; b: { x: number; y: number } }): Segment => ({ a: w.a, b: w.b, layer: "LINES" });
/** a building 12 × 8 m of four rooms: straight walls on three sides and between the rooms, and no straight wall along the top */
const walls = [wall(0, 0, 12000, 0), wall(0, 4000, 12000, 4000), wall(0, 0, 0, 8000), wall(6000, 0, 6000, 8000), wall(12000, 0, 12000, 8000)];
/** …its fourth side a curved façade, bowing 2 m out: the chords it is read as */
const X = [0, 2000, 4000, 6000, 8000, 10000, 12000], bow = (x: number) => 8000 + 2000 * Math.sin((Math.PI * x) / 12000);
const arc: OffAxisWall[] = X.slice(1).map((x, k) => ({ a: { x: X[k], y: bow(X[k]) }, b: { x, y: bow(x) }, thickness: 200, curved: true }));
const lay = (offAxisWalls: OffAxisWall[], more = {}) => proposeLayout(walls.map((w) => ({ ...w })), [], TEST_INPUTS, { edges: walls.map(line), offAxisWalls, ...more });
/** the slab over the two rooms behind the façade (between y = 4 m and 8 m), m² */
const behind = (l: Layout) => l.slabs.reduce((s, p) => s + (Math.max(0, p.max.x - p.min.x) * Math.max(0, Math.min(p.max.y, 8000) - Math.max(p.min.y, 4000))) / 1e6, 0);
const bare = (l: Layout) => checkGeometry(l, { inputs: TEST_INPUTS }).items.find((i) => i.id === "slab-gaps")!.share!;

describe("a floor behind a sloped or a curved wall", () => {
  it("P-332: the rooms behind a curved facade are floor and get their slab", () => {
    const was = lay(arc, { oldSloped: true }), l = lay(arc);
    expect(behind(was)).toBe(0); // (what it was: both rooms left out)
    expect(bare(was)).toBeGreaterThan(0.2); // …and the design stopped for floor under no slab
    expect(behind(l)).toBeCloseTo(12 * 4, 1);
    expect(bare(l)).toBeLessThan(0.2);
    // the two rooms closed by straight walls are what they were
    const below = (k: Layout) => k.slabs.filter((p) => p.max.y <= 4000).map((p) => [p.min.x, p.min.y, p.max.x, p.max.y]);
    expect(below(l)).toEqual(below(was));
  });
  it("P-332: a sloped wall closes its room the same way", () => {
    const sloped: OffAxisWall[] = [{ a: { x: 0, y: 8000 }, b: { x: 6000, y: 9500 }, thickness: 200 }, { a: { x: 6000, y: 9500 }, b: { x: 12000, y: 8000 }, thickness: 200 }];
    expect(behind(lay(sloped, { oldSloped: true }))).toBe(0);
    expect(behind(lay(sloped))).toBeCloseTo(12 * 4, 1);
  });
  it("a plan with no sloped wall is laid out as it was; open to the top, its rooms there stay outside", () => {
    const { warnings: a, ...l } = lay([]), { warnings: b, ...was } = lay([], { oldSloped: true });
    expect(l).toEqual(was);
    expect(a).toEqual(b);
    expect(behind(l)).toBe(0);
  });
  it("P-332: a project edited before keeps the floor it was edited on", () => {
    const cut = { ...NO_EDITS, columns: { "1,1": false } };
    for (const placing of [undefined, 2, 3, 4, 5, 6, 7] as const) expect(onOldPlacing({ ...cut, ...(placing ? { placing } : {}) }, 8)).toBe(true);
    expect(onOldPlacing(NO_EDITS, 8)).toBe(false);
    expect(onOldPlacing(onPlacing(NO_EDITS, cut), 8)).toBe(false);
  });
});
