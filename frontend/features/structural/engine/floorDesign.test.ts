import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { checkGroundFloor, shiftDrawing } from "./groundCheck";
import { layoutOnFloor, shareFloorSlabs } from "./floorDesign";
import type { ParsedDrawing } from "./types";
import { buildDrawingSet } from "./drawings";
import { barSchedule } from "./bbs";
import { buildModel } from "./buildingModel";

const inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 5 };
const villa = () => parseDxf(sampleVillaDxf());
const base = () => {
  const d = villa();
  const walls = detectWalls(d);
  return { d, walls, layout: proposeLayout(walls, detectDoors(d), inputs) };
};
const sum = (r: { columns: { pu: number }[] }) => r.columns.reduce((s, c) => s + c.pu, 0);

/** the villa without its inner walls: only the lines that touch the outline box stay */
function openFloor(d: ParsedDrawing): ParsedDrawing {
  const b = d.bounds, tol = 600;
  const edge = (p: { x: number; y: number }) => p.x - b.min.x < tol || b.max.x - p.x < tol || p.y - b.min.y < tol || b.max.y - p.y < tol;
  return { ...d, segments: d.segments.filter((s) => edge(s.a) && edge(s.b)), arcs: [] };
}

describe("how many floor slabs have each plan", () => {
  it("the other floors take their counts first, the design floor the rest; never more than there are", () => {
    expect(shareFloorSlabs(10, [2, 1])).toEqual({ others: [2, 1], design: 6 }); // 9 floor slabs + the roof
    expect(shareFloorSlabs(3, [5, 4])).toEqual({ others: [2, 0], design: 0 });
    expect(shareFloorSlabs(1, [1])).toEqual({ others: [0], design: 0 });
  });
});

describe("a floor that differs from the design floor, on the same columns", () => {
  it("keeps the building's axes and columns, and takes its beams and walls from its own plan", () => {
    const { layout, walls } = base();
    const check = checkGroundFloor(shiftDrawing(openFloor(villa()), 60000, 0), layout, walls)!;
    expect(check).not.toBeNull();
    const o = layoutOnFloor(layout, check, inputs);
    expect(o.layout.grid.x.map((g) => g.pos)).toEqual(layout.grid.x.map((g) => g.pos));
    // every column of this floor is one of the building's columns, at the same place
    for (const c of o.layout.columns) {
      const id = o.ids[c.id];
      expect(id).toBeDefined();
      expect(layout.columns.find((k) => k.id === id)!.at).toEqual(c.at);
    }
    expect(o.layout.columns.length + o.ended.length).toBe(layout.columns.length);
    // no inner walls on this floor: fewer beams carry a wall than on the design floor
    const walled = (l: typeof layout) => l.beams.filter((b) => b.carriesWall).length;
    expect(walled(o.layout)).toBeLessThan(walled(layout));
  });

  it("the same plan as the design floor changes nothing on the columns", () => {
    const { layout, walls } = base();
    const same = layoutOnFloor(layout, checkGroundFloor(shiftDrawing(villa(), 60000, 0), layout, walls)!, inputs);
    const plain = designStructure(layout, inputs);
    const withSame = designStructure(layout, inputs, { otherFloors: [{ ...same, title: "same", count: 2 }] });
    expect(withSame.otherFloors).toHaveLength(1);
    expect(Math.abs(sum(withSame) / sum(plain) - 1)).toBeLessThan(0.03);
  });

  it("a lighter floor (no inner walls) on two slabs lowers the column loads, and the independent load balance still passes", () => {
    const { layout, walls } = base();
    const open = layoutOnFloor(layout, checkGroundFloor(shiftDrawing(openFloor(villa()), 60000, 0), layout, walls)!, inputs);
    const plain = designStructure(layout, inputs);
    const mixed = designStructure(layout, inputs, { otherFloors: [{ ...open, title: "open floor", count: 2 }] });
    const f = mixed.otherFloors![0];
    expect(f).toMatchObject({ title: "open floor", count: 2 });
    expect(f.slabs.length).toBeGreaterThan(0);
    expect(f.beams.length).toBeGreaterThan(0);
    expect(sum(mixed)).toBeLessThan(sum(plain));
    // its load is what the columns got: the design floor's on 2 slabs was replaced
    expect(mixed.validation!.items.find((c) => c.id === "load-balance")!.status).toBe("pass");
    expect(mixed.warnings).toContain("other-floors:1");
  });

  it("the different floor gets its own slab sheet and beam details, and its steel in the bar schedule", () => {
    const { layout, walls } = base();
    const open = layoutOnFloor(layout, checkGroundFloor(shiftDrawing(openFloor(villa()), 60000, 0), layout, walls)!, inputs);
    const plain = designStructure(layout, inputs);
    const mixed = designStructure(layout, inputs, { otherFloors: [{ ...open, title: "الدور الأخير", count: 2 }] });
    const meta = { project: "t", date: "-" };
    const a = buildDrawingSet(layout, plain, walls, inputs, meta), b = buildDrawingSet(layout, mixed, walls, inputs, meta);
    const extra = b.sheets.filter((s) => s.title.ar.includes("الدور الأخير"));
    expect(b.sheets.length).toBeGreaterThanOrEqual(a.sheets.length + 2);
    expect(extra.some((s) => s.title.ar.startsWith("تسليح بلاطة"))).toBe(true);
    expect(extra.some((s) => s.title.ar.startsWith("تفاصيل الكمرات"))).toBe(true);
    // sheet numbers stay unique and in order
    expect(new Set(b.sheets.map((s) => s.no)).size).toBe(b.sheets.length);

    const sa = barSchedule(layout, plain, inputs, a.levels), sb = barSchedule(layout, mixed, inputs, b.levels);
    const own = sb.rows.filter((r) => r.mark.startsWith("F1-"));
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((r) => r.times === 2)).toBe(true);
    // the design floor's rows are built on two slabs fewer (5 storeys: 4 floor slabs → 2)
    const typical = (s: typeof sa) => s.rows.find((r) => r.element === "beam" && !/^(R|F\d+|BS)-/.test(r.mark))!.times;
    expect(typical(sa)).toBe(4);
    expect(typical(sb)).toBe(2);
  });

  it("the 3-D analysis model has the real floors: the different floor's slabs where they are, in equilibrium", () => {
    const { layout, walls } = base();
    const open = layoutOnFloor(layout, checkGroundFloor(shiftDrawing(openFloor(villa()), 60000, 0), layout, walls)!, inputs);
    // 5 storeys: 4 floor slabs + the roof. Two slabs of the open floor ABOVE the design floor.
    const above = designStructure(layout, inputs, { otherFloors: [{ ...open, title: "open", count: 2 }] });
    expect(buildModel(layout, above, inputs).storeys.map((s) => s.kind)).toEqual(["typical", "typical", "other", "other", "roof"]);
    // the same floor BELOW the design floor
    const below = designStructure(layout, inputs, { otherFloors: [{ ...open, title: "open", count: 1, below: true }] });
    const m = buildModel(layout, below, inputs);
    expect(m.storeys.map((s) => s.kind)).toEqual(["other", "typical", "typical", "typical", "roof"]);
    // that storey's beams are the open floor's own beams
    const own = new Set(open.layout.beams.map((b) => b.id));
    expect(m.members.filter((x) => x.kind === "beam" && x.storey === 0).every((x) => own.has(x.ref))).toBe(true);
    // the whole building was analysed in 3-D (not skipped) and what goes in comes out at the supports
    for (const d of [above, below]) {
      expect(d.warnings).not.toContain("3d-skipped");
      expect(Math.abs(d.model3d!.equilibrium - 1)).toBeLessThan(0.002);
    }
    // a roof over a different top floor follows that floor's plan
    expect(buildModel(layout, above, inputs).storeys.at(-1)).toMatchObject({ kind: "roof", floor: 0 });
  });

  it("a count of zero, or a one-storey building, designs nothing more", () => {
    const { layout, walls } = base();
    const open = layoutOnFloor(layout, checkGroundFloor(shiftDrawing(openFloor(villa()), 60000, 0), layout, walls)!, inputs);
    expect(designStructure(layout, inputs, { otherFloors: [{ ...open, title: "x", count: 0 }] }).otherFloors).toBeUndefined();
    expect(designStructure(layout, { ...inputs, floors: 1 }, { otherFloors: [{ ...open, title: "x", count: 1 }] }).otherFloors).toBeUndefined();
  });
});
