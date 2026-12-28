-- =============================================================================
-- 0008: Store salted scrypt password hashes on authorized Super Admin profiles
-- =============================================================================

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS password_hash TEXT;
