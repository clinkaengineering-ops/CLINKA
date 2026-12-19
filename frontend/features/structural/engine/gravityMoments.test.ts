import { describe, expect, it } from "vitest";
import type { BeamDesign, Layout } from "./types";
import { biaxialSteel, biaxialUse, gravityColumnSteel, gravityMoments } from "./gravityMoments";
import { pmCapacity } from "./columnPM";
import { designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { columnLevels } from "./levels";

/** 2 × 2 bays of `span` mm, columns at every node, beams on every grid line, 4 panels. */
function grid(span = 5000): Layout {
  const ids = ["A", "B", "C"];
  const x = ids.map((id, i) => ({ id, axis: "X" as const, pos: i * span }));
  const y = ["1", "2", "3"].map((id, i) => ({ id, axis: "Y" as const, pos: i * span }));
  const columns = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) columns.push({ id: `${ids[i]}${j + 1}`, xi: i, yi: j, at: { x: i * span, y: j * span }, inRoom: false });
  const beams: Layout["beams"] = [];
  const beam = (axis: "X" | "Y", line: number, from: number) => {
    const a = axis === "X" ? { x: from * span, y: line * span } : { x: line * span, y: from * span };
    const b = axis === "X" ? { x: (from + 1) * span, y: line * span } : { x: line * span, y: (from + 1) * span };
    beams.push({ id: `${axis}${line}-${from}`, a, b, axis, line, from, to: from + 1, length: span, carriesWall: false, wallThickness: 0, contStart: from > 0, contEnd: from < 1 });
  };
  for (let line = 0; line < 3; line++) for (let k = 0; k < 2; k++) { beam("X", line, k); beam("Y", line, k); }
  const slabs: Layout["slabs"] = [];
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++)
      slabs.push({
        id: `S${i}${j}`, xi: i, yi: j, xi2: i + 1, yi2: j + 1,
        min: { x: i * span, y: j * span }, max: { x: (i + 1) * span, y: (j + 1) * span },
        cont: { left: i > 0, right: i < 1, bottom: j > 0, top: j < 1 },
      });
  return { grid: { x, y }, inside: [[true, true], [true, true]], columns, beams, slabs, warnings: [] };
}

const inputs = { ...TEST_INPUTS, floors: 4 };
const noBeams: BeamDesign[] = [];

describe("gravity moments on columns", () => {
  it("knows corner, edge and interior columns", () => {
    const g = gravityMoments(grid(), noBeams, 150, inputs, 10);
    const by = new Map(g.map((m) => [m.id, m]));
    expect(by.get("A1")!.position).toBe("corner");
    expect(by.get("B1")!.position).toBe("edge");
    expect(by.get("B2")!.position).toBe("interior");
  });

  it("exterior moment is w·L²/16 with the strip width the frame carries", () => {
    // corner A1: strip 2.5 m wide, 10 kN/m² → 25 kN/m over 5 m → 25·25/16
    const g = gravityMoments(grid(), noBeams, 150, inputs, 10);
    const a1 = g.find((m) => m.id === "A1")!;
    expect(a1.mX).toBeCloseTo((25 * 25) / 16, 3);
    expect(a1.mY).toBeCloseTo((25 * 25) / 16, 3);
    // edge B1 along X has spans both sides (interior in X), only its Y frame is exterior: strip 5 m
    const b1 = g.find((m) => m.id === "B1")!;
    expect(b1.mY).toBeCloseTo((50 * 25) / 16, 3);
    // equal spans: the interior moment is only the live load on one side
    expect(b1.mX).toBeLessThan(b1.mY / 2);
  });

  it("a span across a courtyard is not a span (flat slab)", () => {
    const L = grid();
    L.inside = [[true, true], [true, false]]; // cell B2–C3 empty
    const g = gravityMoments(L, noBeams, 150, { ...inputs, system: "flat" }, 10);
    // C3 has no neighbour on either line through the building
    const c3 = g.find((m) => m.id === "C3")!;
    expect(c3.mX + c3.mY).toBe(0);
  });

  it("a column far along the grid line with no beam between is not a span", () => {
    // remove the beam B1–C1: C1's X frame ends, B1 becomes exterior in X — and A1
    // must not reach C1 through the missing beam
    const L = grid();
    L.beams = L.beams.filter((b) => b.id !== "X0-1");
    const g = gravityMoments(L, noBeams, 150, inputs, 10);
    const c1 = g.find((m) => m.id === "C1")!;
    expect(c1.mX).toBe(0);
    const b1 = g.find((m) => m.id === "B1")!;
    expect(b1.mX).toBeCloseTo((25 * 25) / 16, 3); // exterior now, strip 2.5 m
  });

  it("the moment capacity falls past the balance point and the section can fail on axial load", () => {
    const low = pmCapacity(300, 600, 2000, 25, 360, 500)!;
    const high = pmCapacity(300, 600, 2000, 25, 360, 1900)!;
    expect(low).toBeGreaterThan(high);
    expect(pmCapacity(300, 600, 2000, 25, 360, 5000)).toBeNull();
  });

  it("a corner column needs more steel than an edge column with one of its moments", () => {
    const one = biaxialSteel(300, 300, 500, 30, 0, 25, 360)!;
    const two = biaxialSteel(300, 300, 500, 30, 30, 25, 360)!;
    expect(two).toBeGreaterThan(one);
    expect(biaxialUse(300, 300, two, 500, 30, 30, 25, 360)).toBeLessThanOrEqual(1);
    expect(biaxialSteel(250, 250, 800, 400, 400, 25, 360)).toBeNull();
  });

  it("small moments stay with the axial formula (minimum eccentricity)", () => {
    const d = gravityColumnSteel(undefined, 300, 600, 1500, { id: "x", mX: 20, mY: 0, position: "edge" }, 0.5, inputs);
    expect(d.steel).toBe(0);
  });

  it("checks both ways when the long side's direction is unknown", () => {
    const gm = { id: "x", mX: 200, mY: 0, position: "edge" as const };
    const unknown = gravityColumnSteel(undefined, 250, 600, 600, gm, 0.5, inputs);
    const alongX = gravityColumnSteel({ id: "x", xi: 0, yi: 0, at: { x: 0, y: 0 }, inRoom: false, arch: { w: 600, h: 250 } }, 250, 600, 600, gm, 0.5, inputs);
    expect(unknown.steel!).toBeGreaterThanOrEqual(alongX.steel!);
    expect(unknown.xIsLong).toBe(false);
  });

  it("tall storeys make columns slender and add moment", () => {
    const d = gravityColumnSteel(undefined, 250, 250, 600, { id: "x", mX: 0, mY: 0, position: "interior" }, 0.5, { ...inputs, floorHeight: 6000 });
    expect(d.slender).toBe(true);
    expect(d.mX).toBeGreaterThan(0);
  });

  it("the villa design checks its edge and corner columns and records it", () => {
    const d = parseDxf(sampleVillaDxf());
    const walls = detectWalls(d);
    const layout = proposeLayout(walls, detectDoors(d), { ...inputs, buildingType: "villa", floors: 3 });
    const r = designStructure(layout, { ...inputs, buildingType: "villa", floors: 3 });
    const corners = r.columns.filter((c) => c.gravity?.position === "corner");
    expect(corners.length).toBeGreaterThan(0);
    for (const c of corners) expect(c.gravity!.dX).toBeGreaterThan(0);
    expect(r.columns.every((c) => c.ok)).toBe(true);
    const rec = r.records!.filter((k) => k.rule === "ECP203.columns.gravityMoment");
    expect(rec.length).toBeGreaterThan(0);
    for (const k of rec) expect(k.check!.ok).toBe(true);
    // widened rather than crowded: no column of the schedule above 3 % (+ bar rounding)
    const levels = columnLevels(layout, r, { ...inputs, buildingType: "villa", floors: 3 });
    for (const row of levels) for (const l of row.levels) expect(l.bars.area / (l.b * l.t)).toBeLessThan(0.034);
  });
});
