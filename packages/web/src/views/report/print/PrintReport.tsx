/**
 * The report as printed: a cover, a contents list and the visible sections, with none of the
 * editing controls. It lives in its own root next to the app (see `PrintRoot`), because the
 * app is a one-screen layout that would otherwise print only its first screen.
 */
import { useState } from 'react';
import {
  browserOffset,
  draftNote,
  fmtParts,
  offsetLabel,
  reportModel,
  resolveLayout,
  type CaseState,
  type ReportDraft,
} from '@midden/core';
import { useCaseStore } from '../../../store/useCaseStore';
import { useUiStore } from '../../../store/useUiStore';
import {
  BUILTIN_RENDERERS,
  renderWritten,
  type SectionContent,
  type SectionProps,
} from '../sections';
import { tlpColour } from './tlp';
import { inkOnWhite } from './ink';
import { useActivePrintStyle, usePrintPrefs } from './printPrefs';

export interface PrintSection {
  key: string;
  title: string;
  body: SectionContent['body'];
  /** Set when the text is an agent draft nobody has accepted. */
  draft?: ReportDraft | undefined;
}

/** The sections a reader gets: in layout order, without hidden or unwritten ones. */
export function printSections(
  state: CaseState,
  tz: SectionProps['tz'],
  ink?: SectionProps['ink'],
  link?: SectionProps['link'],
): PrintSection[] {
  const props: SectionProps = { state, m: reportModel(state), tz, ink, link };
  const out: PrintSection[] = [];
  for (const item of resolveLayout(state)) {
    if (item.hidden) continue;
    const content =
      item.kind === 'written' ? renderWritten(item.section) : BUILTIN_RENDERERS[item.key](props);
    if (!content || content.empty) continue;
    const draft =
      item.kind === 'written' || item.key === 'summary'
        ? state.report.drafts?.[item.key]
        : undefined;
    out.push({ key: item.key, title: content.title, body: content.body, draft });
  }
  return out;
}

export const printAnchor = (key: string): string => `print-${key}`;

export function PrintReport() {
  const state = useCaseStore((s) => s.state);
  const tz = useUiStore((s) => s.tz);
  const paper = useActivePrintStyle() === 'paper';
  // The dialog's print stamps its own time; otherwise, when the copy was made.
  const [mounted] = useState(() => Date.now());
  const now = usePrintPrefs((s) => s.job?.at) ?? mounted;
  const c = state.case;
  const sections = printSections(state, tz, paper ? inkOnWhite : undefined);
  const off = tz === 'local' ? browserOffset() : 0;
  const gen = fmtParts(now, off);
  const zone = tz === 'local' ? offsetLabel(off) : 'UTC';
  const tlp = tlpColour(c.classification);

  return (
    <div className="report print-report">
      <section className="print-cover" data-testid="print-cover">
        <p className="print-kicker">Incident report</p>
        <h1>{c.name || 'Untitled investigation'}</h1>
        {c.number && <p className="print-number">{c.number}</p>}
        {c.classification && (
          <p
            className={'print-classification' + (tlp ? ' tlp' : '')}
            style={tlp ? { color: tlp } : undefined}
          >
            {c.classification}
          </p>
        )}
        <dl className="print-cover-meta">
          {c.analyst && (
            <>
              <dt>Lead analyst</dt>
              <dd>{c.analyst}</dd>
            </>
          )}
          <dt>Generated</dt>
          <dd>
            {gen.date} {gen.time.slice(0, 5)} {zone}
          </dd>
        </dl>
      </section>

      {sections.length > 0 && (
        <nav className="print-contents" aria-label="Contents" data-testid="print-contents">
          <h2>Contents</h2>
          <ol>
            {sections.map((s) => (
              <li key={s.key}>
                <a href={`#${printAnchor(s.key)}`}>{s.title}</a>
              </li>
            ))}
          </ol>
        </nav>
      )}

      {sections.map((s, i) => (
        <section
          key={s.key}
          id={printAnchor(s.key)}
          className="print-section"
          data-print-section={s.key}
        >
          <h2>
            <span className="print-section-n">{i + 1}.</span> {s.title}
          </h2>
          {s.draft && (
            <p className="print-draft-note" data-testid="print-draft-note">
              {draftNote(s.draft)}
            </p>
          )}
          <div className="print-section-body">{s.body}</div>
        </section>
      ))}
    </div>
  );
}
