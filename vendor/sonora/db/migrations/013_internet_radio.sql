CREATE TABLE IF NOT EXISTS internet_radio_stations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  stream_url TEXT NOT NULL,
  homepage_url TEXT,
  favicon_url TEXT,
  country TEXT,
  language TEXT,
  genre TEXT,
  codec TEXT NOT NULL DEFAULT 'mp3',
  bitrate_kbps INTEGER,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_radio_stations_favorite_name
  ON internet_radio_stations(is_favorite DESC, name COLLATE NOCASE ASC);
CREATE INDEX IF NOT EXISTS idx_radio_stations_genre_name
  ON internet_radio_stations(genre COLLATE NOCASE ASC, name COLLATE NOCASE ASC);
CREATE INDEX IF NOT EXISTS idx_radio_stations_codec_name
  ON internet_radio_stations(codec ASC, name COLLATE NOCASE ASC);
