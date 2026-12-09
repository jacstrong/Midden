/** Choosing how fast an attack replay plays, shared by the graph's replay and the kiosk editor. */
import {
  DEFAULT_REPLAY_STEP_SECONDS,
  REPLAY_FIT_CHOICES,
  REPLAY_STEP_CHOICES,
  type ReplayPace,
} from '@midden/core';

export const paceValue = (p: ReplayPace): string =>
  'stepMs' in p ? `s:${p.stepMs / 1000}` : `t:${p.totalMs / 1000}`;
export const paceOf = (v: string): ReplayPace =>
  v.startsWith('t:')
    ? { totalMs: Number(v.slice(2)) * 1000 }
    : { stepMs: Number(v.slice(2)) * 1000 };
const fmtSecs = (s: number): string => (s < 60 ? `${s} s` : `${s / 60} min`);

/** The choices for a replay's pace, for the app's control and the kiosk editor. */
export function PaceOptions() {
  return (
    <>
      <optgroup label="Per event">
        {REPLAY_STEP_CHOICES.map((s) => (
          <option key={s} value={`s:${s}`}>
            {s} s per event{s === DEFAULT_REPLAY_STEP_SECONDS ? ' (default)' : ''}
          </option>
        ))}
      </optgroup>
      <optgroup label="Whole replay in">
        {REPLAY_FIT_CHOICES.map((s) => (
          <option key={s} value={`t:${s}`}>
            All in {fmtSecs(s)}
          </option>
        ))}
      </optgroup>
    </>
  );
}
