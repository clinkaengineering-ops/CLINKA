// Behaviour learnt from real architects' files: metres in a stacked
// multi-sheet DWG, legacy Arabic fonts, columns already drawn.
import { describe, expect, it } from "vitest";
import { decodeArabic, looksKeyCoded } from "./arabicText";
import { inferUnitScale, parseDxf } from "./dxfParser";
import { cropToSheet, findSheets } from "./sheets";
import { findArchColumns } from "./archColumns";
import { detectDoors, detectWalls, wallCandidateSegments } from "./walls";
import { proposeLayout } from "./layout";
import { designStructure, standardizeColumns } from "./design";
import { TEST_INPUTS as DEFAULT_INPUTS } from "./testInputs";
import type { Arc, ColumnDesign, Segment } from "./types";

describe("legacy Arabic fonts", () => {
  it("decodes key-coded Arabic titles", () => {
    expect(decodeArabic("lsr' HtrD gg],v Hglj:vv Hgs:kD")).toBe("مسقط افقي للدور المتكرر السكني");
    expect(decodeArabic("yvtm k,L")).toBe("غرفة نوم");
    expect(decodeArabic("plhL")).toBe("plhL"); // too short to be sure on its own…
    expect(decodeArabic("plhL", true)).toBe("حمام"); // …but fine when the file uses these fonts
  });
  it("leaves English and real Arabic alone", () => {
    expect(looksKeyCoded("north")).toBe(false);
    expect(decodeArabic("GROUND FLOOR PLAN")).toBe("GROUND FLOOR PLAN");
    expect(decodeArabic("مسقط أفقي")).toBe("مسقط أفقي");
  });
  it("fixes stray key codes inside Arabic and bar symbols", () => {
    expect(decodeArabic("Xسفل")).toBe("أسفل");
    expect(decodeArabic("5 %%c 10")).toBe("5 Φ 10");
  });
});

// A plan drawn in metres: 12 × 9 m box with door swings, repeated as 3 sheets
// stacked 20 m apart, with a column layer.
function stackedPlanDxf(): string {
  const ents: string[] = [];
  const line = (x1: number, y1: number, x2: number, y2: number, layer: string) =>
    ents.push(`0\nLINE\n8\n${layer}\n10\n${x1}\n20\n${y1}\n11\n${x2}\n21\n${y2}`);
  const rect = (x0: number, y0: number, x1: number, y1: number, layer: string) => {
    line(x0, y0, x1, y0, layer); line(x1, y0, x1, y1, layer); line(x1, y1, x0, y1, layer); line(x0, y1, x0, y0, layer);
  };
  for (let s = 0; s < 3; s++) {
    const oy = s * 20;
    // double-line walls 0.25 m: outer box and one middle wall
    rect(0, oy, 12, oy + 9, "WALL");
    rect(0.25, oy + 0.25, 11.75, oy + 8.75, "WALL");
    line(5.875, oy + 0.25, 5.875, oy + 8.75, "WALL");
    line(6.125, oy + 0.25, 6.125, oy + 8.75, "WALL");
    for (const [x, y] of [[2, 0.25], [8, 0.25], [6, 4]]) {
      ents.push(`0\nARC\n8\nDOOR\n10\n${x}\n20\n${oy + y}\n40\n0.9\n50\n0\n51\n90`);
    }
    // columns 0.3 × 0.6 at corners and middle
    for (const [x, y] of [[0, 0], [12, 0], [0, 9], [12, 9], [6, 0], [6, 9]]) {
      rect(x - 0.15, oy + y - 0.3, x + 0.15, oy + y + 0.3, "COL");
    }
    ents.push(`0\nTEXT\n8\nTEXT\n10\n4\n20\n${oy - 1.5}\n40\n0.4\n1\n${s === 1 ? "lsr' HtrD gg],v Hglj:vv" : "lsr' HtrD"}`);
  }
  return `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${ents.join("\n")}\n0\nENDSEC\n0\nEOF\n`;
}

describe("real-file reading", () => {
  const raw = parseDxf(stackedPlanDxf());

  it("finds metres from door swings even when the header says mm", () => {
    expect(raw.unitScale).toBe(1000);
    expect(raw.unitSource).toBe("content");
  });

  it("does not let fixture quarter-arcs outvote the doors", () => {
    const arcs: Arc[] = [
      ...Array.from({ length: 5 }, () => ({ c: { x: 0, y: 0 }, r: 0.9, start: 0, end: 90, layer: "DOOR" })),
      ...Array.from({ length: 2 }, () => ({ c: { x: 0, y: 0 }, r: 0.05, start: 0, end: 90, layer: "SAN" })),
    ];
    expect(inferUnitScale([] as Segment[], arcs)).toBe(1000);
  });

  it("splits stacked sheets and reads their titles", () => {
    const sheets = findSheets(raw);
    expect(sheets).toHaveLength(3);
    expect(sheets.map((s) => s.title)).toContain("مسقط افقي للدور المتكرر");
    expect(sheets.every((s) => s.plan)).toBe(true);
  });

  it("designs from the architect's columns on one sheet", () => {
    const sheet = findSheets(raw).find((s) => /المتكرر/.test(s.title))!;
    const d = cropToSheet(raw, sheet);
    const cols = findArchColumns(d);
    expect(cols).toHaveLength(6);
    expect(cols[0]).toMatchObject({ w: 300, h: 600 });
    const inputs = { ...DEFAULT_INPUTS, floors: 4 };
    const edges = wallCandidateSegments(d);
    const L = proposeLayout(detectWalls(d), detectDoors(d), inputs, { archColumns: cols, edges });
    expect(L.columns).toHaveLength(6);
    expect(L.columns.every((c) => c.arch)).toBe(true);
    // 6 m bays: the middle wall carries a beam, the slab panels stay one per bay
    expect(L.slabs).toHaveLength(2);
    const r = designStructure(L, inputs);
    expect(r.columns.every((c) => c.b >= 300 && c.t >= 600)).toBe(true);
  });
});

describe("column types", () => {
  it("merges sections into a few types, always rounding up", () => {
    const mk = (b: number, t: number): ColumnDesign => ({
      id: `${b}x${t}`, type: "", b, t, pu: 0, tribArea: 0,
      bars: { count: 4, dia: 16, label: "4Φ16", area: 804 }, ties: "", ok: true, notes: [],
    });
    const cols = [mk(250, 400), mk(250, 450), mk(250, 500), mk(300, 600), mk(300, 650), mk(300, 700), mk(350, 800), mk(400, 900)];
    const before = new Map(cols.map((c) => [c.id, c.b * c.t]));
    standardizeColumns(cols, 3);
    expect(new Set(cols.map((c) => c.type)).size).toBe(3);
    for (const c of cols) expect(c.b * c.t).toBeGreaterThanOrEqual(before.get(c.id)!);
  });
});
