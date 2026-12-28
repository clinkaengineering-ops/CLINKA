// P-105: a transfer beam has a detail on the sheets, and its steel and concrete are in the schedules and the quantities.
import { describe, expect, it } from "vitest";
import { barSchedule, kgPerM } from "./bbs";
import { columnLevels } from "./levels";
import { designStructure } from "./design";
import { barsOutsideConcrete, buildDrawingSet, lapDiameters } from "./drawings";
import { proposeLayout } from "./layout";
import { buildingQuantities } from "./quantities";
import { buildingSchedulesCsv } from "./schedules";
import { parseStirrups } from "./stirrups";
import { TEST_INPUTS } from "./testInputs";
import { designTransferBeams } from "./transferBeams";
import type { DesignResult, Segment, Wall } from "./types";

const inputs = { ...TEST_INPUTS, floors: 4 };
const wall = (x0: number, y0: number, x1: number, y1: number): Wall => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, thickness: 250, orientation: y0 === y1 ? "H" : "V" });
// a hall 12 × 8 m on three bays: columns along y = 0 at x = 0, 4, 8, 12
const walls = [wall(0, 0, 12000, 0), wall(12000, 0, 12000, 8000), wall(0, 8000, 12000, 8000), wall(0, 0, 0, 8000), wall(4000, 0, 4000, 8000), wall(8000, 0, 8000, 8000)];
const edges: Segment[] = walls.map((w) => ({ a: w.a, b: w.b, layer: "WALL" }));
const L = proposeLayout(walls, [], inputs, { edges }), plain = designStructure(L, inputs);
const at = (x: number, y: number) => L.columns.find((c) => c.at.x === x && c.at.y === y)!;
const withBeams = (planted: { id: string; share: number }[]): DesignResult => ({ ...plain, transfers: designTransferBeams(L, plain, inputs, planted) });
const through = withBeams([{ id: at(4000, 0).id, share: 0.75 }]);
const corner = at(0, 0), others = L.columns.filter((c) => c.xi === corner.xi && c.id !== corner.id).map((c) => ({ id: c.id, share: 0.5 }));
const free = withBeams([{ id: corner.id, share: 0.5 }, ...others]);
const sheetsOf = (d: DesignResult) => buildDrawingSet(L, d, walls, inputs, { project: "p", date: "2026-01-01" } as never).sheets;
const detail = (d: DesignResult) => sheetsOf(d).filter((s) => s.title.en.startsWith("TRANSFER BEAMS DETAILS"));

describe("P-105: the transfer beam's detail", () => {
  it("one sheet, in the slab it is in, with its bars, its column and its supports; none without such a beam", () => {
    const t = through.transfers![0], sheets = detail(through);
    expect(sheets).toHaveLength(1);
    const words = JSON.stringify(sheets[0]);
    for (const say of [t.id, t.column, ...t.supports, t.bottom.label, t.top.label, t.stirrups]) expect(words).toContain(say);
    expect(detail(plain)).toHaveLength(0);
  });
  it("every bar drawn lies in the concrete, for a beam between two columns and for a cantilever", () => {
    expect(free.transfers!.some((t) => t.ok && t.cantilever)).toBe(true);
    for (const d of [through, free]) for (const s of detail(d)) expect(barsOutsideConcrete(s), s.title.en).toEqual([]);
  });
  it("the section shows every long bar", () => {
    const t = through.transfers![0], dots = detail(through)[0].items.filter((i) => i.k === "circle" && i.layer === "STEEL" && i.r > 0.55);
    expect(dots).toHaveLength(t.bottom.count + t.top.count);
  });
  it("its bars are in the bar schedule once, at the lengths worked out by hand", () => {
    const t = through.transfers![0], rows = barSchedule(L, through, inputs, []).rows.filter((r) => r.mark === t.id), lap = lapDiameters(inputs), st = parseStirrups(t.stirrups)!;
    expect(rows.every((r) => r.times === 1)).toBe(true);
    const bottom = rows.filter((r) => r.bar === "bottom");
    expect(bottom).toHaveLength(1);
    // 8 m, an anchorage at each end and two hooks of ten diameters
    expect(bottom[0].perMember * bottom[0].length).toBeCloseTo(t.bottom.count * (8 + (2 * lap * t.bottom.dia) / 1000 + (20 * t.bottom.dia) / 1000), 0);
    expect(rows.find((r) => r.bar === "stirrup")!.perMember).toBe(Math.ceil(st.perM * 8) + 1);
    const total = (d: DesignResult) => barSchedule(L, d, inputs, []).totalKg, kg = rows.reduce((s, r) => s + r.perMember * r.length * kgPerM(r.dia), 0);
    expect(Math.abs(total(through) - total(plain) - kg)).toBeLessThan(0.02 * kg + 2);
  });
  it("a cantilever's top bars run back past its column by its own length at least", () => {
    const t = free.transfers!.find((q) => q.ok && q.cantilever)!, top = barSchedule(L, free, inputs, []).rows.filter((r) => r.mark === t.id && r.bar === "top");
    expect(top.reduce((s, r) => s + r.perMember * r.length, 0)).toBeGreaterThanOrEqual((t.top.count * 2 * t.span) / 1000);
  });
  it("its concrete is counted once, and it is in the schedules' file", () => {
    const levels = columnLevels(L, plain, inputs), parts = { levels, footings: [], raft: null, ties: [] }, t = through.transfers![0];
    const beams = (d: DesignResult) => buildingQuantities(L, d, inputs, parts).byFloor.reduce((s, f) => s + f.beams, 0);
    expect(beams(through) - beams(plain)).toBeCloseTo((t.b0 / 1000) * ((t.h - plain.slabThickness) / 1000) * 8, 0);
    expect(buildingSchedulesCsv(L, through, inputs, levels, (k) => k, "en").split("\n").filter((l) => l.startsWith(`${t.id},`))).toHaveLength(1);
  });
});
