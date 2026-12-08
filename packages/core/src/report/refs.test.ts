import { describe, expect, it } from 'vitest';
import {
  attachmentTargetExists,
  brokenCaseLinks,
  caseRefHref,
  isInlineImage,
  caseRefLink,
  escapeLinkLabel,
  parseCaseRef,
  resolveCaseRef,
  rewriteCaseLinks,
} from './refs.js';
import { demoCaseState } from '../demo/demoCase.js';
import { apply } from '../ops/reducer.js';
import { buildMarkdown } from './report.js';
import { addSectionOp } from './layout.js';

describe('case references', () => {
  it('parses each kind and decodes the id', () => {
    expect(parseCaseRef('midden:host/h_abc')).toEqual({ kind: 'host', id: 'h_abc' });
    expect(parseCaseRef(' midden:event/ev_1 ')).toEqual({ kind: 'event', id: 'ev_1' });
    expect(parseCaseRef('midden:ioc/evil%20(host).example')).toEqual({
      kind: 'ioc',
      id: 'evil (host).example',
    });
    expect(parseCaseRef('midden:attachment/att_1')).toEqual({ kind: 'attachment', id: 'att_1' });
  });

  it('rejects other hrefs, unknown kinds, empty ids and bad encoding', () => {
    for (const href of [
      'https://x.test',
      'midden:user/u1',
      'midden:host/',
      'midden:host',
      'midden:ioc/%E0%A4%A',
      'MIDDEN:host/h1',
    ])
      expect(parseCaseRef(href)).toBeNull();
  });

  it('round-trips through caseRefHref', () => {
    for (const ref of [
      { kind: 'host' as const, id: 'h_1' },
      { kind: 'ioc' as const, id: 'C:\\Windows\\Temp\\a b.exe' },
      { kind: 'ioc' as const, id: 'http://evil.example/x?y=(1)' },
      { kind: 'ioc' as const, id: "unbalanced) it's *bold*!" },
    ]) {
      const href = caseRefHref(ref);
      expect(href).not.toMatch(/[\s()]/);
      expect(parseCaseRef(href)).toEqual(ref);
    }
  });
});

describe('caseRefLink', () => {
  it('escapes brackets and flattens newlines in the label', () => {
    expect(escapeLinkLabel('a [b] \\ c\n d')).toBe('a \\[b\\] \\\\ c d');
    expect(caseRefLink({ kind: 'host', id: 'h_dc' }, 'DC [01]')).toBe(
      '[DC \\[01\\]](midden:host/h_dc)',
    );
  });
});

describe('resolveCaseRef', () => {
  const s = demoCaseState();
  it('finds current items and their names', () => {
    expect(resolveCaseRef(s, { kind: 'host', id: 'h_dc' })).toMatchObject({
      exists: true,
      name: 'DC-CORP-01',
    });
    expect(resolveCaseRef(s, { kind: 'event', id: 'ev_demo_01' }).exists).toBe(true);
    const ioc = Object.values(s.events).find((e) => e.indicator)!.indicator;
    expect(resolveCaseRef(s, { kind: 'ioc', id: ioc.toUpperCase() })).toMatchObject({
      exists: true,
      name: ioc,
    });
  });
  it('reports deleted items', () => {
    expect(resolveCaseRef(s, { kind: 'host', id: 'h_gone' }).exists).toBe(false);
    expect(resolveCaseRef(s, { kind: 'ioc', id: 'never.seen' })).toMatchObject({
      exists: false,
      name: 'never.seen',
    });
    expect(resolveCaseRef(s, { kind: 'attachment', id: 'att_x' }).exists).toBe(false);
  });
});

describe('brokenCaseLinks', () => {
  it('lists links to items that aren’t in the case, and malformed ones, once each', () => {
    const state = demoCaseState();
    const md = [
      'Good: [DC](midden:host/h_dc), [beacon](midden:ioc/185.243.115.44).',
      'Gone: [old](midden:host/h_gone) and again [old](midden:host/h_gone).',
      'Odd: [x](midden:thing/1) and ![shot](midden:attachment/att_none).',
      '```',
      '[in code](midden:host/h_fenced)',
      '```',
    ].join('\n');
    expect(brokenCaseLinks(md, state)).toEqual([
      'midden:host/h_gone',
      'midden:thing/1',
      'midden:attachment/att_none',
    ]);
    expect(brokenCaseLinks('No links at all.', state)).toEqual([]);
  });
});

describe('rewriteCaseLinks', () => {
  const s = demoCaseState();
  const ev = s.events.ev_demo_01!;
  const md = (text: string): string => rewriteCaseLinks(text, s);

  it('rewrites each kind for reading outside Midden', () => {
    expect(md('On [DC01](midden:host/h_dc).')).toBe('On **DC01**.');
    expect(md('[the phish](midden:event/ev_demo_01)')).toBe(
      `the phish (${ev.ts.slice(0, 10)} ${ev.ts.slice(11, 16)}Z)`,
    );
    expect(md(`[evil.example](${caseRefHref({ kind: 'ioc', id: 'Evil.example' })})`)).toBe(
      '`Evil.example`',
    );
    expect(md(`[the C2 domain](${caseRefHref({ kind: 'ioc', id: 'a`b' })})`)).toBe(
      'the C2 domain (`` a`b ``)',
    );
  });

  it('keeps only the label for deleted items and unknown kinds', () => {
    expect(md('[OLD](midden:host/h_gone) [x](midden:event/ev_gone) [y](midden:user/u1)')).toBe(
      'OLD x y',
    );
  });

  it('leaves external images, external links and fenced code alone', () => {
    const src = [
      '![chart](https://x.test/c.png) [web](https://x.test)',
      '```',
      '[DC01](midden:host/h_dc) ![shot](midden:attachment/att_1)',
      '```',
      '[DC01](midden:host/h_dc)',
    ].join('\n');
    expect(md(src)).toBe(
      [
        '![chart](https://x.test/c.png) [web](https://x.test)',
        '```',
        '[DC01](midden:host/h_dc) ![shot](midden:attachment/att_1)',
        '```',
        '**DC01**',
      ].join('\n'),
    );
  });

  it('turns embedded attachments into a note naming the file and its hash', () => {
    const st = structuredClone(s);
    const base = {
      sha256: 'ab'.repeat(32),
      size: 10,
      target: { kind: 'section' as const, id: 'summary' },
      uploadedBy: 'u1',
      uploadedByName: 'Ana',
      createdAt: '2026-12-08T00:00:00Z',
      md5: '',
      note: '',
    };
    st.attachments.att_png = {
      ...base,
      id: 'att_png',
      mime: 'image/png',
      name: 'beacon.png',
      dangerous: false,
    };
    st.attachments.att_bad = {
      ...base,
      id: 'att_bad',
      mime: 'image/png',
      name: 'x.png',
      dangerous: true,
    };
    st.attachments.att_pdf = {
      ...base,
      id: 'att_pdf',
      mime: 'application/pdf',
      name: 'r.pdf',
      dangerous: false,
    };
    const out = (text: string): string => rewriteCaseLinks(text, st);
    expect(out('![C2 traffic](midden:attachment/att_png)')).toBe(
      '*[Image: C2 traffic — beacon.png, sha256 abababababab…]*',
    );
    expect(out('![beacon.png](midden:attachment/att_png)')).toBe(
      '*[Image: beacon.png, sha256 abababababab…]*',
    );
    expect(out('![](midden:attachment/att_bad)')).toBe(
      '*[Attachment: x.png, sha256 abababababab…]*',
    );
    expect(out('![report](midden:attachment/att_pdf)')).toBe(
      '*[Attachment: report — r.pdf, sha256 abababababab…]*',
    );
    expect(out('![shot](midden:attachment/att_gone) ![](midden:attachment/att_gone)')).toBe(
      '*[Image removed: shot]* *[Image removed]*',
    );
    expect(out('![odd](midden:host/h_dc)')).toBe('odd');
  });

  it('also rewrites inside inline code spans (known limitation)', () => {
    expect(md('`[DC01](midden:host/h_dc)`')).toBe('`**DC01**`');
  });

  it('is applied to written sections and the summary in the Markdown download', () => {
    let st = demoCaseState();
    st.case.summary = 'Started on [WKS](midden:host/h_wks).';
    st = apply(
      st,
      addSectionOp(st, {
        id: 'sec_1',
        title: 'Root cause',
        body: '# Entry\n\nVia [the phish](midden:event/ev_demo_01).',
        template: '',
      }),
    );
    const out = buildMarkdown(st, 'utc', '2026-07-15T10:00:00.000Z');
    expect(out).toContain('Started on **WKS**.');
    expect(out).toContain('### Entry\n\nVia the phish (');
    expect(out).not.toContain('midden:');
  });
});

describe('attachments in report text', () => {
  it('accepts the summary and existing written sections as targets', () => {
    let s = demoCaseState();
    expect(attachmentTargetExists(s, { kind: 'section', id: 'summary' })).toBe(true);
    expect(attachmentTargetExists(s, { kind: 'section', id: 'sec_rc' })).toBe(false);
    expect(attachmentTargetExists(s, { kind: 'section', id: 'timeline' })).toBe(false);
    s = apply(s, addSectionOp(s, { id: 'sec_rc', title: 'Root cause', body: '', template: '' }));
    expect(attachmentTargetExists(s, { kind: 'section', id: 'sec_rc' })).toBe(true);
    expect(attachmentTargetExists(s, { kind: 'host', id: 'h_dc' })).toBe(true);
    expect(attachmentTargetExists(s, { kind: 'event', id: 'ev_nope' })).toBe(false);
  });

  it('shows only recognised, undangerous images inline', () => {
    expect(isInlineImage({ mime: 'image/webp', dangerous: false })).toBe(true);
    expect(isInlineImage({ mime: 'image/png', dangerous: true })).toBe(false);
    expect(isInlineImage({ mime: 'image/svg+xml', dangerous: false })).toBe(false);
  });
});
