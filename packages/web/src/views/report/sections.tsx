/**
 * One renderer per report section. The Markdown writers in `@midden/core` report.ts follow the
 * same keys, so the screen, Print and the .md download agree on what each section holds.
 *
 * Renderers return a title and body rather than a finished <section>, so ReportView can wrap
 * every section in the same frame (editing tools, drag target). A generated section returns
 * null when it has nothing to show, matching the Markdown output. These are plain functions
 * without hooks, called directly.
 */
import type { ReactNode } from 'react';
import {
  attackCoverage,
  byId,
  CONFIDENCE,
  fmtParts,
  fmtTs,
  HOST_STATUS,
  hostAgg,
  hostName,
  humanSpan,
  TACTIC_BY_ID,
  type CaseState,
  type ReportBuiltinKey,
  type ReportModel,
  type ReportSection,
  type CaseRef,
  type TzMode,
  REPORT_BUILTIN_TITLES,
} from '@midden/core';
import { trunc } from '../../lib/format';
import { MarkdownView } from '../../components/MarkdownView';
import { renderCaseRef } from './CaseRefLink';

/** Section titles are h2, so a `#` in written text renders as h3. */
const HEADING_SHIFT = 2;

const CONF = byId(CONFIDENCE);
const HS = byId(HOST_STATUS);

export interface SectionProps {
  state: CaseState;
  m: ReportModel;
  tz: TzMode;
  /**
   * Adjusts a status or tactic colour for the page it lands on. The colours are chosen for
   * the dark screen; on paper they are darkened until they read on white.
   */
  ink?: ((hex: string) => string) | undefined;
  /**
   * Wraps a host, event or indicator in a link to where it's described. Only the case archive
   * sets it; on screen and in print the names stay plain.
   */
  link?: ((ref: CaseRef, children: ReactNode) => ReactNode) | undefined;
}

const asIs = (hex: string): string => hex;
const plain = (_ref: CaseRef, children: ReactNode): ReactNode => children;

export interface SectionContent {
  title: string;
  body: ReactNode;
  /** Nothing written yet: shown with a placeholder on screen, left out of Print. */
  empty?: boolean;
}

export const BUILTIN_TITLES: Readonly<Record<ReportBuiltinKey, string>> = REPORT_BUILTIN_TITLES;

export const writtenTitle = (section: ReportSection): string =>
  section.title.trim() || 'Untitled section';

const utc = (ep: number): string => {
  const p = fmtParts(ep, 0);
  return p.date + ' ' + p.time;
};

function renderSummary({ state }: SectionProps): SectionContent {
  const text = state.case.summary.trim();
  return {
    title: BUILTIN_TITLES['summary'],
    empty: !text,
    body: (
      <>
        {text ? (
          <MarkdownView source={text} headingShift={HEADING_SHIFT} renderRef={renderCaseRef} />
        ) : (
          <p className="report-placeholder">
            <i>No summary written yet.</i>
          </p>
        )}
      </>
    ),
  };
}

function renderOverview({ state, m, tz }: SectionProps): SectionContent | null {
  const hostCount = Object.keys(state.hosts).length;
  return {
    title: BUILTIN_TITLES['overview'],
    body: (
      <>
        <ul>
          <li>
            <b>{m.events.length}</b> events recorded across <b>{hostCount}</b> hosts.
          </li>
          {m.first && (
            <li>
              Earliest observed activity <code>{fmtTs(m.first, tz, true)}</code> on{' '}
              <b>{hostName(state, m.first.hostId)}</b>
              {m.first.activity ? ` — ${m.first.activity}` : ''}.
            </li>
          )}
          {m.last && m.spanMs !== null && (
            <li>
              Latest observed activity <code>{fmtTs(m.last, tz, true)}</code>, an observed span of{' '}
              <b>{humanSpan(m.spanMs)}</b>.
            </li>
          )}
          {m.compromised.length > 0 && (
            <li>
              Confirmed compromised:{' '}
              {m.compromised.map((n, i) => (
                <span key={n}>
                  {i > 0 && ', '}
                  <b>{n}</b>
                </span>
              ))}
              .
            </li>
          )}
          <li>
            <b>{Object.keys(m.techniques).length}</b> distinct ATT&CK techniques and{' '}
            <b>{Object.keys(m.iocs).length}</b> unique indicators.
          </li>
        </ul>
      </>
    ),
  };
}

function renderKeyEvents({ state, m, tz, link = plain }: SectionProps): SectionContent | null {
  if (!m.keyEvents.length) return null;
  return {
    title: BUILTIN_TITLES['key-events'],
    body: (
      <>
        <ul>
          {m.keyEvents.map((e) => (
            <li key={e.id}>
              {link({ kind: 'event', id: e.id }, <code>{fmtTs(e, tz)}</code>)} —{' '}
              <b>{link({ kind: 'host', id: e.hostId }, hostName(state, e.hostId))}</b> ·{' '}
              {e.activity || e.indicator || ''}
              {e.technique && <span style={{ color: 'var(--dim)' }}> ({e.technique})</span>}
            </li>
          ))}
        </ul>
      </>
    ),
  };
}

function renderHosts({ state, m, ink = asIs, link = plain }: SectionProps): SectionContent | null {
  const hosts = Object.values(state.hosts);
  if (!hosts.length) return null;
  return {
    title: BUILTIN_TITLES['hosts'],
    body: (
      <>
        <table>
          <thead>
            <tr>
              <th>Host</th>
              <th>Address</th>
              <th>Function</th>
              <th>Status</th>
              <th>Events</th>
              <th>First seen</th>
              <th>Last seen</th>
            </tr>
          </thead>
          <tbody>
            {hosts.map((h) => {
              const a = hostAgg(state, h.id, m.events);
              const st = HS[h.status] ?? HS.unknown;
              return (
                <tr key={h.id}>
                  <td>
                    <b>{link({ kind: 'host', id: h.id }, h.name)}</b>
                  </td>
                  <td>{h.ip || '—'}</td>
                  <td>{h.role || '—'}</td>
                  <td style={{ color: ink(st.color) }}>{st.label}</td>
                  <td>{a.count}</td>
                  <td>{a.first !== null ? utc(a.first) : '—'}</td>
                  <td>{a.last !== null ? utc(a.last) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </>
    ),
  };
}

function renderTimeline({
  state,
  m,
  tz,
  ink = asIs,
  link = plain,
}: SectionProps): SectionContent | null {
  return {
    title: BUILTIN_TITLES['timeline'],
    body: (
      <>
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Host</th>
              <th>Account</th>
              <th>Technique</th>
              <th>Activity</th>
              <th>Confidence</th>
            </tr>
          </thead>
          <tbody>
            {m.events.map((e) => (
              <tr key={e.id}>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {link({ kind: 'event', id: e.id }, fmtTs(e, tz))}
                </td>
                <td>
                  {link({ kind: 'host', id: e.hostId }, hostName(state, e.hostId))}
                  {e.srcHostId && (
                    <>
                      <br />
                      <span style={{ color: 'var(--mg)' }}>
                        ← {link({ kind: 'host', id: e.srcHostId }, hostName(state, e.srcHostId))}
                      </span>
                    </>
                  )}
                </td>
                <td>
                  {e.user || '—'}
                  {e.priv && (
                    <>
                      <br />
                      <span style={{ color: 'var(--rd)' }}>{e.priv}</span>
                    </>
                  )}
                </td>
                <td>
                  {e.technique || '—'}
                  {e.tactic && TACTIC_BY_ID[e.tactic] && (
                    <>
                      <br />
                      <span style={{ color: ink(TACTIC_BY_ID[e.tactic]!.color) }}>
                        {TACTIC_BY_ID[e.tactic]!.name}
                      </span>
                    </>
                  )}
                </td>
                <td>
                  {e.activity || '—'}
                  {e.cmd && (
                    <>
                      <br />
                      <code>{trunc(e.cmd.replace(/\s+/g, ' '), 120)}</code>
                    </>
                  )}
                </td>
                <td>{CONF[e.conf]?.label ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </>
    ),
  };
}

function renderIocs({ state, m, link = plain }: SectionProps): SectionContent | null {
  const keys = Object.keys(m.iocs);
  if (!keys.length) return null;
  return {
    title: BUILTIN_TITLES['iocs'],
    body: (
      <>
        <table>
          <thead>
            <tr>
              <th>Type</th>
              <th>Indicator</th>
              <th>Sightings</th>
              <th>Hosts</th>
            </tr>
          </thead>
          <tbody>
            {keys
              .sort((a, b) => m.iocs[b]!.events.length - m.iocs[a]!.events.length)
              .map((k) => {
                const g = m.iocs[k]!;
                const hs = [...new Set(g.events.map((e) => e.hostId).filter(Boolean))];
                return (
                  <tr key={k}>
                    <td>{g.type || '—'}</td>
                    <td>{link({ kind: 'ioc', id: g.value }, g.value)}</td>
                    <td>{g.events.length}</td>
                    <td>{hs.map((id) => hostName(state, id)).join(', ')}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </>
    ),
  };
}

function renderAttack({ m, ink = asIs }: SectionProps): SectionContent | null {
  const rows = attackCoverage(m);
  if (!rows.length) return null;
  return {
    title: BUILTIN_TITLES['attack'],
    body: (
      <>
        <ul>
          {rows.map(({ tactic, techniques }) => (
            <li key={tactic.id}>
              <b style={{ color: ink(tactic.color) }}>{tactic.name}</b> —{' '}
              {techniques.map(([id, name], i) => (
                <span key={id}>
                  {i > 0 && '; '}
                  <code>{id}</code> {name}
                </span>
              ))}
            </li>
          ))}
        </ul>
      </>
    ),
  };
}

export const BUILTIN_RENDERERS: Record<
  ReportBuiltinKey,
  (p: SectionProps) => SectionContent | null
> = {
  summary: renderSummary,
  overview: renderOverview,
  'key-events': renderKeyEvents,
  hosts: renderHosts,
  timeline: renderTimeline,
  iocs: renderIocs,
  attack: renderAttack,
};

/** An analyst-written section. */
export function renderWritten(section: ReportSection): SectionContent {
  const body = section.body.trim();
  return {
    title: writtenTitle(section),
    empty: !body,
    body: body ? (
      <MarkdownView source={body} headingShift={HEADING_SHIFT} renderRef={renderCaseRef} />
    ) : (
      <p className="report-placeholder">
        <i>Nothing written yet.</i>
      </p>
    ),
  };
}
