// The floor systems compared on the page: made when asked, shown side by side, and applied only by a click.
import { expect, test, type Page } from "@playwright/test";
import { sampleVillaDxf } from "../../features/structural/engine/sampleVilla";

const button = (page: Page, name: string | RegExp) => page.locator("main").getByRole("button", { name }).first();

test.use({ actionTimeout: 20_000 });

test("P-302: every system is designed for this building, and the design changes only when one is chosen", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ar/structural");
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("input[type=file]").first().setInputFiles({ name: "e2e-compare.dxf", mimeType: "application/dxf", buffer: Buffer.from(sampleVillaDxf(), "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });
  for (const answer of [/^الأكواد المصرية/, "فيلا", "25 ن/مم²", "عالي المقاومة 36/52", "رملية / حصوية", /^منطقة 3/, /^C رمل/, /^ضواحي وقرى/, /^هذه الأرقام صحيحة/]) await button(page, answer).click();
  await button(page, "اقترح التصميم").click();
  const card = page.getByTestId("system-compare");
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card.locator("table")).toHaveCount(0); // nothing is made unasked
  // the building's own concrete, as the head of the result says it
  const own = async () => ((await page.locator("main").innerText()).match(/خرسانة[^\d]*([\d.,]+)/) ?? [])[1];
  const before = await own();
  expect(before).toBeTruthy();

  await card.getByRole("button", { name: "قارن الأنظمة" }).click();
  await expect(card.getByTestId("cmp-verdict")).toBeVisible({ timeout: 180_000 });
  for (const s of ["auto", "solid", "hourdi", "hidden", "flat"]) await expect(card.getByTestId(`cmp-${s}`)).toBeVisible();
  await card.screenshot({ path: "test-results/system-compare.png" });
  // the system in use needs, in the table, what the page's own design needs
  await expect(card.getByTestId("cmp-solid")).toContainText("النظام الحالي");
  expect(await own()).toBe(before);
  expect(Number((await card.getByTestId("cmp-solid").locator("td").nth(1).innerText()).replace(/,/g, ""))).toBeCloseTo(Number(before!.replace(/,/g, "")), 1);

  // chosen: the building is designed with it, and the comparison stays
  await card.getByTestId("cmp-hidden").getByRole("button", { name: "استخدمه" }).click();
  await expect(card.getByTestId("cmp-hidden")).toContainText("النظام الحالي", { timeout: 60_000 });
  await expect.poll(own, { timeout: 60_000 }).not.toBe(before);
  expect(errors).toEqual([]);
});
