-- =============================================================================
-- Migration 0002: Follower Snapshots for Monthly Followers Gain Tracking
-- =============================================================================

ALTER TABLE pages
  ADD COLUMN IF NOT EXISTS followers_count INTEGER;

CREATE TABLE IF NOT EXISTS follower_snapshots (
  id               BIGSERIAL PRIMARY KEY,
  page_id          UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  captured_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  followers_count  INTEGER
);

CREATE INDEX IF NOT EXISTS idx_follower_snapshots_page_captured
  ON follower_snapshots (page_id, captured_at DESC);

ALTER TABLE follower_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS follower_snapshots_select ON follower_snapshots;
CREATE POLICY follower_snapshots_select ON follower_snapshots FOR SELECT
  USING (app_current_role() IN ('admin', 'viewer', 'system'));

DROP POLICY IF EXISTS follower_snapshots_write ON follower_snapshots;
CREATE POLICY follower_snapshots_write ON follower_snapshots FOR ALL
  USING (app_is_admin_or_system())
  WITH CHECK (app_is_admin_or_system());
