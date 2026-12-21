import { describe, expect, it } from "vitest";
import { PLANS, amountDue, monthlyShown, projectKeyOf } from "./plans";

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
