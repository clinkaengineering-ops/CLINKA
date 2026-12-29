// What a sheet calls the column or the beam another beam rests on: a name the reader finds on the plan beside it.
import { describe, expect, it } from "vitest";
import { beamName, columnName } from "./elementNames";
import type { DesignResult, Layout } from "./types";

const layout = {
  grid: { x: [{ id: "A", pos: 0 }, { id: "B", pos: 5000 }], y: [{ id: "1", pos: 0 }, { id: "2", pos: 4000 }] },
  // an upper floor's own numbers: its C3 is not the building's C3
  columns: [{ id: "C3", xi: 1, yi: 1, at: { x: 5000, y: 4000 } }],
  beams: [{ id: "B21", axis: "Y", line: 1, a: { x: 5000, y: 0 }, b: { x: 5000, y: 4000 } }],
} as unknown as Layout;
const design = { beams: [{ id: "B21", type: "B7" }] } as unknown as DesignResult;

describe("names on the sheets", () => {
  it("P-260: a support is named by its axes and by the mark on the plan, not by the floor's own number", () => {
    expect(columnName(layout, "C3")).toEqual({ en: "column B-2", ar: "عمود ب-2" });
    expect(beamName(layout, design, "B21").en).toBe("B7 on axis B");
    expect(beamName(layout, design, "B21").ar).toBe("ك٧ على محور ب".replace("٧", "7"));
  });
  it("a column that stands on no axes keeps its number", () => {
    expect(columnName(layout, "C9").en).toBe("column C9");
    expect(columnName(layout, null).en).toBe("column -");
  });
});