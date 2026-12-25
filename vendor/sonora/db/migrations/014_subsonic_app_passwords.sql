-- 014_subsonic_app_passwords.sql
-- Opt-in, revocable, per-user Subsonic app passwords (strictly separate from Argon2id login passwords)
-- for legacy OpenSubsonic/Subsonic clients (e.g. Arpeggi) that only support MD5 (t + s) auth.

CREATE TABLE IF NOT EXISTS user_subsonic_app_passwords (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  encrypted_secret TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
