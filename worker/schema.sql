PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS kiosks (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id),
  token_hash TEXT NOT NULL,
  activation_hash TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS attendance (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  employee_name TEXT NOT NULL,
  site_id TEXT NOT NULL REFERENCES sites(id),
  site_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('in','out')),
  work_date TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  kiosk_id TEXT NOT NULL REFERENCES kiosks(id),
  UNIQUE(employee_id, work_date, kind)
);

CREATE INDEX IF NOT EXISTS attendance_date_idx ON attendance(work_date);
CREATE INDEX IF NOT EXISTS attendance_employee_idx ON attendance(employee_id, work_date);

CREATE TABLE IF NOT EXISTS pin_failures (
  kiosk_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pin_failures_lookup_idx ON pin_failures(kiosk_id, employee_id, attempted_at);
CREATE TABLE IF NOT EXISTS used_challenges (
  nonce TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  used_at INTEGER NOT NULL,
  PRIMARY KEY(nonce, employee_id, kind)
);
