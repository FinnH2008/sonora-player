-- 003_track_audio_features.sql
-- Per-track acoustic features, mood descriptors, and 24-D L2-normalized embedding vector

CREATE TABLE IF NOT EXISTS track_audio_features (
  track_id TEXT PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  file_hash_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  analyzer_backend TEXT NOT NULL DEFAULT 'sonora-dsp-v1',
  bpm REAL,
  musical_key TEXT,
  musical_scale TEXT CHECK (musical_scale IS NULL OR musical_scale IN ('major', 'minor')),
  key_strength REAL,
  loudness_lufs REAL,
  dynamic_range_db REAL,
  danceability REAL,
  energy REAL,
  valence REAL,
  acousticness REAL,
  spectral_centroid_hz REAL,
  embedding_json TEXT NOT NULL DEFAULT '[]',
  error_message TEXT,
  analyzed_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_track_audio_features_status
  ON track_audio_features(status);

CREATE INDEX IF NOT EXISTS idx_track_audio_features_descriptors
  ON track_audio_features(bpm, musical_key, musical_scale, danceability, energy, valence);
