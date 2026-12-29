import { describe, expect, it } from "vitest";
import { sectionInStorey, type ColumnTypeLevels } from "./levels";

describe("a column's section on the transfer beams' sheet", () => {
  it("P-266: a column is drawn with its section in the storey it stands in, not the lowest one's", () => {
    const at = (fromFloor: number, toFloor: number, t: number) => ({ fromFloor, toFloor, b: 300, t, ties: "", bars: {} });
    const levels = [{ type: "C5", count: 1, levels: [at(1, 3, 950), at(4, 6, 600)] }] as unknown as ColumnTypeLevels[];
    expect(sectionInStorey(levels, "C5", 3)?.t).toBe(950);
    expect(sectionInStorey(levels, "C5", 4)?.t).toBe(600);
    expect(sectionInStorey(levels, "C5", 7)).toBeNull();
    expect(sectionInStorey(levels, "C1", 1)).toBeNull();
  });
});
