/**
 * How a `midden:` link in written report text looks and behaves: a link-styled button that
 * opens the host or event editor, the attachment, or the Indicators view filtered to the
 * value. If the item has since been deleted, only the label is shown.
 *
 * An embedded attachment (`![caption](midden:attachment/att_1)`) shows the picture when it is
 * a recognised image that nobody flagged as dangerous and the case has a server to fetch it
 * from. Anything else gets a placeholder card that opens the attachment's detail dialog, where
 * the usual (wrapped, for dangerous files) download lives.
 */
import { createContext, useContext, type ReactNode } from 'react';
import {
  isInlineImage,
  resolveCaseRef,
  type AttachmentMeta,
  type CaseRef,
  type CaseState,
} from '@midden/core';
import { useCaseStore } from '../../store/useCaseStore';
import { useUiStore } from '../../store/useUiStore';
import { goToView } from '../../lib/router';
import type { MarkdownViewProps } from '../../components/MarkdownView';

const NOUN: Record<CaseRef['kind'], string> = {
  host: 'host',
  event: 'event',
  ioc: 'indicator',
  attachment: 'attachment',
};

/**
 * True inside the print copy of the report, where links can't be followed: references render
 * as plain styled text and pictures as plain images.
 */
export const PrintMode = createContext(false);

/**
 * Set inside the case archive's static page, which has no open case and no app to open things
 * in: references become links to places on the page, and pictures load from the archive's
 * `evidence/` folder.
 */
export interface ArchiveLinks {
  state: CaseState;
  /** Where on the page an item is described, or null if it isn't. */
  href(ref: CaseRef): string | null;
  /** The file's path in the archive, or null when it was left out. */
  file(att: AttachmentMeta): string | null;
  /** Where on the page a file is described. */
  fileHref(att: AttachmentMeta): string;
}
export const ArchiveMode = createContext<ArchiveLinks | null>(null);

/** Open whatever a reference points at. */
export function openCaseRef(ref: CaseRef): void {
  const ui = useUiStore.getState();
  switch (ref.kind) {
    case 'host':
      ui.openModal({ kind: 'host', id: ref.id });
      return;
    case 'event':
      ui.openModal({ kind: 'event', id: ref.id });
      return;
    case 'attachment':
      ui.openModal({ kind: 'attachment', id: ref.id });
      return;
    case 'ioc':
      ui.clearFilters();
      ui.setFilters({ q: ref.id });
      ui.setExpandedAll(['ioc:' + ref.id.trim().toLowerCase()]);
      goToView('pivot');
      return;
  }
}

export function CaseRefLink({ caseRef, children }: { caseRef: CaseRef; children: ReactNode }) {
  const storeState = useCaseStore((s) => s.state);
  const print = useContext(PrintMode);
  const archive = useContext(ArchiveMode);
  const r = resolveCaseRef(archive?.state ?? storeState, caseRef);
  const noun = NOUN[caseRef.kind];
  if (archive) {
    const href = r.exists ? archive.href(caseRef) : null;
    return href ? (
      <a className="md-ref" data-ref-kind={caseRef.kind} href={href} title={`${noun}: ${r.name}`}>
        {children}
      </a>
    ) : (
      <span className="md-ref deleted" data-ref-kind={caseRef.kind}>
        {children}
      </span>
    );
  }
  if (print)
    return (
      <span className={'md-ref' + (r.exists ? '' : ' deleted')} data-ref-kind={caseRef.kind}>
        {children}
      </span>
    );
  if (!r.exists)
    return (
      <span
        className="md-ref deleted"
        data-ref-kind={caseRef.kind}
        title={`This ${noun} is no longer in the case`}
      >
        {children}
      </span>
    );
  return (
    <button
      type="button"
      className="md-ref"
      data-ref-kind={caseRef.kind}
      title={`Open ${noun}: ${r.name}`}
      onClick={() => openCaseRef(caseRef)}
    >
      {children}
    </button>
  );
}

type RefRenderer = NonNullable<MarkdownViewProps['renderRef']>;

export function CaseImage({ caseRef, caption }: { caseRef: CaseRef; caption: ReactNode }) {
  const caseId = useCaseStore((s) => s.caseId);
  const served = useCaseStore((s) => s.capabilities.attachments);
  const stored = useCaseStore((s) =>
    caseRef.kind === 'attachment' ? s.state.attachments[caseRef.id] : undefined,
  );
  const print = useContext(PrintMode);
  const archive = useContext(ArchiveMode);
  const att = archive
    ? caseRef.kind === 'attachment'
      ? archive.state.attachments[caseRef.id]
      : undefined
    : stored;
  const text = typeof caption === 'string' ? caption.trim() : '';
  if (caseRef.kind !== 'attachment') return <>{caption}</>;
  if (!att)
    return (
      <span className="md-image-missing" data-testid="md-image-missing">
        [image removed{text ? `: ${text}` : ''}]
      </span>
    );
  if (archive) {
    const path = archive.file(att);
    const cap = text && text !== att.name ? text : '';
    if (path && isInlineImage(att))
      return (
        <span className="md-figure">
          <a className="md-img" href={path} title={`Open ${att.name}`}>
            <img src={path} alt={text || att.name} />
          </a>
          {cap && <span className="md-caption">{cap}</span>}
        </span>
      );
    return (
      <a className={'md-file' + (att.dangerous ? ' dangerous' : '')} href={archive.fileHref(att)}>
        <span className="md-file-kind">{att.dangerous ? 'Dangerous file' : 'File'}</span>
        <span className="md-file-name">{att.name}</span>
        {cap && <span className="md-file-cap">{cap}</span>}
      </a>
    );
  }
  const open = (): void => useUiStore.getState().openModal({ kind: 'attachment', id: att.id });
  if (!served || !caseId)
    return (
      <span className="md-image-missing" title={att.name}>
        [image: {text || att.name}]
      </span>
    );
  // A caption that only repeats the file name is not worth showing.
  const shownCaption = text && text !== att.name ? text : '';
  if (!isInlineImage(att) && print)
    return (
      <span className={'md-file' + (att.dangerous ? ' dangerous' : '')}>
        <span className="md-file-kind">{att.dangerous ? 'Dangerous file' : 'File'}</span>
        <span className="md-file-name">{att.name}</span>
        {shownCaption && <span className="md-file-cap">{shownCaption}</span>}
      </span>
    );
  if (!isInlineImage(att))
    return (
      <button
        type="button"
        className={'md-file' + (att.dangerous ? ' dangerous' : '')}
        data-testid="md-file"
        title={`Open ${att.name}`}
        onClick={open}
      >
        <span className="md-file-kind">{att.dangerous ? 'Dangerous file' : 'File'}</span>
        <span className="md-file-name">{att.name}</span>
        {shownCaption && <span className="md-file-cap">{shownCaption}</span>}
      </button>
    );
  const src = `/api/cases/${caseId}/attachments/${encodeURIComponent(att.id)}`;
  return (
    <span className="md-figure">
      {print ? (
        // Eager: a lazy image in the hidden print copy would never load before printing.
        <img className="md-img" src={src} alt={text || att.name} />
      ) : (
        <button type="button" className="md-img" title={`Open ${att.name}`} onClick={open}>
          <img src={src} alt={text || att.name} loading="lazy" />
        </button>
      )}
      {shownCaption && <span className="md-caption">{shownCaption}</span>}
    </span>
  );
}

/** `renderRef` for report text. */
export const renderCaseRef: RefRenderer = (ref, label, { image, key }) =>
  image ? (
    <CaseImage key={key} caseRef={ref} caption={label} />
  ) : (
    <CaseRefLink key={key} caseRef={ref}>
      {label}
    </CaseRefLink>
  );
