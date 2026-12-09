/**
 * Kiosks in the database: their configuration, the screens paired to them, and pairing codes.
 * A kiosk belongs to the person who made it; it and every screen paired to it see only what
 * that person can see, and only the cases and teams its screens name.
 */
import { createHash, randomBytes, randomInt } from 'node:crypto';
import {
  KioskConfigSchema,
  defaultKioskConfig,
  kioskSources,
  type Kiosk,
  type KioskConfig,
  type KioskDevice,
} from '@midden/core';
import type { Db } from '../db/db.js';
import { caseAccess, type CaseRow } from '../auth/permissions.js';
import { findUserById, type User } from '../auth/sessions.js';
import { badRequest } from '../lib/errors.js';
import { newId, nowIso } from '../lib/ids.js';
import { memberRole } from '../teams/teams.js';

export const KIOSK_COOKIE = 'midden_kiosk';
export const PAIR_COOKIE = 'midden_kiosk_pair';
/** How long a pairing code stays valid. */
export const PAIR_TTL_MS = 10 * 60_000;
/** Letters and digits that can't be mistaken for each other across a room. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

const sha256 = (t: string): string => createHash('sha256').update(t).digest('hex');

interface KioskRow {
  id: string;
  owner_id: string;
  name: string;
  config: string;
  created_at: string;
  updated_at: string;
}

function parseConfig(raw: string): KioskConfig {
  try {
    const r = KioskConfigSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : defaultKioskConfig();
  } catch {
    return defaultKioskConfig();
  }
}

function rowToKiosk(db: Db, r: KioskRow): Kiosk {
  return {
    id: r.id,
    name: r.name,
    ownerId: r.owner_id,
    ownerName: findUserById(db, r.owner_id)?.displayName ?? r.owner_id,
    config: parseConfig(r.config),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function getKiosk(db: Db, id: string): Kiosk | null {
  const r = db.get<KioskRow>('SELECT * FROM kiosks WHERE id = ?', id);
  return r ? rowToKiosk(db, r) : null;
}

/** Admins see every kiosk; everyone else, their own. */
export function listKiosks(db: Db, user: User): Kiosk[] {
  const rows =
    user.role === 'admin'
      ? db.all<KioskRow>('SELECT * FROM kiosks ORDER BY name COLLATE NOCASE')
      : db.all<KioskRow>(
          'SELECT * FROM kiosks WHERE owner_id = ? ORDER BY name COLLATE NOCASE',
          user.id,
        );
  return rows.map((r) => rowToKiosk(db, r));
}

/** The owner and admins edit, control and open a kiosk. */
export function canManageKiosk(user: User, kiosk: Pick<Kiosk, 'ownerId'>): boolean {
  return user.role === 'admin' || user.id === kiosk.ownerId;
}

/**
 * Refuse a configuration that names a case or team the kiosk's owner can't see: a kiosk shows
 * on a shared screen, so it must never show more than the person it belongs to.
 */
export function checkSources(db: Db, owner: User, config: KioskConfig): void {
  const { caseIds, teamIds } = kioskSources(config);
  for (const id of caseIds) {
    const row = db.get<CaseRow>('SELECT id, restricted, archived_at FROM cases WHERE id = ?', id);
    if (!row || !caseAccess(db, owner, row).read)
      throw badRequest(`The kiosk’s owner can’t see case ${id}`);
  }
  for (const id of teamIds) {
    if (!db.get('SELECT 1 FROM teams WHERE id = ?', id)) throw badRequest(`No team ${id}`);
    if (owner.role !== 'admin' && !memberRole(db, id, owner.id))
      throw badRequest(`The kiosk’s owner is not on team ${id}`);
  }
}

export function createKiosk(db: Db, owner: User, name: string, config: KioskConfig): Kiosk {
  checkSources(db, owner, config);
  const id = newId('ki');
  const now = nowIso();
  db.run(
    'INSERT INTO kiosks (id, owner_id, name, config, created_at, updated_at) VALUES (?,?,?,?,?,?)',
    id,
    owner.id,
    name,
    JSON.stringify(config),
    now,
    now,
  );
  return getKiosk(db, id)!;
}

export function updateKiosk(db: Db, kiosk: Kiosk, name: string, config: KioskConfig): Kiosk {
  const owner = findUserById(db, kiosk.ownerId);
  if (!owner) throw badRequest('The kiosk’s owner no longer exists');
  checkSources(db, owner, config);
  db.run(
    'UPDATE kiosks SET name = ?, config = ?, updated_at = ? WHERE id = ?',
    name,
    JSON.stringify(config),
    nowIso(),
    kiosk.id,
  );
  return getKiosk(db, kiosk.id)!;
}

export function deleteKiosk(db: Db, id: string): void {
  db.run('DELETE FROM kiosks WHERE id = ?', id);
}

// ---- Paired screens ----

interface DeviceRow {
  id: string;
  kiosk_id: string;
  name: string;
  created_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

export function listDevices(db: Db, kioskId: string): KioskDevice[] {
  return db
    .all<DeviceRow>(
      'SELECT * FROM kiosk_devices WHERE kiosk_id = ? AND revoked_at IS NULL ORDER BY created_at',
      kioskId,
    )
    .map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastSeenAt: r.last_seen_at }));
}

export function revokeDevice(db: Db, kioskId: string, deviceId: string): boolean {
  const res = db.run(
    'UPDATE kiosk_devices SET revoked_at = ? WHERE id = ? AND kiosk_id = ? AND revoked_at IS NULL',
    nowIso(),
    deviceId,
    kioskId,
  );
  return Number(res.changes) > 0;
}

export interface DeviceIdentity {
  kioskId: string;
  deviceId: string;
  deviceName: string;
  caseIds: Set<string>;
  teamIds: Set<string>;
}

/** A paired screen's cookie, resolved to the kiosk it shows and the owner it reads as. */
export function resolveDevice(
  db: Db,
  raw: string | undefined,
): { owner: User; device: DeviceIdentity } | null {
  if (!raw) return null;
  const row = db.get<DeviceRow>('SELECT * FROM kiosk_devices WHERE token_hash = ?', sha256(raw));
  if (!row || row.revoked_at) return null;
  const kiosk = getKiosk(db, row.kiosk_id);
  if (!kiosk) return null;
  const owner = findUserById(db, kiosk.ownerId);
  if (!owner || owner.disabled) return null;
  const now = Date.now();
  if (!row.last_seen_at || now - Date.parse(row.last_seen_at) > 60_000)
    db.run(
      'UPDATE kiosk_devices SET last_seen_at = ? WHERE id = ?',
      new Date(now).toISOString(),
      row.id,
    );
  const { caseIds, teamIds } = kioskSources(kiosk.config);
  return {
    owner,
    device: { kioskId: kiosk.id, deviceId: row.id, deviceName: row.name, caseIds, teamIds },
  };
}

// ---- Pairing ----

function newCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

/** Normalise what someone typed: case, spaces and dashes don't matter. */
export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, '');
}

export function purgeExpiredPairings(db: Db, now = Date.now()): void {
  db.run('DELETE FROM kiosk_pairings WHERE expires_at <= ?', new Date(now).toISOString());
}

/** Start pairing a screen. The secret goes in the screen's cookie; the code is shown on it. */
export function startPairing(db: Db): { code: string; secret: string; expiresAt: string } {
  purgeExpiredPairings(db);
  const secret = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + PAIR_TTL_MS).toISOString();
  // Codes are short, so retry the rare collision with a live one.
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = newCode();
    if (db.get('SELECT 1 FROM kiosk_pairings WHERE code = ?', code)) continue;
    db.run(
      'INSERT INTO kiosk_pairings (id, code, secret_hash, created_at, expires_at) VALUES (?,?,?,?,?)',
      newId('kp'),
      code,
      sha256(secret),
      nowIso(),
      expiresAt,
    );
    return { code, secret, expiresAt };
  }
  throw new Error('could not allocate a pairing code');
}

interface PairingRow {
  id: string;
  code: string;
  expires_at: string;
  kiosk_id: string | null;
  device_name: string | null;
  claimed_by: string | null;
}

/** Someone entered a screen's code for one of their kiosks. */
export function claimPairing(
  db: Db,
  rawCode: string,
  kioskId: string,
  deviceName: string,
  by: User,
): boolean {
  const code = normalizeCode(rawCode);
  const res = db.run(
    `UPDATE kiosk_pairings SET kiosk_id = ?, device_name = ?, claimed_by = ?
     WHERE code = ? AND kiosk_id IS NULL AND expires_at > ?`,
    kioskId,
    deviceName,
    by.id,
    code,
    nowIso(),
  );
  return Number(res.changes) > 0;
}

export type PairPoll =
  | { state: 'waiting'; code: string; expiresAt: string }
  | { state: 'paired'; kioskId: string; token: string }
  | { state: 'expired' };

/** The waiting screen asks whether it has been paired yet; once it has, it gets its token. */
export function pollPairing(db: Db, secret: string | undefined): PairPoll {
  if (!secret) return { state: 'expired' };
  const row = db.get<PairingRow>(
    'SELECT * FROM kiosk_pairings WHERE secret_hash = ?',
    sha256(secret),
  );
  if (!row || Date.parse(row.expires_at) <= Date.now()) return { state: 'expired' };
  if (!row.kiosk_id) return { state: 'waiting', code: row.code, expiresAt: row.expires_at };
  const token = randomBytes(32).toString('base64url');
  db.transaction(() => {
    db.run(
      'INSERT INTO kiosk_devices (id, kiosk_id, name, token_hash, created_at, created_by) VALUES (?,?,?,?,?,?)',
      newId('kd'),
      row.kiosk_id,
      row.device_name || 'Kiosk screen',
      sha256(token),
      nowIso(),
      row.claimed_by,
    );
    db.run('DELETE FROM kiosk_pairings WHERE id = ?', row.id);
  });
  return { state: 'paired', kioskId: row.kiosk_id, token };
}

// ---- Instance setting ----

const SETTING_KEY = 'kiosk';

export interface KioskSettings {
  /** Screens with nobody signed in may pair from the sign-in page; paired screens work. */
  pairing: boolean;
}

export function readKioskSettings(db: Db): KioskSettings {
  const row = db.get<{ value: string }>(
    'SELECT value FROM instance_settings WHERE key = ?',
    SETTING_KEY,
  );
  try {
    return { pairing: !!(row && (JSON.parse(row.value) as KioskSettings).pairing) };
  } catch {
    return { pairing: false };
  }
}

export function writeKioskSettings(db: Db, s: KioskSettings, by: User): void {
  db.run(
    `INSERT INTO instance_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at,
       updated_by = excluded.updated_by`,
    SETTING_KEY,
    JSON.stringify(s),
    nowIso(),
    by.id,
  );
}
