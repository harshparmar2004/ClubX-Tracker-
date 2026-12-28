-- =============================================================================
-- Migration 0007: Media Format (`media_type`) & Optional Daily Post Targets
-- Tracks Reels, Carousels (`CAROUSEL_ALBUM`), and Photo/Feed Posts cleanly
-- while keeping daily Posts/Carousels optional (default 0 = tracked, non-blocking).
-- =============================================================================

-- 1. Preserve Instagram Graph API `media_type` (VIDEO | CAROUSEL_ALBUM | IMAGE) on media
ALTER TABLE media
  ADD COLUMN IF NOT EXISTS media_type TEXT;

CREATE INDEX IF NOT EXISTS idx_media_page_type_posted
  ON media (page_id, media_product_type, media_type, posted_at DESC);

-- 2. Optional daily Posts / Carousels minimum on app_config (default 0 = optional / non-blocking)
ALTER TABLE app_config
  ADD COLUMN IF NOT EXISTS default_post_min INTEGER NOT NULL DEFAULT 0 CHECK (default_post_min >= 0);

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
  default_post_min,
  sync_frequency_minutes,
  alert_rules,
  updated_at
FROM app_config;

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
  default_post_min INTEGER,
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
    c.default_story_min, c.default_reel_min, c.default_post_min, c.sync_frequency_minutes,
    c.alert_rules, c.updated_at
  FROM app_config c
  WHERE c.id = 1;
$$ LANGUAGE SQL STABLE;

-- 3. Optional per-page Posts / Carousels override on pages (NULL = inherit global default 0)
ALTER TABLE pages
  ADD COLUMN IF NOT EXISTS post_min INTEGER CHECK (post_min IS NULL OR post_min >= 0);

DROP VIEW IF EXISTS pages_safe;
CREATE VIEW pages_safe AS
SELECT
  id,
  city_name,
  owner_label,
  ig_user_id,
  username,
  account_type,
  (encrypted_token IS NOT NULL AND encrypted_token <> '') AS is_connected,
  token_kind,
  token_fingerprint,
  token_issued_at,
  token_expires_at,
  status,
  last_sync_at,
  last_error,
  story_min,
  reel_min,
  post_min,
  monthly_views_target,
  created_at,
  updated_at
FROM pages;

DROP FUNCTION IF EXISTS get_pages_safe();
CREATE FUNCTION get_pages_safe()
RETURNS TABLE (
  id UUID,
  city_name TEXT,
  owner_label TEXT,
  ig_user_id TEXT,
  username TEXT,
  account_type TEXT,
  is_connected BOOLEAN,
  token_kind TEXT,
  token_fingerprint TEXT,
  token_issued_at TIMESTAMPTZ,
  token_expires_at TIMESTAMPTZ,
  status TEXT,
  last_sync_at TIMESTAMPTZ,
  last_error TEXT,
  story_min INTEGER,
  reel_min INTEGER,
  post_min INTEGER,
  monthly_views_target BIGINT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id, p.city_name, p.owner_label, p.ig_user_id, p.username, p.account_type,
    (p.encrypted_token IS NOT NULL AND p.encrypted_token <> '') AS is_connected,
    p.token_kind, p.token_fingerprint,
    p.token_issued_at, p.token_expires_at, p.status, p.last_sync_at, p.last_error,
    p.story_min, p.reel_min, p.post_min, p.monthly_views_target, p.created_at, p.updated_at
  FROM pages p
  ORDER BY p.city_name ASC;
$$ LANGUAGE SQL STABLE;
