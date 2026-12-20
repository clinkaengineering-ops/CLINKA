// Values checked against the text of ECP 203-2025 (the sixth update), clause by clause.
import { describe, expect, it } from "vitest";
import * as E from "./ecp203";
import { designHourdi } from "../systems";
import { parseDxf } from "../dxfParser";
import { detectDoors, detectWalls } from "../walls";
import { proposeLayout } from "../layout";
import { sampleVillaDxf } from "../sampleVilla";
import { TEST_INPUTS } from "../testInputs";
import type { DesignInputs } from "../types";

describe("ECP 203-2025, checked against the printed text", () => {
  it("Eq. 3-15: γc = 1.5, γs = 1.15; Eq. 3-1: 1.4 D + 1.6 L", () => {
    expect(E.GAMMA_C).toBe(1.5);
    expect(E.GAMMA_S).toBe(1.15);
    expect(E.gravityUltimate(10, 5)).toBeCloseTo(1.4 * 10 + 1.6 * 5, 9);
  });

  it("Table 4-1: c_max/d 0.50 for steel 240, 0.42 for 400, 0.39 for 500 (the table rounds to 0.01)", () => {
    for (const [fy, table] of [[240, 0.5], [400, 0.42], [500, 0.39]] as const) expect(Math.abs(E.cMaxRatio(fy) - table)).toBeLessThan(0.006);
  });

  it("Eq. 4-29, 4-30, 4-27: shear 0.16 / 0.12 √(fcu/γc), maximum 0.70 √(fcu/γc) (the platform caps it at 4.0 < 4.4)", () => {
    expect(E.shearQcu(25)).toBeCloseTo(0.16 * Math.sqrt(25 / 1.5), 9);
    expect(E.shearQcuCracked(25)).toBeCloseTo(0.12 * Math.sqrt(25 / 1.5), 9);
    expect(E.shearQmax(25)).toBeCloseTo(2.86, 2); // Table 4-3
    expect(E.shearQmax(60)).toBe(4);
  });

  it("Eq. 4-46: punching size factor (1000/d)^0.25 ≤ 1 and a 1.70 N/mm² ceiling", () => {
    expect(E.punchingSize(500)).toBe(1);
    expect(E.punchingSize(1600)).toBeCloseTo(Math.pow(1000 / 1600, 0.25), 9);
    // a 1.6 m deep raft: 11 % less than without the factor
    const q = E.punchingQcupFooting(30, 600, 600, 1600);
    expect(q).toBeCloseTo(0.316 * Math.sqrt(30 / 1.5) * Math.pow(1000 / 1600, 0.25), 6);
    // high strength concrete: the ceiling governs
    expect(E.punchingQcup(60, 500, 500, 4, 300, 3200)).toBe(1.7);
  });

  it("Eq. 4-12-a: Pu = 0.35 fcu (Ac − As) + 0.67 fy As, and the steel for a load is its inverse", () => {
    const pu = E.columnAxial(25, 360, 300 * 600, 1800);
    expect(pu).toBeCloseTo((0.35 * 25 * (180000 - 1800) + 0.67 * 360 * 1800) / 1000, 6);
    expect(E.columnAxialSteel(pu, 25, 360, 180000)).toBeCloseTo(1800, 6);
  });

  it("§4-2-1-2-ح, §6-2-1-2-3: least steel 0.15 % (fcu ≤ 30) to 0.18 % (fcu ≥ 40), 0.25 % mild steel; slabs 0.6/fy of b·h", () => {
    expect(E.leastSteelRatio(25, 360)).toBeCloseTo(0.0015, 9);
    expect(E.leastSteelRatio(35, 360)).toBeCloseTo(0.00165, 9);
    expect(E.leastSteelRatio(45, 400)).toBeCloseTo(0.0018, 9);
    expect(E.leastSteelRatio(25, 240)).toBeCloseTo(0.0025, 9);
    // a 12 cm slab, steel 36/52: 0.6/360 × 1000 × 120 (the overall thickness, not d)
    expect(E.slabMinSteel(360, 1000, 95, 120)).toBeCloseTo((0.6 / 360) * 120000, 6);
    expect(E.beamFloorSteel(25, 360, 300, 900)).toBeCloseTo(0.0015 * 300 * 900, 6);
  });

  it("§6-2-2-2: one-way hourdi gets a cross rib past 5 m (three past 7 m)", () => {
    const inputs = { ...TEST_INPUTS, system: "hourdi", liveLoad: 2 } as DesignInputs;
    const d = parseDxf(sampleVillaDxf());
    const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
    // stretch the panels to one-way spans of 5.6 m by 12 m
    const slabs = layout.slabs.map((p) => ({ ...p, min: { x: 0, y: 0 }, max: { x: 5600, y: 12000 } }));
    const r = designHourdi({ ...layout, slabs }, inputs);
    const ribbed = r.slabs.filter((s) => s.rib && s.rib.dir !== "both");
    expect(ribbed.length).toBeGreaterThan(0);
    expect(ribbed.every((s) => s.rib!.cross === 1)).toBe(true);
    const long = designHourdi({ ...layout, slabs: layout.slabs.map((p) => ({ ...p, min: { x: 0, y: 0 }, max: { x: 7400, y: 15000 } })) }, inputs);
    expect(long.slabs.filter((s) => s.rib && s.rib.dir !== "both").every((s) => s.rib!.cross === 3)).toBe(true);
  });

  it("Eq. 6-33: flexible beams (hidden / flat) give the full height as the effective height", () => {
    expect(E.EFFECTIVE_HEIGHT_BRACED).toBe(0.85);
    expect(E.EFFECTIVE_HEIGHT_FLEXIBLE).toBe(1);
  });
});
