# WhereToWatch

**Israel-first streaming discovery PWA** — find movies and TV shows included in your Netflix, Prime Video, Apple TV+, and Max subscriptions in Israel.

---

## Tech stack

| Layer | Technology |
|---|---|
| Framework | Next.js 15 (App Router) |
| Language | TypeScript 5 (strict mode) |
| Styling | Tailwind CSS 3.4 |
| Database | Supabase-hosted PostgreSQL |
| ORM | Drizzle ORM (postgres.js driver) |
| Auth | Supabase Auth (`@supabase/ssr`) |
| Validation | Zod 3 |
| Unit tests | Vitest 2 + Testing Library |
| E2E tests | Playwright |
| CI | GitHub Actions |

---

## Prerequisites

- Node.js 22+
- npm
- Supabase CLI (for local database — `npm install -g supabase`)
- A free [Movie of the Night API key](https://www.movieofthenight.com/about/api)
- A [Supabase project](https://supabase.com) (free tier is sufficient for development)

---

## Local setup

```bash
# 1. Clone the repo
git clone <repo-url>
cd WhereToWatch

# 2. Install dependencies
npm install

# 3. Set up environment variables
cp .env.example .env.local
# Edit .env.local and fill in all values (see Environment variables below)

# 4. Start local Supabase (requires Supabase CLI)
supabase start

# 5. Push database schema
npm run db:push

# 6. Start the development server
npm run dev
```

The app will be available at `http://localhost:3000`.

---

## Environment variables

Copy `.env.example` to `.env.local` and fill in:

| Variable | Description |
|---|---|
| `MOTN_API_KEY` | Movie of the Night API key (server-side only) |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon/public key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key (server-side only) |
| `DATABASE_URL` | PostgreSQL connection string (Supabase transaction pooler) |
| `NEXT_PUBLIC_APP_URL` | App base URL (default: `http://localhost:3000`) |

**Never commit `.env.local` or any file containing real credentials.**

---

## Running tests

```bash
# Unit tests (Vitest)
npm run test

# Unit tests in watch mode
npm run test:watch

# Unit test coverage
npm run test:coverage

# E2E tests (Playwright) — requires the dev server to be running
npx playwright test

# Install Playwright browsers (first time)
npx playwright install
```

---

## Other commands

```bash
npm run lint          # ESLint
npm run typecheck     # TypeScript type check (no emit)
npm run format        # Prettier (write)
npm run format:check  # Prettier (check only)
npm run build         # Production build
npm run db:generate   # Generate Drizzle migration files
npm run db:migrate    # Run pending migrations
npm run db:push       # Push schema directly (dev/prototype only)
npm run db:studio     # Open Drizzle Studio
```

---

## Architecture overview

WhereToWatch uses a **single-source architecture** in v1:

- **Movie of the Night (MOTN) API** — sole data source for v1. Provides availability data,
  subscription filtering, season-level data, deep links, and all required title metadata
  (title, synopsis, genres, images, cast, rating, runtime, IMDb/TMDB IDs) in a single API.
- **Four v1 providers:** Netflix, Prime Video, Apple TV+, Max (HBO Max).
- **Disney+ deferred to v2** — absent from MOTN's Israel coverage; will be added when MOTN
  adds the `disney` slug for IL, or via a TMDB Watch Providers adapter.
- **AvailabilityAdapter interface** — business logic (search, browse, recommendations) never
  imports source-specific code; adapters are swappable without touching those modules.
- **Subscription filter mandatory** — applied by the adapter AND by the eligibility query
  (defense in depth). Rent/buy-only titles never appear in browse or search results.

```
MovieOfTheNightAdapter (sole v1 adapter)
  ├─ enumerateCatalog()    — paginated catalog enumeration per provider
  ├─ fetchTitleAvailability() — per-title refresh and season-level data
  └─ fetchChanges()        — incremental sync via /changes endpoint
```

---

## Milestone status

| Milestone | Status | Description |
|---|---|---|
| M0 — Data-source feasibility | DONE | MOTN confirmed as sole v1 source; Disney+ deferred |
| M1 — Repository foundation | IN PROGRESS | Next.js setup, schema, adapter interface, tests |
| M2 — Catalog & ingestion | NOT STARTED | Requires Starter plan approval ($49/mo) |
| M3 — Guest & registered flows | NOT STARTED | — |
| M4 — Unified intelligent search | NOT STARTED | — |
| M5 — Personalization & feedback | NOT STARTED | — |
| M6 — Hardening & deployment | NOT STARTED | — |

---

## Attribution

Streaming availability information provided by
[Streaming Availability API by Movie of the Night](https://www.movieofthenight.com/about/api).

This attribution is required by the Movie of the Night Terms of Use and must appear on a
visible page of the application wherever availability data is displayed.
