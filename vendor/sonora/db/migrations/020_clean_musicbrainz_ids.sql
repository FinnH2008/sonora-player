-- Several IDs in one tag or whole URLs used to be stored as if they were a
-- single MusicBrainz ID. Clearing them lets the next read fill in the real one
-- without creating a second artist or album.
UPDATE OR IGNORE artists SET mbid = NULL
WHERE mbid IS NOT NULL
  AND (length(mbid) != 36 OR mbid GLOB '*[^0-9a-fA-F-]*');

UPDATE OR IGNORE albums SET mbid = NULL
WHERE mbid IS NOT NULL
  AND (length(mbid) != 36 OR mbid GLOB '*[^0-9a-fA-F-]*');

UPDATE tracks SET mbid = NULL
WHERE mbid IS NOT NULL
  AND (length(mbid) != 36 OR mbid GLOB '*[^0-9a-fA-F-]*');
