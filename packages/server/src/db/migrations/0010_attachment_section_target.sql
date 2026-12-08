-- Report sections can carry images (pasted screenshots, diagrams), so attachments gain a
-- `section` target: a written section's id, or `summary`. SQLite can't alter a CHECK
-- constraint, so the table is rebuilt with every column and index it has today.
CREATE TABLE attachments_new (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  mime TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  target_kind TEXT NOT NULL CHECK (target_kind IN ('event', 'host', 'section')),
  target_id TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  dangerous INTEGER NOT NULL DEFAULT 0,
  md5 TEXT NOT NULL DEFAULT '',
  uploaded_by_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT ''
);
INSERT INTO attachments_new (id, case_id, sha256, size, mime, name, target_kind, target_id,
  uploaded_by, created_at, deleted_at, dangerous, md5, uploaded_by_name, note)
SELECT id, case_id, sha256, size, mime, name, target_kind, target_id,
  uploaded_by, created_at, deleted_at, dangerous, md5, uploaded_by_name, note
FROM attachments;
DROP TABLE attachments;
ALTER TABLE attachments_new RENAME TO attachments;
CREATE INDEX attachments_case ON attachments(case_id);
CREATE INDEX attachments_target ON attachments(case_id, target_kind, target_id);
