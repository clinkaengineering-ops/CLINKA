import { describe, expect, it } from "vitest";
import { combineDrawings, fileTitle } from "./multiFile";
import { cropToSheet } from "./sheets";
import { pickGroundFloor, pickTypicalFloor } from "./typicalFloor";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";

describe("several files for one building", () => {
  // a plan big enough to count as a floor (20+ walls): three villas side by side
  const one = parseDxf(sampleVillaDxf());
  const villa = combineDrawings([1, 2, 3].map((i) => ({ title: `v${i}`, drawing: one }))).drawing;
  const { drawing, sheets } = combineDrawings([
    { title: fileTitle("الدور الأرضي-استاذ وليد.pdf"), drawing: villa },
    { title: fileTitle("الدور المتكرر-استاذ وليد.pdf"), drawing: villa },
  ]);

  it("one sheet per file, titled by the file name, side by side without overlap", () => {
    expect(sheets.map((s) => s.title)).toEqual(["الدور الأرضي استاذ وليد", "الدور المتكرر استاذ وليد"]);
    expect(sheets[1].min.x).toBeGreaterThan(sheets[0].max.x);
    expect(drawing.segments.length).toBe(2 * villa.segments.length);
  });

  it("each sheet crops back to its own file", () => {
    const back = cropToSheet(drawing, sheets[1]);
    expect(back.segments.length).toBe(villa.segments.length);
  });

  it("the typical floor and the ground floor are found by their names", () => {
    const typ = pickTypicalFloor(drawing, sheets);
    expect(typ?.sheet.title).toContain("المتكرر");
    expect(pickGroundFloor(drawing, sheets, typ?.sheet)?.title).toContain("الأرضي");
  });
});
