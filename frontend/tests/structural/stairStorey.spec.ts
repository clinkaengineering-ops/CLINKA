// The steps drawn do not suit the storey's height: it is said beside the question, and one click puts the height right.
import { expect, test, type Page } from "@playwright/test";
import { sampleVillaDxf } from "../../features/structural/engine/sampleVilla";

const button = (page: Page, name: string | RegExp) => page.locator("main").getByRole("button", { name }).first();
const line = (x1: number, y1: number, x2: number, y2: number) => `0\nLINE\n8\nA-STAIR\n10\n${x1}\n20\n${y1}\n30\n0\n11\n${x2}\n21\n${y2}\n31\n0\n`;

/** the sample villa with a stair of two flights in its left room, eleven lines each: 24 risers */
function villaWithStair(): string {
  let steps = "";
  for (let k = 0; k < 11; k++) for (const x of [1000, 2350]) steps += line(x, 1500 + k * 280, x + 1250, 1500 + k * 280);
  return sampleVillaDxf().replace("2\nENTITIES\n", `2\nENTITIES\n${steps}`);
}

test("P-176: the height that suits the steps is offered on the page, and used only when it is clicked", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ar/structural");
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("input[type=file]").first().setInputFiles({ name: "e2e-stair.dxf", mimeType: "application/dxf", buffer: Buffer.from(villaWithStair(), "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });

  const said = page.getByText(/الدرج المرسوم 24 قائمة/).first(), height = page.locator("#q-floorHeight input").nth(1);
  await expect(said).toBeVisible();
  await expect(height).toHaveValue("3");
  await button(page, "استخدم 3.80 م").click();
  await expect(height).toHaveValue("3.8");
  await expect(said).toBeHidden();
  expect(errors).toEqual([]);
});
