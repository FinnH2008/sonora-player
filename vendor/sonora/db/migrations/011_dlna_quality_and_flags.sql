-- Migration 011: Spectral Cutoff / Upsampling Detection and DJ Remix / Set-Tag Metadata

ALTER TABLE track_audio_features
  ADD COLUMN spectral_cutoff_hz REAL;

ALTER TABLE track_audio_features
  ADD COLUMN is_upsampled_suspect INTEGER NOT NULL DEFAULT 0
    CHECK (is_upsampled_suspect IN (0, 1));

ALTER TABLE tracks
  ADD COLUMN is_dj_remix INTEGER NOT NULL DEFAULT 0
    CHECK (is_dj_remix IN (0, 1));

ALTER TABLE tracks
  ADD COLUMN set_tag TEXT;

CREATE INDEX IF NOT EXISTS idx_track_audio_features_upsampled
  ON track_audio_features(is_upsampled_suspect)
  WHERE is_upsampled_suspect = 1;

CREATE INDEX IF NOT EXISTS idx_tracks_dj_remix
  ON tracks(is_dj_remix, set_tag)
  WHERE deleted_at IS NULL;
