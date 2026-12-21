import { describe, expect, it } from "vitest";
import { planDoubt } from "./planCheck";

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
