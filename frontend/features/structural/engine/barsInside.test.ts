// Every bar on every detail lies inside its concrete: no bar sticking out of
// a section, a beam, a footing, a stair or a wall.
import { describe, expect, it } from "vitest";
import { buildDrawingSet, barsOutsideConcrete } from "./drawings";
import { designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import type { DesignInputs, DesignResult } from "./types";

const d = parseDxf(sampleVillaDxf());
const walls = detectWalls(d);

const stair = (span: number, t: number) => ({
  id: "ST1", span, t, risers: 20, riser: 170, going: 300, width: 1200, wu: 15, mu: 30,
  main: { dia: 12, count: 7, spacing: 140, area: 792, label: "7Φ12/m'" },
  distribution: { dia: 8, count: 5, spacing: 200, area: 251, label: "5Φ8/m'" },
  top: { dia: 10, count: 5, spacing: 200, area: 393, label: "5Φ10/m'" },
  ok: true, notes: [],
});

const cases: [string, Partial<DesignInputs>, ((r: DesignResult) => DesignResult)?][] = [
  ["solid, 4 floors", { floors: 4 }],
  ["hourdi", { floors: 4, system: "hourdi" }],
  ["flat slab", { floors: 4, system: "flat" }],
  ["basement with water", { floors: 4, basement: { height: 3000, groundLive: 2, water: true } }],
  ["12 floors", { floors: 12, floorsPerGroup: 4 }],
  ["a short stair", { floors: 4 }, (r) => ({ ...r, stairs: [stair(3600, 140)] })],
  ["a long stair", { floors: 4 }, (r) => ({ ...r, stairs: [stair(5200, 200)] })],
];

describe("the check itself", () => {
  it("finds a bar that leaves its concrete, and passes one inside it", () => {
    const sheet = {
      no: "T", title: { en: "t", ar: "t" }, scale: 1,
      concrete: [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }]],
      items: [
        { k: "line" as const, a: { x: 1, y: 1 }, b: { x: 9, y: 1 }, layer: "STEEL" as const },
        { k: "line" as const, a: { x: 1, y: 4 }, b: { x: 14, y: 4 }, layer: "STEEL" as const }, // runs 4 past the end
        { k: "circle" as const, c: { x: 5, y: 7 }, r: 0.4, layer: "STEEL" as const }, // a dot above the beam
      ],
    };
    const out = barsOutsideConcrete(sheet);
    expect(out.map((o) => o.what)).toEqual(["bar", "dot"]);
  });

  it("every case draws steel on the detail sheets", () => {
    const inputs = { ...TEST_INPUTS, floors: 4 } as DesignInputs;
    const layout = proposeLayout(walls, detectDoors(d), inputs);
    const set = buildDrawingSet(layout, { ...designStructure(layout, inputs), stairs: [stair(4000, 150)] }, walls, inputs, { project: "x", date: "-" });
    const withSteel = set.sheets.filter((s) => s.items.some((it) => it.layer === "STEEL")).map((s) => s.title.en.split(/ \(| — /)[0]);
    expect(withSteel).toEqual(expect.arrayContaining(["FOOTINGS & TIE BEAMS DETAILS", "COLUMNS DETAILS", "BEAMS DETAILS", "STAIR DETAILS", "TYPICAL FLOOR SLAB REINFORCEMENT"]));
  });
});

describe("bars stay inside the concrete on every sheet", () => {
  for (const [name, over, tweak] of cases) {
    it(name, () => {
      const inputs = { ...TEST_INPUTS, ...over } as DesignInputs;
      const layout = proposeLayout(walls, detectDoors(d), inputs);
      let r = designStructure(layout, inputs);
      if (tweak) r = tweak(r);
      const set = buildDrawingSet(layout, r, walls, inputs, { project: "x", date: "-" });
      const bad: string[] = [];
      for (const s of set.sheets) {
        const steel = s.items.filter((it) => it.layer === "STEEL").length;
        if (!steel) continue;
        expect(s.concrete?.length ?? 0, `${s.title.en} has bars but no concrete outline`).toBeGreaterThan(0);
        for (const o of barsOutsideConcrete(s)) bad.push(`${s.no} ${s.title.en}: ${o.what} at ${o.at.x.toFixed(1)},${o.at.y.toFixed(1)}`);
      }
      expect(bad).toEqual([]);
    });
  }
});
