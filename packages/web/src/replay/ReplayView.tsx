/**
 * Attack replay: the branch graph drawn event by event. Loaded on demand, from the graph
 * view's Replay button (with controls) and from a kiosk's replay screen (looping by itself).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  autoReplayTarget,
  DEFAULT_REPLAY_STEP_SECONDS,
  fmtTs,
  hostName,
  layoutBranchGraph,
  replayBranches,
  replayPlan,
  replayRevealed,
  TACTIC_BY_ID,
  type CaseState,
  type Event,
  type HostOrder,
  type ReplayPace,
  type ReplayScope,
  type TzMode,
} from '@midden/core';
import { BranchGraphSvg } from '../views/BranchGraphSvg';
import { ZoomBox } from './FitBox';
import { PaceOptions, paceOf, paceValue } from './pace';
import '../kiosk/kiosk.css';

export interface ReplayViewProps {
  state: CaseState;
  /** The events to replay from, oldest first (the graph's filtered events). */
  events: Event[];
  tz: TzMode;
  /** `app` has controls and stops at the end; `kiosk` loops and fits the screen. */
  mode: 'app' | 'kiosk';
  scope: ReplayScope;
  /** The branch to replay when scope is `branch`; the first branch if missing. */
  hostId?: string | undefined;
  /** How fast it plays: seconds per event, or a whole playthrough in a set time. */
  pace?: ReplayPace | undefined;
  /**
   * Remembers where an auto replay got to between visits, so a kiosk that shows the screen
   * for one playthrough at a time still works through every branch.
   */
  runKey?: string | undefined;
  reduceMotion?: boolean | undefined;
  order?: HostOrder | undefined;
  onClose?: (() => void) | undefined;
}

/** Slow enough to read each step of a long attack chain. */
const DEFAULT_PACE: ReplayPace = { stepMs: DEFAULT_REPLAY_STEP_SECONDS * 1000 };

/** Which playthrough each auto replay is on, by `runKey`. Lives as long as the page. */
const autoRuns = new Map<string, number>();

export default function ReplayView(props: ReplayViewProps) {
  const { state, events, tz, mode, reduceMotion, order } = props;
  // In the app the controls choose; on a kiosk its settings do, and can change while it runs.
  const [chosen, setChosen] = useState({
    scope: props.scope,
    hostId: props.hostId,
    pace: props.pace ?? DEFAULT_PACE,
  });
  const scope = mode === 'kiosk' ? props.scope : chosen.scope;
  const hostId = mode === 'kiosk' ? props.hostId : chosen.hostId;
  const pace = mode === 'kiosk' ? (props.pace ?? DEFAULT_PACE) : chosen.pace;
  const { runKey } = props;

  const [run, setRun] = useState(() => (runKey ? (autoRuns.get(runKey) ?? 0) : 0));
  // The next visit starts on the playthrough after this one.
  useEffect(() => {
    if (runKey) autoRuns.set(runKey, run + 1);
  }, [runKey, run]);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true);

  const branches = useMemo(() => replayBranches(state, events), [state, events]);
  const target = useMemo(() => {
    if (scope === 'case') return null;
    if (scope === 'auto') return autoReplayTarget(run, branches);
    return branches.find((b) => b.hostId === hostId) ?? branches[0] ?? null;
  }, [scope, run, branches, hostId]);
  const shownEvents = useMemo(() => {
    if (!target) return events;
    const ids = new Set(target.eventIds);
    return events.filter((e) => ids.has(e.id));
  }, [events, target]);
  const layout = useMemo(
    () =>
      layoutBranchGraph(
        state,
        shownEvents,
        { mode: 'seq', tz, laneAll: false, order },
        (e) => TACTIC_BY_ID[e.tactic]?.color ?? null,
      ),
    [state, shownEvents, tz, order],
  );
  const { steps, durationMs } = useMemo(() => replayPlan(shownEvents, pace), [shownEvents, pace]);

  // Start over whenever what is being replayed changes.
  const key = `${target?.hostId ?? '*'}|${shownEvents.length}|${paceValue(pace)}`;
  const [seenKey, setSeenKey] = useState(key);
  if (seenKey !== key) {
    setSeenKey(key);
    setT(0);
  }

  // The clock. Coarse ticks are plenty for events seconds apart, and cheap on slow screens.
  useEffect(() => {
    if (!playing) return;
    const tick = reduceMotion ? 500 : 100;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const dt = now - last;
      last = now;
      setT((cur) => {
        const next = cur + dt;
        if (next < durationMs) return next;
        if (mode === 'kiosk') {
          setRun((r) => r + 1);
          return 0;
        }
        setPlaying(false);
        return durationMs;
      });
    }, tick);
    return () => clearInterval(id);
  }, [playing, durationMs, mode, reduceMotion]);

  // ↓ jumps to the next event and ↑ back to the one before, then play carries on from
  // there: for stopping on a step to talk it through, or skipping a stretch everyone knows.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('input, select, textarea, [contenteditable="true"]')) return;
      e.preventDefault();
      setT((cur) => {
        const k = replayRevealed(steps, cur);
        if (e.key === 'ArrowDown') return k < steps.length ? steps[k]!.at : cur;
        return k >= 2 ? steps[k - 2]!.at : 0;
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [steps]);

  const n = replayRevealed(steps, t);
  const visible = useMemo(() => new Set(steps.slice(0, n).map((s) => s.eventId)), [steps, n]);
  const currentId = n ? steps[n - 1]!.eventId : null;
  const current = currentId ? state.events[currentId] : null;

  // In the app the graph scrolls: keep the newest event in view.
  const scroller = useRef<HTMLDivElement>(null);
  const headH = layout.groups.length ? 142 : 120;
  useEffect(() => {
    if (mode !== 'app' || !currentId || !scroller.current) return;
    const node = layout.nodes.find((x) => x.event.id === currentId);
    if (!node) return;
    const el = scroller.current;
    const y = headH + node.y;
    if (y < el.scrollTop + 60 || y > el.scrollTop + el.clientHeight - 60)
      el.scrollTo?.({
        top: Math.max(0, y - el.clientHeight / 2),
        behavior: reduceMotion ? 'auto' : 'smooth',
      });
  }, [mode, currentId, layout, headH, reduceMotion]);

  const currentNode = currentId ? layout.nodes.find((x) => x.event.id === currentId) : null;
  // The graph's own padding (see .replay-graph) puts node (0, 0) here.
  const focus = currentNode
    ? { x: 14 + currentNode.x, y: 8 + headH + currentNode.y }
    : { x: (layout.width + 140) / 2, y: 0 };

  const title = target ? `Path to ${target.label}` : 'Whole case';
  const width = layout.width + 140;
  const height = headH + layout.height;
  const graph = (
    <div className="replay-graph" style={{ width, height }}>
      <BranchGraphSvg state={state} layout={layout} tz={tz} visible={visible} current={currentId} />
    </div>
  );

  const caption = (
    <div className="replay-caption" data-testid="replay-caption">
      <div className="replay-scope">
        Attack replay · {title}
        <span>
          {n}/{steps.length}
        </span>
      </div>
      {current ? (
        <div className="replay-now" key={current.id}>
          <span className="rt">{fmtTs(current, tz, true)}</span>
          {TACTIC_BY_ID[current.tactic] && (
            <span className="badge" style={{ color: TACTIC_BY_ID[current.tactic]!.color }}>
              {TACTIC_BY_ID[current.tactic]!.short}
            </span>
          )}
          <span className="rh">
            {current.srcHostId ? `${hostName(state, current.srcHostId)} → ` : ''}
            {hostName(state, current.hostId)}
          </span>
          <b>{current.activity || current.indicator || '(no description)'}</b>
        </div>
      ) : (
        <div className="replay-now dim">Starting…</div>
      )}
      <div className="replay-bar">
        <i style={{ width: `${Math.min(100, (t / durationMs) * 100)}%` }} />
      </div>
    </div>
  );

  if (!events.length)
    return (
      <div className="empty">No events to replay{mode === 'app' ? ' with these filters' : ''}.</div>
    );

  if (mode === 'kiosk')
    return (
      <div className={'replay kiosk-replay' + (reduceMotion ? ' still' : '')} data-testid="replay">
        <div className="kiosk-split">
          <div className="replay-stage">
            <ZoomBox
              width={width}
              height={height}
              focus={focus}
              moveMs={reduceMotion ? 0 : 1400}
              headH={headH + 8}
              head={
                <div className="replay-graph" style={{ width }}>
                  <BranchGraphSvg
                    state={state}
                    layout={layout}
                    tz={tz}
                    visible={visible}
                    headOnly
                  />
                </div>
              }
            >
              {graph}
            </ZoomBox>
          </div>
          {/* The story so far, newest first, so the room can read what the graph is drawing. */}
          <aside className="kiosk-side replay-log">
            {steps
              .slice(Math.max(0, n - 8), n)
              .reverse()
              .map((s) => {
                const e = state.events[s.eventId];
                if (!e) return null;
                const tac = TACTIC_BY_ID[e.tactic];
                return (
                  <div key={s.eventId} className="kiosk-ev replay-in">
                    <span className="rt">
                      {fmtTs(e, tz, true)}
                      {tac && (
                        <span className="badge" style={{ color: tac.color, marginLeft: 8 }}>
                          {tac.short}
                        </span>
                      )}
                    </span>
                    <span className="rh">
                      {e.srcHostId ? `${hostName(state, e.srcHostId)} → ` : ''}
                      {hostName(state, e.hostId)}
                    </span>
                    <b>{e.activity || e.indicator || '(no description)'}</b>
                  </div>
                );
              })}
          </aside>
        </div>
        {caption}
      </div>
    );

  return (
    <div className={'replay app-replay' + (reduceMotion ? ' still' : '')} data-testid="replay">
      <div className="toolbar" style={{ padding: '12px 14px 0', marginBottom: 8 }}>
        <button
          className="btn pri"
          onClick={() => {
            if (!playing && t >= durationMs) setT(0);
            setPlaying(!playing);
          }}
          data-testid="replay-play"
        >
          {playing ? '❚❚ Pause' : t >= durationMs ? '↻ Replay again' : '▶ Play'}
        </button>
        <input
          type="range"
          min={0}
          max={durationMs}
          step={100}
          value={Math.round(t)}
          onChange={(e) => {
            setPlaying(false);
            setT(Number(e.target.value));
          }}
          aria-label="Position in the replay"
          style={{ width: 220 }}
        />
        <select
          value={scope === 'branch' ? `b:${target?.hostId ?? ''}` : scope}
          onChange={(e) => {
            const v = e.target.value;
            if (v.startsWith('b:')) setChosen({ ...chosen, scope: 'branch', hostId: v.slice(2) });
            else setChosen({ ...chosen, scope: v as ReplayScope });
            setRun(0);
            setT(0);
            setPlaying(true);
          }}
          aria-label="What to replay"
        >
          <option value="case">Whole case</option>
          <option value="auto">Auto: whole case, then each branch</option>
          {branches.map((b) => (
            <option key={b.hostId} value={`b:${b.hostId}`}>
              Path to {b.label}
            </option>
          ))}
        </select>
        <select
          value={paceValue(pace)}
          onChange={(e) => setChosen({ ...chosen, pace: paceOf(e.target.value) })}
          aria-label="Replay speed"
          data-testid="replay-pace"
        >
          <PaceOptions />
        </select>
        <span className="sp" />
        {props.onClose && (
          <button className="btn" onClick={props.onClose} data-testid="replay-close">
            ✕ Close replay
          </button>
        )}
      </div>
      {caption}
      <div className="replay-scroll" ref={scroller}>
        {graph}
      </div>
    </div>
  );
}
