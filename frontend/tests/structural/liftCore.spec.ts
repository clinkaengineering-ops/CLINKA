// P-292 on the page: a tall building with a lift is asked if the lift's walls are concrete; the yes draws and designs
// three walls, is one step of undo, and is kept with the project.
import { expect, test, type Page } from "@playwright/test";
import { liftVillaDxf } from "../../features/structural/engine/testLiftPlan";

const NAME = "e2e-lift.dxf";
const button = (page: Page, name: string | RegExp) => page.locator("main").getByRole("button", { name }).first();
const uncovered = (page: Page) => expect(page.locator('[role="status"].fixed')).toHaveCount(0, { timeout: 30_000 });
/** the change is designed: by the page itself, or — where a design is slow the page leaves it to the engineer — by the bar's button */
const designed = async (page: Page) => {
  const status = page.locator('[role="status"].fixed'), apply = button(page, "طبّق التعديلات وأعد التصميم");
  await expect.poll(async () => {
    if (await apply.isVisible()) await apply.click({ timeout: 2000 }).catch(() => {});
    return status.count();
  }, { timeout: 60_000 }).toBe(0);
};

test.use({ actionTimeout: 20_000 });

test("the walls round a lift: asked, answered, taken back, and kept", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ar/structural");
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("input[type=file]").first().setInputFiles({ name: NAME, mimeType: "application/dxf", buffer: Buffer.from(liftVillaDxf(), "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });
  for (const answer of [/^الأكواد المصرية/, "فيلا", "25 ن/مم²", "عالي المقاومة 36/52", "رملية / حصوية", /^منطقة 3/, /^C رمل/, /^ضواحي وقرى/]) await button(page, answer).click();
  await page.getByLabel("عدد الأدوار", { exact: false }).first().fill("6");
  await button(page, "اقترح التصميم").click();
  await expect(page.locator("main").getByText(/ملاحظات للمراجعة|بوابات الجودة/).first()).toBeVisible({ timeout: 60_000 });
  await uncovered(page);

  const ask = page.getByTestId("lift-core-question"), walls = page.getByTestId("core-walls").first().locator("rect");
  await expect(ask).toBeVisible();
  await expect(ask).toContainText("هل الحوائط حول المصعد خرسانية مسلحة؟");
  await expect(walls).toHaveCount(0);
  // the door's side is read from the drawing
  await expect(ask.getByLabel("جهة الباب:")).toHaveValue("E");
  await ask.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/lift-question.png" });

  const yes = ask.getByRole("button", { name: "نعم، حوائط خرسانية" });
  await yes.click();
  await expect(ask).toHaveCount(0, { timeout: 30_000 });
  await expect(walls).toHaveCount(3, { timeout: 30_000 });
  await designed(page);
  await expect(walls).toHaveCount(3);
  await page.getByTestId("core-walls").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/lift-walls.png" });

  // P-305: where the design is slow the page does not make it after every edit (GitHub's machine, a building as large as
  // a real one): the question goes by the plan as it stands, not by the design before the undo
  await page.getByLabel("أعد التصميم بعد كل تعديل").first().uncheck();
  // one step of undo, and the question is there again
  await button(page, /تراجع/).click();
  await expect(ask).toBeVisible({ timeout: 30_000 });
  await expect(walls).toHaveCount(0);
  await yes.click();
  await expect(walls).toHaveCount(3, { timeout: 30_000 });

  // the page is closed and opened again: the walls are there, and nothing is asked
  await page.waitForTimeout(3000); // (kept a moment after the last change)
  await page.close();
  const again = await context.newPage();
  again.on("pageerror", (e) => errors.push(e.message));
  await again.goto("/ar/structural");
  await expect(again.getByText(NAME).first()).toBeVisible({ timeout: 30_000 });
  const kept = again.getByTestId("core-walls").first().locator("rect");
  await expect.poll(async () => {
    const open = button(again, "افتح");
    if (!(await kept.count()) && (await open.isVisible()) && (await open.isEnabled())) await open.click({ timeout: 2000 }).catch(() => {});
    return kept.count();
  }, { timeout: 40_000 }).toBe(3);
  await expect(again.getByTestId("lift-core-question")).toHaveCount(0);
  expect(errors).toEqual([]);
});
