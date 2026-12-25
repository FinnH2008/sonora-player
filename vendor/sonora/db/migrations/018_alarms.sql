-- Migration 018: Music alarms that start on a speaker

-- `weekdays` is a bit mask (bit 0 = Monday), 0 rings once.
-- `renderer_location` finds the speaker again after a server restart.
CREATE TABLE alarms (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  minute_of_day INTEGER NOT NULL CHECK (minute_of_day BETWEEN 0 AND 1439),
  weekdays INTEGER NOT NULL DEFAULT 0 CHECK (weekdays BETWEEN 0 AND 127),
  time_zone TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('favorites', 'playlist', 'smart')),
  source_id TEXT,
  renderer_id TEXT NOT NULL,
  renderer_name TEXT NOT NULL,
  renderer_location TEXT,
  volume INTEGER NOT NULL CHECK (volume BETWEEN 0 AND 100),
  fade_minutes INTEGER NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  next_run_at TEXT,
  last_run_at TEXT,
  last_outcome TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_alarms_user ON alarms(user_id);
CREATE INDEX idx_alarms_due ON alarms(next_run_at) WHERE is_enabled = 1;
