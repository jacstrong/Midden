import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { oidcConfigFromEnv, type OidcConfig } from './auth/oidc.js';

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  publicDir: string | null;
  /**
   * Hosts webhooks may post to: `chat.example.mil`, `chat.example.mil:3000` or
   * `*.example.mil`. Empty means webhooks are off.
   */
  webhookAllowedHosts: string[];
  /** `token` serves Prometheus metrics at /api/metrics to an admin's API token. */
  metrics: 'off' | 'token';
  /** Override for the blob directory (default <dataDir>/blobs). */
  blobDir: string | null;
  logLevel: string;
  /** Public origin (scheme://host[:port]) used for WebSocket origin checks and secure cookies. */
  publicOrigin: string | null;
  trustProxy: boolean;
  /** New cases are open to every analyst unless restricted by an owner. */
  openCases: boolean;
  adminUser: string | null;
  adminPassword: string | null;
  argon2MemoryKiB: number;
  maxUploadMb: number;
  /** Total attachment bytes allowed per case. */
  caseQuotaMb: number;
  /** Login attempts per minute per IP (the per-username backoff is the brute-force defence). */
  loginRateLimit: number;
  tls: { cert: string; key: string } | null;
  sessionSecure: boolean | 'auto';
  /** Null unless the OIDC environment variables are all set. */
  oidc: OidcConfig | null;
  /**
   * The classification banner fixed by MIDDEN_BANNER_TEXT and MIDDEN_BANNER_COLOR. When set, it
   * wins over the one an admin saves in the app, and the admin screen shows it read-only.
   */
  banner: BannerConfig | null;
}

export interface BannerConfig {
  text: string;
  /** Background colour as #rrggbb. */
  color: string;
}

export const BANNER_TEXT_MAX = 120;
/** Green, as used for an unclassified marking. */
export const DEFAULT_BANNER_COLOR = '#007a33';

/** Normalise #rgb or #rrggbb (any case) to lower-case #rrggbb, or null if it is neither. */
export function normalizeHexColor(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return `#${[...v.slice(1)].map((c) => c + c).join('')}`;
  return null;
}

function bannerFromEnv(env: NodeJS.ProcessEnv): BannerConfig | null {
  const text = (env.MIDDEN_BANNER_TEXT ?? '').trim();
  const rawColor = (env.MIDDEN_BANNER_COLOR ?? '').trim();
  if (!text) {
    if (rawColor) throw new Error('MIDDEN_BANNER_COLOR is set but MIDDEN_BANNER_TEXT is not');
    return null;
  }
  if (text.length > BANNER_TEXT_MAX)
    throw new Error(`MIDDEN_BANNER_TEXT must be at most ${BANNER_TEXT_MAX} characters`);
  const color = rawColor ? normalizeHexColor(rawColor) : DEFAULT_BANNER_COLOR;
  if (!color)
    throw new Error(`MIDDEN_BANNER_COLOR must be a hex colour like #007a33, got "${rawColor}"`);
  return { text, color };
}

function envInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) throw new Error(`${name} must be an integer, got "${raw}"`);
  return n;
}

function envBool(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  return /^(1|true|yes|on)$/i.test(raw);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = resolve(env.MIDDEN_DATA ?? './data');
  const defaultPublic = fileURLToPath(new URL('../public', import.meta.url));
  const publicDir = env.MIDDEN_PUBLIC_DIR
    ? resolve(env.MIDDEN_PUBLIC_DIR)
    : existsSync(defaultPublic)
      ? defaultPublic
      : null;
  const tls =
    env.MIDDEN_TLS_CERT && env.MIDDEN_TLS_KEY
      ? { cert: env.MIDDEN_TLS_CERT, key: env.MIDDEN_TLS_KEY }
      : null;
  return {
    port: envInt(env, 'MIDDEN_PORT', 8080),
    host: env.MIDDEN_HOST ?? '0.0.0.0',
    dataDir,
    publicDir,
    blobDir: env.MIDDEN_BLOB_DIR ? resolve(env.MIDDEN_BLOB_DIR) : null,
    logLevel: env.MIDDEN_LOG_LEVEL ?? 'info',
    oidc: oidcConfigFromEnv(env),
    banner: bannerFromEnv(env),
    publicOrigin: env.MIDDEN_PUBLIC_ORIGIN?.replace(/\/+$/, '') ?? null,
    trustProxy: envBool(env, 'MIDDEN_TRUST_PROXY', false),
    openCases: envBool(env, 'MIDDEN_OPEN_CASES', true),
    adminUser: env.MIDDEN_ADMIN_USER ?? null,
    adminPassword: env.MIDDEN_ADMIN_PASSWORD ?? null,
    argon2MemoryKiB: envInt(env, 'MIDDEN_ARGON2_MEMORY_KIB', 65536),
    maxUploadMb: envInt(env, 'MIDDEN_MAX_UPLOAD_MB', 25),
    caseQuotaMb: envInt(env, 'MIDDEN_CASE_QUOTA_MB', 2048),
    loginRateLimit: envInt(env, 'MIDDEN_LOGIN_RATE_LIMIT', 30),
    webhookAllowedHosts: (env.MIDDEN_WEBHOOK_ALLOWED_HOSTS ?? '')
      .split(/[\s,]+/)
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    metrics: metricsMode(env.MIDDEN_METRICS),
    tls,
    sessionSecure:
      env.MIDDEN_SESSION_SECURE === undefined
        ? 'auto'
        : envBool(env, 'MIDDEN_SESSION_SECURE', false),
  };
}

function metricsMode(raw: string | undefined): 'off' | 'token' {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === '' || v === 'off') return 'off';
  if (v === 'token') return 'token';
  throw new Error(`MIDDEN_METRICS must be "off" or "token", got "${raw}"`);
}
