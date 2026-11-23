CREATE TYPE "public"."availability_scope" AS ENUM('TITLE', 'SEASON');--> statement-breakpoint
CREATE TYPE "public"."availability_source" AS ENUM('movie_of_the_night', 'tmdb_watch_providers');--> statement-breakpoint
CREATE TYPE "public"."availability_status" AS ENUM('VERIFIED', 'STALE', 'UNVERIFIED', 'UNAVAILABLE');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."offer_type" AS ENUM('SUBSCRIPTION', 'RENT', 'BUY', 'FREE', 'UNKNOWN');--> statement-breakpoint
CREATE TYPE "public"."show_type" AS ENUM('MOVIE', 'SERIES');--> statement-breakpoint
CREATE TABLE "availability_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title_id" uuid NOT NULL,
	"season_id" uuid,
	"provider_id" uuid NOT NULL,
	"country_code" varchar(2) NOT NULL,
	"offer_type" "offer_type" NOT NULL,
	"scope" "availability_scope" NOT NULL,
	"status" "availability_status" NOT NULL,
	"source" "availability_source" NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"valid_until" timestamp with time zone,
	"deep_link" text,
	"fallback_link" text,
	"tier_note" text,
	"raw_reference" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "external_title_ids" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title_id" uuid NOT NULL,
	"source" varchar(32) NOT NULL,
	"external_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "genres" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(64) NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "genres_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "ingestion_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_type" varchar(64) NOT NULL,
	"source" "availability_source" NOT NULL,
	"idempotency_key" varchar(128),
	"cursor" text,
	"status" "job_status" DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"discovered_count" integer DEFAULT 0 NOT NULL,
	"ingested_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"error_summary" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ingestion_jobs_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "interaction_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"session_id" uuid,
	"title_id" uuid,
	"event_type" varchar(64) NOT NULL,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"country_code" varchar(2) DEFAULT 'IL' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "providers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(32) NOT NULL,
	"display_name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "providers_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "seasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title_id" uuid NOT NULL,
	"season_number" integer NOT NULL,
	"name" text,
	"first_air_year" integer,
	"last_air_year" integer
);
--> statement-breakpoint
CREATE TABLE "title_embeddings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title_id" uuid NOT NULL,
	"model_id" varchar(128) NOT NULL,
	"content_hash" varchar(64) NOT NULL,
	"embedding_json" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "title_genres" (
	"title_id" uuid NOT NULL,
	"genre_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "titles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" "show_type" NOT NULL,
	"canonical_title" text NOT NULL,
	"original_title" text,
	"synopsis" text,
	"release_year" integer,
	"first_air_year" integer,
	"last_air_year" integer,
	"runtime" integer,
	"season_count" integer,
	"episode_count" integer,
	"poster_url" text,
	"backdrop_url" text,
	"poster_url_expires_at" timestamp with time zone,
	"rating" real,
	"popularity" real DEFAULT 0 NOT NULL,
	"metadata_source" "availability_source" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_preferences" (
	"user_id" uuid NOT NULL,
	"genre_id" uuid NOT NULL,
	"weight" real DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_ratings" (
	"user_id" uuid NOT NULL,
	"title_id" uuid NOT NULL,
	"stars" integer NOT NULL,
	"review_text" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_stars_range" CHECK ("user_ratings"."stars" >= 1 AND "user_ratings"."stars" <= 5)
);
--> statement-breakpoint
CREATE TABLE "user_subscriptions" (
	"user_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_title_states" (
	"user_id" uuid NOT NULL,
	"title_id" uuid NOT NULL,
	"watchlisted" boolean DEFAULT false NOT NULL,
	"watched" boolean DEFAULT false NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "availability_observations" ADD CONSTRAINT "availability_observations_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability_observations" ADD CONSTRAINT "availability_observations_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability_observations" ADD CONSTRAINT "availability_observations_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_title_ids" ADD CONSTRAINT "external_title_ids_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interaction_events" ADD CONSTRAINT "interaction_events_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_embeddings" ADD CONSTRAINT "title_embeddings_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_genres" ADD CONSTRAINT "title_genres_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_genres" ADD CONSTRAINT "title_genres_genre_id_genres_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."genres"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_user_id_profiles_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_genre_id_genres_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."genres"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_ratings" ADD CONSTRAINT "user_ratings_user_id_profiles_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_ratings" ADD CONSTRAINT "user_ratings_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_subscriptions" ADD CONSTRAINT "user_subscriptions_user_id_profiles_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_subscriptions" ADD CONSTRAINT "user_subscriptions_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_title_states" ADD CONSTRAINT "user_title_states_user_id_profiles_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_title_states" ADD CONSTRAINT "user_title_states_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_availability_eligibility" ON "availability_observations" USING btree ("country_code","provider_id","offer_type","status","title_id");--> statement-breakpoint
CREATE INDEX "idx_availability_title" ON "availability_observations" USING btree ("title_id");--> statement-breakpoint
CREATE INDEX "idx_availability_valid_until" ON "availability_observations" USING btree ("valid_until");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_external_title_ids" ON "external_title_ids" USING btree ("source","external_id");--> statement-breakpoint
CREATE INDEX "idx_external_title_ids_title" ON "external_title_ids" USING btree ("title_id");--> statement-breakpoint
CREATE INDEX "idx_ingestion_jobs_status" ON "ingestion_jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_ingestion_jobs_source" ON "ingestion_jobs" USING btree ("source");--> statement-breakpoint
CREATE INDEX "idx_interaction_events_user" ON "interaction_events" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_interaction_events_title" ON "interaction_events" USING btree ("title_id");--> statement-breakpoint
CREATE INDEX "idx_interaction_events_created" ON "interaction_events" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_seasons" ON "seasons" USING btree ("title_id","season_number");--> statement-breakpoint
CREATE INDEX "idx_seasons_title" ON "seasons" USING btree ("title_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_title_embeddings" ON "title_embeddings" USING btree ("title_id","model_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_title_genres" ON "title_genres" USING btree ("title_id","genre_id");--> statement-breakpoint
CREATE INDEX "idx_title_genres_genre" ON "title_genres" USING btree ("genre_id");--> statement-breakpoint
CREATE INDEX "idx_titles_type" ON "titles" USING btree ("type");--> statement-breakpoint
CREATE INDEX "idx_titles_release_year" ON "titles" USING btree ("release_year");--> statement-breakpoint
CREATE INDEX "idx_titles_popularity" ON "titles" USING btree ("popularity");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_preferences" ON "user_preferences" USING btree ("user_id","genre_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_ratings" ON "user_ratings" USING btree ("user_id","title_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_subscriptions" ON "user_subscriptions" USING btree ("user_id","provider_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_title_states" ON "user_title_states" USING btree ("user_id","title_id");--> statement-breakpoint
CREATE INDEX "idx_user_title_states_user" ON "user_title_states" USING btree ("user_id");