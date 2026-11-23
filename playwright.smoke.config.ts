/**
 * Playwright config for production smoke tests.
 *
 * Runs against an already-deployed URL — no local web server is started.
 * Set PLAYWRIGHT_BASE_URL to the production or preview deployment URL.
 *
 * Usage (PowerShell):
 *   $env:PLAYWRIGHT_BASE_URL = "https://your-app.vercel.app"  # value of NEXT_PUBLIC_APP_URL
 *   npx playwright test --config=playwright.smoke.config.ts
 *
 * Smoke tests are run manually after each deployment — not in CI.
 * GitHub Actions CI and Vercel deployment both trigger on push to main with no
 * built-in synchronization, so automated smoke tests would race the deployment.
 */

import { defineConfig, devices } from "@playwright/test";

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL;
if (!BASE_URL) {
  throw new Error(
    "PLAYWRIGHT_BASE_URL is required for smoke tests.\n" +
    "Set it to the deployed URL, e.g.:\n" +
    "  $env:PLAYWRIGHT_BASE_URL = 'https://your-project.vercel.app'\n" +
    "  npx playwright test --config=playwright.smoke.config.ts",
  );
}

export default defineConfig({
  testDir: "./tests/smoke",
  fullyParallel: false, // smoke tests run sequentially to reduce flakiness on cold starts
  forbidOnly: !!process.env.CI,
  retries: 2, // Vercel cold starts can cause transient failures
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  timeout: 30_000,
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    // No video — smoke runs should be fast
  },
  projects: [
    // Smoke tests run on desktop Chrome only — no need for multi-browser coverage here
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  // No webServer — the smoke target is a live deployed URL, not a local process
});
