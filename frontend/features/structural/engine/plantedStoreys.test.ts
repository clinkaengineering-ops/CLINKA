// MS-16: a column that starts above the ground carries the storeys over it, however many storeys one plan stands for.
import { describe, expect, it } from "vitest";
import type { FloorPlan } from "./buildingFloors";
import { plantedColumns, storeysOfPlans, type Through } from "./wholeBuilding";

const plan = (kind: string, k: number, sameAs = k) => ({ kind, sheet: k, sameAs, title: kind }) as unknown as FloorPlan;
/** C9 is on the typical plan and not on the ones under it */
const through = (storeys: (number | undefined)[], missing: number) =>
  ({ planted: ["C9"], conflicts: [], unchecked: [], floors: storeys.map((s, k) => ({ floor: k, title: `${k}`, check: null, ...(s === undefined ? {} : { storeys: s }), problems: k < missing ? [{ id: "C9", issue: "planted" }] : [] })) }) as unknown as Through;

describe("MS-16: the storeys over a planted column", () => {
  const floors = [plan("ground", 0), plan("typical", 1)];
  it.each([[3, 2 / 3], [5, 4 / 5], [10, 9 / 10]])("a ground plan and a typical one, %i storeys: all but the ground stand on it", (n, share) => {
    const storeys = storeysOfPlans({ floors, designFloor: 1, floorCounts: {} }, n);
    expect(storeys).toEqual([1, n - 1]);
    expect(plantedColumns(through(storeys, 1), n)).toEqual([{ id: "C9", share: expect.closeTo(share, 9) }]);
  });
  it("a basement is no storey; a plan said to be two storeys counts for two", () => {
    const f = [plan("basement", 0), plan("ground", 1), plan("first", 2), plan("typical", 3)];
    const storeys = storeysOfPlans({ floors: f, designFloor: 3, floorCounts: { 2: 2 } }, 8);
    expect(storeys).toEqual([0, 1, 2, 5]);
    expect(plantedColumns(through(storeys, 3), 8)[0].share).toBeCloseTo(5 / 8, 9);
  });
});