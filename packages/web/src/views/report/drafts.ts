/**
 * Unsaved section edits, kept in sessionStorage so a reload or a tab switch doesn't lose them.
 * Keyed by case and section. The base sequence travels with the draft, so a restored draft
 * still gets an overwrite notice for changes made since editing began.
 */
export interface Draft {
  title: string;
  body: string;
  baseSeq: number;
}

const PREFIX = 'midden:report-draft:';

/** `caseKey` is the hosted case id, or the case's creation time in standalone mode. */
const storageKey = (caseKey: string, sectionKey: string): string =>
  `${PREFIX}${caseKey}:${sectionKey}`;

export function loadDraft(caseKey: string, sectionKey: string): Draft | null {
  try {
    const raw = sessionStorage.getItem(storageKey(caseKey, sectionKey));
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<Draft>;
    if (typeof d.title !== 'string' || typeof d.body !== 'string') return null;
    return { title: d.title, body: d.body, baseSeq: Number(d.baseSeq) || 0 };
  } catch {
    return null;
  }
}

export function saveDraft(caseKey: string, sectionKey: string, draft: Draft): void {
  try {
    sessionStorage.setItem(storageKey(caseKey, sectionKey), JSON.stringify(draft));
  } catch {
    // Storage full or disabled: the editor still works, the draft just won't survive a reload.
  }
}

export function clearDraft(caseKey: string, sectionKey: string): void {
  try {
    sessionStorage.removeItem(storageKey(caseKey, sectionKey));
  } catch {
    // ignore
  }
}

/** Section keys with a stored draft for this case, so the report can flag them. */
export function draftKeys(caseKey: string): Set<string> {
  const out = new Set<string>();
  try {
    const p = `${PREFIX}${caseKey}:`;
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k?.startsWith(p)) out.add(k.slice(p.length));
    }
  } catch {
    // ignore
  }
  return out;
}
