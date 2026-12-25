-- Migration 007: Per-User Custom Web Audio Effect Presets

CREATE TABLE IF NOT EXISTS user_audio_presets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  base_preset_id TEXT NOT NULL,
  definition_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_audio_presets_user
  ON user_audio_presets(user_id, updated_at DESC);
