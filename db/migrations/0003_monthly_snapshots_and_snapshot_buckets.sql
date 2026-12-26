-- =============================================================================
-- Migration 0003: Snapshot Buckets (Daily/Monthly Upsert) & Locked Monthly Snapshots
-- Enables multi-year permanent monthly history, Year-over-Year comparisons, and
-- storage-efficient per-reel insight snapshots at 50+ page scale.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. MEDIA_SNAPSHOTS: Add snapshot_bucket for daily (<=30d) & monthly (>30d) upsert
-- -----------------------------------------------------------------------------
ALTER TABLE media_snapshots
  ADD COLUMN IF NOT EXISTS snapshot_bucket TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_media_snapshots_media_bucket
  ON media_snapshots (media_id, snapshot_bucket)
  WHERE snapshot_bucket IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. MONTHLY_SNAPSHOTS: Frozen month-end records for fair Year-over-Year reporting
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS monthly_snapshots (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id                 UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  year                    INTEGER NOT NULL CHECK (year BETWEEN 2020 AND 2100),
  month                   INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  cycle_start             DATE NOT NULL,
  cycle_end               DATE NOT NULL,
  reels_published         INTEGER NOT NULL DEFAULT 0,
  stories_published       INTEGER NOT NULL DEFAULT 0,
  month_end_reel_views    BIGINT,
  month_end_views_gained  BIGINT,
  month_end_reach         BIGINT,
  followers_start         INTEGER,
  followers_end           INTEGER,
  followers_gained        INTEGER,
  days_complete           INTEGER NOT NULL DEFAULT 0,
  days_partial            INTEGER NOT NULL DEFAULT 0,
  days_missed             INTEGER NOT NULL DEFAULT 0,
  days_incomplete         INTEGER NOT NULL DEFAULT 0,
  completion_pct          NUMERIC(5,1),
  locked_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_monthly_snapshots_page_ym UNIQUE (page_id, year, month)
);

CREATE INDEX IF NOT EXISTS idx_monthly_snapshots_ym
  ON monthly_snapshots (year DESC, month DESC);

CREATE INDEX IF NOT EXISTS idx_monthly_snapshots_page_ym
  ON monthly_snapshots (page_id, year DESC, month DESC);

-- Immutability guard: locked monthly_snapshots cannot be overwritten unless
-- app.allow_backfill = 'true' is explicitly set inside an admin backfill tx.
CREATE OR REPLACE FUNCTION guard_locked_monthly_snapshot()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.locked_at IS NOT NULL THEN
    IF COALESCE(current_setting('app.allow_backfill', true), 'false') <> 'true' THEN
      RAISE EXCEPTION 'monthly_snapshots row (page_id=%, year=%, month=%) is locked and cannot be overwritten outside an admin backfill', OLD.page_id, OLD.year, OLD.month;
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_locked_monthly_snapshot ON monthly_snapshots;
CREATE TRIGGER trg_guard_locked_monthly_snapshot
BEFORE UPDATE ON monthly_snapshots
FOR EACH ROW
EXECUTE FUNCTION guard_locked_monthly_snapshot();

-- Row-Level Security
ALTER TABLE monthly_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS monthly_snapshots_select ON monthly_snapshots;
CREATE POLICY monthly_snapshots_select ON monthly_snapshots FOR SELECT
  USING (app_current_role() IN ('admin', 'viewer', 'system'));

DROP POLICY IF EXISTS monthly_snapshots_write ON monthly_snapshots;
CREATE POLICY monthly_snapshots_write ON monthly_snapshots FOR ALL
  USING (app_is_admin_or_system())
  WITH CHECK (app_is_admin_or_system());
