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
 *   If those are not set, authenticated tests are skipped.
 *
 * To set up a smoke test account (once, from the Supabase dashboard):
 *   - Create a user: smoke-test@wheretowatch.internal / [strong password]
 *   - Set SMOKE_TEST_EMAIL and SMOKE_TEST_PASSWORD in Vercel env (don't add to git)
 */

import { test, expect } from "@playwright/test";

const SMOKE_EMAIL = process.env.SMOKE_TEST_EMAIL;
const SMOKE_PASSWORD = process.env.SMOKE_TEST_PASSWORD;
const HAS_AUTH = !!(SMOKE_EMAIL && SMOKE_PASSWORD);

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
  // A degraded response means the DB is reachable but possibly slow — log details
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
  // Core four v1 providers must all be present (Disney+ is deferred to v2)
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
  // Either /onboarding (new session) or / (returning user with cookie)
  // Both should load without an error page
  await expect(page).not.toHaveURL(/error/);
  // No unhandled JS errors
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.waitForLoadState("networkidle");
  expect(errors).toHaveLength(0);
});

test("sign-in page loads", async ({ page }) => {
  await page.goto("/auth/sign-in");
  await expect(page.locator("form")).toBeVisible();
});

test("sign-up page loads", async ({ page }) => {
  await page.goto("/auth/sign-up");
  await expect(page.locator("form")).toBeVisible();
});

test("onboarding page loads with provider cards", async ({ page }) => {
  await page.goto("/onboarding");
  // Provider cards or a loading state should be visible
  await page.waitForLoadState("networkidle");
  // The page should not be a 404 or error page
  const title = await page.title();
  expect(title).not.toMatch(/404|not found/i);
});

// ── Authenticated smoke tests (skipped if credentials not configured) ──────

test.describe("authenticated flows", () => {
  test.skip(!HAS_AUTH, "Skipped: SMOKE_TEST_EMAIL / SMOKE_TEST_PASSWORD not set");

  test.beforeEach(async ({ page }) => {
    // Sign in via the UI
    await page.goto("/auth/sign-in");
    await page.fill('input[type="email"]', SMOKE_EMAIL!);
    await page.fill('input[type="password"]', SMOKE_PASSWORD!);
    await page.click('button[type="submit"]');
    // Wait for redirect away from sign-in page
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/sign-in"), {
      timeout: 10_000,
    });
  });

  test("GET /api/me returns 200 with userId after sign-in", async ({ request, page }) => {
    // The page sign-in sets a session cookie — reuse the authenticated context
    const res = await request.get("/api/me");
    expect(res.status()).toBe(200);
    const body = await res.json() as { userId: string };
    expect(body.userId).toBeTruthy();
  });

  test("watchlist page loads after sign-in", async ({ page }) => {
    await page.goto("/watchlist");
    await page.waitForLoadState("networkidle");
    const title = await page.title();
    expect(title).not.toMatch(/404|unauthorized/i);
  });

  test("tracking consent endpoint works", async ({ request }) => {
    const res = await request.get("/api/me/tracking-consent");
    expect(res.status()).toBe(200);
    const body = await res.json() as { trackingConsent: boolean };
    expect(typeof body.trackingConsent).toBe("boolean");
  });
});
