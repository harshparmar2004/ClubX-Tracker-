-- =============================================================================
-- Migration 0006: Append-Only Security Audit Logs + Token Metadata on Pages
-- =============================================================================

-- 1. Non-sensitive token metadata on pages (never stores plaintext!)
ALTER TABLE pages
  ADD COLUMN IF NOT EXISTS token_kind TEXT CHECK (token_kind IS NULL OR token_kind IN ('unified_suat', 'instagram_login')),
  ADD COLUMN IF NOT EXISTS token_fingerprint TEXT;

CREATE INDEX IF NOT EXISTS idx_pages_city_lower ON pages (LOWER(city_name));

-- Recreate pages_safe view and SECURITY DEFINER reader without exposing encrypted_token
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
    p.story_min, p.reel_min, p.monthly_views_target, p.created_at, p.updated_at
  FROM pages p
  ORDER BY p.city_name ASC;
$$ LANGUAGE SQL STABLE;

-- 2. Append-only security & operational audit log (tamper-resistant)
CREATE TABLE IF NOT EXISTS audit_logs (
  id           BIGSERIAL PRIMARY KEY,
  actor_id     TEXT,
  actor_email  TEXT,
  action       TEXT NOT NULL,
  target_type  TEXT,
  target_id    TEXT,
  summary      TEXT NOT NULL,
  ip_address   TEXT,
  ok           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs (action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target ON audit_logs (target_type, target_id);

-- Immutability trigger: audit logs are strictly append-only (no UPDATE or DELETE)
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

-- RLS on audit_logs: ONLY admin/system can read or insert
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_logs_select ON audit_logs;
CREATE POLICY audit_logs_select ON audit_logs FOR SELECT
  USING (app_is_admin_or_system());

DROP POLICY IF EXISTS audit_logs_insert ON audit_logs;
CREATE POLICY audit_logs_insert ON audit_logs FOR INSERT
  WITH CHECK (app_is_admin_or_system());
