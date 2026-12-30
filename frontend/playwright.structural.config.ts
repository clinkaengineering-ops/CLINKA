// The structural assistant's page on its own: it needs no server but the site itself, so GitHub can run it at every change.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/structural",
  retries: process.env.CI ? 1 : 0,
  timeout: 150_000,
  use: {
    baseURL: process.env.CLINKA_FRONTEND_URL ?? "http://localhost:3000",
    // a browser already on the machine (msedge, chrome), else Playwright's own
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  // (on GitHub the name of a test that failed is written on the check itself, where it can be read without the log)
  reporter: process.env.CI ? [["list"], ["github"]] : [["list"]],
});
