/**
 * The archive's `index.html`: the whole case on one static page, for reading in any browser long
 * after Midden is gone. No script, no network: every cross-reference is a link to a place on the
 * page, so the browser's own Back button returns to where the reader was, and pictures load from
 * the archive's own `evidence/` folder.
 *
 * The report part reuses the components behind the Report tab and the PDF, with `ArchiveMode`
 * turning their references into in-page links.
 */
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
  byId,
  CONFIDENCE,
  draftNote,
  fmtParts,
  fmtTs,
  HOST_STATUS,
  hostAgg,
  hostName,
  iocList,
  isInlineImage,
  reportModel,
  SEVERITY,
  TACTIC_BY_ID,
  TACTICS,
  TECHNIQUE_NAME,
  type AttachmentMeta,
  type CaseRef,
  type CaseState,
  type Event,
  type Host,
  type ScanMeta,
} from '@midden/core';
import { ArchiveMode, type ArchiveLinks } from '../views/report/CaseRefLink';
import { printSections } from '../views/report/print/PrintReport';
import { inkOnWhite } from '../views/report/print/ink';
import { tlpColour } from '../views/report/print/tlp';
import type { PrintStyle } from '../views/report/print/printPrefs';
import { humanSize } from '../components/AttachmentDialogs';
import css from './page.css?raw';

export interface PageInput {
  state: CaseState;
  style: PrintStyle;
  exportedBy: string;
  exportedAt: Date;
  /** The last change the archive includes. */
  seq?: number | undefined;
  version: string;
  /** Archive path of each evidence file that was included, by attachment id. */
  evidence: Record<string, string>;
  /** Archive path of each original scan file, by scan id. */
  scans: Record<string, string>;
  /** Whether evidence could be included at all (not in the standalone app). */
  evidenceKept: boolean;
  /** Every file in the archive besides this page, in order. */
  files: string[];
}

const CONF = byId(CONFIDENCE);
const SEV = byId(SEVERITY);
const HS = byId(HOST_STATUS);

/** A relative URL for a path in the archive: each segment encoded, so `#` or `?` in a name is safe. */
export const pathHref = (path: string): string => path.split('/').map(encodeURIComponent).join('/');

const anchor = (prefix: string, id: string): string => `${prefix}-${encodeURIComponent(id)}`;
export const eventAnchor = (id: string): string => anchor('event', id);
export const hostAnchor = (id: string): string => anchor('host', id);
export const fileAnchor = (id: string): string => anchor('file', id);
export const scanAnchor = (id: string): string => anchor('scan', id);
export const tacticAnchor = (id: string): string => anchor('tactic', id);
export const reportAnchor = (key: string): string => anchor('report', key);

const utcTime = (iso: string): string => {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const p = fmtParts(t, 0);
  return `${p.date} ${p.time} UTC`;
};
const utcEpoch = (ep: number): string => {
  const p = fmtParts(ep, 0);
  return `${p.date} ${p.time} UTC`;
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  if (children === '' || children === null || children === undefined || children === false)
    return null;
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

function PartHead({ id, title, count }: { id: string; title: string; count?: number }) {
  return (
    <h2 id={id} className="a-part-title">
      {title}
      {count !== undefined && <span className="a-count">{count.toLocaleString('en')}</span>}
      <a className="a-up" href="#contents">
        Contents
      </a>
    </h2>
  );
}

function ArchivePage({ input }: { input: PageInput }) {
  const { state } = input;
  const c = state.case;
  const m = reportModel(state);
  const events = m.events;
  const hosts = Object.values(state.hosts).sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  const iocs = iocList(events);
  const iocN = new Map(iocs.map(([k], i) => [k, i + 1]));
  const iocAnchor = (value: string): string | null => {
    const n = iocN.get(value.trim().toLowerCase());
    return n ? `ioc-${n}` : null;
  };
  const files = Object.values(state.attachments).sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
  const scans = Object.values(state.scans).sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt));

  const href = (ref: CaseRef): string | null => {
    switch (ref.kind) {
      case 'host':
        return state.hosts[ref.id] ? `#${hostAnchor(ref.id)}` : null;
      case 'event':
        return state.events[ref.id] ? `#${eventAnchor(ref.id)}` : null;
      case 'ioc': {
        const a = iocAnchor(ref.id);
        return a ? `#${a}` : null;
      }
      case 'attachment':
        return state.attachments[ref.id] ? `#${fileAnchor(ref.id)}` : null;
    }
  };
  const links: ArchiveLinks = {
    state,
    href,
    file: (att) => (input.evidence[att.id] ? pathHref(input.evidence[att.id]!) : null),
    fileHref: (att) => `#${fileAnchor(att.id)}`,
  };
  const link = (ref: CaseRef, children: ReactNode): ReactNode => {
    const h = href(ref);
    return h ? <a href={h}>{children}</a> : children;
  };
  const hostLink = (id: string): ReactNode =>
    id ? link({ kind: 'host', id }, hostName(state, id)) : '';
  const eventLabel = (e: Event): string => e.activity || e.indicator || e.cmd || 'Event';
  const eventLink = (e: Event): ReactNode => (
    <a href={`#${eventAnchor(e.id)}`}>
      <code>{fmtTs(e, 'utc')}</code> {eventLabel(e)}
    </a>
  );

  const report = printSections(
    state,
    'utc',
    input.style === 'paper' ? inkOnWhite : undefined,
    link,
  );
  const printed = new Set(report.map((s) => s.key));
  const filesOn = (kind: AttachmentMeta['target']['kind'], id: string): AttachmentMeta[] =>
    files.filter((f) => f.target.kind === kind && f.target.id === id);

  const target = (f: AttachmentMeta): ReactNode => {
    const t = f.target;
    if (t.kind === 'event') {
      const e = state.events[t.id];
      return e ? <>Event: {eventLink(e)}</> : 'An event no longer in the case';
    }
    if (t.kind === 'host')
      return state.hosts[t.id] ? <>Host: {hostLink(t.id)}</> : 'A host no longer in the case';
    const title =
      t.id === 'summary'
        ? 'Summary'
        : state.report.sections[t.id]?.title.trim() || 'a report section';
    return printed.has(t.id) ? (
      <>
        Report: <a href={`#${reportAnchor(t.id)}`}>{title}</a>
      </>
    ) : (
      `Report: ${title}`
    );
  };
  const fileList = (list: AttachmentMeta[]): ReactNode =>
    list.length > 0 && (
      <ul className="a-inline-list">
        {list.map((f) => (
          <li key={f.id}>
            <a href={`#${fileAnchor(f.id)}`}>{f.name}</a>
            {f.dangerous && <span className="a-badge danger">dangerous</span>}
          </li>
        ))}
      </ul>
    );

  const tlp = tlpColour(c.classification);
  const exported = utcEpoch(input.exportedAt.getTime());
  const byTactic = TACTICS.map((t) => ({
    tactic: t,
    techniques: groupBy(
      events.filter((e) => e.tactic === t.id),
      (e) => e.technique,
    ),
  })).filter((g) => g.techniques.size > 0);
  const noTactic = events.filter((e) => e.technique && !TACTIC_BY_ID[e.tactic]);
  const techniqueCount = new Set(events.map((e) => e.technique).filter(Boolean)).size;

  return (
    <ArchiveMode.Provider value={links}>
      {c.classification.trim() && (
        <div
          className={'a-banner' + (tlp ? ' tlp' : '')}
          style={tlp ? { color: tlp } : undefined}
          data-testid="a-banner"
        >
          {c.classification.trim()}
        </div>
      )}
      <main className="a-page">
        <header className="a-cover" id="top">
          <p className="a-kicker">Case archive</p>
          <h1>{c.name || 'Untitled investigation'}</h1>
          {c.number && <p className="a-number">{c.number}</p>}
          <dl className="a-meta">
            <Field label="Lead analyst">{c.analyst}</Field>
            <Field label="Classification">{c.classification}</Field>
            <Field label="Opened">{c.created && utcTime(c.created)}</Field>
            <Field label="Exported">
              {exported} by {input.exportedBy}
            </Field>
            <Field label="Snapshot">
              {input.seq !== undefined
                ? `The case as it stood after change #${input.seq}`
                : 'The case as it stood when exported'}
            </Field>
            <Field label="Made with">Midden {input.version}</Field>
          </dl>
        </header>

        <nav className="a-contents" id="contents" aria-label="Contents">
          <h2>Contents</h2>
          <div className="a-contents-cols">
            <div>
              <h3>Report</h3>
              {report.length ? (
                <ol>
                  {report.map((s) => (
                    <li key={s.key}>
                      <a href={`#${reportAnchor(s.key)}`}>{s.title}</a>
                      {s.draft && <span className="a-badge draft">draft</span>}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="a-dim">The report is empty.</p>
              )}
            </div>
            <div>
              <h3>Case record</h3>
              <ul>
                <li>
                  <a href="#events">All events</a> <span className="a-dim">{events.length}</span>
                </li>
                <li>
                  <a href="#hosts">All hosts</a> <span className="a-dim">{hosts.length}</span>
                </li>
                <li>
                  <a href="#indicators">Indicators</a> <span className="a-dim">{iocs.length}</span>
                </li>
                <li>
                  <a href="#attack">ATT&amp;CK techniques</a>{' '}
                  <span className="a-dim">{techniqueCount}</span>
                </li>
                <li>
                  <a href="#evidence">Evidence</a> <span className="a-dim">{files.length}</span>
                </li>
                <li>
                  <a href="#scans">Scans</a> <span className="a-dim">{scans.length}</span>
                </li>
                <li>
                  <a href="#files">Files in this archive</a>
                </li>
              </ul>
            </div>
          </div>
        </nav>

        {report.map((s, i) => (
          <section
            key={s.key}
            id={reportAnchor(s.key)}
            className="a-report-section report"
            data-report-section={s.key}
          >
            <h2>
              <span className="a-n">{i + 1}.</span> {s.title}
              <a className="a-up" href="#contents">
                Contents
              </a>
            </h2>
            {s.draft && <p className="a-draft-note">{draftNote(s.draft)}</p>}
            <div className="a-report-body">{s.body}</div>
          </section>
        ))}

        <section className="a-part" aria-labelledby="events">
          <PartHead id="events" title="All events" count={events.length} />
          <p className="a-dim">
            Oldest first. Times are UTC, with the source system&rsquo;s own time where it differs.
          </p>
          {events.map((e) => (
            <EventCard
              key={e.id}
              e={e}
              hostLink={hostLink}
              iocHref={iocAnchor}
              files={fileList(filesOn('event', e.id))}
            />
          ))}
          {!events.length && <p className="a-dim">No events.</p>}
        </section>

        <section className="a-part" aria-labelledby="hosts">
          <PartHead id="hosts" title="All hosts" count={hosts.length} />
          {hosts.map((h) => (
            <HostCard
              key={h.id}
              h={h}
              state={state}
              events={events}
              eventLink={eventLink}
              hostLink={hostLink}
              files={fileList(filesOn('host', h.id))}
            />
          ))}
          {!hosts.length && <p className="a-dim">No hosts.</p>}
        </section>

        <section className="a-part" aria-labelledby="indicators">
          <PartHead id="indicators" title="Indicators" count={iocs.length} />
          {iocs.length ? (
            <table className="a-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Indicator</th>
                  <th>Type</th>
                  <th>Seen</th>
                  <th>Hosts</th>
                </tr>
              </thead>
              <tbody>
                {iocs.map(([k, g], i) => {
                  const hs = [...new Set(g.events.map((e) => e.hostId).filter(Boolean))];
                  return (
                    <tr key={k} id={`ioc-${i + 1}`} className="a-target">
                      <td className="a-dim">{i + 1}</td>
                      <td>
                        <code className="a-wrap">{g.value}</code>
                      </td>
                      <td>{g.type || '—'}</td>
                      <td>
                        <ul className="a-plain">
                          {g.events.map((e) => (
                            <li key={e.id}>{eventLink(e)}</li>
                          ))}
                        </ul>
                      </td>
                      <td>
                        {hs.map((id, j) => (
                          <span key={id}>
                            {j > 0 && ', '}
                            {hostLink(id)}
                          </span>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="a-dim">No indicators.</p>
          )}
        </section>

        <section className="a-part" aria-labelledby="attack">
          <PartHead id="attack" title="ATT&CK techniques" count={techniqueCount} />
          {byTactic.map(({ tactic, techniques }) => (
            <div key={tactic.id} id={tacticAnchor(tactic.id)} className="a-tactic a-target">
              <h3>
                {tactic.name} <span className="a-dim">{tactic.id}</span>
              </h3>
              <TechniqueList techniques={techniques} eventLink={eventLink} />
            </div>
          ))}
          {noTactic.length > 0 && (
            <div className="a-tactic">
              <h3>No tactic recorded</h3>
              <TechniqueList
                techniques={groupBy(noTactic, (e) => e.technique)}
                eventLink={eventLink}
              />
            </div>
          )}
          {!byTactic.length && !noTactic.length && (
            <p className="a-dim">No events have an ATT&amp;CK tactic or technique.</p>
          )}
        </section>

        <section className="a-part" aria-labelledby="evidence">
          <PartHead id="evidence" title="Evidence" count={files.length} />
          {!input.evidenceKept && files.length > 0 && (
            <p className="a-dim">
              This archive came from the standalone app, which keeps no evidence files. Their names
              and hashes are listed so they can be matched with copies kept elsewhere.
            </p>
          )}
          {files.map((f) => (
            <FileCard
              key={f.id}
              f={f}
              path={input.evidence[f.id]}
              kept={input.evidenceKept}
              target={target(f)}
            />
          ))}
          {!files.length && <p className="a-dim">No evidence files.</p>}
        </section>

        <section className="a-part" aria-labelledby="scans">
          <PartHead id="scans" title="Scans" count={scans.length} />
          {scans.map((s) => (
            <ScanCard key={s.id} s={s} path={input.scans[s.id]} />
          ))}
          {!scans.length && <p className="a-dim">No scans.</p>}
        </section>

        <section className="a-part" aria-labelledby="files">
          <PartHead id="files" title="Files in this archive" />
          <p className="a-dim">
            <code>SHA256SUMS</code> has a checksum for each of these, and <code>README.txt</code>{' '}
            says what they are.
          </p>
          <ul className="a-files">
            {input.files.map((p) => (
              <li key={p}>
                <a href={pathHref(p)}>{p}</a>
              </li>
            ))}
          </ul>
        </section>

        <footer className="a-foot">
          Exported from Midden {input.version} on {exported} by {input.exportedBy}. This page has no
          scripts and needs nothing but the files next to it.
        </footer>
      </main>
    </ArchiveMode.Provider>
  );
}

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    out.set(k, [...(out.get(k) ?? []), it]);
  }
  return out;
}

function TechniqueList({
  techniques,
  eventLink,
}: {
  techniques: Map<string, Event[]>;
  eventLink: (e: Event) => ReactNode;
}) {
  return (
    <ul className="a-techniques">
      {[...techniques.entries()]
        .sort(([a], [b]) => (a || '~').localeCompare(b || '~'))
        .map(([id, evs]) => (
          <li key={id || 'none'}>
            {id ? (
              <>
                <code>{id}</code> {TECHNIQUE_NAME[id] ?? ''}
              </>
            ) : (
              <span className="a-dim">No technique recorded</span>
            )}
            <ul className="a-plain">
              {evs.map((e) => (
                <li key={e.id}>{eventLink(e)}</li>
              ))}
            </ul>
          </li>
        ))}
    </ul>
  );
}

function EventCard({
  e,
  hostLink,
  iocHref,
  files,
}: {
  e: Event;
  hostLink: (id: string) => ReactNode;
  iocHref: (value: string) => string | null;
  files: ReactNode;
}) {
  const sev = SEV[e.sev];
  const tactic = TACTIC_BY_ID[e.tactic];
  const ioc = e.indicator ? iocHref(e.indicator) : null;
  const safeLink = /^https?:\/\//i.test(e.link.trim()) ? e.link.trim() : '';
  return (
    <article id={eventAnchor(e.id)} className="a-card a-event a-target" data-sev={e.sev}>
      <header>
        <code className="a-when">{fmtTs(e, 'utc', true)}</code>
        {sev && <span className={`a-badge sev-${e.sev}`}>{sev.label}</span>}
        {e.key && <span className="a-badge key">Key event</span>}
        <h3>{e.activity || e.indicator || 'Event'}</h3>
      </header>
      <dl className="a-fields">
        <Field label="Source time">{e.off !== 0 && fmtTs(e, 'source', true)}</Field>
        <Field label="Host">{e.hostId && hostLink(e.hostId)}</Field>
        <Field label="From host">{e.srcHostId && <>← {hostLink(e.srcHostId)}</>}</Field>
        <Field label="Account">{e.user}</Field>
        <Field label="Privilege">{e.priv}</Field>
        <Field label="Tactic">
          {tactic && <a href={`#${tacticAnchor(tactic.id)}`}>{tactic.name}</a>}
        </Field>
        <Field label="Technique">
          {e.technique && (
            <>
              <code>{e.technique}</code> {TECHNIQUE_NAME[e.technique] ?? ''}
            </>
          )}
        </Field>
        <Field label="Indicator">
          {e.indicator && (
            <>
              {ioc ? (
                <a href={`#${ioc}`}>
                  <code className="a-wrap">{e.indicator}</code>
                </a>
              ) : (
                <code className="a-wrap">{e.indicator}</code>
              )}
              {e.itype && <span className="a-dim"> {e.itype}</span>}
            </>
          )}
        </Field>
        <Field label="Command">{e.cmd && <pre className="a-pre">{e.cmd}</pre>}</Field>
        <Field label="Confidence">{CONF[e.conf]?.label}</Field>
        <Field label="Data source">{e.source}</Field>
        <Field label="Link">
          {safeLink ? (
            <a href={safeLink} rel="noopener noreferrer" className="a-wrap">
              {safeLink}
            </a>
          ) : (
            e.link
          )}
        </Field>
        <Field label="Evidence">{e.evidence && <span className="a-text">{e.evidence}</span>}</Field>
        <Field label="Tags">{e.tags.join(', ')}</Field>
        <Field label="Notes">{e.notes && <span className="a-text">{e.notes}</span>}</Field>
        <Field label="Files">{files}</Field>
      </dl>
      <p className="a-id">{e.id}</p>
    </article>
  );
}

function HostCard({
  h,
  state,
  events,
  eventLink,
  hostLink,
  files,
}: {
  h: Host;
  state: CaseState;
  events: Event[];
  eventLink: (e: Event) => ReactNode;
  hostLink: (id: string) => ReactNode;
  files: ReactNode;
}) {
  const st = HS[h.status] ?? HS.unknown!;
  const agg = hostAgg(state, h.id, events);
  const on = events.filter((e) => e.hostId === h.id);
  const from = events.filter((e) => e.srcHostId === h.id && e.hostId !== h.id);
  return (
    <article id={hostAnchor(h.id)} className="a-card a-target" data-status={h.status}>
      <header>
        <h3>{h.name || 'Unnamed host'}</h3>
        <span className={`a-badge status-${h.status}`}>{st.label}</span>
      </header>
      <dl className="a-fields">
        <Field label="Address">{h.ip}</Field>
        <Field label="Operating system">{h.os}</Field>
        <Field label="Function">{h.role}</Field>
        <Field label="Zone">{h.zone}</Field>
        <Field label="Criticality">{h.crit}</Field>
        <Field label="Owner">{h.owner}</Field>
        <Field label="Tags">{h.tags.join(', ')}</Field>
        <Field label="First seen">{agg.first !== null && utcEpoch(agg.first)}</Field>
        <Field label="Last seen">{agg.last !== null && utcEpoch(agg.last)}</Field>
        <Field label="Notes">{h.notes && <span className="a-text">{h.notes}</span>}</Field>
        <Field label="Files">{files}</Field>
      </dl>
      <h4>
        Events on this host <span className="a-dim">{on.length}</span>
      </h4>
      {on.length ? (
        <ul className="a-plain">
          {on.map((e) => (
            <li key={e.id}>{eventLink(e)}</li>
          ))}
        </ul>
      ) : (
        <p className="a-dim">None.</p>
      )}
      {from.length > 0 && (
        <>
          <h4>
            Moves from this host <span className="a-dim">{from.length}</span>
          </h4>
          <ul className="a-plain">
            {from.map((e) => (
              <li key={e.id}>
                {eventLink(e)} → {hostLink(e.hostId)}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="a-id">{h.id}</p>
    </article>
  );
}

function FileCard({
  f,
  path,
  kept,
  target,
}: {
  f: AttachmentMeta;
  path: string | undefined;
  kept: boolean;
  target: ReactNode;
}) {
  const href = path ? pathHref(path) : null;
  return (
    <article id={fileAnchor(f.id)} className={'a-card a-target' + (f.dangerous ? ' a-danger' : '')}>
      <header>
        <h3>{href ? <a href={href}>{f.name}</a> : f.name}</h3>
        {f.dangerous && <span className="a-badge danger">Dangerous</span>}
      </header>
      {f.dangerous && (
        <p className="a-danger-note">
          {href ? (
            <>
              Flagged as dangerous. The file is inside a zip with the password <code>infected</code>{' '}
              so nothing opens it by accident. Open it only somewhere meant for it.
            </>
          ) : kept ? (
            'Flagged as dangerous, and not included in this archive.'
          ) : (
            'Flagged as dangerous.'
          )}
        </p>
      )}
      {!f.dangerous && !href && kept && <p className="a-dim">Not included in this archive.</p>}
      {href && isInlineImage(f) && (
        <a href={href} className="a-preview">
          <img src={href} alt={f.name} />
        </a>
      )}
      <dl className="a-fields">
        <Field label="Attached to">{target}</Field>
        <Field label="Note">{f.note && <span className="a-text">{f.note}</span>}</Field>
        <Field label="Size">{humanSize(f.size)}</Field>
        <Field label="Type">{f.mime}</Field>
        <Field label="SHA-256">
          <code className="a-hash">{f.sha256}</code>
        </Field>
        <Field label="MD5">{f.md5 && <code className="a-hash">{f.md5}</code>}</Field>
        <Field label="Uploaded">
          {utcTime(f.createdAt)}
          {f.uploadedByName && ` by ${f.uploadedByName}`}
        </Field>
        <Field label="In this archive">{path && <a href={href!}>{path}</a>}</Field>
      </dl>
    </article>
  );
}

function ScanCard({ s, path }: { s: ScanMeta; path: string | undefined }) {
  return (
    <article id={scanAnchor(s.id)} className="a-card a-target">
      <header>
        <h3>{s.name || 'Scan'}</h3>
        <span className="a-badge">{s.phase}</span>
        {s.status !== 'ready' && <span className="a-badge danger">{s.status}</span>}
      </header>
      <dl className="a-fields">
        <Field label="Command">{s.args && <pre className="a-pre">{s.args}</pre>}</Field>
        <Field label="nmap">{s.nmapVersion}</Field>
        <Field label="Started">{s.startedAt}</Field>
        <Field label="Finished">{s.finishedAt}</Field>
        <Field label="Hosts">
          {s.hostsUp.toLocaleString('en')} up, {s.hostsDown.toLocaleString('en')} down, of{' '}
          {s.hostsTotal.toLocaleString('en')}
        </Field>
        <Field label="Uploaded">{utcTime(s.uploadedAt)}</Field>
        <Field label="Error">{s.error}</Field>
        <Field label="SHA-256">
          <code className="a-hash">{s.rawSha256}</code>
        </Field>
        <Field label="In this archive">
          {path ? (
            <a href={pathHref(path)}>{path}</a>
          ) : (
            'The original file wasn’t kept; the parsed hosts are in case.json.'
          )}
        </Field>
      </dl>
    </article>
  );
}

const esc = (s: string): string =>
  s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

/**
 * Static HTML from the React already in the app, rather than react-dom/server, which would add
 * about 200 KB (and to the standalone file, which inlines everything). It renders into a
 * document that has no window, so nothing in it runs or loads: the archive's relative image
 * paths are never fetched against the app's own address.
 */
function renderStatic(node: ReactNode): string {
  const doc = document.implementation.createHTMLDocument('');
  const host = doc.createElement('div');
  const root = createRoot(host);
  try {
    flushSync(() => root.render(node));
    return host.innerHTML;
  } finally {
    root.unmount();
  }
}

/** The finished `index.html`. */
export function renderPage(input: PageInput): string {
  const c = input.state.case;
  const title = [c.number, c.name || 'Untitled investigation'].filter(Boolean).join(' ');
  const body = renderStatic(<ArchivePage input={input} />);
  return `<!doctype html>
<html lang="en" data-style="${input.style}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Midden ${esc(input.version)}">
<title>${esc(title)}</title>
<style>
${css}
@page { margin: 16mm 14mm; background: ${input.style === 'cyber' ? '#06080e' : '#ffffff'}; }
</style>
</head>
<body>
${body}
</body>
</html>
`;
}
