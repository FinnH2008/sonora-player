-- Migration 004: Per-user track ratings (1..5 stars) and rule-based Smart Playlists (Phase 13).

CREATE TABLE IF NOT EXISTS user_track_ratings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, track_id)
);

CREATE INDEX IF NOT EXISTS idx_user_track_ratings_user
  ON user_track_ratings(user_id, rating DESC);
CREATE INDEX IF NOT EXISTS idx_user_track_ratings_track
  ON user_track_ratings(track_id);

CREATE TABLE IF NOT EXISTS smart_playlists (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  is_public INTEGER NOT NULL DEFAULT 0 CHECK (is_public IN (0, 1)),
  rules_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_smart_playlists_owner
  ON smart_playlists(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_smart_playlists_public
  ON smart_playlists(is_public);
