/** Wording for agent drafts, shared by the Report tab, the PDF and the Markdown download. */
import type { CaseState, ReportDraft } from '../domain/types.js';
import { resolveLayout } from './layout.js';

/**
 * The agent's name: the token in `Ann via triage-bot`. A mark without a token name (made
 * before tokens were named, or imported) is shown whole.
 */
export function draftAgent(draft: ReportDraft): string {
  const i = draft.by.lastIndexOf(' via ');
  return i >= 0 ? draft.by.slice(i + 5) : draft.by;
}

/** The person whose token wrote the draft, or '' when the mark doesn't say. */
export function draftOwner(draft: ReportDraft): string {
  const i = draft.by.lastIndexOf(' via ');
  return i >= 0 ? draft.by.slice(0, i) : '';
}

/** `Agent draft by triage-bot, not yet reviewed.` */
export function draftNote(draft: ReportDraft): string {
  return `Agent draft by ${draftAgent(draft) || 'an agent'}, not yet reviewed.`;
}

/**
 * Keys of the text readers would get that is still an unaccepted agent draft, in report order:
 * hidden sections, and empty ones that downloads leave out, don't count.
 */
export function pendingDrafts(state: CaseState): string[] {
  const drafts = state.report.drafts ?? {};
  return resolveLayout(state)
    .filter((r) => !r.hidden && drafts[r.key])
    .filter((r) =>
      r.kind === 'written' ? r.section.body.trim() !== '' : state.case.summary.trim() !== '',
    )
    .map((r) => r.key);
}
