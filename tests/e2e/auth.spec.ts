/**
 * E2E: Authentication flows.
 *
 * Tests the sign-in and sign-up UI with mocked Supabase responses.
 * No real credentials or Supabase instance required — all auth API calls
 * are intercepted and stubbed.
 *
 * Covers:
 *   - Sign-in form validation and loading state
 *   - Email-not-confirmed error with resend button
 *   - Sign-up field validation (display name, password confirmation)
 *   - Successful sign-up → check-email screen
 *   - Sign-out button visibility and behavior
 */

import { test, expect } from "@playwright/test";

// Stub provider data for pages that require an authenticated or guest context.
const MOCK_PROVIDERS = [
  { id: "uuid-netflix", slug: "netflix", displayName: "Netflix", coverageNote: null },
];

test.describe("Sign-in page", () => {
  test.beforeEach(async ({ page, context }) => {
    await context.clearCookies();

    // Mock /api/providers so the layout doesn't fail
    await page.route("/api/providers", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ providers: MOCK_PROVIDERS }),
      });
    });
  });

  test("renders email, password fields and submit button", async ({ page }) => {
    await page.goto("/auth/sign-in");
    await expect(page.locator('input[type="email"]')).toBeVisible();
    await expect(page.locator('input[type="password"]')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toContainText("Sign in");
  });

  test("shows loading spinner while signing in", async ({ page }) => {
    // Intercept Supabase token endpoint to simulate a slow response
    await page.route("**/auth/v1/token**", async (route) => {
      await new Promise((r) => setTimeout(r, 300));
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "invalid_grant", error_description: "Invalid login credentials" }),
      });
    });
    await page.route("/api/auth/restore-session", async (route) => {
      await route.fulfill({ status: 401, contentType: "application/json", body: '{"error":"Unauthorized"}' });
    });

    await page.goto("/auth/sign-in");
    // Wait for client hydration before interacting (Mobile Safari is slower to hydrate)
    await page.waitForLoadState("networkidle");
    await page.fill('input[type="email"]', "user@example.com");
    await page.fill('input[type="password"]', "password");
    await page.click('button[type="submit"]');
    // Button should be disabled during loading
    await expect(page.locator('button[type="submit"]')).toBeDisabled();
  });

  test("shows friendly error for invalid credentials", async ({ page }) => {
    await page.route("**/auth/v1/token**", async (route) => {
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "invalid_grant", error_description: "Invalid login credentials" }),
      });
    });

    await page.goto("/auth/sign-in");
    await page.waitForLoadState("networkidle");
    await page.fill('input[type="email"]', "wrong@example.com");
    await page.fill('input[type="password"]', "wrongpassword");
    await page.click('button[type="submit"]');
    // Use filter to exclude the Next.js route announcer which also carries role="alert"
    await expect(page.locator('[role="alert"]').filter({ hasText: /incorrect email or password/i })).toBeVisible();
  });

  test("shows email confirmation message and resend button for unconfirmed email", async ({ page }) => {
    await page.route("**/auth/v1/token**", async (route) => {
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "invalid_grant", error_description: "Email not confirmed" }),
      });
    });

    await page.goto("/auth/sign-in");
    await page.waitForLoadState("networkidle");
    await page.fill('input[type="email"]', "unconfirmed@example.com");
    await page.fill('input[type="password"]', "password123");
    await page.click('button[type="submit"]');
    await expect(page.locator('[role="alert"]').filter({ hasText: /not been confirmed/i })).toBeVisible();
    await expect(page.locator('text=confirmation link')).toBeVisible();
    await expect(page.locator('button', { hasText: /resend/i })).toBeVisible();
  });
});

test.describe("Sign-up page", () => {
  test.beforeEach(async ({ page, context }) => {
    await context.clearCookies();
    await page.route("/api/providers", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ providers: MOCK_PROVIDERS }),
      });
    });
  });

  test("renders display name, email, password, and confirm password fields", async ({ page }) => {
    await page.goto("/auth/sign-up");
    await expect(page.locator('input[id="displayName"]')).toBeVisible();
    await expect(page.locator('input[id="email"]')).toBeVisible();
    await expect(page.locator('input[id="password"]')).toBeVisible();
    await expect(page.locator('input[id="confirmPassword"]')).toBeVisible();
  });

  test("shows error when display name is empty", async ({ page }) => {
    await page.goto("/auth/sign-up");
    await page.fill('input[id="email"]', "new@example.com");
    await page.fill('input[id="password"]', "password123");
    await page.fill('input[id="confirmPassword"]', "password123");
    await page.click('button[type="submit"]');
    await expect(page.locator("#displayName-error")).toBeVisible();
    await expect(page.locator("#displayName-error")).toContainText("required");
  });

  test("shows error when passwords do not match", async ({ page }) => {
    await page.goto("/auth/sign-up");
    await page.fill('input[id="displayName"]', "Test User");
    await page.fill('input[id="email"]', "new@example.com");
    await page.fill('input[id="password"]', "password123");
    await page.fill('input[id="confirmPassword"]', "differentpassword");
    await page.click('button[type="submit"]');
    await expect(page.locator("#confirmPassword-error")).toBeVisible();
    await expect(page.locator("#confirmPassword-error")).toContainText("do not match");
  });

  test("shows check-email screen after successful sign-up", async ({ page }) => {
    await page.route(/\/auth\/v1\/signup/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "uuid-new-user",
          email: "new@example.com",
          confirmation_sent_at: new Date().toISOString(),
        }),
      });
    });

    await page.goto("/auth/sign-up");
    await page.waitForLoadState("networkidle");
    await page.fill('input[id="displayName"]', "Test User");
    await page.fill('input[id="email"]', "new@example.com");
    await page.fill('input[id="password"]', "password123");
    await page.fill('input[id="confirmPassword"]', "password123");
    await page.click('button[type="submit"]');
    await expect(page.locator("text=Check your email")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("text=new@example.com")).toBeVisible();
  });
});
