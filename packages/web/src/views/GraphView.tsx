import { lazy, Suspense, useMemo, useState } from 'react';
import {
  byId,
  CONFIDENCE,
  hostLabel,
  hostName,
  layoutBranchGraph,
  SEVERITY,
  TACTIC_BY_ID,
  techLabel,
  fmtTime,
  fmtTs,
  tzLabel,
} from '@midden/core';
import { useCaseStore } from '../store/useCaseStore';
import { useUiStore } from '../store/useUiStore';
import { useFilteredEvents, useSelectedEvent } from '../lib/selectors';
import { loadDemo } from '../lib/caseActions';
import { trunc } from '../lib/format';
import { EmptyState } from './EmptyState';
import { BranchGraphSvg } from './BranchGraphSvg';
import { Tag } from '../components/cells';
import { HostOrderControls } from '../components/HostOrderControls';
import { useHostViewPrefs } from '../lib/hostViewPrefs';

// The replay loads only when someone presses Replay.
const ReplayView = lazy(() => import('../replay/ReplayView'));

const CONF = byId(CONFIDENCE);
const SEV = byId(SEVERITY);

export function GraphView() {
  const state = useCaseStore((s) => s.state);
  const events = useFilteredEvents();
  const { tz, gmode, setGmode, laneAll, setLaneAll, sel, select, openModal, clearFilters } =
    useUiStore();
  const total = Object.keys(state.events).length;
  const { sort, group } = useHostViewPrefs((s) => s.graph);
  const bits = useHostViewPrefs((s) => s.bits);
  const [replay, setReplay] = useState(false);
  const layout = useMemo(
    () =>
      layoutBranchGraph(
        state,
        events,
        { mode: gmode, tz, laneAll, selectedId: sel, order: { sort, group, bits } },
        (e) => TACTIC_BY_ID[e.tactic]?.color ?? null,
      ),
    [state, events, gmode, tz, laneAll, sel, sort, group, bits],
  );

  const bar = (
    <div className="toolbar" style={{ padding: '12px 14px 0', marginBottom: 8 }}>
      <button className="btn pri" onClick={() => openModal({ kind: 'event', id: null })}>
        + Add event
      </button>
      <div className="seg">
        <button className={gmode === 'seq' ? 'on' : ''} onClick={() => setGmode('seq')}>
          Sequence
        </button>
        <button className={gmode === 'time' ? 'on' : ''} onClick={() => setGmode('time')}>
          Time-scaled
        </button>
      </div>
      <label className="ck" style={{ marginLeft: 4 }}>
        <input type="checkbox" checked={laneAll} onChange={(e) => setLaneAll(e.target.checked)} />{' '}
        Show every host lane
      </label>
      <HostOrderControls view="graph" sortLabel="Order lanes" />
      <button
        className="btn"
        onClick={() => setReplay(true)}
        disabled={!events.length}
        title="Draw the graph event by event"
        data-testid="graph-replay"
      >
        ▶ Replay
      </button>
      <span className="sp" />
      <span style={{ color: 'var(--dim)', fontSize: 10, letterSpacing: '.14em' }}>
        {events.length} EVENTS · {tzLabel(tz)}
      </span>
    </div>
  );

  if (!events.length) {
    return (
      <>
        {bar}
        {total ? (
          <EmptyState
            title="Nothing matches these filters"
            body={`All ${total} events are filtered out. Widen the filters to bring the graph back.`}
          >
            <button className="btn pri" onClick={clearFilters}>
              Clear filters
            </button>
          </EmptyState>
        ) : (
          <div className="empty" style={{ minHeight: '62vh' }}>
            <b>No investigation loaded</b>
            <p>
              Events assemble here as one lane per host, ordered by when the attacker first reached
              each system, with a branch drawn wherever activity pivoted from one host to another.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button className="btn pri" onClick={() => openModal({ kind: 'event', id: null })}>
                Add first event
              </button>
              <button className="btn" onClick={() => openModal({ kind: 'host', id: null })}>
                Add a host
              </button>
              <button className="btn ghost" onClick={loadDemo} data-testid="load-demo">
                Load example case
              </button>
            </div>
            <p style={{ color: 'var(--dimmer)' }}>
              The example walks a phishing-to-ransomware intrusion across five hosts — a quick way
              to see how the graph, indicators and report fit together.
            </p>
          </div>
        )}
      </>
    );
  }

  if (replay)
    return (
      <Suspense fallback={<div className="empty">Loading the replay…</div>}>
        <ReplayView
          state={state}
          events={events}
          tz={tz}
          mode="app"
          scope="case"
          order={{ sort, group, bits }}
          onClose={() => setReplay(false)}
        />
      </Suspense>
    );

  const used = new Set(events.map((e) => e.tactic).filter(Boolean));
  const { rowsY, width, height } = layout;

  return (
    <>
      {bar}
      <div style={{ minWidth: width + 560 }}>
        <BranchGraphSvg state={state} layout={layout} tz={tz} onSelect={select}>
          <div className="rows" style={{ marginLeft: width, height, minWidth: 520 }}>
            {events.map((e, i) => {
              const t = TACTIC_BY_ID[e.tactic];
              return (
                <div
                  key={e.id}
                  className={'grow' + (sel === e.id ? ' sel' : '')}
                  style={{ top: rowsY[i]! - 17 }}
                  onClick={() => select(e.id)}
                  onDoubleClick={() => openModal({ kind: 'event', id: e.id })}
                  data-testid="graph-row"
                >
                  <span className="gt">{fmtTime(e, tz)}</span>
                  {t && (
                    <span className="badge" style={{ color: t.color, fontSize: 9 }}>
                      {t.short}
                    </span>
                  )}
                  <span className="ga">{e.activity || e.indicator || '(no description)'}</span>
                  {e.user && <span className="gu">{trunc(e.user, 26)}</span>}
                  {e.indicator && e.activity && <span className="gi">{e.indicator}</span>}
                  {e.link && (
                    <a
                      className="src"
                      href={e.link}
                      target="_blank"
                      rel="noopener"
                      title="Open source record"
                      onClick={(ev) => ev.stopPropagation()}
                    >
                      ↗
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        </BranchGraphSvg>
      </div>
      <Inspector />
      <div className="legend">
        {[...used].map((id) => (
          <span key={id} className="li">
            <i
              style={{
                width: 9,
                height: 9,
                background: TACTIC_BY_ID[id]?.color,
                display: 'block',
                transform: 'rotate(45deg)',
              }}
            />
            {TACTIC_BY_ID[id]?.name}
          </span>
        ))}
        <span className="li" style={{ color: 'var(--mg)' }}>
          <svg width="26" height="8">
            <line
              x1="0"
              y1="4"
              x2="26"
              y2="4"
              stroke="#ff2e88"
              strokeWidth="1.5"
              strokeDasharray="5 3"
            />
          </svg>
          Pivot between hosts
        </span>
        <span className="li" style={{ color: 'var(--am)' }}>
          ◌ Key event
        </span>
      </div>
    </>
  );
}

function Inspector() {
  const e = useSelectedEvent();
  const state = useCaseStore((s) => s.state);
  const { tz, select, openModal } = useUiStore();
  if (!e) return null;
  const t = TACTIC_BY_ID[e.tactic];
  const c = CONF[e.conf];
  const s = SEV[e.sev];
  return (
    <div className="inspector" data-testid="inspector">
      <div className="ihead">
        {t && (
          <span className="tac" style={{ color: t.color }}>
            <i style={{ background: t.color }} />
            {t.short}
          </span>
        )}
        <b>{e.activity || e.indicator || 'Event'}</b>
        <span className="sp" />
        <span style={{ color: c?.color ?? 'var(--dim)', fontSize: 10, letterSpacing: '.1em' }}>
          {c?.label ?? ''}
        </span>
        <button className="btn sm" onClick={() => openModal({ kind: 'event', id: e.id })}>
          Edit
        </button>
        <button className="btn sm ghost" onClick={() => select(e.id)}>
          ✕
        </button>
      </div>
      <dl className="kv">
        <dt>Time</dt>
        <dd>{fmtTs(e, tz, true)}</dd>
        <dt>Host</dt>
        <dd>
          {hostLabel(state, e.hostId)}
          {e.srcHostId && (
            <span style={{ color: 'var(--mg)' }}> ← pivot from {hostName(state, e.srcHostId)}</span>
          )}
        </dd>
        {e.user && (
          <>
            <dt>Account</dt>
            <dd>
              <span className="usr">{e.user}</span>
              {e.priv && <span className="prv"> · {e.priv}</span>}
            </dd>
          </>
        )}
        {e.technique && (
          <>
            <dt>Technique</dt>
            <dd>{techLabel(e)}</dd>
          </>
        )}
        {e.indicator && (
          <>
            <dt>Indicator</dt>
            <dd className="ind">
              {e.itype && <span className="t">{e.itype}</span>}
              {e.indicator}
            </dd>
          </>
        )}
        {e.cmd && (
          <>
            <dt>Command</dt>
            <dd>
              <code className="cmd">{e.cmd}</code>
            </dd>
          </>
        )}
        {e.notes && (
          <>
            <dt>Notes</dt>
            <dd className="wrap">{e.notes}</dd>
          </>
        )}
        {(e.source || e.link) && (
          <>
            <dt>Source</dt>
            <dd>
              {e.source}
              {e.link && (
                <>
                  {' '}
                  <a className="src" href={e.link} target="_blank" rel="noopener">
                    open record ↗
                  </a>
                </>
              )}
            </dd>
          </>
        )}
        {e.evidence && (
          <>
            <dt>Evidence</dt>
            <dd>{e.evidence}</dd>
          </>
        )}
        {s && (
          <>
            <dt>Severity</dt>
            <dd style={{ color: s.color }}>{s.label}</dd>
          </>
        )}
        {e.tags.length > 0 && (
          <>
            <dt>Tags</dt>
            <dd>
              {e.tags.map((x) => (
                <Tag key={x}>{x}</Tag>
              ))}
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}
