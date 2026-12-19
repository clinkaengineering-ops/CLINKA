import { describe, expect, it } from "vitest";
import { autoColumns, wallNodes } from "./autoColumns";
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
