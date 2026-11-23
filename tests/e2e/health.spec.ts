import { test, expect } from "@playwright/test";

test("health check endpoint returns ok", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  const body = (await response.json()) as {
    status: string;
    version: string;
    timestamp: string;
  };
  expect(body.status).toBe("ok");
  expect(body.version).toBeTruthy();
  expect(body.timestamp).toBeTruthy();
  expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
});

test("homepage renders without error", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("h1")).toContainText("WhereToWatch");
  // Attribution footer must be present (required by MOTN ToS)
  await expect(
    page.getByText("Streaming Availability API by Movie of the Night"),
  ).toBeVisible();
});
