-- Migration 0003: Personalization security and privacy
-- Adds RLS policies, tracking consent, and recommendation performance indexes.
--
-- Apply via: paste into Supabase SQL Editor → Run
--
-- Safety notes:
--   • All statements use IF EXISTS / IF NOT EXISTS or DROP-then-CREATE — safe to re-run.
--   • ALTER TABLE ... ENABLE ROW LEVEL SECURITY is idempotent in Postgres.
--   • DROP POLICY IF EXISTS before CREATE POLICY makes policies idempotent.
--   • The application connects via service_role (DATABASE_URL), which bypasses RLS
--     automatically. These policies enforce isolation for any direct client-side
--     Supabase queries using the anon/authenticated key. Application-layer
--     WHERE user_id = $userId guards in API routes remain the primary enforcement.

-- ── 1. Enable RLS on all user-scoped tables ──────────────────────────────────

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_title_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE interaction_events ENABLE ROW LEVEL SECURITY;

-- ── 2. RLS policies ──────────────────────────────────────────────────────────
-- Each user may only read and modify their own rows.
-- Service role bypasses all RLS automatically — no explicit service-role policy needed.

-- profiles
DROP POLICY IF EXISTS "profiles_select_own" ON profiles;
CREATE POLICY "profiles_select_own" ON profiles
  FOR SELECT USING (user_id = auth.uid());

DROP POLICY IF EXISTS "profiles_update_own" ON profiles;
CREATE POLICY "profiles_update_own" ON profiles
  FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- user_subscriptions
DROP POLICY IF EXISTS "user_subs_own" ON user_subscriptions;
CREATE POLICY "user_subs_own" ON user_subscriptions
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- user_preferences
DROP POLICY IF EXISTS "user_prefs_own" ON user_preferences;
CREATE POLICY "user_prefs_own" ON user_preferences
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- user_title_states
DROP POLICY IF EXISTS "user_title_states_own" ON user_title_states;
CREATE POLICY "user_title_states_own" ON user_title_states
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- user_ratings
DROP POLICY IF EXISTS "user_ratings_own" ON user_ratings;
CREATE POLICY "user_ratings_own" ON user_ratings
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- interaction_events:
--   INSERT  — allowed when user_id matches the authenticated user, OR user_id is null (guest).
--   SELECT  — users can only read their own events; guests (null user_id) have no SELECT access.
DROP POLICY IF EXISTS "interaction_events_insert" ON interaction_events;
CREATE POLICY "interaction_events_insert" ON interaction_events
  FOR INSERT WITH CHECK (user_id = auth.uid() OR user_id IS NULL);

DROP POLICY IF EXISTS "interaction_events_select_own" ON interaction_events;
CREATE POLICY "interaction_events_select_own" ON interaction_events
  FOR SELECT USING (user_id = auth.uid());

-- ── 3. Tracking consent columns on profiles ──────────────────────────────────
-- tracking_consent: false by default — no events are collected until user opts in.
-- tracking_consent_updated_at: set by application when consent changes.

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS tracking_consent BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS tracking_consent_updated_at TIMESTAMPTZ;

-- ── 4. Performance indexes for recommendations ──────────────────────────────
-- Partial indexes for fast exclusion/inclusion of watched/hidden/watchlisted titles.

CREATE INDEX IF NOT EXISTS idx_user_title_states_watchlisted
  ON user_title_states (user_id)
  WHERE watchlisted = true;

CREATE INDEX IF NOT EXISTS idx_user_title_states_watched
  ON user_title_states (user_id)
  WHERE watched = true;

CREATE INDEX IF NOT EXISTS idx_user_title_states_hidden
  ON user_title_states (user_id)
  WHERE hidden = true;

-- For taste vector computation: fetch positive/negative rated titles per user
CREATE INDEX IF NOT EXISTS idx_user_ratings_user_stars
  ON user_ratings (user_id, stars);

-- For warm-start signal aggregation: count events by type per user
CREATE INDEX IF NOT EXISTS idx_interaction_events_user_type
  ON interaction_events (user_id, event_type)
  WHERE user_id IS NOT NULL;
