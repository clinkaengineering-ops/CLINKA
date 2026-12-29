// What the 3D view says of an element clicked.
import { describe, expect, it } from "vitest";
import { concreteSolids } from "@/features/structural/engine/solids";
import type { Solid } from "@/features/structural/engine/solids";
import type { BuildingModel } from "@/features/structural/engine/buildingModel";
import type { TieBeamDesign } from "@/features/structural/engine/tieBeams";
import { solidFacts } from "./ConcreteView3D";

const box = (more: Partial<Solid> = {}): Solid => ({ kind: "site", cx: 0, cy: 0, cz: 1.2, sx: 3, sy: 10, sz: 0.18, rot: 0, storey: 0, label: "ramp 180 mm", ...more });

describe("the facts of a solid in the 3D view", () => {
  it("a level box: its own sizes, and its levels its faces", () => {
    const f = solidFacts(box({ kind: "beam", cz: 3, sx: 5, sy: 0.25, sz: 0.6, label: "B1 25×60" }));
    expect([f.sx, f.sy, f.sz]).toEqual([5, 0.25, 0.6]);
    expect(f.bottom).toBeCloseTo(2.7, 9);
    expect(f.top).toBeCloseTo(3.3, 9);
    expect(f.slope).toBeNull();
    expect(f.volume).toBeCloseTo(0.75, 9);
  });
  it("P-277: a box that climbs is as long as its slope, and its levels are those of its two ends", () => {
    const a = Math.atan2(2.4, 10), f = solidFacts(box({ rise: { axis: "y", angle: a } }));
    expect(f.slope).toBeCloseTo(24, 9);
    expect(f.sy).toBeCloseTo(Math.hypot(10, 2.4), 9);
    expect(f.sx).toBe(3);
    expect(f.top - f.bottom).toBeCloseTo(2.4 + 0.18 / Math.cos(a), 9);
    expect(f.volume).toBeCloseTo(3 * Math.hypot(10, 2.4) * 0.18, 9);
  });
  it("a slab with its own outline and an opening: the area is the outline's less the opening", () => {
    const f = solidFacts(box({ kind: "slab", sz: 0.2, poly: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 0, y: 4 }], holes: [[{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }, { x: 1, y: 2 }]] }));
    expect(f.volume).toBeCloseTo(23 * 0.2, 9);
  });
  it("P-278: the tie beams between the footings are solids of the foundations, standing on them", () => {
    const model = { members: [], nodes: [], storeys: [], panels: [] } as unknown as BuildingModel;
    const tie = { id: "B1", type: "TB1", axis: "X", line: 4000, from: 0, to: 5000, length: 5000, b: 250, h: 600 } as unknown as TieBeamDesign;
    const [q] = concreteSolids(model, [], null, [], undefined, undefined, undefined, [tie]);
    expect(q).toMatchObject({ kind: "footing", storey: -1, label: "TB1 25×60", cx: 2.5, cy: 4, sx: 5, sy: 0.25 });
    expect(q.cz - q.sz / 2).toBeCloseTo(0, 9);
    expect(q.cz + q.sz / 2).toBeCloseTo(0.6, 9);
  });
});
