// The basement floor under water round its columns (P-228), the earthquake details nobody drew (P-229), and a small
// building beside the building on the same plan (P-230)
import { describe, expect, it } from "vitest";
import { checkUplift, designRetainingWall } from "./basement";
import { punchingQcup, withCode } from "./codes/active";
import { designStructure } from "./design";
import { blocksApart } from "./floorDesign";
import { proposeLayout } from "./layout";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, Layout, Wall } from "./types";

const wall = (x1: number, y1: number, x2: number, y2: number): Wall => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 250, orientation: y1 === y2 ? "H" : "V" });
/** a grid of walls: n bays each way of `bay`, from (x0, y0) */
const block = (bay: number, n: number, x0 = 0, y0 = 0, m = n, bayY = bay): Wall[] => [
  ...Array.from({ length: n + 1 }, (_, i) => wall(x0 + i * bay, y0, x0 + i * bay, y0 + m * bayY)),
  ...Array.from({ length: m + 1 }, (_, i) => wall(x0, y0 + i * bayY, x0 + n * bay, y0 + i * bayY)),
];
const inputs: DesignInputs = { ...TEST_INPUTS, floors: 4 };

describe("P-228: the basement floor under water is held down by the columns", () => {
  const profiles = ["EG", "SA", "US", "UK"] as const, sizes = [[5000, 3000], [6000, 3500], [7000, 4000], [8000, 4500]] as const;
  for (const profile of profiles) for (const [bay, height] of sizes)
    it(`${profile}, ${bay / 1000} m bays, ${height / 1000} m deep: no inner column punches it`, () => {
      const given: DesignInputs = { ...inputs, profile }, lay = proposeLayout(block(bay, 3), [], given);
      withCode(given, () => {
        const b = { height, groundLive: 2, water: true }, w = designRetainingWall(b, given, 12 * (bay / 1000));
        const columns = lay.columns.map((c) => ({ id: c.id, b: 400, t: 400, tribArea: (bay / 1000) ** 2 })) as never;
        const bare = checkUplift(b, given, lay, { floors: 5000, wall: w })!, u = checkUplift(b, given, lay, { floors: 5000, wall: w, columns })!;
        expect(u.punch).toBeDefined();
        expect(u.punch!.ratio).toBeLessThanOrEqual(1);
        expect(u.floorT).toBeGreaterThanOrEqual(bare.floorT);
        // by hand, at d/2 from the column's face
        const d = u.floorT - 75, b0 = 4 * (400 + d), v = u.wNet * ((bay / 1000) ** 2 - ((400 + d) / 1000) ** 2) * 1.15;
        expect(u.punch!.ratio).toBeCloseTo((v * 1000) / (b0 * d) / punchingQcup(given.fcu, 400, 400, 4, d, b0), 1);
      });
    });
  it("is checked inside the design, with the design's own columns", () => {
    const lay = proposeLayout(block(6000, 3), [], inputs), r = designStructure(lay, { ...inputs, basement: { height: 3500, groundLive: 2, water: true } });
    expect(r.basement!.uplift!.punch!.ratio).toBeLessThanOrEqual(1);
    expect(lay.columns.some((c) => c.id === r.basement!.uplift!.punch!.id)).toBe(true);
  });
});

describe("P-229: a design for the earthquake says that its details are not drawn", () => {
  const lay = proposeLayout(block(5000, 3), [], inputs), said = (over: Partial<DesignInputs>) => designStructure(lay, { ...inputs, ...over }).warnings;
  it("Egyptian projects", () => expect(said({ profile: "EG" })).toContain("lateral-detailing-not-drawn"));
  it("Saudi and American ones in category C, and D keeps its own words", () => {
    const cat = (sds: number, sd1: number) => { const r = designStructure(lay, { ...inputs, profile: "SA", windSpeed: 40, sds, sd1 } as DesignInputs); return [r.lateral?.sbc?.sdc, r.warnings.filter((w) => /detailing/.test(w)).join()]; };
    expect(cat(0.4, 0.15)).toEqual(["C", "lateral-detailing-not-drawn"]);
    expect(cat(0.8, 0.4)).toEqual(["D", "lateral-sbc-special-detailing"]);
  });
});

describe("P-230: a small building beside the building on the same plan", () => {
  const main = block(5000, 4), room = (x: number) => block(3500, 1, x, 0, 1, 3000);
  const plan = (walls: Wall[]) => proposeLayout(walls, [], inputs);
  const named = (lay: Layout) => designStructure(lay, inputs).warnings.filter((w) => w.startsWith("block-apart"));
  it("a guard room 3 m away, and one 12 m away, are named with their own columns only", () => {
    for (const gap of [3000, 12000]) {
      const lay = plan([...main, ...room(20000 + gap)]), [ids, ...more] = blocksApart([lay]);
      expect(more).toEqual([]);
      expect(ids.length).toBeGreaterThanOrEqual(4);
      for (const c of lay.columns) expect(ids.includes(c.id)).toBe(c.at.x > 21000);
      expect(named(lay)).toEqual([`block-apart:${ids.join("، ")}`]);
    }
  });
  it("one building, and two parts of it on either side of an expansion joint, are not", () => {
    expect(named(plan(main))).toEqual([]);
    expect(blocksApart([plan([...main, ...block(5000, 2, 20050)])])).toEqual([]);
  });
  it("a part that another floor joins to the building is not apart", () => {
    const lay = plan([...main, ...room(23000)]), joined = plan(block(5000, 6, 0, 0, 4));
    expect(blocksApart([lay])).toHaveLength(1);
    expect(blocksApart([lay, joined])).toEqual([]);
  });
});
