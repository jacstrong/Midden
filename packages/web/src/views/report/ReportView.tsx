import { useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import {
  addSectionOp,
  browserOffset,
  draftAgent,
  draftOwner,
  pendingDrafts,
  toEpoch,
  fmtParts,
  isBuiltinKey,
  MAX_REPORT_SECTIONS,
  offsetLabel,
  placeSectionOp,
  REPORT_TEMPLATES,
  reportModel,
  reportTemplate,
  resolveLayout,
  setSectionHiddenOp,
  uid,
  type Op,
  type ReportDraft,
  type ResolvedSection,
} from '@midden/core';
import { useCaseStore } from '../../store/useCaseStore';
import { useUiStore } from '../../store/useUiStore';
import { toast } from '../../store/useToasts';
import { exportCsv, exportMd } from '../../lib/caseActions';
import { EmptyState } from '../EmptyState';
import {
  BUILTIN_RENDERERS,
  BUILTIN_TITLES,
  renderWritten,
  writtenTitle,
  type SectionContent,
  type SectionProps,
} from './sections';
import { SectionEditor } from './SectionEditor';
import { draftKeys } from './drafts';
import { PrintRoot } from './print/PrintRoot';
import { PdfDialog } from './print/PdfDialog';

const DRAG_TYPE = 'application/x-midden-report-section';
const SUMMARY_PROMPT =
  'What happened, the scope, and where things stand now. This is the first thing most readers see.';

interface Shown {
  item: ResolvedSection;
  content: SectionContent;
}

type DropAt = { key: string; where: 'before' | 'after' } | null;

export function ReportView() {
  const state = useCaseStore((s) => s.state);
  const dispatch = useCaseStore((s) => s.dispatch);
  const canEdit = useCaseStore((s) => s.access.edit);
  const canUndo = useCaseStore((s) => s.capabilities.history);
  const caseId = useCaseStore((s) => s.caseId);
  const remoteTouches = useCaseStore((s) => s.remoteTouches);
  const { tz, openModal, confirm } = useUiStore();
  const [now] = useState(() => Date.now());
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ after: string | null } | null>(null);
  const [dropAt, setDropAt] = useState<DropAt>(null);
  const [writeAnyway, setWriteAnyway] = useState(false);
  const [said, setSaid] = useState('');
  const [pdfOpen, setPdfOpen] = useState(false);
  const nextDraft = useRef(0);

  const c = state.case;
  const m = reportModel(state);
  const hostCount = Object.keys(state.hosts).length;
  const sectionCount = Object.keys(state.report.sections).length;
  const caseKey = caseId ?? `local-${c.created}`;
  const drafts = canEdit ? draftKeys(caseKey) : new Set<string>();

  const nothingYet = !m.events.length && !hostCount && !sectionCount && !c.summary.trim();
  if (nothingYet && !writeAnyway && editing === null) {
    return (
      <EmptyState
        title="Nothing to report yet"
        body="The report assembles itself from the hosts and events you record. Add something to the timeline first, or start writing."
      >
        <button className="btn pri" onClick={() => openModal({ kind: 'event', id: null })}>
          Add event
        </button>
        {canEdit && (
          <button className="btn" onClick={() => setWriteAnyway(true)}>
            Start writing
          </button>
        )}
      </EmptyState>
    );
  }

  const props: SectionProps = { state, m, tz };
  const agentDrafts = state.report.drafts ?? {};
  const pending = pendingDrafts(state);
  const resolved = resolveLayout(state);
  const shown: Shown[] = [];
  for (const item of resolved) {
    if (item.hidden && item.key !== editing) continue;
    const content =
      item.kind === 'written' ? renderWritten(item.section) : BUILTIN_RENDERERS[item.key](props);
    if (content) shown.push({ item, content });
  }
  const hidden = resolved.filter((r) => r.hidden && r.key !== editing);

  const run = async (op: Op, message?: string): Promise<boolean> => {
    if (op.type === 'noop') return false;
    const r = await dispatch(op);
    if (r.ok && message) setSaid(message);
    return r.ok;
  };

  const titleOf = (item: ResolvedSection): string =>
    item.kind === 'written' ? writtenTitle(item.section) : BUILTIN_TITLES[item.key];

  const move = (i: number, dir: -1 | 1): void => {
    const self = shown[i]!;
    const other = shown[i + dir];
    if (!other) return;
    void run(
      placeSectionOp(state, self.item.key, other.item.key, dir < 0 ? 'before' : 'after'),
      `${titleOf(self.item)} moved ${dir < 0 ? 'up' : 'down'}`,
    );
  };

  const remove = (item: ResolvedSection): void => {
    if (item.kind !== 'written') return;
    const name = writtenTitle(item.section);
    confirm(
      'Delete section',
      `Delete “${name}” from the report? ${canUndo ? 'It can be restored from History.' : 'This cannot be undone.'}`,
      'Delete',
      () => void run({ type: 'report.section.remove', id: item.key }, `${name} deleted`),
      true,
    );
  };

  const add = async (templateId: string | null, after: string | null): Promise<void> => {
    if (sectionCount >= MAX_REPORT_SECTIONS) {
      toast(`A report can have at most ${MAX_REPORT_SECTIONS} written sections`, 'bad');
      return;
    }
    const tpl = templateId ? reportTemplate(templateId) : undefined;
    const section = { id: uid('sec'), title: tpl?.title ?? '', body: '', template: tpl?.id ?? '' };
    const at = after === null ? undefined : resolved.findIndex((r) => r.key === after) + 1;
    setAdding(null);
    if (await run(addSectionOp(state, section, at))) setEditing(section.id);
  };

  const saveSection = async (
    item: ResolvedSection,
    title: string,
    body: string,
    baseSeq: number,
  ): Promise<boolean> => {
    if (item.key === 'summary') {
      const r = await dispatch({ type: 'case.set', patch: { summary: body } }, { baseSeq });
      return r.ok;
    }
    const live = useCaseStore.getState().state.report.sections[item.key];
    // Deleted by someone else while open: put it back rather than lose the text.
    const op: Op = live
      ? {
          type: 'report.section.set',
          id: item.key,
          patch: {
            ...(title !== live.title ? { title } : {}),
            ...(body !== live.body ? { body } : {}),
          },
        }
      : {
          type: 'report.section.add',
          section: {
            id: item.key,
            title,
            body,
            template: item.kind === 'written' ? item.section.template : '',
          },
        };
    const r = await dispatch(op, { baseSeq });
    return r.ok;
  };

  // ---- drag and drop ----
  const onDragStart = (e: DragEvent, key: string): void => {
    e.dataTransfer.setData(DRAG_TYPE, key);
    e.dataTransfer.effectAllowed = 'move';
    const section = (e.currentTarget as HTMLElement).closest('section');
    if (section) e.dataTransfer.setDragImage(section, 16, 16);
  };
  const onDragOver = (e: DragEvent, key: string): void => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const where = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    if (dropAt?.key !== key || dropAt.where !== where) setDropAt({ key, where });
  };
  const onDrop = (e: DragEvent, key: string): void => {
    e.preventDefault();
    const from = e.dataTransfer.getData(DRAG_TYPE);
    const where = dropAt?.key === key ? dropAt.where : 'before';
    setDropAt(null);
    if (!from || from === key) return;
    const item = resolved.find((r) => r.key === from);
    void run(placeSectionOp(state, from, key, where), item ? `${titleOf(item)} moved` : undefined);
  };

  const genOff = tz === 'local' ? browserOffset() : 0;
  const gen = fmtParts(now, genOff);

  const accept = (item: ResolvedSection): void =>
    void run({ type: 'report.draft.set', key: item.key, draft: null }, `${titleOf(item)} accepted`);

  /** Scroll to the next agent draft, going round. */
  const reviewNext = (): void => {
    if (!pending.length) return;
    const key = pending[nextDraft.current % pending.length]!;
    nextDraft.current++;
    const el = document.querySelector<HTMLElement>(`[data-section="${CSS.escape(key)}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el?.querySelector<HTMLElement>('[data-testid="accept-draft"], h2')?.focus();
  };

  return (
    <>
      <PrintRoot />
      <div className="toolbar">
        <button className="btn" onClick={() => openModal({ kind: 'case' })}>
          Edit case details
        </button>
        {pending.length > 0 && (
          <button
            type="button"
            className="btn agent-drafts-btn"
            onClick={reviewNext}
            data-testid="agent-drafts"
            title="Text an agent wrote that nobody has accepted yet. Click to go to the next one."
          >
            {pending.length} agent draft{pending.length === 1 ? '' : 's'} to review
          </button>
        )}
        <span className="sp" />
        <button className="btn ghost" onClick={exportMd}>
          Download .md
        </button>
        <button className="btn ghost" onClick={exportCsv}>
          Download .csv
        </button>
        <button className="btn ghost" onClick={() => setPdfOpen(true)} data-testid="pdf-open">
          Download PDF
        </button>
      </div>
      {pdfOpen && <PdfDialog onClose={() => setPdfOpen(false)} />}
      <div className={'report' + (canEdit ? ' editable' : '')} data-testid="report">
        <h1>
          {c.name || 'Untitled investigation'}
          {c.number ? ` · ${c.number}` : ''}
        </h1>
        <p className="report-meta">
          {[
            c.classification,
            c.analyst ? `Lead: ${c.analyst}` : '',
            `Generated ${gen.date} ${gen.time} ${tz === 'local' ? offsetLabel(genOff) : 'UTC'}`,
          ]
            .filter(Boolean)
            .join('  ·  ')}
        </p>
        {shown.map(({ item, content }, i) => {
          const writable = item.kind === 'written' || item.key === 'summary';
          const live = item.kind === 'written' ? item.section : null;
          if (editing === item.key && canEdit && writable) {
            const touch =
              item.key === 'summary'
                ? remoteTouches.case?.summary
                : (remoteTouches[item.key]?.body ?? remoteTouches[item.key]?.title);
            return (
              <section key={item.key} className="report-section editing" data-section={item.key}>
                <SectionEditor
                  caseKey={caseKey}
                  sectionKey={item.key}
                  title={live ? live.title : 'Summary'}
                  body={live ? live.body : c.summary}
                  titleEditable={item.kind === 'written'}
                  placeholder={
                    item.key === 'summary'
                      ? SUMMARY_PROMPT
                      : (reportTemplate(live?.template ?? '')?.prompt ??
                        'Write in Markdown: **bold**, _italic_, lists, tables, `code`.')
                  }
                  changedBy={touch?.by.name}
                  onSave={(t, b, seq) => saveSection(item, t, b, seq)}
                  onClose={() => setEditing(null)}
                />
              </section>
            );
          }
          return (
            <Frame
              key={item.key}
              item={item}
              content={content}
              canEdit={canEdit}
              writable={writable}
              hasDraft={drafts.has(item.key)}
              agentDraft={writable ? agentDrafts[item.key] : undefined}
              tzOffset={genOff}
              tzLabel={tz === 'local' ? offsetLabel(genOff) : 'UTC'}
              onAccept={() => accept(item)}
              isFirst={i === 0}
              isLast={i === shown.length - 1}
              dropAt={dropAt?.key === item.key ? dropAt.where : null}
              onEdit={() => setEditing(item.key)}
              onMove={(dir) => move(i, dir)}
              onHide={() =>
                void run(setSectionHiddenOp(state, item.key, true), `${titleOf(item)} hidden`)
              }
              onDelete={() => remove(item)}
              onAddBelow={() => setAdding({ after: item.key })}
              onDragStart={(e) => onDragStart(e, item.key)}
              onDragOver={(e) => onDragOver(e, item.key)}
              onDragLeave={() => setDropAt(null)}
              onDrop={(e) => onDrop(e, item.key)}
              onDragEnd={() => setDropAt(null)}
            >
              {adding?.after === item.key && (
                <AddPicker
                  full={sectionCount >= MAX_REPORT_SECTIONS}
                  onPick={(t) => void add(t, item.key)}
                  onCancel={() => setAdding(null)}
                />
              )}
            </Frame>
          );
        })}
        {canEdit && (
          <div className="report-add">
            {adding?.after === null ? (
              <AddPicker
                full={sectionCount >= MAX_REPORT_SECTIONS}
                onPick={(t) => void add(t, null)}
                onCancel={() => setAdding(null)}
              />
            ) : (
              <button
                type="button"
                className="btn"
                data-testid="report-add-section"
                onClick={() => setAdding({ after: null })}
              >
                + Add section
              </button>
            )}
          </div>
        )}
        {canEdit && hidden.length > 0 && (
          <div className="report-hidden-strip" data-testid="report-hidden">
            <span className="label">Hidden from the report:</span>
            {hidden.map((item) => (
              <button
                key={item.key}
                type="button"
                className="chip"
                title="Show this section again"
                onClick={() =>
                  void run(setSectionHiddenOp(state, item.key, false), `${titleOf(item)} shown`)
                }
              >
                {isBuiltinKey(item.key) || item.kind === 'written' ? titleOf(item) : item.key}
                <span aria-hidden="true"> ↺</span>
                <span className="sr-only"> (show)</span>
              </button>
            ))}
          </div>
        )}
        <div className="sr-only" role="status" aria-live="polite">
          {said}
        </div>
      </div>
    </>
  );
}

interface FrameProps {
  item: ResolvedSection;
  content: SectionContent;
  canEdit: boolean;
  writable: boolean;
  hasDraft: boolean;
  /** Set while the section is an agent draft nobody has accepted. */
  agentDraft?: ReportDraft | undefined;
  tzOffset: number;
  tzLabel: string;
  onAccept(): void;
  isFirst: boolean;
  isLast: boolean;
  dropAt: 'before' | 'after' | null;
  children?: ReactNode;
  onEdit(): void;
  onMove(dir: -1 | 1): void;
  onHide(): void;
  onDelete(): void;
  onAddBelow(): void;
  onDragStart(e: DragEvent): void;
  onDragOver(e: DragEvent): void;
  onDragLeave(): void;
  onDrop(e: DragEvent): void;
  onDragEnd(): void;
}

function Frame(p: FrameProps) {
  const { item, content } = p;
  const cls = ['report-section'];
  if (content.empty) cls.push('report-empty');
  if (p.dropAt) cls.push(`drop-${p.dropAt}`);

  // Click anywhere in a writable section's text to edit it, unless the click was on a link or
  // control, or the reader was selecting text to copy.
  const onBodyClick = (e: MouseEvent): void => {
    if (!p.canEdit || !p.writable) return;
    if ((e.target as HTMLElement).closest('a, button, input, textarea')) return;
    if (window.getSelection()?.toString()) return;
    p.onEdit();
  };

  return (
    <section
      className={cls.join(' ')}
      data-section={item.key}
      onDragOver={p.canEdit ? p.onDragOver : undefined}
      onDragLeave={
        p.canEdit
          ? (e) => {
              // dragleave also fires when moving onto a child; only clear on really leaving
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) p.onDragLeave();
            }
          : undefined
      }
      onDrop={p.canEdit ? p.onDrop : undefined}
    >
      <header className="report-section-head">
        <h2>{content.title}</h2>
        {p.hasDraft && <span className="report-draft-flag">unsaved draft</span>}
        {p.agentDraft && (
          <AgentDraftBadge
            draft={p.agentDraft}
            canAccept={p.canEdit}
            tzOffset={p.tzOffset}
            tzLabel={p.tzLabel}
            title={content.title}
            onAccept={p.onAccept}
          />
        )}
        {p.canEdit && (
          <div className="report-tools" role="group" aria-label={`${content.title} section`}>
            {/* A plain element, not a button: browsers won't start a drag from a button. Keyboard
                users reorder with Move up / Move down instead. */}
            <span
              className="drag"
              draggable
              aria-hidden="true"
              title="Drag to reorder"
              data-testid="section-drag"
              onDragStart={p.onDragStart}
              onDragEnd={p.onDragEnd}
            >
              ⠿
            </span>
            {p.writable && (
              <button type="button" onClick={p.onEdit}>
                Edit
              </button>
            )}
            <button
              type="button"
              aria-label="Move up"
              title="Move up"
              disabled={p.isFirst}
              onClick={() => p.onMove(-1)}
            >
              ↑
            </button>
            <button
              type="button"
              aria-label="Move down"
              title="Move down"
              disabled={p.isLast}
              onClick={() => p.onMove(1)}
            >
              ↓
            </button>
            <button type="button" onClick={p.onHide}>
              Hide
            </button>
            {item.kind === 'written' && (
              <button type="button" className="danger" onClick={p.onDelete}>
                Delete
              </button>
            )}
            <button
              type="button"
              aria-label="Add a section below"
              title="Add a section below"
              onClick={p.onAddBelow}
            >
              +
            </button>
          </div>
        )}
      </header>
      <div
        className={'report-section-body' + (p.canEdit && p.writable ? ' clickable' : '')}
        onClick={onBodyClick}
      >
        {content.body}
      </div>
      {p.children}
    </section>
  );
}

function AgentDraftBadge(p: {
  draft: ReportDraft;
  canAccept: boolean;
  tzOffset: number;
  tzLabel: string;
  title: string;
  onAccept(): void;
}) {
  const agent = draftAgent(p.draft) || 'an agent';
  const owner = draftOwner(p.draft);
  const ms = toEpoch(p.draft.at);
  const when = Number.isFinite(ms) ? fmtParts(ms, p.tzOffset) : null;
  const full = [
    `Written by ${agent}`,
    owner ? `with ${owner}’s API token` : '',
    when ? `on ${when.date} at ${when.time.slice(0, 5)} ${p.tzLabel}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span className="agent-draft" data-testid="agent-draft">
      <span className="agent-draft-flag" title={`${full}. Nobody has accepted it yet.`}>
        Agent draft · {agent}
        {when && <> · {when.time.slice(0, 5)}</>}
      </span>
      {p.canAccept && (
        <button
          type="button"
          className="btn sm agent-draft-accept"
          data-testid="accept-draft"
          aria-label={`Accept the agent draft of ${p.title}`}
          title="You have reviewed this text and it can go out as written"
          onClick={p.onAccept}
        >
          Accept
        </button>
      )}
    </span>
  );
}

function AddPicker({
  full,
  onPick,
  onCancel,
}: {
  full: boolean;
  onPick(templateId: string | null): void;
  onCancel(): void;
}) {
  if (full)
    return (
      <div className="report-add-picker">
        <span className="hint">
          This report already has {MAX_REPORT_SECTIONS} written sections, the most it can hold.
        </span>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Close
        </button>
      </div>
    );
  return (
    <div
      className="report-add-picker"
      role="group"
      aria-label="Add a section"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
      }}
    >
      <button type="button" className="btn" autoFocus onClick={() => onPick(null)}>
        Blank section
      </button>
      {REPORT_TEMPLATES.map((t) => (
        <button
          key={t.id}
          type="button"
          className="btn ghost"
          title={t.prompt}
          onClick={() => onPick(t.id)}
        >
          {t.title}
        </button>
      ))}
      <button type="button" className="btn ghost" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}
