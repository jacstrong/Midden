-- Kiosks: shared screens that cycle through views of cases and teams (issue #33). A kiosk
-- belongs to the person who made it and never shows more than they can see.
CREATE TABLE kiosks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  config TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX kiosks_owner ON kiosks(owner_id);

-- Screens paired to a kiosk. A device holds a random token in a cookie; only its SHA-256 is kept.
CREATE TABLE kiosk_devices (
  id TEXT PRIMARY KEY,
  kiosk_id TEXT NOT NULL REFERENCES kiosks(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  last_seen_at TEXT,
  revoked_at TEXT
);
CREATE INDEX kiosk_devices_kiosk ON kiosk_devices(kiosk_id);

-- A screen waiting to be paired: it shows `code`, and holds the secret in a cookie. When
-- someone enters the code for a kiosk, the next poll swaps the secret for a device token.
CREATE TABLE kiosk_pairings (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  secret_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  kiosk_id TEXT REFERENCES kiosks(id) ON DELETE CASCADE,
  device_name TEXT,
  claimed_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
