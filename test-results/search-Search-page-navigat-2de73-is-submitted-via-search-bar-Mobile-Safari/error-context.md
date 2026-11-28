# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: search.spec.ts >> Search page >> navigates to /search when query is submitted via search bar
- Location: tests\e2e\search.spec.ts:45:3

# Error details

```
Error: expect(page).toHaveURL(expected) failed

Expected pattern: /\/search\?q=Inception/
Received string:  "http://localhost:3000/"
Timeout: 15000ms

Call log:
  - Expect "toHaveURL" with timeout 15000ms
    28 × locator resolved to <html lang="en">…</html>
       - unexpected value "http://localhost:3000/"

```

```yaml
- link "Skip to main content":
  - /url: "#main-content"
- banner:
  - link "WhereToWatch":
    - /url: /
  - search:
    - searchbox "Search movies and series"
    - button "Search": 🔍
  - link "Edit":
    - /url: /onboarding
  - link "Sign in":
    - /url: /auth/sign-in
- main:
  - heading "Browse" [level=1]
  - button "All" [pressed]
  - button "Movies"
  - button "Series"
  - combobox "Filter by genre":
    - option "All genres" [selected]
    - option "Action"
    - option "Adventure"
    - option "Animation"
    - option "Comedy"
    - option "Crime"
    - option "Documentary"
    - option "Drama"
    - option "Family"
    - option "Fantasy"
    - option "History"
    - option "Horror"
    - option "Music"
    - option "Mystery"
    - option "Reality"
    - option "Romance"
    - option "Science Fiction"
    - option "Talk Show"
    - option "Thriller"
    - option "War"
    - option "Western"
  - 'link "Zakir Khan: Delulu Express, 2025 — Movie"':
    - /url: /titles/ff8732ff-d5d2-4b25-b5c0-91eca986f975?providers=prime&country=IL
    - 'img "Poster for Zakir Khan: Delulu Express"'
    - text: Movie
    - 'heading "Zakir Khan: Delulu Express" [level=3]'
    - text: 2025 · 94 min · ★ 46.0
    - paragraph: Comedy
    - text: Prime
  - link "Tomorrow Is Today, 2022 — Movie":
    - /url: /titles/ff078a2f-c7fb-4c0b-a095-3bfc96d5887c?providers=prime&country=IL
    - img "Poster for Tomorrow Is Today"
    - text: Movie
    - heading "Tomorrow Is Today" [level=3]
    - text: 2022 · 108 min · ★ 56.0
    - paragraph: Comedy
    - text: Prime
  - link "Arjun Patiala, 2019 — Movie":
    - /url: /titles/fe60ee9d-5366-421e-b9e0-7430be8d2c69?providers=prime&country=IL
    - img "Poster for Arjun Patiala"
    - text: Movie
    - heading "Arjun Patiala" [level=3]
    - text: 2019 · 106 min · ★ 43.0
    - paragraph: Comedy · Action
    - text: Prime
  - link "Vella Raja, 2018 — Series":
    - /url: /titles/fe60c2c1-09e3-47c7-9d80-46ff33586e7c?providers=prime&country=IL
    - img "Poster for Vella Raja"
    - text: Series
    - heading "Vella Raja" [level=3]
    - text: 2018 · 1 season · ★ 46.0
    - paragraph: Drama
    - text: Prime
  - link "Friends Sex and Games, 2026 — Series":
    - /url: /titles/fe3b4180-7d4d-4a8e-b19c-d46c97f39457?providers=prime&country=IL
    - img "Poster for Friends Sex and Games"
    - text: Series
    - heading "Friends Sex and Games" [level=3]
    - text: 2026 · 1 season · ★ 60.0
    - paragraph: Romance · Drama
    - text: Prime
  - 'link "Marília Mendonça: All the Feels, 2026 — Series"':
    - /url: /titles/fe30878d-0af4-4dd6-87dc-e0fcc89246f6?providers=prime&country=IL
    - 'img "Poster for Marília Mendonça: All the Feels"'
    - text: Series
    - 'heading "Marília Mendonça: All the Feels" [level=3]'
    - text: 2026 · 1 season · ★ 0.0
    - paragraph: Documentary
    - text: Prime
  - link "Everybody's Talking About Jamie, 2021 — Movie":
    - /url: /titles/fe05b027-48d2-42aa-8884-e6da9c788dfe?providers=prime&country=IL
    - img "Poster for Everybody's Talking About Jamie"
    - text: Movie
    - heading "Everybody's Talking About Jamie" [level=3]
    - text: 2021 · 116 min · ★ 65.0
    - paragraph: Drama · Comedy
    - text: Prime
  - link "Do You Wanna Partner, 2025 — Series":
    - /url: /titles/fdbe77d1-b1cc-4bcb-ac5d-595e57034abe?providers=prime&country=IL
    - img "Poster for Do You Wanna Partner"
    - text: Series
    - heading "Do You Wanna Partner" [level=3]
    - text: 2025 · 1 season · ★ 48.0
    - paragraph: Drama · Comedy
    - text: Prime
  - link "All or Nothing – The German National Team in Qatar, 2023 — Series":
    - /url: /titles/fdab420c-28fc-4163-a5cc-aa348f59c242?providers=prime&country=IL
    - img "Poster for All or Nothing – The German National Team in Qatar"
    - text: Series
    - heading "All or Nothing – The German National Team in Qatar" [level=3]
    - text: 2023 · 1 season · ★ 56.0
    - paragraph: Documentary
    - text: Prime
  - link "Jaanu, 2020 — Movie":
    - /url: /titles/fd5c96de-6aa9-4429-a0cf-50e455ecdf98?providers=prime&country=IL
    - img "Poster for Jaanu"
    - text: Movie
    - heading "Jaanu" [level=3]
    - text: 2020 · 150 min · ★ 50.0
    - paragraph: Romance · Drama
    - text: Prime
  - link "Dil Dosti Dilemma, 2024 — Series":
    - /url: /titles/fd4f1a00-1734-4532-a334-8370e40dafab?providers=prime&country=IL
    - img "Poster for Dil Dosti Dilemma"
    - text: Series
    - heading "Dil Dosti Dilemma" [level=3]
    - text: 2024 · 1 season · ★ 48.0
    - paragraph: Drama
    - text: Prime
  - link "Good Sports with Kevin Hart and Kenan Thompson, 2025 — Series":
    - /url: /titles/fd4b64ba-7df9-464a-8ce8-54ff38170885?providers=prime&country=IL
    - img "Poster for Good Sports with Kevin Hart and Kenan Thompson"
    - text: Series
    - heading "Good Sports with Kevin Hart and Kenan Thompson" [level=3]
    - text: 2025 · 1 season · ★ 0.0
    - paragraph: Reality
    - text: Prime
  - link "The Hottest Summer, 2023 — Movie":
    - /url: /titles/fd182bb9-5e8c-45b8-a1ef-1463e25635bb?providers=prime&country=IL
    - img "Poster for The Hottest Summer"
    - text: Movie
    - heading "The Hottest Summer" [level=3]
    - text: 2023 · 96 min · ★ 54.0
    - paragraph: Romance · Drama · Comedy
    - text: Prime
  - link "Pathu Thala, 2023 — Movie":
    - /url: /titles/fcde0b69-8d28-48e9-bea5-0bc1fe8fbc2b?providers=prime&country=IL
    - img "Poster for Pathu Thala"
    - text: Movie
    - heading "Pathu Thala" [level=3]
    - text: 2023 · 150 min · ★ 58.0
    - paragraph: Crime · Drama · Action
    - text: Prime
  - link "Súbete a mi moto, 2020 — Series":
    - /url: /titles/fcd81410-0226-495b-a678-af7ab1531065?providers=prime&country=IL
    - img "Poster for Súbete a mi moto"
    - text: Series
    - heading "Súbete a mi moto" [level=3]
    - text: 2020 · 1 season · ★ 52.0
    - paragraph: Music · Drama
    - text: Prime
  - link "Them, 2021 — Series":
    - /url: /titles/fcc08d13-b6ce-4c11-a0fb-b87bc00c2353?providers=prime&country=IL
    - img "Poster for Them"
    - text: Series
    - heading "Them" [level=3]
    - text: 2021 · 2 seasons · ★ 72.0
    - paragraph: Drama · Horror · Thriller
    - text: Prime
  - link "Drag Den, 2022 — Series":
    - /url: /titles/fcb54ee0-b5ec-46af-8e3c-ba27e24684ba?providers=prime&country=IL
    - img "Poster for Drag Den"
    - text: Series
    - heading "Drag Den" [level=3]
    - text: 2022 · 2 seasons · ★ 49.0
    - paragraph: Reality
    - text: Prime
  - link "FIR, 2022 — Movie":
    - /url: /titles/fcb20c1f-e468-4b40-b179-063e62be35d2?providers=prime&country=IL
    - img "Poster for FIR"
    - text: Movie
    - heading "FIR" [level=3]
    - text: 2022 · 153 min · ★ 54.0
    - paragraph: Thriller
    - text: Prime
  - 'link "Nabilla : Sans filtre, 2021 — Series"':
    - /url: /titles/fca5ad30-4595-49ce-9f31-2f1b00f35bb9?providers=prime&country=IL
    - 'img "Poster for Nabilla : Sans filtre"'
    - text: Series
    - 'heading "Nabilla : Sans filtre" [level=3]'
    - text: 2021 · 1 season · ★ 35.0
    - paragraph: Documentary
    - text: Prime
  - link "Reggie, 2023 — Movie":
    - /url: /titles/fc9c7611-c747-44d1-ad46-ac3f4c38f18b?providers=prime&country=IL
    - img "Poster for Reggie"
    - text: Movie
    - heading "Reggie" [level=3]
    - text: 2023 · 104 min · ★ 57.0
    - paragraph: Documentary
    - text: Prime
  - button "Load more"
- contentinfo:
  - paragraph:
    - link "Streaming Availability API by Movie of the Night":
      - /url: https://www.movieofthenight.com/about/api
    - text: . Coverage is not exhaustive — Apple TV+ movie data is incomplete.
- alert
```

# Test source

```ts
  1   | /**
  2   |  * E2E: Search functionality.
  3   |  *
  4   |  * Tests:
  5   |  * - Search bar navigates to /search with query
  6   |  * - Results are shown for matching titles
  7   |  * - Empty state for no matches
  8   |  * - Only subscription-eligible titles appear (enforced server-side, mocked here)
  9   |  * - FR-024: honest empty state without fabricated results
  10  |  */
  11  | 
  12  | import { test, expect } from "@playwright/test";
  13  | 
  14  | const MOCK_SEARCH_RESULT = {
  15  |   id: "search-title-1",
  16  |   type: "MOVIE",
  17  |   canonicalTitle: "Inception",
  18  |   originalTitle: null,
  19  |   releaseYear: 2010,
  20  |   firstAirYear: null,
  21  |   seasonCount: null,
  22  |   runtime: 148,
  23  |   posterUrl: null,
  24  |   rating: 8.8,
  25  |   popularity: 950,
  26  |   genres: ["Action"],
  27  |   availability: [
  28  |     {
  29  |       providerId: "uuid-prime",
  30  |       providerSlug: "prime",
  31  |       status: "VERIFIED",
  32  |       scope: "TITLE",
  33  |       checkedAt: new Date().toISOString(),
  34  |     },
  35  |   ],
  36  | };
  37  | 
  38  | test.describe("Search page", () => {
  39  |   test.beforeEach(async ({ context }) => {
  40  |     await context.addCookies([
  41  |       { name: "sd_providers", value: "prime", domain: "localhost", path: "/" },
  42  |     ]);
  43  |   });
  44  | 
  45  |   test("navigates to /search when query is submitted via search bar", async ({ page }) => {
  46  |     await page.route("/api/titles*", (route) => {
  47  |       return route.fulfill({
  48  |         status: 200,
  49  |         contentType: "application/json",
  50  |         body: JSON.stringify({ items: [], nextCursor: null, hasMore: false }),
  51  |       });
  52  |     });
  53  |     await page.route("/api/genres*", (route) => {
  54  |       return route.fulfill({
  55  |         status: 200,
  56  |         contentType: "application/json",
  57  |         body: JSON.stringify({ genres: [] }),
  58  |       });
  59  |     });
  60  |     await page.route("/api/search*", (route) => {
  61  |       return route.fulfill({
  62  |         status: 200,
  63  |         contentType: "application/json",
  64  |         body: JSON.stringify({
  65  |           items: [MOCK_SEARCH_RESULT],
  66  |           nextCursor: null,
  67  |           hasMore: false,
  68  |           searchMode: "LEXICAL",
  69  |           degraded: false,
  70  |         }),
  71  |       });
  72  |     });
  73  | 
  74  |     await page.goto("/");
  75  |     // Wait for React hydration before interacting with client components (Header search bar)
  76  |     await page.waitForLoadState("networkidle");
  77  |     // Type in the search bar and submit
  78  |     await page.getByRole("searchbox", { name: /search/i }).fill("Inception");
  79  |     await page.getByRole("button", { name: /search/i }).click();
  80  | 
> 81  |     await expect(page).toHaveURL(/\/search\?q=Inception/, { timeout: 15000 });
      |                        ^ Error: expect(page).toHaveURL(expected) failed
  82  |   });
  83  | 
  84  |   test("shows search results on /search page", async ({ page }) => {
  85  |     // Search page is SSR — uses real DB, not /api/search mock.
  86  |     // Use a title confirmed in the live DB on Netflix IL.
  87  |     // REQUIRES: migration 0005 applied to production DB (adds explicit_expiry column
  88  |     //   and refresh_watermarks table used by hybridSearch). Will fail until 0005 is applied.
  89  |     await page.goto("/search?q=Breaking+Bad&providers=netflix&country=IL");
  90  | 
  91  |     // Use the title card link (aria-label includes title + year) to avoid strict-mode
  92  |     // violation from "Breaking Bad" also appearing in the "Results for" heading.
  93  |     await expect(page.getByRole("link", { name: /Breaking Bad/ })).toBeVisible();
  94  |     await expect(page.getByText(/Results for/i)).toBeVisible();
  95  |   });
  96  | 
  97  |   test("FR-024: shows honest empty state when no results", async ({ page }) => {
  98  |     await page.route("/api/search*", (route) => {
  99  |       return route.fulfill({
  100 |         status: 200,
  101 |         contentType: "application/json",
  102 |         body: JSON.stringify({
  103 |           items: [],
  104 |           nextCursor: null,
  105 |           hasMore: false,
  106 |           searchMode: "LEXICAL",
  107 |           degraded: false,
  108 |         }),
  109 |       });
  110 |     });
  111 | 
  112 |     await page.goto("/search?q=xyznotexistent&providers=prime&country=IL");
  113 | 
  114 |     await expect(page.getByText(/No results for/i)).toBeVisible();
  115 |     // Should NOT fabricate results — no title cards shown
  116 |     await expect(page.getByRole("article")).not.toBeVisible();
  117 |   });
  118 | 
  119 |   test("shows search mode note", async ({ page }) => {
  120 |     await page.route("/api/search*", (route) => {
  121 |       return route.fulfill({
  122 |         status: 200,
  123 |         contentType: "application/json",
  124 |         body: JSON.stringify({
  125 |           items: [],
  126 |           nextCursor: null,
  127 |           hasMore: false,
  128 |           searchMode: "LEXICAL",
  129 |           degraded: false,
  130 |         }),
  131 |       });
  132 |     });
  133 | 
  134 |     // SSR renders via hybridSearch; mode note reflects actual search mode.
  135 |     // REQUIRES: migration 0005 applied to production DB (hybridSearch SELECTs
  136 |     //   explicit_expiry column). Will fail until 0005 is applied.
  137 |     await page.goto("/search?q=test&providers=prime&country=IL");
  138 |     await expect(page.getByText(/keyword search|AI-enhanced search/i)).toBeVisible();
  139 |   });
  140 | 
  141 |   test("redirects to onboarding if no providers selected", async ({ page, context }) => {
  142 |     await context.clearCookies();
  143 | 
  144 |     await page.goto("/search?q=inception");
  145 |     await expect(page).toHaveURL(/\/onboarding/);
  146 |   });
  147 | 
  148 |   test("redirects to home if no query provided", async ({ page }) => {
  149 |     await page.goto("/search?providers=prime&country=IL");
  150 |     // Server redirects to / when q is empty
  151 |     await expect(page).not.toHaveURL(/\/search/);
  152 |   });
  153 | });
  154 | 
```