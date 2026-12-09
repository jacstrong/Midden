/**
 * Kiosk mode: a shared screen that cycles through views of a case or team. A kiosk is
 * configured by the person who made it (or an admin) and controlled live over the socket by
 * them, or with the keyboard on the kiosk itself. The shapes here are shared by the server
 * and the (lazily loaded) kiosk player and editor.
 */
import { z } from 'zod';

export const KIOSK_SCREEN_KINDS = [
  'graph',
  'map',
  'replay',
  'clock',
  'daynight',
  'activity',
  'tasks',
  'retro',
] as const;
export type KioskScreenKind = (typeof KIOSK_SCREEN_KINDS)[number];

/** Which screens read a case, and which read a team. The rest need neither. */
export const CASE_SCREENS: readonly KioskScreenKind[] = ['graph', 'map', 'replay', 'activity'];
export const TEAM_SCREENS: readonly KioskScreenKind[] = ['tasks'];

export const KIOSK_SCREEN_LABEL: Record<KioskScreenKind, string> = {
  graph: 'Branch graph',
  map: 'Network map',
  replay: 'Attack replay',
  clock: 'World clock',
  daynight: 'Day and night map',
  activity: 'Latest activity',
  tasks: 'Task summary',
  retro: 'Idle screen',
};

export const MIN_SCREEN_SECONDS = 5;
export const MAX_SCREEN_SECONDS = 3600;
export const MAX_KIOSK_SCREENS = 24;
/** After someone uses the keyboard on the kiosk, remote control waits this long. */
export const KIOSK_LOCAL_LOCK_MS = 30_000;

/** What a replay covers: the whole case, one branch (a host and the path to it), or both in turn. */
export type ReplayScope = 'case' | 'branch' | 'auto';
export type RetroStyle = 'grid' | 'sun' | 'rain';

export const ClockZoneSchema = z.object({
  label: z.string().trim().min(1).max(40),
  /** An IANA zone name, e.g. "Europe/Berlin", or "UTC". */
  tz: z.string().trim().min(1).max(64),
});
export type ClockZone = z.infer<typeof ClockZoneSchema>;

const Seconds = z.number().int().min(MIN_SCREEN_SECONDS).max(MAX_SCREEN_SECONDS);

export const KioskScreenSchema = z.object({
  id: z.string().min(1).max(40),
  kind: z.enum(KIOSK_SCREEN_KINDS),
  /** How long this screen stays up before the next one. */
  seconds: Seconds,
  caseId: z.string().max(64).optional(),
  teamId: z.string().max(64).optional(),
  /** Replay: what one playthrough covers, how long it lasts, and the branch when scope=branch. */
  replayScope: z.enum(['case', 'branch', 'auto']).optional(),
  replaySeconds: z.number().int().min(10).max(600).optional(),
  /** Seconds each event gets. Wins over `replaySeconds`; with neither, the default pace. */
  replayStepSeconds: z.number().int().min(1).max(60).optional(),
  replayHostId: z.string().max(64).optional(),
  /** Clock and day/night map: the zones to show. */
  zones: z.array(ClockZoneSchema).max(8).optional(),
  retroStyle: z.enum(['grid', 'sun', 'rain', 'lava']).optional(),
  /** Activity feed: how many entries. */
  limit: z.number().int().min(3).max(30).optional(),
});
export type KioskScreen = z.infer<typeof KioskScreenSchema>;

export const KioskConfigSchema = z.object({
  screens: z.array(KioskScreenSchema).max(MAX_KIOSK_SCREENS),
  /** Show the instance classification banner. A banner set by the server's environment always shows. */
  showBanner: z.boolean(),
  /** Still pictures instead of animation, for slow display hardware. */
  reduceMotion: z.boolean(),
});
export type KioskConfig = z.infer<typeof KioskConfigSchema>;

export const KioskInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  config: KioskConfigSchema,
});
export type KioskInput = z.infer<typeof KioskInputSchema>;

export function defaultKioskConfig(): KioskConfig {
  return { screens: [], showBanner: true, reduceMotion: false };
}

export interface KioskDevice {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
}

export interface Kiosk {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  config: KioskConfig;
  createdAt: string;
  updatedAt: string;
}

/** The live, shared state of a kiosk: which screen is up and whether it is held there. */
export interface KioskLive {
  index: number;
  /** Held on the current screen (paused or pinned). */
  paused: boolean;
  /** Seconds per screen for every screen; null uses each screen's own. */
  interval: number | null;
  /** ISO time the current screen came up. */
  startedAt: string;
  /** ISO time the next screen comes up, or null while paused. */
  endsAt: string | null;
  /** Until when remote control is refused because someone used the kiosk's keyboard. */
  lockedUntil: string | null;
  /** Players (screens) showing the kiosk right now. */
  players: number;
}

export type KioskAction =
  | { do: 'next' }
  | { do: 'prev' }
  | { do: 'goto'; index: number }
  | { do: 'pause' }
  | { do: 'resume' }
  | { do: 'interval'; seconds: number | null };

export const KioskActionSchema: z.ZodType<KioskAction> = z.discriminatedUnion('do', [
  z.object({ do: z.literal('next') }),
  z.object({ do: z.literal('prev') }),
  z.object({
    do: z.literal('goto'),
    index: z
      .number()
      .int()
      .min(0)
      .max(MAX_KIOSK_SCREENS - 1),
  }),
  z.object({ do: z.literal('pause') }),
  z.object({ do: z.literal('resume') }),
  z.object({ do: z.literal('interval'), seconds: Seconds.nullable() }),
]) as unknown as z.ZodType<KioskAction>;

export function initialKioskLive(screens: KioskScreen[], now: number): KioskLive {
  return withTiming(
    { index: 0, paused: false, interval: null, lockedUntil: null, players: 0 },
    screens,
    now,
  );
}

/** How long the current screen stays up. */
export function screenSeconds(
  live: Pick<KioskLive, 'interval' | 'index'>,
  screens: KioskScreen[],
): number {
  return live.interval ?? screens[live.index]?.seconds ?? 30;
}

function withTiming(
  live: Omit<KioskLive, 'startedAt' | 'endsAt'>,
  screens: KioskScreen[],
  now: number,
): KioskLive {
  const index = screens.length ? Math.min(Math.max(0, live.index), screens.length - 1) : 0;
  const base = { ...live, index };
  const endsAt =
    base.paused || screens.length < 2
      ? null
      : new Date(now + screenSeconds(base, screens) * 1000).toISOString();
  return { ...base, startedAt: new Date(now).toISOString(), endsAt };
}

/**
 * Apply a control action. `local` actions come from the kiosk's own keyboard: they always
 * apply, and lock remote control for a while. Remote actions are refused while locked.
 */
export function applyKioskAction(
  live: KioskLive,
  action: KioskAction,
  screens: KioskScreen[],
  now: number,
  local = false,
): { ok: true; live: KioskLive } | { ok: false; message: string } {
  if (!local && live.lockedUntil && Date.parse(live.lockedUntil) > now)
    return { ok: false, message: 'Someone is using the kiosk’s keyboard; try again shortly' };
  const lockedUntil = local
    ? new Date(now + KIOSK_LOCAL_LOCK_MS).toISOString()
    : live.lockedUntil && Date.parse(live.lockedUntil) > now
      ? live.lockedUntil
      : null;
  const n = Math.max(1, screens.length);
  const base = { ...live, lockedUntil };
  switch (action.do) {
    case 'next':
      return { ok: true, live: withTiming({ ...base, index: (live.index + 1) % n }, screens, now) };
    case 'prev':
      return {
        ok: true,
        live: withTiming({ ...base, index: (live.index - 1 + n) % n }, screens, now),
      };
    case 'goto':
      if (action.index >= screens.length) return { ok: false, message: 'No such screen' };
      return { ok: true, live: withTiming({ ...base, index: action.index }, screens, now) };
    case 'pause':
      return { ok: true, live: { ...base, paused: true, endsAt: null } };
    case 'resume':
      return { ok: true, live: withTiming({ ...base, paused: false }, screens, now) };
    case 'interval':
      return { ok: true, live: withTiming({ ...base, interval: action.seconds }, screens, now) };
  }
}

/** The screen timer ran out: show the next one. */
export function advanceKiosk(live: KioskLive, screens: KioskScreen[], now: number): KioskLive {
  const n = Math.max(1, screens.length);
  return withTiming({ ...live, index: (live.index + 1) % n }, screens, now);
}

/** The configuration changed: keep the screen index if it still exists. */
export function rescheduleKiosk(live: KioskLive, screens: KioskScreen[], now: number): KioskLive {
  return withTiming(live, screens, now);
}

/** Case and team ids a kiosk reads, so access can be checked and a paired screen limited to them. */
export function kioskSources(config: KioskConfig): { caseIds: Set<string>; teamIds: Set<string> } {
  const caseIds = new Set<string>();
  const teamIds = new Set<string>();
  for (const s of config.screens) {
    if (s.caseId && CASE_SCREENS.includes(s.kind)) caseIds.add(s.caseId);
    if (s.teamId && TEAM_SCREENS.includes(s.kind)) teamIds.add(s.teamId);
  }
  return { caseIds, teamIds };
}

/** Task counts a task-summary screen shows, computed on the server with the owner's visibility. */
export interface KioskTaskSummary {
  teamName: string;
  byCategory: Record<string, number>;
  overdue: number;
  unclaimed: number;
  /** Most recently moved open tasks. */
  recent: { num: number; title: string; status: string; category: string; at: string }[];
  /** Done in the last 7 days. */
  doneWeek: number;
}
