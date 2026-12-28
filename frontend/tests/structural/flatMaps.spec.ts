// A flat slab floor on the 3-D analysis window: its maps, the strips' moments beside their steel, its deflection and punching.
import { expect, test, type Page } from "@playwright/test";
import { sampleVillaDxf } from "../../features/structural/engine/sampleVilla";

const button = (page: Page, name: string | RegExp) => page.locator("main").getByRole("button", { name }).first();

test.use({ actionTimeout: 20_000 });

test("a flat floor has its maps, its strips, its deflection and its punching", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ar/structural");
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("input[type=file]").first().setInputFiles({ name: "e2e-flat.dxf", mimeType: "application/dxf", buffer: Buffer.from(sampleVillaDxf(), "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });
  for (const answer of [/^الأكواد المصرية/, "فيلا", /^فلات سلاب/, "25 ن/مم²", "عالي المقاومة 36/52", "رملية / حصوية", /^منطقة 3/, /^C رمل/, /^ضواحي وقرى/, /^هذه الأرقام صحيحة/]) await button(page, answer).click();
  await button(page, "اقترح التصميم").click();
  await expect(page.locator("main").getByText(/ملاحظات للمراجعة|بوابات الجودة/).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[role="status"].fixed')).toHaveCount(0, { timeout: 30_000 });

  await page.getByRole("tab", { name: "العرض ثلاثي الأبعاد" }).click();
  await page.getByRole("button", { name: "عرض المبنى ثلاثي الأبعاد" }).last().click();

  await button(page, "خريطة البلاطات").click();
  const strips = page.getByTestId("flat-strips"), canvas = page.locator("main canvas").last();
  await expect(page.getByText(/مجموع ردود الأفعال ÷ الحمل = 1\.000/)).toBeVisible({ timeout: 30_000 });
  await expect(strips.locator("tbody tr").first()).toContainText("Φ");
  await expect(strips.getByText("راجعها")).toHaveCount(0);
  await canvas.screenshot({ path: "test-results/flat-mx.png" });
  await page.getByLabel("النتيجة المعروضة").selectOption("w");
  await canvas.screenshot({ path: "test-results/flat-w.png" });
  await page.getByTestId("flat-deflection").locator("summary").click();
  await expect(page.getByTestId("flat-deflection").locator("tbody tr").first()).toBeVisible();
  await page.getByTestId("flat-punching").locator("summary").click();
  await expect(page.getByTestId("flat-punching").locator("tbody tr").first()).toContainText("%");
  await page.screenshot({ path: "test-results/flat-page.png", fullPage: true });

  // another load: other moments, and no share of the steel (which is for the ultimate loads)
  const first = await strips.locator("tbody").textContent();
  await page.getByLabel("حالة التحميل").selectOption("DEAD");
  await expect.poll(() => strips.locator("tbody").textContent()).not.toBe(first);
  await expect(strips.locator("thead th")).toHaveCount(6);

  await button(page, "العناصر").click();
  await expect(strips).toHaveCount(0);
  expect(errors).toEqual([]);
});
