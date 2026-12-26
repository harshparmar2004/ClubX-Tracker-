-- =============================================================================
-- Migration 0005: Default Daily Reel Target = 2 Reels/Day (with 15 Stories/Day)
-- =============================================================================

ALTER TABLE app_config
  ALTER COLUMN default_reel_min SET DEFAULT 2;

UPDATE app_config
SET default_reel_min = 2,
    updated_at = NOW()
WHERE id = 1 AND default_reel_min = 1;
