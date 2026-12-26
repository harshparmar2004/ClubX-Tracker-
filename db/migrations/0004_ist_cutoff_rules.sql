-- =============================================================================
-- Migration 0004: IST Default Timezone + Daily Posting Cutoff (10:00 PM) & Manager Review Time
-- =============================================================================

ALTER TABLE app_config
  ADD COLUMN IF NOT EXISTS daily_cutoff_hour INTEGER NOT NULL DEFAULT 22 CHECK (daily_cutoff_hour BETWEEN 1 AND 24),
  ADD COLUMN IF NOT EXISTS manager_review_time TEXT NOT NULL DEFAULT '22:30';

ALTER TABLE app_config
  ALTER COLUMN timezone SET DEFAULT 'Asia/Kolkata',
  ALTER COLUMN day_grace_hours SET DEFAULT 0;

-- Recreate safe view with new columns
DROP VIEW IF EXISTS app_config_public;
CREATE VIEW app_config_public AS
SELECT
  id,
  meta_app_id,
  (encrypted_meta_app_secret IS NOT NULL AND encrypted_meta_app_secret <> '') AS has_meta_app_secret,
  redirect_uri,
  timezone,
  daily_cutoff_hour,
  manager_review_time,
  day_grace_hours,
  month_start_day,
  default_story_min,
  default_reel_min,
  sync_frequency_minutes,
  alert_rules,
  updated_at
FROM app_config;

-- Recreate SECURITY DEFINER reader for viewers under RLS
DROP FUNCTION IF EXISTS get_app_config_safe();
CREATE FUNCTION get_app_config_safe()
RETURNS TABLE (
  id INTEGER,
  meta_app_id TEXT,
  has_meta_app_secret BOOLEAN,
  redirect_uri TEXT,
  timezone TEXT,
  daily_cutoff_hour INTEGER,
  manager_review_time TEXT,
  day_grace_hours INTEGER,
  month_start_day INTEGER,
  default_story_min INTEGER,
  default_reel_min INTEGER,
  sync_frequency_minutes INTEGER,
  alert_rules JSONB,
  updated_at TIMESTAMPTZ
)
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    c.id, c.meta_app_id,
    (c.encrypted_meta_app_secret IS NOT NULL AND c.encrypted_meta_app_secret <> '') AS has_meta_app_secret,
    c.redirect_uri, c.timezone, c.daily_cutoff_hour, c.manager_review_time,
    c.day_grace_hours, c.month_start_day,
    c.default_story_min, c.default_reel_min, c.sync_frequency_minutes,
    c.alert_rules, c.updated_at
  FROM app_config c
  WHERE c.id = 1;
$$ LANGUAGE SQL STABLE;
