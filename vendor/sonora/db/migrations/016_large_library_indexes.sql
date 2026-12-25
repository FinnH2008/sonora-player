-- Migration 016: Covering indexes that keep the start page, statistics and genre lists fast on large libraries.

-- Listening history grouped per track without touching the table; replaces the narrower (user_id, track_id) index.
CREATE INDEX IF NOT EXISTS idx_play_history_user_track_plays
  ON play_history(user_id, track_id, played_at, position_ms, completed);
DROP INDEX IF EXISTS idx_play_history_user_track;

-- Joins on active tracks that only need these ids skip the wide track rows with their raw tags.
CREATE INDEX IF NOT EXISTS idx_tracks_active_lookup
  ON tracks(id, library_id, album_id, primary_artist_id, duration_ms)
  WHERE deleted_at IS NULL;

-- Newest albums, decades and "does this album still have tracks"; replaces the narrower (album_id) index.
CREATE INDEX IF NOT EXISTS idx_tracks_album_added
  ON tracks(album_id, library_id, created_at)
  WHERE deleted_at IS NULL;
DROP INDEX IF EXISTS idx_tracks_album_active;

-- Mood shelves on the start page.
CREATE INDEX IF NOT EXISTS idx_track_audio_features_valence
  ON track_audio_features(status, valence, track_id);
CREATE INDEX IF NOT EXISTS idx_track_audio_features_energy
  ON track_audio_features(status, energy, danceability, track_id);

-- Exact duplicate of idx_track_audio_features_status_track.
DROP INDEX IF EXISTS idx_track_audio_features_status;
