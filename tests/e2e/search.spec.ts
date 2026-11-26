/**
 * E2E: Search functionality.
 *
 * Tests:
 * - Search bar navigates to /search with query
 * - Results are shown for matching titles
 * - Empty state for no matches
 * - Only subscription-eligible titles appear (enforced server-side, mocked here)
 * - FR-024: honest empty state without fabricated results
 */

import { test, expect } from "@playwright/test";

const MOCK_SEARCH_RESULT = {
  id: "search-title-1",
  type: "MOVIE",
  canonicalTitle: "Inception",
  originalTitle: null,
  releaseYear: 2010,
  firstAirYear: null,
  seasonCount: null,
  runtime: 148,
  posterUrl: null,
  rating: 8.8,
  popularity: 950,
  genres: ["Action"],
  availability: [
    {
      providerId: "uuid-prime",
      providerSlug: "prime",
      status: "VERIFIED",
      scope: "TITLE",
      checkedAt: new Date().toISOString(),
    },
  ],
};

test.describe("Search page", () => {
  test.beforeEach(async ({ context }) => {
    await context.addCookies([
      { name: "sd_providers", value: "prime", domain: "localhost", path: "/" },
    ]);
  });

  test("navigates to /search when query is submitted via search bar", async ({ page }) => {
    await page.route("/api/titles*", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [], nextCursor: null, hasMore: false }),
      });
    });
    await page.route("/api/genres*", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ genres: [] }),
      });
    });
    await page.route("/api/search*", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [MOCK_SEARCH_RESULT],
          nextCursor: null,
          hasMore: false,
          searchMode: "LEXICAL",
          degraded: false,
        }),
      });
    });

    await page.goto("/");
    // Wait for React hydration before interacting with client components (Header search bar)
    await page.waitForLoadState("networkidle");
    // Type in the search bar and submit
    await page.getByRole("searchbox", { name: /search/i }).fill("Inception");
    await page.getByRole("button", { name: /search/i }).click();

    await expect(page).toHaveURL(/\/search\?q=Inception/, { timeout: 15000 });
  });

  test("shows search results on /search page", async ({ page }) => {
    // Search page is SSR — uses real DB, not /api/search mock.
    // Use a title confirmed in the live DB on Netflix IL.
    // REQUIRES: migration 0005 applied to production DB (adds explicit_expiry column
    //   and refresh_watermarks table used by hybridSearch). Will fail until 0005 is applied.
    await page.goto("/search?q=Breaking+Bad&providers=netflix&country=IL");

    // Use the title card link (aria-label includes title + year) to avoid strict-mode
    // violation from "Breaking Bad" also appearing in the "Results for" heading.
    await expect(page.getByRole("link", { name: /Breaking Bad/ })).toBeVisible();
    await expect(page.getByText(/Results for/i)).toBeVisible();
  });

  test("FR-024: shows honest empty state when no results", async ({ page }) => {
    await page.route("/api/search*", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [],
          nextCursor: null,
          hasMore: false,
          searchMode: "LEXICAL",
          degraded: false,
        }),
      });
    });

    await page.goto("/search?q=xyznotexistent&providers=prime&country=IL");

    await expect(page.getByText(/No results for/i)).toBeVisible();
    // Should NOT fabricate results — no title cards shown
    await expect(page.getByRole("article")).not.toBeVisible();
  });

  test("shows search mode note", async ({ page }) => {
    await page.route("/api/search*", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [],
          nextCursor: null,
          hasMore: false,
          searchMode: "LEXICAL",
          degraded: false,
        }),
      });
    });

    // SSR renders via hybridSearch; mode note reflects actual search mode.
    // REQUIRES: migration 0005 applied to production DB (hybridSearch SELECTs
    //   explicit_expiry column). Will fail until 0005 is applied.
    await page.goto("/search?q=test&providers=prime&country=IL");
    await expect(page.getByText(/keyword search|AI-enhanced search/i)).toBeVisible();
  });

  test("redirects to onboarding if no providers selected", async ({ page, context }) => {
    await context.clearCookies();

    await page.goto("/search?q=inception");
    await expect(page).toHaveURL(/\/onboarding/);
  });

  test("redirects to home if no query provided", async ({ page }) => {
    await page.goto("/search?providers=prime&country=IL");
    // Server redirects to / when q is empty
    await expect(page).not.toHaveURL(/\/search/);
  });
});
