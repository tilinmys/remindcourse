-- ReMind by Her — database schema (SQLite in development, PostgreSQL in production).
-- Times are Unix epoch seconds (INTEGER) unless the column name ends in _ms.
-- Every learner has exactly one row in `users` and one row in `user_stats` (the per-user summary row
-- the admin dashboard reads); detail lives in the per-activity tables below.

CREATE TABLE IF NOT EXISTS users (
  id             INTEGER PRIMARY KEY,
  public_id      TEXT    NOT NULL UNIQUE,              -- random, safe to show (watermark, URLs)
  email          TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  name           TEXT    NOT NULL,
  password_hash  TEXT    NOT NULL,                     -- scrypt, see security.py
  role           TEXT    NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  status         TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  flags          TEXT    NOT NULL DEFAULT '{}',        -- JSON: which guides/tours the user has seen
  is_demo        INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  last_login_at  INTEGER,
  last_seen_at   INTEGER
);

-- Opaque session tokens. Only the SHA-256 of the token is stored, so a DB leak can't be replayed.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash    BLOB    PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  user_agent    TEXT,
  ip            TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);

-- Catalogue (synced from content.json at start-up). seq = global order used for unlocking.
CREATE TABLE IF NOT EXISTS videos (
  id        TEXT    PRIMARY KEY,
  week      INTEGER NOT NULL,
  position  INTEGER NOT NULL,
  seq       INTEGER NOT NULL UNIQUE,
  title     TEXT    NOT NULL,
  duration  REAL    NOT NULL
);

-- One row per (user, video): the authoritative progress record. Written by the batched tracker.
CREATE TABLE IF NOT EXISTS video_progress (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video_id        TEXT    NOT NULL REFERENCES videos(id),
  position        REAL    NOT NULL DEFAULT 0,   -- resume point
  max_position    REAL    NOT NULL DEFAULT 0,   -- furthest point reached (playing or skipping)
  intervals       TEXT    NOT NULL DEFAULT '[]',-- merged watched spans [[start,end],...]
  unique_seconds  REAL    NOT NULL DEFAULT 0,   -- length of the union of spans (coverage)
  played_seconds  REAL    NOT NULL DEFAULT 0,   -- all playback incl. re-watching
  active_seconds  REAL    NOT NULL DEFAULT 0,   -- playback while visible, focused and recently interacted
  plays           INTEGER NOT NULL DEFAULT 0,
  skip_attempts   INTEGER NOT NULL DEFAULT 0,
  completed_at    INTEGER,
  first_played_at INTEGER,
  updated_at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, video_id)
) WITHOUT ROWID;

-- Append-only playback log (heartbeats, pauses, blocked seeks, attention checks).
-- In PostgreSQL this is a monthly range-partitioned table; old partitions are rolled up and dropped.
CREATE TABLE IF NOT EXISTS watch_events (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL,
  video_id      TEXT    NOT NULL,
  play_session  TEXT    NOT NULL,
  kind          TEXT    NOT NULL,
  ts_ms         INTEGER NOT NULL,
  pos           REAL,
  span_from     REAL,
  span_to       REAL,
  active        INTEGER,
  visible       INTEGER,
  focused       INTEGER,
  rate          REAL,
  muted         INTEGER
);
CREATE INDEX IF NOT EXISTS watch_events_user_ts ON watch_events(user_id, ts_ms);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video_id     TEXT    NOT NULL REFERENCES videos(id),
  answers      TEXT    NOT NULL,       -- JSON array of chosen option indexes
  score        INTEGER NOT NULL,
  total        INTEGER NOT NULL,
  duration_ms  INTEGER,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS quiz_attempts_user ON quiz_attempts(user_id, video_id);

CREATE TABLE IF NOT EXISTS worksheet_progress (
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week          INTEGER NOT NULL,
  answers       TEXT    NOT NULL DEFAULT '{}',
  completed_at  INTEGER,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (user_id, week)
) WITHOUT ROWID;

-- The per-user summary row. Re-derived from the detail tables after every batch, so it never drifts.
CREATE TABLE IF NOT EXISTS user_stats (
  user_id               INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  videos_completed      INTEGER NOT NULL DEFAULT 0,
  worksheets_completed  INTEGER NOT NULL DEFAULT 0,
  quizzes_taken         INTEGER NOT NULL DEFAULT 0,
  quiz_correct          INTEGER NOT NULL DEFAULT 0,   -- from each video's best attempt
  quiz_questions        INTEGER NOT NULL DEFAULT 0,
  played_seconds        REAL    NOT NULL DEFAULT 0,
  unique_seconds        REAL    NOT NULL DEFAULT 0,
  active_seconds        REAL    NOT NULL DEFAULT 0,
  skip_attempts         INTEGER NOT NULL DEFAULT 0,
  attention_checks      INTEGER NOT NULL DEFAULT 0,
  attention_passed      INTEGER NOT NULL DEFAULT 0,
  protection_events     INTEGER NOT NULL DEFAULT 0,
  current_video         TEXT,
  streak_days           INTEGER NOT NULL DEFAULT 0,
  last_active_day       TEXT,
  last_active_at        INTEGER,
  updated_at            INTEGER
);

-- Security and behaviour log: logins, failed logins, protection triggers, attention checks, admin views.
CREATE TABLE IF NOT EXISTS audit_log (
  id       INTEGER PRIMARY KEY,
  user_id  INTEGER,
  kind     TEXT    NOT NULL,
  detail   TEXT,
  ip       TEXT,
  ts       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_user_ts ON audit_log(user_id, ts);
