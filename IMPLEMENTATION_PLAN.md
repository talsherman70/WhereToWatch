# Streaming Discovery — Implementation Plan

**Version:** 1.1 | **Companion:** `SPEC.md` and `CLAUDE.md` | **Updated:** 2026-11-16

## Operating principles
- Work milestone-by-milestone, keep the app runnable, and validate every deliverable.
- **Do not begin full catalog implementation until Milestone 0 is accepted by the user.** The feasibility gate is a hard stop.
- Record decisions, unknowns, limitations, tests, and next steps in `docs/PROGRESS.md` after each milestone.
- Prefer minimal costs; no paid API, hosted worker, or metered service without approval.
- Use fixture-based integration/E2E tests; CI must not depend on live external APIs.

## Milestone 0 — Data-source feasibility (blocking)
**Goal:** Establish lawful, usable streaming availability and metadata coverage for the four v1 providers (Netflix, Prime Video, Apple TV+, Max/HBO Max) in Israel using Movie of the Night as the sole data source.

**Scope decisions (locked 2026-11-16):**
- v1 providers: Netflix, Prime Video, Apple TV+, Max (HBO Max). Disney+ deferred to v2.
- Sole data source for v1: Movie of the Night Streaming Availability API. Provides availability, metadata, images, and deep links in a single API — no TMDB calls required.
- Subscription-only filtering is mandatory client-side after every MOTN catalog call, especially for Apple TV+ (confirmed: first page of IL movies is 100% rent/buy).

Tasks:
1. Identify candidate metadata and availability sources; inspect current documentation, licensing, caching/storage rights, rate limits, attribution, and deep-link support.
2. Probe provider IDs and sample titles for Netflix, HBO Max, Apple TV+, Prime Video in `IL`. Confirm Disney+ absence from MOTN IL and document as deferred-to-v2.
3. Test whether subscription offers can be distinguished from rent/buy; test TV series/season granularity and tier uncertainty.
4. Determine whether bulk catalog enumeration is technically and contractually possible; estimate achievable coverage and API/storage/embedding costs.
5. Build a small throwaway or reusable adapter proof-of-concept with saved redacted fixtures.
6. Investigate whether TMDB is required for v1 — confirm MOTN metadata coverage (synopsis, images, genres, cast, external IDs) is sufficient.
7. Produce `docs/DATA_SOURCE_FEASIBILITY.md` and an explicit GO / CONDITIONAL GO / NO-GO decision with alternatives.

**Gate:** Present report to user. If coverage or terms fail, STOP and ask for a product/scope/data-source decision. No silent substitutes. **Acceptance:** AC-09.

## Milestone 1 — Repository foundation and design
**Dependencies:** Milestone 0 approval.

Tasks:
1. Bootstrap Next.js App Router, TypeScript strict mode, Tailwind, PWA basics, lint/format/typecheck, environment template, README.
2. Set up Supabase PostgreSQL/Auth and local database with reproducible migrations; choose ORM/query layer based on pgvector/RLS needs.
3. Define module boundaries and Zod (or equivalent) request/response schemas; publish API contract examples.
4. Configure Vitest, isolated Postgres integration testing, Playwright, and GitHub Actions.
5. Create minimal accessible responsive app shell and health check.

**Acceptance:** Local startup documented; migrations apply from empty DB; CI baseline green; no secret committed.

## Milestone 2 — Catalog and ingestion infrastructure
**Dependencies:** Milestone 1 and validated source permissions.

Tasks:
1. Implement providers, titles, genres, seasons, external ID mappings, availability observations, ingestion jobs, and indexes.
2. Implement `MovieOfTheNightAdapter` (sole v1 adapter) with fixture-based contract tests. The adapter interface is designed for future adapters (e.g. Disney+ v2) without changes to search/browse logic.
3. Implement resumable/idempotent bulk import, bounded concurrency, checkpointing, backoff, and job status metrics.
4. Implement source-specific freshness TTL, stale transitions, refresh scheduling, MOTN `expiresOn` mapping, and image URL expiry tracking.
5. Import the largest feasible permitted initial catalog within budget; report counts and coverage by provider. Note: initial ingest requires Starter plan approval (~$49, see feasibility report §8).
6. Add deterministic availability eligibility query; exclude rent/buy, unknown, unselected services, and wrong country. Subscription filter is applied both by adapter (enumeration) and by eligibility query (defense in depth).
7. Season numbering: MOTN `Season` objects have no explicit season number; derive `season_number = array_index + 1` and document the assumption.

**Acceptance:** AC-02, AC-03, AC-06; restart mid-import without duplicates; source outage displays cached stale warning; coverage report saved.

## Milestone 3 — Guest and registered product flows
**Dependencies:** Milestone 2.

Tasks:
1. Implement mandatory guest provider selection, local persistence, and country `IL` context.
2. Implement auth, profile, one-profile constraint, subscriptions/preferences endpoints, and secure ownership policies.
3. Implement browse, title detail, provider/season availability display, filters, pagination, empty/loading/error states.
4. Implement signup flow with optional explicit migration of guest settings.
5. Write E2E tests for onboarding, browse, auth, and provider filtering.

**Acceptance:** AC-01, AC-02, AC-03, AC-07; no cross-user data access.

## Milestone 4 — Unified intelligent search
**Dependencies:** Milestone 3.

Tasks:
1. Build lexical/full-text/fuzzy title search and structured filters first.
2. Select affordable embedding provider/model; batch embedding jobs with content hash and model version.
3. Implement pgvector candidate retrieval and hybrid rank fusion; benchmark query plans.
4. Add complexity-based LLM intent interpretation with strict schema, cache, timeouts, and rate/cost limits.
5. Apply server-side eligibility after candidate retrieval and before response; test adversarial/invalid model output.
6. Add AI failure fallback, empty-state behavior, pagination, and search telemetry.

**Acceptance:** AC-04, AC-08, AC-10; no out-of-subscription title in any search mode; no hallucinated titles.

## Milestone 5 — Personalization and feedback
**Dependencies:** Milestone 4.

Tasks:
1. Implement watchlist, watched, hidden, 1–5 ratings, optional review text, and reversible state changes.
2. Implement minimal privacy-conscious interaction events and retention policy.
3. Implement hybrid recommendation ranker, configurable weights, cold-start genre/trending fallback, and exclusion of watched/hidden titles.
4. Implement homepage sections and grounded recommendation explanations.
5. Test negative feedback downranking and provider eligibility invariants.

**Acceptance:** AC-05; different preferences produce explainable differences on fixed test fixtures; direct search still finds watched/hidden titles.

## Milestone 6 — Hardening, managed deployment, and release
**Dependencies:** Milestones 1–5.

Tasks:
1. Complete security/RLS, account deletion, rate limits, accessibility, mobile/PWA, and performance audits.
2. Verify worker hosting supports scheduled long-running imports without request-time limits; document free-tier quota boundaries.
3. Deploy frontend/API to managed hosting, database/auth to Supabase, worker to suitable managed job service.
4. Set up environment/secrets, logs, error tracking, budgets/alerts, backups/recovery, and deployment rollback.
5. Run full CI, seeded performance tests, E2E smoke on deployed environment, and manual source-freshness spot checks.
6. Write user-facing README, architecture diagram, data coverage/attribution caveats, and a 2-minute portfolio demo script.

**Acceptance:** AC-07, AC-08, AC-10 and Definition of Done in `SPEC.md`; public working URL; zero critical security issues; no unapproved billable services.

## Traceability and status template

Maintain this in `docs/PROGRESS.md`:

```md
# Progress
Current milestone: M0
Status: NOT STARTED | IN PROGRESS | BLOCKED | DONE
Completed: ...
Tests executed: ... (pass/fail counts)
Evidence/artifacts: ...
Decisions made: ...
Open questions/risks: ...
Next exact action: ...
```

## Priority and sequencing rules

- P0 requirements from `SPEC.md` are mandatory; deferred features are not allowed to delay MVP.
- Finish the feasibility gate before investing in catalog-specific infrastructure.
- Deliver conventional search before LLM search; deliver correct availability filtering before personalization.
- Build tests alongside features, not after all coding.
- If implementation assumptions are invalid, update the risk log and request approval for user-visible or costly changes.
- Never mark a milestone done solely because code compiles; run the stated acceptance tests and record evidence.
