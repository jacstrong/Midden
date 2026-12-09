import { describe, expect, it } from 'vitest';
import { demoCaseState } from '../demo/demoCase.js';
import { apply } from '../ops/reducer.js';
import { draftAgent, draftNote, draftOwner, pendingDrafts } from './drafts.js';
import { buildMarkdown } from './report.js';
import { setSectionHiddenOp } from './layout.js';
import type { CaseState } from '../domain/types.js';

const mark = { by: 'Ann via triage-bot', at: '2026-12-08T14:02:00.000Z' };
const RC = 'sec_demo_root_cause';
const RECS = 'sec_demo_recommendations';

const withDrafts = (...keys: string[]): CaseState =>
  keys.reduce<CaseState>(
    (s, key) => apply(s, { type: 'report.draft.set', key, draft: mark }),
    demoCaseState(),
  );

describe('agent draft wording', () => {
  it('names the agent and the person whose token it used', () => {
    expect(draftAgent(mark)).toBe('triage-bot');
    expect(draftOwner(mark)).toBe('Ann');
    expect(draftAgent({ by: 'imported', at: '' })).toBe('imported');
    expect(draftOwner({ by: 'imported', at: '' })).toBe('');
    // the last " via " splits, so a person's name containing it stays whole
    expect(draftOwner({ by: 'Dave via Ops via bot', at: '' })).toBe('Dave via Ops');
    expect(draftNote(mark)).toBe('Agent draft by triage-bot, not yet reviewed.');
  });

  it('counts the drafts readers would get, in report order', () => {
    let s = withDrafts(RECS, 'summary', RC);
    expect(pendingDrafts(s)).toEqual(['summary', RC, RECS]);
    s = apply(s, setSectionHiddenOp(s, RECS, true));
    s = apply(s, { type: 'case.set', patch: { summary: '  ' } });
    expect(pendingDrafts(s)).toEqual([RC]);
  });

  it('opens each draft in the Markdown download with a note', () => {
    const md = buildMarkdown(withDrafts('summary', RC), 'utc', '2026-12-08T15:00:00.000Z');
    const note = '> **Agent draft** by triage-bot, not yet reviewed.';
    expect(md.split(note)).toHaveLength(3);
    expect(md).toContain(`## Summary\n\n${note}\n\n`);
    expect(md).toContain(`## Root cause\n\n${note}\n\n`);
    expect(md).not.toMatch(/## Recommendations\n\n> \*\*Agent draft/);
  });
});
