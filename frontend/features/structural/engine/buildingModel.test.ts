import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { parseDxf } from "./dxfParser";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { analyzeModel, buildModel, compareWithDesign } from "./buildingModel";
import type { Beam, DesignInputs } from "./types";

const inputs = { ...TEST_INPUTS, floors: 4, system: "solid" } as DesignInputs;

describe("building model", () => {
  it("a beam resting on nothing is left out of the 3-D model, and the rest is analysed", () => {
    const d = parseDxf(sampleVillaDxf());
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    const design = designStructure(layout, inputs);
    // a short beam in the middle of a slab panel, touching no column and no beam
    const p = layout.slabs[0];
    const cx = (p.min.x + p.max.x) / 2, cy = (p.min.y + p.max.y) / 2;
    const ref = layout.beams.find((b) => b.axis === "X")!;
    const floating: Beam = { ...ref, id: "BX", a: { x: cx - 600, y: cy }, b: { x: cx + 600, y: cy }, length: 1200, carriesWall: true, wallThickness: 120 };
    const model = buildModel({ ...layout, beams: [...layout.beams, floating] }, design, inputs);
    expect(model.notes).toContain("floating:BX");
    expect(model.members.some((m) => m.ref === "BX")).toBe(false);
    const c = compareWithDesign(analyzeModel(model), design); // no mechanism
    expect(c.equilibrium).toBeCloseTo(1, 3);
  });

  it("the design of a building with such a beam still gets its 3-D check, with a warning naming the beam", () => {
    const d = parseDxf(sampleVillaDxf());
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    const p = layout.slabs[0];
    const cx = (p.min.x + p.max.x) / 2, cy = (p.min.y + p.max.y) / 2;
    const ref = layout.beams.find((b) => b.axis === "X")!;
    const floating: Beam = { ...ref, id: "BX", a: { x: cx - 600, y: cy }, b: { x: cx + 600, y: cy }, length: 1200, carriesWall: true, wallThickness: 120 };
    const r = designStructure({ ...layout, beams: [...layout.beams, floating] }, inputs);
    expect(r.warnings).not.toContain("3d-skipped");
    expect(r.warnings.some((w) => w.startsWith("3d-floating:") && w.includes("BX"))).toBe(true);
    expect(r.model3d).toBeDefined();
  });

  it("hidden beams too heavy for 2 m width become dropped beams, and nothing is left failing the 3-D check", () => {
    const heavy = { ...TEST_INPUTS, floors: 6, system: "hourdi", liveLoad: 15 } as DesignInputs;
    const d = parseDxf(sampleVillaDxf());
    const r = designStructure(proposeLayout(detectWalls(d), detectDoors(d), heavy), heavy);
    expect(r.model3d).toBeDefined();
    // no hidden beam wider than 2 m (the design's limit): past that it drops below the slab
    expect(r.beams.filter((b) => b.hidden).every((b) => b.b <= 2000)).toBe(true);
    const dropped = r.warnings.find((w) => w.startsWith("3d-dropped:"));
    if (dropped) expect(r.beams.some((b) => b.notes.includes("3d-dropped") && !b.hidden)).toBe(true);
    // after the passes every member covers the analysis of its own final section
    expect(r.model3d!.after.beamsPos.min).toBeGreaterThanOrEqual(0.95);
    expect(r.model3d!.after.columns.min).toBeGreaterThanOrEqual(0.95);
  });

  it("each beam is raised for its own forces: the types are made again, and one heavy beam does not resize the rest", () => {
    const heavy = { ...TEST_INPUTS, floors: 6, system: "solid", seismicZone: 5 } as DesignInputs;
    const d = parseDxf(sampleVillaDxf());
    const r = designStructure(proposeLayout(detectWalls(d), detectDoors(d), heavy), heavy);
    expect(r.model3d).toBeDefined();
    // a type is one section and one reinforcement, whatever the 3-D check raised
    const types = new Map<string, string>();
    for (const b of r.beams) {
      const is = `${b.b}×${b.h} ${b.bottom.label} ${b.top.label} ${b.hidden ? "h" : "d"}`;
      expect(types.get(b.type) ?? is).toBe(is);
      types.set(b.type, is);
    }
    // the beams the analysis asked more of carry the note; a beam it did not touch keeps the 2-D section
    const raised = r.beams.filter((b) => b.notes.includes("3d"));
    expect(raised.length).toBeGreaterThan(0);
    const resized = r.beams.filter((b) => b.notes.includes("3d-resized"));
    if (resized.length) expect(r.beams.some((b) => !b.notes.includes("3d-resized") && b.h < Math.max(...resized.map((x) => x.h)))).toBe(true);
    // the upgraded types named in the warning are types that exist now
    const up = r.warnings.find((w) => w.startsWith("3d-upgraded:"))?.slice(12).split(",") ?? [];
    for (const t of up.filter((x) => /^B\d+$/.test(x))) expect(types.has(t)).toBe(true);
    expect(r.model3d!.after.beamsNeg.min).toBeGreaterThanOrEqual(0.95);
  });
});
