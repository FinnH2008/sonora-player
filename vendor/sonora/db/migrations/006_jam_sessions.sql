-- Migration 006: Shared Listening Sessions (Jam)

CREATE TABLE IF NOT EXISTS jam_sessions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invite_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  current_track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL,
  queue_track_ids_json TEXT NOT NULL DEFAULT '[]',
  current_index INTEGER NOT NULL DEFAULT 0,
  is_playing INTEGER NOT NULL DEFAULT 0 CHECK (is_playing IN (0, 1)),
  base_position_ms INTEGER NOT NULL DEFAULT 0,
  anchor_server_time_ms INTEGER NOT NULL DEFAULT 0,
  playback_rate REAL NOT NULL DEFAULT 1.0,
  revision INTEGER NOT NULL DEFAULT 1,
  invited_user_ids_json TEXT NOT NULL DEFAULT '[]',
  party_permissions_json TEXT NOT NULL DEFAULT '{}',
  party_guests_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jam_sessions_status
  ON jam_sessions(status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_jam_sessions_host
  ON jam_sessions(host_user_id, status);

CREATE TABLE IF NOT EXISTS jam_participants (
  session_id TEXT NOT NULL REFERENCES jam_sessions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('host', 'listener')),
  joined_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (session_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_jam_participants_user
  ON jam_participants(user_id, session_id);

CREATE TABLE IF NOT EXISTS jam_suggestions (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES jam_sessions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_jam_suggestions_session
  ON jam_suggestions(session_id, status, created_at ASC);
