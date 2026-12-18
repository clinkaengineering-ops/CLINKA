import { describe, expect, it } from "vitest";
import { parseDxf } from "../dxfParser";
import { detectDoors, detectWalls } from "../walls";
import { proposeLayout } from "../layout";
import { designStructure } from "../design";
import { sampleVillaDxf } from "../sampleVilla";
import { TEST_INPUTS } from "../testInputs";
import { buildCalcReport } from "./report";

const d = parseDxf(sampleVillaDxf());
const layout = proposeLayout(detectWalls(d), detectDoors(d), TEST_INPUTS);
const design = designStructure(layout, TEST_INPUTS);
const notes = { warnings: ["note one"], assumptions: ["wind 33 m/s"] };

describe("calculation report", () => {
  for (const lang of ["ar", "en"] as const) {
    const html = buildCalcReport(design, TEST_INPUTS, { project: "Villa", date: "2026-12-18" }, notes, lang);

    it(`(${lang}) is a draft, never "for construction"`, () => {
      expect(html).toContain(lang === "ar" ? "غير صالحة للتنفيذ" : "NOT FOR CONSTRUCTION");
      expect(html).toContain(lang === "ar" ? 'dir="rtl"' : 'dir="ltr"');
    });

    it(`(${lang}) has one row per calculation record, each with its code reference`, () => {
      const body = html.split("<tbody>")[3] ?? ""; // basis, storeys, records…
      expect(html.match(/class="ref"/g)?.length).toBe(design.records!.length);
      expect(body.length).toBeGreaterThan(0);
      expect(html).toContain("ECP 203");
      expect(html).toContain("ECP 201");
    });

    it(`(${lang}) states the assumptions and the review notes`, () => {
      expect(html).toContain("wind 33 m/s");
      expect(html).toContain("note one");
    });
  }

  it("escapes text typed by the user", () => {
    const html = buildCalcReport(design, TEST_INPUTS, { project: '<img src=x onerror="alert(1)">', date: "-" }, notes, "en");
    expect(html).not.toContain('<img src=x');
    expect(html).toContain("&lt;img src=x");
  });

  it("counts failing checks honestly", () => {
    const bad = { ...design, records: [...design.records!, { rule: "ECP203.columns.axial", subject: { en: "x", ar: "x" }, inputs: {}, output: {}, check: { demand: 2, capacity: 1, unit: "kN", ok: false } }] };
    const html = buildCalcReport(bad, TEST_INPUTS, { project: "p", date: "-" }, notes, "en");
    const before = design.records!.filter((r) => r.check && !r.check.ok).length;
    expect(html).toContain(`checks failing: <span class="bad">${before + 1}</span>`);
  });
});
