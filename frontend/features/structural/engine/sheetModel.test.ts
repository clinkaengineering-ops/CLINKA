import { afterEach, describe, expect, it } from "vitest";
import { SHEET_FEATURES, sheetFeatures } from "./sheetFeatures";
import { SHEET_MODEL, setSheetModel } from "./readingModel";
import { sheetReading } from "./sheetReading";
import { LEVEL_LINE_TITLE, classifySheets, levelMarks, roleFromTitle } from "./buildingFloors";
import { detectDoors, detectWalls } from "./walls";
import { rebarMarks } from "./rebarMarks";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import type { Sheet } from "./sheets";
import type { ParsedDrawing } from "./types";

const villa = parseDxf(sampleVillaDxf());
const counts = (d: ParsedDrawing) => ({ walls: detectWalls(d).length, doors: detectDoors(d).length, levels: levelMarks(d).length, rebar: rebarMarks(d) });

describe("what a sheet's title alone says", () => {
  it("names plans, elevations, sections and sheets that are neither", () => {
    expect(roleFromTitle("GROUND FLOOR PLAN")).toBe("plan");
    expect(roleFromTitle("مسقط افقي للدور الأرضي")).toBe("plan");
    expect(roleFromTitle("الواجهة الرئيسية")).toBe("elevation");
    expect(roleFromTitle("قطاع أ-أ")).toBe("section");
    expect(roleFromTitle("تسليح سقف الدور الأول")).toBe("other");
    expect(roleFromTitle("جدول الأعمدة")).toBe("other");
  });

  it("says nothing of a title that does not settle it, and of no title", () => {
    expect(roleFromTitle("")).toBeNull();
    expect(roleFromTitle("A-101")).toBeNull();
    expect(roleFromTitle("دورة")).toBeNull();
  });

  it("does not take a level line's name for a floor", () => {
    for (const t of ["ROOFDECK LN.", "FINISH GROUND FLOOR LINE", "FIRST FLOOR LEVEL", "منسوب سطح الخرسانة"]) {
      expect(LEVEL_LINE_TITLE.test(t)).toBe(true);
      expect(roleFromTitle(t)).toBe("other");
    }
    expect(LEVEL_LINE_TITLE.test("GROUND FLOOR PLAN")).toBe(false);
  });
});

describe("a sheet as numbers", () => {
  it("gives one finite number per named feature", () => {
    const x = sheetFeatures(villa, counts(villa));
    expect(x).toHaveLength(SHEET_FEATURES.length);
    expect(x.every((v) => Number.isFinite(v))).toBe(true);
  });

  it("is the model's input: the model was made for exactly these features", () => {
    expect(SHEET_MODEL.features).toBe(SHEET_FEATURES.length);
    expect(SHEET_MODEL.classes).toEqual(["plan", "elevation", "section", "other"]);
  });
});

describe("the sheet model in the classification", () => {
  afterEach(() => { setSheetModel(SHEET_MODEL); sheetReading.from = 0.6; });
  // two sheets side by side holding the same villa, far apart
  const shift = 100000;
  const two: ParsedDrawing = {
    ...villa,
    segments: [
      ...villa.segments,
      ...villa.segments.map((s) => ({ ...s, a: { x: s.a.x + shift, y: s.a.y }, b: { x: s.b.x + shift, y: s.b.y } })),
      // some furniture on the second sheet: a sheet with under thirty lines is too empty to ask the model about
      ...Array.from({ length: 40 }, (_, k) => ({ a: { x: villa.bounds.min.x + shift + 1000 + k * 60, y: villa.bounds.min.y + 1000 }, b: { x: villa.bounds.min.x + shift + 1000 + k * 60, y: villa.bounds.min.y + 1400 }, layer: "X" })),
    ],
    arcs: [...villa.arcs, ...villa.arcs.map((a) => ({ ...a, c: { x: a.c.x + shift, y: a.c.y } }))],
    texts: [],
    bounds: { min: villa.bounds.min, max: { x: villa.bounds.max.x + shift, y: villa.bounds.max.y } },
  };
  const pad = 2000;
  const sheet = (id: number, dx: number, title: string): Sheet => ({ id, title, min: { x: villa.bounds.min.x + dx - pad, y: villa.bounds.min.y - pad }, max: { x: villa.bounds.max.x + dx + pad, y: villa.bounds.max.y + pad }, segments: 100, plan: true }) as Sheet;

  it("is asked only about a sheet whose title does not settle it, and is heard when it is sure", () => {
    const asked: string[] = [];
    sheetReading.judge = (crop) => { asked.push(String(crop.segments.length)); return { role: "other", sure: 0.9 }; };
    const infos = classifySheets(two, [sheet(0, 0, "GROUND FLOOR PLAN"), sheet(1, shift, "")]);
    expect(asked).toHaveLength(1);
    // (the titled sheet is judged by its title and the rules, as before the model)
    expect(infos[1]).toMatchObject({ role: "other", sure: true });
  });

  it("is not heard when it is not sure enough: the rules of thumb decide", () => {
    sheetReading.judge = () => ({ role: "other", sure: 0.55 });
    const withModel = classifySheets(two, [sheet(0, 0, "GROUND FLOOR PLAN"), sheet(1, shift, "")]);
    setSheetModel(null);
    const rules = classifySheets(two, [sheet(0, 0, "GROUND FLOOR PLAN"), sheet(1, shift, "")]);
    expect(withModel[1].role).toBe(rules[1].role);
  });

  it("the real model gives every sheet a kind and a confidence", () => {
    const v = sheetReading.judge!(villa, counts(villa));
    expect(["plan", "elevation", "section", "other"]).toContain(v.role);
    expect(v.sure).toBeGreaterThan(0);
    expect(v.sure).toBeLessThanOrEqual(1);
  });
});
