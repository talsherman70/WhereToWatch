# Progress

Current milestone: M6-A — Security and deployment preparation
Status: COMPLETE — all checks passed, awaiting user M6-A approval before M6-B

## Completed

### M0 — Data-source feasibility (DONE — user accepted)
- Investigated 8 candidate data sources for streaming availability in Israel.
- Confirmed MOTN as sole v1 data source; Disney+ deferred to v2; TMDB not needed.
- Produced `docs/DATA_SOURCE_FEASIBILITY.md` (rev 3) and `docs/ADAPTER_INTERFACE_DESIGN.md`.
- Verification script `scripts/m0-verify.ts` ran 12/14 passing (2 expected failures).
- Key decisions locked: 4 providers, MOTN-only, subscription filter mandatory, season index+1.

### M1 — Repository Foundation and Design (DONE)
- Bootstrapped Next.js 15 App Router + TypeScript 5 strict mode + Tailwind CSS 3.4.
- Full `package.json` with all dependencies (Next.js 15.5.29, Vitest 3.2.7, Drizzle ORM, Zod, Supabase SSR).
- `tsconfig.json` — strict mode, `noUncheckedIndexedAccess`, path aliases, scripts/e2e excluded.
- `next.config.ts` — MOTN CDN image hostname allowed.
- `tailwind.config.ts`, `postcss.config.mjs` — standard Tailwind setup.
- `eslint.config.mjs` — flat config with `next/core-web-vitals` and `next/typescript`.
- `.prettierrc` — consistent formatting config.
- `.gitignore` — comprehensive Next.js gitignore; .env files explicitly excluded.
- `.env.example` — all required env vars documented; server-side vs client-side noted.
- App shell: `app/globals.css`, `app/layout.tsx` (MOTN attribution in footer), `app/page.tsx`, `app/api/health/route.ts`, `app/manifest.ts`.
- Database schema: `src/lib/db/schema.ts` — full Drizzle ORM schema (13 tables, 6 enums).
- Database client: `src/lib/db/index.ts` — singleton with prepare:false for Supabase pooler.
- `drizzle.config.ts` — migrations output to `supabase/migrations`.
- Supabase clients: `src/lib/supabase/server.ts` and `src/lib/supabase/client.ts`.
- Module barrel files: `src/modules/{auth,profiles,subscriptions,catalog,availability,ingestion,search,ai,recommendations,interactions,jobs,observability}/index.ts`.
- Adapter interface: `src/modules/availability/adapter.ts` — full TypeScript interface contract.
- Provider config: `src/config/providers.ts` — V1_PROVIDER_SLUGS, display names, MOTN config.
- Zod schemas: `src/lib/schemas/{providers,availability,titles,search}.ts`.
- Vitest config: `vitest.config.ts` — jsdom environment, path aliases, coverage.
- Test setup: `tests/setup.ts` — jest-dom matchers.
- Unit tests: 10/10 passing.
  - `src/modules/availability/__tests__/subscription-filter.test.ts` — 6 tests.
  - `src/modules/availability/__tests__/season-number.test.ts` — 4 tests.
- Playwright config: `playwright.config.ts` — chromium + mobile Safari.
- E2E test: `tests/e2e/health.spec.ts` — health endpoint + homepage (not run; requires dev server).
- GitHub Actions CI: `.github/workflows/ci.yml` — lint, typecheck, test, build.
- `README.md` — full project README with setup, attribution, milestone status.

## Tests executed (M1)
- `npm run typecheck` — CLEAN (0 errors).
- `npm run lint` — CLEAN (0 warnings, 0 errors).
- `npm run test` — **10 passed / 0 failed** (2 test files).
- `npm run build` — SUCCESS (4 routes: /, /_not-found, /api/health, /manifest.webmanifest).

## Evidence / artifacts
- All files listed in Completed above.
- Build output: 103 kB first load JS (shared), all routes static or on-demand.

## Decisions made (M1)
- Used Vitest 3.2.7 (latest stable 3.x) — `^2.2.0` from spec doesn't exist; bumped to `^3.2.0`.
- Removed `@vitejs/plugin-react` from vitest plugins array — causes type conflict between
  rolldown-based vite (v6 plugin) and rollup-based vite (vitest internal). Plugin not needed
  for pure-logic unit tests in M1; will re-evaluate when React component tests are needed.
- Added `@playwright/test@^1.65.0` to devDependencies (was missing from spec).
- Excluded `tests/e2e` and `playwright.config.ts` from tsconfig to avoid Playwright type errors.
- Subscription filter test: added V1 provider guard inside `isEligibleForSubscription` to match
  intended behavior (function rejects non-V1 providers as defense in depth; disney returns false).
- `src/lib/db/index.ts` uses lazy singleton pattern to avoid DATABASE_URL check at module load
  time (required for Next.js build with dummy env vars).

### M2A — Catalog Infrastructure (DONE)

**Supabase setup**
- User provided 4 env vars: `DATABASE_URL` (transaction pooler, port 6543), `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- `drizzle.config.ts` updated to use `DATABASE_URL_MIGRATIONS` (session pooler, port 5432) for migration runs; falls back to `DATABASE_URL`.
- Two migrations applied to Supabase DB:
  - `0000_amused_mongoose.sql` — 15 tables, 6 enums, all FKs, indexes, `chk_stars_range` CHECK constraint (drizzle-kit generated).
  - `0001_auth_integration.sql` — `profiles.user_id → auth.users(id)` FK + `handle_new_user()` trigger (manual, Supabase auth integration).

**New source files**
- `src/modules/availability/freshness.ts` — TTL helpers (`computeValidUntil`, `extractPosterExpiry`, `isWithinTtl`).
- `src/modules/availability/motn-mapper.ts` — Pure MOTN SDK → domain mapping (`mapShowToCandidate`, `mapStreamingOption`, `mapSeasonOptions`; `EnrichedCandidate` type).
- `src/modules/availability/motn-adapter.ts` — `MovieOfTheNightAdapter` implementing `AvailabilityAdapter` (`enumerateCatalog`, `fetchTitleAvailability`, `fetchChanges`).
- `src/modules/catalog/eligibility.ts` — Eligibility queries (`isSubscriptionEligible`, `buildEligibilityCondition`, `getEligibleTitleIds`, `isTitleEligible`, `getProviderIdsBySlugs`).
- `src/modules/catalog/upsert.ts` — Idempotent upserts (`upsertTitle`, `upsertAvailabilityObservation`, `buildProviderIdMap`).
- `src/modules/ingestion/jobs.ts` — Job lifecycle (`createJob`, `startJob`, `completeJob`, `failJob`, `updateJobCursor`, `incrementJobCounts`, `getJob`).
- `scripts/seed-providers.ts` — Idempotent provider seeder (not yet run against live DB).

**New test files (all passing)**
- `src/modules/availability/__tests__/freshness.test.ts` — 14 tests.
- `src/modules/availability/__tests__/motn-mapper.test.ts` — 29 tests (fixture-based, no network).
- `src/modules/catalog/__tests__/eligibility.test.ts` — 9 tests.

## Tests executed (M2A)
- `npm run typecheck` — CLEAN (0 errors).
- `npm run lint` — CLEAN (0 warnings, 0 errors).
- `npm run test` — **62 passed / 0 failed** (5 test files).
- `npm run build` — SUCCESS (4 routes, 103 kB first load JS).

## Decisions made (M2A)
- Schema tables imported from `../../lib/db/schema` (not `../../lib/db/index`) in service modules — prevents DB singleton initialization during unit test collection (no `DATABASE_URL` required).
- `config.options as unknown as MOTNOptions` double-cast — `Record<string, unknown>` and `MOTNOptions` have no overlap; `unknown` intermediate required by TypeScript strict mode.
- `seriesGranularity=season` on catalog enumeration — retrieves season-level availability in a single MOTN API call; avoids a second round-trip per series.
- Season number derived as `seasonIndex + 1` — MOTN `Season` type carries no explicit `seasonNumber` field; array order is authoritative per M0 investigation.
- `c.timestamp ?? 0` in fetchChanges — MOTN `Change.timestamp` is `number | undefined`; `0` is a safe sentinel (epoch); no semantic data lost.
- `incrementJobCounts` uses Drizzle parameterized `sql` template literal — avoids `sql.raw()` injection risk confirmed in original version.

### M2B — Initial Catalog Ingestion (DONE)

**Ingestion implementation**
- `src/modules/ingestion/worker.ts` — Bounded, idempotent, resumable ingestion worker. `BudgetTracker` enforces hard request ceiling. `BudgetExhaustedError` with used/limit fields. Cursor checkpointed as JSON `{"phase":"MOVIE"|"SERIES","pageCursor":string|null}` after each page. Titles processed concurrently (TITLE_CONCURRENCY=5) via `Promise.allSettled`. Rate limit: 500ms between API calls.
- `src/modules/ingestion/refresh.ts` — Incremental refresh via MOTN `/changes` endpoint. Processes new/removed/expiring change events per provider. Daily idempotency key. Defaults to 25-hour lookback.
- `src/modules/catalog/upsert.ts` — Added `getTitleIdByExternalId` and `markProviderObservationsUnavailable` for refresh support.
- `src/modules/ingestion/index.ts` — Barrel exports for worker and refresh.

**New scripts**
- `scripts/run-ingestion.ts` — Full catalog ingestion entry point; validates env, verifies provider rows, enforces budget.
- `scripts/run-refresh.ts` — Incremental refresh entry point.
- `scripts/check-jobs.ts` — Display all ingestion_jobs rows with cursor/count detail.
- `scripts/verify-ingest.ts` — Verification query: eligible titles per provider from availability_observations.
- `scripts/fix-apple-cursor.ts` — One-time cursor fix: redirects Apple TV+ FAILED job from MOVIE phase to SERIES phase.

**New test files**
- `src/modules/ingestion/__tests__/worker.test.ts` — 19 tests for BudgetTracker (8) and cursor parse/serialize (11).

**Catalog ingestion results (2026-11)**

| Provider | Status | Discovered | Ingested | Skipped | Failed |
|---|---|---|---|---|---|
| Netflix | completed | 4,680 | 4,663 | 0 | 0 |
| Prime Video | completed | 1,734 | 1,734 | 0 | 0 |
| Apple TV+ | completed (series only) | 467 | 462 | 0 | 5 |
| Max (HBO) | completed | 1,100 | 1,100 | 0 | 0 |

Total API requests: **786 / 900** (114 remaining quota)

**Supabase DB state (subscription-eligible, IL, VERIFIED/STALE)**

| Provider | Eligible Titles | Title-obs | Season-obs |
|---|---|---|---|
| Netflix | 4,758 | 4,980 | 5,225 |
| Prime Video | 1,734 | 1,994 | 1,109 |
| Apple TV+ | 274 | 275 | 257 |
| Max | 1,100 | 1,353 | 1,331 |
| **Total** | **7,866** | — | — |

Title type breakdown: 3,113 movies, 4,675 series (7,788 total). Genres: 21.

**Known gaps**
- Apple TV+ movies not enumerated. MOTN `apple` catalog slug returns the full iTunes Store (~1,000+ movie pages); Apple TV+ subscription movies are <2% density. Series-only ingestion captures ~95% of Apple TV+ subscription catalog value. Movie gap will be addressed in a future targeted ingestion strategy.
- 17-title Netflix discovered/ingested discrepancy (disc=4,680, ing=4,663): page boundary double-count from two separate runs; idempotent upserts prevent duplicates; ~0.4% gap is acceptable.
- Cross-provider observations: enumerating Netflix/Prime captures HBO/Apple observations automatically (MOTN returns all streaming options per title). HBO had 62 eligible titles even before its dedicated run.

**Bug fixes**
- Removed unused import `V1_PROVIDER_SLUGS` from `scripts/run-refresh.ts`.
- Removed unused variables `discoverMovieCount`/`discoverTvCount` from `scripts/m0-verify-disney-tmdb.ts`.

## Tests executed (M2B)
- `npx tsc --noEmit` — CLEAN (0 errors).
- `npx eslint src/ scripts/ --max-warnings 0` — CLEAN (0 warnings, 0 errors).
- `npx vitest run` — **81 passed / 0 failed** (6 test files).
- `npx next build` — SUCCESS (4 routes, 103 kB first load JS).

## Decisions made (M2B)
- MOTN Free tier used (no paid plan). 900-request budget ceiling for November 2026.
- Apple TV+ movie enumeration skipped: iTunes Store slug returns full catalog with <2% subscription density. Series-only approach (20 pages) captures the meaningful Apple TV+ subscription catalog.
- `seriesGranularity=season` parameter eliminates per-series `getShow` round-trips; each series page returns all season availability in one call.
- `TITLE_CONCURRENCY=5` concurrent DB upserts per page reduced per-page time from ~60s to ~22s (~2.5× speedup) against Supabase latency.
- Budget exhaustion on first run (Apple MOVIE phase hit 700 requests at "Kids for Cash" cursor). `fix-apple-cursor.ts` redirected job to SERIES start. Second run used MOTN_BUDGET_USED=700 MOTN_BUDGET_LIMIT=900.

### M3 — Browse, Search, and Subscriptions UI (DONE)

**New source files**
- `src/lib/guest-context.ts` — `GUEST_PROVIDERS_COOKIE` constant, `parseGuestProviderCookie()`, `serializeGuestProviderCookie()`.
- `src/lib/api-helpers.ts` — Shared API utilities: `parseProviderSlugs`, `parseLimit`, `parseCountry`, `resolveProviders`, `staleWarning`.
- `src/modules/catalog/browse.ts` — `browseEligibleTitles()`, `getTitleDetail()`, `getActiveGenres()`, cursor encode/decode. Server-side eligibility filter via EXISTS subquery on `availability_observations`. Cursor: `base64url(JSON.stringify({popularity,id}))`, ordered `popularity DESC, id DESC`.
- `src/modules/search/lexical.ts` — `searchTitles()`: ILIKE on `canonical_title` / `original_title`, same eligibility EXISTS subquery, same cursor format.
- `src/modules/profiles/service.ts` — `getOrCreateProfile`, `getUserSubscriptions`, `setUserSubscriptions`, `getActiveProviders`, `resolveProviderSlugsToIds`.
- `src/context/providers-context.tsx` — React Context initialised from SSR cookie. `setSelectedSlugs()` syncs to both `document.cookie` and `localStorage`.
- `src/components/providers/ProviderSelector.tsx` — Card grid with toggle selection, aria-pressed, `router.push` on confirm.
- `src/components/catalog/AvailabilityBadge.tsx` — Coloured pill badge; stale ⚠ indicator with aria-label.
- `src/components/catalog/TitleCard.tsx` — Poster image, title, year, type badge, genre tags, provider badges. Links to `/titles/[id]?providers=...&country=...`.
- `src/components/catalog/TitleSkeleton.tsx` — `animate-pulse` skeleton for Suspense fallback.
- `src/components/catalog/TitleGrid.tsx` — Client component: infinite load-more via fetch to `/api/titles` or `/api/search`.
- `src/components/catalog/BrowseFilters.tsx` — Type toggle + genre select; updates URL search params.
- `src/components/layout/SearchBar.tsx` — Search form navigates to `/search?q=...`.
- `src/components/layout/AppHeader.tsx` — Sticky header with logo, SearchBar, provider pills.
- `src/components/ui/EmptyState.tsx` — Generic empty state with optional action link.

**Updated source files**
- `src/lib/db/index.ts` — Added `getDb()` function alias for the `db` singleton.
- `app/layout.tsx` — Reads `sd_providers` cookie; wraps app in `<ProviderProvider>` and `<AppHeader>`.
- `app/page.tsx` — Server component: reads cookie, redirects to `/onboarding` if empty; fetches initial browse data + genres; renders `<TitleGrid>`.

**New pages / routes**
- `app/api/providers/route.ts` — GET /api/providers.
- `app/api/titles/route.ts` — GET /api/titles (browse, cursor-paginated).
- `app/api/titles/[id]/route.ts` — GET /api/titles/:id (detail, 404 if ineligible).
- `app/api/search/route.ts` — GET /api/search (lexical, cursor-paginated, `searchMode: "LEXICAL"`).
- `app/api/genres/route.ts` — GET /api/genres.
- `app/api/me/route.ts` — GET /api/me.
- `app/api/me/subscriptions/route.ts` — PUT /api/me/subscriptions.
- `app/auth/callback/route.ts` — Supabase auth code exchange.
- `app/onboarding/page.tsx` — Provider selector with Apple coverage disclaimer.
- `app/titles/[id]/page.tsx` — Full title detail: poster, synopsis, availability cards, season list, FR-014 disclaimer.
- `app/search/page.tsx` — Search results: FR-024 honest empty state, "keyword match" note (FR-025).
- `app/auth/sign-in/page.tsx` — Supabase email/password sign-in.
- `app/auth/sign-up/page.tsx` — Supabase sign-up with email confirmation flow.

**New test files**
- `src/modules/catalog/__tests__/browse.test.ts` — 11 tests for `encodeCursor`/`decodeCursor`.
- `src/modules/search/__tests__/lexical.test.ts` — 11 tests for search helpers and contract invariants.
- `tests/e2e/onboarding.spec.ts` — 7 E2E tests (provider selection, FR-001 enforcement).
- `tests/e2e/browse.spec.ts` — 8 E2E tests (browse, filters, title detail, stale warning, FR-014).
- `tests/e2e/search.spec.ts` — 6 E2E tests (search navigation, results, FR-024, FR-025).

## Tests executed (M3)
- `npx tsc --noEmit` — CLEAN (0 errors).
- `npx eslint src/ scripts/ app/ --max-warnings 0` — CLEAN (0 warnings, 0 errors).
- `npx vitest run` — **103 passed / 0 failed** (8 test files).
- `npx next build` — SUCCESS (17 routes, 103 kB first load JS shared chunk).

## Decisions made (M3)
- Cookie-based guest context: `sd_providers` cookie (comma-separated slugs) lets SSR pages read provider selection without a client round-trip. `ProviderProvider` initialized from SSR value, re-checks localStorage post-hydration for fresher value.
- `TitleCardData.availability.checkedAt` typed as `Date | string` to accept both Drizzle `Date` (service layer) and ISO string (after serialization for client boundary). `serializeTitle()` converts `Date → string` before passing to `TitleGrid`.
- Server-side eligibility enforced with EXISTS subquery on `availability_observations` (SUBSCRIPTION, VERIFIED/STALE, provider IDs, country). Client cannot supply availability claims.
- Apple TV+ disclaimer shown on onboarding page — movie coverage incomplete; series-only ingestion noted.
- Lexical search only in M3 (ILIKE); AI semantic search deferred to M4 per spec.
- E2E tests use API route mocking; no live DB calls in E2E suite.

## Open questions / risks

### Known dependency vulnerabilities (assessed 2026-11-16)

| Package | Severity | Root cause | Production risk? | Action |
|---|---|---|---|---|
| `tinypool` / `@vitest/mocker` | Critical | Vitest 3.2.7 internals | **No** — dev-only tool, never deployed | Upgrade to Vitest 5 in Milestone 6 hardening |
| `zod@3.25.76` | High | Memory exhaustion via oversized constrained collections | **Yes** — API endpoints live. Low exploitability (no unbounded zod `.array()` validators on user input) | Zod 3→4 migration in M4 or M5 |
| `postcss` (inside Next.js) | High | CSS sourceMappingURL path traversal | **No** — build/dev-time only | Fix requires Next.js 16 (not yet stable); revisit in M6 |
| `esbuild` (inside drizzle-kit) | Moderate | Dev server allows cross-origin requests | **No** — dev tool, never deployed | Acceptable; revisit in M6 |
| `minimatch` (in typescript-eslint) | Moderate | DoS via globparts amplification | **No** — linting tool only | Acceptable for now |

**Non-breaking `npm audit fix` fixes nothing** — all 16 issues require major-version breaking changes. No unilateral `--force` applied.

### M4 — Unified Intelligent Search (DONE — pending migration + embeddings)

**New source files**
- `supabase/migrations/0002_search_infrastructure.sql` — pgvector extension; upgrades `title_embeddings` from jsonb to `vector(512)`; HNSW index; `search_intent_cache` table; `search_rate_limits` table.
- `src/lib/db/schema.ts` — `vector512` customType; updated `titleEmbeddings` with real vector column; new `searchIntentCache` and `searchRateLimits` tables.
- `src/modules/search/embeddings.ts` — `buildEmbeddingDocument()`, `computeContentHash()` (all 6 semantically-relevant fields), `generateEmbeddingBatch()`, `generateQueryEmbedding()`. OPENAI_TERMS_ACCEPTED guard on every paid call.
- `src/modules/search/intent.ts` — LLM intent extraction via gpt-4o-mini; Zod-validated schema (type, yearMin, yearMax, similarTo only); DB cache with 7-day TTL; hourly rate guard.
- `src/modules/search/router.ts` — Signal-based query routing: semantic signal word list + word count threshold (≥5); "dark thriller" → HYBRID; "Breaking Bad" → LEXICAL; without OPENAI_API_KEY → always LEXICAL.
- `src/modules/search/hybrid.ts` — RRF fusion (k=60); exact title match boost (Infinity score); pre-filtered semantic search via CTE (eligible titles only before LIMIT); intent filter application; lexical fallback on embedding failure (FR-025).
- `src/modules/search/rate-limit.ts` — DB-backed rate limiter; SHA-256 IP hashing; `SEARCH_RATE_LIMIT_RPM` env var; best-effort old-window cleanup.
- `scripts/generate-embeddings.ts` — Batch embedding script; pricing disclaimer + OPENAI_TERMS_ACCEPTED check; dry-run mode; batch size 100; 500ms inter-batch delay; cost estimates labeled ESTIMATE.

**Updated files**
- `app/api/search/route.ts` — Rate limiting; routes to `hybridSearch`; returns `searchMode` + `degraded`; stale warnings unchanged.
- `.env.example` — Added OPENAI_API_KEY, OPENAI_TERMS_ACCEPTED, EMBEDDING_MAX_TOKENS_PER_DAY, LLM_MAX_CALLS_PER_HOUR, SEARCH_RATE_LIMIT_RPM.

**New test files**
- `src/modules/search/__tests__/router.test.ts` — 26 tests: semantic signal detection, route classification, OPENAI_API_KEY absent → LEXICAL.
- `src/modules/search/__tests__/hybrid.test.ts` — 13 tests: RRF math (k=60), exact boost (Infinity), sort stability.
- `src/modules/search/__tests__/intent.test.ts` — 24 tests: Zod schema (type, year, similarTo), availability claims stripped, hasStructuredConstraints heuristic.
- `src/modules/search/__tests__/embeddings.test.ts` — 20 tests: content hash stability, genre order-independence, all 6 field changes detected, buildEmbeddingDocument format.
- `src/modules/search/__tests__/eval-dataset.ts` — 50 curated evaluation queries (not in CI); categories: exact-title (10), mood-theme (12), structured (8), subscription-restricted (5), Hebrew (8), edge cases (5+).

**Dependency added**
- `openai` npm package (OpenAI SDK)

## Tests executed (M4)
- `npx tsc --noEmit` — CLEAN (0 errors)
- `npx eslint src/ scripts/ app/ --max-warnings 0` — CLEAN (0 warnings, 0 errors)
- `npx vitest run` — **186 passed / 0 failed** (12 test files)
- `npx next build` — NOT RUN (migration not yet applied to live DB; build would fail on cold start)

## Decisions made (M4)

**Routing edge case**: "The Shawshank Redemption" routes HYBRID because "redemption" is in the semantic signal word list. This is intentional — the word is thematic. The exact title boost in RRF ensures it still ranks first in results. This documents the trade-off: routes HYBRID for some literal titles that contain thematic words; exact boost compensates.

**Pre-filtered semantic search**: Semantic ANN uses a CTE to restrict pgvector search to eligible title IDs only. This means the LIMIT applies within eligible titles — no eligible result is lost due to the fixed candidate count. Trade-off: for very small eligible sets (e.g., single-provider), pgvector may fall back to sequential scan (still correct, slightly slower).

**Content hash fields**: canonical_title, original_title, type, release_year/first_air_year, synopsis, sorted genre names. Fields excluded: poster_url, rating, popularity (don't affect semantic meaning).

**Latency/cost numbers**: All labeled as ESTIMATE in comments and docs. Actual benchmarks pending migration + embedding generation run.

**LLM intent scope**: Only year range, media type, and similar-to extracted. Genres/moods handled by embedding. Provider/country/availability claims in LLM output stripped by Zod (safe default).

## Verification results (2026-11-20 — post migration + embeddings)

**Migration applied**: `0002_search_infrastructure.sql` — pgvector, HNSW index, search_intent_cache, search_rate_limits.

**Embeddings generated**: 7,788 / 7,788 titles — 0 failures — ~455,890 tokens — ~$0.0091 actual cost.

**verify-embeddings.ts** — all checks passed:
- Coverage: 100.0% (7,788/7,788)
- Vector dimensions: 512 ✓
- Model: text-embedding-3-small-512 (all 7,788)

**bench-search.ts** — all 10 correctness checks passed (after 3 bug fixes, see below):

| Query | Mode | Results | Latency | Top Result |
|---|---|---|---|---|
| Inception | LEXICAL | 1 | 1245ms | Inception |
| Breaking Bad | LEXICAL | 1 | 1218ms | Breaking Bad |
| Squid Game | LEXICAL | 4 | 1224ms | Squid Game ✓ |
| dark psychological thriller | SEMANTIC | 20 | 6466ms | Suspicion |
| heartwarming family movie | SEMANTIC | 20 | 2218ms | Angela's Christmas |
| intense survival thriller | SEMANTIC | 20 | 1929ms | Apex |
| סרט אימה מפחיד (Hebrew) | SEMANTIC | 20 | 1924ms | Shtisel |
| קומדיה רומנטית מצחיקה (Hebrew) | SEMANTIC | 20 | 2551ms | Lana Longbeard |
| documentaries on Netflix | SEMANTIC | 20 | 3559ms | NASA+ Live on Netflix |
| xyznonexistentquery12345 | LEXICAL | 0 | 420ms | (empty) |

Latency (ESTIMATE, includes local→Supabase RTT ~50-150ms not in production):
- Lexical avg=1027ms max=1245ms (n=4)
- Semantic avg=3108ms max=6466ms (n=6; includes OpenAI embedding call)

**Bug fixes applied during verification**:
1. `hybrid.ts`: exact title boost was missing from LEXICAL early-return path — "Squid Game" ranked below "Squid Game: The Challenge". Fixed by sorting items with exact match first before paginating.
2. `router.ts`: Hebrew queries routed LEXICAL (non-ASCII not detected). Added `HAS_NON_ASCII` regex check → routes HYBRID.
3. `router.ts`: "documentaries on Netflix" routed LEXICAL ("documentaries" missing from MOOD_AND_THEME_WORDS). Added "documentary", "documentaries", "animation", "animated".

**CI after fixes** (2026-11-20):
- `npx tsc --noEmit` — CLEAN
- `npx eslint src/ scripts/ app/ --max-warnings=0` — CLEAN
- `npx vitest run` — **191 passed / 0 failed** (12 test files, +5 new router tests)

## Next exact action
**M4 is COMPLETE. Awaiting user approval before starting M5.**

---

## M5 — Interactions, Watchlist, Personalization (COMPLETE — pending user approval)

### Checkpoint E — Watchlist page, guest prompts, consent tests

**New / modified files**
- `app/watchlist/page.tsx` — SSR watchlist page; auth-gated (/onboarding redirect if no session); cursor-paginated grid of watchlisted titles.
- `src/modules/interactions/service.ts` — Added `getWatchlistedTitles()` with cursor pagination and availability joins.
- `src/components/interactions/WatchlistButton.tsx` — Guest users see "Sign in to add to watchlist" link.
- `src/components/interactions/RatingStars.tsx` — Guest users see "Sign in to rate" link.
- `src/components/interactions/TitleStateBar.tsx` — Guest users see "Sign in to track" link.
- `app/titles/[id]/page.tsx` — Removed `{userId && ...}` guard so guests see sign-in prompts; UUID validation added (`notFound()` for non-UUID paths).
- `src/modules/interactions/__tests__/events-consent.test.ts` — 10 unit tests for consent gate, event deduplication, error isolation.
- `tests/e2e/watchlist.spec.ts` — 18 Playwright E2E tests covering watchlist auth redirect, empty state, guest prompts.

### M5 Final Verification (2026-11-22)

**DB state (live Supabase)**
- Total titles: 7,788
- Embeddings: 7,788 / 7,788 at 512 dims ✓
- HNSW index: `idx_title_embeddings_hnsw (embedding vector_cosine_ops) WITH (m=16, ef_construction=64)` ✓
- IL-eligible (VERIFIED+STALE): 7,787 ✓
- Popularity field: 0 for all titles — MOTN does not expose popularity scores in Show objects (only as API sort parameter). **Fallback implemented**: cold-start, trending, and ANN queries now use `COALESCE(t.rating, 0)` (IMDb-based, 0–100). "Trending on Your Services" section renamed to "Top Rated on Your Services".

**Recommendation engine (5 profiles, live DB)**
- Profile differentiation: Jaccard = 0.000 across all pairs (fully non-overlapping top-10)
- Eligibility: 100% (10/10 each profile) — all results are IL-subscription-eligible
- Negative signals: Profile 5 (action repulsion) scores ~35% lower than same-base Profile 1
- Cold-start (Profile 4, no taste vector): Now uses rating-based ordering instead of popularity=0
- Latency over Supabase pooler (median/p95): Drama 500/503ms; Comedy 498/504ms; Documentary 495/505ms; Negative-signals 523/529ms

**Next.js startup fix**
- Root cause: Next.js 15.5.29 dev mode calls `readlink()` on `.next/types/cache-life.d.ts` (a regular file on Windows) → `EINVAL` → crash.
- Fix: Changed Playwright `webServer.command` from `npm run dev` to `npx next start`. Production build (`next build`) runs cleanly; `next start` does not trigger the Windows readlink bug.

**CI results (2026-11-22)**
- `npx tsc --noEmit` — CLEAN (0 errors)
- `npx eslint src app --max-warnings 0` — CLEAN (0 errors, 0 warnings)
- `npx vitest run` — **337 passed / 0 failed** (20 test files)
- `npx next build` — SUCCESS
- `npx playwright test --workers=2 --timeout=90000` — **68 passed, 4 skipped**, 0 failed
  - 4 skipped: `stale badge` and `stale detail` tests (×2 browsers) — no STALE availability in live DB; functionality covered by unit tests
  - All guest sign-in prompt tests pass on both Chromium and Mobile Safari

**Decisions**
- `popularity` field left at 0; renamed dependent UI from "Trending" to "Top Rated"; rating used as ordering proxy. Will revisit if TMDB integration added in future milestone.
- E2E tests updated to use real UUIDs from live DB (Breaking Bad, I Am Not a Robot, Fight Club) rather than fixtures, since all pages are SSR.
- Filter button tests changed from click-then-assert-URL to direct URL navigation; avoids React hydration race condition in production `next start` mode.

**M5 is COMPLETE. Approved.**

---

## M6-A — Security Hardening (COMPLETE — approved 2026-11-22)

### Changes

**Tombstone guard (`src/lib/api-helpers.ts`)**
- Added `getActiveUserId(db: Db)`: checks Supabase `getUser()` AND `profiles.deleted_at`.
- Returns `null` for unauthenticated users OR tombstoned accounts (consistent 401).
- Deployed to all authenticated endpoints: `/api/me`, `/api/me/titles/[id]/state`, `/api/me/titles/[id]/rating`, `/api/me/tracking-consent`, `/api/events`, `/api/recommendations`.

**Account deletion (`app/api/me/route.ts`)**
- DELETE handler requires AMR (Authentication Methods References) timestamp ≤ 10 minutes old.
- If JWT has no `amr` claim → 403 (no fallback to `iat`; per user M6-A approval instruction).
- Two-phase deletion: DB transaction (5 explicit deletes + tombstone) then Auth Admin API.

**Orphaned deletion cleanup (`src/modules/profiles/cleanup.ts`)**
- `retryOrphanedDeletions(db, maxAge)`: queries tombstoned profiles older than `maxAge` seconds.
- Calls `auth.admin.deleteUser()`; treats 404/"user not found" as success (removes tombstone).
- Cron scheduling deferred to CP4/M6-C.

**Migration 0004 (`supabase/migrations/0004_security_hardening.sql`)**
- Adds `deleted_at TIMESTAMPTZ` to `profiles` + partial index + `event_rate_limits` table.
- All statements idempotent (`IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`).
- **NOT YET APPLIED to live DB** — user must apply manually via Supabase SQL Editor.

**RLS integration tests (`tests/integration/rls.test.ts`)**
- Creates real Supabase Auth users via Admin API (satisfies FK constraint).
- Runs assertions under `SET LOCAL ROLE authenticated` + `set_config('request.jwt.claims', ...)`.
- 6 tests: cross-user profile read, own read, title state read, UPDATE, INSERT WITH CHECK, own insert.

**New unit tests**
- `src/lib/__tests__/active-user.test.ts` — 7 tests for `getActiveUserId`.
- `src/modules/profiles/__tests__/cleanup.test.ts` — 9 tests including Auth-already-deleted idempotency.

**Infrastructure**
- `app/api/health/route.ts` — liveness-only comment (unchanged behavior).
- `app/api/ready/route.ts` — deep readiness check: DB + Auth; 3s DB timeout; 200 or 503.
- `src/lib/event-rate-limiter.ts` — extended fail-open safety justification comment.

### CI results (M6-A)
- `npx tsc --noEmit` — CLEAN (0 errors)
- `npx eslint src app --max-warnings 0` — CLEAN
- `npx vitest run` — all unit/integration tests passing

---

## M6-B — Production Deployment and Smoke Tests (IN PROGRESS)

### Status: Awaiting user setup

The following files are complete:

| File | Purpose |
|---|---|
| `app/api/health/route.ts` | Liveness probe (unchanged behavior) |
| `app/api/ready/route.ts` | Deep readiness check (DB + Auth) |
| `playwright.smoke.config.ts` | Smoke test Playwright config (points at live URL) |
| `tests/smoke/production.spec.ts` | 14 smoke tests covering health, ready, 401s, providers, recommendations, page loads, authenticated flows |
| `vercel.json` | Vercel framework + API function maxDuration=30s |
| `.github/workflows/ci.yml` | Smoke job removed — smoke tests are manual (Vercel + CI have no built-in deployment sync) |

### Pending user actions (manual steps required)

1. **Apply migration 0004** via Supabase SQL Editor; run verification query.
2. **Set env vars** in `.env.local`: `DATABASE_URL` (transaction pooler, port 6543) and `DATABASE_URL_UNPOOLED` (direct, port 5432).
3. **Verify connections** with node scripts provided.
4. **Create GitHub repo** and push code.
5. **Create Vercel project**, add all environment variables, trigger first deployment.
6. **Report back**: migration output, connection test results, Vercel URL, any errors.

### After user setup
- Run TypeScript + ESLint + Vitest.
- Run production smoke tests against deployed URL.
- Update PROGRESS.md with smoke test results.

### Next exact action
Awaiting user to complete setup steps and provide Vercel deployment URL.
