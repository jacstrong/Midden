import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { demoCaseState as fullDemo } from '../demo/demoCase.js';

/** The example case without its written sections: what these default-layout tests are about. */
const demoCaseState = () => ({ ...fullDemo(), report: { sections: {}, layout: null } });
import { apply } from '../ops/reducer.js';
import { attackCoverage, buildMarkdown, demoteHeadings, reportModel } from './report.js';
import { addSectionOp, moveSectionOp, setSectionHiddenOp } from './layout.js';
import type { CaseState } from '../domain/types.js';

const NOW = '2026-07-15T10:00:00.000Z';
const md = (s: CaseState): string => buildMarkdown(s, 'utc', NOW);
const headings = (text: string): string[] => text.split('\n').filter((l) => l.startsWith('## '));

/** Output of buildMarkdown before report sections existed, captured from the old implementation. */
const PRE_SECTIONS = readFileSync(
  new URL('../../fixtures/demo-report-pre-sections.md', import.meta.url),
  'utf8',
);

describe('buildMarkdown with the default layout', () => {
  it('matches the pre-sections output except for the new Overview heading', () => {
    // The only intended change: the generated bullets that used to sit under "Summary" now
    // have their own heading, so they can be moved or hidden on their own.
    const expected = PRE_SECTIONS.replace('\n\n- 14 events', '\n\n## Overview\n\n- 14 events');
    expect(expected).not.toBe(PRE_SECTIONS);
    expect(md(demoCaseState())).toBe(expected);
  });

  it('leaves out an empty summary but keeps the overview', () => {
    const s = demoCaseState();
    s.case.summary = '  ';
    expect(headings(md(s)).slice(0, 2)).toEqual(['## Overview', '## Key events']);
  });
});

describe('buildMarkdown with written sections and a custom layout', () => {
  const withSections = (): CaseState => {
    let s = demoCaseState();
    s = apply(
      s,
      addSectionOp(
        s,
        { id: 'sec_rc', title: 'Root cause', body: '# Phish\n\nMacro **enabled**.', template: '' },
        1,
      ),
    );
    s = apply(s, addSectionOp(s, { id: 'sec_empty', title: 'Later', body: ' \n', template: '' }));
    s = apply(s, addSectionOp(s, { id: 'sec_untitled', title: '', body: 'text', template: '' }));
    return s;
  };

  it('writes sections in layout order, demotes their headings, and skips empty ones', () => {
    const out = md(withSections());
    expect(headings(out)).toEqual([
      '## Summary',
      '## Root cause',
      '## Overview',
      '## Key events',
      '## Affected systems',
      '## Timeline',
      '## Indicators of compromise',
      '## ATT&CK coverage',
      '## Untitled section',
    ]);
    expect(out).toContain('## Root cause\n\n### Phish\n\nMacro **enabled**.\n');
    expect(out).not.toContain('## Later');
  });

  it('follows reordering and leaves hidden sections out', () => {
    let s = withSections();
    s = apply(s, moveSectionOp(s, 'timeline', 0));
    s = apply(s, setSectionHiddenOp(s, 'iocs', true));
    s = apply(s, setSectionHiddenOp(s, 'sec_rc', true));
    const hs = headings(md(s));
    expect(hs[0]).toBe('## Timeline');
    expect(hs).not.toContain('## Indicators of compromise');
    expect(hs).not.toContain('## Root cause');
  });
});

describe('the example case report', () => {
  it('puts root cause after the summary and recommendations last, links rewritten', () => {
    const out = buildMarkdown(fullDemo(), 0);
    const heads = out.split('\n').filter((l) => l.startsWith('## '));
    expect(heads[0]).toBe('## Summary');
    expect(heads[1]).toBe('## Root cause');
    expect(heads.at(-1)).toBe('## Recommendations');
    expect(out).toContain('on **WKS-FIN-014**');
    expect(out).toContain('beaconed to `185.243.115.44`');
    expect(out).toContain('phishing email (2026-07-14 13:02Z)');
    expect(out).not.toContain('midden:');
  });
});

describe('attackCoverage', () => {
  it('lists tactics in kill-chain order with only the observed techniques', () => {
    const rows = attackCoverage(reportModel(demoCaseState()));
    const cred = rows.find((r) => r.tactic.name === 'Credential Access');
    expect(cred?.techniques.map((t) => t[0])).toEqual(['T1003.001', 'T1003.006', 'T1558.003']);
    expect(rows.every((r) => r.techniques.length > 0)).toBe(true);
  });
});

describe('demoteHeadings', () => {
  it('pushes ATX headings down and caps at level 6', () => {
    expect(demoteHeadings('# A\n## B\n##### E\nplain #not\n#nospace')).toBe(
      '### A\n#### B\n###### E\nplain #not\n#nospace',
    );
  });

  it('leaves fenced code alone, including mismatched fence markers', () => {
    const src = '```sh\n# comment\n~~~\n# still code\n```\n# Real';
    expect(demoteHeadings(src)).toBe('```sh\n# comment\n~~~\n# still code\n```\n### Real');
  });
});
