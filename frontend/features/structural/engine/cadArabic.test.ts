import { describe, expect, it } from "vitest";
import { arabicDigits, cadEscape, layoutLine, layoutRtl, tokenize } from "./cadArabic";
import { arAxis, arLabel } from "./drawings";

// visual order, right to left
const order = (s: string, dir: "rtl" | "ltr" = "rtl") =>
  layoutLine(s, 3, dir).runs.sort((a, b) => a.rightOffset - b.rightOffset).map((r) => r.text);

describe("Arabic text for AutoCAD", () => {
  it("keeps numbers whole and in place", () => {
    expect(order("سمك البلاطة 15 سم")).toEqual(["سمك", "البلاطة", "15", "سم"]);
    expect(order("عمارة سكنية — 16 دور")).toEqual(["عمارة", "سكنية", "—", "16", "دور"]);
    expect(order("سمك ١٥ سم")).toEqual(["سمك", "١٥", "سم"]);
  });

  it("keeps left-to-right stretches in their own order inside an Arabic line", () => {
    // right to left: الكانات, then the stretch "Φ8 @ 200" whose tokens read left to right
    expect(order("الكانات Φ8 @ 200")).toEqual(["الكانات", "200", "@", "8", "Φ"]);
    expect(order("لوحة 1:75")).toEqual(["لوحة", "75", ":", "1"]);
  });

  it("writes engineering labels left to right", () => {
    // right to left on paper = reversed reading order
    expect(order("ك٢ (٢٥×٧٠)", "ltr")).toEqual([")", "٧٠", "×", "٢٥", "(", "٢", "ك"]);
    expect(order("٥Φ١٠/م", "ltr")).toEqual(["م", "/", "١٠", "Φ", "٥"]);
  });

  it("mirrors brackets in Arabic sentences", () => {
    expect(order("جدول الأعمدة (سم)")).toEqual(["جدول", "الأعمدة", ")", "سم", "("]);
  });

  it("places pieces without overlap", () => {
    const { runs } = layoutRtl("لبشة مسلحة سمك 140 سم", 3);
    const sorted = [...runs].sort((a, b) => a.rightOffset - b.rightOffset);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i].rightOffset).toBeGreaterThanOrEqual(sorted[i - 1].rightOffset + sorted[i - 1].width - 1e-9);
    }
  });

  it("tokenizes, converts digits and escapes", () => {
    expect(tokenize("5Φ10/م").map((t) => t.kind)).toEqual(["num", "lat", "num", "neutral", "ar"]);
    expect(arabicDigits("3.75 و 1:75")).toBe("٣٫٧٥ و ١:٧٥");
    expect(arabicDigits("B12 S-01 ECP")).toBe("B12 S-01 ECP");
    expect(cadEscape("مΦ1")).toBe("\\U+0645\\U+03A61");
  });

  it("names axes and members in formal Arabic (ج = جسر)", () => {
    expect(["A", "B", "E", "Q"].map(arAxis)).toEqual(["أ", "ب", "هـ", "ف"]);
    expect(arLabel("B2 (25×70)")).toBe("ج2 (25×70)");
    expect(arLabel("C3")).toBe("ع3");
    expect(arLabel("5Φ10/m'")).toBe("5Φ10/م");
    expect(arLabel("8Φ16 (2 layers)")).toBe("8Φ16 (صفين)");
    expect(arLabel("8Φ10/m' L=2.71")).toBe("8Φ10/م ط=2.71");
  });
});
