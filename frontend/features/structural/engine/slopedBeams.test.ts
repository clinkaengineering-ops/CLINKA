import { describe, expect, it } from "vitest";
import { designSlopedBeams, slopedRuns } from "./slopedBeams";
import { TEST_INPUTS } from "./testInputs";
import { CONCRETE_UNIT, DEAD_FACTOR, withCode } from "./codes/active";
import type { Beam, Column, Layout, Pt, SlabPanel } from "./types";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { barSchedule } from "./bbs"; import { sideBarsOf } from "./beamDetailing";
import { buildCalcReport } from "./codes/report";

const k = Math.SQRT1_2;
const piece = (x: number, y: number, len: number, t = 250) => ({ a: { x, y }, b: { x: x + len * k, y: y + len * k }, thickness: t });
const col = (id: string, x: number, y: number) => ({ id, xi: 0, yi: 0, at: { x, y }, inRoom: false }) as Column;
const beam = (id: string, a: Pt, b: Pt) => ({ id, a, b, axis: a.y === b.y ? "X" : "Y", line: 0, from: 0, to: 1, length: Math.hypot(b.x - a.x, b.y - a.y), carriesWall: false, wallThickness: 0, contStart: false, contEnd: false }) as Beam;
/** a 20 × 20 m floor with the given columns and beams */
const floor = (columns: Column[] = [], beams: Beam[] = []): Layout =>
  ({ grid: { x: [], y: [] }, inside: [], columns, beams, slabs: [{ id: "S1", min: { x: 0, y: 0 }, max: { x: 20000, y: 20000 } } as SlabPanel], warnings: [] }) as Layout;
const inputs = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 2, maxSpan: 5500 };

describe("beams under sloped walls", () => {
  it("joins pieces on one line across a door's gap, and keeps other lines apart", () => {
    const runs = slopedRuns([piece(0, 0, 2000), piece(3000 * k, 3000 * k, 2000), piece(0, 5000, 2000), { ...piece(9000, 0, 3000), curved: true }]);
    expect(runs.map((r) => Math.round(r.length)).sort((p, q) => q - p)).toEqual([5000, 2000]);
    // a gap wider than a door is two walls
    expect(slopedRuns([piece(0, 0, 2000), piece(5000 * k, 5000 * k, 2000)])).toHaveLength(2);
  });

  it("designs a single span for the wall on it and its own weight, by hand", () => {
    // 4 m at 45° from a column to a grid beam
    const L = floor([col("C1", 1000, 1000)], [beam("B7", { x: 0, y: 1000 + 4000 * k }, { x: 20000, y: 1000 + 4000 * k })]);
    const [bm] = designSlopedBeams(L, 150, inputs, [piece(1000, 1000, 4000)]);
    expect(bm.spans).toBe(1);
    expect(bm.angle).toBe(45);
    const wu = withCode(inputs.profile, () => DEAD_FACTOR * (0.25 * ((inputs.floorHeight - bm.h) / 1000) * inputs.wallUnitWeight + 0.25 * ((bm.h - 150) / 1000) * CONCRETE_UNIT));
    expect(bm.wu).toBeCloseTo(wu, 1);
    expect(bm.mPos).toBeCloseTo((wu * 16) / 8, 0);
    expect(bm.mNeg).toBe(0);
    expect(bm.h).toBeGreaterThanOrEqual(500);
    expect(bm.ok).toBe(true);
    expect(bm.supports.map((s) => [s.kind, s.ref])).toEqual([["column", "C1"], ["beam", "B7"]]);
    // the two reactions add up to the whole load
    expect(bm.supports.reduce((s, x) => s + x.reaction, 0)).toBeCloseTo(wu * 4, -1);
  });

  it("rests on a column standing on its line and on a grid beam it crosses", () => {
    // 9 m at 45° from (1000, 1000): a column 3 m along it, a grid beam crossing 6 m along it
    const at = (s: number) => ({ x: 1000 + s * k, y: 1000 + s * k });
    const L = floor([col("C1", 1000, 1000), col("C2", at(3000).x, at(3000).y)], [beam("B3", { x: 0, y: at(6000).y }, { x: 20000, y: at(6000).y })]);
    const [bm] = designSlopedBeams(L, 150, inputs, [piece(1000, 1000, 9000)]);
    // (its last 3 m, past the grid beam, have nothing to reach: that part of the wall stands on the slab, slopedEnds.ts)
    expect(bm.spans).toBe(2);
    expect(bm.span).toBeCloseTo(3000, 0);
    expect(bm.supports.map((s) => s.kind)).toEqual(["column", "column", "beam"]);
    expect(bm.mNeg).toBeGreaterThan(0);
  });

  it("divides a stretch longer than the allowed span, and says where a column is missing", () => {
    const [bm] = designSlopedBeams(floor(), 150, { ...inputs, maxSpan: 4000 }, [piece(2000, 2000, 9000)]);
    expect(bm.spans).toBe(3);
    expect(bm.span).toBeCloseTo(3000, 0);
    expect(bm.supports.every((s) => s.kind === "new")).toBe(true);
  });

  it("two sloped walls meeting share one support; one ending on another rests on it", () => {
    // a V: both start at (5000, 5000)
    const a = piece(5000, 5000, 4000);
    const b = { a: { x: 5000, y: 5000 }, b: { x: 5000 - 3000 * k, y: 5000 + 3000 * k }, thickness: 250 };
    const [long, short] = designSlopedBeams(floor(), 150, inputs, [a, b]);
    expect(long.supports[0].kind).toBe("new");
    expect(short.supports.some((s) => s.kind === "shared" && s.ref === long.id)).toBe(true);
    // a T: the short one ends on the middle of the long one
    const mid = { x: 5000 + 2000 * k, y: 5000 + 2000 * k };
    const stem = { a: mid, b: { x: mid.x + 2500 * k, y: mid.y - 2500 * k }, thickness: 250 };
    const [, s2] = designSlopedBeams(floor([col("C9", stem.b.x, stem.b.y)]), 150, inputs, [a, stem]);
    expect(s2.supports.some((s) => s.kind === "sloped")).toBe(true);
  });

  it("a short splay gets no beam, nor a wall outside the building", () => {
    expect(designSlopedBeams(floor(), 150, inputs, [piece(5000, 5000, 1000)])).toHaveLength(0);
    expect(designSlopedBeams(floor(), 150, inputs, [piece(900000, 900000, 4000)])).toHaveLength(0);
  });
});

describe("beams under sloped walls on the deliverables", () => {
  const d = parseDxf(sampleVillaDxf());
  const walls = detectWalls(d);
  const vin = { ...TEST_INPUTS, buildingType: "villa" as const, floors: 3 };
  const layout = proposeLayout(walls, detectDoors(d), vin);
  const base = designStructure(layout, vin);
  const c0 = layout.columns[0];
  const sloped = designSlopedBeams(layout, base.slabThickness, vin, [piece(c0.at.x, c0.at.y, 4000)]);
  const design = { ...base, slopedBeams: sloped };
  const meta = { project: "T", date: "2026-12-22" };

  it("get a sheet of their own with a schedule, only when there are any", () => {
    expect(sloped.length).toBe(1);
    const plain = buildDrawingSet(layout, base, walls, vin, meta);
    const set = buildDrawingSet(layout, design, walls, vin, meta);
    expect(set.sheets.length).toBe(plain.sheets.length + 1);
    const sheet = set.sheets.find((s) => s.title.en.startsWith("BEAMS UNDER SLOPED WALLS"))!;
    expect(sheet).toBeTruthy();
    const texts = sheet.items.flatMap((i) => (i.k === "text" ? [i.en] : []));
    expect(texts).toContain("SB1");
    expect(texts).toContain(sloped[0].bottom.label);
    expect(texts).toContain(`${sloped[0].b0 / 10}×${sloped[0].h / 10}`);
    // sheet numbers stay in order with no gap
    expect(set.sheets.map((s) => s.no)).toEqual(set.sheets.map((_, i) => `S-${String(i + 1).padStart(2, "0")}`));
  });

  it("P-276: the section of every different beam is drawn, with as many bars as its schedule says", () => {
    const sheet = buildDrawingSet(layout, design, walls, vin, meta).sheets.find((s) => s.title.en.startsWith("BEAMS UNDER SLOPED WALLS"))!, b = sloped[0];
    const texts = sheet.items.flatMap((i) => (i.k === "text" ? [i.en] : []));
    expect(texts).toContain("BEAM SECTIONS  1:20");
    expect(texts).toContain(`${b.id}  ${b.b0}×${b.h}`);
    const side = sideBarsOf(b.h), dots = sheet.items.filter((i) => i.k === "circle" && i.layer === "STEEL").length;
    expect(dots).toBe(b.bottom.count + b.top.count + (side ? 2 * Math.max(1, Math.round(side.count / 2)) : 0));
  });
  it("P-283: that section carries its own scale, so the CAD file has it at its true size", () => {
    const sheet = buildDrawingSet(layout, design, walls, vin, meta).sheets.find((s) => s.title.en.startsWith("BEAMS UNDER SLOPED WALLS"))!, b = sloped[0];
    const box = sheet.items.find((i) => i.k === "rect" && i.layer === "BEAM" && (i as { ds?: number }).ds === 20) as { w: number; h: number } | undefined;
    expect(box).toBeTruthy();
    expect(box!.w * 20).toBeCloseTo(b.b0, 6);
    expect(box!.h * 20).toBeCloseTo(b.h, 6);
  });

  it("are in the bar schedule, once per floor that has them, and add to the steel", () => {
    const a = barSchedule(layout, base, vin, []), b = barSchedule(layout, design, vin, []);
    const rows = b.rows.filter((r) => r.mark === "SB1");
    expect(rows.map((r) => r.bar).sort()).toEqual(["bottom", "stirrup", "top"]);
    expect(rows.every((r) => r.times === rows[0].times && (r.times ?? 0) >= 1)).toBe(true);
    expect(b.totalKg).toBeGreaterThan(a.totalKg);
    // the roof and other floors do not repeat them
    expect(b.rows.filter((r) => r.mark.endsWith("SB1")).length).toBe(3);
  });

  it("are in the calculation report with their forces and supports", () => {
    const notes = { warnings: [], assumptions: [] } as unknown as Parameters<typeof buildCalcReport>[3];
    const html = buildCalcReport(design, vin, { project: "T", date: "2026-12-22" } as Parameters<typeof buildCalcReport>[2], notes, "ar");
    expect(html).toContain("كمرات الحوائط المائلة");
    expect(html).toContain("SB1");
    expect(buildCalcReport(base, vin, { project: "T", date: "2026-12-22" } as Parameters<typeof buildCalcReport>[2], notes, "ar")).not.toContain("كمرات الحوائط المائلة");
  });
});
