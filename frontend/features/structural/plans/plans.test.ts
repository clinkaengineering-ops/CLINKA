import { describe, expect, it } from "vitest";
import { PLANS, amountDue, monthlyShown, projectKeyOf, projectKeyOfFile } from "./plans";

const plan = (id: string) => PLANS.find((p) => p.id === id)!;

describe("structural plans", () => {
  it("has the owner's prices and quotas, Pro marked popular", () => {
    expect(PLANS.map((p) => [p.id, p.monthlyUsd, p.projects])).toEqual([
      ["FREE", 0, 3],
      ["BASIC", 20, 10],
      ["PRO", 49, 30],
      ["OFFICE", 129, 100],
    ]);
    expect(PLANS.filter((p) => p.popular).map((p) => p.id)).toEqual(["PRO"]);
  });

  it("yearly is 20% off; a promo code applies on top", () => {
    expect(monthlyShown(plan("PRO"), "YEARLY")).toBe(39.2);
    expect(amountDue(plan("PRO"), "YEARLY")).toBe(470.4);
    expect(amountDue(plan("BASIC"), "MONTHLY", 25)).toBe(15);
  });

  it("the whole file is one project, whichever floor of it is designed", () => {
    const whole = { segments: new Array(1200), bounds: { min: { x: 0, y: 0 }, max: { x: 80000, y: 30000 } } };
    expect(projectKeyOfFile("Tower.DWG", whole)).toBe("tower.dwg|f1200|2400");
    expect(projectKeyOfFile("tower.dwg", { ...whole })).toBe(projectKeyOfFile("Tower.DWG", whole));
    expect(projectKeyOfFile("tower.dwg", { ...whole, segments: new Array(900) })).not.toBe(projectKeyOfFile("tower.dwg", whole));
  });

  it("the project key is stable for the same building and differs for another", () => {
    const walls = [
      { a: { x: 0, y: 0 }, b: { x: 10000, y: 0 } },
      { a: { x: 0, y: 0 }, b: { x: 0, y: 12000 } },
    ];
    expect(projectKeyOf("Villa.DXF", walls)).toBe("villa.dxf|2|120");
    expect(projectKeyOf("Villa.DXF", walls)).toBe(projectKeyOf("villa.dxf", [...walls]));
    expect(projectKeyOf("villa.dxf", walls.slice(0, 1))).not.toBe(projectKeyOf("villa.dxf", walls));
  });
});
