-- Migration 012: Online artist portraits (Wikimedia Commons) with attribution and retry tracking

ALTER TABLE artists ADD COLUMN image_attribution TEXT;
ALTER TABLE artists ADD COLUMN image_checked_at TEXT;

CREATE INDEX IF NOT EXISTS idx_artists_missing_image
  ON artists(image_checked_at)
  WHERE image_path IS NULL;
