-- Migration 009: 2-Phase Ingest, Embedded-First Metadata Overlays & Locking, Waveform Peaks, Collections, Webhooks, and Performance Indexes.

ALTER TABLE tracks ADD COLUMN metadata_status TEXT NOT NULL DEFAULT 'enriched' CHECK (metadata_status IN ('discovered', 'enriched', 'failed'));
ALTER TABLE tracks ADD COLUMN metadata_error TEXT;
ALTER TABLE tracks ADD COLUMN metadata_locked_fields_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tracks ADD COLUMN waveform_peaks_json TEXT NOT NULL DEFAULT '[]';

ALTER TABLE albums ADD COLUMN release_type TEXT NOT NULL DEFAULT 'album' CHECK (release_type IN ('album', 'ep', 'single', 'live', 'compilation', 'soundtrack'));
ALTER TABLE albums ADD COLUMN metadata_locked_fields_json TEXT NOT NULL DEFAULT '[]';

ALTER TABLE artists ADD COLUMN bio TEXT;
ALTER TABLE artists ADD COLUMN image_path TEXT;
ALTER TABLE artists ADD COLUMN metadata_locked_fields_json TEXT NOT NULL DEFAULT '[]';

CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  cover_art_path TEXT,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_collections_owner
  ON collections(owner_user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_collections_public
  ON collections(is_public) WHERE is_public = 1;

CREATE TABLE IF NOT EXISTS collection_items (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('album', 'artist', 'track')),
  album_id TEXT REFERENCES albums(id) ON DELETE CASCADE,
  artist_id TEXT REFERENCES artists(id) ON DELETE CASCADE,
  track_id TEXT REFERENCES tracks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (
    (entity_type = 'album' AND album_id IS NOT NULL AND artist_id IS NULL AND track_id IS NULL) OR
    (entity_type = 'artist' AND artist_id IS NOT NULL AND album_id IS NULL AND track_id IS NULL) OR
    (entity_type = 'track' AND track_id IS NOT NULL AND album_id IS NULL AND artist_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_collection_items_order
  ON collection_items(collection_id, position ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_collection_items_unique_album
  ON collection_items(collection_id, album_id) WHERE album_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_collection_items_unique_artist
  ON collection_items(collection_id, artist_id) WHERE artist_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_collection_items_unique_track
  ON collection_items(collection_id, track_id) WHERE track_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS webhooks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  secret TEXT,
  events_json TEXT NOT NULL DEFAULT '[]',
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  last_status_code INTEGER,
  last_error TEXT,
  last_delivered_at TEXT,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_webhooks_enabled
  ON webhooks(is_enabled);

CREATE INDEX IF NOT EXISTS idx_tracks_enrichment_pending
  ON tracks(library_id, metadata_status, created_at ASC)
  WHERE deleted_at IS NULL AND metadata_status = 'discovered';

CREATE INDEX IF NOT EXISTS idx_tracks_album_active
  ON tracks(album_id) WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_tracks_artist_active
  ON tracks(primary_artist_id) WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_albums_release_year
  ON albums(release_year DESC);

CREATE INDEX IF NOT EXISTS idx_albums_release_type
  ON albums(release_type);

CREATE INDEX IF NOT EXISTS idx_track_audio_features_status_track
  ON track_audio_features(status, track_id);

CREATE INDEX IF NOT EXISTS idx_scrobble_queue_user_created
  ON scrobble_queue(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_jam_suggestions_session_created
  ON jam_suggestions(session_id, created_at DESC);
