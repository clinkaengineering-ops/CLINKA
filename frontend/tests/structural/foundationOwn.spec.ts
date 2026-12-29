// The engineer's own raft thickness on the page: the raft becomes that thick, and the design gets another name.
import { expect, test, type Page } from "@playwright/test";
import { sampleVillaDxf } from "../../features/structural/engine/sampleVilla";

const button = (page: Page, name: string | RegExp) => page.locator("main").getByRole("button", { name }).first();

test.use({ actionTimeout: 20_000 });

test("P-280: a raft made thicker by the engineer is designed again, and the design's revision is another", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ar/structural");
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("input[type=file]").first().setInputFiles({ name: "e2e-own.dxf", mimeType: "application/dxf", buffer: Buffer.from(sampleVillaDxf(), "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });
  for (const answer of [/^الأكواد المصرية/, "فيلا", "25 ن/مم²", "عالي المقاومة 36/52", "رملية / حصوية", /^منطقة 3/, /^C رمل/, /^ضواحي وقرى/, /^هذه الأرقام صحيحة/]) await button(page, answer).click();
  await button(page, "اقترح التصميم").click();
  await expect(page.locator("main").getByText(/ملاحظات للمراجعة|بوابات الجودة/).first()).toBeVisible({ timeout: 60_000 });
  const settled = () => expect(page.locator('[role="status"].fixed')).toHaveCount(0, { timeout: 40_000 });
  await settled();

  // the project's thirteen steps on the quality tab: sheets made, a review asked for, construction never approved
  await page.getByRole("tab", { name: "الجودة" }).click();
  const steps = page.getByTestId("milestones");
  await expect(steps.locator("li")).toHaveCount(13, { timeout: 40_000 });
  await expect(steps.locator('[data-step="drawings-made"]')).toHaveAttribute("data-status", "pass");
  await expect(steps.locator('[data-step="review-required"]')).toHaveAttribute("data-status", "required");
  await expect(steps.locator('[data-step="construction"]')).toHaveAttribute("data-status", "not-given");
  await expect(steps.locator('[data-step="construction"]')).toContainText("لا يمنحه البرنامج");

  await page.getByRole("tab", { name: "الأساسات والعناصر الخاصة" }).click();
  await page.getByRole("group", { name: "نوع الأساسات" }).getByRole("button", { name: "لبشة" }).click();
  const own = page.getByTestId("foundation-own"), revision = page.getByTestId("design-revision"), thickness = page.locator("dt", { hasText: "السُمك" }).locator("xpath=following-sibling::dd[1]");
  await expect(own).toBeVisible({ timeout: 40_000 });
  await settled();
  const before = Number((await thickness.innerText()).replace(/[^\d.]/g, "")), rev = await revision.innerText();
  expect(before).toBeGreaterThan(0);

  const field = own.locator("input[type=number]");
  await field.fill(String(before + 30));
  await field.blur();
  await expect.poll(async () => Number((await thickness.innerText()).replace(/[^\d.]/g, "")), { timeout: 40_000 }).toBe(before + 30);
  await settled();
  await expect.poll(() => revision.innerText(), { timeout: 20_000 }).not.toBe(rev);

  // a thickness less than the raft needs is not used: it stays as the design made it
  const mine = page.getByTestId("foundation-own").locator("input[type=number]");
  await mine.fill(String(Math.max(10, before - 20)));
  await mine.blur();
  await expect.poll(async () => Number((await thickness.innerText()).replace(/[^\d.]/g, "")), { timeout: 40_000 }).toBe(before);
  expect(errors).toEqual([]);
});
