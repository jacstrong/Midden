/**
 * Attack replay: the branch graph drawn event by event in time order. A playthrough fits a set
 * duration, with long quiet gaps compressed so an overnight pause doesn't stall it, and covers
 * either the whole case or one branch: a host and the pivot path that reached it.
 */
import type { CaseState, Event } from '../domain/types.js';
import { toEpoch } from '../time/time.js';
import { hostName } from './derive.js';

export interface ReplayBranch {
  hostId: string;
  label: string;
  /** In time order. */
  eventIds: string[];
}

export interface ReplayStep {
  eventId: string;
  /** Milliseconds from the start of the playthrough. */
  at: number;
}

/** Share of a playthrough spent holding the finished picture at the end. */
export const REPLAY_HOLD = 0.15;
/** Pause before the first event appears. */
export const REPLAY_LEAD_MS = 800;

/**
 * One branch per host that has events, in the order hosts were first reached. A branch holds
 * that host's events and, before them, the path that led there: for each host on the chain of
 * first pivots, its events up to the pivot that left it toward the next host.
 */
export function replayBranches(state: CaseState, events: Event[]): ReplayBranch[] {
  const sorted = [...events].sort((a, b) => toEpoch(a.ts) - toEpoch(b.ts));
  const byHost = new Map<string, Event[]>();
  const firstPivotInto = new Map<string, Event>();
  for (const e of sorted) {
    if (!e.hostId) continue;
    const list = byHost.get(e.hostId) ?? [];
    list.push(e);
    byHost.set(e.hostId, list);
    if (e.srcHostId && e.srcHostId !== e.hostId && !firstPivotInto.has(e.hostId))
      firstPivotInto.set(e.hostId, e);
  }
  const out: ReplayBranch[] = [];
  for (const hostId of byHost.keys()) {
    const ids = new Set<string>(byHost.get(hostId)!.map((e) => e.id));
    // Walk back along first pivots; `seen` stops a cycle (A→B, later B→A).
    const seen = new Set<string>([hostId]);
    let pivot = firstPivotInto.get(hostId);
    while (pivot) {
      ids.add(pivot.id);
      const from = pivot.srcHostId;
      if (seen.has(from)) break;
      seen.add(from);
      const until = toEpoch(pivot.ts);
      for (const e of byHost.get(from) ?? []) if (toEpoch(e.ts) <= until) ids.add(e.id);
      pivot = firstPivotInto.get(from);
    }
    out.push({
      hostId,
      label: hostName(state, hostId),
      eventIds: sorted.filter((e) => ids.has(e.id)).map((e) => e.id),
    });
  }
  return out;
}

/**
 * When each event appears in a playthrough of `durationMs`. The wait before an event grows
 * with the log of the real gap, so seconds apart and hours apart both read as "later" without
 * the long gaps taking over.
 */
export function replaySchedule(events: Event[], durationMs: number): ReplayStep[] {
  const sorted = [...events].sort((a, b) => toEpoch(a.ts) - toEpoch(b.ts));
  if (!sorted.length) return [];
  const weights = sorted.map((e, i) => {
    if (i === 0) return 0;
    const gapS = Math.max(0, (toEpoch(e.ts) - toEpoch(sorted[i - 1]!.ts)) / 1000);
    return 1 + Math.log1p(gapS / 60);
  });
  const total = weights.reduce((a, b) => a + b, 0);
  const lead = Math.min(REPLAY_LEAD_MS, durationMs * 0.1);
  const span = Math.max(0, durationMs * (1 - REPLAY_HOLD) - lead);
  let cum = 0;
  return sorted.map((e, i) => {
    cum += weights[i]!;
    return { eventId: e.id, at: Math.round(lead + (total ? (cum / total) * span : 0)) };
  });
}

/**
 * How fast a replay plays: a fixed time per event (the default, so a long attack chain still
 * reads at a walking pace), or the whole playthrough squeezed into a set length.
 */
export type ReplayPace = { stepMs: number } | { totalMs: number };

export const DEFAULT_REPLAY_STEP_SECONDS = 8;
export const REPLAY_STEP_CHOICES = [3, 5, 8, 12, 20] as const;
export const REPLAY_FIT_CHOICES = [30, 60, 120, 300] as const;

/** The steps of one playthrough at `pace`, and how long it lasts including the final hold. */
export function replayPlan(
  events: Event[],
  pace: ReplayPace,
): { steps: ReplayStep[]; durationMs: number } {
  if ('totalMs' in pace)
    return { steps: replaySchedule(events, pace.totalMs), durationMs: pace.totalMs };
  const sorted = [...events].sort((a, b) => toEpoch(a.ts) - toEpoch(b.ts));
  const step = Math.max(500, pace.stepMs);
  return {
    steps: sorted.map((e, i) => ({ eventId: e.id, at: REPLAY_LEAD_MS + i * step })),
    durationMs: replayLengthMs(sorted.length, pace),
  };
}

/** How long one playthrough of `count` events lasts at `pace`. */
export function replayLengthMs(count: number, pace: ReplayPace): number {
  if ('totalMs' in pace) return pace.totalMs;
  const step = Math.max(500, pace.stepMs);
  // Each event gets its step, then the finished picture holds for one more.
  return REPLAY_LEAD_MS + Math.max(1, count) * step + step;
}

/** How many steps have appeared by `t` ms into the playthrough. */
export function replayRevealed(steps: ReplayStep[], t: number): number {
  let lo = 0;
  let hi = steps.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (steps[mid]!.at <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** What playthrough `n` (0-based) of an auto replay covers: the whole case, then each branch. */
export function autoReplayTarget(n: number, branches: ReplayBranch[]): ReplayBranch | null {
  const k = n % (branches.length + 1);
  return k === 0 ? null : branches[k - 1]!;
}

/**
 * The pace a kiosk replay screen plays at: its seconds per event, its fixed length, or the
 * default. Here rather than with the kiosk schema so only the replay code carries it.
 */
export function kioskReplayPace(screen: {
  replayStepSeconds?: number | undefined;
  replaySeconds?: number | undefined;
}): ReplayPace {
  if (screen.replayStepSeconds) return { stepMs: screen.replayStepSeconds * 1000 };
  if (screen.replaySeconds) return { totalMs: screen.replaySeconds * 1000 };
  return { stepMs: DEFAULT_REPLAY_STEP_SECONDS * 1000 };
}
