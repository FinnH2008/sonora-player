-- 015_track_mix_points.sql
-- Transition points for DJ-style Automix (music start, outro, beat grid).
-- Tail values count back from the end of the file. mix_version 0 = not yet measured.

ALTER TABLE track_audio_features ADD COLUMN mix_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE track_audio_features ADD COLUMN mix_intro_sec REAL;
ALTER TABLE track_audio_features ADD COLUMN mix_outro_lead_sec REAL;
ALTER TABLE track_audio_features ADD COLUMN mix_end_lead_sec REAL;
ALTER TABLE track_audio_features ADD COLUMN mix_first_beat_sec REAL;
ALTER TABLE track_audio_features ADD COLUMN mix_tail_beat_lead_sec REAL;
