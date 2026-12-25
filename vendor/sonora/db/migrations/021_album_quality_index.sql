-- Reads the audio formats of whole album lists without touching the wide track rows.
CREATE INDEX IF NOT EXISTS idx_tracks_album_format
  ON tracks(album_id, codec, container, bits_per_sample, sample_rate_hz)
  WHERE deleted_at IS NULL;
