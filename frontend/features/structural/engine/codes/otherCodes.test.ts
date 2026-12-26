// A Saudi, American or British project must be its own code's all through — and where it is not yet, say so.
import { describe, expect, it } from "vitest";
import * as A from "./active";
import { ruleById } from "./index";
import { METHOD_LABEL, mixedCodeNote } from "./methods";
import { buildCalcReport } from "./report";
import { beamBars, designBeams, designSlab, designStructure, failedUnderTransfers } from "../design";
import { columnSteelWithMoments, pmCapacity } from "../columnPM";
import { parseDxf } from "../dxfParser";
import { detectDoors, detectWalls } from "../walls";
import { proposeLayout } from "../layout";
import { sampleVillaDxf } from "../sampleVilla";
import { shearDepth } from "../stirrups";
import { designTieBeams } from "../tieBeams";
import { TEST_INPUTS } from "../testInputs";
import { RULES, type QualityContext } from "../quality/independent";
import type { ColumnDesign, DesignInputs } from "../types";

const SA = { profile: "SA" as const, fcu: 28, fy: 420, ss: 0.2, s1: 0.08, siteClass: "D" as const, windSpeed: 45 };
const US = { profile: "US" as const, fcu: 28, fy: 420, sds: 0.21, sd1: 0.13, windSpeed: 45 };
const UK = { profile: "UK" as const, fcu: 30, fy: 500, agR: 0.04, groundType: "C" as const, windSpeed: 25 };
const d = parseDxf(sampleVillaDxf());
const villa = (over: Partial<DesignInputs>) => {
  const inputs = { ...TEST_INPUTS, floors: 3, ...over } as DesignInputs;
  const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
  return { inputs, layout, r: designStructure(layout, inputs) };
};

describe("P-110: the bars are laid out inside the cover of the project's own code", () => {
  it("P-110: a beam 25 cm wide takes 5Φ16 in one row under a cover of 25 mm, and two rows under the 40 mm of ACI 318", () => {
    const as = 5 * ((Math.PI * 256) / 4);
    // 250 − 2·25 − 2·8 = 184: (184 + 25) / 41 = 5 bars ; 250 − 2·40 − 2·10 = 150: (150 + 25) / 41 = 4 bars
    for (const p of ["EG", "UK"] as const) expect(A.withCode(p, () => beamBars(as, 250).label)).toBe("5Φ16");
    for (const p of ["SA", "US"] as const) expect(A.withCode(p, () => beamBars(as, 250).label)).toBe("5Φ16 (2 layers)");
  });

  it("the depth in shear and the column's bars follow the cover too: 50 mm in, or 65", () => {
    expect(A.withCode("EG", () => shearDepth(600))).toBe(550);
    expect(A.withCode("SA", () => shearDepth(600))).toBe(535);
    // the same column, by the same strength rules, with its bars 65 mm in: by hand at a balanced point it is weaker than at 50
    const at = (p: "SA" | "US") => A.withCode(p, () => pmCapacity(300, 600, 2400, 28, 420, 1000)!);
    expect(at("SA")).toBeCloseTo(at("US"), 6);
    // N = 1000 kN: φ 0.65; a = c·0.85; far bars at 535, near bars at 65, both yielding
    const k = 0.65 * 0.85 * 28, a = 1_000_000 / (k * 300), T = 1200 * 0.65 * 420;
    expect(at("SA")).toBeCloseTo((1_000_000 * (300 - a / 2) + 2 * T * (300 - 65)) / 1e6, 0);
  });
});

describe("P-111: 1.4 D, where the live load is under an eighth of the dead load", () => {
  it("P-111: a slab, by hand: 1.4 D governs with a live load of 0.5, 1.2 D + 1.6 L with 2", () => {
    const slab = villa(SA).layout.slabs[0];
    const wu = (p: "EG" | "SA" | "US", live: number) => A.withCode(p, () => designSlab({ ...slab, wallLoad: 0 }, 150, { ...TEST_INPUTS, floorCover: 1.5, liveLoad: live }).wu);
    expect(wu("US", 0.5)).toBeCloseTo(1.4 * (0.15 * 24 + 1.5), 6);
    expect(wu("US", 2)).toBeCloseTo(1.2 * (0.15 * 24 + 1.5) + 1.6 * 2, 6);
    // SBC 301-CR-18 Eq. 2-1 has 1.4 D in its live load combination already
    expect(wu("SA", 0.5)).toBeCloseTo(1.4 * (0.15 * 24 + 1.5) + 1.7 * 0.5, 6);
    expect(wu("EG", 0.5)).toBeCloseTo(1.4 * (0.15 * 25 + 1.5) + 1.6 * 0.5, 6);
  });

  it("the whole load of a member decides, not each part of it", () => {
    A.withCode("US", () => {
      expect(A.governing(1.2 * 100 + 1.6 * 10, 1.6 * 10)).toBeCloseTo(140, 9); // 136 < 140
      expect(A.governing(1.2 * 100 + 1.6 * 20, 1.6 * 20)).toBeCloseTo(152, 9);
    });
    for (const p of ["EG", "UK", "SA"] as const) A.withCode(p, () => expect(A.governing(123.456, 7)).toBeCloseTo(123.456, 12));
  });

  it("a beam with a wall and no slab load, by hand: 1.4 (own web + wall); a tie beam, all dead load, too", () => {
    const { inputs, layout, r } = villa({ ...SA });
    const bare = { ...layout, cantilevers: [], slabs: layout.slabs.map((s) => ({ ...s, wallLoad: 0 })) };
    const beams = A.withCode("SA", () => designBeams(bare, 150, inputs, { wuSlab: 0 }));
    let walls = 0;
    for (const b of beams) {
      const bm = layout.beams.find((x) => x.id === b.id)!;
      if (!b.ok || b.bare || bm.grid) continue;
      const wall = bm.carriesWall ? (bm.wallThickness / 1000) * ((inputs.floorHeight - b.h) / 1000) * inputs.wallUnitWeight : 0;
      if (wall) walls++;
      expect(b.wu, b.id).toBeCloseTo(1.4 * ((b.b / 1000) * ((b.h - 150) / 1000) * 24 + wall), 6);
    }
    expect(walls).toBeGreaterThan(3);
    const ties = A.withCode("SA", () => designTieBeams(layout, r, inputs)).filter((t) => t.role === "tie" && t.ok);
    for (const t of ties) expect(t.wu).toBeCloseTo(1.4 * 24 * (t.b / 1000) * (t.h / 1000), 0);
  });
});

describe("P-109: the columns under a transfer beam", () => {
  it("P-109: their last check is by the project's code, not the Egyptian one", () => {
    // 300 × 600, fc 28, fy 420, 4 % steel. The most axial load, by hand:
    //   ACI 0.52 (0.85·28·(180000 − 7200) + 420·7200) = 3711 kN ; ECP 0.35·28·172800 + 0.67·420·7200 = 3720 kN — alike;
    // so the moment tells them apart: at 0.75·3400 = 2550 kN one carries it and the other does not.
    const steel = (p: "EG" | "SA", m: number) => A.withCode(p, () => columnSteelWithMoments(300, 600, 3400, m, 0, 28, 420));
    const m = Array.from({ length: 80 }, (_, k) => 10 * k).find((v) => (steel("EG", v) === null) !== (steel("SA", v) === null))!;
    expect(m, "a moment the two codes do not agree on").toBeGreaterThan(0);
    const column = { id: "C1", b: 300, t: 600, pu: 3400, transferM: { n: 3400, strong: m, weak: 0, upTo: 1 } } as unknown as ColumnDesign;
    const by = (profile: "EG" | "SA") => failedUnderTransfers([column], { ...TEST_INPUTS, ...SA, profile });
    expect(by("SA")).toEqual(steel("SA", m) === null ? ["C1"] : []);
    expect(by("EG")).toEqual(steel("EG", m) === null ? ["C1"] : []);
    expect(by("SA")).not.toEqual(by("EG"));
  });
});

describe("P-122: the loads given to a raft", () => {
  it("P-122: a raft's own weight is not counted against the columns: a right one passes in every code, a short one fails", () => {
    const rule = RULES.find((r) => r.id === "ds-column-axial")!;
    for (const [p, divisor] of [[{}, 1.45], [SA, 1.3], [US, 1.3], [UK, 1.38]] as const) {
      const { layout, r } = villa(p);
      const run = (q: number) => rule.run({ layout, design: r, set: { raft: { qAverage: q, area: 1 }, footings: [] } } as unknown as QualityContext);
      const total = Number(/ultimate (\d+)/.exec(run(1).detail)![1]);
      expect(run((1.1 * total) / divisor).verdict).toBe("pass");
      expect(run((0.7 * 1.1 * total) / divisor).verdict).toBe("fail"); // a third of the load lost on the way
    }
  });
});

describe("P-112: whose rule each calculation is", () => {
  const other = [SA, US, UK].map((p) => villa({ ...p, floors: 4, roofRoom: { stairRoom: true, tanks: 5 }, basement: { height: 3000, groundLive: 5, water: true } } as unknown as Partial<DesignInputs>));

  it("P-112: no calculation of a Saudi, American or British project is recorded under the Egyptian code's name", () => {
    for (const { inputs, r } of other) {
      const rules = r.records!.map((x) => x.rule);
      expect(rules.filter((x) => x.startsWith("ECP")), inputs.profile).toEqual([]);
      for (const x of rules) expect(ruleById(x), x).toBeDefined();
      // the Saudi and American projects have their own rules now (saudiCode.test.ts), but for the loads of the roof room
      for (const k of inputs.profile === "UK" ? ["serviceability.deflection", "walls.basement", "basement.uplift", "roof.room"] : ["roof.room"]) {
        const rule = ruleById(rules.find((x) => x === `METHOD.${k}`)!)!;
        expect(rule?.method, k).toBe("egyptian");
      }
      expect(ruleById("METHOD.analysis.space")!.method).toBe("platform");
    }
  });

  it("the report and the design say which parts are still by the Egyptian code's method", () => {
    for (const { inputs, r } of other) for (const lang of ["ar", "en"] as const) {
      const html = buildCalcReport(r, inputs, { project: "x", date: "-" }, { warnings: [], assumptions: [] }, lang);
      expect(html).toContain(METHOD_LABEL.egyptian[lang].replace(/'/g, "&#39;"));
      expect(html).toContain(mixedCodeNote(inputs.profile)![lang].replace(/'/g, "&#39;"));
      expect(r.warnings.some((w) => w.startsWith(inputs.profile === "UK" ? "code-mixed:" : "code-preliminary:"))).toBe(true);
    }
  });

  it("an Egyptian project says nothing of the kind, and keeps its rules", () => {
    const { inputs, r } = villa({});
    expect(mixedCodeNote(inputs.profile)).toBeNull();
    expect(r.warnings.some((w) => w.startsWith("code-mixed"))).toBe(false);
    expect(r.records!.some((x) => x.rule.startsWith("METHOD."))).toBe(false);
    expect(r.records!.some((x) => x.rule === "ECP203.serviceability.deflection")).toBe(true);
  });
});
