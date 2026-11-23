# Data Source Feasibility Report — Streaming Discovery (Israel)

**Milestone:** 0 | **Date:** 2026-11-14 | **Updated:** 2026-11-16 (rev 3) | **Status:** PENDING USER ACCEPTANCE — four-provider MOTN-only v1 architecture; Disney+ and TMDB deferred

---

## Executive Summary

**Overall decision: GO (four-provider, MOTN-only v1)**

A viable, lawful, affordable path exists to build Streaming Discovery for Israel using **Movie of the Night (MOTN) as the sole data source for v1**:

- **Movie of the Night API** — sole source for Netflix, Prime Video, Apple TV+, and Max (HBO Max) in Israel. Confirmed via live API. Provides availability data, subscription filtering, season-level data, deep links, bulk catalog enumeration, **and all required title metadata** (title, synopsis, genres, images, cast, rating, runtime, IMDb/TMDB IDs). No second data source is required.
- **Disney+ deferred to v2** — Disney+ is live in Israel (~447K subscribers) but absent from MOTN's IL coverage. Rather than add a hybrid TMDB Watch Providers adapter for v1, Disney+ will be introduced in v2 when MOTN adds IL coverage for the `disney` slug, or via a dedicated adapter. The adapter interface is designed to support Disney+ without code changes to business logic.
- **TMDB not used in v1** — TMDB was originally included as a metadata source and as the Disney+ availability source. Investigation of the MOTN SDK confirms MOTN provides all metadata fields required by FR-010 (title, synopsis, genres, images, cast, rating, runtime, external IDs). TMDB's metadata and watch-provider endpoints are removed from v1 scope. No TMDB API key is required; no TMDB or JustWatch attribution obligations apply to v1.

**v1 is a clean single-source architecture with no hybrid complexity.**

---

## 1. Candidate Sources Evaluated

| Source | Type | Public Access | Commercial OK | Israel | v1 Verdict |
|---|---|---|---|---|---|
| Movie of the Night API | Aggregator API | Yes (free tier) | Yes (all tiers) | Yes — 4 of 4 v1 providers | **SOLE SOURCE — GO** |
| TMDB Watch Providers API | Availability (JustWatch-sourced) | Yes (free non-commercial) | $149/mo if monetized | Yes — Disney+ confirmed (ID 337) | **DEFERRED — v2 Disney+ only** |
| TMDB Metadata API | Title metadata | Yes (free non-commercial) | $149/mo if monetized | Full coverage | **NOT NEEDED — MOTN provides all v1 metadata** |
| JustWatch (unofficial GraphQL) | Undocumented internal API | Technically accessible | No — ToS violation | Yes | **NO-GO** |
| JustWatch (partner API) | Enterprise partnership | Contact only | Negotiated contract | Yes | **NO-GO (no public path)** |
| Watchmode API | Aggregator API | Yes (non-commercial only on free) | $349/mo minimum | Unconfirmed | **NO-GO (cost + Israel unconfirmed)** |
| Utelly | Enterprise API | Contact only | Opaque pricing | No evidence | **NO-GO** |
| Reelgood | Enterprise API | Contact only | Contact only | No evidence | **NO-GO** |
| Official provider APIs (all five) | Official APIs | None — all shut down or non-existent | N/A | N/A | **NO-GO** |

---

## 2. Primary Source: Movie of the Night Streaming Availability API

**Reference:** https://www.movieofthenight.com/about/api
**Documentation:** https://docs.movieofthenight.com
**Terms:** https://github.com/movieofthenight/streaming-availability-api/blob/main/TERMS.md
**npm package:** `streaming-availability` (official TypeScript SDK)

### 2.1 Israel Coverage — Live API Verification Results (2026-11-15)

Country code `il` is confirmed supported. The following services were returned by `GET /countries` for IL:

| Service slug | Display name | Subscription | Live verification |
|---|---|---|---|
| `netflix` | Netflix | Yes | **Confirmed in IL** |
| `prime` | Prime Video | Yes | **Confirmed in IL** |
| `hbo` | HBO Max | Yes | **Confirmed in IL** |
| `apple` | Apple TV | Yes (also rent/buy) | **Confirmed in IL** |
| `mubi` | Mubi | Yes | Confirmed (not in initial five) |
| `curiosity` | Curiosity Stream | Yes | Confirmed (not in initial five) |
| `crunchyroll` | Crunchyroll | Yes | Confirmed (not in initial five) |
| `zee5` | Zee5 | Yes | Confirmed (not in initial five) |
| `disney` | Disney+ | — | **ABSENT — documented API coverage gap** |

**Disney+ situation (verified):** Disney+ is a live, active, direct-to-consumer streaming service in Israel since **June 16, 2022**, with approximately **447,440 paid subscribers** (September 2025 — 2nd most popular service in IL behind Netflix). Its absence from Movie of the Night's Israel provider list is a **gap in that API's coverage**, not a real-world unavailability. Disney+ has never appeared under any alternate slug or brand in Israel (the Hotstar brand was never used in Israel; the YES cable exclusivity was cancelled weeks after launch). See §2A for the Disney+ coverage solution.

### 2.2 Subscription vs. Rent/Buy Distinction

Each streaming option record includes an `offerType` field with values: `subscription`, `rent`, `buy`, `free`. Filtering to `subscription` only is straightforward and directly supports FR-011 and FR-012.

**Apple TV catalog mix — confirmed from live fixtures (2026-11-15):**

The `catalogs: ["apple"]` parameter returns a mix of Apple TV+ originals (subscription) **and** iTunes Store content (rent/buy). This is a confirmed property of the API — it reflects that the `apple` service on Movie of the Night covers both Apple TV+ and the iTunes Store marketplace on the same platform.

Live fixture results from `check2-apple-movies.json` and `check2-apple-series.json` (first page each):

| Content type | Subscription-only | Rent/buy-only | Total on page 1 |
|---|---|---|---|
| Movies | 0 | 20 (100%) | 20 |
| Series | 12 (80%) | 3 (20%) | 15 |

The first page of Apple TV IL movies was **entirely iTunes Store content** (0 Apple TV+ subscription titles). This means the subscription-only Apple TV+ catalog in IL is significantly smaller than the total Apple TV IL catalog.

**Production ingestion filter — mandatory client-side step:**

After calling `searchShowsByFilters({ catalogs: ["apple"] })`, every returned title must be checked:

```typescript
const isEligible = (streamingOptions[country] ?? []).some(
  o => o.service.id === slug && o.type === "subscription"
);
```

Only titles where `isEligible === true` may be stored as subscription-available. This filter must be applied for all five providers (not just Apple TV) to satisfy the product invariant that rent/buy-only titles are excluded from browsing results.

### 2.3 Series and Season-Level Availability

`streamingOptions` is provided at show, season, and episode level individually. Season-level availability does **not** require inference from series-level data. This satisfies FR-014 and the product invariant that season-level availability must never be inferred from series-level.

Season-level deep links are also provided, satisfying FR-015.

### 2.4 Bulk Catalog Enumeration

Two mechanisms:
- **`searchShowsByFilters({ country: "il", catalogs: ["netflix"] })`** — paginated cursor-based browse. The `catalogs` parameter takes the **bare service slug only** (e.g. `"netflix"`, not `"netflix:subscription"` — confirmed from live API testing and official SDK examples). Subscription type is filtered client-side from the returned `streamingOptions`. Supports initial full catalog ingestion.
- **`getChanges({ country: "il", catalogs: ["netflix"], changeType: "new" | "removed" | "updated" })`** — incremental sync within a 31-day lookback window. Enables efficient ongoing refresh without re-fetching the full catalog. Satisfies FR-040 and FR-041.

**Pagination page sizes** (confirmed from OpenAPI spec):

| Query parameters | Items per page |
|---|---|
| `show_type=movie` or `series_granularity=show` | **20** |
| `show_type=series` and `series_granularity=episode` | **10** |
| All other combinations | **15** |

`/changes` returns **25 items per page**. The `/shows/search/title` endpoint returns at most 20 results total (no pagination). There is no documented ceiling on total results for filter-based search — pagination continues until `hasMore=false`.

### 2.5 Deep Links

Direct deep links to individual titles on streaming services are provided at movie, series, season, and episode level. This satisfies FR-015 (show Watch Now link when a verified source-supplied URL exists).

### 2.6 Data Freshness

Data is updated continuously (not just daily). The `/changes` endpoint allows polling for updates within a time window. Combined with configurable TTLs and stale transitions, this satisfies FR-011, FR-013, and §10.3.

**Estimated end-to-end staleness:** likely hours to 1 day. Must be measured in practice and disclosed to users per FR-016.

### 2.7 Rate Limits and Quota

| Tier | Requests/month | Image bandwidth/month | Price | Commercial |
|---|---|---|---|---|
| Free | 1,000 | 1 GB | $0 | Yes |
| Starter | 25,000 | 10 GB | $49/mo | Yes |
| Growth | 100,000 | 25 GB | $99/mo | Yes |
| Scale | 1,000,000 | 100 GB | $299/mo | Yes |

All tiers unlock **all endpoints and all streaming catalogs** equally. Per-second and per-minute rate limits are **not documented** anywhere in the API spec or terms — this must be tested empirically or confirmed with the provider before running concurrent ingestion jobs.

**Image URL expiry:** Poster and backdrop URLs returned by the API are only valid for **6 months to 1 year**. Local storage of image URLs must track expiry; image access terminates at subscription cancellation.

**Free tier is sufficient for Milestone 0 feasibility verification only.** The initial full catalog ingest will exceed 1,000 requests (see §X — Request Volume Estimates). **User approval is required before activating a paid tier** (per CLAUDE.md and NFR-007).

Strategy: use the free tier for Milestone 0 verification; request user approval for Starter or Growth before Milestone 2 ingest.

### 2.8 Attribution

Required on all tiers whenever data is displayed publicly. **Exact required wording from TERMS.md:**

> "the streaming availability information is provided by Streaming Availability API by Movie of the Night"

The phrase must link to `https://www.movieofthenight.com/about/api` and appear on a **visible page** of the application. For written articles, it must appear in an appropriate section.

This attribution obligation **persists after subscription cancellation** for any data already retained. It is a low-burden requirement compatible with the product.

### 2.9 Commercial Terms

Commercial use is explicitly permitted on all tiers, including the free tier. No special license negotiation required for launching a commercial product using this API.

### 2.10 Technical Integration

Official TypeScript npm package (`streaming-availability`) is available. This reduces integration risk and adapter surface area. The adapter interface (`AvailabilityAdapter`) from SPEC §6.1 can be built directly on top of this SDK.

### 2.11 Metadata Coverage Investigation — TMDB Removal Decision

**Decision (2026-11-16): TMDB is not required for v1. Movie of the Night provides all metadata fields needed by FR-010 and all other functional requirements.**

Investigation of the `streaming-availability` SDK v4.5.0 `Show` type confirms the following fields are provided on every title object returned from MOTN:

| Metadata field | FR-010 requirement | MOTN field | Notes |
|---|---|---|---|
| Canonical title | Required | `title` | Always present |
| Original/alternate title | "where supplied" | `originalTitle` | Always present |
| Type (MOVIE/SERIES) | Required | `showType` | Enum |
| Synopsis | Required | `overview` | Always present |
| Poster artwork | Required | `imageSet.verticalPoster` | Multiple sizes (w240–w720); expires 6–12 months |
| Backdrop artwork | "where appropriate" | `imageSet.horizontalPoster`, `imageSet.horizontalBackdrop` | Optional; multiple sizes |
| Genres | Required | `genres[]` | Array of Genre objects |
| Release year | Required | `releaseYear` (movie) / `firstAirYear` (series) | Present on appropriate type |
| Runtime | "where appropriate" | `runtime` | Minutes; movie only |
| Directors / creators / cast | Required | `directors[]`, `creators[]`, `cast[]` | Present when available |
| Rating | Supporting | `rating` | Aggregated from multiple sources |
| Season count / episode count | Supporting | `seasonCount`, `episodeCount` | Series only |
| External ID (IMDb) | Dedup key | `imdbId` | Always present |
| External ID (TMDB) | Dedup key | `tmdbId` | Always present (no API call needed) |
| Attribution | Required by MOTN ToS | MOTN attribution line | Required on visible page |

Additionally, `StreamingOption` provides:
- `link` — guaranteed deep link to the title on the streaming service (always populated)
- `availableSince` — Unix timestamp when MOTN first detected this option
- `expiresOn` — Unix timestamp when this option expires (maps directly to `validUntil` in our DB)
- `expiresSoon` — boolean flag for pre-expiry alerting
- `quality`, `audios`, `subtitles` — bonus data for future UI features

**Season number gap (documented limitation):** The MOTN `Season` type provides `title`, `firstAirYear`, `lastAirYear`, `streamingOptions`, and optionally `episodes` — but **no explicit `seasonNumber` field**. Season number must be derived from array position: `seasonNumber = seasons.indexOf(season) + 1`. This is consistent with how MOTN returns seasons (ordered, 1-based), but must be validated in live fixtures and documented in the ingestion job. Any mismatch with known season numbers should be flagged.

**AI search input coverage:** Milestone 4 (semantic search) requires text to generate embeddings. The combination of `title + overview + genres + cast + directors` from MOTN is sufficient to produce high-quality semantic embeddings. TMDB adds nothing material to the embedding input for the four v1 providers.

**Conclusion:** TMDB's metadata API is not required for v1. TMDB's watch-provider API is deferred with Disney+ (see §2A). No TMDB API key is needed for v1. No TMDB attribution or JustWatch attribution is required in v1.

---

## 2A. Disney+ Coverage: DEFERRED TO V2

### Decision (2026-11-16): Disney+ deferred

Disney+ is live in Israel with ~447K subscribers. It is absent from Movie of the Night's IL provider list (`disney` slug not returned by `GET /countries` for `il`). This is a confirmed API coverage gap, not a real-world absence.

**v1 launches without Disney+.** The decision to defer Disney+ was made to avoid the architectural complexity of a hybrid two-source system (MOTN + TMDB Watch Providers) in v1. The benefits of a single clean data source (MOTN) outweigh the incremental value of adding Disney+ in the first release.

### V2 Disney+ integration options (preserved for future evaluation)

When Disney+ is re-evaluated for v2:

**Option A — TMDB Watch Providers adapter (most likely):**
- Use `GET /3/movie/{id}/watch/providers` and `GET /3/tv/{id}/watch/providers`, keyed by `IL.flatrate[]` for provider ID 337 (Disney Plus, display priority 1 in IL)
- Discover endpoint: `GET /3/discover/movie?watch_region=IL&with_watch_providers=337&with_watch_monetization_types=flatrate`
- Limitations: 24–48 hr data lag, no direct deep links (TMDB watch page only; fallback to `https://www.disneyplus.com`), season data sparse, JustWatch attribution required wherever results are shown
- Request budget: ~330–660 TMDB requests for initial ingest; no monthly quota on free tier
- A `TMDBWatchProviderAdapter` class implementing the existing `AvailabilityAdapter` interface can be added without touching search/browse/recommendation code

**Option B — Wait for MOTN IL coverage:**
- Contact Movie of the Night to request `disney` slug for IL; monitor API changelogs
- Preferred if MOTN adds coverage — no new adapter, no additional attribution, same data quality

**Option C — Official Disney+ API:**
- No public API available from Disney+; not viable without a partnership

The `AvailabilityAdapter` interface is designed to accommodate any of these options. Provider mappings in `config/providers.ts` can add Disney+ without changing business logic. The `ProviderSlug` type includes `"disney"` and the `providers` database table should include a Disney+ row with `active = false` until v2.

---

## 3. TMDB (The Movie Database) — NOT USED IN V1; Retained for V2 Reference

**Decision (2026-11-16): TMDB is not used in v1.** Movie of the Night provides all required title metadata (see §2.11). TMDB will be re-evaluated if Disney+ is added in v2 (Option A in §2A requires TMDB Watch Providers API).

The sections below are retained for completeness and to inform v2 planning.

### 3.1 Why TMDB Was Considered (and Why It Is Not Needed for V1)

TMDB was originally included for two purposes:
1. **Title metadata** (canonical title, synopsis, poster, genres, year, runtime): Not needed — MOTN SDK's `Show` type provides all these fields directly (see §2.11).
2. **Disney+ availability** (via `/watch/providers`): Not needed in v1 — Disney+ is deferred to v2 (see §2A).

TMDB's Terms of Use contain no "competing product" prohibition; building a streaming discovery app with TMDB data is explicitly permitted. This information is preserved here for v2 planning.

### 3.2 Attribution (v2 reference only)

If TMDB is used in a future version:

- **TMDB attribution** (required on all plans, verbatim from TMDB ToS §3): "This [website/application] uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB." TMDB logo must appear in About/Credits, linking to `https://www.themoviedb.org`.
- **JustWatch attribution** (required only when TMDB `/watch/providers` data is displayed): "Watch provider data powered by JustWatch." This applies on any screen showing watch-provider results sourced from TMDB.

**v1 has no TMDB or JustWatch attribution obligations** — neither API is called in v1.

### 3.3 Commercial Terms (v2 reference)

Free developer key is valid for non-commercial portfolio use; $149/mo commercial plan required only when the app generates revenue. No retroactive obligation. TMDB defines commercial use as deriving revenue from TMDB data, not mere public accessibility.

### 3.4 Rate Limits (v2 reference)

~40 requests per 10-second window per IP. No monthly hard cap.

### 3.5 Caching (v2 reference)

TMDB encourages local caching; written Terms cap at 6 months per record.

---

## 4. Eliminated Sources

### 4.1 JustWatch — NO-GO

JustWatch is the upstream data provider for both TMDB watch providers and many aggregators. Direct access would be ideal, but:

- **Unofficial GraphQL API** (`https://apis.justwatch.com/graphql`): Technically accessible with no authentication, but JustWatch's Terms of Use explicitly prohibit scraping, bots, robots, and data mining. Using this for a production consumer application is a material ToS violation with risk of IP ban, legal action, and data loss.
- **Official partner API**: Requires a business partnership agreement. Contact is `data-partner@justwatch.com`. Pricing is not public and is assumed enterprise-level. Not viable for a small project without prior agreement and budget approval.

JustWatch is listed here for completeness. If the project scales and Movie of the Night coverage proves insufficient, a JustWatch partnership inquiry may be worth pursuing — but this requires user approval of budget and negotiation effort.

### 4.2 Watchmode — NO-GO

Good feature set (offer type distinction, season-level, deep links), but:
- Israel coverage is unconfirmed in all public documentation.
- Commercial use requires $349/month minimum (paid plan).
- Free tier is explicitly non-commercial and limited to 3 countries (US, Canada, UK).

Not a viable option at current pricing given an unverified Israel capability.

### 4.3 Official Provider APIs — NO-GO

Netflix shut down its public API in 2014. Disney+, Apple TV+, Amazon Prime Video, and HBO Max (Max) have no public developer APIs for catalog or availability data. No path exists via official channels.

### 4.4 Utelly and Reelgood — NO-GO

No confirmed Israel coverage, opaque enterprise pricing, insufficient public documentation to evaluate suitability.

---

## 5. Provider-Level Coverage Assessment (Israel) — v1 Final

| Provider | MOTN slug | Live verification | V1 status |
|---|---|---|---|
| Netflix | `netflix` | **Confirmed** — subscription only | **V1 — GO** |
| Amazon Prime Video | `prime` | **Confirmed** — subscription + free | **V1 — GO** |
| Apple TV+ | `apple` | **Confirmed** — subscription + rent + buy (mix; filter required) | **V1 — GO (subscription filter mandatory)** |
| Max (HBO Max) | `hbo` | **Confirmed** — subscription only | **V1 — GO** |
| Disney+ | `disney` | **Absent from MOTN IL** — API coverage gap; Disney+ live in IL with ~447K subscribers | **DEFERRED TO V2** |

**IL services also confirmed in Movie of the Night (not in v1 scope):** Mubi (`mubi`), Curiosity Stream (`curiosity`), Crunchyroll (`crunchyroll`), Zee5 (`zee5`). These are out of scope for MVP per SPEC §1 but confirm MOTN has broad IL coverage and may be added in future versions.

---

## 6. Offer Type, Season, and Deep-Link Coverage

| Requirement | Movie of the Night | Evidence |
|---|---|---|
| Distinguish SUBSCRIPTION vs RENT vs BUY | Yes — `offerType` field | API docs: `subscription`, `rent`, `buy`, `free` |
| Season-level availability (not inferred from series) | Yes — per-season `streamingOptions` | Docs list season and episode objects |
| Deep links to provider | Yes — at title, season, episode level | Docs confirm direct streaming service URLs |
| Verified deep link or fall back to provider search | Yes — links are sourced from API | FR-015 satisfied |

---

## 7. API Request Volume Estimates — V1 (MOTN only, four providers)

**Note:** These are planning estimates. Actual numbers must be measured from the first live ingest run. MOTN does not publish per-country catalog sizes.

**Key inputs (from live fixture analysis and confirmed page sizes):**
- Movie page size: 20 items/page
- Series page size: 15 items/page (default) or 10 (episode granularity)
- `/changes` page size: 25 items/page
- Apple TV+ subscription filter: live fixtures show first page of IL movies is 100% rent/buy; subscription titles are a subset of all pages returned. Budget assumes ~3× page overhead for Apple TV+ movies.
- Season detail calls: `getShow({ seriesGranularity: "season" })` needed per series to populate season-level data.

### 7.1 Initial full catalog ingest (one-time)

| Provider | Est. subscription titles (IL) | Movie pages | Series pages | Season detail calls | Total requests |
|---|---|---|---|---|---|
| Netflix | ~1,000–2,000 | ~25–50 | ~35–70 | ~200–400 | ~260–520 |
| Prime Video | ~800–1,800 | ~20–45 | ~30–60 | ~150–350 | ~200–455 |
| Apple TV+ | ~50–150 | ~15–30 (high non-sub overhead) | ~8–15 | ~15–40 | ~38–85 |
| Max (HBO Max) | ~300–600 | ~8–15 | ~12–25 | ~50–120 | ~70–160 |
| **Total** | **~2,150–4,550** | **~68–140** | **~85–170** | **~415–910** | **~568–1,220** |

**Conclusion:** Initial ingest requires approximately **570–1,220 MOTN requests** — likely above the free tier's 1,000/month ceiling. The **Starter plan ($49/mo, 25,000 requests)** comfortably covers initial ingest plus several months of refresh. **User approval required before activating Starter plan** (per CLAUDE.md and NFR-007 — this is a Milestone 2 gate, not a Milestone 1 gate).

No TMDB requests in v1.

### 7.2 Ongoing monthly refresh (via `/changes` + selective re-fetch)

| Activity | Est. requests/month |
|---|---|
| `/changes` polling — 4 providers × 1 call/day × 30 days | ~120 |
| Fetching full details for changed titles — est. 5–20 new/updated/day × 4 providers | ~150–600 |
| Season detail re-fetch for changed series | ~50–200 |
| Re-checking titles flagged `expiresSoon` by streaming option | ~20–80 |
| **Total monthly ongoing** | **~340–1,000** |

**Conclusion:** Ongoing refresh fits within the **free tier (1,000 req/month)** in average months. High-churn periods (e.g. large content drops) may push above 1,000. If ongoing use exceeds the free tier, Starter plan ($49/mo) provides comfortable headroom.

### 7.3 V2 Disney+ estimate (reference, not v1)

If TMDB Watch Providers is used for Disney+ in v2:
- Discover pages: ~30–60 requests
- Per-title `/watch/providers` confirmation: ~300–600 requests
- Monthly re-verification: ~30–150 requests
- TMDB has no monthly quota; these are free-tier compatible

---

## 8. Estimated Costs — V1

| Component | Service | Tier | Est. Cost | Notes |
|---|---|---|---|---|
| Availability + metadata (Milestone 0 verification) | Movie of the Night | Free | $0 | 1,000 req/mo; sufficient for verification |
| Availability + metadata (Milestone 2 initial ingest) | Movie of the Night | Starter | $49/mo (monthly subscription) | 25k req/mo covers ingest; cancel or downgrade after if refresh fits free tier |
| Availability + metadata (ongoing monthly refresh) | Movie of the Night | Free → Starter if needed | $0–$49/mo | ~340–1,000 req/mo; free tier often sufficient post-ingest |
| Title metadata | None (MOTN provides) | — | $0 | No TMDB API in v1 |
| Embeddings | TBD | TBD | TBD | Milestone 4 decision |
| LLM intent parsing | TBD | TBD | TBD | Milestone 4 decision |

**Pricing clarification (verified 2026-11-16):** The Starter plan is a **$49/month recurring subscription**, not a one-time charge. Strategy: subscribe at Milestone 2 start for the initial ingest month; if ongoing monthly refresh stays within the free tier (~340–1,000 req/mo), downgrade back to free. Minimum expected cost: one month at $49. Confirm cancellation policy with MOTN before subscribing.

**Minimum viable cost for Milestone 0–3 (non-commercial portfolio):** $0/month during development; minimum **$49 for the Milestone 2 initial ingest month** (monthly subscription; may cancel after). Requires explicit user approval before activation.

**No paid service will be activated without explicit user approval.**

**No paid service will be activated without explicit user approval.**

---

## 9. Licensing, Attribution, and Terms Summary

| Source | Required Attribution | Commercial License | Caching |
|---|---|---|---|
| Movie of the Night | "the streaming availability information is provided by Streaming Availability API by Movie of the Night" (must link to `https://www.movieofthenight.com/about/api`) — on a visible page of the app | Included in all tiers (even free); commercial use permitted | Local DB caching permitted; no redistribution to 3rd parties; image URLs expire 6–12 mo (must track and refresh) |
| TMDB | *(Not used in v1 — see §3 for v2 reference)* | — | — |
| JustWatch | *(Not used in v1 — no TMDB watch-provider calls)* | — | — |

**V1 has exactly one attribution obligation:** the Movie of the Night attribution line. It must appear on a visible page (About/Footer) before any public deployment.

---

## 10. Data Freshness and Staleness Policy (Proposed)


| Event | Action |
|---|---|
| New availability observation ingested | Status = `VERIFIED`, `checked_at` = now |
| TTL expires (configurable; suggested: 3 days for subscription, 1 day for new titles) | Transition to `STALE`; show warning and `checked_at` timestamp in UI |
| `/changes` endpoint reports removal | Transition to `UNAVAILABLE`; remove from eligible results |
| Source API unavailable | Serve `STALE` records with explicit UI warning; do not assert current availability |
| `UNVERIFIED` record | Never show as eligible |

This policy satisfies FR-011, FR-012, FR-013, and §10.3. Exact TTLs are deferred pending live measurement of Movie of the Night update frequency.

---

## 11. Known Gaps and Risks

| Risk | Severity | Status / Mitigation |
|---|---|---|
| Apple TV+ IL catalog contains rent/buy titles | **HIGH — CONFIRMED** | First page of IL movies: 100% rent/buy (0 subscription). Series: ~80% subscription. Production ingestion **must** filter client-side to `type === "subscription"` for all providers. `check2_apple` failure correctly detected this; not a script bug. |
| MOTN season number: no explicit field | MEDIUM | `Season` type has no `seasonNumber`. Must derive from array position: `seasonNumber = index + 1`. Validate against known series in fixture testing. Document assumption in ingestion job. |
| Image URLs from MOTN expire in 6–12 months | MEDIUM | MOTN image CDN URLs are time-limited. Store `imageSet` URLs with an expiry timestamp (derive from MOTN terms: 6–12 months); implement background refresh job. No fallback to TMDB in v1 — re-fetch from MOTN on expiry. |
| Per-second rate limits on MOTN undocumented | MEDIUM | Not published in API spec or terms. Implement conservative throttling (~2 req/s) in ingestion worker; test empirically and adjust. |
| Initial MOTN ingest exceeds free tier (1,000 req/mo) | MEDIUM | Starter plan ($49/mo, monthly subscription) needed for ~570–1,220 initial ingest requests. **Milestone 2 gate — user approval required before activating.** |
| Disney+ absent from MOTN IL | MEDIUM (v1 known gap) | **DEFERRED.** Disney+ live in IL (~447K subscribers) but absent from MOTN IL. Accepted scope reduction for v1; v2 options documented in §2A. |
| MOTN overview/metadata completeness | LOW | MOTN sources metadata from TMDB; completeness should be equivalent. Missing overviews or empty genres are possible for obscure titles. Ingestion job should count and log missing fields; titles with no synopsis or poster are still eligible if availability is confirmed. |
| MOTN API pricing or availability changes | LOW | Adapter interface enables source replacement without touching search/browse/recommendation code. |
| CHECK 2–5 script failures | RESOLVED | Root cause was `catalogs: "netflix:subscription"` — wrong format. Correct format is bare slug. Fixed; re-run confirmed 12/14 passing. |
| `check2_apple` failure | RESOLVED | Correctly detected rent/buy mix. Expected behavior; not a bug. |
| `check2_disney` failure | RESOLVED (by deferral) | Expected — `disney` slug absent from IL. Disney+ deferred to v2. |

---

## 12. Recommended Architecture (Availability Adapter) — V1

V1 uses a single adapter. No metadata adapter is needed — MOTN provides both availability and metadata in one API call.

```
AvailabilityAdapter (interface — designed for multi-source extensibility)
  └─ MovieOfTheNightAdapter (sole v1 adapter)
       ├─ searchShowsByFilters({ country: "il", catalogs: [slug] })
       │    → paginated catalog enumeration (movies + series)
       │    → client-side filter: streamingOptions["il"].some(o => o.type === "subscription")
       │    → title metadata extracted from same Show object (no second API call)
       ├─ getShow({ id, country: "il", seriesGranularity: "season" })
       │    → per-title refresh and season-level availability
       └─ getChanges({ country: "il", catalogs: [slug], changeType, from })
            → incremental refresh; maps ChangeType.{New,Removed,Updated,Expiring}

  (future v2 — not implemented in v1)
  └─ TMDBWatchProviderAdapter
       └─ Disney+ only, via /watch/providers + Discover; see §2A
```

Every `AvailabilityObservation` output by `MovieOfTheNightAdapter` carries:
- `source = "movie_of_the_night"`
- `checkedAt` = `new Date()`
- `validUntil` = derived from `streamingOption.expiresOn` (Unix timestamp from API)
- `deepLink` = `streamingOption.link` (always populated)
- `rawReference` = MOTN show ID

---

## 13. Verification Script

A live API verification script is available at `scripts/m0-verify.ts`. It runs all five checks below against the real API and saves redacted fixtures to `scripts/fixtures/`.

**To run (once you have a free Movie of the Night API key):**
```sh
MOTN_API_KEY=<your-key> npx tsx scripts/m0-verify.ts
```

The script checks:
1. Israel provider list — confirms all five target services by slug
2. Subscription offer-type filtering — confirms `offerType=subscription` on sampled titles per provider
3. Season-level `streamingOptions` — fetches a TV series and checks per-season data
4. Deep link presence — confirms direct streaming service URLs in responses
5. `/changes` endpoint — confirms incremental sync is reachable

No data is committed; all fixtures are written locally for review.

---

## 14. GO / CONDITIONAL GO / NO-GO Decision

**GO — four-provider, MOTN-only v1 architecture**

### Resolved conditions

- ~~[C1] Disney+ approach~~ — **Resolved.** Disney+ deferred to v2. V1 launches with four providers on MOTN only. See §2A.
- ~~[C2] `m0-verify.ts` re-run~~ — **Resolved.** 12/14 passing. `check2_apple` and `check2_disney` failures explained and expected.
- ~~[C6] TMDB Disney+ verification~~ — **Dropped.** Disney+ deferred to v2; TMDB not used in v1. `scripts/m0-verify-disney-tmdb.ts` is preserved for v2 reference but not required for Milestone 0.
- ~~TMDB metadata coverage question~~ — **Resolved.** MOTN SDK confirmed to provide all required metadata fields (§2.11). TMDB not needed for v1.

### Remaining condition before Milestone 0 is DONE

**[C3] User explicitly accepts this updated feasibility report and adapter interface design** (`docs/ADAPTER_INTERFACE_DESIGN.md`).

Specifically, user confirms:
- ✅ V1 launches with Netflix, Prime Video, Apple TV+, Max (HBO Max) — four providers
- ✅ Movie of the Night is the sole data source for v1 (availability + metadata + images)
- ✅ Disney+ deferred to v2
- ✅ TMDB not used in v1; no TMDB API key required
- ✅ Subscription-only filtering mandatory client-side for all providers (especially Apple TV+)
- ✅ Single `MovieOfTheNightAdapter` for v1; interface designed for future adapters
- ✅ Season number derived from array position (index + 1) — documented limitation
- ✅ Image URLs expire in 6–12 months — requires background refresh job in Milestone 2

### Condition required before Milestone 2 (full ingestion)

**[C4] User approves Movie of the Night Starter plan ($49, one-time)** for the initial bulk catalog ingest. Required because initial ingest (~570–1,220 requests) likely exceeds the free tier (1,000 req/mo). This approval is a Milestone 2 gate, not a Milestone 1 gate — no money spent until Milestone 2 begins.

### Path summary

| Gate | Condition | Cost |
|---|---|---|
| Milestone 0 → 1 | [C3] Accept this report and adapter design | $0 |
| Milestone 1 → 2 | [C4] Approve Starter plan | $49/mo (at minimum one month) |
| Monetization | TMDB commercial license if revenue added | $149/mo at that point |

---

*Report produced by Claude Code on 2026-11-14. Updated 2026-11-15 (rev 1): live API verification results, Disney+ coverage gap confirmed, CHECK 2–5 root cause fixed, hybrid two-source architecture proposed. Updated 2026-11-15 (rev 2): Apple TV+ IL catalog mix confirmed from fixtures, subscription filter design finalized, `m0-verify-disney-tmdb.ts` created. Updated 2026-11-16 (rev 3): Disney+ deferred to v2; TMDB removed from v1 scope; MOTN confirmed as sole data source providing availability + metadata + images; SDK metadata coverage investigation documented (§2.11); single-source architecture finalized; request budget recalculated for four-provider MOTN-only v1; attribution simplified to MOTN only; risks updated; conditions updated. Milestone 0 of Streaming Discovery.*
