// A project kept on the account opens on another computer as it was left, and nothing is sent before the engineer asks for
// it. The server is played here (its own tests are in backend/src/modules/structural).
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { sampleVillaDxf } from "../../features/structural/engine/sampleVilla";

const button = (page: Page, name: string | RegExp) => page.locator("main").getByRole("button", { name }).first();
const uncovered = (page: Page) => expect(page.locator('[role="status"].fixed')).toHaveCount(0, { timeout: 30_000 });
const revision = (page: Page) => page.getByTestId("design-revision");
const USER = { id: "u1", name: "Engineer", email: "e@example.com", role: "ENGINEER" };

interface Kept { id: number; key: string; name: string; sheet: string; project: string; savedAt: string; drawingMark: string | null; bytes: number; drawing?: Buffer; state?: Buffer }
class Account {
  rows: Kept[] = [];
  writes = 0;
  async on(context: BrowserContext) {
    await context.addInitScript((user) => localStorage.setItem("clinka-auth", JSON.stringify({ state: { user, sessionReady: true }, version: 0 })), USER);
    await context.route(/\/api\//, async (route) => {
      const q = route.request(), url = new URL(q.url()), path = url.pathname.replace(/^.*\/api/, ""), cors = { "access-control-allow-origin": q.headers().origin ?? "*", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET,PUT,POST,DELETE" };
      const json = (data: unknown, status = 200) => route.fulfill({ status, headers: cors, contentType: "application/json", body: JSON.stringify({ data }) });
      if (q.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      if (path === "/users/me") return json(USER);
      const part = /^\/structural\/projects\/(\d+)\/(drawing|state)$/.exec(path);
      if (path === "/structural/projects" && q.method() === "GET") return json(this.rows.filter((r) => r.drawing && r.state).map(({ drawing: _d, state: _s, ...r }) => r));
      if (path === "/structural/projects") {
        this.writes++;
        const b = q.postDataJSON() as { key: string; name: string; sheet: string; project: string };
        let r = this.rows.find((x) => x.key === b.key);
        if (!r) { r = { id: this.rows.length + 1, ...b, savedAt: new Date(0).toISOString(), drawingMark: null, bytes: 0 }; this.rows.push(r); }
        const { drawing: _d, state: _s, ...seen } = Object.assign(r, b);
        return json(seen);
      }
      if (part) {
        const r = this.rows.find((x) => x.id === Number(part[1]))!, k = part[2] as "drawing" | "state";
        if (q.method() === "GET") return route.fulfill({ status: 200, headers: cors, contentType: "application/octet-stream", body: r[k]! });
        r[k] = q.postDataBuffer()!;
        if (k === "drawing") r.drawingMark = url.searchParams.get("mark"); else r.savedAt = new Date(Number(url.searchParams.get("savedAt"))).toISOString();
        return json({});
      }
      return json(null, 404);
    });
  }
}

test("a copy on the account only when it is asked for, and the same project on another computer", async ({ browser }) => {
  const account = new Account(), office = await browser.newContext(), home = await browser.newContext();
  await account.on(office); await account.on(home);
  const page = await office.newPage();
  await page.goto("/ar/structural");
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator("input[type=file]").first().setInputFiles({ name: "villa-account.dxf", mimeType: "application/dxf", buffer: Buffer.from(sampleVillaDxf(), "utf8") });
  await expect(button(page, "اقترح التصميم")).toBeVisible({ timeout: 40_000 });
  for (const answer of [/^الأكواد المصرية/, "فيلا", "25 ن/مم²", "عالي المقاومة 36/52", "رملية / حصوية", /^منطقة 3/, /^C رمل/, /^ضواحي وقرى/, /^هذه الأرقام صحيحة/]) await button(page, answer).click();
  await button(page, "اقترح التصميم").click();
  await expect(revision(page)).toBeVisible({ timeout: 60_000 });
  await uncovered(page);
  const made = await revision(page).innerText();
  await page.waitForTimeout(8000);
  expect(account.writes, "nothing is sent before he asks for it").toBe(0);

  // asked for: what is in this browser goes now
  await button(page, "لوحة جديدة").click();
  const choice = page.getByLabel(/احفظ نسخة من مشاريعي على حسابي/);
  await choice.check();
  await expect(page.getByTestId("account-projects")).toContainText("villa-account.dxf", { timeout: 20_000 });
  expect(account.rows).toHaveLength(1);

  // at home: a browser that never saw the file
  const other = await home.newPage();
  await other.goto("/ar/structural");
  await expect(other.getByTestId("account-projects")).toContainText("villa-account.dxf", { timeout: 30_000 });
  await button(other, "افتح هنا").click();
  await expect(revision(other)).toBeVisible({ timeout: 60_000 });
  await uncovered(other);
  expect(await revision(other).innerText()).toBe(made); // the very same design
  await expect(other.getByTestId("came-to-another")).toHaveCount(0);

  // and a change in the office follows by itself, and is offered at home
  await button(page, "افتح").click();
  await expect(revision(page)).toBeVisible({ timeout: 60_000 });
  await uncovered(page);
  const was = account.rows[0].savedAt;
  await page.locator("main svg g:has(> title)").filter({ has: page.locator("title", { hasText: /^\S+ \(C\d+\) — / }) }).first().locator("rect").first().click({ force: true });
  await expect.poll(() => account.rows[0].savedAt, { timeout: 30_000 }).not.toBe(was);
  await expect(page.getByTestId("account-copy")).toContainText("نسخة على حسابك", { timeout: 15_000 });
  const changed = await revision(page).innerText();
  expect(changed).not.toBe(made);
  const again = await home.newPage();
  await other.close();
  await again.goto("/ar/structural");
  await expect(again.getByTestId("account-projects")).toBeVisible({ timeout: 30_000 });
  await button(again, "افتح النسخة الأحدث").click();
  await expect(revision(again)).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => revision(again).innerText(), { timeout: 30_000 }).toBe(changed);
  await office.close(); await home.close();
});
