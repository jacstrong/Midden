/**
 * Links from written report text to case items, written as ordinary Markdown links with a
 * `midden:` scheme so the text still reads as Markdown anywhere else:
 *
 *   [DC01](midden:host/h_abc)   [Mimikatz](midden:event/ev_xyz)
 *   [evil.example](midden:ioc/evil.example)   ![screenshot](midden:attachment/att_1)
 *
 * The id part is URI-encoded, because indicator values may contain spaces or parentheses.
 */
import type { AttachmentMeta, AttachmentTarget, CaseState } from '../domain/types.js';
import { fmtParts, toEpoch } from '../time/time.js';
export type CaseRefKind = 'host' | 'event' | 'ioc' | 'attachment';

export interface CaseRef {
  kind: CaseRefKind;
  id: string;
}

const KINDS = new Set<string>(['host', 'event', 'ioc', 'attachment']);
const RE = /^midden:([a-z]+)\/(.+)$/;

/** The case item a `midden:` href points at, or null for any other href. */
export function parseCaseRef(href: string): CaseRef | null {
  const m = RE.exec(href.trim());
  if (!m || !KINDS.has(m[1]!)) return null;
  let id: string;
  try {
    id = decodeURIComponent(m[2]!);
  } catch {
    return null;
  }
  return id ? { kind: m[1] as CaseRefKind, id } : null;
}

/**
 * The href for a case item. Parentheses are encoded too (encodeURIComponent leaves them), since
 * an unbalanced one would end the Markdown link early.
 */
export function caseRefHref(ref: CaseRef): string {
  const id = encodeURIComponent(ref.id).replace(
    /[()'!*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `midden:${ref.kind}/${id}`;
}

/** Escape text for use as a Markdown link label. */
export function escapeLinkLabel(text: string): string {
  return text.replace(/[\\[\]]/g, '\\$&').replace(/\s*\n\s*/g, ' ');
}

/** `[label](midden:kind/id)` for a case item. */
export function caseRefLink(ref: CaseRef, label: string): string {
  return `[${escapeLinkLabel(label)}](${caseRefHref(ref)})`;
}

export interface ResolvedCaseRef {
  ref: CaseRef;
  /** False when the item has since been deleted (or, for an indicator, no event carries it). */
  exists: boolean;
  /** The item's current name: host name, event activity, indicator value, file name. */
  name: string;
}

/** Look a reference up in the case as it is now. */
export function resolveCaseRef(state: CaseState, ref: CaseRef): ResolvedCaseRef {
  switch (ref.kind) {
    case 'host': {
      const h = state.hosts[ref.id];
      return { ref, exists: !!h, name: h?.name ?? '' };
    }
    case 'event': {
      const e = state.events[ref.id];
      return { ref, exists: !!e, name: e ? e.activity || e.indicator || 'event' : '' };
    }
    case 'ioc': {
      const key = ref.id.trim().toLowerCase();
      const hit = Object.values(state.events).find((e) => e.indicator.trim().toLowerCase() === key);
      return { ref, exists: !!hit, name: hit?.indicator ?? ref.id };
    }
    case 'attachment': {
      const a = state.attachments[ref.id];
      return { ref, exists: !!a, name: a?.name ?? '' };
    }
  }
}

/** Image types the server serves inline (it sniffs the bytes; everything else downloads). */
export const INLINE_IMAGE_MIMES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
];

/** Whether an attachment may be shown as a picture: a recognised image, not flagged dangerous. */
export function isInlineImage(att: Pick<AttachmentMeta, 'mime' | 'dangerous'>): boolean {
  return !att.dangerous && INLINE_IMAGE_MIMES.includes(att.mime);
}

/** Whether a file may be attached to this target in the case as it is now. */
export function attachmentTargetExists(state: CaseState, target: AttachmentTarget): boolean {
  switch (target.kind) {
    case 'event':
      return !!state.events[target.id];
    case 'host':
      return !!state.hosts[target.id];
    case 'section':
      return target.id === 'summary' || !!state.report.sections[target.id];
  }
}

/** Inline code that survives backticks in the value. */
function codeSpan(v: string): string {
  if (!v.includes('`')) return '`' + v + '`';
  return '`` ' + v + ' ``';
}

/** Undo label escaping, for comparing a label with an indicator value. */
const unescapeLabel = (label: string): string => label.replace(/\\([\\[\]])/g, '$1');

const LINK = /(!?)\[((?:\\.|[^\\[\]\n])*)\]\((midden:[^\s()]+)\)/g;

/**
 * Replace each `midden:` link with plain Markdown that reads well outside Midden: hosts in
 * bold, events with their UTC time, indicators as code, files by name. A link whose item was
 * deleted keeps only its label. An embedded image becomes an italic note naming the file and
 * its hash, since a Markdown file can't carry an authenticated image URL. Fenced code blocks
 * are left alone; inline code spans are not detected, so a `midden:` link written inside
 * backticks is rewritten too.
 */
export function rewriteCaseLinks(md: string, state: CaseState): string {
  return mapOutsideFences(md, (line) =>
    line.replace(LINK, (whole, bang: string, label: string, href: string) => {
      const ref = parseCaseRef(href);
      if (bang) return ref ? imageNote(state, ref, label) : whole;
      if (!ref) return label;
      const r = resolveCaseRef(state, ref);
      switch (ref.kind) {
        case 'host':
          return r.exists ? `**${label}**` : label;
        case 'event': {
          const e = state.events[ref.id];
          if (!e) return label;
          const p = fmtParts(toEpoch(e.ts), 0);
          return `${label} (${p.date} ${p.time.slice(0, 5)}Z)`;
        }
        case 'ioc': {
          const same = unescapeLabel(label).trim().toLowerCase() === ref.id.trim().toLowerCase();
          return same ? codeSpan(ref.id) : `${label} (${codeSpan(ref.id)})`;
        }
        case 'attachment':
          return r.exists ? `${label} (attachment: ${r.name})` : label;
      }
    }),
  );
}

/** Each line of `md` outside fenced code blocks, passed through `fn`. */
function mapOutsideFences(md: string, fn: (line: string) => string): string {
  let fence: string | null = null;
  return md
    .split('\n')
    .map((line) => {
      const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (f) {
        const marker = f[1]!;
        if (fence === null) fence = marker;
        else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
        return line;
      }
      return fence !== null ? line : fn(line);
    })
    .join('\n');
}

/**
 * The `midden:` links in `md` that lead nowhere: a malformed address, or an item that isn't in
 * the case. Links inside fenced code blocks are text, so they are not checked.
 */
export function brokenCaseLinks(md: string, state: CaseState): string[] {
  const out = new Set<string>();
  mapOutsideFences(md, (line) => {
    for (const m of line.matchAll(LINK)) {
      const ref = parseCaseRef(m[3]!);
      if (!ref || !resolveCaseRef(state, ref).exists) out.add(m[3]!);
    }
    return line;
  });
  return [...out];
}

/** `*[Image: caption — shot.png, sha256 1a2b3c4d5e6f…]*` for an embedded attachment. */
function imageNote(state: CaseState, ref: CaseRef, caption: string): string {
  const cap = caption.trim();
  if (ref.kind !== 'attachment') return cap;
  const a = state.attachments[ref.id];
  if (!a) return `*[Image removed${cap ? `: ${cap}` : ''}]*`;
  const what = isInlineImage(a) ? 'Image' : 'Attachment';
  const file = `${escapeLinkLabel(a.name)}, sha256 ${a.sha256.slice(0, 12)}…`;
  return `*[${what}: ${cap && cap !== a.name ? `${cap} — ` : ''}${file}]*`;
}
