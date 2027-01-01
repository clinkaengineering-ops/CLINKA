// What the engineer said of one building is not taken for another, and what the page says it kept is kept (audit of
// January 2027: MS-02, MS-06, MS-07, MS-08).
import { expect, test, type Page } from "@playwright/test";
import { sampleVillaDxf } from "../../features/structural/engine/sampleVilla";

const main = (page: Page) => page.locator("main");
const button = (page: Page, name: string | RegExp) => main(page).getByRole("button", { name }).first();
const uncovered = (page: Page) => expect(page.locator('[role="status"].fixed')).toHaveCount(0, { timeout: 30_000 });
const revision = (page: Page) => page.getByTestId("design-revision");

const upload = async (page: Page, name: string) => {
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await page.locator("input[type=file]").first().setInputFiles({ name, mimeType: "application/dxf", buffer: Buffer.from(sampleVillaDxf(), "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });
};
async function design(page: Page, name: string) {
  await page.goto("/ar/structural");
  await page.waitForLoadState("networkidle").catch(() => {});
  await upload(page, name);
  for (const answer of [/^الأكواد المصرية/, "فيلا", "25 ن/مم²", "عالي المقاومة 36/52", "رملية / حصوية", /^منطقة 3/, /^C رمل/, /^ضواحي وقرى/, /^هذه الأرقام صحيحة/]) await button(page, answer).click();
  await button(page, "اقترح التصميم").click();
  await expect(revision(page)).toBeVisible({ timeout: 60_000 });
  await uncovered(page);
}

test("another file starts with nothing said of it: the soil and the code of the last building are asked again", async ({ page }) => {
  await design(page, "first.dxf");
  await button(page, "لوحة جديدة").click();
  await upload(page, "second.dxf");
  await button(page, "اقترح التصميم").click();
  await page.waitForTimeout(4000);
  await expect(revision(page)).toHaveCount(0); // nothing was designed on the first one's answers
  await expect(button(page, "اقترح التصميم")).toBeVisible();
});

test("the engineer's review is of the building he saw: columns placed another way take it back", async ({ page }) => {
  await design(page, "review.dxf");
  await button(page, "أنهيت المراجعة والتصحيح").click();
  await expect(button(page, "ما زلت أراجع")).toBeVisible();
  const before = await revision(page).innerText();
  await button(page, "وفق توزيع الحوائط").click();
  await expect.poll(() => revision(page).innerText().catch(() => before), { timeout: 60_000 }).not.toBe(before);
  await expect(button(page, "أنهيت المراجعة والتصحيح")).toBeVisible({ timeout: 15_000 });
});

test("a drawing the browser would not keep is never said to be saved", async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...a: Parameters<typeof put>) {
      if (this.name === "drawing") throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, a);
    };
  });
  await design(page, "full.dxf");
  await page.waitForTimeout(3000); // (the other record is written after the drawing's)
  await expect(page.getByText(/تعذّر حفظ المشروع على هذا الجهاز/)).toBeVisible();
  await expect(page.getByText(/^محفوظ على هذا الجهاز/)).toHaveCount(0);
});

test("a project that comes to another result when it is opened again says so, once read", async ({ page, context }) => {
  await design(page, "again.dxf");
  await page.waitForTimeout(3500);
  // as if an older platform had saved it: another revision, other figures
  const changed = await page.evaluate(() => new Promise<boolean>((ok) => {
    const r = indexedDB.open("clinka-structural");
    r.onsuccess = () => {
      const s = r.result.transaction("state", "readwrite").objectStore("state"), all = s.getAll();
      all.onsuccess = () => {
        const row = (all.result as { data: { result?: object } }[])[0], had = !!row.data.result;
        row.data.result = { revision: "R-OLD", concrete: 1, steel: 1 };
        s.put(row).onsuccess = () => ok(had);
      };
    };
  }));
  expect(changed, "the result is saved with the project").toBe(true);
  await page.close();
  const open = async () => {
    const p = await context.newPage();
    await p.goto("/ar/structural");
    await expect(p.getByText("again.dxf").first()).toBeVisible({ timeout: 30_000 });
    await button(p, "افتح").click();
    await expect(revision(p)).toBeVisible({ timeout: 60_000 });
    await uncovered(p);
    return p;
  };
  const first = await open(), said = first.getByTestId("came-to-another");
  await expect(said).toContainText("R-OLD");
  await said.getByRole("button").click();
  await expect(said).toHaveCount(0);
  await first.waitForTimeout(2000);
  await first.close();
  const second = await open();
  await second.waitForTimeout(1500);
  await expect(second.getByTestId("came-to-another")).toHaveCount(0);
});
