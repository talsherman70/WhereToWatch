/**
 * E2E: Provider onboarding flow.
 *
 * Tests that:
 * - Guest with no cookie is redirected to /onboarding
 * - Provider cards are displayed and selectable
 * - At least one provider must be selected before browsing
 * - Selection is persisted in cookie and browse page loads
 *
 * Uses mocked API responses to avoid live DB dependency in CI.
 */

import { test, expect } from "@playwright/test";

const MOCK_PROVIDERS = [
  { id: "uuid-netflix", slug: "netflix", displayName: "Netflix", coverageNote: null },
  { id: "uuid-prime", slug: "prime", displayName: "Prime Video", coverageNote: null },
  {
    id: "uuid-apple",
    slug: "apple",
    displayName: "Apple TV+",
    coverageNote: "Series coverage only",
  },
  { id: "uuid-hbo", slug: "hbo", displayName: "Max", coverageNote: null },
];

const MOCK_TITLES = {
  items: [
    {
      id: "title-uuid-1",
      type: "SERIES",
      canonicalTitle: "Stranger Things",
      originalTitle: null,
      releaseYear: null,
      firstAirYear: 2016,
      seasonCount: 4,
      runtime: null,
      posterUrl: null,
      rating: 8.7,
      popularity: 1000,
      genres: ["Drama", "Sci-Fi"],
      availability: [
        {
          providerId: "uuid-netflix",
          providerSlug: "netflix",
          status: "VERIFIED",
          scope: "TITLE",
          checkedAt: new Date().toISOString(),
        },
      ],
    },
  ],
  nextCursor: null,
  hasMore: false,
};

test.describe("Provider onboarding", () => {
  test.beforeEach(async ({ context }) => {
    // Clear cookies so each test starts fresh (no prior selection)
    await context.clearCookies();
  });

  test("redirects to /onboarding when no provider cookie", async ({ page }) => {
    // Mock the providers API to avoid DB calls
    await page.route("/api/providers", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ providers: MOCK_PROVIDERS }),
      });
    });

    await page.goto("/");
    await expect(page).toHaveURL(/\/onboarding/);
  });

  test("shows provider selection cards on /onboarding", async ({ page }) => {
    await page.route("/api/providers", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ providers: MOCK_PROVIDERS }),
      });
    });

    await page.goto("/onboarding");

    // All four providers should be visible
    await expect(page.getByText("Netflix").first()).toBeVisible();
    await expect(page.getByText("Prime Video").first()).toBeVisible();
    await expect(page.getByText("Apple TV+").first()).toBeVisible();
    await expect(page.getByText("Max").first()).toBeVisible();
  });

  test("CTA button is disabled with no selection", async ({ page }) => {
    await page.goto("/onboarding");
    // The button text indicates no selection
    const btn = page.getByRole("button", { name: /select at least one/i });
    await expect(btn).toBeVisible();
    await expect(btn).toBeDisabled();
  });

  test("CTA button enables after selecting a provider", async ({ page }) => {
    await page.goto("/onboarding");

    // Click the Netflix card (button with aria-pressed)
    const netflixBtn = page.getByRole("button", { name: /Netflix/i });
    await netflixBtn.click();

    // Button should now show selection count and be enabled
    const submitBtn = page.getByRole("button", { name: /browse 1 service/i });
    await expect(submitBtn).toBeEnabled();
  });

  test("provider selection toggles on second click", async ({ page }) => {
    await page.goto("/onboarding");

    const netflixBtn = page.getByRole("button", { name: /Netflix/i });
    await netflixBtn.click(); // select
    await netflixBtn.click(); // deselect

    const disabledBtn = page.getByRole("button", { name: /select at least one/i });
    await expect(disabledBtn).toBeDisabled();
  });

  test("Apple TV+ shows coverage disclaimer", async ({ page }) => {
    await page.goto("/onboarding");
    await expect(page.getByText(/movie coverage is limited/i)).toBeVisible();
  });
});

test.describe("Browse after onboarding", () => {
  test("browse page shows titles after provider selection", async ({ page }) => {
    // Mock API calls
    await page.route("/api/titles*", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_TITLES),
      });
    });

    await page.route("/api/genres*", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ genres: [{ id: "g1", slug: "drama", name: "Drama" }] }),
      });
    });

    // Set cookie to simulate prior selection
    await page.context().addCookies([
      {
        name: "sd_providers",
        value: "netflix",
        domain: "localhost",
        path: "/",
      },
    ]);

    await page.goto("/");
    await expect(page).not.toHaveURL(/\/onboarding/);
    // Home page is SSR — check that at least one title card is rendered from real DB
    await expect(page.locator('a[href^="/titles/"]').first()).toBeVisible({ timeout: 15000 });
  });

  test("shows header with provider indicator after selection", async ({ page }) => {
    await page.route("/api/titles*", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_TITLES),
      });
    });
    await page.route("/api/genres*", (route) => {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ genres: [] }),
      });
    });

    await page.context().addCookies([
      { name: "sd_providers", value: "netflix", domain: "localhost", path: "/" },
    ]);

    await page.goto("/");
    // Header should show "Edit" link for subscription management
    await expect(page.getByRole("link", { name: /edit/i })).toBeVisible();
  });

  test("FR-001: browsing is blocked without provider selection", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/onboarding/);
    // Should NOT show any title content
    await expect(page.getByText("Stranger Things")).not.toBeVisible();
  });
});
