import {
  assertNoContactInfo,
  containsContactInfo,
  redactContactInfo,
  scanMessageContent,
} from "./content.scanner";

describe("containsContactInfo", () => {
  it.each([
    "كلمني 01012345678",
    "010 1234 5678",
    "010-1234-5678",
    "٠١٠١٢٣٤٥٦٧٨",
    "رقمي ٠١٠ ١٢٣ ٤٥٦٧٨",
    "0 1 0 1 2 3 4 5 6 7 8",
    "+966 55 123 4567",
    "0551234567",
    "me@example.com",
    "https://wa.me/201012345678",
    "www.mysite.net",
    "تابعني @eng_ahmed",
    "ابعتلي على الواتس",
    "telegram please",
  ])("flags %s", (text) => {
    expect(containsContactInfo(text)).toBe(true);
  });

  it.each([
    "فيلا سكنية على أرض 17*20 دورين",
    "مساحة الأرض 420 م² والمساحة البنائية 310 م²",
    "السعر 10000 دولار والمدة 15 يوم",
    "Duration: 10 - 15 days, revisions included",
    "ETABS, SAFE, SAP2000, Revit",
    "موعد التسليم 05/12/2026 10 صباحاً",
    "بداية 01/05/2026 - 1500 جنيه",
    "الدفعة 1.500.000 جنيه",
    "التسليم يوم 05/12 الساعة 10:30",
    "خبرة 20 سنة في التصميم الإنشائي",
    "",
  ])("does not flag %s", (text) => {
    expect(containsContactInfo(text)).toBe(false);
  });
});

describe("scanMessageContent", () => {
  it("keeps the flag shape used by messages", () => {
    expect(scanMessageContent("01012345678").flagged).toBe(true);
    expect(scanMessageContent("hello").flagged).toBe(false);
  });
});

describe("assertNoContactInfo", () => {
  it("throws a 400 when any field has contact info", () => {
    expect(() =>
      assertNoContactInfo({ description: "ok", duration: "كلمني 01012345678" }),
    ).toThrow(expect.objectContaining({ statusCode: 400 }));
  });

  it("passes clean or empty fields", () => {
    expect(() =>
      assertNoContactInfo({ description: "تصميم إنشائي كامل", duration: undefined }),
    ).not.toThrow();
  });
});

describe("redactContactInfo", () => {
  it("hides phones, emails and links but keeps the rest", () => {
    const out = redactContactInfo(
      "مهندس إنشائي خبرة 20 سنة، أرض 420 م². كلمني 010 1234 5678 أو me@x.com أو https://x.com/me",
    );
    expect(out).toContain("خبرة 20 سنة");
    expect(out).toContain("420 م²");
    expect(out).not.toMatch(/1234/);
    expect(out).not.toContain("me@x.com");
    expect(out).not.toContain("https://");
  });

  it("returns null/undefined unchanged", () => {
    expect(redactContactInfo(null)).toBeNull();
    expect(redactContactInfo(undefined)).toBeUndefined();
  });
});
