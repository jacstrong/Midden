import { describe, expect, it } from 'vitest';
import { openDatabase } from './db.js';
import { loadMigrations, migrate, schemaVersion } from './migrate.js';

describe('migrations', () => {
  it('applies in order, once, and records user_version', () => {
    const db = openDatabase(':memory:');
    const applied = migrate(db);
    expect(applied.length).toBeGreaterThan(0);
    expect(schemaVersion(db)).toBe(loadMigrations().at(-1)!.version);
    expect(migrate(db)).toEqual([]);
    const tables = db
      .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .map((r) => r.name);
    expect(tables).toEqual(
      expect.arrayContaining([
        'users',
        'sessions',
        'cases',
        'ops',
        'hosts',
        'events',
        'case_host_ips',
      ]),
    );
    db.close();
  });

  it('rebuilds attachments for section targets without losing rows (0010)', () => {
    const db = openDatabase(':memory:');
    const all = loadMigrations();
    migrate(
      db,
      all.filter((m) => m.version < 10),
    );
    db.run(
      "INSERT INTO users (id, username, display_name, role, created_at) VALUES ('u1', 'ann', 'Ann', 'admin', '2026-01-01')",
    );
    db.run(
      "INSERT INTO cases (id, name, created_by, created_at, modified_at) VALUES ('c1', 'Case', 'u1', '2026-01-01', '2026-01-01')",
    );
    db.run(
      "INSERT INTO attachments (id, case_id, sha256, size, mime, name, target_kind, target_id, uploaded_by, created_at, dangerous, md5, uploaded_by_name, note) VALUES ('att_1', 'c1', 'ab', 3, 'image/png', 'a.png', 'event', 'ev_1', 'u1', '2026-01-02', 1, 'cd', 'Ann', 'from EDR')",
    );
    expect(() =>
      db.run(
        "INSERT INTO attachments (id, case_id, sha256, size, target_kind, target_id, uploaded_by, created_at) VALUES ('att_2', 'c1', 'ab', 3, 'section', 'summary', 'u1', '2026-01-02')",
      ),
    ).toThrow(/CHECK/);

    expect(migrate(db)).toEqual(all.filter((m) => m.version >= 10).map((m) => m.version));
    expect(db.get('SELECT * FROM attachments WHERE id = ?', 'att_1')).toMatchObject({
      target_kind: 'event',
      dangerous: 1,
      md5: 'cd',
      uploaded_by_name: 'Ann',
      note: 'from EDR',
    });
    db.run(
      "INSERT INTO attachments (id, case_id, sha256, size, target_kind, target_id, uploaded_by, created_at) VALUES ('att_2', 'c1', 'ab', 3, 'section', 'summary', 'u1', '2026-01-02')",
    );
    expect(() =>
      db.run(
        "INSERT INTO attachments (id, case_id, sha256, size, target_kind, target_id, uploaded_by, created_at) VALUES ('att_3', 'c1', 'ab', 3, 'planet', 'x', 'u1', '2026-01-02')",
      ),
    ).toThrow(/CHECK/);
    const indexes = db
      .all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'attachments' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .map((r) => r.name);
    expect(indexes).toEqual(['attachments_case', 'attachments_target']);
    // the case cascade still reaches attachments
    db.run("DELETE FROM cases WHERE id = 'c1'");
    expect(db.get('SELECT COUNT(*) AS n FROM attachments')).toEqual({ n: 0 });
    db.close();
  });
});
