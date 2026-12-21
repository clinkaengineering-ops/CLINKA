import { describe, expect, it } from "vitest";
import { designStructure } from "../design";
import { TEST_INPUTS } from "../testInputs";
import { proposeWithSystems } from "../systemChoice";
import { buildDrawingSet, barsOutsideConcrete } from "../drawings";
import { validateDesign } from "../validation";
import type { Wall } from "../types";

const H = (y: number, x0: number, x1: number, t = 250): Wall => ({ a: { x: x0, y }, b: { x: x1, y }, thickness: t, orientation: "H" });
const V = (x: number, y0: number, y1: number, t = 250): Wall => ({ a: { x, y: y0 }, b: { x, y: y1 }, thickness: t, orientation: "V" });

describe("special elements in the building", () => {
  const walls: Wall[] = [H(0, 0, 14000), H(24000, 0, 14000), V(0, 0, 24000), V(14000, 0, 24000), H(20000, 0, 14000), V(4000, 20000, 24000), V(9000, 20000, 24000)];
  const inputs = { ...TEST_INPUTS, system: "auto" as const, floors: 1, buildingType: "assembly" as const, liveLoad: 5 };
  const layout = proposeWithSystems(walls, [], inputs);
  const plain = designStructure(layout, inputs);

  it("a dome over the hall loads the columns round it, the load balance still closes", () => {
    const withDome = { ...inputs, special: { dome: { span: 12, rise: 4 } } };
    const r = designStructure(layout, withDome);
    const dome = r.special?.dome;
    expect(dome?.columns.length).toBeGreaterThan(0);
    // the load per column is rounded to 1 kN
    expect(Math.abs(dome!.perColumn * dome!.columns.length - dome!.design.total)).toBeLessThanOrEqual(dome!.columns.length);
    // all of it reaches the columns round the hall (each column also shifts a little as
    // the frames redistribute the slab between columns of new sizes)
    const rise = dome!.columns.reduce((s, id) => s + r.columns.find((c) => c.id === id)!.pu - plain.columns.find((c) => c.id === id)!.pu, 0);
    expect(rise).toBeGreaterThan(0.9 * dome!.design.total);
    const lb = validateDesign(layout, r, withDome).items.find((i) => i.id === "load-balance");
    expect(lb?.status).not.toBe("fail");
  });

  it("dome, minaret and truss on their own sheet, every bar inside its concrete", () => {
    const all = { ...inputs, special: { dome: { span: 12, rise: 4 }, minaret: { height: 30, diameter: 3, wall: 25, top: 100, cs: 0.15 }, truss: { span: 14, depth: 1.5, spacing: 5, dead: 0.5, live: 0.6 } } };
    const r = designStructure(layout, all);
    expect(r.special?.minaret?.ok).toBe(true);
    expect(r.special?.truss?.groups.length).toBe(4);
    const set = buildDrawingSet(layout, r, walls, all, { project: "t", date: "-" });
    const sheet = set.sheets.find((s) => s.title.ar.includes("العناصر الخاصة"));
    expect(sheet).toBeDefined();
    expect(barsOutsideConcrete(sheet!)).toEqual([]);
  });
});