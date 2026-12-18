import { describe, expect, it } from "vitest";
import { decodeArabic, looksKeyCoded } from "./arabicText";

// Real strings from the dataset drawings (key-coded Arabic SHX fonts).
describe("old Arabic CAD fonts", () => {
  it.each([
    ["lsr' HtrD", "مسقط افقي"],
    ["[}<G klh~{ <jsgdP Hg;lVHJ", "جدول نماذج وتسليح الكمرات"],
    ["pl\\\\\\\\\\\\}D Hg[\\\\<I\\\\\\\\\\\\VD", "حمدي الجوهري"],
    ["l\\\\V;\\\\\\>", "مركز"],
  ])("%s → %s", (raw, arabic) => {
    expect(looksKeyCoded(raw.replace(/\\{2,}/g, ""))).toBe(true);
    expect(decodeArabic(raw)).toBe(arabic);
  });

  it("letters-only words are decoded when the file uses these fonts", () => {
    // %%230 / %%231 are the font's codes for لإ / ئ
    expect(decodeArabic("H%%230ka\\\\\\\\h%%231d\\\\m", true)).toBe("الإنشائية");
  });

  it("decodes %%146 (لأ) and %%230 (ف) inside Arabic titles", () => {
    expect(decodeArabic("المسقط ا%%146فقي للدور ا%%146رضي")).toBe("المسقط الأفقي للدور الأرضي");
    expect(decodeArabic("تسليح سق%%230 الدور المتكرر")).toBe("تسليح سقف الدور المتكرر");
  });

  it("leaves English text alone", () => {
    expect(decodeArabic("TYPICAL FLOOR PLAN")).toBe("TYPICAL FLOOR PLAN");
    expect(decodeArabic("Column C1 to the axis")).toBe("Column C1 to the axis");
  });
});
