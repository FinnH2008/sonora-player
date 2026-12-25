-- Migration 017: Votes on upcoming party tracks

-- `voter_key` is `u-<user id>` for members and `g-<guest id>` for guests.
CREATE TABLE jam_votes (
  session_id TEXT NOT NULL REFERENCES jam_sessions(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  voter_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (session_id, track_id, voter_key)
) WITHOUT ROWID;

CREATE INDEX idx_jam_votes_track ON jam_votes(track_id);
