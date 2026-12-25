-- Migration 019: Remember when synced lyrics were last searched online

-- Plain lyrics from tags are cached while scanning. NULL means nobody has
-- looked for a synced version yet, so the next listener triggers the search.
ALTER TABLE track_lyrics_cache ADD COLUMN online_checked_at TEXT;
