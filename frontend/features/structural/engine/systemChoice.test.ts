import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { designStructure } from "./design";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { SYSTEM_SPANS, autoPanelSystem, proposeWithSystems } from "./systemChoice";
import { findAnomalies } from "./anomalies";
import { buildDrawingSet } from "./drawings";
import type { Wall } from "./types";

const H = (y: number, x0: number, x1: number, t = 250): Wall => ({ a: { x: x0, y }, b: { x: x1, y }, thickness: t, orientation: "H" });
const V = (x: number, y0: number, y1: number, t = 250): Wall => ({ a: { x, y: y0 }, b: { x, y: y1 }, thickness: t, orientation: "V" });

describe("the floor system chosen part by part", () => {
  it("small rooms solid, medium spans hourdi, by the short span", () => {
    const panel = (w: number, h: number) => ({ id: "S", xi: 0, yi: 0, xi2: 1, yi2: 1, min: { x: 0, y: 0 }, max: { x: w, y: h }, cont: { left: false, right: false, top: false, bottom: false } });
    expect(autoPanelSystem(panel(4000, 5000))).toBe("solid");
    expect(autoPanelSystem(panel(6000, 7000))).toBe("hourdi");
    expect(autoPanelSystem({ ...panel(6000, 7000), wet: true })).toBe("solid");
  });

  it("the sample villa under auto: every panel has a system, beams hidden only between deep panels", () => {
    const d = parseDxf(sampleVillaDxf());
    const inputs = { ...TEST_INPUTS, system: "auto" as const };
    const layout = proposeWithSystems(detectWalls(d), detectDoors(d), inputs);
    expect(layout.slabs.every((p) => p.system === "solid" || p.system === "hourdi")).toBe(true);
    const r = designStructure(layout, inputs);
    expect(r.system).toBe("auto");
    expect(r.slabs).toHaveLength(layout.slabs.length);
    for (const s of r.slabs) {
      const p = layout.slabs.find((q) => q.id === s.id)!;
      expect(s.kind).toBe(p.system === "hourdi" && !p.wet ? "ribbed" : "solid");
    }
    const set = buildDrawingSet(layout, r, detectWalls(d), inputs, { project: "t", date: "-" });
    expect(set.sheets.length).toBeGreaterThan(4);
  });

  it("a 14 × 20 m hall gets a beam grid both ways, no column inside, small solid bays", () => {
    // the hall, and a 4 m strip of small rooms along one side
    const walls: Wall[] = [
      H(0, 0, 14000), H(24000, 0, 14000), V(0, 0, 24000), V(14000, 0, 24000),
      H(20000, 0, 14000), V(4000, 20000, 24000), V(9000, 20000, 24000),
    ];
    const inputs = { ...TEST_INPUTS, system: "auto" as const, floors: 1, buildingType: "assembly" as const, liveLoad: 5 };
    // a house with the same room: an engineer would put a column, not a grid
    expect(proposeWithSystems(walls, [], { ...inputs, buildingType: "villa" }).halls).toBeUndefined();
    const layout = proposeWithSystems(walls, [], inputs);
    expect(layout.halls?.rects.length).toBe(1);
    const hall = layout.halls!.rects[0];
    const inside = (x: number, y: number) => x > hall.min.x + 1 && x < hall.max.x - 1 && y > hall.min.y + 1 && y < hall.max.y - 1;
    expect(layout.columns.filter((c) => inside(c.at.x, c.at.y))).toEqual([]);
    const grid = layout.beams.filter((b) => b.grid);
    expect(grid.some((b) => b.axis === "X")).toBe(true);
    expect(grid.some((b) => b.axis === "Y")).toBe(true);
    for (const p of layout.slabs.filter((q) => q.inGrid)) expect(Math.min(p.max.x - p.min.x, p.max.y - p.min.y)).toBeLessThanOrEqual(SYSTEM_SPANS.gridBay + 1);
    const r = designStructure(layout, inputs);
    // the grid beams carry the hall: deep, dropped, designed
    const gridDesigns = r.beams.filter((b) => grid.some((g) => g.id === b.id));
    expect(gridDesigns.every((b) => !b.hidden)).toBe(true);
    expect(gridDesigns.every((b) => b.ok)).toBe(true);
    expect(findAnomalies(layout, r, inputs).filter((a) => a.kind === "long-span")).toEqual([]);
  });
});

describe("the engineer sets a slab's system", () => {
  it("one slab made hourdi in a solid building: that slab ribbed, the rest solid, a mixed floor", async () => {
    const { applySystemChoices, panelKey } = await import("./systemChoice");
    const d = parseDxf(sampleVillaDxf());
    const inputs = { ...TEST_INPUTS, system: "solid" as const };
    const layout = proposeWithSystems(detectWalls(d), detectDoors(d), inputs);
    const target = [...layout.slabs].sort((a, b) => (b.max.x - b.min.x) * (b.max.y - b.min.y) - (a.max.x - a.min.x) * (a.max.y - a.min.y))[0];
    const chosen = applySystemChoices(layout, { [panelKey(target)]: "hourdi" });
    const r = designStructure(chosen, inputs);
    expect(r.system).toBe("auto");
    expect(r.slabs.find((s) => s.id === target.id)?.kind).toBe("ribbed");
    expect(r.slabs.filter((s) => s.id !== target.id).every((s) => s.kind === "solid")).toBe(true);
    // a key that matches no slab changes nothing
    expect(applySystemChoices(layout, { "1,1": "hidden" }).slabs.map((p) => p.system)).toEqual(layout.slabs.map((p) => p.system));
  });
});