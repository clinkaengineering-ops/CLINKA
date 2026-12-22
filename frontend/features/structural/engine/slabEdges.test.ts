import { describe, expect, it } from "vitest";
import { applySlabEdges, findEdgeCells } from "./slabEdges";
import { designSlopedBeams } from "./slopedBeams";
import { TEST_INPUTS } from "./testInputs";
import type { Layout, Pt, Segment, SlabPanel } from "./types";

const seg = (a: Pt, b: Pt): Segment => ({ a, b, layer: "WALL" });
const ring = (pts: Pt[]) => pts.map((p, i) => seg(p, pts[(i + 1) % pts.length]));
const P = (x: number, y: number): Pt => ({ x, y });
/** a 2 × 2 grid of 5 m cells; `inside[i][j]` says which are the building's */
function grid(inside: boolean[][]): Layout {
  const pos = [0, 5000, 10000];
  const slabs: SlabPanel[] = [];
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) if (inside[i][j]) slabs.push({ id: `S${i}${j}`, xi: i, yi: j, xi2: i + 1, yi2: j + 1, min: P(pos[i], pos[j]), max: P(pos[i + 1], pos[j + 1]), cont: { left: false, right: false, bottom: false, top: false } });
  return { grid: { x: pos.map((p, k) => ({ id: `${k}`, pos: p })), y: pos.map((p, k) => ({ id: `${k}`, pos: p })) }, inside, columns: [], beams: [], slabs, warnings: [] } as unknown as Layout;
}
const inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 2 };

describe("a slab whose edge is a sloped wall", () => {
  // a 10 × 10 m building with its top-right corner cut off from (10, 5) to (5, 10)
  const chamfer = { a: P(10000, 5000), b: P(5000, 10000), thickness: 250 };
  const outline = ring([P(0, 0), P(10000, 0), P(10000, 5000), P(5000, 10000), P(0, 10000)]);
  const L = grid([[true, true], [true, false]]);

  it("finds the piece of slab outside the grid: the triangle between the wall and the grid lines", () => {
    const cells = findEdgeCells(L, [chamfer], outline);
    expect(cells).toHaveLength(1);
    expect(cells[0]).toMatchObject({ xi: 1, yi: 1, inside: false, area: 12.5 });
    expect(["S10", "S01"]).toContain(cells[0].panel);
    expect(cells[0].poly).toHaveLength(3);
  });

  it("puts the piece's weight on the panel beside it and says so", () => {
    const out = applySlabEdges(L, [chamfer], outline, inputs);
    const perM2 = 0.2 * 25 + inputs.floorCover + 1.35 * inputs.liveLoad;
    const carried = out.slabs.reduce((s, p) => s + (p.wallLoad ?? 0), 0);
    expect(carried).toBeCloseTo(12.5 * perM2, 0);
    expect(out.warnings).toContain("edge-pieces:12.5");
    expect(out.edgeCells).toHaveLength(1);
    // the layout given is not changed
    expect(L.slabs.every((p) => p.wallLoad === undefined)).toBe(true);
  });

  it("reports the part of a panel beyond the wall, and leaves the panel's load as it is", () => {
    // all four cells are the building's; the corner is cut from (10, 7) to (7, 10)
    const small = { a: P(10000, 7000), b: P(7000, 10000), thickness: 250 };
    const out = applySlabEdges(grid([[true, true], [true, true]]), [small], ring([P(0, 0), P(10000, 0), P(10000, 7000), P(7000, 10000), P(0, 10000)]), inputs);
    expect(out.edgeCells).toHaveLength(1);
    expect(out.edgeCells![0]).toMatchObject({ xi: 1, yi: 1, inside: true, cut: 4.5, area: 20.5 });
    expect(out.warnings).toContain("edge-cut:4.5");
    expect(out.slabs.every((p) => p.wallLoad === undefined)).toBe(true);
  });

  it("a sloped partition inside the building is not an edge", () => {
    const square = ring([P(0, 0), P(10000, 0), P(10000, 10000), P(0, 10000)]);
    const partition = { a: P(500, 500), b: P(4500, 4500), thickness: 120 };
    const all = grid([[true, true], [true, true]]);
    expect(findEdgeCells(all, [partition], square)).toHaveLength(0);
    expect(applySlabEdges(all, [partition], square, inputs)).toBe(all);
  });

  it("the beam under the sloped edge takes its share of the slab", () => {
    const plain = designSlopedBeams(L, 150, inputs, [chamfer])[0];
    const edged = designSlopedBeams(applySlabEdges(L, [chamfer], outline, inputs), 150, inputs, [chamfer])[0];
    expect(plain.slab).toBe(0);
    // half of the 12.5 m² triangle
    expect(edged.slab).toBeCloseTo(6.3, 1);
    expect(edged.wu).toBeGreaterThan(plain.wu);
    expect(edged.mPos).toBeGreaterThan(plain.mPos);
  });
});
