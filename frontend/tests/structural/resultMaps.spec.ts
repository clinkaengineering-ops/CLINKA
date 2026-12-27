// The result maps on the 3-D analysis window: a floor's slabs, a point read on them, a slab found by its name, and the raft.
import { expect, test, type Page } from "@playwright/test";
import { sampleVillaDxf } from "../../features/structural/engine/sampleVilla";

const button = (page: Page, name: string | RegExp) => page.locator("main").getByRole("button", { name }).first();

test("the slabs' and the raft's maps are shown, read at a point, and never kept from another load", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ar/structural");
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("input[type=file]").first().setInputFiles({ name: "e2e-maps.dxf", mimeType: "application/dxf", buffer: Buffer.from(sampleVillaDxf(), "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });
  for (const answer of [/^الأكواد المصرية/, "فيلا", "25 ن/مم²", "عالي المقاومة 36/52", "رملية / حصوية", /^منطقة 3/, /^C رمل/, /^ضواحي وقرى/, /^هذه الأرقام صحيحة/]) await button(page, answer).click();
  await button(page, "اقترح التصميم").click();
  await expect(page.locator("main").getByText(/ملاحظات للمراجعة|بوابات الجودة/).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[role="status"].fixed')).toHaveCount(0, { timeout: 30_000 });

  // a raft, asked for
  await page.getByRole("tab", { name: "الأساسات والعناصر الخاصة" }).click();
  await button(page, /^لبشة/).click();
  await page.waitForTimeout(1500);
  await page.getByRole("tab", { name: "العرض ثلاثي الأبعاد" }).click();
  await page.getByRole("button", { name: "عرض المبنى ثلاثي الأبعاد" }).last().click();

  await button(page, "خريطة البلاطات").click();
  const said = page.getByText(/مجموع ردود الأفعال ÷ الحمل = 1\.000/), canvas = page.locator("main canvas").last(), explorer = page.getByRole("navigation", { name: "عناصر النموذج" });
  await expect(said).toBeVisible();
  const range = async () => (await said.textContent())!;
  const uls = await range();
  await page.getByLabel("حالة التحميل").selectOption("DEAD");
  await expect.poll(range).not.toBe(uls);
  // an earthquake is no load of a slab
  await expect(page.getByLabel("حالة التحميل").locator("option")).toHaveCount(4);

  await explorer.getByText(/^البلاطات/).click();
  await explorer.getByRole("button").first().click();
  await expect(explorer.locator('[aria-pressed="true"]')).toHaveCount(1);
  // a point read: somewhere on the floor (its middle may be a stair or a void)
  const point = page.getByTestId("map-point"), box = (await canvas.boundingBox())!;
  for (const [x, y] of [[0.5, 0.5], [0.42, 0.4], [0.58, 0.62], [0.45, 0.7]]) { if (await point.isVisible()) break; await canvas.click({ position: { x: box.width * x, y: box.height * y } }); }
  await expect(point).toContainText("العزم Mx");
  await expect(point).toContainText("حديد علوي");
  await page.screenshot({ path: "test-results/maps-slab.png", fullPage: false });
  await canvas.screenshot({ path: "test-results/maps-slab-canvas.png" });

  await button(page, "خريطة اللبشة").click();
  await page.getByLabel("النتيجة المعروضة").selectOption("q");
  await expect(page.getByText(/^ضغط التربة/).first()).toBeAttached();
  await expect(page.getByText(/والإزاحة ليست هبوط التربة/)).toBeVisible();
  const mid = await page.getByText(/مجموع ردود الأفعال/).textContent();
  await page.getByLabel("جساءة التربة").selectOption("2");
  await expect.poll(() => page.getByText(/مجموع ردود الأفعال/).textContent()).not.toBe(mid);
  await canvas.screenshot({ path: "test-results/maps-raft-canvas.png" });

  await page.getByLabel('النتيجة المعروضة').selectOption('mx');
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/maps-raft-dark.png' });

  // back to the members: the map goes
  await button(page, "العناصر").click();
  await expect(page.getByText(/مجموع ردود الأفعال/)).toHaveCount(0);
  expect(errors).toEqual([]);
});
