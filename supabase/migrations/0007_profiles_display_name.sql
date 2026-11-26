-- Migration 0007: Add display_name to profiles and update handle_new_user trigger
--
-- Background
-- ───────────
-- profiles.display_name was not collected at registration. This migration
-- adds the column and updates the handle_new_user trigger so that display_name
-- provided via auth.signUp({ options: { data: { display_name: "..." } } }) is
-- written into the profile row automatically at account creation time.
--
-- Column properties
-- ─────────────────
-- • Nullable: existing accounts have no display_name — that is acceptable.
-- • Length constraint: 1–64 characters (after trimming) when non-null.
--   Enforced at DB level for defence in depth; also enforced at API level.
-- • TRIM applied in trigger so leading/trailing whitespace from client input
--   does not reach the stored value.
--
-- Trigger update
-- ──────────────
-- CREATE OR REPLACE FUNCTION does not change the trigger binding (the trigger
-- was created by migration 0001 and remains in place). Only the function body
-- changes: it now reads raw_user_meta_data->>'display_name' and trims it.
-- ON CONFLICT (user_id) DO NOTHING is preserved — idempotent for duplicate
-- auth events.
--
-- RLS / security
-- ──────────────
-- profiles is covered by migration 0003 RLS (user-scoped policies).
-- display_name is a profile field, governed by the same policies.
-- No new SECURITY DEFINER functions are introduced.
--
-- Idempotency
-- ───────────
-- ALTER TABLE ... ADD COLUMN IF NOT EXISTS: safe to re-run.
-- ALTER TABLE ... ADD CONSTRAINT: will error if already applied — intentionally
--   not IF NOT EXISTS because constraint names are unique in a schema; re-running
--   this migration in a fresh environment applies it once.
-- CREATE OR REPLACE FUNCTION: idempotent.

-- ── 1. Add column ─────────────────────────────────────────────────────────────

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS display_name text;

-- ── 2. Length constraint ──────────────────────────────────────────────────────
-- Enforced at DB level in addition to API validation.
-- Nullable values bypass the check (existing accounts without a name).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_name = 'profiles'
      AND constraint_name = 'profiles_display_name_length'
  ) THEN
    ALTER TABLE profiles
      ADD CONSTRAINT profiles_display_name_length
      CHECK (display_name IS NULL OR (char_length(display_name) >= 1 AND char_length(display_name) <= 64));
  END IF;
END $$;

-- ── 3. Update handle_new_user trigger to include display_name ─────────────────
-- Reads raw_user_meta_data->>'display_name' (populated by auth.signUp options.data).
-- TRIM removes accidental leading/trailing whitespace.
-- LEFT(..., 64) truncates before the CHECK constraint is evaluated. Without this,
--   a client-supplied display_name longer than 64 chars would cause the INSERT to
--   violate the CHECK constraint and the profile row would NOT be created — the
--   new user would be left without a profile row entirely.
-- NULLIF('', ...) converts a blank-after-trim value to NULL (no name supplied).

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (user_id, display_name)
  VALUES (
    NEW.id,
    NULLIF(LEFT(TRIM(COALESCE(NEW.raw_user_meta_data->>'display_name', '')), 64), '')
  )
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;
