-- Server-wide settings an admin can change in the app, one JSON value per key. The first is
-- the classification banner ("banner"). An environment variable for the same setting wins.
CREATE TABLE instance_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
