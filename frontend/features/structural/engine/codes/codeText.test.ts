// The values read on the code's own pages on 2026-12-29 (ECP 203-2025, the sixth update; ECP 201, Annex 8-A): each is
// held here to the number printed on its page. P-286: the span/depth table was the American code's. P-287: the general
// notes did not say the conditions of a lap, nor the one lap the platform's length does not cover.
import { describe, expect, it } from "vitest";
import { BOND, SPAN_DEPTH, SPAN_DEPTH_TABLE, developmentDiameters, lapDiameters, spanDepthLimit, topLapDiameters, withCode } from "./active";
import { ECP201, ECP201_RULES } from "./ecp201";
import { DEFLECTION, WIND_FACTOR, cMaxRatio, columnAxial, fyd, gravityUltimate, minEccentricity, shearQmax, stressBlock, ECP203_RULES, PUNCHING_MAX, punchingQcup, punchingSize, punchingSteel, shearQcu, shearQcuCracked } from "./ecp203";
import { designStructure } from "../design";
import { buildDrawingSet } from "../drawings";
import { parseDxf } from "../dxfParser";
import { proposeLayout } from "../layout";
import { sampleVillaDxf } from "../sampleVilla";
import { TEST_INPUTS } from "../testInputs";
import type { DesignInputs } from "../types";
import { detectDoors, detectWalls } from "../walls";

const build = (more: Partial<DesignInputs>) => {
  const d = parseDxf(sampleVillaDxf()), inputs = { ...TEST_INPUTS, buildingType: "villa", floors: 3, ...more } as DesignInputs, walls = detectWalls(d);
  const layout = proposeLayout(walls, detectDoors(d), inputs), design = designStructure(layout, inputs);
  return { inputs, layout, design, set: buildDrawingSet(layout, design, walls, inputs, { project: "t", date: "-" }) };
};
const texts = (b: ReturnType<typeof build>) => b.set.sheets.flatMap((s) => (s.items as { k: string; en?: string }[]).flatMap((i) => (i.k === "text" ? [i.en ?? ""] : [])));

describe("ECP 203-2025, read on its pages", () => {
  it("P-286: Table 4-10 (p. 4-65) — span / depth with no deflection calculation", () => {
    expect(SPAN_DEPTH_TABLE.beam).toEqual([12, 14, 16, 5]);
    expect(SPAN_DEPTH_TABLE.ribbed).toEqual([20, 23, 24, 8]);
    expect(SPAN_DEPTH_TABLE.slab).toEqual([25, 28, 31, 10]);
    // steel 420: the table as printed; any other steel: ÷ (0.40 + fy/700), Eq. 4-81
    expect(spanDepthLimit("beam", 0, 420)).toBeCloseTo(12, 9);
    expect(spanDepthLimit("beam", 2, 420)).toBeCloseTo(16, 9);
    expect(spanDepthLimit("beam", 0, 360)).toBeCloseTo(12 / (0.4 + 360 / 700), 9);
    expect(spanDepthLimit("beam", 1, 360)).toBeCloseTo(15.31, 2);
    expect(spanDepthLimit("ribbed", 1, 500)).toBeCloseTo(23 / (0.4 + 500 / 700), 9);
    // never the American table's 16 / 18.5 / 21 for an Egyptian beam
    for (const ends of [0, 1, 2] as const) expect(spanDepthLimit("beam", ends, 360)).toBeLessThan([SPAN_DEPTH.simple, SPAN_DEPTH.oneEnd, SPAN_DEPTH.bothEnds][ends]);
  });

  it("P-286: the count of beams past the ratio is by the Egyptian table in an Egyptian project, by the American one in an American", () => {
    for (const [more, limit] of [
      [{ profile: "EG" }, (ends: 0 | 1 | 2, hidden: boolean, fy: number) => spanDepthLimit(hidden ? "ribbed" : "beam", ends, fy)],
      [{ profile: "US", fcu: 28, fy: 420, sds: 0.21, sd1: 0.13, windSpeed: 45 }, (ends: 0 | 1 | 2) => [16, 18.5, 21][ends]],
    ] as [Partial<DesignInputs>, (ends: 0 | 1 | 2, hidden: boolean, fy: number) => number][]) {
      const b = build(more), item = b.design.validation!.items.find((i) => i.id === "beams-deflection")!;
      const said = Number(/beyond span\/depth (\d+)/.exec(item.detail)![1]);
      // by hand, on the design floor and the roof (the floors this building has)
      const floors = [{ beams: b.design.beams, lay: b.layout.beams }, ...(b.design.roof ? [{ beams: b.design.roof.beams, lay: b.design.roof.layout?.beams ?? b.layout.beams }] : [])];
      let hand = 0;
      for (const f of floors) for (const d of f.beams) { const lb = f.lay.find((q) => q.id === d.id); const ends = (Number(lb?.contStart ?? false) + Number(lb?.contEnd ?? false)) as 0 | 1 | 2; if (d.length / d.h > limit(ends, !!d.hidden, b.inputs.fy)) hand++; }
      expect(said, String(more.profile)).toBe(hand);
    }
  });

  it("Eq. 4-29 and 4-30 (pp. 4-19, 4-21): the concrete's shear strength before and after cracking", () => {
    expect(shearQcu(25)).toBeCloseTo(0.16 * Math.sqrt(25 / 1.5), 9);
    expect(shearQcuCracked(25)).toBeCloseTo(0.12 * Math.sqrt(25 / 1.5), 9);
    expect(shearQcu(30)).toBeCloseTo(0.7155, 3);
  });

  it("Eq. 4-46 (p. 4-28): punching — the three forms, the size factor, and never over 1.70 N/mm²", () => {
    expect(PUNCHING_MAX).toBe(1.7);
    expect(punchingSize(500)).toBe(1);
    expect(punchingSize(1000)).toBe(1);
    expect(punchingSize(2000)).toBeCloseTo(Math.pow(0.5, 0.25), 9);
    // an inner square column 500 × 500, d = 200: b0 = 4 × 700; (a) 0.8 (4 × 200 / 2800 + 0.2) = 0.389, (b) 0.316 × 1.5, (c) 0.316 — (c) governs
    expect(punchingQcup(25, 500, 500, 4, 200, 2800)).toBeCloseTo(0.316 * Math.sqrt(25 / 1.5), 6);
    // a long column 300 × 1200: (b) 0.316 (0.5 + 0.25) = 0.237 governs
    expect(punchingQcup(25, 300, 1200, 4, 200, 2 * (500 + 1400))).toBeCloseTo(0.316 * 0.75 * Math.sqrt(25 / 1.5), 6);
    // a very strong concrete: the 1.70 cap
    expect(punchingQcup(60 * 1.5 * 1.5 * 20, 500, 500, 4, 200, 2800)).toBe(1.7);
  });

  it("Eq. 4-47 (pp. 4-26 to 4-31): stirrups that carry punching", () => {
    expect([punchingSteel.minThickness, punchingSteel.maxYield, punchingSteel.minRows, punchingSteel.rowGap, punchingSteel.legGap]).toEqual([250, 350, 2, 0.5, 2]);
    expect([punchingSteel.reachLeast, punchingSteel.reachMost]).toEqual([1 / 6, 1 / 4]);
    expect(punchingSteel.qCracked(25, 200)).toBeCloseTo(0.12 * Math.sqrt(25 / 1.5), 9);
    expect(punchingSteel.qMax(25)).toBeCloseTo(0.45 * Math.sqrt(25 / 1.5), 9);
  });

  it("Eq. 4-66, 4-67 and Tables 4-7 to 4-9 (pp. 4-50 to 4-53): the development length", () => {
    expect([BOND.fbu, BOND.deformedTension, BOND.deformedCompression, BOND.plainTension, BOND.top, BOND.hooked, BOND.lap]).toEqual([0.3, 0.75, 0.45, 1, 1.3, 0.75, 1.3]);
    // Table 4-9 for steel 400 / 420 / 350, straight deformed bars in tension (η = 1): the equation gives it within its rounding
    for (const [fcu, table] of [[20, 60], [25, 55], [30, 50], [35, 45], [40, 42]]) expect(Math.abs(developmentDiameters(fcu, 400) - table), `fcu ${fcu}`).toBeLessThanOrEqual(2);
    // never under 40 Φ
    expect(developmentDiameters(60, 360)).toBe(40);
    // a top bar over more than 300 mm of concrete: × 1.3
    expect(developmentDiameters(25, 360, true)).toBeCloseTo(1.3 * developmentDiameters(25, 360), 9);
    expect(developmentDiameters(25, 360)).toBeCloseTo(47.93, 1);
  });

  it("P-287: §4-2-5-4-1 (pp. 4-57, 4-58) — the platform's lap covers 1.3 Ld of any bar but a top bar's, and the notes say that one", () => {
    withCode("EG", () => {
      for (const fcu of [20, 25, 30, 35, 40, 45]) for (const fy of [360, 400, 420, 500]) {
        const lap = lapDiameters(fcu, fy);
        // the lap without the three conditions, and a top bar's development with them
        expect(lap, `fcu ${fcu} fy ${fy}`).toBeGreaterThanOrEqual(BOND.lap * developmentDiameters(fcu, fy) - 1e-9);
        expect(lap, `fcu ${fcu} fy ${fy}`).toBeGreaterThanOrEqual(developmentDiameters(fcu, fy, true) - 1e-9);
        expect(lap).toBeGreaterThanOrEqual(40);
        // …and the one it does not cover is longer, and is given
        expect(topLapDiameters(fcu, fy)).toBeGreaterThanOrEqual(BOND.lap * developmentDiameters(fcu, fy, true));
        expect(topLapDiameters(fcu, fy) % 5).toBe(0);
      }
      expect(lapDiameters(25, 360)).toBe(65);
      expect(topLapDiameters(25, 360)).toBe(85);
    });
    const eg = texts(build({ profile: "EG" })), us = texts(build({ profile: "US", fcu: 28, fy: 420, sds: 0.21, sd1: 0.13, windSpeed: 45 }));
    const note = eg.find((t) => t.includes("no more than half the bars lapped at one section"));
    expect(note).toBeDefined();
    expect(note).toContain(`${topLapDiameters(TEST_INPUTS.fcu, TEST_INPUTS.fy)}Φ`);
    expect(us.some((t) => t.includes("no more than half the bars lapped at one section"))).toBe(false);
  });

  it("the loads, the factors and the sections are the code's own figures (pp. 3-2 to 3-5, 4-4 to 4-18, 6-42, 6-55)", () => {
    expect(gravityUltimate(1, 0)).toBeCloseTo(1.4, 9); // Eq. 3-1
    expect(gravityUltimate(0, 1)).toBeCloseTo(1.6, 9);
    expect(WIND_FACTOR).toBeCloseTo(0.8 * 1.6, 9); // Eq. 3-4
    expect(stressBlock(30)).toBeCloseTo((0.67 * 30) / 1.5, 9); // Fig. 4-4
    expect(fyd(400)).toBeCloseTo(400 / 1.15, 9);
    // Eq. 4-12-a: 0.35 fcu (Ac − Asc) + 0.67 fy Asc, kN
    expect(columnAxial(30, 400, 150_000, 1500)).toBeCloseTo((0.35 * 30 * 148_500 + 0.67 * 400 * 1500) / 1000, 6);
    // Table 4-3: the largest shear stress; the code stops at 4.4, the platform at 4.0
    for (const [fcu, q] of [[20, 2.56], [25, 2.86], [30, 3.13], [35, 3.38], [40, 3.6 + 0.01]] as const) expect(Math.abs(shearQmax(fcu) - q)).toBeLessThan(0.05);
    expect(shearQmax(60)).toBeLessThanOrEqual(4.4);
    expect(minEccentricity(300)).toBe(20); expect(minEccentricity(800)).toBe(40); // 6-4-3
    expect(DEFLECTION).toMatchObject({ limit: 250, liveLimit: 360, creep: 2, ruptureFactor: 0.6 }); // Eq. 4-74, 4-76, 4-73, 4-71-b
  });

  it("Table 4-1 (p. 4-6): the deepest neutral axis is never deeper than the code's", () => {
    for (const [fy, most] of [[240, 0.5], [350, 0.45], [400, 0.42], [420, 0.41], [500, 0.39]] as const) {
      expect(cMaxRatio(fy)).toBeLessThanOrEqual(most + 0.006); // the table is rounded to 0.01
      expect(cMaxRatio(fy)).toBeGreaterThan(most - 0.02);
    }
  });

  it("the rules read on the pages say where, and no other rule claims it", () => {
    const read = [ECP203_RULES.shearQcu, ECP203_RULES.punching, ECP203_RULES.punchingSteel, ECP203_RULES.lap, ECP203_RULES.spanDepth, ECP201_RULES.R,
      // read on 2026-12-30
      ECP203_RULES.gammaC, ECP203_RULES.gammaS, ECP203_RULES.gravityCombo, ECP203_RULES.seismicCombo, ECP203_RULES.windCombo, ECP203_RULES.stressBlock, ECP203_RULES.shearQmax,
      ECP203_RULES.torsion, ECP203_RULES.columnAxial, ECP203_RULES.columnMinSteel, ECP203_RULES.columnMinEccentricity, ECP203_RULES.deflection];
    for (const r of read) { expect(r.status, r.id).toBe("verified-text"); expect(r.ref.clause, r.id).toMatch(/p{1,2}\. /); }
    expect(ECP203_RULES.spanDepth.ref.clause).toContain("Table 4-10");
    expect(ECP203_RULES.punching.ref.clause).toContain("4-46");
    expect(ECP203_RULES.punchingSteel.ref.clause).toContain("4-47");
    expect(ECP203_RULES.shearQcu.ref.clause).toContain("4-29");
    expect(ECP203_RULES.lap.ref.clause).toContain("4-66");
    expect(ECP203_RULES.shearQcu.ref.edition).toBe("2025");
    const others = [...Object.values(ECP203_RULES), ...Object.values(ECP201_RULES)].filter((r) => !read.includes(r));
    expect(others.length).toBeGreaterThan(20);
    expect(others.filter((r) => r.status !== "draft").map((r) => r.id)).toEqual([]);
  });
});

describe("ECP 201, Annex 8-A read on its page", () => {
  it("Table 8-A (p. 155): 5.0 is the value of every system the platform designs", () => {
    expect(ECP201.R).toBe(5);
    expect(ECP201_RULES.R.ref.clause).toContain("Table 8-A");
    // the rule names the systems it stands for, and the ones it does not
    expect(ECP201_RULES.R.equation).toContain("limited ductility");
    for (const v of ["4.5", "3.5", "7.0", "6.0"]) expect(ECP201_RULES.R.note!.en).toContain(v);
  });
});
