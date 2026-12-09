import { existsSync, readFileSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import multipart from '@fastify/multipart';
import { join as joinPath } from 'node:path';
import { BlobStore } from './blobs/store.js';
import { terrainRoutes } from './terrain/routes.js';
import { attachmentRoutes } from './attachments/routes.js';
import { ZodError } from 'zod';
import { CORE_VERSION } from '@midden/core';
import { type Db, sqliteVersion } from './db/db.js';
import { migrate } from './db/migrate.js';
import { argon2Available } from './auth/password.js';
import { resolveSession, SESSION_COOKIE, type User } from './auth/sessions.js';
import { tokenRoutes } from './auth/tokenRoutes.js';
import { bearerToken, resolveToken, tokenMayUse, type TokenIdentity } from './auth/tokens.js';
import { HttpError } from './lib/errors.js';
import { actorName, RuntimeRegistry, type OpActor } from './cases/runtime.js';
import { authRoutes } from './auth/routes.js';
import { oidcRoutes } from './auth/oidc.js';
import { caseRoutes } from './cases/routes.js';
import { wsRoutes } from './sync/ws.js';
import { adminRoutes } from './admin/routes.js';
import { bannerRoutes } from './admin/banner.js';
import { mcpRoutes } from './mcp/routes.js';
import { TaskRuntime } from './tasks/runtime.js';
import { TaskChannel } from './tasks/channel.js';
import { taskRoutes } from './tasks/routes.js';
import { teamRoutes } from './teams/routes.js';
import { taskViewRoutes } from './tasks/viewRoutes.js';
import { playbookRoutes } from './tasks/playbookRoutes.js';
import { NotifyService } from './notify/service.js';
import { WebhookService } from './notify/webhooks.js';
import { notifyRoutes } from './notify/routes.js';
import { insightsRoutes } from './tasks/insights.js';
import { Metrics, metricsRoutes } from './metrics/metrics.js';
import { changedTaskIds } from './tasks/projection.js';
import { openApiDocument } from './openapi/spec.js';
import { KioskHub } from './kiosks/live.js';
import { kioskRoutes } from './kiosks/routes.js';
import {
  KIOSK_COOKIE,
  readKioskSettings,
  resolveDevice,
  type DeviceIdentity,
} from './kiosks/store.js';
import type { Config } from './config.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    cfg: Config;
    runtimes: RuntimeRegistry;
    /** The global task log and its in-memory state. */
    tasks: TaskRuntime;
    /** Live task updates to every connected browser, filtered per viewer. */
    taskChannel: TaskChannel;
    /** In-app notifications and due-date reminders. */
    notify: NotifyService;
    /** Outgoing chat webhooks and their delivery queue. */
    webhooks: WebhookService;
    /** Counters and gauges for `GET /api/metrics`. */
    metrics: Metrics;
    blobs: BlobStore;
    /** Every `METHOD /api/...` route, so the API description can be checked against reality. */
    apiRoutes: string[];
    /** Background ingests still running; awaited on close so tests and shutdown are deterministic. */
    pendingIngests: Set<Promise<unknown>>;
    /** Which screen each kiosk is on, shared by its screens and controllers. */
    kioskHub: KioskHub;
  }
  interface FastifyRequest {
    user: User | null;
    /** Set when the request authenticated with an API token rather than a session cookie. */
    token: TokenIdentity | null;
    /**
     * Set when the request came from a screen paired to a kiosk. `user` is then the kiosk's
     * owner, and the request may only read what the kiosk shows (see kioskDeviceMayUse).
     */
    kioskDevice: DeviceIdentity | null;
  }
}

/** How often due-date reminders are checked. */
export const REMINDER_INTERVAL_MS = 5 * 60_000;

export interface AppOptions {
  db: Db;
  cfg: Config;
  logger?: boolean | object;
  version?: string;
  https?: { cert: Buffer; key: Buffer } | undefined;
}

export function buildApp(opts: AppOptions): FastifyInstance {
  const { db, cfg } = opts;
  migrate(db);
  const app = Fastify({
    logger: opts.logger ?? false,
    trustProxy: cfg.trustProxy,
    bodyLimit: 32 * 1024 * 1024,
    ...(opts.https ? { https: opts.https } : {}),
  }) as unknown as FastifyInstance;
  const version = opts.version ?? CORE_VERSION;

  app.decorate('db', db);
  app.decorate('cfg', cfg);
  app.decorate('runtimes', new RuntimeRegistry(db));
  app.decorate('tasks', new TaskRuntime(db));
  app.decorate('taskChannel', new TaskChannel(db, app.tasks));
  app.decorate('metrics', new Metrics({ db, version, tasks: () => app.tasks.state }));
  const logErr = (err: unknown): void => app.log.error(err);
  app.tasks.onCommit((c) => {
    try {
      app.metrics.onTaskCommit(c);
    } catch (err) {
      logErr(err);
    }
    // One structured line per change. No titles or text: those can say more than a log should.
    app.log.info(
      {
        event: 'task.op',
        seq: c.seq,
        op: c.op.type,
        actorId: c.actor.id,
        via: c.via ?? undefined,
        tasks: changedTaskIds(c.op, c.prev, c.next).size,
      },
      'task change',
    );
  });
  app.decorate(
    'webhooks',
    new WebhookService(db, {
      allowedHosts: () => cfg.webhookAllowedHosts,
      origin: cfg.publicOrigin,
      log: logErr,
      onResult: (result) => app.metrics.webhookDeliveries.inc({ result }),
    }),
  );
  app.decorate(
    'notify',
    new NotifyService(db, app.tasks, app.taskChannel, app.tasks.prefs, {
      onHappenings: (c, h) => app.webhooks.onCommit(c, h),
      onOverdue: (s, t) => app.webhooks.onOverdue(s, t),
      onStored: (kind) => app.metrics.notifications.inc({ kind }),
      log: logErr,
    }),
  );
  app.decorate('blobs', new BlobStore(db, cfg.blobDir ?? joinPath(cfg.dataDir, 'blobs')));
  app.decorate('pendingIngests', new Set<Promise<unknown>>());
  app.decorate('apiRoutes', []);
  app.decorate('kioskHub', new KioskHub());
  app.addHook('onRoute', (route) => {
    if (!route.url.startsWith('/api/')) return;
    for (const m of [route.method].flat())
      if (m !== 'HEAD') app.apiRoutes.push(`${m} ${route.url}`);
  });
  app.decorateRequest('user', null);
  app.decorateRequest('token', null);
  app.decorateRequest('kioskDevice', null);

  // Request counts and timings by route template, never by raw path, so ids stay out of labels.
  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions.url;
    if (route === '/api/ws') return;
    if (route?.startsWith('/api/'))
      app.metrics.observeHttp(req.method, route, reply.statusCode, reply.elapsedTime / 1000);
    else if (!route && req.url.startsWith('/api/'))
      app.metrics.observeHttp(req.method, 'unmatched', reply.statusCode, reply.elapsedTime / 1000);
  });

  app.register(cookie);
  app.register(rateLimit, { global: false });
  app.register(websocket, { options: { maxPayload: 8 * 1024 * 1024 } });
  app.register(multipart, {
    limits: { fileSize: cfg.maxUploadMb * 1_048_576, files: 1, fields: 10 },
  });

  // Who is asking: an API token if one was presented, otherwise the session cookie. A bad token
  // never falls back to the cookie, so a script cannot quietly run as whoever else is signed in.
  app.addHook('onRequest', async (req) => {
    const raw = bearerToken(req.headers.authorization);
    if (raw) {
      const resolved = resolveToken(db, raw);
      req.user = resolved?.user ?? null;
      req.token = resolved?.token ?? null;
      return;
    }
    req.user = resolveSession(db, req.cookies[SESSION_COOKIE]);
    // A paired kiosk screen, with nobody signed in. Pairing has to be on for screens to work.
    if (!req.user && req.cookies[KIOSK_COOKIE] && readKioskSettings(db).pairing) {
      const d = resolveDevice(db, req.cookies[KIOSK_COOKIE]);
      if (d) {
        req.user = d.owner;
        req.kioskDevice = d.device;
      }
    }
  });

  // A kiosk screen reads only its own kiosk and the cases it shows; to everything else it is
  // not signed in at all.
  app.addHook('onRequest', async (req) => {
    if (!req.kioskDevice || !isApiRoute(req)) return;
    if (!kioskDeviceMayUse(req.kioskDevice, req.method, req.routeOptions.url ?? '', req.params))
      throw new HttpError(401, 'Sign in required', 'unauthorized');
  });

  // What a token may touch; see tokenMayUse.
  app.addHook('onRequest', async (req) => {
    if (!req.token || !isApiRoute(req)) return;
    const denied = tokenMayUse(req.token.scope, req.method, req.routeOptions.url);
    if (denied === 'read_only')
      throw new HttpError(403, 'This API token is read-only', 'read_only_token');
    if (denied === 'browser_only')
      throw new HttpError(403, 'This needs a signed-in browser session', 'session_required');
  });

  // CSRF: browsers cannot add custom headers cross-site without CORS preflight, so requiring
  // one on every mutating API call blocks form-post and simple-request forgery. A token is not
  // ambient the way a cookie is, so a request carrying a valid one cannot be forged this way.
  app.addHook('onRequest', async (req) => {
    if (!isApiRoute(req) || req.token) return;
    if (req.routeOptions.url === '/api/mcp') return; // refuses anything but a token by itself
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    if (req.headers.upgrade) return;
    if (req.headers['x-midden-client'] === undefined)
      throw new HttpError(403, 'Missing X-Midden-Client header', 'csrf');
  });

  app.setErrorHandler((raw: unknown, _req, reply) => {
    const err = raw as Error & { statusCode?: number };
    if (err instanceof HttpError)
      return reply
        .status(err.status)
        .send({ error: { code: err.code ?? 'error', message: err.message } });
    if (err instanceof ZodError) {
      const i = err.issues[0];
      return reply.status(400).send({
        error: {
          code: 'bad_request',
          message: i ? `${i.path.join('.') || 'body'}: ${i.message}` : 'invalid request',
        },
      });
    }
    const status = err.statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.status(status).send({
      error: {
        code: status === 429 ? 'rate_limited' : 'error',
        message: status >= 500 ? 'Internal error' : err.message,
      },
    });
  });

  app.get('/api/openapi.json', async () => openApiDocument());

  app.get('/api/health', async () => {
    let diskFreeMb: number | null;
    try {
      const s = statfsSync(cfg.dataDir);
      diskFreeMb = Math.round((Number(s.bavail) * Number(s.bsize)) / 1_048_576);
    } catch {
      diskFreeMb = null;
    }
    return {
      ok: true,
      version,
      node: process.version,
      arch: process.arch,
      sqlite: sqliteVersion(db),
      argon2: argon2Available(),
      diskFreeMb,
    };
  });

  app.register(authRoutes);
  app.register(tokenRoutes);
  app.register(oidcRoutes);
  app.register(caseRoutes);
  app.register(wsRoutes);
  app.register(adminRoutes);
  app.register(bannerRoutes);
  app.register(terrainRoutes);
  app.register(attachmentRoutes);
  app.register(mcpRoutes);
  app.register(teamRoutes);
  app.register(taskRoutes);
  app.register(taskViewRoutes);
  app.register(playbookRoutes);
  app.register(notifyRoutes);
  app.register(insightsRoutes);
  app.register(metricsRoutes);
  app.register(kioskRoutes);

  registerStatic(app, version);

  let reminders: NodeJS.Timeout | null = null;
  app.addHook('onReady', async () => {
    app.webhooks.start();
    if (cfg.metrics !== 'off') app.metrics.start();
    reminders = setInterval(() => {
      try {
        app.notify.runReminders();
      } catch (err) {
        logErr(err);
      }
    }, REMINDER_INTERVAL_MS);
    reminders.unref();
  });

  app.addHook('onClose', async () => {
    if (reminders) clearInterval(reminders);
    app.metrics.stop();
    await app.webhooks.stop();
    await Promise.allSettled([...app.pendingIngests]);
    app.runtimes.closeAll();
    app.kioskHub.closeAll();
    app.tasks.snapshot();
  });

  return app;
}

/** Serve the web bundle with an injected runtime config and an SPA fallback. */
function registerStatic(app: FastifyInstance, version: string): void {
  const dir = app.cfg.publicDir;
  if (!dir || !existsSync(join(dir, 'index.html'))) {
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/'))
        return reply.status(404).send({ error: { code: 'notfound', message: 'Not found' } });
      return reply
        .status(404)
        .type('text/plain')
        .send('Midden server is running, but no web bundle is installed (MIDDEN_PUBLIC_DIR).');
    });
    return;
  }
  const raw = readFileSync(join(dir, 'index.html'), 'utf8');
  const inject = `<script>window.__MIDDEN__=${JSON.stringify({ mode: 'server', version, openCases: app.cfg.openCases })}</script></head>`;
  const html = raw.replace('</head>', inject);
  app.register(fastifyStatic, {
    root: dir,
    prefix: '/',
    index: false,
    wildcard: false,
    decorateReply: false,
  });
  const sendIndex = (_req: FastifyRequest, reply: FastifyReply): FastifyReply =>
    reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').send(html);
  app.get('/', sendIndex);
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/'))
      return reply.status(404).send({ error: { code: 'notfound', message: 'Not found' } });
    if (req.method !== 'GET')
      return reply.status(404).send({ error: { code: 'notfound', message: 'Not found' } });
    return sendIndex(req, reply);
  });
}

/**
 * Whether the router matched an API route. This asks the router rather than reading `req.url`,
 * because the router decodes paths: `/%61pi/admin/stats` reaches the same handler as
 * `/api/admin/stats`, but does not start with `/api/`.
 */
function isApiRoute(req: FastifyRequest): boolean {
  return req.routeOptions.url?.startsWith('/api/') ?? false;
}

/** Routes a paired kiosk screen may call, and only for its own kiosk and the cases it shows. */
export function kioskDeviceMayUse(
  device: DeviceIdentity,
  method: string,
  route: string,
  params: unknown,
): boolean {
  const p = (params ?? {}) as Record<string, string | undefined>;
  if (route === '/api/kiosk/unpair') return method === 'POST';
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (route === '/api/ws' || route === '/api/banner' || route === '/api/health') return true;
  if (route.startsWith('/api/kiosk/')) return true;
  if (route === '/api/kiosks/:id' || route === '/api/kiosks/:id/tasks')
    return p.id === device.kioskId;
  const caseRoutes = [
    '/api/cases/:id',
    '/api/cases/:id/state',
    '/api/cases/:id/ops',
    '/api/cases/:id/scans',
    '/api/cases/:id/scans/:scanId/hosts',
    '/api/cases/:id/scans/:scanId/hosts/:ip',
    '/api/cases/:id/scans/:scanId/map',
  ];
  return caseRoutes.includes(route) && !!p.id && device.caseIds.has(p.id);
}

export function requireUser(req: FastifyRequest): User {
  if (!req.user) throw new HttpError(401, 'Sign in required', 'unauthorized');
  return req.user;
}

/** Who to record on an op. Work done with a token says so, under the token's name. */
export function actorOf(req: FastifyRequest): OpActor {
  const user = requireUser(req);
  return req.token
    ? { id: user.id, name: actorName(user.displayName, req.token.name), via: req.token.name }
    : { id: user.id, name: user.displayName };
}

export function requireAdmin(req: FastifyRequest): User {
  const u = requireUser(req);
  if (u.role !== 'admin') throw new HttpError(403, 'Admin only', 'forbidden');
  return u;
}
