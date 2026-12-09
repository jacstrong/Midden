import { describe, expect, it } from 'vitest';
import { demoCaseState } from '../demo/demoCase.js';
import { sortedEvents } from '../codec/casefile.js';
import type { Event } from '../domain/types.js';
import {
  advanceKiosk,
  applyKioskAction,
  initialKioskLive,
  KIOSK_LOCAL_LOCK_MS,
  KioskConfigSchema,
  kioskSources,
  type KioskScreen,
} from './kiosk.js';
import {
  autoReplayTarget,
  replayBranches,
  replayRevealed,
  kioskReplayPace,
  replayLengthMs,
  replayPlan,
  replaySchedule,
  REPLAY_HOLD,
} from '../views/replay.js';

const screens: KioskScreen[] = [
  { id: 'a', kind: 'graph', seconds: 30, caseId: 'c1' },
  { id: 'b', kind: 'clock', seconds: 10 },
  { id: 'c', kind: 'tasks', seconds: 20, teamId: 't1' },
];
const T0 = Date.parse('2026-12-08T12:00:00Z');

describe('kiosk control', () => {
  it('times each screen by its own seconds, or by an interval override', () => {
    const live = initialKioskLive(screens, T0);
    expect(live.endsAt).toBe(new Date(T0 + 30_000).toISOString());
    const next = advanceKiosk(live, screens, T0 + 30_000);
    expect(next.index).toBe(1);
    expect(next.endsAt).toBe(new Date(T0 + 40_000).toISOString());
    const r = applyKioskAction(next, { do: 'interval', seconds: 5 }, screens, T0 + 31_000);
    expect(r.ok && r.live.endsAt).toBe(new Date(T0 + 36_000).toISOString());
  });

  it('wraps around, pauses and resumes', () => {
    let live = initialKioskLive(screens, T0);
    const prev = applyKioskAction(live, { do: 'prev' }, screens, T0);
    expect(prev.ok && prev.live.index).toBe(2);
    const p = applyKioskAction(live, { do: 'pause' }, screens, T0);
    expect(p.ok && p.live.endsAt).toBeNull();
    live = p.ok ? p.live : live;
    const r = applyKioskAction(live, { do: 'resume' }, screens, T0 + 5000);
    expect(r.ok && r.live.paused).toBe(false);
    expect(applyKioskAction(live, { do: 'goto', index: 7 }, screens, T0).ok).toBe(false);
  });

  it('locks remote control for a while after a key on the kiosk', () => {
    const live = initialKioskLive(screens, T0);
    const local = applyKioskAction(live, { do: 'next' }, screens, T0, true);
    expect(local.ok).toBe(true);
    if (!local.ok) return;
    expect(applyKioskAction(local.live, { do: 'next' }, screens, T0 + 1000).ok).toBe(false);
    // The keyboard itself keeps working.
    expect(applyKioskAction(local.live, { do: 'next' }, screens, T0 + 1000, true).ok).toBe(true);
    const later = applyKioskAction(
      local.live,
      { do: 'next' },
      screens,
      T0 + KIOSK_LOCAL_LOCK_MS + 1,
    );
    expect(later.ok && later.live.lockedUntil).toBeNull();
  });

  it('lists the cases and teams a kiosk reads, ignoring sources on screens that take none', () => {
    const cfg = KioskConfigSchema.parse({
      screens: [...screens, { id: 'd', kind: 'clock', seconds: 10, caseId: 'stray' }],
      showBanner: true,
      reduceMotion: false,
    });
    const s = kioskSources(cfg);
    expect([...s.caseIds]).toEqual(['c1']);
    expect([...s.teamIds]).toEqual(['t1']);
  });
});

describe('attack replay', () => {
  const state = demoCaseState();
  const events = sortedEvents(state);

  it('fits a playthrough into its duration, oldest first, with a hold at the end', () => {
    const steps = replaySchedule(events, 60_000);
    expect(steps).toHaveLength(events.length);
    expect(steps.map((s) => s.eventId)).toEqual(events.map((e) => e.id));
    for (let i = 1; i < steps.length; i++) expect(steps[i]!.at).toBeGreaterThan(steps[i - 1]!.at);
    expect(steps.at(-1)!.at).toBeLessThanOrEqual(60_000 * (1 - REPLAY_HOLD));
    expect(replayRevealed(steps, -1)).toBe(0);
    expect(replayRevealed(steps, 60_000)).toBe(events.length);
  });

  it('compresses long gaps', () => {
    const mk = (id: string, ts: string): Event => ({ ...events[0]!, id, ts });
    const steps = replaySchedule(
      [
        mk('a', '2026-01-01T00:00:00Z'),
        mk('b', '2026-01-01T00:01:00Z'),
        mk('c', '2026-01-02T00:01:00Z'),
      ],
      30_000,
    );
    const first = steps[1]!.at - steps[0]!.at;
    const second = steps[2]!.at - steps[1]!.at;
    // A day versus a minute: far less than 1440 times longer on screen.
    expect(second / first).toBeLessThan(5);
    expect(second).toBeGreaterThan(first);
  });

  it('makes a branch per host, carrying the pivot path that reached it', () => {
    const branches = replayBranches(state, events);
    expect(branches[0]!.hostId).toBe(events[0]!.hostId);
    const dc = branches.find((b) => b.hostId === 'h_dc')!;
    const inDc = dc.eventIds.map((id) => state.events[id]!);
    // Every event on the DC, plus a pivot into it and events on hosts before it.
    expect(inDc.filter((e) => e.hostId === 'h_dc').length).toBe(
      events.filter((e) => e.hostId === 'h_dc').length,
    );
    expect(inDc.some((e) => e.hostId !== 'h_dc')).toBe(true);
    expect(inDc.some((e) => e.hostId === 'h_dc' && e.srcHostId)).toBe(true);
    expect(dc.eventIds.length).toBeLessThan(events.length);
  });

  it('cycles the whole case, then each branch, in auto mode', () => {
    const branches = replayBranches(state, events);
    expect(autoReplayTarget(0, branches)).toBeNull();
    expect(autoReplayTarget(1, branches)).toBe(branches[0]);
    expect(autoReplayTarget(branches.length + 1, branches)).toBeNull();
  });
});

describe('replay pace', () => {
  const events = sortedEvents(demoCaseState());
  it('defaults to eight seconds an event, evenly spaced, with a hold at the end', () => {
    const screen: KioskScreen = { id: 's', kind: 'replay', seconds: 60 };
    const pace = kioskReplayPace(screen);
    expect(pace).toEqual({ stepMs: 8000 });
    const { steps, durationMs } = replayPlan(events, pace);
    expect(steps[1]!.at - steps[0]!.at).toBe(8000);
    expect(steps.at(-1)!.at + 8000).toBeLessThan(durationMs);
    expect(durationMs).toBe(replayLengthMs(events.length, pace));
  });
  it('fits a set length when asked, and per-event seconds win over it', () => {
    const fit: KioskScreen = { id: 's', kind: 'replay', seconds: 60, replaySeconds: 30 };
    expect(kioskReplayPace(fit)).toEqual({ totalMs: 30_000 });
    expect(replayPlan(events, kioskReplayPace(fit)).durationMs).toBe(30_000);
    expect(kioskReplayPace({ ...fit, replayStepSeconds: 5 })).toEqual({ stepMs: 5000 });
  });
});
