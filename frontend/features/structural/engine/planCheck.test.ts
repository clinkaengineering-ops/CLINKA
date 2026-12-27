import { describe, expect, it } from "vitest";
import { blocksDesign, planDoubt } from "./planCheck";
import { barMarksIn, isBarMark, rebarMarks, STRUCTURAL_MARKS } from "./rebarMarks";
import { decodeArabic, fileUsesKeyCodedArabic } from "./arabicText";
import { detectDoors } from "./walls";
import { parseDxf } from "./dxfParser";
import { sampleVillaDxf } from "./sampleVilla";
import type { ParsedDrawing } from "./types";

const tx = (...s: string[]) => s.map((text) => ({ text }));

describe("is this really a floor plan?", () => {
  it("a plan with doors raises no doubt", () => {
    expect(planDoubt(tx("مسقط الدور الأرضي", "صالة الصلاة", "+0.30"), 6)).toBeNull();
  });

  it("a drawing titled elevation or section is not designed without a confirmation", () => {
    expect(planDoubt(tx("الواجهة الرئيسية للمسجد"), 0)).toBe("elevation");
    expect(planDoubt(tx("SECTION A-A", "+3.50"), 0)).toBe("elevation");
    // a plan sheet that only points at its section line is still a plan
    expect(planDoubt(tx("مسقط الدور المتكرر", "قطاع أ-أ"), 4)).toBeNull();
    // …and so is an untitled one, when its doors and its rooms' names say it is a floor
    expect(planDoubt(tx("قطاع أ-أ", "غرفة نوم", "مطبخ", "حمام"), 6)).toBeNull();
    expect(planDoubt(tx("قطاع أ-أ", "غرفة نوم", "مطبخ"), 0)).toBe("elevation");
  });

  it("level marks and no door swing: an elevation whose title cannot be read", () => {
    expect(planDoubt(tx("+3.50", "+7.00", "±0.00", "+12.40"), 0)).toBe("levels");
    // the same marks on a plan that has doors are floor levels
    expect(planDoubt(tx("+3.50", "+7.00", "±0.00"), 5)).toBeNull();
  });

  it("no door at all is only a notice", () => {
    expect(planDoubt(tx("غرفة"), 0)).toBe("no-doors");
  });
});

describe("a sheet that is not an architect's plan stops the design", () => {
  const bars = ["5Φ16", "7 T12", "Φ8@200", "6%%c12/m'", "3Φ12", "2Φ16", "4Φ18", "5Φ10/m", "6Φ12"];

  it("a reinforcement sheet: bar marks all over it, whatever its title says", () => {
    expect(planDoubt(tx("المسقط الأفقي للدور المتكرر", "غرفة", ...bars), 4)).toBe("reinforcement");
    expect(planDoubt(tx("سقف الدور المتكرر", ...bars), 0)).toBe("reinforcement");
    // a few marks on an architect's plan (a note in a corner) are not a reinforcement sheet
    expect(planDoubt(tx("مسقط الدور الأرضي", "صالة", "5Φ16", "Φ8@200"), 6)).toBeNull();
  });

  it("a structural layout: elements' marks or schedules, and not one room's name", () => {
    expect(planDoubt(tx("C1", "C2", "C3", "C4", "C5", "B1", "B2", "F1"), 3)).toBe("structural");
    expect(planDoubt(tx("جدول الأعمدة", "جدول الكمرات", "تسليح القواعد"), 2)).toBe("structural");
    // an architect's plan that shows its columns' marks still names its rooms
    expect(planDoubt(tx("C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8", "غرفة نوم", "مطبخ"), 5)).toBeNull();
  });

  it("nothing says floor plan — no door, no room's name: the engineer is asked", () => {
    expect(planDoubt(tx("1:50", "A", "B", "1", "2"), 0)).toBe("unknown");
    expect(planDoubt(tx(), 0)).toBe("unknown");
    // doors alone are enough for a plan whose rooms are not named
    expect(planDoubt(tx("1:50"), 4)).toBeNull();
  });

  it("P-157: marks, an attached file's name and «مخطط الطابق» do not stop a plan with its doors", () => {
    const marks = ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9"];
    expect(planDoubt(tx(...marks), 9)).toBeNull();
    expect(planDoubt(tx("PLOT LIMIT", "Xref X-COLUMN", "Xref X-COLUMN", "Xref X-COLUMN"), 49)).toBeNull();
    expect(planDoubt(tx("مخطط الطابق الأول", "واجهة", "صف"), 3)).toBeNull();
  });

  it("P-157: what is no plan is still stopped", () => {
    const marks = ["C1", "C2", "C3", "C4", "B1", "B2", "B3", "F1"];
    for (const doors of [0, 3, 5]) expect(planDoubt(tx(...marks), doors)).toBe("structural");
    // reinforcement words outweigh any arcs read as doors (a stair's details: 10 of them)
    expect(planDoubt(tx("اشاير سلم", "تسليح سفلي", "الكانات"), 10)).toBe("structural");
    expect(planDoubt(tx("Xref X-COLUMN", "Xref X-COLUMN", "Xref X-COLUMN"), 2)).toBe("structural");
    expect(planDoubt(tx("مخطط الواجهة"), 3)).toBe("elevation");
  });

  it("P-158: a few doors with no room named and no title that says plan: the engineer is asked", () => {
    expect(planDoubt(tx(), 2)).toBe("unknown");
    expect(planDoubt(tx("3.36", "3.52"), 3)).toBe("unknown");
    // what does say it is a plan
    expect(planDoubt(tx("المسقط الأفقي للبدروم"), 1)).toBeNull();
    expect(planDoubt(tx(), 2, "مسقط افقي للبدروم الأول")).toBeNull();
    expect(planDoubt(tx("PLOT LIMIT"), 3)).toBeNull();
    expect(planDoubt(tx("غرفة نوم"), 1)).toBeNull();
  });

  it("P-158: a stair's sheet of details is no floor plan for the word «مسقط» on it", () => {
    expect(planDoubt(tx("مسقط افقي في السلم ) دور متكرر", "مسقط راسي"), 3)).toBe("elevation");
    expect(planDoubt(tx("مسقط أفقي للدور المتكرر", "مسقط افقي في السلم", "مسقط راسي"), 3)).toBeNull();
  });

  it("P-159: a circle drawn in pieces, crossed by lines, is no door; a door that swings both ways is", () => {
    const arc = (start: number, r = 550) => `0\nARC\n8\nwin\n10\n0\n20\n0\n40\n${r}\n50\n${start}\n51\n${start + 90}\n`;
    const line = (x: number, y: number) => `0\nLINE\n8\nwin\n10\n0\n20\n0\n11\n${x}\n21\n${y}\n`;
    const read = (...parts: string[]) => detectDoors(parseDxf(`0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${parts.join("")}0\nLINE\n8\nw\n10\n-3000\n20\n-3000\n11\n9000\n21\n-3000\n0\nENDSEC\n0\nEOF`)).length;
    const leaves = [line(550, 0), line(0, 550), line(-550, 0), line(0, -550)];
    expect(read(...leaves, arc(0), arc(90), arc(180), arc(270))).toBe(0);
    expect(read(...leaves, arc(0), arc(270))).toBe(2);
    expect(read(line(550, 0), arc(0), arc(0, 590))).toBe(2);
  });
  it("every doubt but the missing doors must be answered before designing", () => {
    for (const d of ["reinforcement", "structural", "elevation", "levels", "unknown"] as const) expect(blocksDesign(d)).toBe(true);
    expect(blocksDesign("no-doors")).toBe(false);
    expect(blocksDesign(null)).toBe(false);
  });

  it("the sample villa is a plan", () => {
    const d = parseDxf(sampleVillaDxf());
    const kc = fileUsesKeyCodedArabic(d.texts);
    expect(planDoubt(d.texts.map((x) => ({ text: decodeArabic(x.text, kc) })), detectDoors(d).length)).toBeNull();
  });
});

describe("bar marks", () => {
  it("the usual ways of writing them", () => {
    for (const s of ["5Φ16", "7 T12", "Φ8@200", "6%%c12/m'", "3 Y 10", "5 # 13", "8 Ø 22", "\\U+00D810/m"]) expect(isBarMark(s), s).toBe(true);
    for (const s of ["غرفة نوم", "3.50", "1:50", "A", "25x60", "+3.20"]) expect(isBarMark(s), s).toBe(false);
    expect(barMarksIn(["5Φ16", "غرفة", "Φ8@200"])).toBe(2);
  });

  it("the old Arabic fonts type the diameter sign as è: read after the font is decoded", () => {
    // texts as they stand in real reinforcement files drawn with a key-coded Arabic font
    const raw = [") 7  ( :hkhJ{ldU HBul]M tD {ldU HB],Hv iD  6    è    10   \\  L 0", "hglsr' hgHtrd", "]fgdm hgjsgdp", "6   è    16", "3   è    12", "2   è    16", "2   è    18", "28    è    18", "16è12", "16è10", "5   è    10   \\  L", "7    è    10   \\   L"];
    const d = { texts: raw.map((text) => ({ text, at: { x: 0, y: 0 } })) } as unknown as ParsedDrawing;
    expect(fileUsesKeyCodedArabic(d.texts)).toBe(true);
    expect(rebarMarks(d)).toBeGreaterThanOrEqual(STRUCTURAL_MARKS);
  });

  it("a Latin file's è is not a diameter sign", () => {
    const d = { texts: ["3 è 12", "Rez-de-chaussée", "1er étage", "2 è 16"].map((text) => ({ text, at: { x: 0, y: 0 } })) } as unknown as ParsedDrawing;
    expect(rebarMarks(d)).toBe(0);
  });
});
