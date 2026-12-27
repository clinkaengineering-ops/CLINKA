// Every column the architect drew reaches the design, or its absence is said (layout.ts).
import { describe, expect, it } from "vitest";
import type { ArchColumn } from "./archColumns";
import { NO_EDITS, onOldPlacing, onPlacing } from "./edits";
import { proposeLayout } from "./layout";
import { fitBeamsToEdges } from "./slabEdges";
import { TEST_INPUTS } from "./testInputs";
import type { Beam, Layout, Wall } from "./types";

const col = (x: number, y: number): ArchColumn => ({ at: { x, y }, w: 300, h: 300 }) as ArchColumn;
const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" }) as Wall;
const XS = [0, 4500, 9000, 13500, 18000];
/** the front row follows a sloped façade: each column 400 mm behind the one before it */
const front = XS.map((x, i) => col(x, -400 * i)), back = [5000, 10000].flatMap((y) => XS.map((x) => col(x, y)));
const walls = [wall(0, 10000, 18000, 10000), wall(0, 5000, 18000, 5000), ...XS.map((x, i) => wall(x, -400 * i, x, 10000))];
const edges = [...walls.map((w) => ({ a: w.a, b: w.b, layer: "A" })), { a: { x: 0, y: 0 }, b: { x: 18000, y: -1600 }, layer: "A" }];
const lay = (archColumns: ArchColumn[], more = {}) => proposeLayout(walls, [], TEST_INPUTS, { archColumns, edges, ...more });
const missing = (l: Layout, drawn: ArchColumn[]) => drawn.filter((c) => !l.columns.some((q) => q.arch && Math.abs(q.at.x - c.at.x) <= 450 && Math.abs(q.at.y - c.at.y) <= 450)).length;

describe("the columns the architect drew", () => {
  it("P-162: a row that follows a sloped façade keeps every column", () => {
    const all = [...front, ...back], l = lay(all);
    expect(missing(l, all)).toBe(0);
    expect(l.columns.filter((c) => c.arch)).toHaveLength(all.length);
    expect(l.warnings.some((w) => w.startsWith("arch-columns-left"))).toBe(false);
  });
  it("P-162: straight rows keep the axes they had", () => {
    // (drawn a little off one another, as they are)
    const straight = [0, 5000, 10000].flatMap((y) => XS.map((x, i) => col(x + (i % 2) * 120, y - (i % 3) * 150)));
    expect(lay(straight).grid).toEqual(lay(straight, { oldAxes: true }).grid);
  });
  it("P-162: a project edited before keeps its axes, and is told what they leave out", () => {
    const l = lay([...front, ...back], { oldAxes: true });
    expect(l.grid.y).toHaveLength(3);
    expect(l.warnings).toContain(`arch-columns-left:${missing(l, front)}`);
    const cut = { ...NO_EDITS, columns: { "1,1": false } };
    for (const placing of [undefined, 2, 3, 4] as const) expect(onOldPlacing({ ...cut, ...(placing ? { placing } : {}) }, 5)).toBe(true);
    expect(onOldPlacing(NO_EDITS, 5)).toBe(false);
    expect(onOldPlacing(onPlacing(NO_EDITS, cut), 5)).toBe(false);
  });
  it("two drawn side by side are designed as one, and said; one drawn twice is not", () => {
    expect(lay([...front, ...back, col(4900, 5000)]).warnings.some((w) => w.startsWith("arch-columns-joined:B"))).toBe(true);
    expect(lay([...front, ...back, col(4600, 5000)]).warnings.some((w) => w.startsWith("arch-columns-joined"))).toBe(false);
  });
  it("P-164: one alone in the middle of a slab gets a beam through it, held at both ends", () => {
    const lone = col(2200, 7800), on = (l: Layout) => l.beams.filter((b) => (b.axis === "X" ? b.a.y === lone.at.y && b.a.x <= lone.at.x && b.b.x >= lone.at.x : b.a.x === lone.at.x && b.a.y <= lone.at.y && b.b.y >= lone.at.y));
    const l = lay([...front, ...back, lone]), beams = on(l);
    // the shorter way: 4.5 m from axis to axis, not 5 m; two spans meeting on the column
    expect(beams.map((b) => [b.axis, b.a.x, b.b.x])).toEqual([["X", 0, 2200], ["X", 2200, 4500]]);
    expect(l.warnings.some((w) => w.startsWith("edge-without-column"))).toBe(false);
    // a project edited before keeps its beams
    expect(on(lay([...front, ...back, lone], { oldAxes: true }))).toHaveLength(0);
  });
});

describe("a grid beam beside the beam under a sloped façade", () => {
  const beam = (id: string, axis: "X" | "Y", ax: number, ay: number, bx: number, by: number): Beam => ({ id, axis, a: { x: ax, y: ay }, b: { x: bx, y: by }, line: 0, from: 0, to: 1, length: Math.hypot(bx - ax, by - ay), carriesWall: false, wallThickness: 0, contStart: false, contEnd: false }) as Beam;
  const run = { a: { x: 0, y: 600 }, b: { x: 5000, y: 0 } };
  const layout = (slabs: Layout["slabs"]) => ({ grid: { x: [], y: [] }, inside: [], columns: [{ id: "C1", xi: 0, yi: 0, at: { x: 5000, y: 0 }, inRoom: false, manual: false }], beams: [beam("B1", "X", 0, 0, 5000, 0), beam("B2", "Y", 0, 0, 0, 4000)], slabs, warnings: [] }) as unknown as Layout;
  it("P-163: goes when it runs outside, with no slab beside it", () => {
    expect(fitBeamsToEdges(layout([]), [run]).out).toContain("B1");
  });
  it("P-163: stays where a slab lies beside it", () => {
    const slab = { id: "S1", min: { x: 0, y: -4000 }, max: { x: 5000, y: 0 } } as Layout["slabs"][number];
    expect(fitBeamsToEdges(layout([slab]), [run]).out).not.toContain("B1");
  });
});
