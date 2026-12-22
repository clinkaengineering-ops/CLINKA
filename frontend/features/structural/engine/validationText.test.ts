import { describe, expect, it } from "vitest";
import { designStructure } from "./design";
import { detectDoors, detectWalls } from "./walls";
import { proposeLayout } from "./layout";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { PROFILES } from "./codes";
import { editionLabel, unitsText, validationDetail } from "./validationText";

describe("texts written once in English, shown in the reader's language", () => {
  it("every detail line of the independent checks reads in Arabic, numbers untouched", () => {
    const d = parseDxf(sampleVillaDxf());
    for (const system of ["solid", "hourdi", "flat"] as const) {
      const inputs = { ...TEST_INPUTS, buildingType: "residential" as const, floors: 6, system };
      const layout = proposeLayout(detectWalls(d), detectDoors(d), inputs);
      const items = designStructure(layout, inputs).validation!.items;
      expect(items.length).toBeGreaterThan(5);
      for (const it of items) {
        const ar = validationDetail(it.detail, "ar");
        // no English word left (symbols such as wL²/8, Fb/W, M+, L/250, B1, C3 stay)
        const left = ar.replace(/\b(wL|Fb|W|M|L|B\d+|C\d+|E|D)\b/g, "").match(/[A-Za-z]{3,}/g) ?? [];
        expect(left, `${it.id}: ${ar}`).toEqual([]);
        // the same numbers, in the same order
        expect(ar.match(/\d+(\.\d+)?/g)).toEqual(it.detail.replace(/3-D/g, "").match(/\d+(\.\d+)?/g));
        expect(validationDetail(it.detail, "en")).toBe(it.detail);
      }
    }
  });

  it("code editions say they are to be confirmed, without brackets inside brackets", () => {
    for (const p of PROFILES)
      for (const c of p.codes) {
        const ar = editionLabel(c.edition, "ar"), en = editionLabel(c.edition, "en");
        expect(ar).not.toMatch(/unconfirmed|\(يُؤكَّد/);
        expect(en).not.toMatch(/\bunconfirmed\b/);
        if (/unconfirmed/.test(c.edition)) expect(ar).toContain("يُؤكَّد من النسخة الرسمية");
      }
  });

  it("units", () => {
    expect(unitsText("2.0 kg/cm²", "ar")).toBe("2.0 كجم/سم²");
    expect(unitsText("33 m/s", "ar")).toBe("33 م/ث");
    expect(unitsText("1.5 kN/m²", "en")).toBe("1.5 kN/m²");
  });
});
