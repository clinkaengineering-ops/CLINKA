// What an engineer does on the structural assistant's page, start to end: open a plan, design it, change it, go back,
// close the page and find the work as it was left. Needs no server but the site, and a browser of its own.
import { expect, test, type Page } from "@playwright/test";
import { sampleVillaDxf } from "../../features/structural/engine/sampleVilla";

const NAME = "e2e-villa.dxf";
const button = (page: Page, name: string | RegExp) => page.locator("main").getByRole("button", { name }).first();
/** the columns on the plan, each once, by its label (its title: "C1 (C5) — …") */
const columns = (page: Page) => page.locator("main svg g:has(> title)").filter({ has: page.locator("title", { hasText: /^\S+ \(C\d+\) — / }) });
const count = (page: Page) => columns(page).count();
/** the screen shown while designing covers the plan a moment longer than the design takes */
const uncovered = (page: Page) => expect(page.locator('[role="status"].fixed')).toHaveCount(0, { timeout: 30_000 });

async function design(page: Page) {
  await page.goto("/ar/structural");
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("input[type=file]").first().setInputFiles({ name: NAME, mimeType: "application/dxf", buffer: Buffer.from(sampleVillaDxf(), "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });
  for (const answer of [/^الأكواد المصرية/, "فيلا", "25 ن/مم²", "عالي المقاومة 36/52", "رملية / حصوية", /^منطقة 3/, /^C رمل/, /^ضواحي وقرى/, /^هذه الأرقام صحيحة/]) await button(page, answer).click();
  await button(page, "اقترح التصميم").click();
  await expect(page.locator("main").getByText(/ملاحظات للمراجعة|بوابات الجودة/).first()).toBeVisible({ timeout: 60_000 });
}

test("a plan is opened, designed, edited, undone, and is as it was left after the page is closed", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await design(page);
  await expect.poll(() => count(page), { timeout: 30_000 }).toBeGreaterThan(10);
  await uncovered(page);
  const all = await count(page);

  // take a column out: it goes, and it alone
  const remove = async () => {
    // (the column itself: its group is wider, with its name beside it)
    await columns(page).first().locator("rect").first().click({ force: true });
    await expect.poll(() => count(page), { timeout: 12_000 }).toBe(all - 1);
  };
  await remove();
  await button(page, /تراجع/).click();
  await expect.poll(() => count(page), { timeout: 12_000 }).toBe(all);
  await remove();

  // the page is closed and opened again: the project is in the list, with the edit on it
  await page.waitForTimeout(3000); // (kept a moment after the last change)
  await page.close();
  const again = await context.newPage();
  again.on("pageerror", (e) => errors.push(e.message));
  await again.goto("/ar/structural");
  await expect(again.getByText(NAME).first()).toBeVisible({ timeout: 30_000 });
  // (the page may open the last project by itself)
  await expect.poll(async () => {
    const open = button(again, "افتح");
    if (!(await count(again)) && (await open.isVisible()) && (await open.isEnabled())) await open.click({ timeout: 2000 }).catch(() => {});
    return count(again);
  }, { timeout: 40_000 }).toBe(all - 1);

  // the automatic proposal is one click away, and gives all of them back
  await uncovered(again);
  await button(again, "الرجوع للمقترح الأصلي").click();
  await expect.poll(() => count(again), { timeout: 12_000 }).toBe(all);
  expect(errors).toEqual([]);
});

test("P-274: a project open in two tabs: looking at it changes nothing, and the older page does not write over the newer", async ({ page, context }) => {
  await design(page);
  await expect.poll(() => count(page), { timeout: 30_000 }).toBeGreaterThan(10);
  await uncovered(page);
  const all = await count(page), notice = (p: Page) => p.getByText(/مفتوح في صفحة أخرى/);
  const remove = async (p: Page, left: number) => {
    await columns(p).first().locator("rect").first().click({ force: true });
    await expect.poll(() => count(p), { timeout: 12_000 }).toBe(left);
    await p.waitForTimeout(1500); // (kept a moment after the last change)
  };
  await page.waitForTimeout(3000);

  // opened in a second tab, and only looked at
  const other = await context.newPage();
  await other.goto("/ar/structural");
  await expect(other.getByText(NAME).first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => {
    const open = button(other, "افتح");
    if (!(await count(other)) && (await open.isVisible()) && (await open.isEnabled())) await open.click({ timeout: 2000 }).catch(() => {});
    return count(other);
  }, { timeout: 40_000 }).toBe(all);
  await uncovered(other);
  await other.waitForTimeout(1500);

  // the first tab goes on working, and its work is kept
  await remove(page, all - 1);
  await remove(page, all - 2);
  await expect(notice(page)).toHaveCount(0);

  // the second one, now older, says so instead of writing over it, and opens the later one on demand
  await remove(other, all - 1);
  await expect(notice(other)).toBeVisible({ timeout: 10_000 });
  await other.getByRole("button", { name: "افتح النسخة الأحدث هنا" }).click();
  await expect(notice(other)).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => count(other), { timeout: 40_000 }).toBe(all - 2);
});
