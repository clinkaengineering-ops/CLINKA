// The building as concrete, in 3D: the foundations are seen and clicked from below, it is cut level, and measured.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { sampleVillaDxf } from "../../features/structural/engine/sampleVilla";

const button = (page: Page, name: string | RegExp) => page.locator("main").getByRole("button", { name }).first();

test.use({ actionTimeout: 20_000 });

/** clicks about the middle of the view until an element answers */
async function clickUntil(canvas: Locator, seen: Locator) {
  const box = (await canvas.boundingBox())!;
  for (const [x, y] of [[0.5, 0.5], [0.45, 0.45], [0.55, 0.55], [0.4, 0.55], [0.6, 0.45], [0.5, 0.4], [0.5, 0.6], [0.35, 0.5], [0.65, 0.5]]) {
    await canvas.click({ position: { x: box.width * x, y: box.height * y } });
    // (the answer is drawn a moment after the click)
    if (await seen.waitFor({ state: "visible", timeout: 800 }).then(() => true, () => false)) return;
  }
}

test("P-278: the foundations are seen from below and say what they are; the building is cut level and measured", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ar/structural");
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("input[type=file]").first().setInputFiles({ name: "e2e-c3d.dxf", mimeType: "application/dxf", buffer: Buffer.from(sampleVillaDxf(), "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });
  for (const answer of [/^الأكواد المصرية/, "فيلا", "25 ن/مم²", "عالي المقاومة 36/52", "رملية / حصوية", /^منطقة 3/, /^C رمل/, /^ضواحي وقرى/, /^هذه الأرقام صحيحة/]) await button(page, answer).click();
  await button(page, "اقترح التصميم").click();
  await expect(page.locator("main").getByText(/ملاحظات للمراجعة|بوابات الجودة/).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[role="status"].fixed')).toHaveCount(0, { timeout: 30_000 });

  await page.getByRole("tab", { name: "العرض ثلاثي الأبعاد" }).click();
  await button(page, "اعرض المبنى بالخرسانة").click();
  const kinds = page.getByRole("group", { name: "العناصر المعروضة" }), views = page.getByRole("group", { name: "اتجاه النظر" });
  await expect(kinds).toBeVisible({ timeout: 30_000 });
  const canvas = kinds.locator("xpath=following::canvas[1]"), info = page.getByTestId("c3d-info");
  await expect(canvas).toBeVisible();
  await canvas.screenshot({ path: "test-results/c3d-whole.png" });

  // the foundations alone, looked at from under them: what is clicked is a footing or a tie beam between two
  await kinds.getByRole("button", { name: "الأساسات فقط" }).click();
  await views.getByRole("button", { name: "من أسفل" }).click();
  await page.waitForTimeout(600);
  await canvas.screenshot({ path: "test-results/c3d-foundations-below.png" });
  await clickUntil(canvas, info);
  await expect(info).toContainText("الأساسات");
  await expect(info).toContainText(/F\d|TB\d|raft/);
  await kinds.getByRole("button", { name: "الأساسات فقط" }).click();

  // a level cut, and the parallel view
  await views.getByRole("button", { name: "مجسّم" }).click();
  await page.getByRole("combobox").filter({ has: page.locator("option", { hasText: "أفقي" }) }).selectOption("Z");
  await views.getByRole("button", { name: "عرض متعامد" }).click();
  await page.waitForTimeout(600);
  await canvas.screenshot({ path: "test-results/c3d-cut-level.png" });
  await page.getByRole("combobox").filter({ has: page.locator("option", { hasText: "أفقي" }) }).selectOption("none");

  // a distance between two points clicked
  const measure = page.getByTestId("c3d-measure");
  await button(page, "قياس").click();
  await expect(measure).toContainText("اضغط على نقطتين");
  const box = (await canvas.boundingBox())!;
  for (const [x, y] of [[0.4, 0.5], [0.6, 0.5], [0.45, 0.6], [0.55, 0.4], [0.5, 0.55], [0.5, 0.45]]) {
    if (await measure.getByText(/المسافة \d/).isVisible()) break;
    await canvas.click({ position: { x: box.width * x, y: box.height * y } });
    await page.waitForTimeout(300);
  }
  await expect(measure).toContainText(/المسافة \d+\.\d\d م/);
  await canvas.screenshot({ path: "test-results/c3d-measure.png" });
  expect(errors).toEqual([]);
});
