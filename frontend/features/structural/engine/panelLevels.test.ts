import { describe, expect, it } from "vitest";
import { panelsAtOtherLevels, sayPanelLevels } from "./panelLevels";
import type { Layout } from "./types";

const p = (id: string, y0: number, y1: number) => ({ id, min: { x: 0, y: y0 }, max: { x: 5000, y: y1 } });
const layout = { slabs: [p("S1", 0, 2000), p("S2", 2000, 7000), p("S3", 7000, 12000)], warnings: [] } as unknown as Layout;
const at = (y: number, level: number) => ({ at: { x: 2500, y }, level });

describe("levels written on a floor's plan", () => {
  it("P-267: a panel the architect wrote another level on is said", () => {
    const marks = [at(1000, 0), at(3000, 0.9), at(6000, 0.9), at(9000, 0.9)];
    expect(panelsAtOtherLevels(layout, marks)).toEqual([{ id: "S1", level: 0, floor: 0.9 }]);
    expect(sayPanelLevels(layout, marks).warnings).toEqual(["panel-level:S1 ±0.00"]);
  });
  it("a wet room's fall, a panel with both levels and a plan with no level of its own say nothing", () => {
    expect(panelsAtOtherLevels(layout, [at(1000, 0.8), at(3000, 0.9), at(9000, 0.9)])).toEqual([]);
    expect(panelsAtOtherLevels(layout, [at(1000, 0), at(1500, 0.9), at(3000, 0.9), at(9000, 0.9)])).toEqual([]);
    expect(panelsAtOtherLevels(layout, [at(1000, 0), at(3000, 0.9)])).toEqual([]);
    expect(sayPanelLevels(layout, [])).toBe(layout);
  });
});