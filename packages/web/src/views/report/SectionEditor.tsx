/**
 * Inline editor for a written report section (or the summary). Write/Preview tabs, a small
 * formatting toolbar, and keyboard shortcuts: Mod+Enter saves, Escape cancels, Mod+B / I / K
 * format. Unsaved text is kept as a draft in sessionStorage until it is saved or discarded.
 * Typing `[[` or pressing the toolbar's Item button links a host, event or indicator. With a
 * server, images can be uploaded from the Image button, pasted or dropped into the text, or
 * picked from those already in the case; each upload is evidence attached to this section.
 */
import {
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  caseRefLink,
  isInlineImage,
  MAX_SECTION_BODY,
  MAX_SECTION_TITLE,
  type AttachmentMeta,
} from '@midden/core';
import { ApiError } from '../../lib/api';
import { toast } from '../../store/useToasts';
import { MarkdownView } from '../../components/MarkdownView';
import { useCaseStore } from '../../store/useCaseStore';
import { useUiStore } from '../../store/useUiStore';
import { applyFormat, type FormatKind } from './markdownEdit';
import { clearDraft, loadDraft, saveDraft } from './drafts';
import { CaseRefPicker } from './CaseRefPicker';
import { renderCaseRef } from './CaseRefLink';
import type { RefCandidate } from './caseRefSearch';
import { ImagePicker } from './ImagePicker';
import { attachmentMarkdown, namePasted, uploadToSection } from './sectionFiles';

export interface SectionEditorProps {
  caseKey: string;
  sectionKey: string;
  /** Current saved values. */
  title: string;
  body: string;
  /** False for the summary, whose title is fixed. */
  titleEditable: boolean;
  placeholder: string;
  /** Who changed this section remotely while it was open, if anyone. */
  changedBy?: string | undefined;
  onSave(title: string, body: string, baseSeq: number): Promise<boolean>;
  onClose(): void;
}

const TOOLS: Array<{ kind: FormatKind; label: string; text: string; key?: string }> = [
  { kind: 'bold', label: 'Bold', text: 'B', key: 'b' },
  { kind: 'italic', label: 'Italic', text: 'I', key: 'i' },
  { kind: 'heading', label: 'Heading', text: 'H' },
  { kind: 'bullet', label: 'Bulleted list', text: '•' },
  { kind: 'numbered', label: 'Numbered list', text: '1.' },
  { kind: 'quote', label: 'Quote', text: '❝' },
  { kind: 'code', label: 'Code', text: '</>' },
  { kind: 'link', label: 'Link', text: 'Link', key: 'k' },
];

const isMac = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl';

export function SectionEditor(props: SectionEditorProps) {
  const { caseKey, sectionKey, titleEditable, placeholder, changedBy, onSave, onClose } = props;
  const confirm = useUiStore((s) => s.confirm);
  const caseId = useCaseStore((s) => s.caseId);
  const canAttach = useCaseStore((s) => s.capabilities.attachments) && !!caseId;
  // Everything about the opening state is fixed for the life of the editor.
  const [opened] = useState(() => {
    const draft = loadDraft(caseKey, sectionKey);
    const restored = !!draft && (draft.title !== props.title || draft.body !== props.body);
    return {
      title: props.title,
      body: props.body,
      restored,
      draft: restored ? draft : null,
      baseSeq: restored ? draft.baseSeq : useCaseStore.getState().seq,
    };
  });
  const [title, setTitle] = useState(opened.draft?.title ?? opened.title);
  const [body, setBody] = useState(opened.draft?.body ?? opened.body);
  const [restored, setRestored] = useState(opened.restored);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [saving, setSaving] = useState(false);
  /** Open picker: the text range a pick replaces, and a label taken from the selection. */
  const [picker, setPicker] = useState<{ start: number; end: number; label: string } | null>(null);
  const [imagePicker, setImagePicker] = useState(false);
  /** Names of files still uploading, shown under the text. */
  const [uploading, setUploading] = useState<string[]>([]);
  const [dropping, setDropping] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const pendingSel = useRef<[number, number] | null>(null);
  /** Latest text, for inserts that land after an upload finishes. */
  const latest = useRef({
    title: opened.draft?.title ?? opened.title,
    body: opened.draft?.body ?? opened.body,
  });

  const dirty = title !== opened.title || body !== opened.body;

  const update = (nextTitle: string, nextBody: string): void => {
    latest.current = { title: nextTitle, body: nextBody };
    setTitle(nextTitle);
    setBody(nextBody);
    if (nextTitle !== opened.title || nextBody !== opened.body)
      saveDraft(caseKey, sectionKey, {
        title: nextTitle,
        body: nextBody,
        baseSeq: opened.baseSeq,
      });
    else clearDraft(caseKey, sectionKey);
  };

  useLayoutEffect(() => {
    const sel = pendingSel.current;
    const el = textRef.current;
    if (!sel || !el) return;
    pendingSel.current = null;
    el.focus();
    el.setSelectionRange(sel[0], sel[1]);
  }, [body]);

  const format = (kind: FormatKind): void => {
    const el = textRef.current;
    if (!el) return;
    const next = applyFormat({ value: body, start: el.selectionStart, end: el.selectionEnd }, kind);
    pendingSel.current = [next.start, next.end];
    update(title, next.value);
  };

  const openPicker = (): void => {
    const el = textRef.current;
    if (!el) return;
    const { selectionStart: start, selectionEnd: end } = el;
    setPicker({ start, end, label: body.slice(start, end) });
  };

  const closePicker = (): void => {
    setPicker(null);
    textRef.current?.focus();
  };

  const pick = (c: RefCandidate): void => {
    if (!picker) return;
    const link = caseRefLink(c.ref, picker.label.trim() || c.label);
    const at = picker.start + link.length;
    pendingSel.current = [at, at];
    setPicker(null);
    update(title, body.slice(0, picker.start) + link + body.slice(picker.end));
  };

  /**
   * Put Markdown at the caret (replacing any selection), or at the end when the text box is not
   * showing. Images go on a line of their own.
   */
  const insert = (md: string, block: boolean): void => {
    const { title: t, body: b } = latest.current;
    const el = textRef.current;
    const start = el ? el.selectionStart : b.length;
    const end = el ? el.selectionEnd : b.length;
    const before = block && start > 0 && b[start - 1] !== '\n' ? '\n\n' : '';
    const after = block && end < b.length && b[end] !== '\n' ? '\n\n' : '';
    const text = before + md + after;
    const at = start + text.length;
    pendingSel.current = [at, at];
    update(t, b.slice(0, start) + text + b.slice(end));
  };

  const insertAttachment = (att: AttachmentMeta): void => {
    insert(attachmentMarkdown(att), isInlineImage(att));
  };

  const pickImage = (att: AttachmentMeta): void => {
    setImagePicker(false);
    insertAttachment(att);
  };

  const uploadFiles = async (files: File[]): Promise<void> => {
    if (!caseId) return;
    setImagePicker(false);
    for (const file of files) {
      setUploading((u) => [...u, file.name]);
      try {
        const r = await uploadToSection(caseId, sectionKey, file);
        insertAttachment(r.attachment);
        if (r.attachment.dangerous)
          toast(
            `${file.name} was flagged as dangerous${r.dangerReason ? `: ${r.dangerReason}` : ''}. It is linked, not shown.`,
            'warn',
          );
        else if (!isInlineImage(r.attachment))
          toast(`${file.name} is not an image Midden can show, so it is linked instead.`, 'warn');
      } catch (err) {
        toast(
          `Could not upload ${file.name}: ${err instanceof ApiError ? err.message : 'upload failed'}`,
          'bad',
        );
      } finally {
        setUploading((u) => {
          const i = u.indexOf(file.name);
          return i < 0 ? u : [...u.slice(0, i), ...u.slice(i + 1)];
        });
      }
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = [...e.clipboardData.files];
    if (!canAttach || !files.length) return;
    e.preventDefault();
    void uploadFiles(files.map((f) => namePasted(f)));
  };

  const hasFiles = (e: DragEvent): boolean => e.dataTransfer.types.includes('Files');

  const onDragOver = (e: DragEvent<HTMLTextAreaElement>): void => {
    if (!canAttach || !hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    setDropping(true);
  };

  const onDrop = (e: DragEvent<HTMLTextAreaElement>): void => {
    setDropping(false);
    if (!canAttach || !hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    // Drop where the pointer is, if the browser can say where that is in the text.
    const el = textRef.current;
    const pos = (
      document as Document & {
        caretPositionFromPoint?(x: number, y: number): { offset: number } | null;
      }
    ).caretPositionFromPoint?.(e.clientX, e.clientY);
    if (el && pos && pos.offset >= 0) el.setSelectionRange(pos.offset, pos.offset);
    void uploadFiles(files);
  };

  const discard = (): void => {
    clearDraft(caseKey, sectionKey);
    onClose();
  };

  const cancel = (): void => {
    if (!dirty) return discard();
    confirm(
      'Discard changes?',
      'Your unsaved changes to this section will be lost.',
      'Discard',
      discard,
      true,
    );
  };

  const save = async (): Promise<void> => {
    if (saving) return;
    if (uploading.length) return void toast('Wait for the upload to finish', 'warn');
    if (!dirty) return discard();
    setSaving(true);
    const ok = await onSave(title.trim(), body, opened.baseSeq);
    setSaving(false);
    if (ok) discard();
  };

  const onKey = (e: KeyboardEvent): void => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === 'Enter') {
      e.preventDefault();
      void save();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && e.currentTarget === textRef.current) {
      const tool = TOOLS.find((t) => t.key === e.key.toLowerCase());
      if (tool) {
        e.preventDefault();
        format(tool.kind);
      }
    }
  };

  const lines = body.split('\n').length;
  return (
    <div className="report-editor" data-testid="section-editor" onKeyDown={onKey}>
      {titleEditable ? (
        <input
          type="text"
          className="report-editor-title"
          aria-label="Section title"
          placeholder="Section title"
          maxLength={MAX_SECTION_TITLE}
          value={title}
          onChange={(e) => update(e.target.value, body)}
        />
      ) : (
        <h2>{opened.title}</h2>
      )}
      {restored && (
        <p className="report-editor-note">
          Restored your unsaved draft.{' '}
          <button
            type="button"
            className="linkish"
            onClick={() => {
              setRestored(false);
              update(opened.title, opened.body);
            }}
          >
            Discard draft
          </button>
        </p>
      )}
      {changedBy && (
        <p className="report-editor-note warn" role="status">
          {changedBy} changed this section while you were editing. Saving replaces their version.
        </p>
      )}
      <div className="report-editor-bar">
        <div className="report-editor-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'write'}
            className={tab === 'write' ? 'on' : ''}
            onClick={() => setTab('write')}
          >
            Write
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'preview'}
            className={tab === 'preview' ? 'on' : ''}
            onClick={() => setTab('preview')}
          >
            Preview
          </button>
        </div>
        {tab === 'write' && (
          <div className="report-editor-tools" role="toolbar" aria-label="Formatting">
            {TOOLS.map((t) => (
              <button
                key={t.kind}
                type="button"
                aria-label={t.label}
                title={t.key ? `${t.label} (${MOD}+${t.key.toUpperCase()})` : t.label}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => format(t.kind)}
              >
                {t.text}
              </button>
            ))}
            <button
              type="button"
              aria-label="Link a host, event or indicator"
              title="Link a host, event or indicator (or type [[)"
              onMouseDown={(e) => e.preventDefault()}
              onClick={openPicker}
            >
              Item
            </button>
            {canAttach && (
              <button
                type="button"
                aria-label="Insert an image"
                title="Insert an image (or paste or drop one into the text)"
                aria-expanded={imagePicker}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setPicker(null);
                  setImagePicker((v) => !v);
                }}
              >
                Image
              </button>
            )}
          </div>
        )}
      </div>
      {tab === 'write' && picker && <CaseRefPicker onPick={pick} onClose={closePicker} />}
      {tab === 'write' && imagePicker && (
        <ImagePicker
          onPick={pickImage}
          onUpload={(files) => void uploadFiles(files)}
          onClose={() => {
            setImagePicker(false);
            textRef.current?.focus();
          }}
        />
      )}
      {tab === 'write' ? (
        <textarea
          ref={textRef}
          aria-label="Section text (Markdown)"
          placeholder={placeholder}
          maxLength={MAX_SECTION_BODY}
          rows={Math.min(30, Math.max(8, lines + 2))}
          value={body}
          autoFocus
          className={dropping ? 'dropping' : undefined}
          onPaste={onPaste}
          onDragOver={onDragOver}
          onDragLeave={() => setDropping(false)}
          onDrop={onDrop}
          onChange={(e) => {
            const value = e.target.value;
            const caret = e.target.selectionStart;
            const typed = value.length > body.length;
            update(title, value);
            // `[[` just typed: offer the picker, which replaces the two brackets with the link.
            if (typed && caret >= 2 && value.slice(caret - 2, caret) === '[[')
              setPicker({ start: caret - 2, end: caret, label: '' });
          }}
        />
      ) : (
        <div className="report-editor-preview">
          {body.trim() ? (
            <MarkdownView source={body} headingShift={2} renderRef={renderCaseRef} />
          ) : (
            <p className="report-placeholder">
              <i>Nothing to preview.</i>
            </p>
          )}
        </div>
      )}
      {uploading.length > 0 && (
        <p className="report-editor-note" role="status" data-testid="section-uploading">
          Uploading {uploading.join(', ')}…
        </p>
      )}
      <div className="report-editor-foot">
        <span className="hint">Markdown · {MOD}+Enter to save · Esc to cancel</span>
        <span className="sp" />
        <button type="button" className="btn ghost" onClick={cancel}>
          Cancel
        </button>
        <button
          type="button"
          className="btn pri"
          data-testid="section-save"
          disabled={saving || uploading.length > 0}
          title={uploading.length ? 'Wait for the upload to finish' : undefined}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
