// A line drawn outside the slab's edge: asked about on the page, designed as a slab only by the engineer's word, and taken back.
import { expect, test, type Page } from "@playwright/test";
import { sampleVillaDxf } from "../../features/structural/engine/sampleVilla";

const button = (page: Page, name: string | RegExp) => page.locator("main").getByRole("button", { name }).first();
const line = "0\nLINE\n8\nelv\n10\n200\n20\n12800\n30\n0\n11\n6200\n21\n12800\n31\n0\n";

test.use({ actionTimeout: 20_000 });

test("P-303: a strip outside the slab is asked about, designed when the engineer says it is a slab, and taken back", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/ar/structural");
  await expect(page.locator("input[type=file]").first()).toBeAttached();
  await page.waitForLoadState("networkidle").catch(() => {});
  const dxf = sampleVillaDxf().replace("ENTITIES\n", () => `ENTITIES\n${line}`);
  await page.locator("input[type=file]").first().setInputFiles({ name: "e2e-stand.dxf", mimeType: "application/dxf", buffer: Buffer.from(dxf, "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });
  for (const answer of [/^الأكواد المصرية/, "فيلا", "25 ن/مم²", "عالي المقاومة 36/52", "رملية / حصوية", /^منطقة 3/, /^C رمل/, /^ضواحي وقرى/, /^هذه الأرقام صحيحة/]) await button(page, answer).click();
  await button(page, "اقترح التصميم").click();
  const card = page.getByTestId("stand-out");
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText("أعلى المسقط");
  await card.screenshot({ path: "test-results/stand-out.png" });
  const own = async () => Number(((await page.locator("main").innerText()).match(/خرسانة[^\d]*([\d.,]+)/) ?? [])[1]?.replace(/,/g, ""));
  const before = await own();

  await card.getByRole("button", { name: "بلاطة بارزة", exact: true }).click();
  await expect(card).toContainText("صُمّم بلاطة كابولية بقرارك", { timeout: 30_000 });
  await expect.poll(own, { timeout: 60_000 }).toBeGreaterThan(before);
  await page.screenshot({ path: "test-results/stand-out-page.png" });

  await card.getByRole("button", { name: "تراجع" }).click();
  await expect.poll(own, { timeout: 60_000 }).toBe(before);
  await expect(card.getByRole("button", { name: "بلاطة بارزة", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
