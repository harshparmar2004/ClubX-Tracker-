-- =============================================================================
-- Migration 0009: Production Defaults (IST + 10 PM Cutoff), Composite Indexes,
--                 and Strict Case-Insensitive Super Admin Profile Hardening
-- =============================================================================

-- 1. Fix fresh-database app_config row (0001 inserted id=1 with America/New_York & 3h grace
--    before 0004 changed column defaults). Only updates untouched default values.
UPDATE app_config
SET timezone = 'Asia/Kolkata',
    daily_cutoff_hour = 22,
    manager_review_time = '22:30',
    day_grace_hours = 0,
    default_story_min = 15,
    default_reel_min = 2,
    default_post_min = 0,
    updated_at = NOW()
WHERE id = 1
  AND timezone = 'America/New_York'
  AND day_grace_hours = 3;

-- 2. Add genuine composite media index including media_type (0007 reused 0001's index name)
--    plus fast time-range indexes for Company Live Board & Monthly History at 50+ pages.
CREATE INDEX IF NOT EXISTS idx_media_page_product_media_type_posted
  ON media (page_id, media_product_type, media_type, posted_at DESC);

CREATE INDEX IF NOT EXISTS idx_media_posted_at
  ON media (posted_at DESC);

CREATE INDEX IF NOT EXISTS idx_stories_posted_at
  ON stories (posted_at DESC);

-- 3. Enforce case-insensitive uniqueness on Super Admin emails and restrict raw
--    profiles SELECT (which contains password_hash) strictly to admin/system roles.
CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_email_lower
  ON profiles (LOWER(email));

DROP POLICY IF EXISTS profiles_select ON profiles;
CREATE POLICY profiles_select ON profiles FOR SELECT
  USING (app_is_admin_or_system());
