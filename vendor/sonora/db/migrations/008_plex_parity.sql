-- Migration 008: Plex parity — per-user track resume progress, cross-device play queue, and catalog indexes.

CREATE TABLE IF NOT EXISTS user_track_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position_ms INTEGER NOT NULL DEFAULT 0 CHECK (position_ms >= 0),
  duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, track_id)
);

CREATE INDEX IF NOT EXISTS idx_user_track_progress_user_updated
  ON user_track_progress(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS user_play_queues (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  current_track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL,
  position_ms INTEGER NOT NULL DEFAULT 0 CHECK (position_ms >= 0),
  queue_track_ids_json TEXT NOT NULL DEFAULT '[]',
  updated_by_client TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_tracks_library_active
  ON tracks(library_id, deleted_at) WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_tracks_created_at
  ON tracks(created_at DESC) WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_albums_created_at
  ON albums(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_playlists_public
  ON playlists(is_public) WHERE is_public = 1;

CREATE INDEX IF NOT EXISTS idx_track_audio_features_status
  ON track_audio_features(status, track_id);

CREATE INDEX IF NOT EXISTS idx_play_history_user_track
  ON play_history(user_id, track_id);
