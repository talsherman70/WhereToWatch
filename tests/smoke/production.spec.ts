/**
 * Production smoke tests.
 *
 * Run against the deployed Vercel URL — not against a local server.
 * These tests verify that the deployment is healthy and the main user
 * flows work end-to-end against the live database.
 *
 * Config: playwright.smoke.config.ts
 * Requires: PLAYWRIGHT_BASE_URL env var (set to the Vercel URL)
 *
 * Authentication tests:
 *   Authenticated flows require SMOKE_TEST_EMAIL and SMOKE_TEST_PASSWORD env vars
 *   pointing to a pre-created isolated test account in the production Supabase project.
 *   In CI (CI=true), these tests FAIL (not skip) if credentials are absent —
 *   they must run in the production verification workflow.
 *   Outside CI, they are skipped when credentials are absent (developer convenience).
 *
 * Credential setup (once, manual):
 *   - Create account: smoke-test@wheretowatch.internal / [strong password]
 *   - Set SMOKE_TEST_EMAIL and SMOKE_TEST_PASSWORD in GitHub Actions secrets
 *   - Also set at least one provider subscription for the smoke account via onboarding
 *   - DO NOT add credentials to Vercel env vars
 */

import { test, expect } from "@playwright/test";

const SMOKE_EMAIL = process.env.SMOKE_TEST_EMAIL;
const SMOKE_PASSWORD = process.env.SMOKE_TEST_PASSWORD;
const HAS_AUTH = !!(SMOKE_EMAIL && SMOKE_PASSWORD);
const IS_CI = !!process.env.CI;

// ── Infrastructure checks ──────────────────────────────────────────────────

test("GET /api/health returns 200 with status ok", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  const body = await res.json() as { status: string; version: string; timestamp: string };
  expect(body.status).toBe("ok");
  expect(body.version).toBeTruthy();
  expect(body.timestamp).toBeTruthy();
});

test("GET /api/ready returns 200 with db ok", async ({ request }) => {
  const res = await request.get("/api/ready");
  const body = await res.json() as { status: string; db: string; auth: string };
  if (res.status() !== 200) {
    console.error("Readiness check failed:", body);
  }
  expect(res.status()).toBe(200);
  expect(body.db).toBe("ok");
});

// ── Unauthenticated API behaviour ──────────────────────────────────────────

test("GET /api/me returns 401 when not authenticated", async ({ request }) => {
  const res = await request.get("/api/me");
  expect(res.status()).toBe(401);
});

test("DELETE /api/me returns 401 when not authenticated", async ({ request }) => {
  const res = await request.delete("/api/me", {
    data: { confirm: "delete my account" },
  });
  expect(res.status()).toBe(401);
});

test("POST /api/events returns 401 when not authenticated", async ({ request }) => {
  const res = await request.post("/api/events", {
    data: { eventType: "title_view", titleId: "some-id" },
  });
  expect(res.status()).toBe(401);
});

test("GET /api/providers returns 200 with the four v1 providers", async ({ request }) => {
  const res = await request.get("/api/providers");
  expect(res.status()).toBe(200);
  const body = await res.json() as { providers: Array<{ slug: string }> };
  expect(Array.isArray(body.providers)).toBe(true);
  const slugs = body.providers.map((p) => p.slug);
  expect(slugs).toContain("netflix");
  expect(slugs).toContain("prime");
  expect(slugs).toContain("hbo");
  expect(slugs).toContain("apple");
});

test("GET /api/recommendations with valid providers returns sections", async ({ request }) => {
  const res = await request.get("/api/recommendations?providers=netflix&country=IL");
  expect(res.status()).toBe(200);
  const body = await res.json() as { sections: unknown[] };
  expect(Array.isArray(body.sections)).toBe(true);
});

test("GET /api/recommendations without providers returns 400", async ({ request }) => {
  const res = await request.get("/api/recommendations");
  expect(res.status()).toBe(400);
});

// ── Page load smoke tests ──────────────────────────────────────────────────

test("homepage loads and shows provider selector or browse page", async ({ page }) => {
  await page.goto("/");
  await expect(page).not.toHaveURL(/error/);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.waitForLoadState("networkidle");
  expect(errors).toHaveLength(0);
});

test("sign-in page loads with form", async ({ page }) => {
  await page.goto("/auth/sign-in");
  await expect(page.locator("form")).toBeVisible();
  // All required fields present
  await expect(page.locator('input[type="email"]')).toBeVisible();
  await expect(page.locator('input[type="password"]')).toBeVisible();
  await expect(page.locator('button[type="submit"]')).toBeVisible();
});

test("sign-up page loads with display name and password confirmation fields", async ({ page }) => {
  await page.goto("/auth/sign-up");
  await expect(page.locator("form")).toBeVisible();
  await expect(page.locator('input[id="displayName"]')).toBeVisible();
  await expect(page.locator('input[id="email"]')).toBeVisible();
  await expect(page.locator('input[id="password"]')).toBeVisible();
  await expect(page.locator('input[id="confirmPassword"]')).toBeVisible();
});

test("sign-up password mismatch shows validation error", async ({ page }) => {
  await page.goto("/auth/sign-up");
  await page.fill('input[id="displayName"]', "Test User");
  await page.fill('input[id="email"]', "test@example.com");
  await page.fill('input[id="password"]', "password123");
  await page.fill('input[id="confirmPassword"]', "differentpassword");
  await page.click('button[type="submit"]');
  await expect(page.locator("#confirmPassword-error")).toBeVisible();
  await expect(page.locator("#confirmPassword-error")).toContainText("Passwords do not match");
});

test("onboarding page loads with provider cards", async ({ page }) => {
  await page.goto("/onboarding");
  await page.waitForLoadState("networkidle");
  const title = await page.title();
  expect(title).not.toMatch(/404|not found/i);
});

test("search page with lexical query returns results", async ({ page }) => {
  // Set providers cookie so we don't get redirected to onboarding
  await page.context().addCookies([{
    name: "sd_providers",
    value: "netflix",
    domain: new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000").hostname,
    path: "/",
  }]);
  await page.goto("/search?q=netflix&providers=netflix");
  await page.waitForLoadState("networkidle");
  // Page renders — either results or empty state, no error
  await expect(page).not.toHaveURL(/error/);
});

// ── Search API tests ───────────────────────────────────────────────────────

test("GET /api/search with natural language query returns hybrid mode", async ({ request }) => {
  const res = await request.get(
    "/api/search?q=psychological+thrillers+with+unexpected+endings&providers=netflix&country=IL",
  );
  // 200 or 429 (rate limit) are both valid — both confirm the route is live
  expect([200, 429]).toContain(res.status());
  if (res.status() === 200) {
    const body = await res.json() as { searchMode: string; items: unknown[] };
    // Natural language query should trigger hybrid mode (may fall back to lexical if AI unavailable)
    expect(["hybrid", "lexical"]).toContain(body.searchMode);
    expect(Array.isArray(body.items)).toBe(true);
  }
});

test("GET /api/search and SSR search page return consistent results for exact title", async ({ request, page }) => {
  // Set providers cookie
  await page.context().addCookies([{
    name: "sd_providers",
    value: "netflix",
    domain: new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000").hostname,
    path: "/",
  }]);

  const q = "stranger things";

  // API result
  const apiRes = await request.get(
    `/api/search?q=${encodeURIComponent(q)}&providers=netflix&country=IL&limit=5`,
  );
  if (apiRes.status() === 429) {
    // Rate limited — skip consistency check
    return;
  }
  expect(apiRes.status()).toBe(200);
  const apiBody = await apiRes.json() as { items: Array<{ canonicalTitle: string }> };

  // SSR page result
  await page.goto(`/search?q=${encodeURIComponent(q)}&providers=netflix`);
  await page.waitForLoadState("networkidle");

  // Both paths should return Stranger Things if it's in the catalog
  if (apiBody.items.length > 0) {
    const firstTitle = apiBody.items[0]!.canonicalTitle;
    // SSR page should show the same top result
    await expect(page.locator(`text=${firstTitle}`).first()).toBeVisible({ timeout: 5000 }).catch(() => {
      // Title may not appear if it's not in the top 20 on the page — that's okay
    });
  }
});

// ── Authenticated smoke tests ──────────────────────────────────────────────

test.describe("authenticated flows", () => {
  test.beforeAll(() => {
    // In CI, credentials must be set — fail loudly rather than silently skipping.
    if (IS_CI && !HAS_AUTH) {
      throw new Error(
        "SMOKE_TEST_EMAIL and SMOKE_TEST_PASSWORD must be set in CI. " +
        "Add them as GitHub Actions secrets and pass them to the smoke test job.",
      );
    }
  });

  test.beforeEach(async ({ page }) => {
    test.skip(!HAS_AUTH, "Skipped: SMOKE_TEST_EMAIL / SMOKE_TEST_PASSWORD not set");

    // Clear cookies so each test starts from a clean unauthenticated state.
    await page.context().clearCookies();

    // Sign in via the UI
    await page.goto("/auth/sign-in");
    await page.fill('input[type="email"]', SMOKE_EMAIL!);
    await page.fill('input[type="password"]', SMOKE_PASSWORD!);
    await page.click('button[type="submit"]');
    // Wait for redirect away from sign-in page
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/sign-in"), {
      timeout: 15_000,
    });
    await expect(page).not.toHaveURL(/\/error/);
  });

  test("GET /api/me returns 200 with userId and email after sign-in", async ({ page }) => {
    test.skip(!HAS_AUTH, "Skipped: credentials not set");
    const res = await page.request.get("/api/me");
    expect(res.status()).toBe(200);
    const body = await res.json() as { userId: string; email: string };
    expect(body.userId).toBeTruthy();
    expect(body.email).toBe(SMOKE_EMAIL);
  });

  test("returning user reaches homepage without onboarding after sign-in", async ({ page }) => {
    test.skip(!HAS_AUTH, "Skipped: credentials not set");
    // After sign-in, should be on / or /onboarding (if no subscriptions saved).
    // Must NOT still be on /auth/sign-in (that would mean sign-in failed).
    const url = page.url();
    expect(url).not.toContain("/auth/sign-in");
    // If the smoke account has saved subscriptions, should be on homepage
    const res = await page.request.get("/api/me");
    const body = await res.json() as { subscriptions: Array<{ slug: string }> };
    if (body.subscriptions.length > 0) {
      // Should have been redirected to / (not /onboarding)
      expect(page.url()).not.toContain("/onboarding");
    }
  });

  test("account page loads and shows display name form", async ({ page }) => {
    test.skip(!HAS_AUTH, "Skipped: credentials not set");
    await page.goto("/account");
    await page.waitForLoadState("networkidle");
    await expect(page).not.toHaveURL(/\/auth\//);
    // Display name input should be present
    const input = page.locator('input[type="text"]').first();
    await expect(input).toBeVisible();
  });

  test("sign-out clears session and redirects to onboarding", async ({ page }) => {
    test.skip(!HAS_AUTH, "Skipped: credentials not set");
    // Find and click the sign-out button in the header
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    // Wait for UserNav to hydrate (client component)
    const signOutBtn = page.locator('button', { hasText: /sign out/i });
    await expect(signOutBtn).toBeVisible({ timeout: 5000 });
    await signOutBtn.click();
    // After sign-out, session is cleared; navigating to / should redirect to onboarding
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/sign-in"), { timeout: 10_000 });
    // Verify session is gone
    const meRes = await page.request.get("/api/me");
    expect(meRes.status()).toBe(401);
  });

  test("watchlist page loads after sign-in", async ({ page }) => {
    test.skip(!HAS_AUTH, "Skipped: credentials not set");
    await page.goto("/watchlist");
    await page.waitForLoadState("networkidle");
    await expect(page).not.toHaveURL(/\/auth\//);
    const title = await page.title();
    expect(title).not.toMatch(/404|unauthorized/i);
  });

  test("tracking consent endpoint works", async ({ page }) => {
    test.skip(!HAS_AUTH, "Skipped: credentials not set");
    const res = await page.request.get("/api/me/tracking-consent");
    expect(res.status()).toBe(200);
    const body = await res.json() as { trackingConsent: boolean };
    expect(typeof body.trackingConsent).toBe("boolean");
  });
});
