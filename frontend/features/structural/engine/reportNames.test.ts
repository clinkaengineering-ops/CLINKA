// DL-15: the calculation report can be followed from a member's load to its bars, and names it as the sheets do.
import { describe, expect, it } from "vitest";
import { buildCalcReport } from "./codes/report";
import { designStructure } from "./design";
import { buildDrawingSet } from "./drawings";
import { parseDxf } from "./dxfParser";
import { reportNames } from "./elementNames";
import { checkFooting } from "./footingCheck";
import { proposeLayout } from "./layout";
import { columnLevels } from "./levels";
import { sampleVillaDxf } from "./sampleVilla";
import { TEST_INPUTS } from "./testInputs";
import { detectDoors, detectWalls } from "./walls";

const inputs = { ...TEST_INPUTS, floors: 4, soilBearing: 250 };
const d = parseDxf(sampleVillaDxf()), walls = detectWalls(d);
const layout = proposeLayout(walls, detectDoors(d), inputs), design = designStructure(layout, inputs);
const set = buildDrawingSet(layout, design, walls, inputs, { project: "x", date: "-" });
const names = reportNames(layout, design, inputs), levels = columnLevels(layout, design, inputs);
const html = (lang: "ar" | "en") => buildCalcReport(design, inputs, { project: "p", date: "-" }, { warnings: [], assumptions: [], foundation: set, names, columns: levels }, lang);

describe("DL-15: the calculation report", () => {
  it("names every column and beam by its axes, never by the engine's own number", () => {
    const engine = /\([CB]\d+\w*\)|(?:column|beam|العمود|الكمرة) [CB]\d+\w*(?! \()/;
    expect(design.records!.some((r) => engine.test(r.subject.en))).toBe(true); // what it was
    for (const r of design.records!) {
      const n = names.subject(r.subject);
      expect(n.en).not.toMatch(engine);
      expect(n.ar).not.toMatch(engine);
    }
    const c = design.columns[0], at = layout.columns.find((q) => q.id === c.id)!;
    expect(names.subject({ en: `column ${c.type} (${c.id}), lowest floor`, ar: "" }).en).toBe(`column ${c.type} (${layout.grid.x[at.xi].id}-${layout.grid.y[at.yi].id}), lowest floor`);
  });

  it("gives the moments a solid slab was designed for, with its bars", () => {
    const rec = design.records!.find((r) => r.subject.en.startsWith("slab ") && "M short kN·m/m" in r.output)!;
    const s = design.slabs.find((q) => q.moments && !q.plate)!;
    expect(rec).toBeDefined();
    expect(s.moments!.short).toBeGreaterThan(0);
    expect(s.moments!.short).toBeLessThan((s.wu * (s.la / 1000) ** 2) / 8 + 0.1); // never more than the simple span's
  });

  it("has every column type in every storey, its load falling as it goes up", () => {
    for (const t of levels) for (let k = 1; k < t.levels.length; k++) expect(t.levels[k].pu!).toBeLessThan(t.levels[k - 1].pu!);
    const table = /<table data-columns>.*?<\/table>/s.exec(html("en"))![0];
    expect(table.match(/<tr><td>/g)!.length).toBe(levels.reduce((n, t) => n + t.levels.length, 0));
    expect(table).not.toContain("bad");
  });

  it("has the punching, the shear and the bending of every type of footing that stands alone", () => {
    const alone = set.footings.filter((f) => f.check);
    expect(alone.length).toBeGreaterThan(0);
    for (const f of alone) expect(f.check!.ok, `${f.type} at ${f.id}: ${JSON.stringify(f.check)}`).toBe(true);
    const table = /<table data-footing-checks>.*?<\/table>/s.exec(html("ar"))![0];
    expect(table.match(/<tr><td>/g)!.length).toBe(new Set(alone.map((f) => f.type)).size);
  });

  it("a footing by hand: 2 × 2 × 0.5 m under 1000 kN on a 300 × 300 column", () => {
    const bars = { count: 7, dia: 16, label: "7Φ16/m'", area: 1407 };
    const k = checkFooting({ L: 2000, B: 2000, h: 500, meshL: bars, meshB: bars }, { b: 300, t: 300, pu: 1000 }, { ...inputs, profile: "EG" });
    expect(k.punch.stress).toBeCloseTo(((1000 - 250 * 0.73 ** 2) * 1000) / (4 * 730 * 430), 3); // 0.690 N/mm²
    expect(k.oneWay.stress).toBeCloseTo((250 * (0.85 - 0.43)) / 430, 3);
    expect(k.bendL.m).toBeCloseTo((250 * 0.85 ** 2) / 2, 3); // 90.3 kN·m/m
    expect(checkFooting({ L: 2000, B: 2000, h: 300, meshL: bars, meshB: bars }, { b: 300, t: 300, pu: 2500 }, inputs).ok).toBe(false);
  });
});
