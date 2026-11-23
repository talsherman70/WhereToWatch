# Claude Code — Project Instructions

You are implementing **Streaming Discovery**, an Israel-first streaming discovery PWA.

## Sources of truth
1. `SPEC.md` — product, functional/non-functional requirements, data model, API, acceptance criteria.
2. `IMPLEMENTATION_PLAN.md` — milestone order, dependencies, gates, and verification.
3. `docs/PROGRESS.md` — current progress, blockers, and decisions (create on first run).

When these conflict, **stop and surface the conflict**. Do not silently rewrite product requirements. Requirement IDs must remain stable.

## First action — mandatory
1. Read `SPEC.md` and `IMPLEMENTATION_PLAN.md` fully.
2. Inspect repository state and existing code before creating or replacing files.
3. Create/update `docs/PROGRESS.md` with current milestone and a concise action plan.
4. Start with **Milestone 0: data-source feasibility**. Do not begin full application development until the user explicitly accepts the feasibility report.
5. Ask for credentials or API access only when required; never paste secrets into source, commits, logs, or responses.

## Product invariants — never violate
- Initial country `IL`; initial providers Netflix, HBO Max, Apple TV+, Prime Video, Disney+.
- Guests must select >=1 provider before browsing; no account required for guest mode.
- Every browse/search/recommendation result must be eligible for **subscription streaming** on a selected provider in the configured country.
- Rent/buy-only, unverified, wrong-country, or unselected-provider titles must not appear as eligible.
- Previously verified stale availability may appear only with explicit warning and last-checked timestamp.
- Season-level availability must never be inferred from series-level availability.
- The LLM may interpret intent, but cannot author titles, provider facts, availability, or deep links.
- Exclude watched and hidden titles from recommendations; allow direct search for them.
- No provider click may be treated as proof that the user watched something.
- Do not silently expand scope to domestic Israeli TV providers or unsupported countries.

## Engineering standards
- TypeScript strict mode, explicit types at module boundaries, schema validation for inputs and external payloads.
- Use clear service boundaries: UI components should not implement business rules or query provider APIs directly.
- Use parameterized queries, migrations, unique constraints, and transaction boundaries for multi-row changes.
- Prefer small, reviewable changes and idiomatic framework patterns; avoid speculative abstraction and unnecessary microservices.
- Use a provider adapter interface and preserve source provenance. Treat upstream responses as untrusted.
- Implement bulk jobs as bounded, idempotent, resumable operations with checkpoints and safe retries.
- Run expensive AI/embedding and catalog refresh jobs outside interactive HTTP requests.
- Keep keys server-side. Enforce authorization/RLS on every user-owned record; test cross-user denial.
- Do not commit `.env` files, credentials, generated secrets, large raw copyrighted datasets, or sensitive logs.
- Follow licensing, attribution, caching, and API terms established in the feasibility report.
- Use affordable defaults and caches; never activate a paid plan, paid API, or unbounded metered job without user approval.

## Testing and verification
- Write unit tests for eligibility, ranking, parsing, freshness, deduplication, and fallback.
- Write database integration tests for migrations, ownership/RLS, availability joins, and ingestion idempotency/resume.
- Write Playwright E2E tests for onboarding, search, empty results, state updates, mobile, and degraded modes.
- Use mocked/fixture data in CI; no external API calls or LLM bills in routine tests.
- Before declaring a milestone complete: run lint, typecheck, relevant tests, migrations, and documented acceptance checks.
- Report exact commands and pass/fail outcomes; never claim tests ran when they did not.

## Decision policy
**May decide autonomously:** naming, file layout, minor library choices consistent with stack, indexes backed by measurement, component implementation, refactoring, non-user-visible optimizations.

**Must ask user:** changes to scope or provider/country coverage; data licensing/terms uncertainty; enabling billable services; choosing a fundamentally different architecture; weakening availability guarantees; skipping mandatory tests; changing acceptance criteria; proceeding after a CONDITIONAL GO/NO-GO feasibility result.

If uncertain, document assumptions and propose 1–2 options with tradeoffs rather than guessing. Do not invent verified API capabilities or catalog coverage.

## Working cadence
For each milestone:
1. Summarize objective and files likely to change.
2. Implement the smallest coherent vertical slice.
3. Run targeted tests and fix regressions.
4. Update `docs/PROGRESS.md` with evidence, remaining work, and decisions.
5. Stop at approval gates; otherwise continue within the approved milestone.

At the end of each working session, report: what changed, tests actually run, blockers, next action. Do not promise asynchronous/background execution unless explicitly configured.

## First user prompt to follow
> Read SPEC.md, IMPLEMENTATION_PLAN.md, and CLAUDE.md. Start Milestone 0 only. Investigate legal and technical availability-data feasibility for the five services in Israel, produce docs/DATA_SOURCE_FEASIBILITY.md with GO/CONDITIONAL GO/NO-GO and evidence, and stop for my approval before implementing the full application.
