// P-321 — a drawing whose plan comes out kilometres wide (a villa read 28 km across, on 3602 × 3555 axes) kept the page
// working on twelve million cells and never answered. A grid no building has is said at once; and reading which cells
// are inside looks along each row's lines once, with the very same answer as before.
import { describe, expect, it } from "vitest";
import { enclosedByEdges, GRID_CELLS_MAX, proposeLayout, rayHits } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { Segment, Wall } from "./types";

const H = (y: number, x0: number, x1: number): Wall => ({ a: { x: x0, y }, b: { x: x1, y }, thickness: 250, orientation: "H" });
const V = (x: number, y0: number, y1: number): Wall => ({ a: { x, y: y0 }, b: { x, y: y1 }, thickness: 250, orientation: "V" });

describe("a grid no building has (P-321)", () => {
  it("walls on 215 × 215 axes, 856 m each way, are not laid out: the platform says what it read, at once", () => {
    const n = 215, step = 4000, far = (n - 1) * step, walls: Wall[] = [];
    for (let k = 0; k < n; k++) walls.push(V(k * step, 0, far), H(k * step, 0, far));
    const t0 = Date.now();
    const layout = proposeLayout(walls, [], { ...TEST_INPUTS, floors: 4 });
    const said = layout.warnings.find((w) => w.startsWith("grid-too-large:"));
    expect(said, "the oversized grid is named").toBeTruthy();
    const [, nx, ny, w, h] = said!.split(":").map(Number);
    expect((nx - 1) * (ny - 1)).toBeGreaterThan(GRID_CELLS_MAX);
    expect(w).toBe(856);
    expect(h).toBe(856);
    expect(layout.warnings).toContain("no-grid");
    expect(layout.columns).toHaveLength(0);
    expect(layout.slabs).toHaveLength(0);
    expect(Date.now() - t0, "answered at once").toBeLessThan(5000);
  });

  it("an ordinary building is laid out as before: 6 × 5 bays get their columns and slabs, and no such word", () => {
    const xs = [0, 4000, 8000, 12000, 16000, 20000, 24000], ys = [0, 4000, 8000, 12000, 16000, 20000], walls: Wall[] = [];
    for (const x of xs) walls.push(V(x, 0, 20000));
    for (const y of ys) walls.push(H(y, 0, 24000));
    const layout = proposeLayout(walls, [], { ...TEST_INPUTS, floors: 4 });
    expect(layout.warnings.some((w) => w.startsWith("grid-too-large:"))).toBe(false);
    expect(layout.columns.length).toBeGreaterThan(0);
    expect(layout.slabs.length).toBeGreaterThan(0);
  });
});

describe("which cells the drawn lines enclose: found once a row, with the same answer", () => {
  // the reading as it was written before, ray by ray and line by line
  const before = (p: { x: number; y: number }, edges: Segment[]) => {
    const offsets = [0, 600, -600, 1200, -1200, 1800, -1800];
    const look = (dx: number, dy: number) => offsets.some((o) => {
      const q = dx !== 0 ? { x: p.x, y: p.y + o } : { x: p.x + o, y: p.y };
      return edges.some((s) => rayHits(q, dx, dy, s));
    });
    return look(1, 0) && look(-1, 0) && look(0, 1) && look(0, -1);
  };

  it("on 400 drawn lines of every slope, 2 500 points read exactly as they did", () => {
    let seed = 20261231;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const edges: Segment[] = [];
    for (let k = 0; k < 400; k++) {
      const a = { x: Math.round(rnd() * 40000), y: Math.round(rnd() * 30000) }, kind = k % 4;
      const b = kind === 0 ? { x: a.x + Math.round(rnd() * 6000), y: a.y } : kind === 1 ? { x: a.x, y: a.y + Math.round(rnd() * 6000) } : { x: a.x + Math.round((rnd() - 0.5) * 8000), y: a.y + Math.round((rnd() - 0.5) * 8000) };
      edges.push({ a, b, layer: "0" } as Segment);
    }
    let inside = 0, differ = 0;
    for (let i = 0; i < 50; i++) for (let j = 0; j < 50; j++) {
      // on the lines' own ends too: a ray through a line's end is where the two readings could part
      const p = (i + j) % 7 === 0 ? { ...edges[(i * 50 + j) % edges.length].a } : { x: -2000 + i * 900 + 0.5, y: -2000 + j * 700 + 0.5 };
      const was = before(p, edges), is = enclosedByEdges(p, edges);
      if (was !== is) differ++;
      if (is) inside++;
    }
    expect(differ).toBe(0);
    expect(inside).toBeGreaterThan(100);
    expect(inside).toBeLessThan(2500);
  });
});
