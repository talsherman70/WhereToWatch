import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  uniqueIndex,
  index,
  pgEnum,
  primaryKey,
  real,
  varchar,
  jsonb,
  check,
  bigint,
  customType,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// ── pgvector custom type ────────────────────────────────────────────────────
// vector(512) column backed by pgvector extension.
// Stored as "[f1,f2,...]" on the wire; returned as number[] in JS.
export const vector512 = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return "vector(512)";
  },
  toDriver(value: number[]): string {
    return `[${value.join(",")}]`;
  },
  fromDriver(value: string): number[] {
    return value
      .slice(1, -1)
      .split(",")
      .map(Number);
  },
});

// ── Enums ──────────────────────────────────────────────────────────────────

export const showTypeEnum = pgEnum("show_type", ["MOVIE", "SERIES"]);
export const offerTypeEnum = pgEnum("offer_type", [
  "SUBSCRIPTION",
  "RENT",
  "BUY",
  "FREE",
  "UNKNOWN",
]);
export const availabilityStatusEnum = pgEnum("availability_status", [
  "VERIFIED",
  "STALE",
  "UNVERIFIED",
  "UNAVAILABLE",
]);
export const availabilityScopeEnum = pgEnum("availability_scope", ["TITLE", "SEASON"]);
export const availabilitySourceEnum = pgEnum("availability_source", [
  "movie_of_the_night",
  "tmdb_watch_providers", // reserved for v2 Disney+
]);
export const jobStatusEnum = pgEnum("job_status", [
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
]);

// ── providers ──────────────────────────────────────────────────────────────

export const providers = pgTable("providers", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: varchar("slug", { length: 32 }).notNull().unique(),
  displayName: text("display_name").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── profiles ──────────────────────────────────────────────────────────────

export const profiles = pgTable("profiles", {
  userId: uuid("user_id").primaryKey(), // FK → auth.users managed by Supabase
  countryCode: varchar("country_code", { length: 2 }).notNull().default("IL"),
  // Tracking consent (migration 0003). false by default — no events collected until opt-in.
  trackingConsent: boolean("tracking_consent").notNull().default(false),
  trackingConsentUpdatedAt: timestamp("tracking_consent_updated_at", { withTimezone: true }),
  // Account deletion tombstone (migration 0004). NULL = active account.
  // Set by DELETE /api/me; row removed after Supabase Auth user deletion succeeds.
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  // Display name (migration 0007). Nullable — existing accounts may have null.
  displayName: text("display_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── user_subscriptions ────────────────────────────────────────────────────

export const userSubscriptions = pgTable(
  "user_subscriptions",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => providers.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_user_subscriptions").on(t.userId, t.providerId)],
);

// ── genres ────────────────────────────────────────────────────────────────

export const genres = pgTable("genres", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: varchar("slug", { length: 64 }).notNull().unique(),
  name: text("name").notNull(),
});

// ── user_preferences ──────────────────────────────────────────────────────

export const userPreferences = pgTable(
  "user_preferences",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    genreId: uuid("genre_id")
      .notNull()
      .references(() => genres.id, { onDelete: "cascade" }),
    weight: real("weight").notNull().default(1.0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_user_preferences").on(t.userId, t.genreId)],
);

// ── titles ────────────────────────────────────────────────────────────────

export const titles = pgTable(
  "titles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    type: showTypeEnum("type").notNull(),
    canonicalTitle: text("canonical_title").notNull(),
    originalTitle: text("original_title"),
    synopsis: text("synopsis"),
    releaseYear: integer("release_year"),
    firstAirYear: integer("first_air_year"),
    lastAirYear: integer("last_air_year"),
    runtime: integer("runtime"), // minutes; movies only
    seasonCount: integer("season_count"), // series only
    episodeCount: integer("episode_count"), // series only
    posterUrl: text("poster_url"), // MOTN CDN URL; expires 6-12 months — track separately
    backdropUrl: text("backdrop_url"),
    posterUrlExpiresAt: timestamp("poster_url_expires_at", { withTimezone: true }),
    rating: real("rating"), // aggregated from MOTN
    popularity: real("popularity").notNull().default(0),
    metadataSource: availabilitySourceEnum("metadata_source").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_titles_type").on(t.type),
    index("idx_titles_release_year").on(t.releaseYear),
    index("idx_titles_popularity").on(t.popularity),
  ],
);

// ── external_title_ids ────────────────────────────────────────────────────

export const externalTitleIds = pgTable(
  "external_title_ids",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    titleId: uuid("title_id")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    source: varchar("source", { length: 32 }).notNull(), // "imdb", "tmdb", "motn"
    externalId: text("external_id").notNull(),
  },
  (t) => [
    uniqueIndex("uq_external_title_ids").on(t.source, t.externalId),
    index("idx_external_title_ids_title").on(t.titleId),
  ],
);

// ── title_genres ──────────────────────────────────────────────────────────

export const titleGenres = pgTable(
  "title_genres",
  {
    titleId: uuid("title_id")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    genreId: uuid("genre_id")
      .notNull()
      .references(() => genres.id, { onDelete: "cascade" }),
  },
  (t) => [
    uniqueIndex("uq_title_genres").on(t.titleId, t.genreId),
    index("idx_title_genres_genre").on(t.genreId),
  ],
);

// ── seasons ───────────────────────────────────────────────────────────────

export const seasons = pgTable(
  "seasons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    titleId: uuid("title_id")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    // Derived from MOTN seasons array index + 1.
    // INVARIANT: never display this without validating against fixture data.
    seasonNumber: integer("season_number").notNull(),
    name: text("name"),
    firstAirYear: integer("first_air_year"),
    lastAirYear: integer("last_air_year"),
  },
  (t) => [
    uniqueIndex("uq_seasons").on(t.titleId, t.seasonNumber),
    index("idx_seasons_title").on(t.titleId),
  ],
);

// ── availability_observations ─────────────────────────────────────────────

export const availabilityObservations = pgTable(
  "availability_observations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    titleId: uuid("title_id")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    seasonId: uuid("season_id").references(() => seasons.id, { onDelete: "cascade" }),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => providers.id, { onDelete: "restrict" }),
    countryCode: varchar("country_code", { length: 2 }).notNull(),
    offerType: offerTypeEnum("offer_type").notNull(),
    scope: availabilityScopeEnum("scope").notNull(),
    status: availabilityStatusEnum("status").notNull(),
    source: availabilitySourceEnum("source").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    validUntil: timestamp("valid_until", { withTimezone: true }),
    explicitExpiry: boolean("explicit_expiry").notNull().default(false),
    deepLink: text("deep_link"),
    fallbackLink: text("fallback_link"),
    tierNote: text("tier_note"),
    rawReference: text("raw_reference").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Primary eligibility index: country + provider + offer type + status + title
    index("idx_availability_eligibility").on(
      t.countryCode,
      t.providerId,
      t.offerType,
      t.status,
      t.titleId,
    ),
    index("idx_availability_title").on(t.titleId),
    index("idx_availability_valid_until").on(t.validUntil),
  ],
);

// ── title_embeddings ──────────────────────────────────────────────────────
// vector(512) column backed by pgvector (migration 0002_search_infrastructure.sql).
// embedding IS NULL until scripts/generate-embeddings.ts has run for the title.

export const titleEmbeddings = pgTable(
  "title_embeddings",
  {
    titleId: uuid("title_id")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    modelId: varchar("model_id", { length: 128 }).notNull(),
    contentHash: varchar("content_hash", { length: 64 }).notNull(),
    embedding: vector512("embedding"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_title_embeddings").on(t.titleId, t.modelId)],
);

// ── search_intent_cache ───────────────────────────────────────────────────
// Cached LLM intent extraction results (gpt-4o-mini). TTL 7 days.
// queryHash: SHA-256(normalized_query)

export const searchIntentCache = pgTable("search_intent_cache", {
  queryHash: text("query_hash").primaryKey(),
  intentJson: jsonb("intent_json").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── search_rate_limits ─────────────────────────────────────────────────────
// DB-backed rate limiting for the AI search endpoint.
// ipHash: SHA-256 of IP address (raw IP not stored for privacy).
// windowMinute: unix_epoch_seconds / 60 (truncated).

export const searchRateLimits = pgTable(
  "search_rate_limits",
  {
    ipHash: text("ip_hash").notNull(),
    windowMinute: bigint("window_minute", { mode: "number" }).notNull(),
    count: integer("count").notNull().default(1),
  },
  (t) => [index("idx_rate_limits_window").on(t.windowMinute)],
);

// ── event_rate_limits ──────────────────────────────────────────────────────
// DB-backed rate limiting for POST /api/events.
// Works across Vercel serverless instances (unlike in-memory approaches).
// user_id: internal UUID (not user-visible PII).
// windowMinute: unix_epoch_seconds / 60 (truncated).

export const eventRateLimits = pgTable(
  "event_rate_limits",
  {
    userId: text("user_id").notNull(),
    windowMinute: bigint("window_minute", { mode: "number" }).notNull(),
    count: integer("count").notNull().default(1),
  },
  (t) => [index("idx_event_rate_limits_window").on(t.windowMinute)],
);

// ── user_title_states ─────────────────────────────────────────────────────

export const userTitleStates = pgTable(
  "user_title_states",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    titleId: uuid("title_id")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    watchlisted: boolean("watchlisted").notNull().default(false),
    watched: boolean("watched").notNull().default(false),
    hidden: boolean("hidden").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_user_title_states").on(t.userId, t.titleId),
    index("idx_user_title_states_user").on(t.userId),
  ],
);

// ── user_ratings ──────────────────────────────────────────────────────────

export const userRatings = pgTable(
  "user_ratings",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    titleId: uuid("title_id")
      .notNull()
      .references(() => titles.id, { onDelete: "cascade" }),
    stars: integer("stars").notNull(), // 1–5; enforced by CHECK constraint below
    reviewText: text("review_text"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_user_ratings").on(t.userId, t.titleId),
    check("chk_stars_range", sql`${t.stars} >= 1 AND ${t.stars} <= 5`),
  ],
);

// ── interaction_events ────────────────────────────────────────────────────

export const interactionEvents = pgTable(
  "interaction_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id"), // nullable — guest events
    sessionId: uuid("session_id"),
    titleId: uuid("title_id").references(() => titles.id, { onDelete: "set null" }),
    eventType: varchar("event_type", { length: 64 }).notNull(),
    payload: jsonb("payload"), // minimal structured payload
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_interaction_events_user").on(t.userId),
    index("idx_interaction_events_title").on(t.titleId),
    index("idx_interaction_events_created").on(t.createdAt),
  ],
);

// ── ingestion_jobs ─────────────────────────────────────────────────────────

export const ingestionJobs = pgTable(
  "ingestion_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobType: varchar("job_type", { length: 64 }).notNull(),
    source: availabilitySourceEnum("source").notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 128 }).unique(),
    cursor: text("cursor"), // checkpoint for resumability
    status: jobStatusEnum("status").notNull().default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    discoveredCount: integer("discovered_count").notNull().default(0),
    ingestedCount: integer("ingested_count").notNull().default(0),
    skippedCount: integer("skipped_count").notNull().default(0),
    failedCount: integer("failed_count").notNull().default(0),
    errorSummary: text("error_summary"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    requestsUsed: integer("requests_used").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_ingestion_jobs_status").on(t.status),
    index("idx_ingestion_jobs_source").on(t.source),
  ],
);

// ── api_request_log ────────────────────────────────────────────────────────
// Pre-consumed MOTN API request log for crash-safe monthly budget tracking.
// Each row is inserted BEFORE the outbound API call.
// billing_month: YYYY-MM (UTC calendar month), set at insert time.
// run_type: 'auto' (cron) | 'manual' (developer scripts)
// See src/modules/ingestion/budget.ts for enforcement logic.

export const apiRequestLog = pgTable(
  "api_request_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    source: text("source").notNull(),
    runType: varchar("run_type", { length: 8 }).notNull().default("auto"),
    billingMonth: varchar("billing_month", { length: 7 }).notNull(),
    jobId: uuid("job_id").references(() => ingestionJobs.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_api_request_log_budget").on(t.source, t.runType, t.billingMonth),
    index("idx_api_request_log_total").on(t.source, t.billingMonth),
  ],
);

// ── api_budget_counters ───────────────────────────────────────────────────
// MVCC-safe atomic counters for monthly API budget enforcement.
// Updated via conditional UPDATE (count + 1 WHERE count < limit) to prevent
// races under PostgreSQL READ COMMITTED. api_request_log remains for audit.
// See src/modules/ingestion/budget.ts for enforcement logic.

export const apiBudgetCounters = pgTable(
  "api_budget_counters",
  {
    source: text("source").notNull(),
    runType: varchar("run_type", { length: 8 }).notNull().default("auto"),
    billingMonth: varchar("billing_month", { length: 7 }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.source, t.runType, t.billingMonth] })],
);

// ── refresh_watermarks ────────────────────────────────────────────────────
// Per-provider change-feed checkpoints. processed_through records the
// run_start_time of the last fully completed refresh for (source, provider_slug).
// Advanced only after ALL change types complete. Used as the base for the next
// run's `since` parameter (minus OVERLAP_SECONDS for clock drift safety).
// See src/modules/ingestion/watermarks.ts.

export const refreshWatermarks = pgTable(
  "refresh_watermarks",
  {
    source: text("source").notNull(),
    providerSlug: varchar("provider_slug", { length: 32 }).notNull(),
    processedThrough: timestamp("processed_through", { withTimezone: true }).notNull(),
    /** Earliest `since` timestamp ever used in a completed refresh for this provider.
     *  NULL until the first successful cron run writes it. Only moves backward (LEAST). */
    coverageSince: timestamp("coverage_since", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.source, t.providerSlug] })],
);
