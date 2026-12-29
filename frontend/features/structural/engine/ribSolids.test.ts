// P-291: a hollow-block panel in the 3-D view is its topping with its ribs and solid zones under it — not a solid box.
import { describe, expect, it } from "vitest";
import { buildModel } from "./buildingModel";
import { designStructure } from "./design";
import { parseDxf } from "./dxfParser";
import { TOPPING, ribbedConcrete } from "./hourdi";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { concreteSolids, edgePieces, floorDetail, ribSolids, slabSolidArea } from "./solids";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, SlabPanel } from "./types";
import { detectDoors, detectWalls } from "./walls";

const panel = (wx: number, wy: number, cont = true): SlabPanel => ({ id: "S1", xi: 0, yi: 0, xi2: 1, yi2: 1, min: { x: 0, y: 0 }, max: { x: wx, y: wy }, cont: { left: cont, right: cont, bottom: cont, top: cont } }) as SlabPanel;
const rib = (more: object = {}) => ({ dir: "X" as const, bars: "1Φ12 straight + 1Φ12 bent /rib", blockH: 250, spacing: 500, width: 100, solidStrip: 300, ...more });
const vol = (s: { sx: number; sy: number; sz: number }) => s.sx * s.sy * s.sz;

describe("P-291: the ribs of a hollow-block panel as solids", () => {
  it("by hand: 5 × 8 m, ribs along X — a solid zone 30 cm along each side, and a rib every 50 cm between them", () => {
    const s = ribSolids(panel(5000, 8000), rib(), 300, 3, 0);
    const solid = s.filter((q) => q.label.includes("solid")), ribs = s.filter((q) => q.label.includes("rib"));
    expect(s.every((q) => q.kind === "rib")).toBe(true);
    // the blocks lie in 4.4 × 7.4 m; the zones round them are the rest of the panel
    expect(solid).toHaveLength(4);
    expect(solid.reduce((a, q) => a + q.sx * q.sy, 0)).toBeCloseTo(5 * 8 - 4.4 * 7.4, 6);
    // ribs across 7.4 m at 0.5 m: 14 of them, each 4.4 m long, 10 cm wide, 25 cm deep under the 5 cm topping
    expect(ribs).toHaveLength(14);
    for (const q of ribs) { expect(q.sx).toBeCloseTo(4.4, 6); expect(q.sy).toBeCloseTo(0.1, 6); expect(q.sz).toBeCloseTo(0.25, 6); expect(q.cz + q.sz / 2).toBeCloseTo(3 - TOPPING / 1000, 6); }
    expect(ribs[1].cy - ribs[0].cy).toBeCloseTo(0.5, 6);
    // every solid hangs under the topping, down to the slab's soffit
    for (const q of s) expect(q.cz - q.sz / 2).toBeCloseTo(3 - 0.3, 6);
  });

  it("ribs both ways, a cross rib of a one-way panel, and a wider solid zone behind a balcony", () => {
    const both = ribSolids(panel(5000, 5000), rib({ dir: "both" }), 300, 3, 0).filter((q) => q.label.includes("rib"));
    expect(both.filter((q) => q.sx > 1).length).toBe(8);
    expect(both.filter((q) => q.sy > 1).length).toBe(8);
    const cross = ribSolids(panel(5000, 8000), rib({ cross: 1 }), 300, 3, 0).filter((q) => q.label.includes("rib"));
    expect(cross).toHaveLength(15);
    const across = cross.find((q) => q.sy > 1)!;
    expect(across.cx).toBeCloseTo(2.5, 6);
    expect(across.sy).toBeCloseTo(7.4, 6);
    // 1.2 m solid at the right side: the ribs stop there
    const wide = ribSolids(panel(5000, 8000), rib({ solidSides: { right: 1200 } }), 300, 3, 0);
    expect(wide.filter((q) => q.label.includes("rib"))[0].sx).toBeCloseTo(5 - 0.3 - 1.2, 6);
    // an outer side (no slab beyond): the beam there is 25 cm, the zone still 30 cm from its axis
    expect(ribSolids(panel(5000, 8000, false), rib(), 300, 3, 0).filter((q) => q.label.includes("rib"))[0].sx).toBeCloseTo(4.4, 6);
  });

  it("a panel too narrow for blocks is solid; what is not clear of an opening is not drawn", () => {
    const narrow = ribSolids(panel(1100, 6000), rib(), 300, 3, 0);
    expect(narrow).toHaveLength(1);
    expect(narrow[0].label).toContain("solid");
    expect(vol(narrow[0])).toBeCloseTo(1.1 * 6 * 0.25, 6);
    // an opening 1 m wide right across the panel, from y = 3.5 to 4.5 m: nothing is drawn in it, and the solid zones
    // along the sides run up to it and go on past it (they were one piece each)
    const all = ribSolids(panel(5000, 8000), rib(), 300, 3, 0), cut = ribSolids(panel(5000, 8000), rib(), 300, 3, 0, (_a, b, _c, d) => !(b < 4500 && d > 3500));
    const plan = (s: typeof all) => s.reduce((a, q) => a + q.sx * q.sy, 0);
    expect(cut.every((q) => q.cy + q.sy / 2 <= 3.5 + 1e-9 || q.cy - q.sy / 2 >= 4.5 - 1e-9)).toBe(true);
    expect(plan(cut)).toBeLessThan(plan(all));
    const left = cut.filter((q) => q.label.includes("solid") && q.cx < 0.3);
    expect(left.some((q) => q.cy < 3.5)).toBe(true);
    expect(left.some((q) => q.cy > 4.5)).toBe(true);
    // what is cut away is no more than the opening and the 30 cm beside it that a piece is not halved below
    expect(left.reduce((a, q) => a + q.sy, 0)).toBeGreaterThan(8 - 1 - 2 * 0.3 - 1e-9);
  });

  const build = (system: DesignInputs["system"]) => {
    const d = parseDxf(sampleVillaDxf()), inputs = { ...TEST_INPUTS, buildingType: "residential", floors: 3, system } as DesignInputs;
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs), design = designStructure(layout, inputs), model = buildModel(layout, design, inputs);
    const solids = concreteSolids(model, [], null, layout.openings ?? [], (f) => edgePieces(layout, design, f), floorDetail(layout, design, inputs), layout);
    return { layout, design, solids, model };
  };

  it("a designed hollow-block floor: each ribbed panel is a 5 cm topping with ribs under it, and its concrete is the design's", () => {
    const b = build("hourdi"), ribbed = b.design.slabs.filter((s) => s.kind === "ribbed" && s.rib);
    expect(ribbed.length).toBeGreaterThan(0);
    const slabs = b.solids.filter((s) => s.kind === "slab" && s.storey === 0), ribs = b.solids.filter((s) => s.kind === "rib" && s.storey === 0);
    // one slab solid a panel, as before; the ribs are solids of their own kind
    expect(slabs).toHaveLength(b.layout.slabs.length);
    expect(ribs.length).toBeGreaterThan(ribbed.length * 4);
    let drawn = 0, designed = 0;
    for (const s of ribbed) {
      const top = slabs.find((q) => q.label.startsWith(`${s.id} `))!, under = ribs.filter((q) => q.label.startsWith(`${s.id} `));
      expect(top.sz, s.id).toBeCloseTo(TOPPING / 1000, 9);
      expect(top.label).toBe(`${s.id} ${s.thickness} mm`);
      expect(under.length, s.id).toBeGreaterThan(0);
      for (const q of under) { expect(q.sz).toBeCloseTo((s.thickness - TOPPING) / 1000, 9); expect(q.cz + q.sz / 2).toBeCloseTo(top.cz - top.sz / 2, 9); }
      const p = b.layout.slabs.find((q) => q.id === s.id)!;
      if (p.poly || top.holes?.length) continue; // (a rib is not cut to a sloped edge: such a panel is not held to its volume here)
      // ribs both ways cross: what they share is counted once
      const area = slabSolidArea(top), both = s.rib!.dir === "both";
      const xs = under.filter((q) => q.label.includes("rib") && q.sx > q.sy), ys = under.filter((q) => q.label.includes("rib") && q.sy >= q.sx);
      const shared = both ? xs.length * ys.length * (s.rib!.width / 1000) ** 2 * ((s.thickness - TOPPING) / 1000) : 0;
      drawn += area * top.sz + under.reduce((a, q) => a + vol(q), 0) - shared;
      // the design's concrete of the panel (hourdi.ts): by the square metre outside its beams — an inner beam taken
      // 40 cm wide, an outer one 25 — and solid over the beams' half widths, which the 3-D draws from the axes
      const half = (side: "left" | "right" | "bottom" | "top") => (p.cont[side] ? 0.2 : 0.125);
      const outside = ((p.max.x - p.min.x) / 1000 - half("left") - half("right")) * ((p.max.y - p.min.y) / 1000 - half("bottom") - half("top"));
      designed += ribbedConcrete(s) * outside + (area - outside) * (s.thickness / 1000);
    }
    expect(designed).toBeGreaterThan(0);
    // the same concrete, to a few parts in a hundred (the ribs' places are whole spacings)
    expect(Math.abs(drawn / designed - 1)).toBeLessThan(0.04);
    // …and far from the solid box it was drawn as
    const solidBox = ribbed.filter((s) => !b.layout.slabs.find((q) => q.id === s.id)!.poly).reduce((a, s) => { const top = slabs.find((q) => q.label.startsWith(`${s.id} `))!; return top.holes?.length ? a : a + slabSolidArea(top) * (s.thickness / 1000); }, 0);
    expect(drawn).toBeLessThan(0.75 * solidBox);
  });

  it("a solid floor and a flat one have no ribs, and their slabs keep their whole thickness", () => {
    for (const system of ["solid", "flat"] as const) {
      const b = build(system);
      expect(b.solids.some((s) => s.kind === "rib")).toBe(false);
      for (const s of b.design.slabs) expect(b.solids.find((q) => q.kind === "slab" && q.storey === 0 && q.label.startsWith(`${s.id} `))!.sz).toBeCloseTo(s.thickness / 1000, 9);
    }
  });
});
