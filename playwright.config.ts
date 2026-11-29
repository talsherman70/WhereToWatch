import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "github" : "list",
  // 60 s per test: enough headroom when running against a loaded dev server
  // (which serves un-minified bundles much larger than production `next start`).
  timeout: 60000,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
    trace: "on-first-retry",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "Mobile Safari", use: { ...devices["iPhone 14"] } },
  ],
  webServer: {
    // Use `next start` (reads pre-built .next) to avoid a Next.js 15 Windows
    // bug where dev mode calls readlink() on a regular file (cache-life.d.ts),
    // receives EINVAL, and crashes. Run `npm run build` first if .next is stale.
    command: "npx next start",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
