import { describe, expect, it } from "vitest";
import { autoColumns, columnsOfPartOnly, completeArchitectColumns, wallNodes } from "./autoColumns";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { Wall } from "./types";

const w = (ax: number, ay: number, bx: number, by: number, t = 250): Wall => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: t, orientation: ay === by ? "H" : "V" });

describe("columns where the walls meet", () => {
  // two rooms side by side: 8 × 4 m with a wall in the middle (a T at top and bottom)
  const walls = [w(0, 0, 8000, 0), w(0, 4000, 8000, 4000), w(0, 0, 0, 4000), w(8000, 0, 8000, 4000), w(4000, 0, 4000, 4000, 120)];

  it("finds the four corners and the two T junctions", () => {
    const n = wallNodes(walls);
    const at = (x: number, y: number) => n.find((p) => Math.abs(p.at.x - x) < 10 && Math.abs(p.at.y - y) < 10);
    for (const [x, y] of [[0, 0], [8000, 0], [0, 4000], [8000, 4000], [4000, 0], [4000, 4000]]) expect(at(x, y), `${x},${y}`).toBeDefined();
    expect(at(4000, 0)!.arms.filter(Boolean).length).toBe(3); // a T: left, right, up
  });

  it("puts a column on each of them, none closer than the least gap", () => {
    const c = autoColumns(walls);
    expect(c).toHaveLength(6);
    for (const a of c) for (const b of c) if (a !== b) expect(Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y)).toBeGreaterThanOrEqual(2200);
    // a larger gap drops the weaker points
    expect(autoColumns(walls, { minGap: 4500 }).length).toBeLessThan(6);
  });

  it("completes an architect's columns only where they leave a hole", () => {
    // a 16 × 4 m strip, the architect drew columns at the left end only
    const strip = [w(0, 0, 16000, 0), w(0, 4000, 16000, 4000), w(0, 0, 0, 4000), w(16000, 0, 16000, 4000), w(8000, 0, 8000, 4000)];
    const arch = [{ at: { x: 0, y: 0 }, w: 250, h: 500 }, { at: { x: 0, y: 4000 }, w: 250, h: 500 }];
    const done = completeArchitectColumns(arch, strip, { maxSpan: 5000, maxArea: 10 });
    expect(done.slice(0, 2)).toEqual(arch); // the architect's stay
    expect(done.length).toBeGreaterThan(2);
    for (const c of done.slice(2)) expect(Math.min(...arch.map((a) => Math.hypot(a.at.x - c.at.x, a.at.y - c.at.y)))).toBeGreaterThanOrEqual(4000);
    // enough columns already: nothing added
    expect(completeArchitectColumns(arch, strip, { maxArea: 1000 })).toEqual(arch);
  });

  it("no dropped beam shallower than offices build (50 cm)", () => {
    const d = parseDxf(sampleVillaDxf());
    const L = proposeLayout(detectWalls(d), detectDoors(d), TEST_INPUTS);
    const r = designStructure(L, TEST_INPUTS);
    for (const b of r.beams.filter((x) => !x.hidden)) expect(b.h).toBeGreaterThanOrEqual(500);
  });

  it("the sample villa designs with them, and every check passes", () => {
    const d = parseDxf(sampleVillaDxf());
    const vw = detectWalls(d);
    const cols = autoColumns(vw);
    expect(cols.length).toBeGreaterThanOrEqual(4);
    const L = proposeLayout(vw, detectDoors(d), TEST_INPUTS, { archColumns: cols });
    const r = designStructure(L, TEST_INPUTS);
    expect(r.validation!.items.filter((i) => i.status === "fail")).toEqual([]);
  });
});

describe("columns on axes picked from the walls", () => {
  it("a 2×2-bay plan: columns on the shared wall lines, none in mid-room", async () => {
    const { axisColumns } = await import("./autoColumns");
    const H = (y: number, x0: number, x1: number) => ({ a: { x: x0, y }, b: { x: x1, y }, thickness: 250, orientation: "H" as const });
    const V = (x: number, y0: number, y1: number) => ({ a: { x, y: y0 }, b: { x, y: y1 }, thickness: 250, orientation: "V" as const });
    // 8 × 8 m: outer walls, a cross wall each way with a 1 m door in it
    const walls = [H(0, 0, 8000), H(8000, 0, 8000), V(0, 0, 8000), V(8000, 0, 8000), H(4000, 0, 3000), H(4000, 4000, 8000), V(4000, 0, 5000), V(4000, 6000, 8000)];
    const cols = axisColumns(walls, { maxSpan: 5000 });
    const at = (x: number, y: number) => cols.some((c) => Math.hypot(c.at.x - x, c.at.y - y) < 300);
    expect(cols).toHaveLength(9); // 3 axes × 3 axes, all in walls
    for (const x of [0, 4000, 8000]) for (const y of [0, 4000, 8000]) expect(at(x, y)).toBe(true);
  });
  it("a crossing off every wall gets no column", async () => {
    const { axisColumns } = await import("./autoColumns");
    const H = (y: number, x0: number, x1: number) => ({ a: { x: x0, y }, b: { x: x1, y }, thickness: 250, orientation: "H" as const });
    const V = (x: number, y0: number, y1: number) => ({ a: { x, y: y0 }, b: { x, y: y1 }, thickness: 250, orientation: "V" as const });
    // the inner walls stop short of each other: their lines cross in an open hall
    const walls = [H(0, 0, 9000), H(9000, 0, 9000), V(0, 0, 9000), V(9000, 0, 9000), H(4500, 0, 2500), V(4500, 6500, 9000)];
    const cols = axisColumns(walls, { maxSpan: 5000 });
    expect(cols.some((c) => Math.hypot(c.at.x - 4500, c.at.y - 4500) < 300)).toBe(false);
  });
});

describe("columns drawn for a part of the building only", () => {
  const H = (x0: number, x1: number, y: number): Wall => ({ a: { x: x0, y }, b: { x: x1, y }, thickness: 200, orientation: "H" });
  const V = (x: number, y0: number, y1: number): Wall => ({ a: { x, y: y0 }, b: { x, y: y1 }, thickness: 200, orientation: "V" });
  const rooms = (x: number, n: number) => [H(x, x + n * 5000, 0), H(x, x + n * 5000, 5000), H(x, x + n * 5000, 10000), ...Array.from({ length: n + 1 }, (_, k) => V(x + k * 5000, 0, 10000))];
  const col = (x: number, y: number) => ({ at: { x, y }, w: 300, h: 600 });

  it("four in the annex, none in the house, are not the building's (V35)", () => {
    const walls = [...rooms(0, 5), ...rooms(35000, 1)];
    expect(columnsOfPartOnly([col(35000, 0), col(40000, 0), col(35000, 5000), col(40000, 5000)], walls)).toBe(true);
  });

  it("a full grid is, even beside a fence read as walls; so are a few main columns spread over the plan", () => {
    const grid = [0, 5000, 10000, 15000, 20000, 25000].flatMap((x) => [0, 5000, 10000].map((y) => col(x, y)));
    expect(columnsOfPartOnly(grid, rooms(0, 5))).toBe(false);
    expect(columnsOfPartOnly(grid, [...rooms(0, 5), H(-9000, 34000, -9000), H(-9000, 34000, 19000), V(-9000, -9000, 19000), V(34000, -9000, 19000)])).toBe(false);
    expect(columnsOfPartOnly([col(0, 0), col(25000, 0), col(10000, 5000), col(0, 10000), col(25000, 10000)], rooms(0, 5))).toBe(false);
    expect(columnsOfPartOnly([], rooms(0, 5))).toBe(false);
  });
});
