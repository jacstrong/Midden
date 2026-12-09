import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAdmin } from '../app.js';
import {
  BANNER_TEXT_MAX,
  DEFAULT_BANNER_COLOR,
  normalizeHexColor,
  type BannerConfig,
} from '../config.js';
import type { Db } from '../db/db.js';
import { HttpError } from '../lib/errors.js';

const KEY = 'banner';

export const BannerBody = z.object({
  text: z.string().trim().max(BANNER_TEXT_MAX),
  color: z
    .string()
    .transform((v, ctx) => {
      const c = normalizeHexColor(v);
      if (!c) ctx.addIssue({ code: 'custom', message: 'must be a hex colour like #007a33' });
      return c ?? '';
    })
    .meta({ description: 'Background colour, #rgb or #rrggbb.' }),
});

interface Stored {
  text: string;
  color: string;
  updatedAt: string;
}

function readStored(db: Db): Stored | null {
  const row = db.get<{ value: string; updated_at: string }>(
    'SELECT value, updated_at FROM instance_settings WHERE key = ?',
    KEY,
  );
  if (!row) return null;
  try {
    const v = JSON.parse(row.value) as Partial<BannerConfig>;
    const color = normalizeHexColor(String(v.color ?? '')) ?? DEFAULT_BANNER_COLOR;
    return { text: String(v.text ?? ''), color, updatedAt: row.updated_at };
  } catch {
    return null;
  }
}

/** The banner everyone sees: the environment's if set, otherwise the admin's, or none. */
export function activeBanner(app: FastifyInstance): BannerConfig | null {
  if (app.cfg.banner) return app.cfg.banner;
  const s = readStored(app.db);
  return s?.text ? { text: s.text, color: s.color } : null;
}

export async function bannerRoutes(app: FastifyInstance): Promise<void> {
  // Open: the banner has to show on the sign-in page too. It says only what every page says.
  app.get('/api/banner', async () => ({ banner: activeBanner(app) }));

  app.get('/api/admin/banner', async (req) => {
    requireAdmin(req);
    return adminView(app);
  });

  app.put('/api/admin/banner', async (req) => {
    const admin = requireAdmin(req);
    if (app.cfg.banner)
      throw new HttpError(
        409,
        'The banner is set by MIDDEN_BANNER_TEXT on the server and cannot be changed here',
        'locked',
      );
    const body = BannerBody.parse(req.body);
    app.db.run(
      `INSERT INTO instance_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`,
      KEY,
      JSON.stringify({ text: body.text, color: body.color }),
      new Date().toISOString(),
      admin.id,
    );
    return adminView(app);
  });
}

function adminView(app: FastifyInstance): {
  text: string;
  color: string;
  locked: boolean;
  updatedAt: string | null;
} {
  if (app.cfg.banner) return { ...app.cfg.banner, locked: true, updatedAt: null };
  const s = readStored(app.db);
  return {
    text: s?.text ?? '',
    color: s?.color ?? DEFAULT_BANNER_COLOR,
    locked: false,
    updatedAt: s?.updatedAt ?? null,
  };
}
