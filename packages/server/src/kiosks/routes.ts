/**
 * Kiosk REST routes. People manage their kiosks under /api/kiosks; a screen being paired, or
 * already paired, uses /api/kiosk/*. Live control goes over the socket (sync/ws.ts).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  categoryOf,
  isTaskOpen,
  KioskInputSchema,
  statusOf,
  type KioskTaskSummary,
} from '@midden/core';
import { requireAdmin, requireUser } from '../app.js';
import { forbidden, HttpError, notFound } from '../lib/errors.js';
import { findUserById } from '../auth/sessions.js';
import { getTeam } from '../teams/teams.js';
import { canSeeTask, viewerFor } from '../tasks/visibility.js';
import {
  canManageKiosk,
  claimPairing,
  createKiosk,
  deleteKiosk,
  getKiosk,
  KIOSK_COOKIE,
  listDevices,
  listKiosks,
  PAIR_COOKIE,
  PAIR_TTL_MS,
  pollPairing,
  readKioskSettings,
  revokeDevice,
  startPairing,
  updateKiosk,
  writeKioskSettings,
} from './store.js';
import type { Kiosk } from '@midden/core';
import { activeBanner } from '../admin/banner.js';

export const ClaimBody = z.object({
  code: z.string().trim().min(4).max(16),
  name: z.string().trim().min(1).max(80).default('Kiosk screen'),
});
export const KioskSettingsBody = z.object({ pairing: z.boolean() });

function cookieSecure(app: FastifyInstance, req: FastifyRequest): boolean {
  return app.cfg.sessionSecure === 'auto'
    ? req.protocol === 'https' || (app.cfg.publicOrigin?.startsWith('https://') ?? false)
    : app.cfg.sessionSecure;
}

function setCookie(
  app: FastifyInstance,
  req: FastifyRequest,
  reply: FastifyReply,
  name: string,
  value: string,
  maxAgeS: number,
): void {
  reply.setCookie(name, value, {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(app, req),
    path: '/',
    maxAge: maxAgeS,
  });
}

/** A kiosk the signed-in person may manage, or the one a paired screen shows. */
function kioskFor(app: FastifyInstance, req: FastifyRequest, id: string): Kiosk {
  const user = requireUser(req);
  const kiosk = getKiosk(app.db, id);
  if (req.kioskDevice) {
    if (!kiosk || req.kioskDevice.kioskId !== id) throw notFound('No such kiosk');
    return kiosk;
  }
  if (!kiosk || !canManageKiosk(user, kiosk)) throw notFound('No such kiosk');
  return kiosk;
}

/** Signed-in people only: a paired screen may look, never change anything. */
function requirePerson(req: FastifyRequest): ReturnType<typeof requireUser> {
  const user = requireUser(req);
  if (req.kioskDevice) throw forbidden('A kiosk screen cannot do that');
  if (req.token) throw forbidden('Kiosks are managed from a signed-in browser');
  return user;
}

export async function kioskRoutes(app: FastifyInstance): Promise<void> {
  // ---- Managing kiosks ----

  app.get('/api/kiosks', async (req) => {
    const user = requirePerson(req);
    return { kiosks: listKiosks(app.db, user), settings: readKioskSettings(app.db) };
  });

  app.post('/api/kiosks', async (req, reply) => {
    const user = requirePerson(req);
    if (user.role === 'viewer') throw forbidden('Viewers cannot make kiosks');
    const body = KioskInputSchema.parse(req.body);
    reply.status(201);
    return { kiosk: createKiosk(app.db, user, body.name, body.config) };
  });

  app.get<{ Params: { id: string } }>('/api/kiosks/:id', async (req) => {
    const kiosk = kioskFor(app, req, req.params.id);
    const banner = activeBanner(app);
    return {
      kiosk,
      live: app.kioskHub.state(kiosk),
      devices: req.kioskDevice ? [] : listDevices(app.db, kiosk.id),
      // A banner set by the server's environment can't be taken off a kiosk.
      banner: banner && (kiosk.config.showBanner || app.cfg.banner) ? banner : null,
    };
  });

  app.put<{ Params: { id: string } }>('/api/kiosks/:id', async (req) => {
    requirePerson(req);
    const kiosk = kioskFor(app, req, req.params.id);
    const body = KioskInputSchema.parse(req.body);
    const next = updateKiosk(app.db, kiosk, body.name, body.config);
    app.kioskHub.configChanged(kiosk.id, next);
    return { kiosk: next };
  });

  app.delete<{ Params: { id: string } }>('/api/kiosks/:id', async (req) => {
    requirePerson(req);
    const kiosk = kioskFor(app, req, req.params.id);
    for (const d of listDevices(app.db, kiosk.id)) app.kioskHub.dropDevice(d.id);
    deleteKiosk(app.db, kiosk.id);
    app.kioskHub.configChanged(kiosk.id, null);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/kiosks/:id/devices', async (req) => {
    const user = requirePerson(req);
    const kiosk = kioskFor(app, req, req.params.id);
    if (!readKioskSettings(app.db).pairing)
      throw new HttpError(409, 'An admin has not turned on kiosk pairing', 'pairing_off');
    const body = ClaimBody.parse(req.body);
    if (!claimPairing(app.db, body.code, kiosk.id, body.name, user))
      throw notFound('No screen is waiting with that code; codes last 10 minutes');
    return { ok: true };
  });

  app.delete<{ Params: { id: string; deviceId: string } }>(
    '/api/kiosks/:id/devices/:deviceId',
    async (req) => {
      requirePerson(req);
      const kiosk = kioskFor(app, req, req.params.id);
      if (!revokeDevice(app.db, kiosk.id, req.params.deviceId)) throw notFound('No such screen');
      app.kioskHub.dropDevice(req.params.deviceId);
      return { ok: true };
    },
  );

  // Task counts for a task-summary screen, worked out here so a screen never holds more of
  // the task list than it shows.
  app.get<{ Params: { id: string }; Querystring: { team?: string } }>(
    '/api/kiosks/:id/tasks',
    async (req) => {
      const kiosk = kioskFor(app, req, req.params.id);
      const teamId = req.query.team ?? '';
      if (!kiosk.config.screens.some((s) => s.kind === 'tasks' && s.teamId === teamId))
        throw notFound('This kiosk shows no such team');
      const team = getTeam(app.db, teamId);
      const owner = findUserById(app.db, kiosk.ownerId);
      if (!team || !owner) throw notFound('No such team');
      return { summary: taskSummary(app, owner, teamId, team.name) };
    },
  );

  app.get('/api/admin/kiosk-settings', async (req) => {
    requireAdmin(req);
    return readKioskSettings(app.db);
  });

  app.put('/api/admin/kiosk-settings', async (req) => {
    const admin = requireAdmin(req);
    const body = KioskSettingsBody.parse(req.body);
    writeKioskSettings(app.db, body, admin);
    return readKioskSettings(app.db);
  });

  // ---- Screens ----

  // Open: the sign-in page asks whether to offer "Use as a kiosk".
  app.get('/api/kiosk/available', async () => ({ pairing: readKioskSettings(app.db).pairing }));

  app.post(
    '/api/kiosk/pair',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      if (!readKioskSettings(app.db).pairing)
        throw new HttpError(409, 'Kiosk pairing is turned off', 'pairing_off');
      const p = startPairing(app.db);
      setCookie(app, req, reply, PAIR_COOKIE, p.secret, PAIR_TTL_MS / 1000);
      return { state: 'waiting', code: p.code, expiresAt: p.expiresAt };
    },
  );

  app.get('/api/kiosk/pair', async (req, reply) => {
    const r = pollPairing(app.db, req.cookies[PAIR_COOKIE]);
    if (r.state !== 'paired') return r;
    reply.clearCookie(PAIR_COOKIE, { path: '/' });
    setCookie(app, req, reply, KIOSK_COOKIE, r.token, 400 * 24 * 3600);
    return { state: 'paired', kioskId: r.kioskId };
  });

  /** Which kiosk this screen is paired to. */
  app.get('/api/kiosk/device', async (req) => {
    if (!req.kioskDevice) throw new HttpError(401, 'This screen is not paired', 'unauthorized');
    return { kioskId: req.kioskDevice.kioskId, name: req.kioskDevice.deviceName };
  });

  /** The screen stops being a kiosk: forget its token. */
  app.post('/api/kiosk/unpair', async (req, reply) => {
    if (req.kioskDevice) {
      revokeDevice(app.db, req.kioskDevice.kioskId, req.kioskDevice.deviceId);
      app.kioskHub.dropDevice(req.kioskDevice.deviceId);
    }
    reply.clearCookie(KIOSK_COOKIE, { path: '/' });
    return { ok: true };
  });
}

function taskSummary(
  app: FastifyInstance,
  owner: NonNullable<ReturnType<typeof findUserById>>,
  teamId: string,
  teamName: string,
): KioskTaskSummary {
  const state = app.tasks.state;
  const viewer = viewerFor(app.db, owner);
  const now = Date.now();
  const weekAgo = now - 7 * 24 * 3600_000;
  const byCategory: Record<string, number> = {};
  let overdue = 0;
  let unclaimed = 0;
  let doneWeek = 0;
  const open: KioskTaskSummary['recent'] = [];
  for (const t of Object.values(state.tasks)) {
    if (t.teamId !== teamId || !canSeeTask(viewer, t)) continue;
    if (t.doneAt && Date.parse(t.doneAt) >= weekAgo && categoryOf(state, t) === 'done') doneWeek++;
    if (t.archived || (t.runId && state.runs[t.runId]?.closed)) continue;
    const category = categoryOf(state, t);
    byCategory[category] = (byCategory[category] ?? 0) + 1;
    if (!isTaskOpen(state, t)) continue;
    if (t.dueAt && Date.parse(t.dueAt) < now) overdue++;
    if (!t.assignees.length) unclaimed++;
    open.push({
      num: t.num,
      title: t.title,
      status: statusOf(state, t)?.name ?? category,
      category,
      at: t.statusAt,
    });
  }
  open.sort((a, b) => b.at.localeCompare(a.at));
  return { teamName, byCategory, overdue, unclaimed, recent: open.slice(0, 8), doneWeek };
}
