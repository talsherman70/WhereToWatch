# Streaming Discovery — Software Requirements & Technical Specification

**Version:** 1.1 | **Status:** Implementation baseline, subject to Milestone 0 feasibility gate | **Date:** 2026-11-14 | **Updated:** 2026-11-16

## 1. Purpose and product definition

Build an Israel-first, mobile-first progressive web app (PWA) that helps users discover movies and television shows **included in their selected streaming subscriptions**. Users can search by title, browse categories, describe what they want in natural language, and receive personalized recommendations. The application must never present unverified streaming availability as confirmed.

**v1 providers:** Netflix, HBO Max, Apple TV+, Amazon Prime Video. **Initial territory:** Israel (`IL`). Architecture must permit additional countries and providers. **Disney+ deferred to v2:** Disney+ is live in Israel but absent from Movie of the Night's IL coverage (the sole v1 data source); will be added when MOTN adds the `disney` slug for IL, or via a separate adapter in v2. **Phase 2 candidates (not MVP):** Disney+, HOT, yes, Cellcom TV, Partner TV, STING+.

**Success criterion:** A guest selects subscriptions and discovers actual eligible titles; a registered user can retain subscriptions and preferences, provide feedback, and receive recommendations. All availability statements are sourced, dated, and qualified.

## 2. Scope, priorities, and non-goals

### 2.1 MVP (P0)
- Responsive PWA; guest onboarding with mandatory selection of >=1 service before browsing; registered accounts with one profile per account.
- Catalog of movies and series; large initial ingestion of **eligible, source-discoverable** titles; browsing, details, genre filtering, unified search.
- Provider/country/subscription availability filter; distinguish subscription streaming from rent/buy; series-level and season-level data when available.
- AI-assisted natural-language search combining structured interpretation and semantic retrieval; deterministic availability checks.
- Personalized homepage: Recommended for You, Trending on Your Services, Because You Liked…, Explore by Genre.
- Explicit genre preferences; behavior-informed recommendations; 1–5 ratings, optional written feedback, watchlist, manually marked watched, hide title.
- Availability freshness/provenance; graceful fallback on provider outages; unit/integration/E2E testing; managed deployment.

### 2.2 Deferred (P1/P2, not MVP)
- Conversational follow-up search, multiple user profiles, social/watch-together matching, subscription optimization, native apps.
- **Disney+:** deferred to v2. Re-evaluate when Movie of the Night adds IL coverage for the `disney` slug, or implement a TMDB Watch Providers adapter at that point. The adapter interface is designed to accommodate Disney+ without code changes to search/browse/recommendation modules.
- Israeli domestic TV providers until coverage and lawful access are independently verified.
- Automated proof of watching; subscription-provider account connections; payment processing; custom-trained ML model.

### 2.3 Constraints and assumptions
- Free tiers and minimal metered API spending are preferred; no paid service is authorized by this spec.
- External catalog/availability access, completeness, license, storage permission, refresh terms, and deep-link coverage **are unverified**. They must be evaluated in Milestone 0. TMDB/JustWatch-derived information is a *candidate*, not a confirmed solution.
- Availability may depend on territory, subscription tier, season, and time. If the data source cannot validate tier, do not imply that all tiers include a title.
- Country defaults to `IL` for MVP; country code remains explicit in schema and APIs. No geolocation-based entitlement claim.
- Treat initial catalog size as an outcome of lawful source enumeration, not a promised numeric coverage target.

## 3. Actors and user journeys

**Guest:** First visit -> select >=1 provider -> optionally select genres -> browse/search -> view availability -> optionally create account. Persist guest settings locally; if user signs up, offer an explicit migration of guest subscriptions/preferences (avoid silent merge).

**Registered user:** Sign in -> manage subscriptions and preferences -> search and discover -> save/rate/hide/mark watched -> receive evolving recommendations.

**Operator:** Run initial ingestion, inspect coverage and freshness, retry failed jobs, review costs/errors, and disable unhealthy adapters.

## 4. Functional requirements

Each `FR-*` is mandatory for MVP unless labeled otherwise. Acceptance checks are detailed in §13.

### 4.1 Accounts and onboarding
- **FR-001** Guest browsing shall require at least one selected provider; before selection show onboarding, not an empty catalog.
- **FR-002** Guests may browse without creating an account. Save subscriptions, country, and optional preferences in local storage; avoid collecting guest PII.
- **FR-003** Registered users authenticate using Supabase Auth; one profile per account. Store account settings server-side and enforce ownership on every mutation.
- **FR-004** Users can add/remove subscriptions manually. If all are removed, return to subscription selection; do not show results across all services implicitly.
- **FR-005** Users can choose preferred genres; optional during onboarding; absence of genres triggers popularity/trending fallback.

### 4.2 Catalog and availability
- **FR-010** Show movies and TV series with canonical title, alternate/original title where supplied, type, synopsis, artwork, genres, year, runtime where appropriate, and attribution required by data license.
- **FR-011** Every availability observation must record country, provider, offer type (`SUBSCRIPTION`, `RENT`, `BUY`, `UNKNOWN`), source, source timestamp/last verification, and status (`VERIFIED`, `STALE`, `UNVERIFIED`, `UNAVAILABLE`). Never show rental/purchase as included.
- **FR-012** Only titles with subscription-streaming availability for at least one user-selected provider in the configured country may appear in browse, search, and recommendations. Previously verified but now stale entries may appear **with explicit warning and last-checked timestamp**; never-verified records must not be represented as available. Unknown/negative availability must not qualify.
- **FR-013** If an upstream source is unavailable, continue serving eligible cached verified/stale records with appropriate warnings. Do not promote unknown records or invent availability.
- **FR-014** For series, store season-level availability when supplied and verified. If only series-level information exists, label it as such and do not claim every season is included.
- **FR-015** Display a title-specific Watch Now deep link only when a supported source supplies a valid verified URL; otherwise provide a clearly labeled provider search link only when an approved URL pattern exists. No fabricated deep links.
- **FR-016** Title detail views shall explain the eligible provider(s), availability scope, verification freshness, and ambiguity (e.g. tier or season).

### 4.3 Search and discovery
- **FR-020** Provide a single unified search bar supporting exact/fuzzy title matching, genres, and natural-language requests.
- **FR-021** Route simple searches through deterministic lexical/structured search without LLM calls; invoke LLM interpretation only for complex requests, with bounded latency, cost, and caching.
- **FR-022** Parse natural language into a validated typed query structure (e.g. genres, year range, mood/themes, content type, similar-to title). Unsupported constraints must be disclosed or ignored safely, never silently fabricated.
- **FR-023** Combine lexical, structured, and embedding similarity retrieval, then apply mandatory provider/country/offer-type availability filtering before returning results. Personalization may rerank only eligible results.
- **FR-024** If there are no eligible results, show an honest empty state; do not display titles outside the user's subscriptions as matching results.
- **FR-025** If LLM/embedding services fail, fall back to conventional title/genre search and communicate reduced functionality without breaking the app.
- **FR-026** Paginate search/browse results; provide stable ordering and accessible filter controls.

### 4.4 Personalization and feedback
- **FR-030** Show personalized and trending homepage sections restricted to selected providers. Cold start: explicit genre preferences + eligible trending/popularity, or eligible trending/popularity alone.
- **FR-031** Use a hybrid recommender: semantic content similarity, explicit preferences, observed interactions, and quality/popularity. Keep ranking deterministic and explainable; weights are configurable and **not finalized**.
- **FR-032** Exclude titles manually marked watched from recommendation sections (not from explicit title searches). Exclude hidden titles from recommendation sections; do not silently hide them from direct title searches.
- **FR-033** Collect user searches, result clicks, title views, watchlist additions/removals, ratings, and explicit watched/hidden changes as permitted. A provider link click is **not** proof of watching.
- **FR-034** Registered users can give 1–5 star ratings and optional written feedback. Low ratings downrank similar recommendations; explicit hide action provides stronger exclusion.
- **FR-035** Users can manage watchlist, manually mark watched/unwatched, and hide/unhide titles. Changes must be reversible.
- **FR-036** Display a short, accurate recommendation rationale where supported (e.g. genre overlap); do not invent causal explanations.
- **FR-037** Guests may receive session/local personalization; only authenticated users have durable server-side histories.

### 4.5 Operations
- **FR-040** Initial catalog import shall support bulk enumeration of eligible titles where permitted by source, bounded concurrency, checkpoints, resume, retries, and idempotent upserts.
- **FR-041** Refresh availability asynchronously according to configurable TTL/priority. Do not refresh on every user request.
- **FR-042** Generate/store embeddings in batches for newly ingested or materially changed titles; avoid regeneration for unchanged normalized content.
- **FR-043** Operators can inspect job status, processed/failed counts, coverage by provider, last refresh, and error reason using protected logs/CLI or dashboard (full admin UI not required).
- **FR-044** Record source attribution and source-specific terms; adapters must be replaceable without changing search/business logic.

## 5. Non-functional requirements

- **NFR-001 Security:** Server-side credentials only; authorization on all user records; RLS or equivalent enforced and tested; validate input; rate-limit abusive endpoints; avoid logging tokens or sensitive user text unnecessarily.
- **NFR-002 Privacy:** Minimize personal data, define retention for interaction logs, support account deletion and deletion of user data, and provide a clear privacy notice before production use. No silent tracking beyond necessary operation.
- **NFR-003 Accessibility:** Keyboard navigable, semantic labels, sufficient contrast, responsive layout, target WCAG 2.2 AA for core journeys.
- **NFR-004 Performance targets (initial, to benchmark):** p95 cached conventional search <1.5s and title detail <1.5s under defined test load; p95 AI search <6s when upstream available; meaningful loading states. Targets are engineering objectives, not provider guarantees.
- **NFR-005 Reliability:** Upstream API/AI outage does not take down cached browse/basic search. Bounded retries, exponential backoff, circuit breakers or equivalent, no infinite loops.
- **NFR-006 Scalability:** Paginated indexed queries; bounded worker concurrency; no long-running import inside Vercel request handlers.
- **NFR-007 Cost:** Free-tier-first design; explicit spending caps, metering, caching, batch processing; stop/alert on thresholds. Document costs before enabling billable services.
- **NFR-008 Observability:** Structured logs, job metrics, API latency/error tracking, ingestion/embedding counters, no sensitive payload logging by default.
- **NFR-009 Maintainability:** TypeScript strict mode, module boundaries, migrations, typed validation, documented contracts, reproducible local setup.
- **NFR-010 Quality:** Unit, integration, E2E tests in CI; no external paid API required for routine CI.

## 6. Architecture and technology baseline

- **UI + application server:** Next.js (App Router), React, TypeScript; mobile-first PWA. Use server route handlers/server actions with explicit service-layer boundaries; do not put business logic in React components.
- **Styling:** Tailwind CSS with accessible component patterns.
- **Persistence:** Supabase-hosted PostgreSQL with `pgvector` for title embeddings; migrations under version control; row-level security or equivalent ownership enforcement.
- **Identity:** Supabase Auth; guest settings in browser storage.
- **AI:** Pluggable embedding model/provider and selective LLM query interpreter; strict JSON schema validation for model output; deterministic ranking/filtering.
- **External data (v1):** Single `AvailabilityAdapter` implementation backed by Movie of the Night API, which supplies both availability and all required title metadata (title, synopsis, genres, images, cast, rating, runtime, IMDb/TMDB IDs). No TMDB API calls in v1. The `AvailabilityAdapter` interface is designed to support additional adapters (e.g. TMDB Watch Providers for Disney+ in v2) without changing business logic.
- **Background jobs:** Independently deployable worker/scheduled execution (provider selected after feasibility/cost validation); queue or durable jobs table. Managed hosting for UI; **do not assume Vercel can host a continuous worker**.
- **Deployment:** Managed frontend hosting (e.g. Vercel), Supabase database/auth, compatible low-cost worker platform. Exact provider is an implementation choice subject to cost limits.
- **Testing:** Vitest for unit tests, integration tests against isolated PostgreSQL (Docker/Testcontainers or equivalent), Playwright for E2E; GitHub Actions CI.

### 6.1 Suggested module boundaries
`auth`, `profiles`, `subscriptions`, `catalog`, `availability`, `ingestion`, `search`, `ai`, `recommendations`, `interactions`, `jobs`, `observability`. Keep adapters behind interfaces and avoid cross-module direct database access where practical.

### 6.2 Core request flow
User query -> validate subscriptions/country -> lexical/structured/semantic candidate retrieval -> mandatory availability eligibility join -> optional personalization rerank -> paginated response with availability freshness and source indicators.

### 6.3 Trust boundary
LLM output is untrusted intent metadata, **not a title or availability authority**. External API payloads are untrusted and validated. All user-scoped reads/writes are authorized on the server.

## 7. Logical data model

Use UUID internal IDs, UTC timestamps, unique constraints, foreign keys, and explicit indexes. Exact migration SQL is implementation-owned, but the following entities and invariants are required.

| Entity | Essential fields and constraints |
|---|---|
| `profiles` | `user_id PK/FK auth.users`, `country_code`, `created_at`, `updated_at`; one profile/account |
| `providers` | `id`, `slug UNIQUE`, `display_name`, `active` |
| `user_subscriptions` | `user_id`, `provider_id`, `created_at`; UNIQUE(user_id,provider_id) |
| `user_preferences` | `user_id`, `genre_id`, preference weight/selection; UNIQUE(user_id,genre_id) |
| `titles` | `id`, `type MOVIE/SERIES`, `canonical_title`, `original_title`, `synopsis`, `release_year`, `poster_url`, `popularity`, `metadata_source`, timestamps |
| `external_title_ids` | `title_id`, `source`, `external_id`; UNIQUE(source,external_id); deduplication key |
| `genres` / `title_genres` | normalized genres and UNIQUE(title_id,genre_id) |
| `seasons` | `id`, `title_id`, `season_number`, `name`; UNIQUE(title_id,season_number) |
| `availability_observations` | `title_id`, nullable `season_id`, `provider_id`, `country_code`, `offer_type`, `status`, `source`, `checked_at`, `valid_until`, optional verified `deep_link`, `tier_scope`, `raw_reference`; uniqueness per source/scope/offer as appropriate |
| `title_embeddings` | `title_id`, `model_id`, `content_hash`, `embedding vector(dimension)`, `updated_at`; UNIQUE(title_id,model_id); dimension determined by selected model |
| `user_title_states` | `user_id`, `title_id`, `watchlisted`, `watched`, `hidden`, timestamps; UNIQUE(user_id,title_id) |
| `user_ratings` | `user_id`, `title_id`, `stars CHECK 1..5`, `review_text nullable`, timestamps; UNIQUE(user_id,title_id) |
| `interaction_events` | `id`, `user_id nullable`, `session_id nullable`, `title_id nullable`, `event_type`, minimal structured payload, `created_at`, retention policy |
| `ingestion_jobs` | `id`, `job_type`, `source`, `cursor/checkpoint`, `status`, `attempts`, counts, error summary, timestamps; unique idempotency key where appropriate |

**Indexes:** title text search (full-text/trigram as appropriate); title genre/type/year; availability `(country_code,provider_id,offer_type,status,title_id)` plus freshness; vector ANN index when scale warrants; user ownership indexes; job status/checkpoint. Index choices must be benchmarked.

**Availability eligibility:** A title is eligible only if a currently verified or explicitly stale *previously verified* `SUBSCRIPTION` observation exists for an active selected provider and country. Series-level observations do not establish individual-season availability. Do not conflate `UNVERIFIED` with `STALE`.

## 8. API contracts (initial REST design)

Base path `/api`; JSON, validated schemas, consistent errors. All list endpoints paginate with `limit` and cursor (or documented stable alternative). Authenticated endpoints return `401` without a session, `403` on forbidden access. Invalid input returns `400`/`422`; rate limits return `429`; external failures return a safe error or cached fallback.

| ID | Method and path | Purpose | Access |
|---|---|---|---|
| API-001 | `GET /providers?country=IL` | Active providers and coverage metadata | Public |
| API-002 | `GET /titles?genre=&type=&cursor=&limit=` | Browse eligible titles; subscription context required | Guest/registered |
| API-003 | `GET /titles/{id}` | Metadata, availability, season scope, freshness, links | Guest/registered |
| API-004 | `GET /search?q=&type=&genre=&cursor=&limit=` | Unified search and interpreted filters | Guest/registered |
| API-005 | `GET /recommendations?cursor=&limit=` | Eligible, personalized ranking | Guest/registered |
| API-006 | `GET /me` | Profile/settings | Authenticated |
| API-007 | `PUT /me/subscriptions` | Replace provider selection atomically | Authenticated |
| API-008 | `PUT /me/preferences` | Replace explicit preferences | Authenticated |
| API-009 | `PUT /me/titles/{id}/state` | Watchlist/watched/hidden state | Authenticated |
| API-010 | `PUT /me/titles/{id}/rating` | Stars and optional review | Authenticated |
| API-011 | `POST /events` | Minimal permitted interaction event | Guest/registered with safeguards |
| API-012 | `DELETE /me` | Account data deletion workflow | Authenticated; confirm destructive intent |

**Guest context:** Client supplies validated provider IDs and country via an explicit request context; server never trusts client claims of availability. Registered users' authoritative subscriptions come from the database. Define a stable guest context encoding (query/header) and document it in OpenAPI or typed schemas before implementation.

**Example search response (illustrative shape):**
```json
{
  "items": [{
    "id": "uuid", "title": "Example Title", "type": "MOVIE", "year": 2020,
    "availability": [{"providerId": "uuid", "offerType": "SUBSCRIPTION", "status": "STALE", "checkedAt": "2026-11-01T00:00:00Z", "scope": "TITLE", "warning": "Availability may have changed"}]
  }],
  "nextCursor": null,
  "searchMode": "SEMANTIC",
  "degraded": false
}
```

No endpoint may return an availability-confirmed flag for records with missing provenance. Response shape is provisional until contract tests are written.

## 9. Search and recommendation design

### 9.1 Search
1. Normalize query and validate length/filters.
2. Detect simple title/genre searches; use lexical search directly.
3. For complex intent, call a cost-bounded LLM interpreter that outputs a strict schema. Reject invalid/unsupported fields; cache normalized interpretation.
4. Retrieve candidates from PostgreSQL lexical/structured search and pgvector similarity; apply appropriate weights and deduplication.
5. **Apply eligibility filter** for country + selected subscriptions + `SUBSCRIPTION` offer + acceptable verification status. This step is mandatory and not delegated to the LLM.
6. Rerank eligible results, paginate, include source/freshness warnings, and record privacy-compliant events.
7. On AI failure use lexical/genre fallback; if no eligible match, return empty array.

### 9.2 Recommendations
- Cold start: eligible popularity/trending + selected genre preferences.
- Returning users: weighted content similarity, explicit genres, observed behavior, quality/popularity. Downrank similarity to low-rated titles; remove watched and hidden titles from recommendation feeds.
- Written feedback is stored; automated interpretation of free text is **not required** in MVP and must not be assumed to be a reliable sentiment signal.
- Provider clicks and title views are weak signals, not watched events. Provide configurable weights, offline test fixtures, and simple rationale strings grounded in actual features.
- Evaluate diversity and repeated-title suppression; do not let one genre dominate without evidence.

## 10. Ingestion, caching, and background jobs

### 10.1 Milestone 0 feasibility gate — mandatory
Before implementing the full ingestion architecture, evaluate **each of the four v1 providers in Israel** (Netflix, Prime Video, Apple TV+, Max/HBO Max) using permitted data sources. Produce `docs/DATA_SOURCE_FEASIBILITY.md` with:
- Source/provider/country coverage; sample cross-checks; subscription vs rent/buy accuracy; series/season scope; link support.
- Ability to enumerate a substantial catalog; pagination/rate limits; storage, caching, attribution, and commercial/noncommercial terms.
- Known gaps, estimated API/storage/embedding costs, and an explicit **GO / CONDITIONAL GO / NO-GO** recommendation.
- A documented fallback plan if provider coverage is inadequate; **do not silently broaden to unselected providers, change country, or claim completeness**.

Proceed beyond the gate only after the user accepts the documented coverage/limitations. No paid source without explicit approval.

### 10.2 Import mechanics
- Enumerate titles using lawful source discovery, prioritize confirmed supported-service availability; bulk import rather than popularity-only seed.
- Use cursor/checkpoint per source/provider; bounded concurrency and rate limits; exponential retry with jitter; dead-letter/failed-item logging.
- Upsert by external ID and normalized identity safeguards; deduplicate titles and observations; no duplicate on rerun.
- Normalize and validate metadata/offer types; maintain source provenance and `checked_at`/`valid_until`.
- Batch embedding generation; skip unchanged content by hash; re-embed on material metadata changes or model migration.
- Track counts: discovered, ingested, verified eligible, stale, unsupported, failed, skipped; coverage by provider.

### 10.3 Freshness policy
Set source-specific configurable TTLs based on reliability and terms (no fixed TTL asserted without validation). Scheduled refresh prioritizes popular and expiring observations. When verification expires, transition `VERIFIED` -> `STALE` only if previously verified; show warning and timestamp. Negative/unverified entries remain ineligible. On outage, retain lawful cached records; never assert current availability solely because data exists.

## 11. Error handling and edge cases

| Case | Required behavior |
|---|---|
| Guest has zero subscriptions | Show selection screen; no cross-provider results |
| No eligible matches | Honest empty state, optional suggestion to revise query without displaying out-of-scope results |
| Source API outage | Cached previously verified/stale results with warning; basic search still works |
| LLM outage, malformed JSON, or timeout | Fall back to lexical/structured search; no fabricated titles |
| Source lists rental but not subscription | Exclude from results |
| Series available, season unknown | Label series-level only; never imply all seasons |
| Different countries or subscription tiers | Filter by selected country; disclose tier uncertainty |
| Multiple external IDs for same title | Deduplicate using source mappings and guarded identity matching |
| Import interrupted/replayed | Resume checkpoint, idempotent upserts, no duplicate observations |
| Deleted/removed provider | Remove eligibility immediately, preserve history as policy permits |
| Watched or hidden title | Exclude from recommendations; permit direct title search |
| Unauthorized state mutation | 401/403; no cross-user leakage |
| User deletion | Delete/anonymize user-scoped data according to documented policy |
| Free-tier quota exhausted | Stop nonessential AI/import work, show degraded service, avoid surprise charges |

## 12. Testing and CI strategy

- **Unit:** eligibility predicate, availability freshness state machine, intent schema parsing, ranking, watched/hidden exclusion, deduplication, retry logic, cost controls.
- **Integration:** real isolated Postgres migrations and constraints; auth ownership/RLS; search joins, vector queries, cursor pagination, idempotent import, interrupted-job resume, provider adapter fixtures.
- **E2E (Playwright):** guest provider onboarding; title/semantic search; no-results; provider exclusion; signup/login; subscription changes; ratings/watchlist/watched/hide; mobile viewport; API/AI outage fallback.
- **Contract:** deterministic fixture-driven source adapters and typed API response schemas; no reliance on live external APIs in CI.
- **Security:** forbidden cross-user reads/writes, invalid input, secret exposure, rate limiting, RLS policy tests.
- **Performance/cost:** benchmark seeded dataset and record p95, ingestion throughput, embedding/LLM invocation counts; avoid hardcoded unverifiable scale claims.
- **CI:** lint, format check, typecheck, unit, integration, E2E smoke, migration validation, dependency audit where feasible. Store test evidence and failure logs.

## 13. Acceptance criteria and traceability

| AC | Requirement(s) | Testable condition |
|---|---|---|
| AC-01 | FR-001–005 | New guest cannot browse until >=1 provider selected; registered settings persist and are isolated |
| AC-02 | FR-010–016 | Results contain only permitted subscription offers for selected providers/IL; stale marked; rent/buy excluded |
| AC-03 | FR-014 | Series-level-only data never asserts season coverage; season-specific records display when verified |
| AC-04 | FR-020–026 | Exact and natural-language searches work; unsupported/no-match queries do not fabricate results; AI outage fallback passes |
| AC-05 | FR-030–037 | Cold start honors genres and trending; watched/hidden excluded from recommendations; ratings and state changes persist |
| AC-06 | FR-040–044 | Interrupted import resumes; rerun is idempotent; job metrics and provenance available |
| AC-07 | NFR-001–003 | Authorization tests pass; no secrets in client bundle; core flows keyboard/mobile accessible |
| AC-08 | NFR-004–010 | Benchmarks documented, CI passes, fallback verified, budget safeguards configured |
| AC-09 | §10.1 | Feasibility report explicitly accepted before full catalog implementation |
| AC-10 | §8 | API contracts validated; pagination and consistent errors verified |

**Definition of Done:** All P0 acceptance criteria pass; data-source feasibility approved; deployment accessible; representative catalog imported from permitted sources; limitations disclosed in README; tests green; secrets and cost limits configured; rollback/recovery documented; no critical security issues.

## 14. Delivery rules and open decisions

- Follow `IMPLEMENTATION_PLAN.md` milestone order and `CLAUDE.md` execution rules.
- Keep requirement IDs stable; update spec/plan together for approved changes.
- **Open implementation choices:** exact legal availability provider, specific embedding/LLM models, worker host, database library/ORM, TTLs, ranking weights, measurable catalog coverage, guest-context transport, and retention periods. Resolve using feasibility evidence and user approval where cost, legal, scope, or user-visible behavior changes.
- Do not promise exhaustive coverage, guaranteed real-time availability, or verified deep links without evidence.
