import { describe, expect, it } from "vitest";
import { buildingHeight, slabLevels, storeyHeights, storeyHeightsGiven, tallestStorey } from "./storeys";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { buildModel } from "./buildingModel";
import { checkGeometry } from "./geometryCheck";
import { TEST_INPUTS } from "./testInputs";
import type { Segment, Wall } from "./types";

describe("the height of every storey", () => {
  const base = { floors: 4, floorHeight: 3000 };
  it("as before when only two heights are known: the ground storey's, then the typical one's", () => {
    expect(storeyHeights(base)).toEqual([3000, 3000, 3000, 3000]);
    expect(storeyHeights({ ...base, groundHeight: 4500 })).toEqual([4500, 3000, 3000, 3000]);
    expect(slabLevels({ ...base, groundHeight: 4500 })).toEqual([4.5, 7.5, 10.5, 13.5]);
  });
  it("each its own when the list is given: a tall ground floor, a mezzanine, a low services floor", () => {
    const i = { ...base, storeyHeights: [3000, 2700, 3200, 2400] };
    expect(storeyHeightsGiven(i)).toBe(true);
    expect(storeyHeights(i)).toEqual([3000, 2700, 3200, 2400]);
    expect(slabLevels(i)[3]).toBeCloseTo(11.3, 6);
    expect(buildingHeight(i)).toBe(11300);
    expect(tallestStorey(i)).toBe(3200);
  });
  it("a list that does not fit the floors, or holds nonsense, is not used", () => {
    expect(storeyHeightsGiven({ ...base, storeyHeights: [3000, 3000] })).toBe(false);
    expect(storeyHeights({ ...base, storeyHeights: [3000, 3000] })).toEqual([3000, 3000, 3000, 3000]);
    expect(storeyHeightsGiven({ ...base, storeyHeights: [3000, 0, 3000, 3000] })).toBe(false);
    expect(storeyHeightsGiven({ ...base, storeyHeights: [3000, NaN, 3000, 3000] })).toBe(false);
  });
});

describe("through the design", () => {
  const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
  const walls = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
  const edges: Segment[] = walls.map((w) => ({ a: w.a, b: w.b, layer: "WALL" }));
  const even = { ...TEST_INPUTS, floors: 4, floorHeight: 3000, groundHeight: undefined };
  const uneven = { ...even, storeyHeights: [5000, 2800, 3000, 3200] };
  const L = proposeLayout(walls, [], even, { edges });
  const a = designStructure(L, even), b = designStructure(L, uneven);

  it("the 3-D model stands its slabs at the real levels", () => {
    const z = (r: typeof a, i: typeof even) => buildModel(L, r, i).storeys.map((s) => Math.round(s.z * 100) / 100);
    expect(z(a, even)).toEqual([3, 6, 9, 12]);
    expect(z(b, uneven)).toEqual([5, 7.8, 10.8, 14]);
    expect(buildModel(L, b, uneven).storeys.map((s) => s.height)).toEqual([5, 2.8, 3, 3.2]);
  });

  it("the lateral loads act at those levels, on the real height", () => {
    expect(a.lateral!.height).toBe(12);
    expect(b.lateral!.height).toBe(14);
    expect(b.lateral!.storeys.map((s) => Math.round(s.z * 10) / 10)).toEqual([5, 7.8, 10.8, 14]);
    // the taller building overturns more
    const m = (r: typeof a) => r.lateral!.storeys.reduce((s, f) => s + f.fx * f.z, 0);
    expect(m(b)).toBeGreaterThan(m(a));
  });

  it("the columns carry their own weight over the real height", () => {
    const pu = (r: typeof a) => r.columns.reduce((s, c) => s + c.pu, 0);
    expect(pu(b)).toBeGreaterThan(pu(a));
    expect(b.validation!.items.find((i) => i.id === "load-balance")!.status).toBe("pass");
  });

  it("the geometry check reads every storey: an unusual one for review, an impossible one fails, a list that does not fit is said", () => {
    const lv = (i: typeof even & { storeyHeights?: number[] }) => checkGeometry(L, { inputs: i }).items.find((x) => x.id === "levels")!;
    expect(lv(uneven).status).toBe("pass");
    expect(lv(uneven).detail).toContain("storey 1 5000");
    expect(lv({ ...even, storeyHeights: [7500, 3000, 3000, 3000] }).status).toBe("review");
    expect(lv({ ...even, storeyHeights: [3000, 3000] }).status).toBe("review");
    expect(lv({ ...even, storeyHeights: [3000, 3000] }).detail).toContain("does not fit 4 floors");
    expect(lv({ ...even, storeyHeights: [3000, 20000, 3000, 3000] }).status).toBe("fail");
  });
});
