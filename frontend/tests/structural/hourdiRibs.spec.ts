// A hourdi floor's ribs on the 3-D analysis window: their moment and shear, each panel's forces beside its bars.
import { expect, test, type Page } from "@playwright/test";
import { sampleVillaDxf } from "../../features/structural/engine/sampleVilla";

const button = (page: Page, name: string | RegExp) => page.locator("main").getByRole("button", { name }).first();

test.use({ actionTimeout: 20_000 });

test("a hourdi floor's ribs are shown with their forces and bars, for the load chosen", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ar/structural");
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("input[type=file]").first().setInputFiles({ name: "e2e-ribs.dxf", mimeType: "application/dxf", buffer: Buffer.from(sampleVillaDxf(), "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });
  for (const answer of [/^الأكواد المصرية/, "فيلا", /^هوردي \(أعصاب\)/, "25 ن/مم²", "عالي المقاومة 36/52", "رملية / حصوية", /^منطقة 3/, /^C رمل/, /^ضواحي وقرى/, /^هذه الأرقام صحيحة/]) await button(page, answer).click();
  await button(page, "اقترح التصميم").click();
  await expect(page.locator("main").getByText(/ملاحظات للمراجعة|بوابات الجودة/).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[role="status"].fixed')).toHaveCount(0, { timeout: 30_000 });

  await page.getByRole("tab", { name: "العرض ثلاثي الأبعاد" }).click();
  await page.getByRole("button", { name: "عرض المبنى ثلاثي الأبعاد" }).last().click();

  await button(page, "أعصاب الهوردي").click();
  const said = page.getByText(/مجموع ردود الأفعال ÷ الحمل = 1\.000/), table = page.getByTestId("rib-table"), canvas = page.locator("main canvas").last();
  await expect(said).toBeVisible();
  await expect(table.locator("tbody tr").first()).toContainText("Φ");
  await expect(table.locator("thead th")).toHaveCount(9);
  await canvas.screenshot({ path: "test-results/ribs-moment.png" });
  await page.getByLabel("النتيجة المعروضة").selectOption("V");
  await canvas.screenshot({ path: "test-results/ribs-shear.png" });
  await page.screenshot({ path: "test-results/ribs-page.png" });

  // another load: other forces, and no share of the strength (which is for the ultimate loads); no earthquake on a rib
  const first = await table.locator("tbody").textContent();
  await page.getByLabel("حالة التحميل").selectOption("DEAD");
  await expect.poll(() => table.locator("tbody").textContent()).not.toBe(first);
  await expect(table.locator("thead th")).toHaveCount(8);
  await expect(page.getByLabel("حالة التحميل").locator("option")).toHaveCount(4);

  await button(page, "العناصر").click();
  await expect(table).toHaveCount(0);
  expect(errors).toEqual([]);
});
