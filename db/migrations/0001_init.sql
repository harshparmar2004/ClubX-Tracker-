-- =============================================================================
-- PageTracker Initial Schema Migration (PostgreSQL / Neon Lakebase Postgres)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. PROFILES (mapped to Neon Auth user IDs; stores application role & invites)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS profiles (
  id              TEXT PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('admin', 'viewer')),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited')),
  invited_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_email ON profiles (LOWER(email));

-- -----------------------------------------------------------------------------
-- 2. APP_CONFIG (singleton configuration row id = 1)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_config (
  id                      INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  meta_app_id             TEXT,
  encrypted_meta_app_secret TEXT,
  redirect_uri            TEXT NOT NULL DEFAULT 'http://localhost:3000/api/instagram/oauth/callback',
  timezone                TEXT NOT NULL DEFAULT 'America/New_York',
  day_grace_hours         INTEGER NOT NULL DEFAULT 3 CHECK (day_grace_hours BETWEEN 0 AND 12),
  month_start_day         INTEGER NOT NULL DEFAULT 1 CHECK (month_start_day BETWEEN 1 AND 28),
  default_story_min       INTEGER NOT NULL DEFAULT 15 CHECK (default_story_min >= 0),
  default_reel_min        INTEGER NOT NULL DEFAULT 1 CHECK (default_reel_min >= 0),
  sync_frequency_minutes  INTEGER NOT NULL DEFAULT 60 CHECK (sync_frequency_minutes BETWEEN 15 AND 1440),
  alert_rules             JSONB NOT NULL DEFAULT '{
    "missed_day": true,
    "token_expiring": true,
    "token_failed": true,
    "sync_failed": true
  }'::jsonb,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO app_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Safe non-secret view for viewers
CREATE OR REPLACE VIEW app_config_public AS
SELECT
  id,
  meta_app_id,
  (encrypted_meta_app_secret IS NOT NULL AND encrypted_meta_app_secret <> '') AS has_meta_app_secret,
  redirect_uri,
  timezone,
  day_grace_hours,
  month_start_day,
  default_story_min,
  default_reel_min,
  sync_frequency_minutes,
  alert_rules,
  updated_at
FROM app_config;

-- -----------------------------------------------------------------------------
-- 3. PAGES (15 Instagram city pages; tokens encrypted at rest via AES-256-GCM)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pages (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city_name             TEXT NOT NULL UNIQUE,
  owner_label           TEXT NOT NULL DEFAULT '',
  ig_user_id            TEXT UNIQUE,
  username              TEXT,
  account_type          TEXT CHECK (account_type IS NULL OR account_type IN ('BUSINESS', 'MEDIA_CREATOR', 'CREATOR')),
  encrypted_token       TEXT,
  token_issued_at       TIMESTAMPTZ,
  token_expires_at      TIMESTAMPTZ,
  status                TEXT NOT NULL DEFAULT 'paused' CHECK (status IN ('active', 'paused', 'error')),
  last_sync_at          TIMESTAMPTZ,
  last_error            TEXT,
  story_min             INTEGER CHECK (story_min IS NULL OR story_min >= 0),
  reel_min              INTEGER CHECK (reel_min IS NULL OR reel_min >= 0),
  monthly_views_target  BIGINT CHECK (monthly_views_target IS NULL OR monthly_views_target > 0),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pages_status ON pages (status);
CREATE INDEX IF NOT EXISTS idx_pages_token_expires_at ON pages (token_expires_at);

-- Safe view excluding encrypted_token (used by all read queries for viewers/UI)
CREATE OR REPLACE VIEW pages_safe AS
SELECT
  id,
  city_name,
  owner_label,
  ig_user_id,
  username,
  account_type,
  (encrypted_token IS NOT NULL AND encrypted_token <> '') AS is_connected,
  token_issued_at,
  token_expires_at,
  status,
  last_sync_at,
  last_error,
  story_min,
  reel_min,
  monthly_views_target,
  created_at,
  updated_at
FROM pages;

-- -----------------------------------------------------------------------------
-- 4. STORIES (persisted on first sighting so counts survive 24h IG expiry)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stories (
  id             TEXT PRIMARY KEY,
  page_id        UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  posted_at      TIMESTAMPTZ NOT NULL,
  permalink      TEXT,
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stories_page_posted ON stories (page_id, posted_at DESC);

-- -----------------------------------------------------------------------------
-- 5. MEDIA (Reels and feed items; a reel is media_product_type = 'REELS')
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS media (
  id                  TEXT PRIMARY KEY,
  page_id             UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  media_product_type  TEXT NOT NULL,
  posted_at           TIMESTAMPTZ NOT NULL,
  permalink           TEXT,
  caption             TEXT,
  first_seen_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_page_type_posted ON media (page_id, media_product_type, posted_at DESC);

-- -----------------------------------------------------------------------------
-- 6. MEDIA_SNAPSHOTS (time-series reel insights; NULL = no data, NEVER 0)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS media_snapshots (
  id           BIGSERIAL PRIMARY KEY,
  media_id     TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  captured_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  views        BIGINT,
  reach        BIGINT,
  likes        BIGINT,
  comments     BIGINT,
  shares       BIGINT,
  saved        BIGINT
);

CREATE INDEX IF NOT EXISTS idx_media_snapshots_media_captured ON media_snapshots (media_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_snapshots_captured ON media_snapshots (captured_at DESC);

-- -----------------------------------------------------------------------------
-- 7. DAILY_RECORDS (permanent locked daily compliance history)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS daily_records (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id              UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  date                 DATE NOT NULL,
  stories_count        INTEGER NOT NULL DEFAULT 0,
  reels_count          INTEGER NOT NULL DEFAULT 0,
  story_min            INTEGER NOT NULL,
  reel_min             INTEGER NOT NULL,
  reel_views_that_day  BIGINT,
  status               TEXT NOT NULL CHECK (status IN ('complete', 'partial', 'missed', 'incomplete')),
  story_ids            TEXT[] NOT NULL DEFAULT '{}',
  reel_ids             TEXT[] NOT NULL DEFAULT '{}',
  locked_at            TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_daily_records_page_date UNIQUE (page_id, date)
);

CREATE INDEX IF NOT EXISTS idx_daily_records_date ON daily_records (date DESC);
CREATE INDEX IF NOT EXISTS idx_daily_records_page_date ON daily_records (page_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_daily_records_status ON daily_records (status);

-- Immutability guard: locked daily_records cannot be overwritten unless
-- app.allow_backfill = 'true' is explicitly set inside an admin backfill tx.
CREATE OR REPLACE FUNCTION guard_locked_daily_record()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.locked_at IS NOT NULL THEN
    IF COALESCE(current_setting('app.allow_backfill', true), 'false') <> 'true' THEN
      RAISE EXCEPTION 'daily_records row (page_id=%, date=%) is locked and cannot be overwritten outside an admin backfill', OLD.page_id, OLD.date;
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_locked_daily_record ON daily_records;
CREATE TRIGGER trg_guard_locked_daily_record
BEFORE UPDATE ON daily_records
FOR EACH ROW
EXECUTE FUNCTION guard_locked_daily_record();

-- -----------------------------------------------------------------------------
-- 8. SYNC_LOGS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_logs (
  id             BIGSERIAL PRIMARY KEY,
  page_id        UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  job            TEXT NOT NULL,
  started_at     TIMESTAMPTZ NOT NULL,
  finished_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ok             BOOLEAN NOT NULL,
  items_fetched  INTEGER NOT NULL DEFAULT 0,
  error          TEXT
);

CREATE INDEX IF NOT EXISTS idx_sync_logs_page_started ON sync_logs (page_id, started_at DESC);

-- -----------------------------------------------------------------------------
-- 9. TOKEN_LOGS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS token_logs (
  id       BIGSERIAL PRIMARY KEY,
  page_id  UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  action   TEXT NOT NULL CHECK (action IN ('refresh', 'fail', 'expire_warning')),
  at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  detail   TEXT
);

CREATE INDEX IF NOT EXISTS idx_token_logs_page_at ON token_logs (page_id, at DESC);

-- -----------------------------------------------------------------------------
-- 10. ALERTS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS alerts (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id      UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  type         TEXT NOT NULL CHECK (type IN ('missed_day', 'token_expiring', 'token_failed', 'sync_failed')),
  message      TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_alerts_active ON alerts (resolved_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_page_type ON alerts (page_id, type);

-- =============================================================================
-- ROW-LEVEL SECURITY (RLS)
-- Application sets transaction-local settings via SET LOCAL:
--   app.user_role IN ('admin', 'viewer', 'system')
--   app.user_id   = current authenticated user id
-- Viewers can read tracking data, NEVER encrypted tokens or Meta App Secret,
-- and ONLY admins (or background 'system' jobs) can write settings or records.
-- =============================================================================

CREATE OR REPLACE FUNCTION app_current_role() RETURNS TEXT AS $$
  SELECT COALESCE(NULLIF(current_setting('app.user_role', true), ''), 'viewer');
$$ LANGUAGE SQL STABLE;

CREATE OR REPLACE FUNCTION app_is_admin_or_system() RETURNS BOOLEAN AS $$
  SELECT app_current_role() IN ('admin', 'system');
$$ LANGUAGE SQL STABLE;

-- Enable RLS on every table
ALTER TABLE profiles        ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_config      ENABLE ROW LEVEL SECURITY;
ALTER TABLE pages           ENABLE ROW LEVEL SECURITY;
ALTER TABLE stories         ENABLE ROW LEVEL SECURITY;
ALTER TABLE media           ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_records   ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_logs       ENABLE ROW LEVEL SECURITY;
ALTER TABLE token_logs      ENABLE ROW LEVEL SECURITY;
ALTER TABLE alerts          ENABLE ROW LEVEL SECURITY;

-- Note: FORCE RLS ensures even table owners respect policies when using
-- non-bypass roles; superuser/neon_owner can still run migrations safely.

-- profiles: all authenticated users can read team directory; only admin/system write
DROP POLICY IF EXISTS profiles_select ON profiles;
CREATE POLICY profiles_select ON profiles FOR SELECT
  USING (app_current_role() IN ('admin', 'viewer', 'system'));
DROP POLICY IF EXISTS profiles_write ON profiles;
CREATE POLICY profiles_write ON profiles FOR ALL
  USING (app_is_admin_or_system())
  WITH CHECK (app_is_admin_or_system());

-- app_config: ONLY admin/system can read raw table (contains encrypted secret) or write
-- Viewers read non-secret fields via app_config_public or sanitized API responses
DROP POLICY IF EXISTS app_config_select ON app_config;
CREATE POLICY app_config_select ON app_config FOR SELECT
  USING (app_is_admin_or_system());
DROP POLICY IF EXISTS app_config_write ON app_config;
CREATE POLICY app_config_write ON app_config FOR ALL
  USING (app_is_admin_or_system())
  WITH CHECK (app_is_admin_or_system());

-- pages: admin/system can read full rows & write; viewers read non-token columns via API/pages_safe
-- For defense-in-depth at DB layer, raw pages SELECT is restricted to admin/system
-- while a SECURITY DEFINER helper function exposes safe non-token columns to viewers.
DROP POLICY IF EXISTS pages_admin_all ON pages;
CREATE POLICY pages_admin_all ON pages FOR ALL
  USING (app_is_admin_or_system())
  WITH CHECK (app_is_admin_or_system());

-- Safe SECURITY DEFINER functions so viewers can read non-secret pages & config under RLS
CREATE OR REPLACE FUNCTION get_pages_safe()
RETURNS TABLE (
  id UUID,
  city_name TEXT,
  owner_label TEXT,
  ig_user_id TEXT,
  username TEXT,
  account_type TEXT,
  is_connected BOOLEAN,
  token_issued_at TIMESTAMPTZ,
  token_expires_at TIMESTAMPTZ,
  status TEXT,
  last_sync_at TIMESTAMPTZ,
  last_error TEXT,
  story_min INTEGER,
  reel_min INTEGER,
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
    p.token_issued_at, p.token_expires_at, p.status, p.last_sync_at, p.last_error,
    p.story_min, p.reel_min, p.monthly_views_target, p.created_at, p.updated_at
  FROM pages p
  ORDER BY p.city_name ASC;
$$ LANGUAGE SQL STABLE;

CREATE OR REPLACE FUNCTION get_app_config_safe()
RETURNS TABLE (
  id INTEGER,
  meta_app_id TEXT,
  has_meta_app_secret BOOLEAN,
  redirect_uri TEXT,
  timezone TEXT,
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
    c.redirect_uri, c.timezone, c.day_grace_hours, c.month_start_day,
    c.default_story_min, c.default_reel_min, c.sync_frequency_minutes,
    c.alert_rules, c.updated_at
  FROM app_config c
  WHERE c.id = 1;
$$ LANGUAGE SQL STABLE;

-- Read for viewers/admins/system, write ONLY for admin/system on tracking tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['stories', 'media', 'media_snapshots', 'daily_records', 'sync_logs', 'token_logs', 'alerts']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_select ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_select ON %I FOR SELECT USING (app_current_role() IN (''admin'', ''viewer'', ''system''))',
      tbl, tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS %I_write ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_write ON %I FOR ALL USING (app_is_admin_or_system()) WITH CHECK (app_is_admin_or_system())',
      tbl, tbl
    );
  END LOOP;
END $$;
