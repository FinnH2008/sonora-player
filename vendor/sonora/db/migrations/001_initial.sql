-- Migration 001: Migration tracking table only.
-- Domain tables (users, artists, albums, tracks, playlists) are added in Prompt 2 after ERD approval.

CREATE TABLE IF NOT EXISTS _migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);
