-- Migration 022: Remember which albums were compared with MusicBrainz

-- Number of tracks at the last comparison; NULL means never compared. When the
-- number changes, the album is compared again.
ALTER TABLE albums ADD COLUMN match_checked_tracks INTEGER;
-- Set once the whole track list fits a release. Such an album keeps its release
-- type and IDs even if single files say something else.
ALTER TABLE albums ADD COLUMN matched_at TEXT;
