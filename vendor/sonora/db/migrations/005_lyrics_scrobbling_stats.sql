-- Migration 005: Synchronized lyrics cache, per-user ListenBrainz scrobble settings, and retry queue (Phase 15).

CREATE TABLE IF NOT EXISTS track_lyrics_cache (
  track_id TEXT PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('embedded', 'sidecar', 'lrclib', 'none')),
  is_synced INTEGER NOT NULL DEFAULT 0 CHECK (is_synced IN (0, 1)),
  instrumental INTEGER NOT NULL DEFAULT 0 CHECK (instrumental IN (0, 1)),
  raw_lyrics TEXT,
  synced_lines_json TEXT NOT NULL DEFAULT '[]',
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS user_scrobble_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  listenbrainz_enabled INTEGER NOT NULL DEFAULT 0 CHECK (listenbrainz_enabled IN (0, 1)),
  listenbrainz_token TEXT,
  listenbrainz_base_url TEXT NOT NULL DEFAULT 'https://api.listenbrainz.org',
  last_scrobbled_at TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS scrobble_queue (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  listened_at_sec INTEGER NOT NULL CHECK (listened_at_sec >= 0),
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_scrobble_queue_user_status
  ON scrobble_queue(user_id, status, next_attempt_at ASC);
CREATE INDEX IF NOT EXISTS idx_scrobble_queue_pending_next
  ON scrobble_queue(status, next_attempt_at ASC);
