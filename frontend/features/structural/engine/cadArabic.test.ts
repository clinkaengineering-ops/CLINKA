import { describe, expect, it } from "vitest";
import { cadEscape, layoutRtl, tokenize } from "./cadArabic";

// visual order, right to left
const order = (s: string) => layoutRtl(s, 3).runs.sort((a, b) => a.rightOffset - b.rightOffset).map((r) => r.text);

describe("Arabic text for AutoCAD", () => {
  it("keeps numbers whole and in place", () => {
    expect(order("سمك البلاطة 15 سم")).toEqual(["سمك", "البلاطة", "15", "سم"]);
    expect(order("عمارة سكنية — 16 دور")).toEqual(["عمارة", "سكنية", "—", "16", "دور"]);
  });

  it("keeps left-to-right stretches together", () => {
    expect(order("1. الخرسانة: fcu = 25 ن")).toEqual(["1.", "الخرسانة", ":", "fcu = 25", "ن"]);
    expect(order("الكانات Φ8 @ 200")).toEqual(["الكانات", "Φ8 @ 200"]);
  });

  it("mirrors brackets in Arabic", () => {
    expect(order("جدول الأعمدة (سم)")).toEqual(["جدول", "الأعمدة", ")", "سم", "("]);
  });

  it("places pieces without overlap, right to left", () => {
    const { runs, width } = layoutRtl("لبشة مسلحة سمك 140 سم", 3);
    const sorted = [...runs].sort((a, b) => a.rightOffset - b.rightOffset);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i].rightOffset).toBeGreaterThanOrEqual(sorted[i - 1].rightOffset + sorted[i - 1].width);
    }
    expect(width).toBeGreaterThan(0);
  });

  it("tokenizes and escapes", () => {
    expect(tokenize("5Φ10/m' كل").map((t) => t.kind)).toEqual(["ltr", "space", "ar"]);
    expect(cadEscape("مΦ1")).toBe("\\U+0645\\U+03A61");
  });
});
