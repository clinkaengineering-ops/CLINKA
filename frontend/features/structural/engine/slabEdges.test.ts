import { describe, expect, it } from "vitest";
import { applySlabEdges, beamsBeyondEdges, findEdgeCells } from "./slabEdges";
import { designSlopedBeams, detachedSlopedWalls } from "./slopedBeams";
import { TEST_INPUTS } from "./testInputs";
import type { Beam, Layout, Pt, Segment, SlabPanel } from "./types";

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

// Found on a real mosque: its side wall runs at 71° with windows of 1.9 and 2.3 m in it, a site boundary is drawn
// beyond the building, and a minaret's diamond base stands beside it.
describe("a sloped edge wall as it is really drawn", () => {
  // a 10 × 10 m building with its top-right corner cut off from (10, 3) to (3, 10): a 9.9 m wall, 4.24 m of it in the corner cell
  const corner = ring([P(0, 0), P(10000, 0), P(10000, 3000), P(3000, 10000), P(0, 10000)]);
  const all = () => grid([[true, true], [true, true]]);
  const at = (t: number): Pt => P(10000 - 7000 * t, 3000 + 7000 * t);
  // two pieces of the wall with a 2.3 m window between them
  const pieces = [{ a: at(2 / 7), b: at(3.2 / 7), thickness: 250 }, { a: at(4.85 / 7), b: at(5 / 7 + 1.4 / 7), thickness: 250 }];

  it("a wall broken by a window is one wall: the slab is cut along it", () => {
    const out = applySlabEdges(all(), pieces, corner, inputs);
    const cut = (out.edgeCells ?? []).find((c) => c.xi === 1 && c.yi === 1);
    expect(cut).toMatchObject({ inside: true, cut: 20.5, area: 4.5 });
    expect(out.slabs.find((p) => p.id === "S11")!.poly).toHaveLength(3);
  });

  it("each piece alone covers too little of its line to be read as the edge — the fault this guards against", () => {
    // 1.7 m of the 4.24 m the line runs across the cell: under 60 % of it
    expect(Math.hypot(pieces[0].b.x - pieces[0].a.x, pieces[0].b.y - pieces[0].a.y)).toBeLessThan(0.6 * 4243);
  });

  it("two walls on one line more than 3 m apart are not joined", () => {
    const far = [{ a: at(2 / 7), b: at(2.9 / 7), thickness: 250 }, { a: at(6.1 / 7), b: at(1), thickness: 250 }];
    expect((applySlabEdges(all(), far, corner, inputs).edgeCells ?? []).filter((c) => c.xi === 1 && c.yi === 1)).toHaveLength(0);
  });

  it("a site boundary drawn beyond the wall does not make the outside look like the building: the walls decide", () => {
    const whole = [{ a: P(10000, 5000), b: P(5000, 10000), thickness: 250 }];
    const outline5 = ring([P(0, 0), P(10000, 0), P(10000, 5000), P(5000, 10000), P(0, 10000)]);
    // the land's boundary: a single line round the building, 3 m away
    const boundary = ring([P(-3000, -3000), P(13000, -3000), P(13000, 13000), P(-3000, 13000)]);
    const walls = [[P(0, 0), P(10000, 0)], [P(10000, 0), P(10000, 5000)], [P(0, 0), P(0, 10000)], [P(0, 10000), P(5000, 10000)]].map(([a, b]) => ({ a, b, thickness: 250, orientation: a.y === b.y ? ("H" as const) : ("V" as const) }));
    // by the outline's lines alone both sides of the wall look enclosed, and nothing is cut
    expect(findEdgeCells(all(), whole, [...outline5, ...boundary])).toHaveLength(0);
    const cells = findEdgeCells(all(), whole, [...outline5, ...boundary], walls);
    expect(cells).toHaveLength(1);
    expect(cells[0]).toMatchObject({ xi: 1, yi: 1, inside: true, cut: 12.5 });
  });

  it("P-247: a sloped wall with floor on every side of what it would cut away is not an edge", () => {
    // three bays by three; only one side of the line across the middle bay reads as closed
    const pos = [0, 5000, 10000, 15000].map((p, k) => ({ id: `${k}`, pos: p })), three = [0, 1, 2];
    const lay = { grid: { x: pos, y: pos }, inside: three.map(() => three.map(() => true)), columns: [], beams: [], slabs: [], warnings: [] } as unknown as Layout;
    const wall = { a: P(10000, 5000), b: P(5000, 10000), thickness: 120 }, lines = ring([wall.a, P(10000, 10000), wall.b]);
    expect(findEdgeCells(lay, [wall], lines)).toEqual([]);
    // the same line at the building's own corner is one: there is no floor beyond it
    const corner = { ...lay, inside: three.map((i) => three.map((j) => i > 0 && j > 0)) } as unknown as Layout;
    expect(findEdgeCells(corner, [wall], lines).filter((c) => c.inside).map((c) => [c.xi, c.yi])).toEqual([[1, 1]]);
  });
  it("P-244: a sloped front is the edge in every bay it runs through, and a wall behind it is not", () => {
    const pos = [0, 5000, 10000, 15000].map((p, k) => ({ id: `${k}`, pos: p })), three = [0, 1, 2];
    const lay = { grid: { x: pos, y: pos }, inside: three.map(() => three.map(() => true)), columns: [], beams: [], slabs: [], warnings: [] } as unknown as Layout;
    const cut = (walls: { a: Pt; b: Pt; thickness: number }[], lines: Segment[]) => findEdgeCells(lay, walls, lines).filter((c) => c.inside).map((c) => `${c.xi},${c.yi}`).sort();
    // the front across the upper left corner; the lines tell the building's side of it in one bay only
    const front = { a: P(0, 6500), b: P(5000, 11500), thickness: 250 }, told = ring([P(0, 6500), P(0, 5000), P(5000, 5000), P(5000, 10000), P(3500, 10000)]);
    expect(cut([front], told)).toEqual(["0,1", "0,2"]);
    // a wall along it, 5 m behind, whose far side reads as open
    const behind = { a: P(6000, 10000), b: P(10000, 14000), thickness: 120 }, open = ring([behind.a, P(10000, 10000), behind.b]);
    expect(cut([behind], open)).toEqual(["1,2"]);
    expect(cut([front, behind], [...told, ...open])).toEqual(["0,1", "0,2"]);
  });
  it("a sloped partition inside the building is still not an edge when the walls are given", () => {
    const square = ring([P(0, 0), P(10000, 0), P(10000, 10000), P(0, 10000)]);
    const walls = [[P(0, 0), P(10000, 0)], [P(10000, 0), P(10000, 10000)], [P(0, 10000), P(10000, 10000)], [P(0, 0), P(0, 10000)]].map(([a, b]) => ({ a, b, thickness: 250, orientation: a.y === b.y ? ("H" as const) : ("V" as const) }));
    expect(findEdgeCells(all(), [{ a: P(500, 500), b: P(4500, 4500), thickness: 120 }], square, walls)).toHaveLength(0);
  });

  it("sloped walls standing clear of the floor — a minaret's base — get no beam, and are counted", () => {
    // the building is the lower-left cell only; a 2 m diamond stands 3 m beyond it
    const one = grid([[true, false], [false, false]]);
    const c = P(9000, 9000), r = 1500;
    const diamond = [[P(c.x - r, c.y), P(c.x, c.y + r)], [P(c.x, c.y + r), P(c.x + r, c.y)], [P(c.x + r, c.y), P(c.x, c.y - r)], [P(c.x, c.y - r), P(c.x - r, c.y)]].map(([a, b]) => ({ a, b, thickness: 200 }));
    expect(designSlopedBeams(one, 150, inputs, diamond)).toHaveLength(0);
    expect(detachedSlopedWalls(one, diamond)).toHaveLength(4);
    // the same diamond on the floor is the floor's
    const onFloor = diamond.map((w) => ({ ...w, a: P(w.a.x - 6500, w.a.y - 6500), b: P(w.b.x - 6500, w.b.y - 6500) }));
    expect(detachedSlopedWalls(one, onFloor)).toHaveLength(0);
    expect(designSlopedBeams(one, 150, inputs, onFloor).length).toBeGreaterThan(0);
  });
});

// The grid puts a beam on every outer grid edge. Where the building's real edge is a sloped wall, those beams stand
// outside it with no slab on either side: on the mosque the engineer deleted twelve of them by hand.
describe("grid beams left beyond a sloped edge", () => {
  // all four cells are the building's; its top-right corner is cut off from (10, 5) to (5, 10)
  const wall = [{ a: P(10000, 5000), b: P(5000, 10000), thickness: 250 }];
  const outline = ring([P(0, 0), P(10000, 0), P(10000, 5000), P(5000, 10000), P(0, 10000)]);
  const beam = (id: string, axis: "X" | "Y", line: number, from: number, to: number): Beam => {
    const pos = [0, 5000, 10000];
    const a = axis === "X" ? P(pos[from], pos[line]) : P(pos[line], pos[from]), b = axis === "X" ? P(pos[to], pos[line]) : P(pos[line], pos[to]);
    return { id, a, b, axis, line, from, to, length: 5000, carriesWall: false, wallThickness: 0, contStart: false, contEnd: false };
  };
  const withBeams = (): Layout => ({ ...grid([[true, true], [true, true]]), beams: [beam("TOP", "X", 2, 1, 2), beam("RIGHT", "Y", 2, 1, 2), beam("INNER", "X", 1, 1, 2), beam("TOPLEFT", "X", 2, 0, 1), beam("LONG", "X", 2, 0, 2)] });

  it("the two beams on the cut corner's outer sides go; the others stay — and it is said", () => {
    const out = applySlabEdges(withBeams(), wall, outline, inputs);
    expect(out.beams.map((b) => b.id)).toEqual(["INNER", "TOPLEFT", "LONG"]);
    expect(out.warnings).toContain("edge-beams-out:TOP، RIGHT");
  });

  it("a beam that also runs along a stretch with slab beside it stays whole", () => {
    const cells = findEdgeCells(withBeams(), wall, outline);
    expect(beamsBeyondEdges(withBeams(), cells).map((b) => b.id)).not.toContain("LONG");
  });

  it("a beam the engineer switched on himself stays", () => {
    const out = applySlabEdges(withBeams(), wall, outline, inputs, undefined, { "X:2,1": true });
    expect(out.beams.map((b) => b.id)).toContain("TOP");
    expect(out.beams.map((b) => b.id)).not.toContain("RIGHT");
  });

  it("a short stub on the slab's side does not keep the beam: the wall meets the grid a little off the column", () => {
    // the wall's line moved 0.8 m into the corner: 16 % of each outer beam is now on the slab's side
    const off = [{ a: P(10000, 5800), b: P(5800, 10000), thickness: 250 }];
    const out5 = ring([P(0, 0), P(10000, 0), P(10000, 5800), P(5800, 10000), P(0, 10000)]);
    expect(applySlabEdges(withBeams(), off, out5, inputs).beams.map((b) => b.id)).toEqual(["INNER", "TOPLEFT", "LONG"]);
    // half of it on the slab's side: it is a beam the slab stands on, and stays
    const half = [{ a: P(10000, 7500), b: P(7500, 10000), thickness: 250 }];
    const out7 = ring([P(0, 0), P(10000, 0), P(10000, 7500), P(7500, 10000), P(0, 10000)]);
    expect(applySlabEdges(withBeams(), half, out7, inputs).beams).toHaveLength(5);
  });

  it("with no sloped edge nothing is touched", () => {
    const L = withBeams();
    expect(applySlabEdges(L, [], ring([P(0, 0), P(10000, 0), P(10000, 10000), P(0, 10000)]), inputs).beams).toBe(L.beams);
  });
});
